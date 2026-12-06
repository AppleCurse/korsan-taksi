import type { SQLiteDB } from '../db/database.js';
import {
  DOCUMENT_TYPES,
  type ApplicationStatus,
  type PublicPoolTripDTO,
  type TripStatus,
  type UnlockedTripPrivateDetailsDTO,
  type UserRole,
  type VehicleCategory,
} from '../../shared/contracts.js';
import { AppError, createId } from './security.js';

export interface RequestActor {
  id: string;
  role: UserRole;
  email: string;
  fullName: string;
  status: string;
}

export interface RequestMeta {
  ipAddress: string;
  userAgent: string;
}

export function logSecurityEvent(
  db: SQLiteDB,
  params: {
    userId: string | null;
    userRole: string;
    eventType: string;
    resourceType: string;
    resourceId: string;
    reason: string;
    ipAddress?: string;
    userAgent?: string;
  }
): void {
  db.prepare(
    `INSERT INTO security_audit_logs
      (id, user_id, user_role, event_type, resource_type, resource_id, reason, ip_address, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    createId('sec'),
    params.userId,
    params.userRole,
    params.eventType,
    params.resourceType,
    params.resourceId,
    params.reason,
    params.ipAddress ?? '',
    params.userAgent ?? '',
    new Date().toISOString()
  );
}

export function logAuditEvent(
  db: SQLiteDB,
  params: {
    actorId: string | null;
    actorRole: string;
    action: string;
    entityType: string;
    entityId: string;
    metadata?: Record<string, unknown>;
    ipAddress?: string;
  }
): void {
  db.prepare(
    `INSERT INTO audit_logs
      (id, actor_id, actor_role, action, entity_type, entity_id, metadata_json, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    createId('aud'),
    params.actorId,
    params.actorRole,
    params.action,
    params.entityType,
    params.entityId,
    JSON.stringify(params.metadata ?? {}),
    params.ipAddress ?? '',
    new Date().toISOString()
  );
}

/**
 * Projects a raw `trip_requests` database row strictly into `PublicPoolTripDTO`.
 * Sensitive fields (passenger_id, passenger name/phone, exact addresses, coordinates,
 * private_notes, boarding_pin) are NEVER read or emitted here.
 */
export function toPublicPoolTripDTO(
  row: Record<string, unknown>,
  applicationCount: number,
  myApplication?: {
    id: string;
    proposedPriceTry: number;
    etaMinutes: number;
    status: ApplicationStatus;
    coverNote: string;
  } | null
): PublicPoolTripDTO {
  return {
    id: String(row.id),
    pickupRegion: String(row.pickup_region),
    dropoffRegion: String(row.dropoff_region),
    scheduledAt: String(row.scheduled_at),
    isImmediate: Boolean(row.is_immediate),
    passengerCount: Number(row.passenger_count),
    luggageCount: Number(row.luggage_count),
    vehicleCategory: String(row.vehicle_category) as VehicleCategory,
    vehicleRequirements: safeParseStringArray(row.vehicle_requirements_json),
    estimatedDistanceKm: Number(row.estimated_distance_km),
    passengerOfferTry:
      row.passenger_offer_try !== null && row.passenger_offer_try !== undefined
        ? Number(row.passenger_offer_try)
        : null,
    status: String(row.status) as TripStatus,
    expiresAt: String(row.expires_at),
    createdAt: String(row.created_at),
    applicationCount,
    myApplication: myApplication ?? null,
  };
}

function safeParseStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * Checks whether a driver satisfies all legal & platform compliance requirements:
 * 1. User status === ACTIVE and contact verified
 * 2. Driver profile approval_status === APPROVED
 * 3. Vehicle registered
 * 4. All 5 mandatory legal documents (KIMLIK, EHLIYET, RUHSAT, SIGORTA, YETKI_BELGESI)
 *    are APPROVED and NOT expired.
 */
export function evaluateDriverCompliance(
  db: SQLiteDB,
  driverId: string
): {
  eligible: boolean;
  reasons: string[];
  approvedDocTypes: string[];
  expiredDocTypes: string[];
  missingDocTypes: string[];
  hasVehicle: boolean;
  profileApprovalStatus: string;
} {
  const reasons: string[] = [];
  const user = db
    .prepare('SELECT status, email_verified, phone_verified FROM users WHERE id = ? AND role = ?')
    .get(driverId, 'DRIVER') as Record<string, unknown> | undefined;

  if (!user) {
    return {
      eligible: false,
      reasons: ['Sürücü hesabı bulunamadı.'],
      approvedDocTypes: [],
      expiredDocTypes: [],
      missingDocTypes: [...DOCUMENT_TYPES],
      hasVehicle: false,
      profileApprovalStatus: 'NONE',
    };
  }

  if (user.status !== 'ACTIVE') {
    reasons.push('Kullanıcı hesabı aktif değil veya doğrulama bekliyor.');
  }
  if (!user.email_verified && !user.phone_verified) {
    reasons.push('E-posta veya telefon doğrulaması tamamlanmamış.');
  }

  const profile = db
    .prepare('SELECT approval_status FROM driver_profiles WHERE user_id = ?')
    .get(driverId) as Record<string, unknown> | undefined;
  const profileApprovalStatus = String(profile?.approval_status ?? 'PENDING');

  const vehicle = db
    .prepare('SELECT id FROM vehicles WHERE driver_id = ?')
    .get(driverId) as Record<string, unknown> | undefined;
  const hasVehicle = Boolean(vehicle);
  if (!hasVehicle) {
    reasons.push('Araç bilgileri henüz kaydedilmemiş.');
  }

  const docs = db
    .prepare('SELECT doc_type, status, expires_at FROM driver_documents WHERE driver_id = ?')
    .all(driverId) as Array<Record<string, unknown>>;

  const nowMs = Date.now();
  const approvedDocTypes: string[] = [];
  const expiredDocTypes: string[] = [];
  const docMap = new Map<string, Record<string, unknown>>();

  for (const d of docs) {
    docMap.set(String(d.doc_type), d);
  }

  const missingDocTypes: string[] = [];
  for (const reqType of DOCUMENT_TYPES) {
    const doc = docMap.get(reqType);
    if (!doc) {
      missingDocTypes.push(reqType);
      continue;
    }
    const expMs = Date.parse(String(doc.expires_at));
    if (Number.isNaN(expMs) || expMs <= nowMs) {
      expiredDocTypes.push(reqType);
      continue;
    }
    if (doc.status === 'APPROVED') {
      approvedDocTypes.push(reqType);
    }
  }

  if (missingDocTypes.length > 0) {
    reasons.push(`Eksik zorunlu belgeler: ${missingDocTypes.join(', ')}`);
  }
  if (expiredDocTypes.length > 0) {
    reasons.push(`Süresi dolmuş belgeler: ${expiredDocTypes.join(', ')}`);
  }
  if (approvedDocTypes.length < DOCUMENT_TYPES.length) {
    reasons.push('Tüm zorunlu belgelerin yönetici onayından geçmiş olması gerekir.');
  }
  if (profileApprovalStatus !== 'APPROVED') {
    reasons.push(`Sürücü operasyon onay durumu: ${profileApprovalStatus}`);
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    approvedDocTypes,
    expiredDocTypes,
    missingDocTypes,
    hasVehicle,
    profileApprovalStatus,
  };
}

/**
 * Backend authorization & data-access gate for private trip details.
 * Logs EVERY unauthorized attempt into `security_audit_logs`.
 */
export function authorizeAndGetTripPrivateDetails(
  db: SQLiteDB,
  tripRequestId: string,
  actor: RequestActor,
  meta: RequestMeta
): UnlockedTripPrivateDetailsDTO {
  const trip = db
    .prepare(
      `SELECT t.*, u.full_name AS passenger_name, u.phone AS passenger_phone, u.rating_avg AS passenger_rating
       FROM trip_requests t
       JOIN users u ON u.id = t.passenger_id
       WHERE t.id = ?`
    )
    .get(tripRequestId) as Record<string, unknown> | undefined;

  if (!trip) {
    throw new AppError(404, 'TRIP_NOT_FOUND', 'Yolculuk talebi bulunamadı.');
  }

  // Active or completed match lookup
  const match = db
    .prepare(
      `SELECT m.*, du.full_name AS driver_name, du.phone AS driver_phone,
              v.plate_number, v.brand, v.model, v.year, v.color
       FROM matches m
       JOIN users du ON du.id = m.driver_id
       LEFT JOIN vehicles v ON v.driver_id = m.driver_id
       WHERE m.trip_request_id = ? AND m.status IN ('ACTIVE', 'COMPLETED')
       ORDER BY m.confirmed_at DESC LIMIT 1`
    )
    .get(tripRequestId) as Record<string, unknown> | undefined;

  const isPassengerOwner = actor.role === 'PASSENGER' && String(trip.passenger_id) === actor.id;
  const isAdmin = actor.role === 'ADMIN';
  const isMatchedDriver =
    actor.role === 'DRIVER' && Boolean(match) && String(match!.driver_id) === actor.id;

  if (!isPassengerOwner && !isAdmin && !isMatchedDriver) {
    logSecurityEvent(db, {
      userId: actor.id,
      userRole: actor.role,
      eventType: 'UNAUTHORIZED_PRIVATE_DATA_ACCESS',
      resourceType: 'TRIP_PRIVATE_DETAILS',
      resourceId: tripRequestId,
      reason: match
        ? 'Eşleşmenin tarafı olmayan kullanıcı özel yolcu/sürücü verilerine erişmeye çalıştı.'
        : 'Henüz eşleşme kesinleşmeden özel yolcu verilerine erişim denendi.',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    throw new AppError(
      403,
      'PRIVATE_DATA_FORBIDDEN',
      'Bu yolculuğun özel adres ve iletişim bilgilerine erişim yetkiniz bulunmamaktadır.'
    );
  }

  if (!match && !isPassengerOwner && !isAdmin) {
    logSecurityEvent(db, {
      userId: actor.id,
      userRole: actor.role,
      eventType: 'PRE_MATCH_DATA_ACCESS_BLOCKED',
      resourceType: 'TRIP_PRIVATE_DETAILS',
      resourceId: tripRequestId,
      reason: 'Eşleşme kesinleşmeden özel verilere erişim engellendi.',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    throw new AppError(
      403,
      'MATCH_NOT_CONFIRMED',
      'Özel bilgiler yalnızca eşleşme kesinleştikten sonra açılır.'
    );
  }

  return {
    tripRequestId,
    passengerFullName: String(trip.passenger_name),
    passengerPhone: String(trip.passenger_phone),
    passengerRatingAvg: Number(trip.passenger_rating ?? 5),
    pickupExactAddress: String(trip.pickup_exact_address),
    dropoffExactAddress: String(trip.dropoff_exact_address),
    pickupLat: trip.pickup_lat !== null ? Number(trip.pickup_lat) : null,
    pickupLng: trip.pickup_lng !== null ? Number(trip.pickup_lng) : null,
    dropoffLat: trip.dropoff_lat !== null ? Number(trip.dropoff_lat) : null,
    dropoffLng: trip.dropoff_lng !== null ? Number(trip.dropoff_lng) : null,
    privateNotes: String(trip.private_notes ?? ''),
    // Boarding PIN is shown to Passenger & Admin so Passenger gives it verbally to Driver at pickup!
    boardingPin:
      isPassengerOwner || isAdmin ? (match ? String(match.boarding_pin) : undefined) : undefined,
    driverFullName: match ? String(match.driver_name) : 'Henüz Eşleşmedi',
    driverPhone: match ? String(match.driver_phone) : '-',
    driverPlateNumber: match && match.plate_number ? String(match.plate_number) : '-',
    driverVehicleLabel:
      match && match.brand
        ? `${match.brand} ${match.model} (${match.year} · ${match.color})`
        : '-',
  };
}
