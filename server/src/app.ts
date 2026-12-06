import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type Response } from 'express';
import cors from 'cors';
import type { DatabaseSync } from 'node:sqlite';
import {
  ISTANBUL_REGIONS,
  type AdminOverviewStats,
  type AnonymizedPoolRide,
  type ApplicationStatus,
  type AuditLogEntry,
  type AuthResponse,
  type DriverLocationUpdate,
  type DriverVerificationStatus,
  type FinancialTransaction,
  type FullRideDetails,
  type RideApplicationView,
  type RideStatus,
  type SupportTicket,
  type TicketStatus,
  type UserRole,
  type VehicleCategory,
} from '../../shared/types.js';
import {
  hashPassword,
  requireAuth,
  requireRole,
  signToken,
  verifyPassword,
  type AuthRequest,
} from './auth.js';
import { logAudit, mapDriverProfile, mapSupportTicket, mapUserPublic } from './db.js';
import type { WsManager } from './ws.js';

const UPLOADS_DIR = fs.existsSync(path.resolve(process.cwd(), 'server'))
  ? path.resolve(process.cwd(), 'server', 'uploads')
  : path.resolve(process.cwd(), 'uploads');

const DOC_TYPE_COLUMN: Record<string, string> = {
  identityDocUrl: 'identity_doc_url',
  driverLicenseDocUrl: 'driver_license_doc_url',
  vehicleRegistrationDocUrl: 'vehicle_registration_doc_url',
  insuranceDocUrl: 'insurance_doc_url',
  transportPermitDocUrl: 'transport_permit_doc_url',
};

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'application/pdf': 'pdf',
  'image/webp': 'webp',
};

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  pdf: 'application/pdf',
  webp: 'image/webp',
};

const ALLOWED_TICKET_CATEGORIES = new Set<SupportTicket['category']>([
  'PAYMENT',
  'SAFETY',
  'BEHAVIOR',
  'TECHNICAL',
  'OTHER',
]);

function maskPlate(plate: string): string {
  const parts = plate.trim().split(/\s+/);
  if (parts.length >= 3) {
    const last = parts[parts.length - 1];
    const maskedLast = last.length > 2 ? `**${last.slice(-2)}` : '**';
    return `${parts[0]} ${parts[1]} ${maskedLast}`;
  }
  if (plate.length <= 4) return '****';
  return `${plate.slice(0, 2)} *** ${plate.slice(-2)}`;
}

function getCommissionRates(db: DatabaseSync): { taxi: number; transfer: number } {
  const rows = db
    .prepare("SELECT key, value FROM system_settings WHERE key IN ('commission_rate_taxi', 'commission_rate_transfer')")
    .all() as Array<{ key: string; value: string }>;

  let taxi = 0.12;
  let transfer = 0.15;
  for (const r of rows) {
    if (r.key === 'commission_rate_taxi') taxi = Number(r.value) || 0.12;
    if (r.key === 'commission_rate_transfer') transfer = Number(r.value) || 0.15;
  }
  return { taxi, transfer };
}

function toAnonymizedPoolRide(
  row: Record<string, unknown>,
  appCount: number,
  myAppStatus: ApplicationStatus | null
): AnonymizedPoolRide {
  const minPrice = Number(row.estimated_price_min);
  const maxPrice = Number(row.estimated_price_max);
  const commissionRate = Number(row.commission_rate);

  return {
    id: String(row.id),
    pickupRegion: String(row.pickup_region),
    dropoffRegion: String(row.dropoff_region),
    category: row.category as VehicleCategory,
    passengerCount: Number(row.passenger_count),
    luggageCount: Number(row.luggage_count),
    vehicleRequirements: String(row.vehicle_requirements),
    requestedTimeLabel: String(row.requested_time_label),
    scheduledFor: row.scheduled_for ? String(row.scheduled_for) : null,
    estimatedDistanceKm: Number(row.estimated_distance_km),
    estimatedPriceMin: minPrice,
    estimatedPriceMax: maxPrice,
    estimatedDriverEarningMin: Math.round(minPrice * (1 - commissionRate)),
    estimatedDriverEarningMax: Math.round(maxPrice * (1 - commissionRate)),
    status: row.status as RideStatus,
    applicationCount: appCount,
    hasApplied: myAppStatus !== null,
    myApplicationStatus: myAppStatus,
    createdAt: String(row.created_at),
    expiresAt: String(row.expires_at),
  };
}

function getFullRideDetails(db: DatabaseSync, rideId: string): FullRideDetails | null {
  const row = db
    .prepare(`
      SELECT
        r.*,
        p.full_name AS passenger_name,
        p.phone AS passenger_phone,
        (SELECT COUNT(*) FROM ride_applications ra WHERE ra.ride_id = r.id) AS application_count
      FROM rides r
      JOIN users p ON p.id = r.passenger_id
      WHERE r.id = ?
    `)
    .get(rideId) as Record<string, unknown> | undefined;

  if (!row) return null;

  let matchedDriver: FullRideDetails['matchedDriver'] = null;
  if (row.matched_driver_id) {
    const drv = db
      .prepare(`
        SELECT
          u.id, u.full_name, u.phone, u.rating, u.completed_trips,
          dp.category, dp.vehicle_make, dp.vehicle_model, dp.vehicle_year,
          dp.vehicle_plate, dp.vehicle_color
        FROM users u
        JOIN driver_profiles dp ON dp.user_id = u.id
        WHERE u.id = ?
      `)
      .get(String(row.matched_driver_id)) as Record<string, unknown> | undefined;

    if (drv) {
      matchedDriver = {
        id: String(drv.id),
        fullName: String(drv.full_name),
        phone: String(drv.phone),
        rating: Number(drv.rating),
        completedTrips: Number(drv.completed_trips),
        category: drv.category as VehicleCategory,
        vehicleMake: String(drv.vehicle_make),
        vehicleModel: String(drv.vehicle_model),
        vehicleYear: Number(drv.vehicle_year),
        vehiclePlate: String(drv.vehicle_plate),
        vehicleColor: String(drv.vehicle_color),
      };
    }
  }

  return {
    id: String(row.id),
    passengerId: String(row.passenger_id),
    passengerName: String(row.passenger_name),
    passengerPhone: String(row.passenger_phone),
    pickupRegion: String(row.pickup_region),
    pickupAddress: String(row.pickup_address),
    dropoffRegion: String(row.dropoff_region),
    dropoffAddress: String(row.dropoff_address),
    category: row.category as VehicleCategory,
    passengerCount: Number(row.passenger_count),
    luggageCount: Number(row.luggage_count),
    vehicleRequirements: String(row.vehicle_requirements),
    passengerNotes: String(row.passenger_notes),
    requestedTimeLabel: String(row.requested_time_label),
    scheduledFor: row.scheduled_for ? String(row.scheduled_for) : null,
    estimatedDistanceKm: Number(row.estimated_distance_km),
    exactPrice: Number(row.exact_price),
    commissionRate: Number(row.commission_rate),
    platformCommission: Number(row.platform_commission),
    driverNetEarning: Number(row.driver_net_earning),
    paymentMethod: row.payment_method as 'CARD' | 'CASH',
    paymentStatus: row.payment_status as 'PENDING' | 'PAID' | 'REFUNDED',
    status: row.status as RideStatus,
    matchedDriverId: row.matched_driver_id ? String(row.matched_driver_id) : null,
    matchedDriver,
    applicationCount: Number(row.application_count),
    createdAt: String(row.created_at),
    matchedAt: row.matched_at ? String(row.matched_at) : null,
    startedAt: row.started_at ? String(row.started_at) : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    cancelledAt: row.cancelled_at ? String(row.cancelled_at) : null,
    cancelReason: row.cancel_reason ? String(row.cancel_reason) : null,
    expiresAt: String(row.expires_at),
  };
}

function getApplicationView(db: DatabaseSync, applicationId: string): RideApplicationView | null {
  const row = db
    .prepare(`
      SELECT
        ra.id, ra.ride_id, ra.driver_id, ra.eta_minutes, ra.note, ra.status, ra.created_at,
        u.full_name, u.rating, u.completed_trips,
        dp.category, dp.vehicle_make, dp.vehicle_model, dp.vehicle_year,
        dp.vehicle_color, dp.vehicle_plate, dp.verification_status
      FROM ride_applications ra
      JOIN users u ON u.id = ra.driver_id
      JOIN driver_profiles dp ON dp.user_id = ra.driver_id
      WHERE ra.id = ?
    `)
    .get(applicationId) as Record<string, unknown> | undefined;

  if (!row) return null;

  return {
    id: String(row.id),
    rideId: String(row.ride_id),
    driverId: String(row.driver_id),
    driverName: String(row.full_name),
    driverRating: Number(row.rating),
    driverCompletedTrips: Number(row.completed_trips),
    category: row.category as VehicleCategory,
    vehicleMake: String(row.vehicle_make),
    vehicleModel: String(row.vehicle_model),
    vehicleYear: Number(row.vehicle_year),
    vehicleColor: String(row.vehicle_color),
    vehiclePlateMasked: maskPlate(String(row.vehicle_plate)),
    isVerified: row.verification_status === 'APPROVED',
    etaMinutes: Number(row.eta_minutes),
    note: String(row.note),
    status: row.status as ApplicationStatus,
    createdAt: String(row.created_at),
  };
}

