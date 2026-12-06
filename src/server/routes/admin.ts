import { Router } from 'express';
import { z } from 'zod';
import {
  AdminCommissionUpdateSchema,
  AdminReviewDocumentSchema,
  DOCUMENT_TYPES,
  ISTANBUL_REGION_COORDS,
  ISTANBUL_REGIONS,
  ResolveSosAlertSchema,
} from '../../shared/contracts.js';
import {
  createDatabaseBackup,
  runImmediateTransaction,
  type SQLiteDB,
} from '../db/database.js';
import type { RealtimeHub } from '../realtime/wsHub.js';
import { createAuthMiddleware, requireRoles } from '../middleware/authMiddleware.js';
import { AppError } from '../services/security.js';
import { evaluateDriverCompliance, logAuditEvent } from '../services/privacyGuard.js';
import { getFinancePolicy } from '../services/matchingService.js';
import { paymentProvider } from '../services/paymentProvider.js';

export function createAdminRouter(db: SQLiteDB, hub: RealtimeHub): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  router.use(requireAuth, requireRoles(db, 'ADMIN'));

  router.get('/dashboard', (_req, res) => {
    hub.sweepExpiredTrips();

    const passengerCount = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'PASSENGER'").get() as Record<string, unknown>).c
    );
    const driverCount = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'DRIVER'").get() as Record<string, unknown>).c
    );
    const onlineDriverCount = Number(
      (db.prepare('SELECT COUNT(*) AS c FROM driver_profiles WHERE is_online = 1').get() as Record<string, unknown>).c
    );
    const pendingDocCount = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM driver_documents WHERE status = 'PENDING'").get() as Record<string, unknown>).c
    );
    const openTripsCount = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM trip_requests WHERE status = 'OPEN'").get() as Record<string, unknown>).c
    );
    const activeTripsCount = Number(
      (
        db
          .prepare(
            "SELECT COUNT(*) AS c FROM trip_requests WHERE status IN ('MATCHED', 'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS')"
          )
          .get() as Record<string, unknown>
      ).c
    );
    const completedTripsCount = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM trip_requests WHERE status = 'COMPLETED'").get() as Record<string, unknown>).c
    );
    const openTicketsCount = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM support_tickets WHERE status != 'RESOLVED'").get() as Record<string, unknown>).c
    );
    const securityAlertsCount = Number(
      (db.prepare('SELECT COUNT(*) AS c FROM security_audit_logs').get() as Record<string, unknown>).c
    );
    const openSosCount = Number(
      (db.prepare("SELECT COUNT(*) AS c FROM sos_incidents WHERE status != 'RESOLVED'").get() as Record<string, unknown>).c
    );

    const finRow = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'CAPTURED' THEN gross_amount_try ELSE 0 END), 0) AS captured_gross,
           COALESCE(SUM(CASE WHEN status = 'CAPTURED' THEN commission_amount_try ELSE 0 END), 0) AS captured_commission,
           COALESCE(SUM(CASE WHEN status = 'AUTHORIZED' THEN gross_amount_try ELSE 0 END), 0) AS escrow_held,
           COALESCE(SUM(cancellation_fee_try), 0) AS cancel_fees,
           COALESCE(SUM(refunded_amount_try), 0) AS total_refunded
         FROM payment_transactions`
      )
      .get() as Record<string, unknown>;

    const pendingPayoutSum = Number(
      (
        db
          .prepare("SELECT COALESCE(SUM(net_amount_try), 0) AS s FROM payout_records WHERE status = 'PENDING'")
          .get() as Record<string, unknown>
      ).s
    );

    const driverRegionRows = db
      .prepare('SELECT current_region AS region, COUNT(*) AS cnt FROM driver_profiles WHERE is_online = 1 GROUP BY current_region')
      .all() as Array<{ region: string; cnt: number }>;
    const tripRegionRows = db
      .prepare(
        `SELECT pickup_region AS region,
                SUM(CASE WHEN status = 'OPEN' THEN 1 ELSE 0 END) AS open_cnt,
                SUM(CASE WHEN status IN ('MATCHED', 'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS') THEN 1 ELSE 0 END) AS active_cnt,
                SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_cnt
         FROM trip_requests
         GROUP BY pickup_region`
      )
      .all() as Array<{ region: string; open_cnt: number; active_cnt: number; completed_cnt: number }>;

    const driverByRegion = new Map(driverRegionRows.map((r) => [r.region, Number(r.cnt)]));
    const tripByRegion = new Map(tripRegionRows.map((r) => [r.region, r]));

    const regionalStats = ISTANBUL_REGIONS.map((region) => {
      const tripRow = tripByRegion.get(region);
      return {
        region,
        side: ISTANBUL_REGION_COORDS[region]?.side ?? 'AVRUPA',
        onlineDrivers: driverByRegion.get(region) ?? 0,
        openTrips: Number(tripRow?.open_cnt ?? 0),
        activeTrips: Number(tripRow?.active_cnt ?? 0),
        completedTrips: Number(tripRow?.completed_cnt ?? 0),
      };
    });

    res.json({
      ok: true,
      kpis: {
        passengerCount,
        driverCount,
        onlineDriverCount,
        pendingDocCount,
        openTripsCount,
        activeTripsCount,
        completedTripsCount,
        openTicketsCount,
        securityAlertsCount,
        openSosCount,
        capturedGrossTry: Math.round(Number(finRow.captured_gross) * 100) / 100,
        capturedCommissionTry: Math.round(Number(finRow.captured_commission) * 100) / 100,
        escrowHeldTry: Math.round(Number(finRow.escrow_held) * 100) / 100,
        cancellationFeesTry: Math.round(Number(finRow.cancel_fees) * 100) / 100,
        totalRefundedTry: Math.round(Number(finRow.total_refunded) * 100) / 100,
        pendingPayoutTry: Math.round(pendingPayoutSum * 100) / 100,
      },
      financePolicy: getFinancePolicy(db),
      paymentGateway: paymentProvider.getStatus(),
      regionalStats,
    });
  });

  router.get('/users', (req, res) => {
    const roleFilter = typeof req.query.role === 'string' ? req.query.role.trim() : '';
    let sql = `
      SELECT u.id, u.role, u.full_name, u.email, u.phone, u.email_verified, u.phone_verified,
             u.status, u.rating_avg, u.rating_count, u.created_at,
             dp.is_online, dp.approval_status, dp.total_completed_trips, dp.cancellation_count,
             v.brand, v.model, v.plate_number, v.category
      FROM users u
      LEFT JOIN driver_profiles dp ON dp.user_id = u.id
      LEFT JOIN vehicles v ON v.driver_id = u.id
    `;
    const params: string[] = [];
    if (roleFilter) {
      sql += ' WHERE u.role = ?';
      params.push(roleFilter);
    }
    sql += ' ORDER BY u.created_at DESC';

    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    res.json({
      ok: true,
      users: rows.map((r) => ({
        id: String(r.id),
        role: String(r.role),
        fullName: String(r.full_name),
        email: String(r.email),
        phone: String(r.phone),
        verified: Boolean(r.email_verified || r.phone_verified),
        status: String(r.status),
        ratingAvg: Number(r.rating_avg),
        ratingCount: Number(r.rating_count),
        createdAt: String(r.created_at),
        driverInfo:
          r.role === 'DRIVER'
            ? {
                isOnline: Boolean(r.is_online),
                approvalStatus: String(r.approval_status ?? 'PENDING'),
                totalCompletedTrips: Number(r.total_completed_trips ?? 0),
                cancellationCount: Number(r.cancellation_count ?? 0),
                vehicleLabel: r.brand ? `${r.brand} ${r.model} (${r.plate_number})` : 'Araç Yok',
                category: r.category ? String(r.category) : null,
                compliance: evaluateDriverCompliance(db, String(r.id)),
              }
            : null,
      })),
    });
  });

  router.patch('/users/:id/status', (req, res, next) => {
    try {
      const schema = z.object({
        status: z.enum(['ACTIVE', 'SUSPENDED']),
        driverApprovalStatus: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED']).optional(),
      });
      const input = schema.parse(req.body);
      const targetId = req.params.id;
      const now = new Date().toISOString();

      if (targetId === req.actor!.id && input.status === 'SUSPENDED') {
        throw new AppError(400, 'CANNOT_SUSPEND_SELF', 'Kendi yönetici hesabınızı askıya alamazsınız.');
      }

      runImmediateTransaction(db, () => {
        db.prepare('UPDATE users SET status = ?, updated_at = ? WHERE id = ?').run(
          input.status,
          now,
          targetId
        );
        if (input.status === 'SUSPENDED') {
          db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
            now,
            targetId
          );
          db.prepare('UPDATE driver_profiles SET is_online = 0, updated_at = ? WHERE user_id = ?').run(
            now,
            targetId
          );
        }
        if (input.driverApprovalStatus) {
          db.prepare('UPDATE driver_profiles SET approval_status = ?, updated_at = ? WHERE user_id = ?').run(
            input.driverApprovalStatus,
            now,
            targetId
          );
        }

        logAuditEvent(db, {
          actorId: req.actor!.id,
          actorRole: 'ADMIN',
          action: 'USER_STATUS_UPDATED',
          entityType: 'USER',
          entityId: targetId,
          metadata: input,
          ipAddress: req.reqMeta.ipAddress,
        });
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/documents', (req, res) => {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    let sql = `
      SELECT d.*, u.full_name AS driver_name, u.email AS driver_email, u.phone AS driver_phone,
             dp.approval_status, v.brand, v.model, v.plate_number
      FROM driver_documents d
      JOIN users u ON u.id = d.driver_id
      LEFT JOIN driver_profiles dp ON dp.user_id = d.driver_id
      LEFT JOIN vehicles v ON v.driver_id = d.driver_id
    `;
    const params: string[] = [];
    if (statusFilter) {
      sql += ' WHERE d.status = ?';
      params.push(statusFilter);
    }
    sql += ' ORDER BY CASE WHEN d.status = \'PENDING\' THEN 0 ELSE 1 END, d.created_at DESC';

    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    res.json({
      ok: true,
      documents: rows.map((r) => ({
        id: String(r.id),
        driverId: String(r.driver_id),
        driverName: String(r.driver_name),
        driverEmail: String(r.driver_email),
        driverPhone: String(r.driver_phone),
        driverApprovalStatus: String(r.approval_status ?? 'PENDING'),
        vehicleSummary: r.brand ? `${r.brand} ${r.model} · ${r.plate_number}` : 'Araç Kaydı Yok',
        docType: String(r.doc_type),
        originalName: String(r.original_name),
        mimeType: String(r.mime_type),
        sizeBytes: Number(r.size_bytes),
        status: String(r.status),
        rejectionReason: String(r.rejection_reason),
        expiresAt: String(r.expires_at),
        isExpired: Date.parse(String(r.expires_at)) <= Date.now(),
        createdAt: String(r.created_at),
        reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
      })),
    });
  });

  router.post('/documents/:id/review', (req, res, next) => {
    try {
      const input = AdminReviewDocumentSchema.parse(req.body);
      const docId = req.params.id;
      const doc = db
        .prepare('SELECT * FROM driver_documents WHERE id = ?')
        .get(docId) as Record<string, unknown> | undefined;

      if (!doc) {
        throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Belge kaydı bulunamadı.');
      }

      if (input.decision === 'REJECTED' && !input.rejectionReason.trim()) {
        throw new AppError(400, 'REJECTION_REASON_REQUIRED', 'Belge reddedilirken ret gerekçesi yazılmalıdır.');
      }

      const driverId = String(doc.driver_id);
      const now = new Date().toISOString();

      const autoApprovedDriver = runImmediateTransaction(db, () => {
        db.prepare(
          `UPDATE driver_documents
           SET status = ?, rejection_reason = ?, reviewed_by = ?, reviewed_at = ?
           WHERE id = ?`
        ).run(
          input.decision,
          input.decision === 'REJECTED' ? input.rejectionReason.trim() : '',
          req.actor!.id,
          now,
          docId
        );

        // Check if all 5 mandatory documents are now APPROVED & valid + vehicle registered -> auto-promote driver profile to APPROVED!
        const allDocs = db
          .prepare('SELECT doc_type, status, expires_at FROM driver_documents WHERE driver_id = ?')
          .all(driverId) as Array<Record<string, unknown>>;
        const vehicle = db.prepare('SELECT id FROM vehicles WHERE driver_id = ?').get(driverId);

        const validApprovedCount = allDocs.filter(
          (d) => d.status === 'APPROVED' && Date.parse(String(d.expires_at)) > Date.now()
        ).length;

        let promoted = false;
        if (input.decision === 'REJECTED') {
          db.prepare(
            "UPDATE driver_profiles SET approval_status = 'REJECTED', is_online = 0, compliance_notes = ?, updated_at = ? WHERE user_id = ?"
          ).run(`Belge reddi (${doc.doc_type}): ${input.rejectionReason}`, now, driverId);
        } else if (validApprovedCount === DOCUMENT_TYPES.length && Boolean(vehicle)) {
          db.prepare(
            "UPDATE driver_profiles SET approval_status = 'APPROVED', compliance_notes = 'Tüm yasal belgeler onaylandı', updated_at = ? WHERE user_id = ?"
          ).run(now, driverId);
          promoted = true;
        }

        logAuditEvent(db, {
          actorId: req.actor!.id,
          actorRole: 'ADMIN',
          action: `DOCUMENT_${input.decision}`,
          entityType: 'DRIVER_DOCUMENT',
          entityId: docId,
          metadata: { driverId, docType: doc.doc_type, promotedDriver: promoted },
          ipAddress: req.reqMeta.ipAddress,
        });

        return promoted;
      });

      hub.sendToUser(driverId, 'driver:document_reviewed', {
        docId,
        docType: String(doc.doc_type),
        decision: input.decision,
        driverApproved: autoApprovedDriver,
      });

      res.json({ ok: true, driverApproved: autoApprovedDriver });
    } catch (err) {
      next(err);
    }
  });

  router.get('/operations', (_req, res) => {
    hub.sweepExpiredTrips();
    const trips = db
      .prepare(
        `SELECT t.*, pu.full_name AS passenger_name, pu.phone AS passenger_phone,
                m.id AS match_id, m.agreed_price_try, m.commission_amount_try, m.driver_net_amount_try,
                m.status AS match_status, du.full_name AS driver_name, v.plate_number,
                (SELECT COUNT(*) FROM trip_applications a WHERE a.trip_request_id = t.id) AS total_apps
         FROM trip_requests t
         JOIN users pu ON pu.id = t.passenger_id
         LEFT JOIN matches m ON m.trip_request_id = t.id AND m.status IN ('ACTIVE', 'COMPLETED')
         LEFT JOIN users du ON du.id = m.driver_id
         LEFT JOIN vehicles v ON v.driver_id = m.driver_id
         ORDER BY t.created_at DESC
         LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;

    const recentApplications = db
      .prepare(
        `SELECT a.*, u.full_name AS driver_name, t.pickup_region, t.dropoff_region
         FROM trip_applications a
         JOIN users u ON u.id = a.driver_id
         JOIN trip_requests t ON t.id = a.trip_request_id
         ORDER BY a.created_at DESC
         LIMIT 60`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      ok: true,
      trips: trips.map((t) => ({
        id: String(t.id),
        status: String(t.status),
        passengerName: String(t.passenger_name),
        passengerPhone: String(t.passenger_phone),
        pickupRegion: String(t.pickup_region),
        dropoffRegion: String(t.dropoff_region),
        pickupExactAddress: String(t.pickup_exact_address),
        dropoffExactAddress: String(t.dropoff_exact_address),
        vehicleCategory: String(t.vehicle_category),
        passengerCount: Number(t.passenger_count),
        scheduledAt: String(t.scheduled_at),
        totalApplications: Number(t.total_apps ?? 0),
        cancelReason: String(t.cancel_reason ?? ''),
        createdAt: String(t.created_at),
        match: t.match_id
          ? {
              id: String(t.match_id),
              status: String(t.match_status),
              driverName: String(t.driver_name),
              plateNumber: String(t.plate_number ?? '-'),
              agreedPriceTry: Number(t.agreed_price_try),
              commissionAmountTry: Number(t.commission_amount_try),
              driverNetAmountTry: Number(t.driver_net_amount_try),
            }
          : null,
      })),
      recentApplications: recentApplications.map((a) => ({
        id: String(a.id),
        tripRequestId: String(a.trip_request_id),
        driverName: String(a.driver_name),
        pickupRegion: String(a.pickup_region),
        dropoffRegion: String(a.dropoff_region),
        proposedPriceTry: Number(a.proposed_price_try),
        etaMinutes: Number(a.eta_minutes),
        status: String(a.status),
        createdAt: String(a.created_at),
      })),
    });
  });

  router.get('/finance', (_req, res) => {
    const transactions = db
      .prepare(
        `SELECT pt.*, pu.full_name AS passenger_name, du.full_name AS driver_name,
                t.pickup_region, t.dropoff_region
         FROM payment_transactions pt
         JOIN users pu ON pu.id = pt.passenger_id
         JOIN users du ON du.id = pt.driver_id
         JOIN trip_requests t ON t.id = pt.trip_request_id
         ORDER BY pt.created_at DESC
         LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;

    const payouts = db
      .prepare(
        `SELECT pr.*, du.full_name AS driver_name, du.email AS driver_email,
                m.agreed_price_try, m.commission_amount_try, t.pickup_region, t.dropoff_region
         FROM payout_records pr
         JOIN users du ON du.id = pr.driver_id
         JOIN matches m ON m.id = pr.match_id
         JOIN trip_requests t ON t.id = m.trip_request_id
         ORDER BY pr.created_at DESC
         LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      ok: true,
      policy: getFinancePolicy(db),
      gatewayStatus: paymentProvider.getStatus(),
      transactions: transactions.map((tx) => ({
        id: String(tx.id),
        matchId: String(tx.match_id),
        tripRequestId: String(tx.trip_request_id),
        passengerName: String(tx.passenger_name),
        driverName: String(tx.driver_name),
        route: `${tx.pickup_region} → ${tx.dropoff_region}`,
        provider: String(tx.provider),
        environment: String(tx.environment),
        providerRef: String(tx.provider_ref),
        paymentMethodMasked: String(tx.payment_method_masked),
        grossAmountTry: Number(tx.gross_amount_try),
        commissionAmountTry: Number(tx.commission_amount_try),
        driverNetAmountTry: Number(tx.driver_net_amount_try),
        refundedAmountTry: Number(tx.refunded_amount_try),
        cancellationFeeTry: Number(tx.cancellation_fee_try),
        status: String(tx.status),
        createdAt: String(tx.created_at),
      })),
      payouts: payouts.map((p) => ({
        id: String(p.id),
        matchId: String(p.match_id),
        driverName: String(p.driver_name),
        driverEmail: String(p.driver_email),
        route: `${p.pickup_region} → ${p.dropoff_region}`,
        grossAmountTry: Number(p.agreed_price_try),
        commissionAmountTry: Number(p.commission_amount_try),
        netAmountTry: Number(p.net_amount_try),
        payoutIbanMasked: String(p.payout_iban_masked),
        status: String(p.status),
        settledAt: p.settled_at ? String(p.settled_at) : null,
        createdAt: String(p.created_at),
      })),
    });
  });

  router.put('/settings/commission', (req, res, next) => {
    try {
      const input = AdminCommissionUpdateSchema.parse(req.body);
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO platform_settings (key, value_json, updated_by, updated_at)
         VALUES ('finance_policy', ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
      ).run(
        JSON.stringify({
          commissionRateBps: input.commissionRateBps,
          cancellationFeeTry: input.cancellationFeeTry,
          commercialLiveEnabled: false,
        }),
        req.actor!.id,
        now
      );

      logAuditEvent(db, {
        actorId: req.actor!.id,
        actorRole: 'ADMIN',
        action: 'COMMISSION_POLICY_UPDATED',
        entityType: 'PLATFORM_SETTINGS',
        entityId: 'finance_policy',
        metadata: input,
        ipAddress: req.reqMeta.ipAddress,
      });

      res.json({ ok: true, policy: getFinancePolicy(db) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/payouts/:id/settle', (req, res, next) => {
    try {
      const payoutId = req.params.id;
      const now = new Date().toISOString();
      const row = db
        .prepare('SELECT * FROM payout_records WHERE id = ?')
        .get(payoutId) as Record<string, unknown> | undefined;

      if (!row) {
        throw new AppError(404, 'PAYOUT_NOT_FOUND', 'Hakediş kaydı bulunamadı.');
      }
      if (row.status === 'PAID') {
        throw new AppError(409, 'PAYOUT_ALREADY_PAID', 'Bu hakediş zaten ödenmiş.');
      }

      runImmediateTransaction(db, () => {
        db.prepare(
          "UPDATE payout_records SET status = 'PAID', settled_by = ?, settled_at = ? WHERE id = ?"
        ).run(req.actor!.id, now, payoutId);

        logAuditEvent(db, {
          actorId: req.actor!.id,
          actorRole: 'ADMIN',
          action: 'DRIVER_PAYOUT_SETTLED',
          entityType: 'PAYOUT_RECORD',
          entityId: payoutId,
          metadata: { driverId: row.driver_id, netAmountTry: row.net_amount_try },
          ipAddress: req.reqMeta.ipAddress,
        });
      });

      res.json({ ok: true, settledAt: now });
    } catch (err) {
      next(err);
    }
  });

  router.post('/payments/:id/refund', async (req, res, next) => {
    try {
      const schema = z.object({
        amountTry: z.number().min(1).optional(),
        reason: z.string().min(3).max(200),
      });
      const input = schema.parse(req.body);
      const txId = req.params.id;

      const tx = db
        .prepare('SELECT * FROM payment_transactions WHERE id = ?')
        .get(txId) as Record<string, unknown> | undefined;
      if (!tx) {
        throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Ödeme kaydı bulunamadı.');
      }
      if (!['CAPTURED', 'AUTHORIZED'].includes(String(tx.status))) {
        throw new AppError(400, 'PAYMENT_NOT_REFUNDABLE', 'Bu ödeme kaydı iade edilebilir durumda değil.');
      }

      const maxRefundable = Number(tx.gross_amount_try) - Number(tx.refunded_amount_try);
      const refundAmount = input.amountTry ? Math.min(input.amountTry, maxRefundable) : maxRefundable;
      if (refundAmount <= 0) {
        throw new AppError(400, 'ZERO_REFUND', 'İade edilebilir tutar kalmadı.');
      }

      await paymentProvider.refundEscrow(String(tx.provider_ref), refundAmount);

      const now = new Date().toISOString();
      const totalRefunded = Math.round((Number(tx.refunded_amount_try) + refundAmount) * 100) / 100;
      const newStatus =
        totalRefunded >= Number(tx.gross_amount_try) ? 'REFUNDED' : 'PARTIAL_REFUNDED';

      runImmediateTransaction(db, () => {
        db.prepare(
          'UPDATE payment_transactions SET status = ?, refunded_amount_try = ?, updated_at = ? WHERE id = ?'
        ).run(newStatus, totalRefunded, now, txId);

        if (newStatus === 'REFUNDED') {
          db.prepare("UPDATE payout_records SET status = 'HELD' WHERE payment_transaction_id = ? AND status = 'PENDING'").run(
            txId
          );
        }

        logAuditEvent(db, {
          actorId: req.actor!.id,
          actorRole: 'ADMIN',
          action: 'PAYMENT_REFUNDED',
          entityType: 'PAYMENT_TRANSACTION',
          entityId: txId,
          metadata: { refundAmount, reason: input.reason, newStatus },
          ipAddress: req.reqMeta.ipAddress,
        });
      });

      res.json({ ok: true, status: newStatus, refundedAmountTry: totalRefunded });
    } catch (err) {
      next(err);
    }
  });

  router.get('/tickets', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT st.*, u.full_name AS user_name, u.role AS user_role, u.email AS user_email
         FROM support_tickets st
         JOIN users u ON u.id = st.user_id
         ORDER BY CASE WHEN st.status = 'OPEN' THEN 0 WHEN st.status = 'IN_REVIEW' THEN 1 ELSE 2 END, st.created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      ok: true,
      tickets: rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        userName: String(r.user_name),
        userRole: String(r.user_role),
        userEmail: String(r.user_email),
        tripRequestId: r.trip_request_id ? String(r.trip_request_id) : null,
        category: String(r.category),
        subject: String(r.subject),
        description: String(r.description),
        status: String(r.status),
        adminNotes: String(r.admin_notes),
        createdAt: String(r.created_at),
        resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
      })),
    });
  });

  router.patch('/tickets/:id', (req, res, next) => {
    try {
      const schema = z.object({
        status: z.enum(['OPEN', 'IN_REVIEW', 'RESOLVED']),
        adminNotes: z.string().max(1000).default(''),
      });
      const input = schema.parse(req.body);
      const now = new Date().toISOString();

      const existing = db
        .prepare('SELECT id, user_id, subject FROM support_tickets WHERE id = ?')
        .get(req.params.id) as { id: string; user_id: string; subject: string } | undefined;

      if (!existing) {
        throw new AppError(404, 'TICKET_NOT_FOUND', 'Destek kaydı bulunamadı.');
      }

      db.prepare(
        `UPDATE support_tickets
         SET status = ?, admin_notes = ?, resolved_by = ?, resolved_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        input.status,
        input.adminNotes,
        input.status === 'RESOLVED' ? req.actor!.id : null,
        input.status === 'RESOLVED' ? now : null,
        now,
        req.params.id
      );

      logAuditEvent(db, {
        actorId: req.actor!.id,
        actorRole: 'ADMIN',
        action: 'TICKET_UPDATED',
        entityType: 'SUPPORT_TICKET',
        entityId: req.params.id,
        metadata: { status: input.status },
        ipAddress: req.reqMeta.ipAddress,
      });

      hub.sendToUser(existing.user_id, 'ticket:updated', {
        ticketId: existing.id,
        subject: existing.subject,
        status: input.status,
        adminNotes: input.adminNotes,
        updatedAt: now,
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/audit-logs', (_req, res) => {
    const auditLogs = db
      .prepare(
        `SELECT a.*, u.full_name AS actor_name
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.actor_id
         ORDER BY a.created_at DESC
         LIMIT 120`
      )
      .all() as Array<Record<string, unknown>>;

    const securityLogs = db
      .prepare(
        `SELECT s.*, u.full_name AS user_name, u.email AS user_email
         FROM security_audit_logs s
         LEFT JOIN users u ON u.id = s.user_id
         ORDER BY s.created_at DESC
         LIMIT 120`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      ok: true,
      auditLogs: auditLogs.map((l) => ({
        id: String(l.id),
        actorId: l.actor_id ? String(l.actor_id) : null,
        actorName: l.actor_name ? String(l.actor_name) : 'Sistem',
        actorRole: String(l.actor_role),
        action: String(l.action),
        entityType: String(l.entity_type),
        entityId: String(l.entity_id),
        metadata: JSON.parse(String(l.metadata_json || '{}')),
        ipAddress: String(l.ip_address),
        createdAt: String(l.created_at),
      })),
      securityLogs: securityLogs.map((s) => ({
        id: String(s.id),
        userId: s.user_id ? String(s.user_id) : null,
        userName: s.user_name ? String(s.user_name) : 'Bilinmeyen',
        userEmail: s.user_email ? String(s.user_email) : '-',
        userRole: String(s.user_role),
        eventType: String(s.event_type),
        resourceType: String(s.resource_type),
        resourceId: String(s.resource_id),
        reason: String(s.reason),
        ipAddress: String(s.ip_address),
        createdAt: String(s.created_at),
      })),
    });
  });

  router.get('/reports/export', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT pt.id, pt.created_at, pt.environment, pt.provider, pt.status,
                pt.gross_amount_try, pt.commission_amount_try, pt.driver_net_amount_try,
                pt.refunded_amount_try, pt.cancellation_fee_try,
                t.pickup_region, t.dropoff_region
         FROM payment_transactions pt
         JOIN trip_requests t ON t.id = pt.trip_request_id
         ORDER BY pt.created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const header =
      'IslemID,Tarih,Ortam,Saglayici,Durum,Kalkis,Varis,BrutTL,KomisyonTL,SurucuNetTL,IadeTL,IptalKesintiTL\n';
    const lines = rows.map((r) =>
      [
        r.id,
        r.created_at,
        r.environment,
        r.provider,
        r.status,
        `"${String(r.pickup_region).replace(/"/g, '""')}"`,
        `"${String(r.dropoff_region).replace(/"/g, '""')}"`,
        r.gross_amount_try,
        r.commission_amount_try,
        r.driver_net_amount_try,
        r.refunded_amount_try,
        r.cancellation_fee_try,
      ].join(',')
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="finansal-mutabakat-raporu.csv"'
    );
    res.send('\uFEFF' + header + lines.join('\n'));
  });

  router.get('/sos', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT s.*,
                u.full_name AS reporter_name, u.phone AS reporter_phone,
                t.pickup_region, t.dropoff_region, t.status AS trip_status,
                du.full_name AS driver_name, du.phone AS driver_phone,
                v.plate_number
         FROM sos_incidents s
         JOIN users u ON u.id = s.reporter_id
         JOIN trip_requests t ON t.id = s.trip_request_id
         LEFT JOIN matches m ON m.id = s.match_id
         LEFT JOIN users du ON du.id = m.driver_id
         LEFT JOIN vehicles v ON v.driver_id = m.driver_id
         ORDER BY CASE WHEN s.status = 'OPEN' THEN 0 WHEN s.status = 'ACKNOWLEDGED' THEN 1 ELSE 2 END, s.created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      ok: true,
      incidents: rows.map((r) => ({
        id: String(r.id),
        tripRequestId: String(r.trip_request_id),
        matchId: r.match_id ? String(r.match_id) : null,
        reporterName: String(r.reporter_name),
        reporterPhone: String(r.reporter_phone),
        reporterRole: String(r.reporter_role),
        severity: String(r.severity),
        reason: String(r.reason),
        status: String(r.status),
        resolutionNotes: String(r.resolution_notes),
        route: `${r.pickup_region} → ${r.dropoff_region}`,
        tripStatus: String(r.trip_status),
        driverName: r.driver_name ? String(r.driver_name) : null,
        driverPhone: r.driver_phone ? String(r.driver_phone) : null,
        plateNumber: r.plate_number ? String(r.plate_number) : null,
        createdAt: String(r.created_at),
        resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
      })),
    });
  });

  router.patch('/sos/:id', (req, res, next) => {
    try {
      const input = ResolveSosAlertSchema.parse(req.body);
      const sosId = req.params.id;
      const nowIso = new Date().toISOString();

      const upd = db
        .prepare(
          `UPDATE sos_incidents
           SET status = ?, resolution_notes = ?, resolved_by = ?, resolved_at = CASE WHEN ? = 'RESOLVED' THEN ? ELSE resolved_at END, updated_at = ?
           WHERE id = ?`
        )
        .run(
          input.status,
          input.resolutionNotes,
          req.actor!.id,
          input.status,
          nowIso,
          nowIso,
          sosId
        );

      if (upd.changes === 0) {
        throw new AppError(404, 'SOS_NOT_FOUND', 'Acil durum kaydı bulunamadı.');
      }

      logAuditEvent(db, {
        actorId: req.actor!.id,
        actorRole: 'ADMIN',
        action: `SOS_INCIDENT_${input.status}`,
        entityType: 'SOS_INCIDENT',
        entityId: sosId,
        metadata: { resolutionNotes: input.resolutionNotes },
        ipAddress: req.reqMeta.ipAddress,
      });

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/system/backup', (req, res, next) => {
    try {
      const backup = createDatabaseBackup(db);
      logAuditEvent(db, {
        actorId: req.actor!.id,
        actorRole: 'ADMIN',
        action: 'DATABASE_BACKUP_CREATED',
        entityType: 'SYSTEM',
        entityId: backup.backupPath,
        metadata: { sizeBytes: backup.sizeBytes },
        ipAddress: req.reqMeta.ipAddress,
      });
      res.json({ ok: true, backup });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
