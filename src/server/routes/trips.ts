import { Router } from 'express';
import {
  CancelTripSchema,
  CreateApplicationSchema,
  CreateReviewSchema,
  CreateSosAlertSchema,
  CreateTicketSchema,
  CreateTripRequestSchema,
  ISTANBUL_REGION_COORDS,
  SelectDriverSchema,
  SendMatchMessageSchema,
  UpdateTelemetrySchema,
  UpdateTripStatusSchema,
  estimateZoneRouteMetrics,
  type ApplicationStatus,
  type VehicleCategory,
} from '../../shared/contracts.js';
import { runImmediateTransaction, type SQLiteDB } from '../db/database.js';
import type { RealtimeHub } from '../realtime/wsHub.js';
import {
  createAuthMiddleware,
  globalRateLimiter,
  requireRoles,
} from '../middleware/authMiddleware.js';
import {
  AppError,
  createId,
  maskDriverNameBeforeMatch,
  maskPlateBeforeMatch,
} from '../services/security.js';
import {
  authorizeAndGetTripPrivateDetails,
  logAuditEvent,
  logSecurityEvent,
  toPublicPoolTripDTO,
} from '../services/privacyGuard.js';
import { MatchingService } from '../services/matchingService.js';

export function createTripsRouter(db: SQLiteDB, hub: RealtimeHub): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  const matchingService = new MatchingService(db, hub);
  const writeLimiter = globalRateLimiter.middleware({
    bucketPrefix: 'trips_write',
    windowMs: 60_000,
    maxRequests: 40,
  });

  /**
   * Passenger creates a new Trip Request.
   * Immediately publishes anonymized fields to the Live Job Pool via WebSocket.
   */
  router.post(
    '/',
    requireAuth,
    requireRoles(db, 'PASSENGER'),
    writeLimiter,
    (req, res, next) => {
      try {
        const input = CreateTripRequestSchema.parse(req.body);
        const passengerId = req.actor!.id;
        const now = new Date();
        const nowIso = now.toISOString();
        const expiresAtIso = new Date(
          now.getTime() + input.expiresInMinutes * 60 * 1000
        ).toISOString();
        const tripId = createId('trp');

        runImmediateTransaction(db, () => {
          db.prepare(
            `INSERT INTO trip_requests
              (id, passenger_id, pickup_region, dropoff_region, pickup_exact_address, dropoff_exact_address,
               pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, scheduled_at, is_immediate,
               passenger_count, luggage_count, vehicle_category, vehicle_requirements_json,
               estimated_distance_km, passenger_offer_try, private_notes, status, version,
               expires_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', 1, ?, ?, ?)`
          ).run(
            tripId,
            passengerId,
            input.pickupRegion,
            input.dropoffRegion,
            input.pickupExactAddress,
            input.dropoffExactAddress,
            input.pickupLat ?? null,
            input.pickupLng ?? null,
            input.dropoffLat ?? null,
            input.dropoffLng ?? null,
            input.scheduledAt,
            input.isImmediate ? 1 : 0,
            input.passengerCount,
            input.luggageCount,
            input.vehicleCategory,
            JSON.stringify(input.vehicleRequirements),
            input.estimatedDistanceKm,
            input.passengerOfferTry ?? null,
            input.privateNotes ?? '',
            expiresAtIso,
            nowIso,
            nowIso
          );

          logAuditEvent(db, {
            actorId: passengerId,
            actorRole: 'PASSENGER',
            action: 'TRIP_REQUEST_CREATED',
            entityType: 'TRIP_REQUEST',
            entityId: tripId,
            metadata: {
              pickupRegion: input.pickupRegion,
              dropoffRegion: input.dropoffRegion,
              vehicleCategory: input.vehicleCategory,
            },
            ipAddress: req.reqMeta.ipAddress,
          });
        });

        hub.broadcastPoolTrip('pool:trip_created', tripId);

        res.status(201).json({
          ok: true,
          tripId,
          status: 'OPEN',
          expiresAt: expiresAtIso,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  /**
   * Lists trips appropriate to the caller's role:
   * - PASSENGER: their own trips + application counts + payment summary
   * - DRIVER: trips where they are the matched driver (with unlocked info if active/completed)
   * - ADMIN: recent trips across the platform
   */
  router.get('/', requireAuth, (req, res) => {
    hub.sweepExpiredTrips();
    const actor = req.actor!;

    if (actor.role === 'PASSENGER') {
      const rows = db
        .prepare(
          `SELECT t.*,
            (SELECT COUNT(*) FROM trip_applications a WHERE a.trip_request_id = t.id AND a.status = 'PENDING') AS pending_app_count,
            m.id AS match_id, m.agreed_price_try, m.commission_amount_try, m.driver_net_amount_try,
            m.boarding_pin, m.driver_id, m.status AS match_status,
            du.full_name AS driver_name, du.phone AS driver_phone, du.rating_avg AS driver_rating,
            v.brand, v.model, v.year, v.color, v.plate_number,
            pt.status AS payment_status, pt.payment_method_masked, pt.environment AS payment_env,
            pt.refunded_amount_try, pt.cancellation_fee_try
           FROM trip_requests t
           LEFT JOIN matches m ON m.trip_request_id = t.id AND m.status IN ('ACTIVE', 'COMPLETED')
           LEFT JOIN users du ON du.id = m.driver_id
           LEFT JOIN vehicles v ON v.driver_id = m.driver_id
           LEFT JOIN payment_transactions pt ON pt.match_id = m.id
           WHERE t.passenger_id = ?
           ORDER BY t.created_at DESC`
        )
        .all(actor.id) as Array<Record<string, unknown>>;

      const myReviews = db
        .prepare('SELECT trip_request_id, rating, comment FROM trip_reviews WHERE reviewer_id = ?')
        .all(actor.id) as Array<Record<string, unknown>>;
      const reviewMap = new Map(myReviews.map((r) => [String(r.trip_request_id), r]));

      res.json({
        ok: true,
        trips: rows.map((r) => {
          const rev = reviewMap.get(String(r.id));
          return {
            id: String(r.id),
            pickupRegion: String(r.pickup_region),
            dropoffRegion: String(r.dropoff_region),
            pickupExactAddress: String(r.pickup_exact_address),
            dropoffExactAddress: String(r.dropoff_exact_address),
            scheduledAt: String(r.scheduled_at),
            isImmediate: Boolean(r.is_immediate),
            passengerCount: Number(r.passenger_count),
            luggageCount: Number(r.luggage_count),
            vehicleCategory: String(r.vehicle_category),
            vehicleRequirements: JSON.parse(String(r.vehicle_requirements_json || '[]')),
            estimatedDistanceKm: Number(r.estimated_distance_km),
            passengerOfferTry: r.passenger_offer_try !== null ? Number(r.passenger_offer_try) : null,
            privateNotes: String(r.private_notes),
            status: String(r.status),
            expiresAt: String(r.expires_at),
            createdAt: String(r.created_at),
            pendingApplicationCount: Number(r.pending_app_count ?? 0),
            match: r.match_id
              ? {
                  id: String(r.match_id),
                  agreedPriceTry: Number(r.agreed_price_try),
                  commissionAmountTry: Number(r.commission_amount_try),
                  driverNetAmountTry: Number(r.driver_net_amount_try),
                  boardingPin: String(r.boarding_pin),
                  driverFullName: String(r.driver_name),
                  driverPhone: String(r.driver_phone),
                  driverRatingAvg: Number(r.driver_rating ?? 5),
                  vehicleLabel: r.brand
                    ? `${r.brand} ${r.model} (${r.year} · ${r.color})`
                    : '-',
                  plateNumber: r.plate_number ? String(r.plate_number) : '-',
                  paymentStatus: r.payment_status ? String(r.payment_status) : null,
                  paymentMethodMasked: r.payment_method_masked
                    ? String(r.payment_method_masked)
                    : null,
                  paymentEnvironment: r.payment_env ? String(r.payment_env) : 'TEST',
                  refundedAmountTry: Number(r.refunded_amount_try ?? 0),
                  cancellationFeeTry: Number(r.cancellation_fee_try ?? 0),
                }
              : null,
            myReview: rev
              ? { rating: Number(rev.rating), comment: String(rev.comment) }
              : null,
          };
        }),
      });
      return;
    }

    if (actor.role === 'DRIVER') {
      const rows = db
        .prepare(
          `SELECT t.*, m.id AS match_id, m.agreed_price_try, m.commission_amount_try,
                  m.driver_net_amount_try, m.status AS match_status, m.confirmed_at, m.completed_at,
                  pu.full_name AS passenger_name, pu.phone AS passenger_phone, pu.rating_avg AS passenger_rating
           FROM matches m
           JOIN trip_requests t ON t.id = m.trip_request_id
           JOIN users pu ON pu.id = t.passenger_id
           WHERE m.driver_id = ?
           ORDER BY m.confirmed_at DESC`
        )
        .all(actor.id) as Array<Record<string, unknown>>;

      const myReviews = db
        .prepare('SELECT trip_request_id, rating, comment FROM trip_reviews WHERE reviewer_id = ?')
        .all(actor.id) as Array<Record<string, unknown>>;
      const reviewMap = new Map(myReviews.map((r) => [String(r.trip_request_id), r]));

      res.json({
        ok: true,
        trips: rows.map((r) => {
          const isMatchCancelled = r.match_status === 'CANCELLED';
          const rev = reviewMap.get(String(r.id));
          return {
            id: String(r.id),
            matchId: String(r.match_id),
            matchStatus: String(r.match_status),
            status: String(r.status),
            pickupRegion: String(r.pickup_region),
            dropoffRegion: String(r.dropoff_region),
            scheduledAt: String(r.scheduled_at),
            passengerCount: Number(r.passenger_count),
            luggageCount: Number(r.luggage_count),
            vehicleCategory: String(r.vehicle_category),
            agreedPriceTry: Number(r.agreed_price_try),
            commissionAmountTry: Number(r.commission_amount_try),
            driverNetAmountTry: Number(r.driver_net_amount_try),
            confirmedAt: String(r.confirmed_at),
            completedAt: r.completed_at ? String(r.completed_at) : null,
            // If match was cancelled, re-mask passenger private details so cancelled drivers retain no live PII access!
            unlockedPassenger: isMatchCancelled
              ? null
              : {
                  fullName: String(r.passenger_name),
                  phone: String(r.passenger_phone),
                  ratingAvg: Number(r.passenger_rating ?? 5),
                  pickupExactAddress: String(r.pickup_exact_address),
                  dropoffExactAddress: String(r.dropoff_exact_address),
                  privateNotes: String(r.private_notes),
                },
            myReview: rev
              ? { rating: Number(rev.rating), comment: String(rev.comment) }
              : null,
          };
        }),
      });
      return;
    }

    // ADMIN
    const rows = db
      .prepare('SELECT * FROM trip_requests ORDER BY created_at DESC LIMIT 100')
      .all() as Array<Record<string, unknown>>;
    res.json({ ok: true, trips: rows });
  });

  /**
   * Trip detail endpoint with strict role & match-state projection:
   * - Owner Passenger: sees their trip + anonymized/comparative driver applications before match, and full driver info after match.
   * - Matched Driver: sees trip + unlocked passenger details.
   * - Unmatched Driver: sees ONLY `PublicPoolTripDTO` if trip is OPEN; if matched to someone else, 403 + security log!
   * - Another Passenger: 403 + security log!
   */
  router.get('/:id', requireAuth, (req, res, next) => {
    try {
      const tripId = req.params.id;
      const actor = req.actor!;
      const trip = db
        .prepare('SELECT * FROM trip_requests WHERE id = ?')
        .get(tripId) as Record<string, unknown> | undefined;

      if (!trip) {
        throw new AppError(404, 'TRIP_NOT_FOUND', 'Yolculuk talebi bulunamadı.');
      }

      const activeMatch = db
        .prepare(
          "SELECT * FROM matches WHERE trip_request_id = ? AND status IN ('ACTIVE', 'COMPLETED') ORDER BY confirmed_at DESC LIMIT 1"
        )
        .get(tripId) as Record<string, unknown> | undefined;

      // PASSENGER who owns this trip
      if (actor.role === 'PASSENGER') {
        if (String(trip.passenger_id) !== actor.id) {
          logSecurityEvent(db, {
            userId: actor.id,
            userRole: 'PASSENGER',
            eventType: 'OTHER_PASSENGER_TRIP_ACCESS_BLOCKED',
            resourceType: 'TRIP_REQUEST',
            resourceId: tripId,
            reason: 'Başka bir yolcunun talebine erişim engellendi.',
            ipAddress: req.reqMeta.ipAddress,
            userAgent: req.reqMeta.userAgent,
          });
          throw new AppError(403, 'FORBIDDEN_TRIP', 'Bu yolculuk talebini görüntüleme yetkiniz yok.');
        }

        const applications = db
          .prepare(
            `SELECT a.*, u.full_name AS driver_name, u.rating_avg, u.rating_count,
                    dp.total_completed_trips,
                    v.brand, v.model, v.year, v.color, v.category, v.plate_number, v.seat_capacity, v.luggage_capacity
             FROM trip_applications a
             JOIN users u ON u.id = a.driver_id
             LEFT JOIN driver_profiles dp ON dp.user_id = a.driver_id
             LEFT JOIN vehicles v ON v.driver_id = a.driver_id
             WHERE a.trip_request_id = ? AND a.status IN ('PENDING', 'ACCEPTED', 'NOT_SELECTED')
             ORDER BY a.proposed_price_try ASC, a.eta_minutes ASC`
          )
          .all(tripId) as Array<Record<string, unknown>>;

        const isMatched = Boolean(activeMatch);

        res.json({
          ok: true,
          trip: {
            id: String(trip.id),
            status: String(trip.status),
            pickupRegion: String(trip.pickup_region),
            dropoffRegion: String(trip.dropoff_region),
            pickupExactAddress: String(trip.pickup_exact_address),
            dropoffExactAddress: String(trip.dropoff_exact_address),
            scheduledAt: String(trip.scheduled_at),
            passengerCount: Number(trip.passenger_count),
            luggageCount: Number(trip.luggage_count),
            vehicleCategory: String(trip.vehicle_category),
            vehicleRequirements: JSON.parse(String(trip.vehicle_requirements_json || '[]')),
            privateNotes: String(trip.private_notes),
            expiresAt: String(trip.expires_at),
          },
          applications: applications.map((a) => {
            const isSelectedThis = isMatched && String(activeMatch!.application_id) === String(a.id);
            return {
              id: String(a.id),
              driverId: String(a.driver_id),
              // Mask driver surname & full plate until Passenger confirms the match with this driver!
              driverDisplayName: isSelectedThis
                ? String(a.driver_name)
                : maskDriverNameBeforeMatch(String(a.driver_name)),
              ratingAvg: Number(a.rating_avg ?? 5),
              ratingCount: Number(a.rating_count ?? 0),
              completedTrips: Number(a.total_completed_trips ?? 0),
              proposedPriceTry: Number(a.proposed_price_try),
              etaMinutes: Number(a.eta_minutes),
              coverNote: String(a.cover_note),
              status: String(a.status),
              vehicle: {
                brand: String(a.brand ?? ''),
                model: String(a.model ?? ''),
                year: Number(a.year ?? 2024),
                color: String(a.color ?? ''),
                category: String(a.category ?? 'STANDART'),
                seatCapacity: Number(a.seat_capacity ?? 4),
                luggageCapacity: Number(a.luggage_capacity ?? 2),
                plateDisplay: isSelectedThis
                  ? String(a.plate_number)
                  : maskPlateBeforeMatch(String(a.plate_number ?? '')),
              },
              createdAt: String(a.created_at),
            };
          }),
          privateDetails: isMatched
            ? authorizeAndGetTripPrivateDetails(db, tripId, actor, req.reqMeta)
            : null,
        });
        return;
      }

      // DRIVER
      if (actor.role === 'DRIVER') {
        const isMatchedDriver = activeMatch && String(activeMatch.driver_id) === actor.id;
        if (isMatchedDriver) {
          const privateDetails = authorizeAndGetTripPrivateDetails(db, tripId, actor, req.reqMeta);
          res.json({
            ok: true,
            trip: toPublicPoolTripDTO(trip, 1, null),
            privateDetails,
          });
          return;
        }

        if (trip.status === 'OPEN') {
          const countRow = db
            .prepare("SELECT COUNT(*) AS cnt FROM trip_applications WHERE trip_request_id = ? AND status = 'PENDING'")
            .get(tripId) as Record<string, unknown>;
          const myApp = db
            .prepare('SELECT id, proposed_price_try, eta_minutes, status, cover_note FROM trip_applications WHERE trip_request_id = ? AND driver_id = ?')
            .get(tripId, actor.id) as Record<string, unknown> | undefined;

          res.json({
            ok: true,
            trip: toPublicPoolTripDTO(
              trip,
              Number(countRow?.cnt ?? 0),
              myApp
                ? {
                    id: String(myApp.id),
                    proposedPriceTry: Number(myApp.proposed_price_try),
                    etaMinutes: Number(myApp.eta_minutes),
                    status: String(myApp.status) as ApplicationStatus,
                    coverNote: String(myApp.cover_note),
                  }
                : null
            ),
            privateDetails: null,
          });
          return;
        }

        logSecurityEvent(db, {
          userId: actor.id,
          userRole: 'DRIVER',
          eventType: 'NON_MATCHED_DRIVER_TRIP_ACCESS_BLOCKED',
          resourceType: 'TRIP_REQUEST',
          resourceId: tripId,
          reason: 'Başka bir sürücüyle eşleşmiş veya kapanmış talebe erişim engellendi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(403, 'FORBIDDEN_TRIP', 'Bu yolculuğun detaylarına erişim yetkiniz yok.');
      }

      // ADMIN
      res.json({
        ok: true,
        trip,
        privateDetails: authorizeAndGetTripPrivateDetails(db, tripId, actor, req.reqMeta),
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Explicit Private Information Gate (`/api/trips/:id/private`).
   * Strictly returns 403 + writes `security_audit_logs` on any unauthorized or pre-match driver call.
   */
  router.get('/:id/private', requireAuth, (req, res, next) => {
    try {
      const details = authorizeAndGetTripPrivateDetails(
        db,
        req.params.id,
        req.actor!,
        req.reqMeta
      );
      res.json({ ok: true, privateDetails: details });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Driver applies to an OPEN trip request.
   * Never auto-assigns the trip!
   */
  router.post(
    '/:id/apply',
    requireAuth,
    requireRoles(db, 'DRIVER'),
    writeLimiter,
    (req, res, next) => {
      try {
        const input = CreateApplicationSchema.parse(req.body);
        const application = matchingService.applyToTrip({
          tripId: req.params.id,
          driver: req.actor!,
          proposedPriceTry: input.proposedPriceTry,
          etaMinutes: input.etaMinutes,
          coverNote: input.coverNote ?? '',
          meta: req.reqMeta,
        });
        res.status(201).json({ ok: true, application });
      } catch (err) {
        next(err);
      }
    }
  );

  router.delete(
    '/:id/applications/:appId',
    requireAuth,
    requireRoles(db, 'DRIVER'),
    (req, res, next) => {
      try {
        const tripId = req.params.id;
        const appId = req.params.appId;
        const now = new Date().toISOString();

        const appRow = db
          .prepare('SELECT * FROM trip_applications WHERE id = ? AND trip_request_id = ?')
          .get(appId, tripId) as Record<string, unknown> | undefined;

        if (!appRow || String(appRow.driver_id) !== req.actor!.id) {
          throw new AppError(404, 'APPLICATION_NOT_FOUND', 'Başvuru bulunamadı.');
        }
        if (appRow.status !== 'PENDING') {
          throw new AppError(409, 'CANNOT_WITHDRAW', 'Yalnızca beklemedeki başvurular geri çekilebilir.');
        }

        db.prepare("UPDATE trip_applications SET status = 'WITHDRAWN', updated_at = ? WHERE id = ?").run(
          now,
          appId
        );

        const trip = db
          .prepare('SELECT passenger_id FROM trip_requests WHERE id = ?')
          .get(tripId) as Record<string, unknown> | undefined;

        if (trip) {
          hub.sendToUser(String(trip.passenger_id), 'trip:application_withdrawn', {
            tripId,
            applicationId: appId,
          });
          hub.broadcastPoolTrip('pool:trip_updated', tripId);
        }

        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  /**
   * Passenger selects their preferred driver application and confirms the match atomically.
   */
  router.post(
    '/:id/select-driver',
    requireAuth,
    requireRoles(db, 'PASSENGER'),
    writeLimiter,
    async (req, res, next) => {
      try {
        const input = SelectDriverSchema.parse(req.body);
        const headerIdem = req.headers['idempotency-key'];
        const idempotencyKey =
          typeof headerIdem === 'string' && headerIdem.trim().length >= 4
            ? headerIdem.trim()
            : `auto_${req.params.id}_${input.applicationId}`;

        const result = await matchingService.selectDriverAtomic({
          tripId: req.params.id,
          applicationId: input.applicationId,
          passenger: req.actor!,
          paymentMethodToken: input.paymentMethodToken,
          idempotencyKey,
          meta: req.reqMeta,
        });

        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  /**
   * Trip operational progression (`DRIVER_EN_ROUTE` -> `DRIVER_ARRIVED` -> `IN_PROGRESS` [PIN] -> `COMPLETED`).
   */
  router.post('/:id/status', requireAuth, async (req, res, next) => {
    try {
      const input = UpdateTripStatusSchema.parse(req.body);
      const result = await matchingService.advanceTripStatus({
        tripId: req.params.id,
        nextStatus: input.nextStatus,
        boardingPin: input.boardingPin,
        actor: req.actor!,
        meta: req.reqMeta,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  /**
   * Trip or Match cancellation (with optional Live Pool re-open).
   */
  router.post('/:id/cancel', requireAuth, async (req, res, next) => {
    try {
      const input = CancelTripSchema.parse(req.body);
      const result = await matchingService.cancelTripOrMatch({
        tripId: req.params.id,
        reason: input.reason,
        reopenPool: input.reopenPool ?? true,
        actor: req.actor!,
        meta: req.reqMeta,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  /**
   * Bidirectional rating & review after trip completion.
   */
  router.post('/:id/reviews', requireAuth, (req, res, next) => {
    try {
      const input = CreateReviewSchema.parse(req.body);
      const tripId = req.params.id;
      const actor = req.actor!;

      const match = db
        .prepare(
          `SELECT m.*, t.status AS trip_status
           FROM matches m
           JOIN trip_requests t ON t.id = m.trip_request_id
           WHERE m.trip_request_id = ? AND m.status = 'COMPLETED'`
        )
        .get(tripId) as Record<string, unknown> | undefined;

      if (!match || match.trip_status !== 'COMPLETED') {
        throw new AppError(
          400,
          'REVIEW_REQUIRES_COMPLETED_TRIP',
          'Değerlendirme yalnızca tamamlanmış yolculuklar için yapılabilir.'
        );
      }

      let revieweeId: string;
      let reviewerRole: 'PASSENGER' | 'DRIVER';

      if (actor.role === 'PASSENGER' && String(match.passenger_id) === actor.id) {
        revieweeId = String(match.driver_id);
        reviewerRole = 'PASSENGER';
      } else if (actor.role === 'DRIVER' && String(match.driver_id) === actor.id) {
        revieweeId = String(match.passenger_id);
        reviewerRole = 'DRIVER';
      } else {
        throw new AppError(403, 'REVIEW_FORBIDDEN', 'Yalnızca yolculuğun tarafları değerlendirme yapabilir.');
      }

      const reviewId = createId('rev');
      const now = new Date().toISOString();

      runImmediateTransaction(db, () => {
        const dup = db
          .prepare('SELECT id FROM trip_reviews WHERE trip_request_id = ? AND reviewer_id = ?')
          .get(tripId, actor.id);
        if (dup) {
          throw new AppError(409, 'ALREADY_REVIEWED', 'Bu yolculuk için zaten değerlendirme yaptınız.');
        }

        db.prepare(
          `INSERT INTO trip_reviews
            (id, trip_request_id, match_id, reviewer_id, reviewee_id, reviewer_role, rating, comment, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          reviewId,
          tripId,
          String(match.id),
          actor.id,
          revieweeId,
          reviewerRole,
          input.rating,
          input.comment ?? '',
          now
        );

        const agg = db
          .prepare('SELECT AVG(rating) AS avg_r, COUNT(*) AS cnt FROM trip_reviews WHERE reviewee_id = ?')
          .get(revieweeId) as Record<string, unknown>;

        db.prepare('UPDATE users SET rating_avg = ?, rating_count = ?, updated_at = ? WHERE id = ?').run(
          Math.round(Number(agg.avg_r ?? 5) * 100) / 100,
          Number(agg.cnt ?? 1),
          now,
          revieweeId
        );

        logAuditEvent(db, {
          actorId: actor.id,
          actorRole: reviewerRole,
          action: 'TRIP_REVIEW_SUBMITTED',
          entityType: 'TRIP_REVIEW',
          entityId: reviewId,
          metadata: { tripId, revieweeId, rating: input.rating },
          ipAddress: req.reqMeta.ipAddress,
        });
      });

      res.status(201).json({ ok: true, reviewId });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Post-Match Audited In-App Messaging (`/api/trips/:id/messages`)
   * Strictly accessible ONLY to matched passenger, matched driver, or ADMIN.
   * Sending new messages is locked unless match.status === 'ACTIVE'.
   */
  router.get('/:id/messages', requireAuth, (req, res, next) => {
    try {
      const tripId = req.params.id;
      const actor = req.actor!;
      const match = db
        .prepare(
          "SELECT * FROM matches WHERE trip_request_id = ? AND status IN ('ACTIVE', 'COMPLETED') ORDER BY confirmed_at DESC LIMIT 1"
        )
        .get(tripId) as Record<string, unknown> | undefined;

      if (!match) {
        logSecurityEvent(db, {
          userId: actor.id,
          userRole: actor.role,
          eventType: 'PRE_MATCH_CHAT_ACCESS_BLOCKED',
          resourceType: 'TRIP_CHAT',
          resourceId: tripId,
          reason: 'Kesinleşmiş eşleşme olmadan mesajlaşma kanalına erişim reddedildi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(403, 'CHAT_REQUIRES_MATCH', 'Mesajlaşma yalnızca kesinleşmiş eşleşme sonrasında kullanılabilir.');
      }

      const isAuthorized =
        actor.role === 'ADMIN' ||
        String(match.passenger_id) === actor.id ||
        String(match.driver_id) === actor.id;

      if (!isAuthorized) {
        logSecurityEvent(db, {
          userId: actor.id,
          userRole: actor.role,
          eventType: 'UNAUTHORIZED_CHAT_ACCESS_BLOCKED',
          resourceType: 'TRIP_CHAT',
          resourceId: tripId,
          reason: 'Eşleşme tarafı olmayan kullanıcının mesajlara erişimi engellendi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(403, 'FORBIDDEN_CHAT', 'Bu eşleşmenin mesajlarına erişim yetkiniz yok.');
      }

      const rows = db
        .prepare(
          `SELECT m.*, u.full_name AS sender_name
           FROM match_messages m
           JOIN users u ON u.id = m.sender_id
           WHERE m.match_id = ?
           ORDER BY m.created_at ASC`
        )
        .all(String(match.id)) as Array<Record<string, unknown>>;

      res.json({
        ok: true,
        matchId: String(match.id),
        chatOpen: String(match.status) === 'ACTIVE',
        messages: rows.map((r) => ({
          id: String(r.id),
          matchId: String(r.match_id),
          tripRequestId: String(r.trip_request_id),
          senderId: String(r.sender_id),
          senderRole: String(r.sender_role),
          senderName: String(r.sender_name),
          body: String(r.body),
          createdAt: String(r.created_at),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/messages', requireAuth, writeLimiter, (req, res, next) => {
    try {
      const tripId = req.params.id;
      const actor = req.actor!;
      const input = SendMatchMessageSchema.parse(req.body);

      const match = db
        .prepare(
          'SELECT * FROM matches WHERE trip_request_id = ? ORDER BY confirmed_at DESC LIMIT 1'
        )
        .get(tripId) as Record<string, unknown> | undefined;

      if (!match) {
        logSecurityEvent(db, {
          userId: actor.id,
          userRole: actor.role,
          eventType: 'PRE_MATCH_CHAT_SEND_BLOCKED',
          resourceType: 'TRIP_CHAT',
          resourceId: tripId,
          reason: 'Eşleşme olmadan mesaj gönderme girişimi engellendi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(403, 'CHAT_REQUIRES_MATCH', 'Mesaj göndermek için aktif bir eşleşme bulunmalıdır.');
      }

      const isMatchedParty =
        (actor.role === 'PASSENGER' && String(match.passenger_id) === actor.id) ||
        (actor.role === 'DRIVER' && String(match.driver_id) === actor.id);

      if (!isMatchedParty) {
        logSecurityEvent(db, {
          userId: actor.id,
          userRole: actor.role,
          eventType: 'UNAUTHORIZED_CHAT_SEND_BLOCKED',
          resourceType: 'TRIP_CHAT',
          resourceId: tripId,
          reason: 'Eşleşmeye dahil olmayan kullanıcının mesaj gönderimi engellendi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(403, 'FORBIDDEN_CHAT', 'Yalnızca eşleşen yolcu ve seçilen sürücü mesaj gönderebilir.');
      }

      if (String(match.status) !== 'ACTIVE') {
        throw new AppError(
          409,
          'CHAT_CLOSED',
          'Tamamlanmış veya iptal edilmiş yolculuklarda mesaj kanalı salt okunurdur.'
        );
      }

      const msgId = createId('msg');
      const nowIso = new Date().toISOString();
      db.prepare(
        `INSERT INTO match_messages (id, match_id, trip_request_id, sender_id, sender_role, body, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(msgId, String(match.id), tripId, actor.id, actor.role, input.body, nowIso);

      const payload = {
        id: msgId,
        matchId: String(match.id),
        tripRequestId: tripId,
        senderId: actor.id,
        senderRole: actor.role,
        senderName: actor.fullName,
        body: input.body,
        createdAt: nowIso,
      };

      const recipientId =
        actor.id === String(match.passenger_id) ? String(match.driver_id) : String(match.passenger_id);
      hub.sendToUser(recipientId, 'match:message_created', payload);
      hub.sendToUser(actor.id, 'match:message_created', payload);

      res.status(201).json({ ok: true, message: payload });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Live Driver Route Telemetry (`/api/trips/:id/telemetry`)
   * Strictly gated to matched parties & ADMIN.
   */
  router.get('/:id/telemetry', requireAuth, (req, res, next) => {
    try {
      const tripId = req.params.id;
      const actor = req.actor!;
      const trip = db.prepare('SELECT * FROM trip_requests WHERE id = ?').get(tripId) as
        | Record<string, unknown>
        | undefined;
      if (!trip) {
        throw new AppError(404, 'TRIP_NOT_FOUND', 'Yolculuk talebi bulunamadı.');
      }

      const match = db
        .prepare(
          "SELECT * FROM matches WHERE trip_request_id = ? AND status IN ('ACTIVE', 'COMPLETED') ORDER BY confirmed_at DESC LIMIT 1"
        )
        .get(tripId) as Record<string, unknown> | undefined;

      if (!match) {
        logSecurityEvent(db, {
          userId: actor.id,
          userRole: actor.role,
          eventType: 'PRE_MATCH_TELEMETRY_BLOCKED',
          resourceType: 'TRIP_TELEMETRY',
          resourceId: tripId,
          reason: 'Eşleşme öncesi canlı konum verisine erişim engellendi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(403, 'TELEMETRY_REQUIRES_MATCH', 'Canlı konum verisi yalnızca aktif eşleşmelerde açılır.');
      }

      const isAuthorized =
        actor.role === 'ADMIN' ||
        String(match.passenger_id) === actor.id ||
        String(match.driver_id) === actor.id;

      if (!isAuthorized) {
        logSecurityEvent(db, {
          userId: actor.id,
          userRole: actor.role,
          eventType: 'UNAUTHORIZED_TELEMETRY_BLOCKED',
          resourceType: 'TRIP_TELEMETRY',
          resourceId: tripId,
          reason: 'Yetkisiz kullanıcının canlı telemetri sorgusu engellendi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(403, 'FORBIDDEN_TELEMETRY', 'Bu yolculuğun canlı konum verisine erişim yetkiniz yok.');
      }

      const row = db
        .prepare('SELECT * FROM trip_telemetry WHERE match_id = ?')
        .get(String(match.id)) as Record<string, unknown> | undefined;

      const pickupCoord = ISTANBUL_REGION_COORDS[String(trip.pickup_region)] ?? {
        lat: 41.0082,
        lng: 28.9784,
      };
      const dropoffCoord = ISTANBUL_REGION_COORDS[String(trip.dropoff_region)] ?? {
        lat: 41.0631,
        lng: 29.0128,
      };
      const metrics = estimateZoneRouteMetrics(
        String(trip.pickup_region),
        String(trip.dropoff_region),
        String(trip.vehicle_category) as VehicleCategory
      );

      if (!row) {
        const defaultPct =
          trip.status === 'COMPLETED'
            ? 100
            : trip.status === 'IN_PROGRESS'
            ? 45
            : trip.status === 'DRIVER_ARRIVED'
            ? 15
            : trip.status === 'DRIVER_EN_ROUTE'
            ? 8
            : 0;
        const ratio = defaultPct / 100;
        res.json({
          ok: true,
          telemetry: {
            matchId: String(match.id),
            tripRequestId: tripId,
            lat: Number((pickupCoord.lat + (dropoffCoord.lat - pickupCoord.lat) * ratio).toFixed(5)),
            lng: Number((pickupCoord.lng + (dropoffCoord.lng - pickupCoord.lng) * ratio).toFixed(5)),
            progressPct: defaultPct,
            remainingKm: Number((metrics.distanceKm * (1 - ratio)).toFixed(1)),
            remainingEtaMin: Math.max(0, Math.round(metrics.estimatedDurationMin * (1 - ratio))),
            speedKmh: trip.status === 'IN_PROGRESS' ? 52 : 0,
            statusNote: 'Rota başlangıç konumu',
            updatedAt: String(match.confirmed_at),
          },
        });
        return;
      }

      res.json({
        ok: true,
        telemetry: {
          matchId: String(row.match_id),
          tripRequestId: String(row.trip_request_id),
          lat: Number(row.lat),
          lng: Number(row.lng),
          progressPct: Number(row.progress_pct),
          remainingKm: Number(row.remaining_km),
          remainingEtaMin: Number(row.remaining_eta_min),
          speedKmh: Number(row.speed_kmh),
          statusNote: String(row.status_note),
          updatedAt: String(row.updated_at),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/telemetry', requireAuth, requireRoles(db, 'DRIVER'), (req, res, next) => {
    try {
      const tripId = req.params.id;
      const actor = req.actor!;
      const input = UpdateTelemetrySchema.parse(req.body);

      const trip = db.prepare('SELECT * FROM trip_requests WHERE id = ?').get(tripId) as
        | Record<string, unknown>
        | undefined;
      if (!trip) {
        throw new AppError(404, 'TRIP_NOT_FOUND', 'Yolculuk talebi bulunamadı.');
      }

      const match = db
        .prepare("SELECT * FROM matches WHERE trip_request_id = ? AND status = 'ACTIVE' LIMIT 1")
        .get(tripId) as Record<string, unknown> | undefined;

      if (!match || String(match.driver_id) !== actor.id) {
        logSecurityEvent(db, {
          userId: actor.id,
          userRole: 'DRIVER',
          eventType: 'UNAUTHORIZED_TELEMETRY_PUSH_BLOCKED',
          resourceType: 'TRIP_TELEMETRY',
          resourceId: tripId,
          reason: 'Aktif eşleşmenin sürücüsü olmayan hesabın telemetri gönderimi engellendi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(403, 'FORBIDDEN_TELEMETRY', 'Yalnızca eşleşen aktif sürücü canlı konum güncelleyebilir.');
      }

      const pickupCoord = ISTANBUL_REGION_COORDS[String(trip.pickup_region)] ?? {
        lat: 41.0082,
        lng: 28.9784,
      };
      const dropoffCoord = ISTANBUL_REGION_COORDS[String(trip.dropoff_region)] ?? {
        lat: 41.0631,
        lng: 29.0128,
      };
      const metrics = estimateZoneRouteMetrics(
        String(trip.pickup_region),
        String(trip.dropoff_region),
        String(trip.vehicle_category) as VehicleCategory
      );

      const ratio = Math.min(1, Math.max(0, input.progressPct / 100));
      const lat =
        input.lat ?? Number((pickupCoord.lat + (dropoffCoord.lat - pickupCoord.lat) * ratio).toFixed(5));
      const lng =
        input.lng ?? Number((pickupCoord.lng + (dropoffCoord.lng - pickupCoord.lng) * ratio).toFixed(5));
      const remainingKm = Number((metrics.distanceKm * (1 - ratio)).toFixed(1));
      const remainingEtaMin = Math.max(0, Math.round(metrics.estimatedDurationMin * (1 - ratio)));
      const nowIso = new Date().toISOString();

      db.prepare(
        `INSERT INTO trip_telemetry
          (match_id, trip_request_id, driver_id, lat, lng, progress_pct, remaining_km, remaining_eta_min, speed_kmh, status_note, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(match_id) DO UPDATE SET
           lat = excluded.lat,
           lng = excluded.lng,
           progress_pct = excluded.progress_pct,
           remaining_km = excluded.remaining_km,
           remaining_eta_min = excluded.remaining_eta_min,
           speed_kmh = excluded.speed_kmh,
           status_note = excluded.status_note,
           updated_at = excluded.updated_at`
      ).run(
        String(match.id),
        tripId,
        actor.id,
        lat,
        lng,
        input.progressPct,
        remainingKm,
        remainingEtaMin,
        input.speedKmh,
        input.statusNote,
        nowIso
      );

      const telemetryPayload = {
        matchId: String(match.id),
        tripRequestId: tripId,
        lat,
        lng,
        progressPct: input.progressPct,
        remainingKm,
        remainingEtaMin,
        speedKmh: input.speedKmh,
        statusNote: input.statusNote,
        updatedAt: nowIso,
      };

      hub.sendToUser(String(match.passenger_id), 'trip:telemetry_updated', telemetryPayload);
      hub.sendToUser(actor.id, 'trip:telemetry_updated', telemetryPayload);
      hub.sendToRole('ADMIN', 'trip:telemetry_updated', telemetryPayload);

      res.json({ ok: true, telemetry: telemetryPayload });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Emergency Security / SOS Alert (`/api/trips/:id/sos`)
   * Immediately records an SOS incident, creates an urgent GUVENLIK ticket, logs a security event,
   * and broadcasts `admin:sos_alert` to all online Operations Center admins.
   */
  router.post('/:id/sos', requireAuth, writeLimiter, (req, res, next) => {
    try {
      const tripId = req.params.id;
      const actor = req.actor!;
      const input = CreateSosAlertSchema.parse(req.body);

      const trip = db.prepare('SELECT * FROM trip_requests WHERE id = ?').get(tripId) as
        | Record<string, unknown>
        | undefined;
      if (!trip) {
        throw new AppError(404, 'TRIP_NOT_FOUND', 'Yolculuk talebi bulunamadı.');
      }

      const match = db
        .prepare('SELECT * FROM matches WHERE trip_request_id = ? ORDER BY confirmed_at DESC LIMIT 1')
        .get(tripId) as Record<string, unknown> | undefined;

      const isAuthorizedParty =
        (actor.role === 'PASSENGER' && String(trip.passenger_id) === actor.id) ||
        (actor.role === 'DRIVER' && Boolean(match) && String(match!.driver_id) === actor.id);

      if (!isAuthorizedParty) {
        logSecurityEvent(db, {
          userId: actor.id,
          userRole: actor.role,
          eventType: 'UNAUTHORIZED_SOS_BLOCKED',
          resourceType: 'TRIP_REQUEST',
          resourceId: tripId,
          reason: 'Yolculuğun tarafı olmayan kullanıcının SOS çağrısı engellendi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(403, 'FORBIDDEN_SOS', 'Yalnızca yolculuğun yolcusu veya eşleşen sürücüsü acil bildirim açabilir.');
      }

      const sosId = createId('sos');
      const ticketId = createId('tkt');
      const nowIso = new Date().toISOString();

      runImmediateTransaction(db, () => {
        db.prepare(
          `INSERT INTO sos_incidents
            (id, trip_request_id, match_id, reporter_id, reporter_role, severity, reason, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)`
        ).run(
          sosId,
          tripId,
          match ? String(match.id) : null,
          actor.id,
          actor.role,
          input.severity,
          input.reason,
          nowIso,
          nowIso
        );

        db.prepare(
          `INSERT INTO support_tickets
            (id, user_id, trip_request_id, category, subject, description, status, created_at, updated_at)
           VALUES (?, ?, ?, 'GUVENLIK', ?, ?, 'OPEN', ?, ?)`
        ).run(
          ticketId,
          actor.id,
          tripId,
          `[ACİL SOS - ${input.severity}] Yolculuk #${tripId.slice(-6)}`,
          input.reason,
          nowIso,
          nowIso
        );

        logSecurityEvent(db, {
          userId: actor.id,
          userRole: actor.role,
          eventType: 'SOS_EMERGENCY_TRIGGERED',
          resourceType: 'SOS_INCIDENT',
          resourceId: sosId,
          reason: `Acil durum bildirimi (${input.severity}): ${input.reason}`,
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
      });

      hub.sendToRole('ADMIN', 'admin:sos_alert', {
        sosId,
        ticketId,
        tripId,
        reporterName: actor.fullName,
        reporterRole: actor.role,
        severity: input.severity,
        reason: input.reason,
        createdAt: nowIso,
      });

      res.status(201).json({
        ok: true,
        sosId,
        ticketId,
        emergencyHotlineNotice: 'Hayati tehlike durumunda derhal 112 Acil Çağrı Merkezi ile iletişime geçiniz.',
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Digital Settlement & Commission Receipt (`/api/trips/:id/receipt`)
   * Strictly accessible ONLY to matched passenger, matched driver, or ADMIN.
   */
  router.get('/:id/receipt', requireAuth, (req, res, next) => {
    try {
      const tripId = req.params.id;
      const actor = req.actor!;

      const row = db
        .prepare(
          `SELECT t.*,
                  m.id AS match_id, m.passenger_id AS m_passenger_id, m.driver_id AS m_driver_id,
                  m.agreed_price_try, m.commission_rate_bps, m.commission_amount_try, m.driver_net_amount_try,
                  m.status AS match_status, m.confirmed_at, m.completed_at, m.cancelled_at,
                  pu.full_name AS passenger_name,
                  du.full_name AS driver_name,
                  v.brand, v.model, v.plate_number,
                  pt.id AS tx_id, pt.provider, pt.environment, pt.provider_ref, pt.payment_method_masked,
                  pt.status AS payment_status, pt.refunded_amount_try, pt.cancellation_fee_try,
                  pr.status AS payout_status, pr.payout_iban_masked, pr.settled_at
           FROM trip_requests t
           JOIN matches m ON m.trip_request_id = t.id
           JOIN users pu ON pu.id = m.passenger_id
           JOIN users du ON du.id = m.driver_id
           LEFT JOIN vehicles v ON v.driver_id = m.driver_id
           LEFT JOIN payment_transactions pt ON pt.match_id = m.id
           LEFT JOIN payout_records pr ON pr.match_id = m.id
           WHERE t.id = ?
           ORDER BY m.confirmed_at DESC LIMIT 1`
        )
        .get(tripId) as Record<string, unknown> | undefined;

      if (!row) {
        throw new AppError(404, 'RECEIPT_NOT_FOUND', 'Bu yolculuk için finansal mutabakat kaydı bulunamadı.');
      }

      const isAuthorized =
        actor.role === 'ADMIN' ||
        String(row.m_passenger_id) === actor.id ||
        String(row.m_driver_id) === actor.id;

      if (!isAuthorized) {
        logSecurityEvent(db, {
          userId: actor.id,
          userRole: actor.role,
          eventType: 'UNAUTHORIZED_RECEIPT_ACCESS_BLOCKED',
          resourceType: 'TRIP_RECEIPT',
          resourceId: tripId,
          reason: 'Başka bir kullanıcıya ait mutabakat makbuzuna erişim engellendi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(403, 'FORBIDDEN_RECEIPT', 'Bu işlem makbuzunu görüntüleme yetkiniz yok.');
      }

      res.json({
        ok: true,
        receipt: {
          receiptNo: `UA-${String(row.match_id).slice(-8).toUpperCase()}`,
          tripId: String(row.id),
          matchId: String(row.match_id),
          tripStatus: String(row.status),
          matchStatus: String(row.match_status),
          pickupRegion: String(row.pickup_region),
          dropoffRegion: String(row.dropoff_region),
          vehicleCategory: String(row.vehicle_category),
          passengerNameMasked: maskDriverNameBeforeMatch(String(row.passenger_name)),
          driverName: String(row.driver_name),
          vehicleSummary: row.brand ? `${row.brand} ${row.model} (${row.plate_number})` : '-',
          confirmedAt: String(row.confirmed_at),
          completedAt: row.completed_at ? String(row.completed_at) : null,
          cancelledAt: row.cancelled_at ? String(row.cancelled_at) : null,
          financials: {
            currency: 'TRY',
            grossAmountTry: Number(row.agreed_price_try),
            commissionRatePct: Number(row.commission_rate_bps) / 100,
            commissionAmountTry: Number(row.commission_amount_try),
            driverNetAmountTry: Number(row.driver_net_amount_try),
            refundedAmountTry: Number(row.refunded_amount_try ?? 0),
            cancellationFeeTry: Number(row.cancellation_fee_try ?? 0),
            paymentStatus: String(row.payment_status ?? 'AUTHORIZED'),
            paymentProvider: String(row.provider ?? 'test_escrow_gateway'),
            paymentEnvironment: String(row.environment ?? 'TEST'),
            providerReference: String(row.provider_ref ?? '-'),
            paymentMethodMasked: String(row.payment_method_masked ?? '-'),
            payoutStatus: row.payout_status ? String(row.payout_status) : 'YOK',
            payoutIbanMasked: row.payout_iban_masked ? String(row.payout_iban_masked) : null,
            payoutSettledAt: row.settled_at ? String(row.settled_at) : null,
          },
          legalDisclaimer:
            'PİLOT / TEST BİLGİ FİŞİ: Bu belge yalnızca dijital aracılık ve test emanet mutabakat özeti niteliğindedir; VUK kapsamında resmi e-Arşiv Fatura veya ÖKC fişi yerine geçmez (Vergi/e-Belge entegrasyonu: UNKNOWN).',
        },
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Support & Complaint Tickets (`/api/trips/tickets` or `/api/tickets`)
   */
  router.post('/tickets/create', requireAuth, (req, res, next) => {
    try {
      const input = CreateTicketSchema.parse(req.body);
      const ticketId = createId('tkt');
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO support_tickets
          (id, user_id, trip_request_id, category, subject, description, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)`
      ).run(
        ticketId,
        req.actor!.id,
        input.tripRequestId ?? null,
        input.category,
        input.subject,
        input.description,
        now,
        now
      );

      hub.sendToRole('ADMIN', 'admin:alert', {
        kind: 'NEW_TICKET',
        ticketId,
        category: input.category,
      });

      res.status(201).json({ ok: true, ticketId });
    } catch (err) {
      next(err);
    }
  });

  router.get('/tickets/mine', requireAuth, (req, res) => {
    const rows = db
      .prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC')
      .all(req.actor!.id) as Array<Record<string, unknown>>;

    res.json({
      ok: true,
      tickets: rows.map((r) => ({
        id: String(r.id),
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

  return router;
}
