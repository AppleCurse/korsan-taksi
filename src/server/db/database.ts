import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export type SQLiteDB = DatabaseSync;

let txDepth = 0;
const txDepthMap = new WeakMap<SQLiteDB, number>();

/**
 * Executes `fn` inside a SQLite `BEGIN IMMEDIATE` transaction.
 * `BEGIN IMMEDIATE` acquires a RESERVED write lock upfront, preventing concurrent
 * writers from interleaving read-then-write race conditions (double-matching, etc.).
 * Supports nested savepoints safely.
 */
export function runImmediateTransaction<T>(db: SQLiteDB, fn: () => T): T {
  const depth = txDepthMap.get(db) ?? 0;
  if (depth === 0) {
    db.exec('BEGIN IMMEDIATE');
    txDepthMap.set(db, 1);
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error if already rolled back
      }
      throw err;
    } finally {
      txDepthMap.set(db, 0);
    }
  } else {
    const spName = `sp_${depth}_${++txDepth}`;
    db.exec(`SAVEPOINT ${spName}`);
    txDepthMap.set(db, depth + 1);
    try {
      const result = fn();
      db.exec(`RELEASE SAVEPOINT ${spName}`);
      return result;
    } catch (err) {
      db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
      db.exec(`RELEASE SAVEPOINT ${spName}`);
      throw err;
    } finally {
      txDepthMap.set(db, depth);
    }
  }
}

export function createDatabase(dbFilePath?: string): SQLiteDB {
  const resolvedPath =
    dbFilePath ?? process.env.DB_PATH ?? path.resolve(process.cwd(), 'data/marketplace.sqlite');

  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  initializeSchema(db);
  return db;
}

