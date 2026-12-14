import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  DOCUMENT_TYPES,
  DriverAvailabilitySchema,
  VehicleUpsertSchema,
  type ApplicationStatus,
  type VehicleCategory,
} from '../../shared/contracts.js';
import { runImmediateTransaction, type SQLiteDB } from '../db/database.js';
import type { RealtimeHub } from '../realtime/wsHub.js';
import { createAuthMiddleware, requireRoles } from '../middleware/authMiddleware.js';
import {
  AppError,
  createId,
  maskIban,
  sha256,
  validateUploadedDocumentBuffer,
} from '../services/security.js';
import {
  evaluateDriverCompliance,
  logAuditEvent,
  logSecurityEvent,
  toPublicPoolTripDTO,
} from '../services/privacyGuard.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB
    files: 1,
  },
});

export function createDriverRouter(db: SQLiteDB, hub: RealtimeHub, uploadRoot?: string): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  const resolvedUploadDir = uploadRoot ?? process.env.UPLOAD_DIR ?? path.resolve(process.cwd(), 'uploads');
  fs.mkdirSync(resolvedUploadDir, { recursive: true });

  router.get('/profile', requireAuth, requireRoles(db, 'DRIVER'), (req, res) => {
    const driverId = req.actor!.id;
    const profile = db
      .prepare('SELECT * FROM driver_profiles WHERE user_id = ?')
      .get(driverId) as Record<string, unknown> | undefined;

    const vehicle = db
      .prepare('SELECT * FROM vehicles WHERE driver_id = ?')
      .get(driverId) as Record<string, unknown> | undefined;

    const documents = db
      .prepare('SELECT * FROM driver_documents WHERE driver_id = ? ORDER BY doc_type ASC')
      .all(driverId) as Array<Record<string, unknown>>;

    const compliance = evaluateDriverCompliance(db, driverId);

    res.json({
      ok: true,
      profile: profile
        ? {
            isOnline: Boolean(profile.is_online),
            currentRegion: String(profile.current_region),
            approvalStatus: String(profile.approval_status),
            complianceNotes: String(profile.compliance_notes),
            totalCompletedTrips: Number(profile.total_completed_trips),
            cancellationCount: Number(profile.cancellation_count),
            payoutIbanMasked: maskIban(String(profile.payout_iban)),
            payoutIban: String(profile.payout_iban),
          }
        : null,
      vehicle: vehicle
        ? {
            id: String(vehicle.id),
            brand: String(vehicle.brand),
            model: String(vehicle.model),
            year: Number(vehicle.year),
            plateNumber: String(vehicle.plate_number),
            color: String(vehicle.color),
            category: String(vehicle.category) as VehicleCategory,
            seatCapacity: Number(vehicle.seat_capacity),
            luggageCapacity: Number(vehicle.luggage_capacity),
            features: JSON.parse(String(vehicle.features_json || '[]')),
          }
        : null,
      documents: documents.map((d) => ({
        id: String(d.id),
        docType: String(d.doc_type),
        originalName: String(d.original_name),
        mimeType: String(d.mime_type),
        sizeBytes: Number(d.size_bytes),
        status: String(d.status),
        rejectionReason: String(d.rejection_reason),
        expiresAt: String(d.expires_at),
        reviewedAt: d.reviewed_at ? String(d.reviewed_at) : null,
        createdAt: String(d.created_at),
      })),
      compliance,
    });
  });

  router.put('/vehicle', requireAuth, requireRoles(db, 'DRIVER'), (req, res, next) => {
    try {
      const input = VehicleUpsertSchema.parse(req.body);
      const driverId = req.actor!.id;
      const now = new Date().toISOString();

      const duplicatePlate = db
        .prepare('SELECT driver_id FROM vehicles WHERE plate_number = ? AND driver_id != ?')
        .get(input.plateNumber, driverId);
      if (duplicatePlate) {
        throw new AppError(409, 'PLATE_ALREADY_REGISTERED', 'Bu plaka başka bir sürücü adına kayıtlı.');
      }

      const existing = db
        .prepare('SELECT id FROM vehicles WHERE driver_id = ?')
        .get(driverId) as Record<string, unknown> | undefined;

      const vehicleId = existing ? String(existing.id) : createId('veh');

      runImmediateTransaction(db, () => {
        if (existing) {
          db.prepare(
            `UPDATE vehicles
             SET brand = ?, model = ?, year = ?, plate_number = ?, color = ?, category = ?,
                 seat_capacity = ?, luggage_capacity = ?, features_json = ?, updated_at = ?
             WHERE driver_id = ?`
          ).run(
            input.brand,
            input.model,
            input.year,
            input.plateNumber,
            input.color,
            input.category,
            input.seatCapacity,
            input.luggageCapacity,
            JSON.stringify(input.features),
            now,
            driverId
          );
        } else {
          db.prepare(
            `INSERT INTO vehicles
              (id, driver_id, brand, model, year, plate_number, color, category,
               seat_capacity, luggage_capacity, features_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            vehicleId,
            driverId,
            input.brand,
            input.model,
            input.year,
            input.plateNumber,
            input.color,
            input.category,
            input.seatCapacity,
            input.luggageCapacity,
            JSON.stringify(input.features),
            now,
            now
          );
        }

        if (typeof req.body?.payoutIban === 'string' && req.body.payoutIban.trim().length >= 16) {
          db.prepare('UPDATE driver_profiles SET payout_iban = ?, updated_at = ? WHERE user_id = ?').run(
            req.body.payoutIban.trim(),
            now,
            driverId
          );
        }

        logAuditEvent(db, {
          actorId: driverId,
          actorRole: 'DRIVER',
          action: 'VEHICLE_UPSERTED',
          entityType: 'VEHICLE',
          entityId: vehicleId,
          metadata: { plateNumber: input.plateNumber, category: input.category },
          ipAddress: req.reqMeta.ipAddress,
        });
      });

      res.json({ ok: true, vehicleId });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/documents',
    requireAuth,
    requireRoles(db, 'DRIVER'),
    upload.single('file'),
    (req, res, next) => {
      try {
        const metaSchema = z.object({
          docType: z.enum(DOCUMENT_TYPES),
          expiresAt: z.string().min(10, 'Belge geçerlilik tarihi zorunludur'),
        });
        const meta = metaSchema.parse(req.body);

        if (!req.file || !req.file.buffer) {
          throw new AppError(400, 'MISSING_FILE', 'Lütfen yüklenecek belge dosyasını seçin.');
        }

        const expMs = Date.parse(meta.expiresAt);
        if (Number.isNaN(expMs) || expMs <= Date.now()) {
          throw new AppError(
            400,
            'DOCUMENT_ALREADY_EXPIRED',
            'Belge geçerlilik tarihi ileri bir tarih olmalıdır.'
          );
        }

        const validated = validateUploadedDocumentBuffer(
          req.file.buffer,
          req.file.originalname
        );

        const storedFilename = `${createId('docfile')}${validated.safeExtension}`;
        const fullPath = path.join(resolvedUploadDir, storedFilename);
        fs.writeFileSync(fullPath, req.file.buffer, { mode: 0o600 });

        const fileHash = sha256(req.file.buffer);
        const now = new Date().toISOString();
        const driverId = req.actor!.id;
        const safeOrigName = path.basename(req.file.originalname).slice(0, 120);

        const docId = runImmediateTransaction(db, () => {
          const prev = db
            .prepare('SELECT id, stored_filename FROM driver_documents WHERE driver_id = ? AND doc_type = ?')
            .get(driverId, meta.docType) as Record<string, unknown> | undefined;

          if (prev) {
            const oldPath = path.join(resolvedUploadDir, String(prev.stored_filename));
            if (fs.existsSync(oldPath)) {
              try {
                fs.unlinkSync(oldPath);
              } catch {
                // ignore
              }
            }
            db.prepare(
              `UPDATE driver_documents
               SET original_name = ?, stored_filename = ?, mime_type = ?, size_bytes = ?, sha256_hash = ?,
                   status = 'PENDING', rejection_reason = '', expires_at = ?, reviewed_by = NULL, reviewed_at = NULL, created_at = ?
               WHERE id = ?`
            ).run(
              safeOrigName,
              storedFilename,
              validated.detectedMime,
              req.file!.size,
              fileHash,
              new Date(expMs).toISOString(),
              now,
              String(prev.id)
            );
            // Since a mandatory document changed back to PENDING, ensure driver goes offline until re-approved
            db.prepare('UPDATE driver_profiles SET is_online = 0, updated_at = ? WHERE user_id = ?').run(
              now,
              driverId
            );
            return String(prev.id);
          }

          const newId = createId('doc');
          db.prepare(
            `INSERT INTO driver_documents
              (id, driver_id, doc_type, original_name, stored_filename, mime_type, size_bytes,
               sha256_hash, status, expires_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
          ).run(
            newId,
            driverId,
            meta.docType,
            safeOrigName,
            storedFilename,
            validated.detectedMime,
            req.file!.size,
            fileHash,
            new Date(expMs).toISOString(),
            now
          );
          return newId;
        });

        logAuditEvent(db, {
          actorId: driverId,
          actorRole: 'DRIVER',
          action: 'DRIVER_DOCUMENT_UPLOADED',
          entityType: 'DRIVER_DOCUMENT',
          entityId: docId,
          metadata: { docType: meta.docType, mimeType: validated.detectedMime },
          ipAddress: req.reqMeta.ipAddress,
        });

        hub.sendToRole('ADMIN', 'admin:alert', {
          kind: 'DOCUMENT_UPLOADED',
          driverId,
          docType: meta.docType,
        });

        res.status(201).json({
          ok: true,
          document: {
            id: docId,
            docType: meta.docType,
            status: 'PENDING',
            mimeType: validated.detectedMime,
            expiresAt: new Date(expMs).toISOString(),
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/documents/:id/download', requireAuth, (req, res, next) => {
    try {
      const doc = db
        .prepare('SELECT * FROM driver_documents WHERE id = ?')
        .get(req.params.id) as Record<string, unknown> | undefined;

      if (!doc) {
        throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Belge kaydı bulunamadı.');
      }

      const isOwner = req.actor!.role === 'DRIVER' && String(doc.driver_id) === req.actor!.id;
      const isAdmin = req.actor!.role === 'ADMIN';

      if (!isOwner && !isAdmin) {
        logSecurityEvent(db, {
          userId: req.actor!.id,
          userRole: req.actor!.role,
          eventType: 'UNAUTHORIZED_DOCUMENT_ACCESS',
          resourceType: 'DRIVER_DOCUMENT',
          resourceId: String(doc.id),
          reason: 'Başka bir sürücüye ait resmi belgeyi indirme girişimi engellendi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(403, 'DOCUMENT_FORBIDDEN', 'Bu belgeyi görüntüleme yetkiniz yok.');
      }

      const safeFile = path.basename(String(doc.stored_filename));
      const fullPath = path.join(resolvedUploadDir, safeFile);
      if (!fs.existsSync(fullPath)) {
        throw new AppError(404, 'FILE_MISSING', 'Belge dosyası depolama alanında bulunamadı.');
      }

      res.setHeader('Content-Type', String(doc.mime_type));
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${encodeURIComponent(String(doc.original_name))}"`
      );
      res.sendFile(fullPath);
    } catch (err) {
      next(err);
    }
  });

  router.post('/availability', requireAuth, requireRoles(db, 'DRIVER'), (req, res, next) => {
    try {
      const input = DriverAvailabilitySchema.parse(req.body);
      const driverId = req.actor!.id;

      if (input.isOnline) {
        const compliance = evaluateDriverCompliance(db, driverId);
        if (!compliance.eligible) {
          throw new AppError(
            403,
            'DRIVER_NOT_ELIGIBLE_FOR_ONLINE',
            `Çevrimiçi olabilmek için tüm belge ve onay şartları tamamlanmalıdır: ${compliance.reasons.join('; ')}`
          );
        }
      }

      const now = new Date().toISOString();
      if (input.currentRegion) {
        db.prepare(
          'UPDATE driver_profiles SET is_online = ?, current_region = ?, updated_at = ? WHERE user_id = ?'
        ).run(input.isOnline ? 1 : 0, input.currentRegion, now, driverId);
      } else {
        db.prepare('UPDATE driver_profiles SET is_online = ?, updated_at = ? WHERE user_id = ?').run(
          input.isOnline ? 1 : 0,
          now,
          driverId
        );
      }

      res.json({
        ok: true,
        isOnline: input.isOnline,
        currentRegion: input.currentRegion,
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Live Job Pool endpoint for compliant drivers.
   * Strictly returns ONLY anonymized `PublicPoolTripDTO` items.
   */
  router.get('/pool', requireAuth, requireRoles(db, 'DRIVER'), (req, res, next) => {
    try {
      hub.sweepExpiredTrips();
      const driverId = req.actor!.id;
      const compliance = evaluateDriverCompliance(db, driverId);

      if (!compliance.eligible) {
        logSecurityEvent(db, {
          userId: driverId,
          userRole: 'DRIVER',
          eventType: 'UNVERIFIED_POOL_ACCESS_BLOCKED',
          resourceType: 'LIVE_POOL',
          resourceId: 'pool',
          reason: compliance.reasons.join(' | '),
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(
          403,
          'POOL_REQUIRES_COMPLIANCE',
          'Canlı iş havuzunu görüntülemek için belgelerinizin onaylanmış ve geçerli olması gerekir.'
        );
      }

      const pickupRegion = typeof req.query.pickupRegion === 'string' ? req.query.pickupRegion.trim() : '';
      const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

      let sql = `
        SELECT t.*,
          (SELECT COUNT(*) FROM trip_applications a WHERE a.trip_request_id = t.id AND a.status = 'PENDING') AS app_count
        FROM trip_requests t
        WHERE t.status = 'OPEN' AND t.expires_at > ?
      `;
      const params: Array<string | number> = [new Date().toISOString()];

      if (pickupRegion) {
        sql += ' AND t.pickup_region = ?';
        params.push(pickupRegion);
      }
      if (category) {
        sql += ' AND t.vehicle_category = ?';
        params.push(category);
      }

      sql += ' ORDER BY t.created_at DESC LIMIT 100';

      const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

      const myApps = db
        .prepare(
          'SELECT id, trip_request_id, proposed_price_try, eta_minutes, status, cover_note FROM trip_applications WHERE driver_id = ?'
        )
        .all(driverId) as Array<Record<string, unknown>>;

      const myAppByTrip = new Map<string, Record<string, unknown>>();
      for (const a of myApps) {
        myAppByTrip.set(String(a.trip_request_id), a);
      }

      const poolTrips = rows.map((r) => {
        const mine = myAppByTrip.get(String(r.id));
        return toPublicPoolTripDTO(
          r,
          Number(r.app_count ?? 0),
          mine
            ? {
                id: String(mine.id),
                proposedPriceTry: Number(mine.proposed_price_try),
                etaMinutes: Number(mine.eta_minutes),
                status: String(mine.status) as ApplicationStatus,
                coverNote: String(mine.cover_note),
              }
            : null
        );
      });

      res.json({ ok: true, trips: poolTrips });
    } catch (err) {
      next(err);
    }
  });

  router.get('/applications', requireAuth, requireRoles(db, 'DRIVER'), (req, res) => {
    const driverId = req.actor!.id;
    const rows = db
      .prepare(
        `SELECT a.*, t.pickup_region, t.dropoff_region, t.scheduled_at, t.vehicle_category,
                t.passenger_count, t.status AS trip_status,
                m.id AS match_id, m.status AS match_status, m.driver_net_amount_try, m.commission_amount_try
         FROM trip_applications a
         JOIN trip_requests t ON t.id = a.trip_request_id
         LEFT JOIN matches m ON m.application_id = a.id
         WHERE a.driver_id = ?
         ORDER BY a.created_at DESC`
      )
      .all(driverId) as Array<Record<string, unknown>>;

    res.json({
      ok: true,
      applications: rows.map((r) => ({
        id: String(r.id),
        tripRequestId: String(r.trip_request_id),
        proposedPriceTry: Number(r.proposed_price_try),
        etaMinutes: Number(r.eta_minutes),
        coverNote: String(r.cover_note),
        status: String(r.status),
        createdAt: String(r.created_at),
        tripSummary: {
          pickupRegion: String(r.pickup_region),
          dropoffRegion: String(r.dropoff_region),
          scheduledAt: String(r.scheduled_at),
          vehicleCategory: String(r.vehicle_category),
          passengerCount: Number(r.passenger_count),
          tripStatus: String(r.trip_status),
        },
        match: r.match_id
          ? {
              id: String(r.match_id),
              status: String(r.match_status),
              driverNetAmountTry: Number(r.driver_net_amount_try),
              commissionAmountTry: Number(r.commission_amount_try),
            }
          : null,
      })),
    });
  });

  router.get('/earnings', requireAuth, requireRoles(db, 'DRIVER'), (req, res) => {
    const driverId = req.actor!.id;
    const payouts = db
      .prepare(
        `SELECT pr.*, m.agreed_price_try, m.commission_amount_try, m.commission_rate_bps,
                m.completed_at, t.pickup_region, t.dropoff_region
         FROM payout_records pr
         JOIN matches m ON m.id = pr.match_id
         JOIN trip_requests t ON t.id = m.trip_request_id
         WHERE pr.driver_id = ?
         ORDER BY pr.created_at DESC`
      )
      .all(driverId) as Array<Record<string, unknown>>;

    let totalGross = 0;
    let totalCommission = 0;
    let totalNet = 0;
    let pendingPayout = 0;
    let paidPayout = 0;

    for (const p of payouts) {
      totalGross += Number(p.agreed_price_try);
      totalCommission += Number(p.commission_amount_try);
      totalNet += Number(p.net_amount_try);
      if (p.status === 'PAID') paidPayout += Number(p.net_amount_try);
      if (p.status === 'PENDING') pendingPayout += Number(p.net_amount_try);
    }

    res.json({
      ok: true,
      summary: {
        totalGrossTry: Math.round(totalGross * 100) / 100,
        totalCommissionTry: Math.round(totalCommission * 100) / 100,
        totalNetTry: Math.round(totalNet * 100) / 100,
        pendingPayoutTry: Math.round(pendingPayout * 100) / 100,
        paidPayoutTry: Math.round(paidPayout * 100) / 100,
        completedCount: payouts.length,
      },
      payouts: payouts.map((p) => ({
        id: String(p.id),
        matchId: String(p.match_id),
        pickupRegion: String(p.pickup_region),
        dropoffRegion: String(p.dropoff_region),
        grossAmountTry: Number(p.agreed_price_try),
        commissionRateBps: Number(p.commission_rate_bps),
        commissionAmountTry: Number(p.commission_amount_try),
        netAmountTry: Number(p.net_amount_try),
        status: String(p.status),
        payoutIbanMasked: String(p.payout_iban_masked),
        completedAt: p.completed_at ? String(p.completed_at) : null,
        settledAt: p.settled_at ? String(p.settled_at) : null,
      })),
    });
  });

  return router;
}
