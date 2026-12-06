import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './auth.js';
import type {
  DriverProfile,
  DriverVerificationStatus,
  SupportTicket,
  TicketStatus,
  UserPublic,
  UserRole,
  VehicleCategory,
} from '../../shared/types.js';

export function createDb(dbPath?: string): DatabaseSync {
  const resolvedPath =
    dbPath ?? path.resolve(process.cwd(), 'data', 'rota.db');

  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);

  if (resolvedPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');

  initSchema(db);
  seedIfEmpty(db);

  return db;
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK(role IN ('PASSENGER', 'DRIVER', 'ADMIN')),
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      phone_verified INTEGER NOT NULL DEFAULT 0,
      rating REAL NOT NULL DEFAULT 5.0,
      rating_count INTEGER NOT NULL DEFAULT 0,
      completed_trips INTEGER NOT NULL DEFAULT 0,
      is_suspended INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS driver_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      category TEXT NOT NULL CHECK(category IN ('TAXI', 'PRIVATE_TRANSFER')),
      vehicle_make TEXT NOT NULL,
      vehicle_model TEXT NOT NULL,
      vehicle_year INTEGER NOT NULL,
      vehicle_plate TEXT NOT NULL,
      vehicle_color TEXT NOT NULL,
      seat_capacity INTEGER NOT NULL DEFAULT 4,
      license_number TEXT NOT NULL,
      identity_doc_url TEXT NOT NULL DEFAULT '',
      driver_license_doc_url TEXT NOT NULL DEFAULT '',
      vehicle_registration_doc_url TEXT NOT NULL DEFAULT '',
      insurance_doc_url TEXT NOT NULL DEFAULT '',
      transport_permit_doc_url TEXT NOT NULL DEFAULT '',
      verification_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(verification_status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
      rejection_reason TEXT,
      is_online INTEGER NOT NULL DEFAULT 0,
      current_region TEXT NOT NULL DEFAULT 'Kadıköy',
      verified_at TEXT
    );

    CREATE TABLE IF NOT EXISTS rides (
      id TEXT PRIMARY KEY,
      passenger_id TEXT NOT NULL REFERENCES users(id),
      pickup_region TEXT NOT NULL,
      pickup_address TEXT NOT NULL,
      dropoff_region TEXT NOT NULL,
      dropoff_address TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('TAXI', 'PRIVATE_TRANSFER')),
      passenger_count INTEGER NOT NULL DEFAULT 1,
      luggage_count INTEGER NOT NULL DEFAULT 0,
      vehicle_requirements TEXT NOT NULL DEFAULT '',
      passenger_notes TEXT NOT NULL DEFAULT '',
      requested_time_label TEXT NOT NULL DEFAULT 'Hemen',
      scheduled_for TEXT,
      estimated_distance_km REAL NOT NULL,
      estimated_price_min REAL NOT NULL,
      estimated_price_max REAL NOT NULL,
      exact_price REAL NOT NULL,
      commission_rate REAL NOT NULL,
      platform_commission REAL NOT NULL DEFAULT 0,
      driver_net_earning REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'CARD' CHECK(payment_method IN ('CARD', 'CASH')),
      payment_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(payment_status IN ('PENDING', 'PAID', 'REFUNDED')),
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'MATCHED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED')),
      matched_driver_id TEXT REFERENCES users(id),
      matched_application_id TEXT,
      created_at TEXT NOT NULL,
      matched_at TEXT,
      started_at TEXT,
      completed_at TEXT,
      cancelled_at TEXT,
      cancel_reason TEXT,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ride_applications (
      id TEXT PRIMARY KEY,
      ride_id TEXT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
      driver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      eta_minutes INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN')),
      created_at TEXT NOT NULL,
      UNIQUE(ride_id, driver_id)
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      ride_id TEXT NOT NULL REFERENCES rides(id),
      driver_id TEXT NOT NULL REFERENCES users(id),
      passenger_id TEXT NOT NULL REFERENCES users(id),
      type TEXT NOT NULL CHECK(type IN ('RIDE_PAYMENT', 'PLATFORM_COMMISSION', 'DRIVER_PAYOUT', 'REFUND')),
      amount REAL NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ratings (
      id TEXT PRIMARY KEY,
      ride_id TEXT NOT NULL REFERENCES rides(id),
      from_user_id TEXT NOT NULL REFERENCES users(id),
      to_user_id TEXT NOT NULL REFERENCES users(id),
      score INTEGER NOT NULL CHECK(score >= 1 AND score <= 5),
      comment TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(ride_id, from_user_id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      actor_role TEXT,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ride_id TEXT REFERENCES rides(id) ON DELETE SET NULL,
      category TEXT NOT NULL CHECK(category IN ('PAYMENT', 'SAFETY', 'BEHAVIOR', 'TECHNICAL', 'OTHER')),
      subject TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'IN_REVIEW', 'RESOLVED', 'REJECTED')),
      admin_resolution TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_rides_status ON rides(status);
    CREATE INDEX IF NOT EXISTS idx_rides_passenger ON rides(passenger_id);
    CREATE INDEX IF NOT EXISTS idx_rides_driver ON rides(matched_driver_id);
    CREATE INDEX IF NOT EXISTS idx_applications_ride ON ride_applications(ride_id);
    CREATE INDEX IF NOT EXISTS idx_applications_driver ON ride_applications(driver_id);
    CREATE INDEX IF NOT EXISTS idx_transactions_ride ON transactions(ride_id);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(user_id);
    CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status);
  `);
}

function seedIfEmpty(db: DatabaseSync): void {
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (countRow.cnt > 0) return;

  const now = new Date();
  const nowIso = now.toISOString();
  const inOneHourIso = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
  const oneHourAgoIso = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  const twoHoursAgoIso = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();

  // System settings
  const insertSetting = db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)'
  );
  insertSetting.run('commission_rate_taxi', '0.12', nowIso);
  insertSetting.run('commission_rate_transfer', '0.15', nowIso);

  const insertUser = db.prepare(`
    INSERT INTO users (
      id, role, full_name, email, phone, password_hash,
      email_verified, phone_verified, rating, rating_count, completed_trips, is_suspended, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `);

  const insertDriverProfile = db.prepare(`
    INSERT INTO driver_profiles (
      user_id, category, vehicle_make, vehicle_model, vehicle_year,
      vehicle_plate, vehicle_color, seat_capacity, license_number,
      identity_doc_url, driver_license_doc_url, vehicle_registration_doc_url,
      insurance_doc_url, transport_permit_doc_url,
      verification_status, is_online, current_region, verified_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Admin
  const adminId = 'usr_admin_1';
  insertUser.run(
    adminId,
    'ADMIN',
    'ROTA Sistem Yöneticisi',
    'admin@rota.app',
    '+90 212 555 0000',
    hashPassword('Admin123!'),
    1,
    1,
    5.0,
    0,
    0,
    nowIso
  );

  // 2 Passengers
  const ahmetId = 'usr_pass_ahmet';
  insertUser.run(
    ahmetId,
    'PASSENGER',
    'Ahmet Yılmaz',
    'ahmet@rota.app',
    '+90 532 111 2233',
    hashPassword('Yolcu123!'),
    1,
    1,
    4.92,
    14,
    14,
    nowIso
  );

  const zeynepId = 'usr_pass_zeynep';
  insertUser.run(
    zeynepId,
    'PASSENGER',
    'Zeynep Kaya',
    'zeynep@rota.app',
    '+90 533 222 3344',
    hashPassword('Yolcu123!'),
    1,
    1,
    4.98,
    21,
    22,
    nowIso
  );

  // 4 Drivers (3 APPROVED + ONLINE, 1 PENDING)
  const driverPassHash = hashPassword('Sofor123!');

  const mehmetId = 'usr_drv_mehmet';
  insertUser.run(
    mehmetId,
    'DRIVER',
    'Mehmet Demir',
    'mehmet@rota.app',
    '+90 535 333 4455',
    driverPassHash,
    1,
    1,
    4.91,
    142,
    143,
    nowIso
  );
  insertDriverProfile.run(
    mehmetId,
    'TAXI',
    'Fiat',
    'Egea',
    2023,
    '34 T 4821',
    'Sarı',
    4,
    'TR-34-88412',
    'https://docs.rota.app/mehmet/kimlik.pdf',
    'https://docs.rota.app/mehmet/ehliyet.pdf',
    'https://docs.rota.app/mehmet/ruhsat.pdf',
    'https://docs.rota.app/mehmet/sigorta.pdf',
    'https://docs.rota.app/mehmet/ibb-ruhsat.pdf',
    'APPROVED',
    1,
    'Kadıköy',
    nowIso
  );

  const canId = 'usr_drv_can';
  insertUser.run(
    canId,
    'DRIVER',
    'Can Özkan',
    'can@rota.app',
    '+90 536 444 5566',
    driverPassHash,
    1,
    1,
    4.96,
    89,
    89,
    nowIso
  );
  insertDriverProfile.run(
    canId,
    'PRIVATE_TRANSFER',
    'Mercedes-Benz',
    'Vito Tourer',
    2024,
    '34 VIP 719',
    'Siyah',
    7,
    'TR-34-91204',
    'https://docs.rota.app/can/kimlik.pdf',
    'https://docs.rota.app/can/ehliyet.pdf',
    'https://docs.rota.app/can/ruhsat.pdf',
    'https://docs.rota.app/can/sigorta.pdf',
    'https://docs.rota.app/can/d2-belgesi.pdf',
    'APPROVED',
    1,
    'Beşiktaş',
    nowIso
  );

  const emreId = 'usr_drv_emre';
  insertUser.run(
    emreId,
    'DRIVER',
    'Emre Şahin',
    'emre@rota.app',
    '+90 537 555 6677',
    driverPassHash,
    1,
    1,
    4.84,
    64,
    64,
    nowIso
  );
  insertDriverProfile.run(
    emreId,
    'TAXI',
    'Renault',
    'Megane',
    2022,
    '34 T 9104',
    'Turkuaz',
    4,
    'TR-34-77310',
    'https://docs.rota.app/emre/kimlik.pdf',
    'https://docs.rota.app/emre/ehliyet.pdf',
    'https://docs.rota.app/emre/ruhsat.pdf',
    'https://docs.rota.app/emre/sigorta.pdf',
    'https://docs.rota.app/emre/ibb-ruhsat.pdf',
    'APPROVED',
    1,
    'Şişli',
    nowIso
  );

  const burakId = 'usr_drv_burak';
  insertUser.run(
    burakId,
    'DRIVER',
    'Burak Aydın',
    'burak@rota.app',
    '+90 538 666 7788',
    driverPassHash,
    1,
    1,
    5.0,
    0,
    0,
    nowIso
  );
  insertDriverProfile.run(
    burakId,
    'PRIVATE_TRANSFER',
    'Volkswagen',
    'Caravelle',
    2023,
    '34 VIP 305',
    'Siyah',
    7,
    'TR-34-99541',
    'https://docs.rota.app/burak/kimlik.pdf',
    'https://docs.rota.app/burak/ehliyet.pdf',
    'https://docs.rota.app/burak/ruhsat.pdf',
    'https://docs.rota.app/burak/sigorta.pdf',
    'https://docs.rota.app/burak/d2-belgesi.pdf',
    'PENDING',
    0,
    'Ataşehir',
    null
  );

  // 3 initial OPEN rides + 1 COMPLETED ride
  const insertRide = db.prepare(`
    INSERT INTO rides (
      id, passenger_id, pickup_region, pickup_address, dropoff_region, dropoff_address,
      category, passenger_count, luggage_count, vehicle_requirements, passenger_notes,
      requested_time_label, scheduled_for, estimated_distance_km,
      estimated_price_min, estimated_price_max, exact_price,
      commission_rate, platform_commission, driver_net_earning,
      payment_method, payment_status, status, matched_driver_id, matched_application_id,
      created_at, matched_at, started_at, completed_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // OPEN Ride 1: Kadıköy -> İstanbul Havalimanı (IST)
  insertRide.run(
    'ride_open_1',
    ahmetId,
    'Kadıköy',
    'Moda Caddesi No: 42, Caferağa Mah., Kadıköy',
    'İstanbul Havalimanı (IST)',
    'Dış Hatlar Terminali Gidiş Katı, Kapı 4',
    'PRIVATE_TRANSFER',
    2,
    3,
    'Geniş Bagaj / VIP Transfer',
    'Uçuşum 19:30’da, kapı önünde bekliyorum.',
    'Hemen',
    null,
    54.2,
    1350,
    1550,
    1450,
    0.15,
    0,
    0,
    'CARD',
    'PENDING',
    'OPEN',
    null,
    null,
    nowIso,
    null,
    null,
    null,
    inOneHourIso
  );

  // OPEN Ride 2: Beşiktaş -> Taksim / Beyoğlu
  insertRide.run(
    'ride_open_2',
    zeynepId,
    'Beşiktaş',
    'Barbaros Bulvarı No: 18, Yıldız, Beşiktaş',
    'Taksim / Beyoğlu',
    'Gümüşsuyu Mah., İnönü Caddesi No: 12',
    'TAXI',
    1,
    1,
    'Standart Taksi',
    'Kabin boy valizim var.',
    'Hemen',
    null,
    6.8,
    195,
    245,
    220,
    0.12,
    0,
    0,
    'CARD',
    'PENDING',
    'OPEN',
    null,
    null,
    nowIso,
    null,
    null,
    null,
    inOneHourIso
  );

  // OPEN Ride 3: Şişli -> Sabiha Gökçen Havalimanı (SAW)
  insertRide.run(
    'ride_open_3',
    ahmetId,
    'Şişli',
    'Halaskargazi Caddesi No: 110, Osmanbey, Şişli',
    'Sabiha Gökçen Havalimanı (SAW)',
    'İç Hatlar Gidiş Terminali',
    'PRIVATE_TRANSFER',
    3,
    4,
    'Bebek Koltuğu + Büyük Bagaj',
    '3 büyük bavul ve 1 bebek arabası mevcut.',
    '30 dk içinde',
    null,
    43.5,
    1150,
    1350,
    1250,
    0.15,
    0,
    0,
    'CARD',
    'PENDING',
    'OPEN',
    null,
    null,
    nowIso,
    null,
    null,
    null,
    inOneHourIso
  );

  // COMPLETED Ride 4: Üsküdar -> Levent / Maslak
  const completedRideId = 'ride_completed_1';
  const completedAppId = 'app_completed_1';
  insertRide.run(
    completedRideId,
    zeynepId,
    'Üsküdar',
    'Mimar Sinan Mah., Selmani Pak Cad. No: 24, Üsküdar',
    'Levent / Maslak',
    'Büyükdere Caddesi No: 185, Kanyon Önü, Levent',
    'TAXI',
    1,
    0,
    'Sessiz Yolculuk',
    'Toplantıya yetişmem gerekiyor.',
    'Tamamlandı',
    null,
    14.6,
    310,
    370,
    340,
    0.12,
    40.8,
    299.2,
    'CARD',
    'PAID',
    'COMPLETED',
    mehmetId,
    completedAppId,
    twoHoursAgoIso,
    twoHoursAgoIso,
    oneHourAgoIso,
    nowIso,
    inOneHourIso
  );

  db.prepare(`
    INSERT INTO ride_applications (id, ride_id, driver_id, eta_minutes, note, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(completedAppId, completedRideId, mehmetId, 4, 'Üsküdar meydandayım, 4 dakikaya alırım.', 'ACCEPTED', twoHoursAgoIso);

  const insertTx = db.prepare(`
    INSERT INTO transactions (id, ride_id, driver_id, passenger_id, type, amount, description, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertTx.run(
    'tx_seed_1',
    completedRideId,
    mehmetId,
    zeynepId,
    'RIDE_PAYMENT',
    340,
    'Yolculuk ödemesi (Üsküdar → Levent / Maslak)',
    nowIso
  );
  insertTx.run(
    'tx_seed_2',
    completedRideId,
    mehmetId,
    zeynepId,
    'PLATFORM_COMMISSION',
    40.8,
    'Platform komisyonu (%12)',
    nowIso
  );
  insertTx.run(
    'tx_seed_3',
    completedRideId,
    mehmetId,
    zeynepId,
    'DRIVER_PAYOUT',
    299.2,
    'Sürücü net hak edişi',
    nowIso
  );

  db.prepare(`
    INSERT INTO ratings (id, ride_id, from_user_id, to_user_id, score, comment, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run('rat_seed_1', completedRideId, zeynepId, mehmetId, 5, 'Çok kibar ve dakik sürücü, teşekkürler.', nowIso);

  db.prepare(`
    INSERT INTO support_tickets (
      id, user_id, ride_id, category, subject, description, status, admin_resolution, created_at, resolved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'tkt_seed_1',
    zeynepId,
    completedRideId,
    'PAYMENT',
    'Fatura / Makbuz Talebi',
    'Üsküdar → Levent yolculuğuma ait kurumsal e-fatura PDF olarak iletilebilir mi?',
    'OPEN',
    null,
    nowIso,
    null
  );

  logAudit(db, adminId, 'ADMIN', 'SYSTEM_SEEDED', 'SYSTEM', 'init', {
    passengers: 2,
    drivers: 4,
    openRides: 3,
    completedRides: 1,
    supportTickets: 1,
  });
}

export function logAudit(
  db: DatabaseSync,
  actorId: string | null,
  actorRole: string | null,
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown> = {}
): void {
  db.prepare(`
    INSERT INTO audit_logs (id, actor_id, actor_role, action, target_type, target_id, metadata, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `aud_${crypto.randomUUID()}`,
    actorId,
    actorRole,
    action,
    targetType,
    targetId,
    JSON.stringify(metadata),
    new Date().toISOString()
  );
}

export function mapUserPublic(row: Record<string, unknown>): UserPublic {
  return {
    id: String(row.id),
    role: row.role as UserRole,
    fullName: String(row.full_name),
    email: String(row.email),
    phone: String(row.phone),
    emailVerified: Boolean(row.email_verified),
    phoneVerified: Boolean(row.phone_verified),
    rating: Number(row.rating),
    ratingCount: Number(row.rating_count),
    completedTrips: Number(row.completed_trips),
    isSuspended: Boolean(row.is_suspended),
    createdAt: String(row.created_at),
  };
}

export function mapDriverProfile(row: Record<string, unknown>): DriverProfile {
  return {
    userId: String(row.user_id),
    category: row.category as VehicleCategory,
    vehicleMake: String(row.vehicle_make),
    vehicleModel: String(row.vehicle_model),
    vehicleYear: Number(row.vehicle_year),
    vehiclePlate: String(row.vehicle_plate),
    vehicleColor: String(row.vehicle_color),
    seatCapacity: Number(row.seat_capacity),
    licenseNumber: String(row.license_number),
    identityDocUrl: String(row.identity_doc_url),
    driverLicenseDocUrl: String(row.driver_license_doc_url),
    vehicleRegistrationDocUrl: String(row.vehicle_registration_doc_url),
    insuranceDocUrl: String(row.insurance_doc_url),
    transportPermitDocUrl: String(row.transport_permit_doc_url),
    verificationStatus: row.verification_status as DriverVerificationStatus,
    rejectionReason: row.rejection_reason ? String(row.rejection_reason) : null,
    isOnline: Boolean(row.is_online),
    currentRegion: String(row.current_region),
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
  };
}

export function mapSupportTicket(row: Record<string, unknown>): SupportTicket {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    userName: String(row.user_name),
    userRole: row.user_role as UserRole,
    rideId: row.ride_id ? String(row.ride_id) : null,
    category: row.category as SupportTicket['category'],
    subject: String(row.subject),
    description: String(row.description),
    status: row.status as TicketStatus,
    adminResolution: row.admin_resolution ? String(row.admin_resolution) : null,
    createdAt: String(row.created_at),
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
  };
}