export function createApp(db: DatabaseSync, wsManager?: WsManager): Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));

  const auth = requireAuth(db);
  const latestDriverLocations = new Map<string, DriverLocationUpdate>();

  // Healthcheck
  app.get('/api/health', (_req, res: Response) => {
    res.json({ ok: true, service: 'rota-server', timestamp: new Date().toISOString() });
  });

  // ==================== AUTH ROUTES ====================

  app.post('/api/auth/register', (req, res: Response) => {
    const {
      fullName,
      email,
      phone,
      password,
      role,
      category,
      vehicleMake,
      vehicleModel,
      vehicleYear,
      vehiclePlate,
      vehicleColor,
      seatCapacity,
      licenseNumber,
    } = req.body ?? {};

    if (!fullName || !email || !phone || !password) {
      res.status(400).json({ error: 'Ad soyad, e-posta, telefon ve şifre zorunludur.' });
      return;
    }

    const userRole: UserRole = role === 'DRIVER' ? 'DRIVER' : 'PASSENGER';
    const normalizedEmail = String(email).trim().toLowerCase();

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
    if (existing) {
      res.status(409).json({ error: 'Bu e-posta adresi zaten kayıtlı.' });
      return;
    }

    const userId = `usr_${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();
    const passHash = hashPassword(String(password));

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`
        INSERT INTO users (
          id, role, full_name, email, phone, password_hash,
          email_verified, phone_verified, rating, rating_count, completed_trips, is_suspended, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 5.0, 0, 0, 0, ?)
      `).run(userId, userRole, String(fullName).trim(), normalizedEmail, String(phone).trim(), passHash, nowIso);

      if (userRole === 'DRIVER') {
        const drvCategory: VehicleCategory =
          category === 'PRIVATE_TRANSFER' ? 'PRIVATE_TRANSFER' : 'TAXI';
        db.prepare(`
          INSERT INTO driver_profiles (
            user_id, category, vehicle_make, vehicle_model, vehicle_year,
            vehicle_plate, vehicle_color, seat_capacity, license_number,
            verification_status, is_online, current_region
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 0, 'Kadıköy')
        `).run(
          userId,
          drvCategory,
          String(vehicleMake || 'Belirtilmedi'),
          String(vehicleModel || 'Belirtilmedi'),
          Number(vehicleYear) || 2023,
          String(vehiclePlate || '34 ROTA 00'),
          String(vehicleColor || 'Siyah'),
          Number(seatCapacity) || 4,
          String(licenseNumber || `TR-34-${Math.floor(10000 + Math.random() * 89999)}`)
        );
      }

      logAudit(db, userId, userRole, 'USER_REGISTERED', 'USER', userId, {
        email: normalizedEmail,
        role: userRole,
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      res.status(500).json({ error: 'Kayıt sırasında bir hata oluştu.' });
      return;
    }

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    const driverRow =
      userRole === 'DRIVER'
        ? (db.prepare('SELECT * FROM driver_profiles WHERE user_id = ?').get(userId) as Record<string, unknown>)
        : undefined;

    const token = signToken({ userId, role: userRole });
    const response: AuthResponse = {
      token,
      user: mapUserPublic(userRow),
      driverProfile: driverRow ? mapDriverProfile(driverRow) : null,
    };

    res.status(201).json(response);
  });

  app.post('/api/auth/login', (req, res: Response) => {
    const { email, password } = req.body ?? {};
    if (!email || !password) {
      res.status(400).json({ error: 'E-posta ve şifre gereklidir.' });
      return;
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const userRow = db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(normalizedEmail) as Record<string, unknown> | undefined;

    if (!userRow || !verifyPassword(String(password), String(userRow.password_hash))) {
      res.status(401).json({ error: 'E-posta veya şifre hatalı.' });
      return;
    }

    if (Number(userRow.is_suspended) === 1) {
      res.status(403).json({ error: 'Hesabınız askıya alınmıştır.' });
      return;
    }

    const userId = String(userRow.id);
    const role = userRow.role as UserRole;
    const driverRow =
      role === 'DRIVER'
        ? (db.prepare('SELECT * FROM driver_profiles WHERE user_id = ?').get(userId) as Record<string, unknown> | undefined)
        : undefined;

    const token = signToken({ userId, role });
    const response: AuthResponse = {
      token,
      user: mapUserPublic(userRow),
      driverProfile: driverRow ? mapDriverProfile(driverRow) : null,
    };

    res.json(response);
  });

  app.get('/api/auth/me', auth, (req: AuthRequest, res: Response) => {
    const userId = req.user!.id;
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    const driverRow =
      req.user!.role === 'DRIVER'
        ? (db.prepare('SELECT * FROM driver_profiles WHERE user_id = ?').get(userId) as Record<string, unknown> | undefined)
        : undefined;

    res.json({
      user: mapUserPublic(userRow),
      driverProfile: driverRow ? mapDriverProfile(driverRow) : null,
    });
  });

  app.post('/api/auth/verify-contact', auth, (req: AuthRequest, res: Response) => {
    const { type } = req.body ?? {};
    const userId = req.user!.id;

    if (type !== 'EMAIL' && type !== 'PHONE') {
      res.status(400).json({ error: 'Doğrulama tipi EMAIL veya PHONE olmalıdır.' });
      return;
    }

    if (type === 'EMAIL') {
      db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(userId);
    } else {
      db.prepare('UPDATE users SET phone_verified = 1 WHERE id = ?').run(userId);
    }

    logAudit(db, userId, req.user!.role, 'CONTACT_VERIFIED', 'USER', userId, { type });

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown>;
    res.json({ user: mapUserPublic(userRow) });
  });

  // ==================== DRIVER ROUTES ====================

  app.put('/api/driver/profile', auth, requireRole('DRIVER'), (req: AuthRequest, res: Response) => {
    const userId = req.user!.id;
    const {
      category,
      vehicleMake,
      vehicleModel,
      vehicleYear,
      vehiclePlate,
      vehicleColor,
      seatCapacity,
      licenseNumber,
      identityDocUrl,
      driverLicenseDocUrl,
      vehicleRegistrationDocUrl,
      insuranceDocUrl,
      transportPermitDocUrl,
      currentRegion,
    } = req.body ?? {};

    const existing = db
      .prepare('SELECT * FROM driver_profiles WHERE user_id = ?')
      .get(userId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Sürücü profili bulunamadı.' });
      return;
    }

    db.prepare(`
      UPDATE driver_profiles SET
        category = ?,
        vehicle_make = ?,
        vehicle_model = ?,
        vehicle_year = ?,
        vehicle_plate = ?,
        vehicle_color = ?,
        seat_capacity = ?,
        license_number = ?,
        identity_doc_url = ?,
        driver_license_doc_url = ?,
        vehicle_registration_doc_url = ?,
        insurance_doc_url = ?,
        transport_permit_doc_url = ?,
        current_region = ?
      WHERE user_id = ?
    `).run(
      String(category ?? existing.category),
      String(vehicleMake ?? existing.vehicle_make),
      String(vehicleModel ?? existing.vehicle_model),
      vehicleYear !== undefined ? Number(vehicleYear) : Number(existing.vehicle_year),
      String(vehiclePlate ?? existing.vehicle_plate),
      String(vehicleColor ?? existing.vehicle_color),
      seatCapacity !== undefined ? Number(seatCapacity) : Number(existing.seat_capacity),
      String(licenseNumber ?? existing.license_number),
      String(identityDocUrl ?? existing.identity_doc_url),
      String(driverLicenseDocUrl ?? existing.driver_license_doc_url),
      String(vehicleRegistrationDocUrl ?? existing.vehicle_registration_doc_url),
      String(insuranceDocUrl ?? existing.insurance_doc_url),
      String(transportPermitDocUrl ?? existing.transport_permit_doc_url),
      String(currentRegion ?? existing.current_region),
      userId
    );

    logAudit(db, userId, 'DRIVER', 'DRIVER_PROFILE_UPDATED', 'DRIVER_PROFILE', userId);
    const updated = db.prepare('SELECT * FROM driver_profiles WHERE user_id = ?').get(userId) as Record<string, unknown>;
    res.json({ driverProfile: mapDriverProfile(updated) });
  });

  app.post('/api/driver/status', auth, requireRole('DRIVER'), (req: AuthRequest, res: Response) => {
    const userId = req.user!.id;
    const { isOnline, currentRegion } = req.body ?? {};

    const profile = db
      .prepare('SELECT * FROM driver_profiles WHERE user_id = ?')
      .get(userId) as Record<string, unknown> | undefined;

    if (!profile) {
      res.status(404).json({ error: 'Sürücü profili bulunamadı.' });
      return;
    }

    if (Boolean(isOnline) && profile.verification_status !== 'APPROVED') {
      res.status(403).json({
        error: 'Çevrimiçi olabilmek için sürücü belgelerinizin yönetici tarafından onaylanması gerekir.',
      });
      return;
    }

    db.prepare(`
      UPDATE driver_profiles
      SET is_online = ?, current_region = ?
      WHERE user_id = ?
    `).run(
      isOnline ? 1 : 0,
      currentRegion ? String(currentRegion) : String(profile.current_region),
      userId
    );

    const updated = db.prepare('SELECT * FROM driver_profiles WHERE user_id = ?').get(userId) as Record<string, unknown>;
    res.json({ driverProfile: mapDriverProfile(updated) });
  });

  app.get('/api/driver/applications', auth, requireRole('DRIVER'), (req: AuthRequest, res: Response) => {
    const userId = req.user!.id;
    const rows = db
      .prepare(`
        SELECT
          ra.id, ra.ride_id, ra.eta_minutes, ra.note, ra.status, ra.created_at,
          r.pickup_region, r.dropoff_region, r.category, r.status AS ride_status,
          r.estimated_price_min, r.estimated_price_max, r.commission_rate
        FROM ride_applications ra
        JOIN rides r ON r.id = ra.ride_id
        WHERE ra.driver_id = ?
        ORDER BY ra.created_at DESC
      `)
      .all(userId) as Array<Record<string, unknown>>;

    res.json({
      applications: rows.map((r) => ({
        id: String(r.id),
        rideId: String(r.ride_id),
        etaMinutes: Number(r.eta_minutes),
        note: String(r.note),
        status: r.status as ApplicationStatus,
        createdAt: String(r.created_at),
        pickupRegion: String(r.pickup_region),
        dropoffRegion: String(r.dropoff_region),
        category: r.category as VehicleCategory,
        rideStatus: r.ride_status as RideStatus,
        estimatedDriverEarningMin: Math.round(Number(r.estimated_price_min) * (1 - Number(r.commission_rate))),
        estimatedDriverEarningMax: Math.round(Number(r.estimated_price_max) * (1 - Number(r.commission_rate))),
      })),
    });
  });

  app.get('/api/driver/earnings', auth, requireRole('DRIVER'), (req: AuthRequest, res: Response) => {
    const userId = req.user!.id;
    const txRows = db
      .prepare('SELECT * FROM transactions WHERE driver_id = ? ORDER BY created_at DESC')
      .all(userId) as Array<Record<string, unknown>>;

    const transactions: FinancialTransaction[] = txRows.map((t) => ({
      id: String(t.id),
      rideId: String(t.ride_id),
      driverId: String(t.driver_id),
      passengerId: String(t.passenger_id),
      type: t.type as FinancialTransaction['type'],
      amount: Number(t.amount),
      description: String(t.description),
      createdAt: String(t.created_at),
    }));

    let totalGross = 0;
    let totalCommission = 0;
    let totalNet = 0;
    for (const tx of transactions) {
      if (tx.type === 'RIDE_PAYMENT') totalGross += tx.amount;
      if (tx.type === 'PLATFORM_COMMISSION') totalCommission += tx.amount;
      if (tx.type === 'DRIVER_PAYOUT') totalNet += tx.amount;
    }

    res.json({
      totalGross: Number(totalGross.toFixed(2)),
      totalCommission: Number(totalCommission.toFixed(2)),
      totalNet: Number(totalNet.toFixed(2)),
      transactions,
    });
  });

  // ==================== LIVE POOL & RIDE ROUTES ====================

  app.get('/api/pool', auth, (req: AuthRequest, res: Response) => {
    const { region, category } = req.query;
    const conditions = ["r.status = 'OPEN'"];
    const params: Array<string> = [];

    if (typeof region === 'string' && region.trim() !== '') {
      conditions.push('(r.pickup_region = ? OR r.dropoff_region = ?)');
      params.push(region.trim(), region.trim());
    }
    if (typeof category === 'string' && (category === 'TAXI' || category === 'PRIVATE_TRANSFER')) {
      conditions.push('r.category = ?');
      params.push(category);
    }

    const sql = `
      SELECT
        r.id, r.pickup_region, r.dropoff_region, r.category,
        r.passenger_count, r.luggage_count, r.vehicle_requirements,
        r.requested_time_label, r.scheduled_for, r.estimated_distance_km,
        r.estimated_price_min, r.estimated_price_max, r.commission_rate,
        r.status, r.created_at, r.expires_at,
        (SELECT COUNT(*) FROM ride_applications ra WHERE ra.ride_id = r.id) AS application_count,
        (SELECT ra2.status FROM ride_applications ra2 WHERE ra2.ride_id = r.id AND ra2.driver_id = ? LIMIT 1) AS my_application_status
      FROM rides r
      WHERE ${conditions.join(' AND ')}
      ORDER BY r.created_at DESC
    `;

    const rows = db.prepare(sql).all(req.user!.id, ...params) as Array<Record<string, unknown>>;

    const poolRides: AnonymizedPoolRide[] = rows.map((row) =>
      toAnonymizedPoolRide(
        row,
        Number(row.application_count),
        row.my_application_status ? (row.my_application_status as ApplicationStatus) : null
      )
    );

    res.json({ rides: poolRides });
  });

  app.post('/api/rides', auth, requireRole('PASSENGER'), (req: AuthRequest, res: Response) => {
    const passengerId = req.user!.id;
    const {
      pickupRegion,
      pickupAddress,
      dropoffRegion,
      dropoffAddress,
      category,
      passengerCount,
      luggageCount,
      vehicleRequirements,
      passengerNotes,
      requestedTimeLabel,
      scheduledFor,
      estimatedDistanceKm,
      exactPrice,
      paymentMethod,
    } = req.body ?? {};

    if (!pickupRegion || !pickupAddress || !dropoffRegion || !dropoffAddress) {
      res.status(400).json({ error: 'Alış ve varış bölge/adres bilgileri zorunludur.' });
      return;
    }

    const rideCategory: VehicleCategory =
      category === 'PRIVATE_TRANSFER' ? 'PRIVATE_TRANSFER' : 'TAXI';
    const distance = Math.max(1, Number(estimatedDistanceKm) || 12);
    const price = Math.max(
      100,
      Number(exactPrice) || Math.round(rideCategory === 'PRIVATE_TRANSFER' ? 350 + distance * 24 : 80 + distance * 22)
    );

    const rates = getCommissionRates(db);
    const commissionRate = rideCategory === 'PRIVATE_TRANSFER' ? rates.transfer : rates.taxi;
    const minPrice = Math.round(price * 0.9);
    const maxPrice = Math.round(price * 1.1);

    const rideId = `ride_${crypto.randomUUID()}`;
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresIso = new Date(now.getTime() + 30 * 60 * 1000).toISOString();

    db.prepare(`
      INSERT INTO rides (
        id, passenger_id, pickup_region, pickup_address, dropoff_region, dropoff_address,
        category, passenger_count, luggage_count, vehicle_requirements, passenger_notes,
        requested_time_label, scheduled_for, estimated_distance_km,
        estimated_price_min, estimated_price_max, exact_price,
        commission_rate, platform_commission, driver_net_earning,
        payment_method, payment_status, status, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 'PENDING', 'OPEN', ?, ?)
    `).run(
      rideId,
      passengerId,
      String(pickupRegion).trim(),
      String(pickupAddress).trim(),
      String(dropoffRegion).trim(),
      String(dropoffAddress).trim(),
      rideCategory,
      Math.max(1, Number(passengerCount) || 1),
      Math.max(0, Number(luggageCount) || 0),
      String(vehicleRequirements || 'Standart'),
      String(passengerNotes || ''),
      String(requestedTimeLabel || 'Hemen'),
      scheduledFor ? String(scheduledFor) : null,
      distance,
      minPrice,
      maxPrice,
      price,
      commissionRate,
      paymentMethod === 'CASH' ? 'CASH' : 'CARD',
      nowIso,
      expiresIso
    );

    logAudit(db, passengerId, 'PASSENGER', 'RIDE_CREATED', 'RIDE', rideId, {
      pickupRegion,
      dropoffRegion,
      category: rideCategory,
    });

    const rideRow = db.prepare('SELECT * FROM rides WHERE id = ?').get(rideId) as Record<string, unknown>;
    const anonymized = toAnonymizedPoolRide(rideRow, 0, null);
    wsManager?.broadcastToDriversAndAdmins({
      type: 'POOL_RIDE_ADDED',
      payload: anonymized,
    });

    const fullRide = getFullRideDetails(db, rideId);
    res.status(201).json({ ride: fullRide });
  });

  app.get('/api/rides/my', auth, (req: AuthRequest, res: Response) => {
    const userId = req.user!.id;
    const role = req.user!.role;

    let rows: Array<{ id: string }> = [];
    if (role === 'PASSENGER') {
      rows = db
        .prepare('SELECT id FROM rides WHERE passenger_id = ? ORDER BY created_at DESC')
        .all(userId) as Array<{ id: string }>;
    } else if (role === 'DRIVER') {
      rows = db
        .prepare('SELECT id FROM rides WHERE matched_driver_id = ? ORDER BY created_at DESC')
        .all(userId) as Array<{ id: string }>;
    } else {
      rows = db
        .prepare('SELECT id FROM rides ORDER BY created_at DESC LIMIT 50')
        .all() as Array<{ id: string }>;
    }

    const rides = rows
      .map((r) => getFullRideDetails(db, r.id))
      .filter((r): r is FullRideDetails => r !== null);

    res.json({ rides });
  });

  app.get('/api/rides/:id', auth, (req: AuthRequest, res: Response) => {
    const rideId = String(req.params.id);
    const rideRow = db
      .prepare('SELECT id, passenger_id, matched_driver_id FROM rides WHERE id = ?')
      .get(rideId) as { id: string; passenger_id: string; matched_driver_id: string | null } | undefined;

    if (!rideRow) {
      res.status(404).json({ error: 'Yolculuk bulunamadı.' });
      return;
    }

    const userId = req.user!.id;
    const role = req.user!.role;
    const isAuthorized =
      role === 'ADMIN' ||
      rideRow.passenger_id === userId ||
      rideRow.matched_driver_id === userId;

    if (!isAuthorized) {
      logAudit(db, userId, role, 'UNAUTHORIZED_ACCESS_ATTEMPT', 'RIDE', rideId, {
        reason: 'Attempted to view private ride details without match authorization',
      });
      res.status(403).json({
        error: 'Erişim reddedildi. Özel yolculuk detayları yalnızca eşleşen sürücüye ve yolcuya açıktır.',
      });
      return;
    }

    if (rideRow.matched_driver_id === userId || role === 'ADMIN') {
      logAudit(db, userId, role, 'PRIVATE_RIDE_VIEWED', 'RIDE', rideId);
    }

    const fullRide = getFullRideDetails(db, rideId);
    res.json({ ride: fullRide });
  });

  app.get('/api/rides/:id/applications', auth, (req: AuthRequest, res: Response) => {
    const rideId = String(req.params.id);
    const rideRow = db
      .prepare('SELECT id, passenger_id FROM rides WHERE id = ?')
      .get(rideId) as { id: string; passenger_id: string } | undefined;

    if (!rideRow) {
      res.status(404).json({ error: 'Yolculuk bulunamadı.' });
      return;
    }

    if (req.user!.role !== 'ADMIN' && rideRow.passenger_id !== req.user!.id) {
      res.status(403).json({ error: 'Başvuruları yalnızca ilgili yolcu veya yönetici görüntüleyebilir.' });
      return;
    }

    const appIds = db
      .prepare('SELECT id FROM ride_applications WHERE ride_id = ? ORDER BY created_at ASC')
      .all(rideId) as Array<{ id: string }>;

    const applications = appIds
      .map((a) => getApplicationView(db, a.id))
      .filter((a): a is RideApplicationView => a !== null);

    res.json({ applications });
  });

  app.post('/api/rides/:id/apply', auth, requireRole('DRIVER'), (req: AuthRequest, res: Response) => {
    const rideId = String(req.params.id);
    const driverId = req.user!.id;
    const { etaMinutes, note } = req.body ?? {};

    const profile = db
      .prepare('SELECT verification_status, is_online FROM driver_profiles WHERE user_id = ?')
      .get(driverId) as { verification_status: DriverVerificationStatus; is_online: number } | undefined;

    if (!profile || profile.verification_status !== 'APPROVED') {
      res.status(403).json({ error: 'Yalnızca onaylı sürücüler yolculuklara başvurabilir.' });
      return;
    }

    if (profile.is_online !== 1) {
      res.status(403).json({ error: 'Başvuru yapabilmek için çevrimiçi (ONLINE) olmalısınız.' });
      return;
    }

    const activeRide = db
      .prepare("SELECT id FROM rides WHERE matched_driver_id = ? AND status IN ('MATCHED', 'IN_PROGRESS')")
      .get(driverId);

    if (activeRide) {
      res.status(409).json({ error: 'Aktif bir yolculuğunuz varken yeni başvuruda bulunamazsınız.' });
      return;
    }

    const ride = db
      .prepare('SELECT id, passenger_id, status FROM rides WHERE id = ?')
      .get(rideId) as { id: string; passenger_id: string; status: RideStatus } | undefined;

    if (!ride) {
      res.status(404).json({ error: 'Yolculuk bulunamadı.' });
      return;
    }

    if (ride.status !== 'OPEN') {
      res.status(409).json({ error: 'Bu yolculuk artık başvuruya açık değil.' });
      return;
    }

    const existingApp = db
      .prepare('SELECT id FROM ride_applications WHERE ride_id = ? AND driver_id = ?')
      .get(rideId, driverId);

    if (existingApp) {
      res.status(409).json({ error: 'Bu yolculuğa zaten başvurdunuz.' });
      return;
    }

    const appId = `app_${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();

    try {
      db.prepare(`
        INSERT INTO ride_applications (id, ride_id, driver_id, eta_minutes, note, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'PENDING', ?)
      `).run(
        appId,
        rideId,
        driverId,
        Math.max(1, Number(etaMinutes) || 5),
        String(note || ''),
        nowIso
      );
    } catch {
      res.status(409).json({ error: 'Bu yolculuğa zaten başvurdunuz.' });
      return;
    }

    logAudit(db, driverId, 'DRIVER', 'DRIVER_APPLIED', 'RIDE', rideId, { applicationId: appId });

    const countRow = db
      .prepare('SELECT COUNT(*) as cnt FROM ride_applications WHERE ride_id = ?')
      .get(rideId) as { cnt: number };

    const appView = getApplicationView(db, appId)!;

    wsManager?.sendToUser(ride.passenger_id, {
      type: 'APPLICATION_RECEIVED',
      payload: appView,
    });

    wsManager?.broadcastToDriversAndAdmins({
      type: 'POOL_RIDE_UPDATED',
      payload: {
        rideId,
        applicationCount: countRow.cnt,
        status: 'OPEN',
      },
    });

    res.status(201).json({ application: appView });
  });

  app.post('/api/rides/:id/select-driver', auth, requireRole('PASSENGER'), (req: AuthRequest, res: Response) => {
    const rideId = String(req.params.id);
    const passengerId = req.user!.id;
    const { applicationId } = req.body ?? {};

    if (!applicationId) {
      res.status(400).json({ error: 'Seçilecek başvuru kimliği (applicationId) gereklidir.' });
      return;
    }

    let matchedDriverId = '';
    let rejectedDriverIds: string[] = [];

    db.exec('BEGIN IMMEDIATE');
    try {
      const ride = db
        .prepare('SELECT id, passenger_id, status, exact_price, commission_rate FROM rides WHERE id = ?')
        .get(rideId) as
        | {
            id: string;
            passenger_id: string;
            status: RideStatus;
            exact_price: number;
            commission_rate: number;
          }
        | undefined;

      if (!ride) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Yolculuk bulunamadı.' });
        return;
      }

      if (ride.passenger_id !== passengerId) {
        db.exec('ROLLBACK');
        res.status(403).json({ error: 'Yalnızca kendi yolculuğunuz için sürücü seçebilirsiniz.' });
        return;
      }

      if (ride.status !== 'OPEN') {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Bu yolculuk zaten eşleşmiş veya kapatılmıştır.' });
        return;
      }

      const appRow = db
        .prepare('SELECT id, ride_id, driver_id, status FROM ride_applications WHERE id = ? AND ride_id = ?')
        .get(String(applicationId), rideId) as
        | { id: string; ride_id: string; driver_id: string; status: ApplicationStatus }
        | undefined;

      if (!appRow) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Başvuru bulunamadı.' });
        return;
      }

      if (appRow.status !== 'PENDING') {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Bu başvuru artık geçerli değil.' });
        return;
      }

      const driverProfile = db
        .prepare('SELECT verification_status FROM driver_profiles WHERE user_id = ?')
        .get(appRow.driver_id) as { verification_status: DriverVerificationStatus } | undefined;

      if (!driverProfile || driverProfile.verification_status !== 'APPROVED') {
        db.exec('ROLLBACK');
        res.status(400).json({ error: 'Seçilen sürücü onaylı değil.' });
        return;
      }

      const driverBusy = db
        .prepare("SELECT id FROM rides WHERE matched_driver_id = ? AND status IN ('MATCHED', 'IN_PROGRESS')")
        .get(appRow.driver_id);

      if (driverBusy) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Seçilen sürücü şu anda başka bir aktif yolculukta.' });
        return;
      }

      matchedDriverId = appRow.driver_id;
      const nowIso = new Date().toISOString();
      const platformCommission = Number((ride.exact_price * ride.commission_rate).toFixed(2));
      const driverNetEarning = Number((ride.exact_price - platformCommission).toFixed(2));

      db.prepare(`
        UPDATE rides SET
          status = 'MATCHED',
          matched_driver_id = ?,
          matched_application_id = ?,
          matched_at = ?,
          platform_commission = ?,
          driver_net_earning = ?
        WHERE id = ? AND status = 'OPEN'
      `).run(matchedDriverId, appRow.id, nowIso, platformCommission, driverNetEarning, rideId);

      db.prepare("UPDATE ride_applications SET status = 'ACCEPTED' WHERE id = ?").run(appRow.id);

      const otherApps = db
        .prepare("SELECT driver_id FROM ride_applications WHERE ride_id = ? AND id != ? AND status = 'PENDING'")
        .all(rideId, appRow.id) as Array<{ driver_id: string }>;

      rejectedDriverIds = otherApps.map((a) => a.driver_id);

      db.prepare("UPDATE ride_applications SET status = 'REJECTED' WHERE ride_id = ? AND id != ?").run(
        rideId,
        appRow.id
      );

      logAudit(db, passengerId, 'PASSENGER', 'MATCH_CONFIRMED', 'RIDE', rideId, {
        matchedDriverId,
        applicationId: appRow.id,
        platformCommission,
        driverNetEarning,
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      res.status(500).json({ error: 'Eşleştirme sırasında bir hata oluştu.' });
      return;
    }

    const fullRide = getFullRideDetails(db, rideId)!;

    wsManager?.broadcastToDriversAndAdmins({
      type: 'POOL_RIDE_REMOVED',
      payload: { rideId, reason: 'MATCHED' },
    });

    wsManager?.sendToUser(matchedDriverId, {
      type: 'APPLICATION_ACCEPTED',
      payload: { rideId, ride: fullRide },
    });

    for (const rejDriverId of rejectedDriverIds) {
      wsManager?.sendToUser(rejDriverId, {
        type: 'APPLICATION_REJECTED',
        payload: { rideId },
      });
    }

    wsManager?.sendToUser(passengerId, {
      type: 'RIDE_STATUS_CHANGED',
      payload: { rideId, status: 'MATCHED', ride: fullRide },
    });

    res.json({ ride: fullRide });
  });

  app.post('/api/rides/:id/start', auth, requireRole('DRIVER'), (req: AuthRequest, res: Response) => {
    const rideId = String(req.params.id);
    const driverId = req.user!.id;

    const ride = db
      .prepare('SELECT id, passenger_id, matched_driver_id, status FROM rides WHERE id = ?')
      .get(rideId) as
      | { id: string; passenger_id: string; matched_driver_id: string | null; status: RideStatus }
      | undefined;

    if (!ride) {
      res.status(404).json({ error: 'Yolculuk bulunamadı.' });
      return;
    }

    if (ride.matched_driver_id !== driverId) {
      res.status(403).json({ error: 'Yalnızca eşleşen sürücü yolculuğu başlatabilir.' });
      return;
    }

    if (ride.status !== 'MATCHED') {
      res.status(409).json({ error: 'Yolculuk yalnızca MATCHED durumundayken başlatılabilir.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare("UPDATE rides SET status = 'IN_PROGRESS', started_at = ? WHERE id = ?").run(nowIso, rideId);
    logAudit(db, driverId, 'DRIVER', 'RIDE_STARTED', 'RIDE', rideId);

    const fullRide = getFullRideDetails(db, rideId)!;
    wsManager?.sendToUser(ride.passenger_id, {
      type: 'RIDE_STATUS_CHANGED',
      payload: { rideId, status: 'IN_PROGRESS', ride: fullRide },
    });
    wsManager?.sendToUser(driverId, {
      type: 'RIDE_STATUS_CHANGED',
      payload: { rideId, status: 'IN_PROGRESS', ride: fullRide },
    });

    res.json({ ride: fullRide });
  });

  app.post('/api/rides/:id/complete', auth, (req: AuthRequest, res: Response) => {
    const rideId = String(req.params.id);
    const userId = req.user!.id;
    const role = req.user!.role;

    let passengerId = '';
    let matchedDriverId = '';

    db.exec('BEGIN IMMEDIATE');
    try {
      const ride = db
        .prepare(`
          SELECT id, passenger_id, matched_driver_id, status, pickup_region, dropoff_region,
                 exact_price, commission_rate, platform_commission, driver_net_earning
          FROM rides WHERE id = ?
        `)
        .get(rideId) as
        | {
            id: string;
            passenger_id: string;
            matched_driver_id: string | null;
            status: RideStatus;
            pickup_region: string;
            dropoff_region: string;
            exact_price: number;
            commission_rate: number;
            platform_commission: number;
            driver_net_earning: number;
          }
        | undefined;

      if (!ride) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Yolculuk bulunamadı.' });
        return;
      }

      if (ride.passenger_id !== userId && ride.matched_driver_id !== userId) {
        db.exec('ROLLBACK');
        res.status(403).json({ error: 'Bu yolculuğu tamamlama yetkiniz yok.' });
        return;
      }

      if (ride.status !== 'MATCHED' && ride.status !== 'IN_PROGRESS') {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Yolculuk yalnızca MATCHED veya IN_PROGRESS durumundayken tamamlanabilir.' });
        return;
      }

      if (!ride.matched_driver_id) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Eşleşmiş sürücü bulunamadı.' });
        return;
      }

      passengerId = ride.passenger_id;
      matchedDriverId = ride.matched_driver_id;
      const nowIso = new Date().toISOString();

      db.prepare(`
        UPDATE rides SET
          status = 'COMPLETED',
          completed_at = ?,
          payment_status = 'PAID'
        WHERE id = ?
      `).run(nowIso, rideId);

      const insertTx = db.prepare(`
        INSERT INTO transactions (id, ride_id, driver_id, passenger_id, type, amount, description, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      insertTx.run(
        `tx_${crypto.randomUUID()}`,
        rideId,
        matchedDriverId,
        passengerId,
        'RIDE_PAYMENT',
        ride.exact_price,
        `Yolculuk ödemesi (${ride.pickup_region} → ${ride.dropoff_region})`,
        nowIso
      );

      insertTx.run(
        `tx_${crypto.randomUUID()}`,
        rideId,
        matchedDriverId,
        passengerId,
        'PLATFORM_COMMISSION',
        ride.platform_commission,
        `Platform komisyonu (%${Math.round(ride.commission_rate * 100)})`,
        nowIso
      );

      insertTx.run(
        `tx_${crypto.randomUUID()}`,
        rideId,
        matchedDriverId,
        passengerId,
        'DRIVER_PAYOUT',
        ride.driver_net_earning,
        'Sürücü net hak edişi',
        nowIso
      );

      db.prepare('UPDATE users SET completed_trips = completed_trips + 1 WHERE id = ?').run(passengerId);
      db.prepare('UPDATE users SET completed_trips = completed_trips + 1 WHERE id = ?').run(matchedDriverId);

      logAudit(db, userId, role, 'RIDE_COMPLETED', 'RIDE', rideId, {
        exactPrice: ride.exact_price,
        platformCommission: ride.platform_commission,
        driverNetEarning: ride.driver_net_earning,
      });

      db.exec('COMMIT');
    } catch {
      db.exec('ROLLBACK');
      res.status(500).json({ error: 'Yolculuk tamamlanırken hata oluştu.' });
      return;
    }

    const fullRide = getFullRideDetails(db, rideId)!;
    wsManager?.sendToUser(passengerId, {
      type: 'RIDE_STATUS_CHANGED',
      payload: { rideId, status: 'COMPLETED', ride: fullRide },
    });
    wsManager?.sendToUser(matchedDriverId, {
      type: 'RIDE_STATUS_CHANGED',
      payload: { rideId, status: 'COMPLETED', ride: fullRide },
    });

    res.json({ ride: fullRide });
  });

  app.post('/api/rides/:id/cancel', auth, (req: AuthRequest, res: Response) => {
    const rideId = String(req.params.id);
    const userId = req.user!.id;
    const role = req.user!.role;
    const { reason } = req.body ?? {};

    const ride = db
      .prepare('SELECT id, passenger_id, matched_driver_id, status FROM rides WHERE id = ?')
      .get(rideId) as
      | { id: string; passenger_id: string; matched_driver_id: string | null; status: RideStatus }
      | undefined;

    if (!ride) {
      res.status(404).json({ error: 'Yolculuk bulunamadı.' });
      return;
    }

    const canCancel =
      role === 'ADMIN' || ride.passenger_id === userId || ride.matched_driver_id === userId;

    if (!canCancel) {
      res.status(403).json({ error: 'Bu yolculuğu iptal etme yetkiniz yok.' });
      return;
    }

    if (ride.status === 'COMPLETED' || ride.status === 'CANCELLED') {
      res.status(409).json({ error: 'Tamamlanmış veya zaten iptal edilmiş yolculuk iptal edilemez.' });
      return;
    }

    const wasOpen = ride.status === 'OPEN';
    const nowIso = new Date().toISOString();

    db.prepare(`
      UPDATE rides SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?
      WHERE id = ?
    `).run(nowIso, String(reason || 'Kullanıcı tarafından iptal edildi'), rideId);

    db.prepare("UPDATE ride_applications SET status = 'WITHDRAWN' WHERE ride_id = ? AND status = 'PENDING'").run(rideId);

    logAudit(db, userId, role, 'RIDE_CANCELLED', 'RIDE', rideId, { reason: reason || null });

    if (wasOpen) {
      wsManager?.broadcastToDriversAndAdmins({
        type: 'POOL_RIDE_REMOVED',
        payload: { rideId, reason: 'CANCELLED' },
      });
    }

    const fullRide = getFullRideDetails(db, rideId)!;
    wsManager?.sendToUser(ride.passenger_id, {
      type: 'RIDE_STATUS_CHANGED',
      payload: { rideId, status: 'CANCELLED', ride: fullRide },
    });
    if (ride.matched_driver_id) {
      wsManager?.sendToUser(ride.matched_driver_id, {
        type: 'RIDE_STATUS_CHANGED',
        payload: { rideId, status: 'CANCELLED', ride: fullRide },
      });
    }

    res.json({ ride: fullRide });
  });

  app.post('/api/rides/:id/rate', auth, (req: AuthRequest, res: Response) => {
    const rideId = String(req.params.id);
    const userId = req.user!.id;
    const { score, comment } = req.body ?? {};

    const numScore = Number(score);
    if (!Number.isInteger(numScore) || numScore < 1 || numScore > 5) {
      res.status(400).json({ error: 'Puan 1 ile 5 arasında tam sayı olmalıdır.' });
      return;
    }

    const ride = db
      .prepare('SELECT id, passenger_id, matched_driver_id, status FROM rides WHERE id = ?')
      .get(rideId) as
      | { id: string; passenger_id: string; matched_driver_id: string | null; status: RideStatus }
      | undefined;

    if (!ride) {
      res.status(404).json({ error: 'Yolculuk bulunamadı.' });
      return;
    }

    if (ride.status !== 'COMPLETED') {
      res.status(400).json({ error: 'Yalnızca tamamlanmış yolculuklar puanlanabilir.' });
      return;
    }

    if (ride.passenger_id !== userId && ride.matched_driver_id !== userId) {
      res.status(403).json({ error: 'Bu yolculuğu puanlama yetkiniz yok.' });
      return;
    }

    const toUserId = ride.passenger_id === userId ? ride.matched_driver_id : ride.passenger_id;
    if (!toUserId) {
      res.status(400).json({ error: 'Puanlanacak karşı taraf bulunamadı.' });
      return;
    }

    try {
      db.prepare(`
        INSERT INTO ratings (id, ride_id, from_user_id, to_user_id, score, comment, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        `rat_${crypto.randomUUID()}`,
        rideId,
        userId,
        toUserId,
        numScore,
        String(comment || ''),
        new Date().toISOString()
      );
    } catch {
      res.status(409).json({ error: 'Bu yolculuğu zaten puanladınız.' });
      return;
    }

    const stats = db
      .prepare('SELECT AVG(score) as avg_score, COUNT(*) as cnt FROM ratings WHERE to_user_id = ?')
      .get(toUserId) as { avg_score: number; cnt: number };

    const roundedRating = Number((stats.avg_score || 5).toFixed(2));
    db.prepare('UPDATE users SET rating = ?, rating_count = ? WHERE id = ?').run(
      roundedRating,
      stats.cnt,
      toUserId
    );

    res.json({ ok: true, rating: roundedRating, ratingCount: stats.cnt });
  });

  // ==================== ADMIN ROUTES ====================

  app.get('/api/admin/overview', auth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
    const totalPassengers = (
      db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'PASSENGER'").get() as { c: number }
    ).c;
    const totalDrivers = (
      db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'DRIVER'").get() as { c: number }
    ).c;
    const approvedDrivers = (
      db.prepare("SELECT COUNT(*) as c FROM driver_profiles WHERE verification_status = 'APPROVED'").get() as {
        c: number;
      }
    ).c;
    const pendingDriverApprovals = (
      db.prepare("SELECT COUNT(*) as c FROM driver_profiles WHERE verification_status = 'PENDING'").get() as {
        c: number;
      }
    ).c;
    const onlineDrivers = (
      db.prepare('SELECT COUNT(*) as c FROM driver_profiles WHERE is_online = 1').get() as { c: number }
    ).c;

    const openRides = (
      db.prepare("SELECT COUNT(*) as c FROM rides WHERE status = 'OPEN'").get() as { c: number }
    ).c;
    const activeRides = (
      db.prepare("SELECT COUNT(*) as c FROM rides WHERE status IN ('MATCHED', 'IN_PROGRESS')").get() as {
        c: number;
      }
    ).c;
    const completedRides = (
      db.prepare("SELECT COUNT(*) as c FROM rides WHERE status = 'COMPLETED'").get() as { c: number }
    ).c;
    const cancelledRides = (
      db.prepare("SELECT COUNT(*) as c FROM rides WHERE status = 'CANCELLED'").get() as { c: number }
    ).c;

    const txSums = db
      .prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN type = 'RIDE_PAYMENT' THEN amount ELSE 0 END), 0) AS gross,
          COALESCE(SUM(CASE WHEN type = 'PLATFORM_COMMISSION' THEN amount ELSE 0 END), 0) AS commission,
          COALESCE(SUM(CASE WHEN type = 'DRIVER_PAYOUT' THEN amount ELSE 0 END), 0) AS payouts
        FROM transactions
      `)
      .get() as { gross: number; commission: number; payouts: number };

    const rates = getCommissionRates(db);

    const regionalStats = ISTANBUL_REGIONS.map((region) => {
      const drvCount = (
        db
          .prepare('SELECT COUNT(*) as c FROM driver_profiles WHERE is_online = 1 AND current_region = ?')
          .get(region) as { c: number }
      ).c;
      const openCount = (
        db
          .prepare("SELECT COUNT(*) as c FROM rides WHERE status = 'OPEN' AND pickup_region = ?")
          .get(region) as { c: number }
      ).c;
      const activeCount = (
        db
          .prepare(
            "SELECT COUNT(*) as c FROM rides WHERE status IN ('MATCHED', 'IN_PROGRESS') AND pickup_region = ?"
          )
          .get(region) as { c: number }
      ).c;

      return {
        region,
        onlineDrivers: drvCount,
        openRides: openCount,
        activeRides: activeCount,
      };
    });

    const overview: AdminOverviewStats = {
      totalPassengers,
      totalDrivers,
      approvedDrivers,
      pendingDriverApprovals,
      onlineDrivers,
      openRides,
      activeRides,
      completedRides,
      cancelledRides,
      totalGrossVolume: Number(txSums.gross.toFixed(2)),
      totalPlatformCommission: Number(txSums.commission.toFixed(2)),
      totalDriverPayouts: Number(txSums.payouts.toFixed(2)),
      commissionRateTaxi: rates.taxi,
      commissionRateTransfer: rates.transfer,
      regionalStats,
    };

    res.json(overview);
  });

  app.get('/api/admin/drivers', auth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
    const rows = db
      .prepare(`
        SELECT u.*, dp.*
        FROM users u
        JOIN driver_profiles dp ON dp.user_id = u.id
        WHERE u.role = 'DRIVER'
        ORDER BY u.created_at DESC
      `)
      .all() as Array<Record<string, unknown>>;

    res.json({
      drivers: rows.map((r) => ({
        user: mapUserPublic(r),
        profile: mapDriverProfile(r),
      })),
    });
  });

  app.post('/api/admin/drivers/:userId/verify', auth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
    const targetUserId = String(req.params.userId);
    const { status, rejectionReason } = req.body ?? {};

    const statusMap: Record<string, DriverVerificationStatus> = {
      APPROVE: 'APPROVED',
      APPROVED: 'APPROVED',
      REJECT: 'REJECTED',
      REJECTED: 'REJECTED',
      SUSPEND: 'SUSPENDED',
      SUSPENDED: 'SUSPENDED',
      PENDING: 'PENDING',
    };

    const nextStatus = statusMap[String(status || '').toUpperCase()];
    if (!nextStatus) {
      res.status(400).json({ error: 'Geçersiz doğrulama durumu.' });
      return;
    }

    const existing = db
      .prepare('SELECT user_id FROM driver_profiles WHERE user_id = ?')
      .get(targetUserId);

    if (!existing) {
      res.status(404).json({ error: 'Sürücü profili bulunamadı.' });
      return;
    }

    const nowIso = new Date().toISOString();
    if (nextStatus === 'APPROVED') {
      db.prepare(`
        UPDATE driver_profiles
        SET verification_status = 'APPROVED', rejection_reason = NULL, verified_at = ?
        WHERE user_id = ?
      `).run(nowIso, targetUserId);
    } else {
      db.prepare(`
        UPDATE driver_profiles
        SET verification_status = ?, rejection_reason = ?, is_online = 0
        WHERE user_id = ?
      `).run(nextStatus, rejectionReason ? String(rejectionReason) : null, targetUserId);
    }

    logAudit(db, req.user!.id, 'ADMIN', 'DRIVER_VERIFICATION_UPDATED', 'DRIVER', targetUserId, {
      status: nextStatus,
      rejectionReason: rejectionReason || null,
    });

    const updated = db
      .prepare('SELECT * FROM driver_profiles WHERE user_id = ?')
      .get(targetUserId) as Record<string, unknown>;

    res.json({ driverProfile: mapDriverProfile(updated) });
  });

  app.get('/api/admin/rides', auth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
    const rows = db
      .prepare('SELECT id FROM rides ORDER BY created_at DESC LIMIT 100')
      .all() as Array<{ id: string }>;

    const rides = rows
      .map((r) => getFullRideDetails(db, r.id))
      .filter((r): r is FullRideDetails => r !== null);

    res.json({ rides });
  });

  app.get('/api/admin/transactions', auth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
    const rows = db
      .prepare('SELECT * FROM transactions ORDER BY created_at DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;

    const transactions: FinancialTransaction[] = rows.map((t) => ({
      id: String(t.id),
      rideId: String(t.ride_id),
      driverId: String(t.driver_id),
      passengerId: String(t.passenger_id),
      type: t.type as FinancialTransaction['type'],
      amount: Number(t.amount),
      description: String(t.description),
      createdAt: String(t.created_at),
    }));

    res.json({ transactions });
  });

  app.get('/api/admin/audit-logs', auth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
    const rows = db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;

    const logs: AuditLogEntry[] = rows.map((l) => ({
      id: String(l.id),
      actorId: l.actor_id ? String(l.actor_id) : null,
      actorRole: l.actor_role ? String(l.actor_role) : null,
      action: String(l.action),
      targetType: String(l.target_type),
      targetId: String(l.target_id),
      metadata: String(l.metadata),
      createdAt: String(l.created_at),
    }));

    res.json({ logs });
  });

  app.put('/api/admin/settings', auth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
    const { commissionRateTaxi, commissionRateTransfer } = req.body ?? {};
    const nowIso = new Date().toISOString();

    if (commissionRateTaxi !== undefined) {
      const rate = Number(commissionRateTaxi);
      if (Number.isNaN(rate) || rate < 0 || rate > 0.5) {
        res.status(400).json({ error: 'Taksi komisyon oranı 0 ile 0.5 arasında olmalıdır.' });
        return;
      }
      db.prepare(
        "INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('commission_rate_taxi', ?, ?)"
      ).run(String(rate), nowIso);
    }

    if (commissionRateTransfer !== undefined) {
      const rate = Number(commissionRateTransfer);
      if (Number.isNaN(rate) || rate < 0 || rate > 0.5) {
        res.status(400).json({ error: 'Özel transfer komisyon oranı 0 ile 0.5 arasında olmalıdır.' });
        return;
      }
      db.prepare(
        "INSERT OR REPLACE INTO system_settings (key, value, updated_at) VALUES ('commission_rate_transfer', ?, ?)"
      ).run(String(rate), nowIso);
    }

    logAudit(db, req.user!.id, 'ADMIN', 'SETTINGS_UPDATED', 'SYSTEM', 'commission_rates', {
      commissionRateTaxi,
      commissionRateTransfer,
    });

    const rates = getCommissionRates(db);
    res.json({
      commissionRateTaxi: rates.taxi,
      commissionRateTransfer: rates.transfer,
    });
  });

  // ==================== SUPPORT TICKETS ====================

  app.post('/api/tickets', auth, requireRole('PASSENGER', 'DRIVER'), (req: AuthRequest, res: Response) => {
    const { rideId, category, subject, description } = req.body ?? {};

    if (!category || !ALLOWED_TICKET_CATEGORIES.has(category)) {
      res.status(400).json({ error: 'Geçersiz destek talebi kategorisi.' });
      return;
    }

    const cleanSubject = typeof subject === 'string' ? subject.trim() : '';
    const cleanDescription = typeof description === 'string' ? description.trim() : '';
    if (!cleanSubject || !cleanDescription) {
      res.status(400).json({ error: 'Konu ve açıklama alanları zorunludur.' });
      return;
    }

    let cleanRideId: string | null = null;
    if (rideId !== undefined && rideId !== null && String(rideId).trim() !== '') {
      cleanRideId = String(rideId).trim();
      const rideExists = db.prepare('SELECT id FROM rides WHERE id = ?').get(cleanRideId);
      if (!rideExists) {
        res.status(404).json({ error: 'İlgili yolculuk bulunamadı.' });
        return;
      }
    }

    const ticketId = `tkt_${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO support_tickets (
        id, user_id, ride_id, category, subject, description, status, admin_resolution, created_at, resolved_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'OPEN', NULL, ?, NULL)
    `).run(ticketId, req.user!.id, cleanRideId, category, cleanSubject, cleanDescription, nowIso);

    logAudit(db, req.user!.id, req.user!.role, 'TICKET_CREATED', 'TICKET', ticketId, {
      category,
      rideId: cleanRideId,
    });

    const row = db
      .prepare(`
        SELECT st.*, u.full_name AS user_name, u.role AS user_role
        FROM support_tickets st
        JOIN users u ON u.id = st.user_id
        WHERE st.id = ?
      `)
      .get(ticketId) as Record<string, unknown>;

    res.status(201).json({ ticket: mapSupportTicket(row) });
  });

  app.get('/api/tickets/my', auth, (req: AuthRequest, res: Response) => {
    const rows = db
      .prepare(`
        SELECT st.*, u.full_name AS user_name, u.role AS user_role
        FROM support_tickets st
        JOIN users u ON u.id = st.user_id
        WHERE st.user_id = ?
        ORDER BY st.created_at DESC
      `)
      .all(req.user!.id) as Array<Record<string, unknown>>;

    res.json({ tickets: rows.map(mapSupportTicket) });
  });

  app.get('/api/admin/tickets', auth, requireRole('ADMIN'), (_req: AuthRequest, res: Response) => {
    const rows = db
      .prepare(`
        SELECT st.*, u.full_name AS user_name, u.role AS user_role
        FROM support_tickets st
        JOIN users u ON u.id = st.user_id
        ORDER BY st.created_at DESC
      `)
      .all() as Array<Record<string, unknown>>;

    res.json({ tickets: rows.map(mapSupportTicket) });
  });

  app.post('/api/admin/tickets/:id/resolve', auth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
    const ticketId = String(req.params.id);
    const { status, adminResolution } = req.body ?? {};

    const allowedStatuses: TicketStatus[] = ['IN_REVIEW', 'RESOLVED', 'REJECTED'];
    if (!status || !allowedStatuses.includes(status)) {
      res.status(400).json({ error: 'Geçersiz talep durumu (IN_REVIEW, RESOLVED veya REJECTED olmalıdır).' });
      return;
    }

    const cleanResolution = typeof adminResolution === 'string' ? adminResolution.trim() : '';
    if (!cleanResolution) {
      res.status(400).json({ error: 'Yönetici çözüm açıklaması zorunludur.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM support_tickets WHERE id = ?').get(ticketId);
    if (!existing) {
      res.status(404).json({ error: 'Destek talebi bulunamadı.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const resolvedAt = status === 'RESOLVED' || status === 'REJECTED' ? nowIso : null;

    db.prepare(`
      UPDATE support_tickets
      SET status = ?, admin_resolution = ?, resolved_at = ?
      WHERE id = ?
    `).run(status, cleanResolution, resolvedAt, ticketId);

    logAudit(db, req.user!.id, 'ADMIN', 'TICKET_RESOLVED', 'TICKET', ticketId, {
      status,
      adminResolution: cleanResolution,
    });

    const updatedRow = db
      .prepare(`
        SELECT st.*, u.full_name AS user_name, u.role AS user_role
        FROM support_tickets st
        JOIN users u ON u.id = st.user_id
        WHERE st.id = ?
      `)
      .get(ticketId) as Record<string, unknown>;

    const ticket = mapSupportTicket(updatedRow);
    wsManager?.sendToUser(ticket.userId, {
      type: 'TICKET_UPDATED',
      payload: ticket,
    });

    res.json({ ticket });
  });

  // ==================== REAL-TIME DRIVER LOCATION ====================

  app.post('/api/driver/location', auth, requireRole('DRIVER'), (req: AuthRequest, res: Response) => {
    const { rideId, lat, lng, heading } = req.body ?? {};

    if (!rideId || typeof rideId !== 'string') {
      res.status(400).json({ error: 'rideId zorunludur.' });
      return;
    }

    if (typeof lat !== 'number' || !Number.isFinite(lat) || typeof lng !== 'number' || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Geçerli enlem (lat) ve boylam (lng) koordinatları gereklidir.' });
      return;
    }

    const ride = db
      .prepare('SELECT id, passenger_id, matched_driver_id, status FROM rides WHERE id = ?')
      .get(rideId) as
      | { id: string; passenger_id: string; matched_driver_id: string | null; status: RideStatus }
      | undefined;

    if (!ride) {
      res.status(404).json({ error: 'Yolculuk bulunamadı.' });
      return;
    }

    if (ride.matched_driver_id !== req.user!.id) {
      res.status(403).json({ error: 'Yalnızca eşleşen sürücü konum paylaşabilir.' });
      return;
    }

    if (ride.status !== 'MATCHED' && ride.status !== 'IN_PROGRESS') {
      res.status(409).json({ error: 'Konum yalnızca MATCHED veya IN_PROGRESS yolculuklarda paylaşılabilir.' });
      return;
    }

    const location: DriverLocationUpdate = {
      rideId: ride.id,
      driverId: req.user!.id,
      lat,
      lng,
      ...(heading !== undefined && typeof heading === 'number' && Number.isFinite(heading) ? { heading } : {}),
      updatedAt: new Date().toISOString(),
    };

    latestDriverLocations.set(ride.id, location);

    wsManager?.sendToUser(ride.passenger_id, {
      type: 'DRIVER_LOCATION_UPDATED',
      payload: location,
    });
    wsManager?.broadcastToAdmins({
      type: 'DRIVER_LOCATION_UPDATED',
      payload: location,
    });

    res.json({ ok: true, location });
  });

  // ==================== ADMIN REFUND ====================

  app.post('/api/admin/rides/:id/refund', auth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
    const rideId = String(req.params.id);
    const { reason } = req.body ?? {};
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';

    if (!cleanReason) {
      res.status(400).json({ error: 'İade nedeni (reason) zorunludur.' });
      return;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const ride = db
        .prepare(`
          SELECT id, passenger_id, matched_driver_id, status, payment_status, exact_price, pickup_region, dropoff_region
          FROM rides WHERE id = ?
        `)
        .get(rideId) as
        | {
            id: string;
            passenger_id: string;
            matched_driver_id: string | null;
            status: RideStatus;
            payment_status: 'PENDING' | 'PAID' | 'REFUNDED';
            exact_price: number;
            pickup_region: string;
            dropoff_region: string;
          }
        | undefined;

      if (!ride) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Yolculuk bulunamadı.' });
        return;
      }

      if (ride.status !== 'COMPLETED' && ride.status !== 'CANCELLED') {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Yalnızca COMPLETED veya CANCELLED yolculuklar iade edilebilir.' });
        return;
      }

      if (ride.payment_status === 'REFUNDED') {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Bu yolculuk zaten iade edilmiştir.' });
        return;
      }

      const nowIso = new Date().toISOString();
      db.prepare("UPDATE rides SET payment_status = 'REFUNDED' WHERE id = ?").run(rideId);

      const txDriverId = ride.matched_driver_id ?? ride.passenger_id;
      db.prepare(`
        INSERT INTO transactions (id, ride_id, driver_id, passenger_id, type, amount, description, created_at)
        VALUES (?, ?, ?, ?, 'REFUND', ?, ?, ?)
      `).run(
        `tx_${crypto.randomUUID()}`,
        rideId,
        txDriverId,
        ride.passenger_id,
        ride.exact_price,
        `İade (${ride.pickup_region} → ${ride.dropoff_region}): ${cleanReason}`,
        nowIso
      );

      logAudit(db, req.user!.id, 'ADMIN', 'RIDE_REFUNDED', 'RIDE', rideId, {
        reason: cleanReason,
        amount: ride.exact_price,
      });

      db.exec('COMMIT');
    } catch {
      db.exec('ROLLBACK');
      res.status(500).json({ error: 'İade işlemi sırasında bir hata oluştu.' });
      return;
    }

    const fullRide = getFullRideDetails(db, rideId)!;
    res.json({ ride: fullRide });
  });

  // ==================== DOCUMENT UPLOAD & SERVING ====================

  app.post('/api/driver/documents/upload', auth, requireRole('DRIVER'), (req: AuthRequest, res: Response) => {
    const { docType, mimeType, contentBase64 } = req.body ?? {};

    if (!docType || typeof docType !== 'string' || !DOC_TYPE_COLUMN[docType]) {
      res.status(400).json({ error: 'Geçersiz belge türü (docType).' });
      return;
    }

    if (!mimeType || typeof mimeType !== 'string' || !MIME_TO_EXT[mimeType]) {
      res.status(400).json({ error: 'Desteklenmeyen dosya türü. Yalnızca PNG, JPEG, PDF veya WEBP yüklenebilir.' });
      return;
    }

    if (typeof contentBase64 !== 'string' || !contentBase64.trim()) {
      res.status(400).json({ error: 'Dosya içeriği (contentBase64) zorunludur.' });
      return;
    }

    const cleanBase64 = contentBase64.trim().replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');

    if (buffer.length === 0) {
      res.status(400).json({ error: 'Geçersiz veya boş dosya içeriği.' });
      return;
    }

    if (buffer.length > 2 * 1024 * 1024) {
      res.status(400).json({ error: 'Dosya boyutu en fazla 2MB olabilir.' });
      return;
    }

    const ext = MIME_TO_EXT[mimeType];
    const savedName = `${req.user!.id}-${docType}-${Date.now()}.${ext}`;
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    const filePath = path.join(UPLOADS_DIR, savedName);
    fs.writeFileSync(filePath, buffer);

    const url = `/api/uploads/${savedName}`;
    const column = DOC_TYPE_COLUMN[docType];
    db.prepare(`UPDATE driver_profiles SET ${column} = ? WHERE user_id = ?`).run(url, req.user!.id);

    logAudit(db, req.user!.id, 'DRIVER', 'DRIVER_DOCUMENT_UPLOADED', 'DRIVER', req.user!.id, {
      docType,
      savedName,
      mimeType,
      sizeBytes: buffer.length,
    });

    const updated = db
      .prepare('SELECT * FROM driver_profiles WHERE user_id = ?')
      .get(req.user!.id) as Record<string, unknown>;

    res.json({
      url,
      driverProfile: mapDriverProfile(updated),
    });
  });

  app.get('/api/uploads/:filename', auth, (req: AuthRequest, res: Response) => {
    const rawFilename = String(req.params.filename || '');

    if (!/^[a-zA-Z0-9_-]+\.(png|jpg|pdf|webp)$/.test(rawFilename)) {
      res.status(400).json({ error: 'Geçersiz dosya adı.' });
      return;
    }

    const isAdmin = req.user!.role === 'ADMIN';
    const isOwnerDriver = req.user!.role === 'DRIVER' && rawFilename.startsWith(`${req.user!.id}-`);

    if (!isAdmin && !isOwnerDriver) {
      res.status(403).json({ error: 'Bu belgeye erişim yetkiniz yok.' });
      return;
    }

    const filePath = path.join(UPLOADS_DIR, rawFilename);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Belge bulunamadı.' });
      return;
    }

    const ext = rawFilename.split('.').pop() || '';
    const contentType = EXT_TO_MIME[ext] || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.sendFile(filePath);
  });

  return app;
}