export function initializeSchema(db: SQLiteDB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('PASSENGER', 'DRIVER', 'ADMIN')),
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      phone_verified INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'PENDING_VERIFICATION')),
      rating_avg REAL NOT NULL DEFAULT 5.0,
      rating_count INTEGER NOT NULL DEFAULT 0,
      kvkk_consent_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS verification_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      channel TEXT NOT NULL CHECK (channel IN ('EMAIL', 'PHONE', 'PASSWORD_RESET')),
      target TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      debug_code_preview TEXT,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      user_agent TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS driver_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      is_online INTEGER NOT NULL DEFAULT 0,
      current_region TEXT NOT NULL DEFAULT 'Kadıköy / Moda',
      approval_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (approval_status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
      compliance_notes TEXT NOT NULL DEFAULT '',
      total_completed_trips INTEGER NOT NULL DEFAULT 0,
      cancellation_count INTEGER NOT NULL DEFAULT 0,
      sub_merchant_key TEXT,
      payout_iban TEXT NOT NULL DEFAULT 'TR330006100519786457841326',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vehicles (
      id TEXT PRIMARY KEY,
      driver_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      brand TEXT NOT NULL,
      model TEXT NOT NULL,
      year INTEGER NOT NULL,
      plate_number TEXT NOT NULL UNIQUE,
      color TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('STANDART', 'KONFOR', 'VIP_MINIVAN', 'ENGELSIZ')),
      seat_capacity INTEGER NOT NULL,
      luggage_capacity INTEGER NOT NULL,
      features_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS driver_documents (
      id TEXT PRIMARY KEY,
      driver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL CHECK (doc_type IN ('KIMLIK', 'EHLIYET', 'RUHSAT', 'SIGORTA', 'YETKI_BELGESI')),
      original_name TEXT NOT NULL,
      stored_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
      rejection_reason TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(driver_id, doc_type)
    );

    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trip_requests (
      id TEXT PRIMARY KEY,
      passenger_id TEXT NOT NULL REFERENCES users(id),
      pickup_region TEXT NOT NULL,
      dropoff_region TEXT NOT NULL,
      pickup_exact_address TEXT NOT NULL,
      dropoff_exact_address TEXT NOT NULL,
      pickup_lat REAL,
      pickup_lng REAL,
      dropoff_lat REAL,
      dropoff_lng REAL,
      scheduled_at TEXT NOT NULL,
      is_immediate INTEGER NOT NULL DEFAULT 1,
      passenger_count INTEGER NOT NULL,
      luggage_count INTEGER NOT NULL DEFAULT 0,
      vehicle_category TEXT NOT NULL CHECK (vehicle_category IN ('STANDART', 'KONFOR', 'VIP_MINIVAN', 'ENGELSIZ')),
      vehicle_requirements_json TEXT NOT NULL DEFAULT '[]',
      estimated_distance_km REAL NOT NULL DEFAULT 15,
      passenger_offer_try REAL,
      private_notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'MATCHED', 'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED')),
      version INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT NOT NULL,
      cancelled_by TEXT REFERENCES users(id),
      cancel_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trip_applications (
      id TEXT PRIMARY KEY,
      trip_request_id TEXT NOT NULL REFERENCES trip_requests(id) ON DELETE CASCADE,
      driver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      proposed_price_try REAL NOT NULL,
      eta_minutes INTEGER NOT NULL,
      cover_note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'NOT_SELECTED', 'WITHDRAWN')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(trip_request_id, driver_id)
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      trip_request_id TEXT NOT NULL REFERENCES trip_requests(id),
      application_id TEXT NOT NULL REFERENCES trip_applications(id),
      passenger_id TEXT NOT NULL REFERENCES users(id),
      driver_id TEXT NOT NULL REFERENCES users(id),
      agreed_price_try REAL NOT NULL,
      commission_rate_bps INTEGER NOT NULL,
      commission_amount_try REAL NOT NULL,
      driver_net_amount_try REAL NOT NULL,
      boarding_pin TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED', 'CANCELLED')),
      reserved_at TEXT NOT NULL,
      confirmed_at TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      cancelled_at TEXT,
      cancel_actor TEXT,
      cancel_reason TEXT NOT NULL DEFAULT ''
    );

    -- Enforces at DB kernel level that at most ONE non-cancelled match can exist per trip or application!
    CREATE UNIQUE INDEX IF NOT EXISTS idx_matches_single_active
      ON matches(trip_request_id)
      WHERE status IN ('ACTIVE', 'COMPLETED');

    CREATE UNIQUE INDEX IF NOT EXISTS idx_matches_active_app
      ON matches(application_id)
      WHERE status IN ('ACTIVE', 'COMPLETED');

    CREATE TABLE IF NOT EXISTS idempotency_records (
      idempotency_key TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      response_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payment_transactions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id),
      trip_request_id TEXT NOT NULL REFERENCES trip_requests(id),
      passenger_id TEXT NOT NULL REFERENCES users(id),
      driver_id TEXT NOT NULL REFERENCES users(id),
      provider TEXT NOT NULL,
      environment TEXT NOT NULL CHECK (environment IN ('TEST', 'SANDBOX', 'LIVE')),
      provider_ref TEXT NOT NULL,
      payment_method_masked TEXT NOT NULL,
      gross_amount_try REAL NOT NULL,
      commission_amount_try REAL NOT NULL,
      driver_net_amount_try REAL NOT NULL,
      refunded_amount_try REAL NOT NULL DEFAULT 0,
      cancellation_fee_try REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK (status IN ('AUTHORIZED', 'CAPTURED', 'REFUNDED', 'PARTIAL_REFUNDED', 'FAILED')),
      raw_metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payout_records (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL UNIQUE REFERENCES matches(id),
      driver_id TEXT NOT NULL REFERENCES users(id),
      payment_transaction_id TEXT NOT NULL REFERENCES payment_transactions(id),
      net_amount_try REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'HELD')),
      payout_iban_masked TEXT NOT NULL,
      settled_by TEXT REFERENCES users(id),
      settled_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trip_reviews (
      id TEXT PRIMARY KEY,
      trip_request_id TEXT NOT NULL REFERENCES trip_requests(id),
      match_id TEXT NOT NULL REFERENCES matches(id),
      reviewer_id TEXT NOT NULL REFERENCES users(id),
      reviewee_id TEXT NOT NULL REFERENCES users(id),
      reviewer_role TEXT NOT NULL CHECK (reviewer_role IN ('PASSENGER', 'DRIVER')),
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(trip_request_id, reviewer_id)
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      trip_request_id TEXT REFERENCES trip_requests(id),
      category TEXT NOT NULL,
      subject TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_REVIEW', 'RESOLVED')),
      admin_notes TEXT NOT NULL DEFAULT '',
      resolved_by TEXT REFERENCES users(id),
      resolved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      user_role TEXT NOT NULL,
      event_type TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS match_messages (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      trip_request_id TEXT NOT NULL REFERENCES trip_requests(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id),
      sender_role TEXT NOT NULL CHECK (sender_role IN ('PASSENGER', 'DRIVER')),
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trip_telemetry (
      match_id TEXT PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
      trip_request_id TEXT NOT NULL UNIQUE REFERENCES trip_requests(id) ON DELETE CASCADE,
      driver_id TEXT NOT NULL REFERENCES users(id),
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      progress_pct REAL NOT NULL DEFAULT 0,
      remaining_km REAL NOT NULL DEFAULT 0,
      remaining_eta_min INTEGER NOT NULL DEFAULT 0,
      speed_kmh REAL NOT NULL DEFAULT 0,
      status_note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sos_incidents (
      id TEXT PRIMARY KEY,
      trip_request_id TEXT NOT NULL REFERENCES trip_requests(id),
      match_id TEXT REFERENCES matches(id),
      reporter_id TEXT NOT NULL REFERENCES users(id),
      reporter_role TEXT NOT NULL CHECK (reporter_role IN ('PASSENGER', 'DRIVER')),
      severity TEXT NOT NULL CHECK (severity IN ('HIGH', 'CRITICAL')),
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
      resolution_notes TEXT NOT NULL DEFAULT '',
      resolved_by TEXT REFERENCES users(id),
      resolved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_trips_status_region ON trip_requests(status, pickup_region, vehicle_category);
    CREATE INDEX IF NOT EXISTS idx_apps_trip ON trip_applications(trip_request_id, status);
    CREATE INDEX IF NOT EXISTS idx_docs_driver ON driver_documents(driver_id, status);
    CREATE INDEX IF NOT EXISTS idx_sec_logs_created ON security_audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_match ON match_messages(match_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_sos_status ON sos_incidents(status, created_at DESC);
  `);

  // Ensure default platform settings exist
  const now = new Date().toISOString();
  const existingSettings = db
    .prepare('SELECT key FROM platform_settings WHERE key = ?')
    .get('finance_policy');
  if (!existingSettings) {
    db.prepare(
      'INSERT INTO platform_settings (key, value_json, updated_by, updated_at) VALUES (?, ?, ?, ?)'
    ).run(
      'finance_policy',
      JSON.stringify({
        commissionRateBps: 1500, // 15%
        cancellationFeeTry: 75,
        commercialLiveEnabled: false,
      }),
      'system',
      now
    );
  }
}

export function createDatabaseBackup(db: SQLiteDB, targetDir?: string): {
  backupPath: string;
  sizeBytes: number;
  createdAt: string;
} {
  const dir = targetDir ?? process.env.BACKUP_DIR ?? path.resolve(process.cwd(), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(dir, `marketplace-backup-${stamp}.sqlite`);
  const escapedPath = backupPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escapedPath}'`);
  const stat = fs.statSync(backupPath);
  return {
    backupPath,
    sizeBytes: stat.size,
    createdAt: new Date().toISOString(),
  };
}
