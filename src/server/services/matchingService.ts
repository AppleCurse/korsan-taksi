import { runImmediateTransaction, type SQLiteDB } from '../db/database.js';
import type { RealtimeHub } from '../realtime/wsHub.js';
import {
  AppError,
  createId,
  generateNumericCode,
  maskIban,
  validateSafePreMatchNote,
} from './security.js';
import {
  evaluateDriverCompliance,
  logAuditEvent,
  logSecurityEvent,
  type RequestActor,
  type RequestMeta,
} from './privacyGuard.js';
import { paymentProvider } from './paymentProvider.js';
import type { TripStatus, VehicleCategory } from '../../shared/contracts.js';

const CATEGORY_RANK: Record<VehicleCategory, number> = {
  STANDART: 1,
  KONFOR: 2,
  VIP_MINIVAN: 3,
  ENGELSIZ: 2,
};

export function getFinancePolicy(db: SQLiteDB): {
  commissionRateBps: number;
  cancellationFeeTry: number;
} {
  const row = db
    .prepare('SELECT value_json FROM platform_settings WHERE key = ?')
    .get('finance_policy') as Record<string, unknown> | undefined;
  if (!row) return { commissionRateBps: 1500, cancellationFeeTry: 75 };
  try {
    const parsed = JSON.parse(String(row.value_json));
    return {
      commissionRateBps: Number(parsed.commissionRateBps ?? 1500),
      cancellationFeeTry: Number(parsed.cancellationFeeTry ?? 75),
    };
  } catch {
    return { commissionRateBps: 1500, cancellationFeeTry: 75 };
  }
}

export class MatchingService {
  constructor(
    private readonly db: SQLiteDB,
    private readonly hub: RealtimeHub
  ) {}

  public applyToTrip(params: {
    tripId: string;
    driver: RequestActor;
    proposedPriceTry: number;
    etaMinutes: number;
    coverNote: string;
    meta: RequestMeta;
  }) {
    const { tripId, driver, proposedPriceTry, etaMinutes, meta } = params;
    const safeCoverNote = validateSafePreMatchNote(params.coverNote);

    const compliance = evaluateDriverCompliance(this.db, driver.id);
    if (!compliance.eligible) {
      logSecurityEvent(this.db, {
        userId: driver.id,
        userRole: driver.role,
        eventType: 'INELIGIBLE_DRIVER_APPLICATION_BLOCKED',
        resourceType: 'TRIP_REQUEST',
        resourceId: tripId,
        reason: compliance.reasons.join(' | '),
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new AppError(
        403,
        'DRIVER_NOT_COMPLIANT',
        `Başvuru yapabilmek için sürücü onay ve belge şartları sağlanmalıdır: ${compliance.reasons.join('; ')}`
      );
    }

    const result = runImmediateTransaction(this.db, () => {
      const profile = this.db
        .prepare('SELECT is_online FROM driver_profiles WHERE user_id = ?')
        .get(driver.id) as Record<string, unknown> | undefined;

      if (!profile || !profile.is_online) {
        throw new AppError(
          400,
          'DRIVER_OFFLINE',
          'Taleplere başvuru yapabilmek için önce Çevrimiçi (Online) duruma geçmelisiniz.'
        );
      }

      const trip = this.db
        .prepare('SELECT * FROM trip_requests WHERE id = ?')
        .get(tripId) as Record<string, unknown> | undefined;

      if (!trip) {
        throw new AppError(404, 'TRIP_NOT_FOUND', 'Yolculuk talebi bulunamadı.');
      }

      if (String(trip.passenger_id) === driver.id) {
        throw new AppError(400, 'SELF_DEALING_BLOCKED', 'Kendi oluşturduğunuz talebe başvuramazsınız.');
      }

      if (Date.parse(String(trip.expires_at)) <= Date.now()) {
        this.db
          .prepare("UPDATE trip_requests SET status = 'EXPIRED', updated_at = ? WHERE id = ? AND status = 'OPEN'")
          .run(new Date().toISOString(), tripId);
        throw new AppError(409, 'TRIP_EXPIRED', 'Bu yolculuk talebinin başvuru süresi dolmuştur.');
      }

      if (trip.status !== 'OPEN') {
        throw new AppError(
          409,
          'TRIP_NOT_OPEN',
          'Bu talep artık başvuruya açık değil (eşleşmiş veya iptal edilmiş).'
        );
      }

      // Check vehicle capacity & category compatibility
      const vehicle = this.db
        .prepare('SELECT * FROM vehicles WHERE driver_id = ?')
        .get(driver.id) as Record<string, unknown> | undefined;

      if (!vehicle) {
        throw new AppError(400, 'VEHICLE_MISSING', 'Kayıtlı araç bulunamadı.');
      }

      const reqCategory = String(trip.vehicle_category) as VehicleCategory;
      const drvCategory = String(vehicle.category) as VehicleCategory;
      if (reqCategory === 'ENGELSIZ' && drvCategory !== 'ENGELSIZ') {
        throw new AppError(
          400,
          'CATEGORY_MISMATCH',
          'Engelsiz erişimli talep için aracınızın ENGELSIZ kategorisinde olması gerekir.'
        );
      }
      if (reqCategory !== 'ENGELSIZ' && CATEGORY_RANK[drvCategory] < CATEGORY_RANK[reqCategory]) {
        throw new AppError(
          400,
          'CATEGORY_INSUFFICIENT',
          `Bu talep en az ${reqCategory} kategorisinde araç gerektirmektedir (Aracınız: ${drvCategory}).`
        );
      }
      if (Number(vehicle.seat_capacity) < Number(trip.passenger_count)) {
        throw new AppError(
          400,
          'SEAT_CAPACITY_INSUFFICIENT',
          `Araç yolcu kapasitesi (${vehicle.seat_capacity}) talep edilen yolcu sayısından (${trip.passenger_count}) düşük.`
        );
      }
      if (Number(vehicle.luggage_capacity) < Number(trip.luggage_count)) {
        throw new AppError(
          400,
          'LUGGAGE_CAPACITY_INSUFFICIENT',
          `Araç bagaj kapasitesi (${vehicle.luggage_capacity}) talep edilen bagaj sayısından (${trip.luggage_count}) düşük.`
        );
      }

      // Check driver active conflict for immediate trips
      if (trip.is_immediate) {
        const busyMatch = this.db
          .prepare(
            `SELECT m.id FROM matches m
             JOIN trip_requests tr ON tr.id = m.trip_request_id
             WHERE m.driver_id = ? AND m.status = 'ACTIVE' AND tr.is_immediate = 1`
          )
          .get(driver.id);
        if (busyMatch) {
          throw new AppError(
            409,
            'DRIVER_HAS_ACTIVE_TRIP',
            'Devam eden aktif bir anlık yolculuğunuz varken yeni bir anlık talebe başvuramazsınız.'
          );
        }
      }

      const existing = this.db
        .prepare('SELECT id, status FROM trip_applications WHERE trip_request_id = ? AND driver_id = ?')
        .get(tripId, driver.id) as Record<string, unknown> | undefined;

      const now = new Date().toISOString();
      let applicationId: string;

      if (existing) {
        if (existing.status === 'PENDING') {
          throw new AppError(409, 'ALREADY_APPLIED', 'Bu talebe zaten aktif bir başvurunuz bulunuyor.');
        }
        applicationId = String(existing.id);
        this.db
          .prepare(
            `UPDATE trip_applications
             SET proposed_price_try = ?, eta_minutes = ?, cover_note = ?, status = 'PENDING', updated_at = ?
             WHERE id = ?`
          )
          .run(proposedPriceTry, etaMinutes, safeCoverNote, now, applicationId);
      } else {
        applicationId = createId('app');
        this.db
          .prepare(
            `INSERT INTO trip_applications
              (id, trip_request_id, driver_id, proposed_price_try, eta_minutes, cover_note, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
          )
          .run(applicationId, tripId, driver.id, proposedPriceTry, etaMinutes, safeCoverNote, now, now);
      }

      logAuditEvent(this.db, {
        actorId: driver.id,
        actorRole: 'DRIVER',
        action: 'TRIP_APPLICATION_SUBMITTED',
        entityType: 'TRIP_APPLICATION',
        entityId: applicationId,
        metadata: { tripId, proposedPriceTry, etaMinutes },
        ipAddress: meta.ipAddress,
      });

      return {
        applicationId,
        passengerId: String(trip.passenger_id),
        createdAt: now,
      };
    });

    // Notify Passenger & Admin & update Live Pool bid count in real time
    this.hub.sendToUser(result.passengerId, 'trip:application_created', {
      tripId,
      applicationId: result.applicationId,
      proposedPriceTry,
      etaMinutes,
    });
    this.hub.sendToRole('ADMIN', 'trip:application_created', {
      tripId,
      applicationId: result.applicationId,
      driverId: driver.id,
      proposedPriceTry,
    });
    this.hub.broadcastPoolTrip('pool:trip_updated', tripId);

    return {
      id: result.applicationId,
      tripRequestId: tripId,
      proposedPriceTry,
      etaMinutes,
      coverNote: safeCoverNote,
      status: 'PENDING',
      createdAt: result.createdAt,
    };
  }

  /**
   * Passenger explicitly selects a driver application.
   * Implements 2-phase atomic reservation -> escrow authorization -> confirmation
   * with `Idempotency-Key` protection and `idx_matches_single_active` kernel uniqueness.
   */
  public async selectDriverAtomic(params: {
    tripId: string;
    applicationId: string;
    passenger: RequestActor;
    paymentMethodToken: string;
    idempotencyKey: string;
    meta: RequestMeta;
  }) {
    const { tripId, applicationId, passenger, paymentMethodToken, idempotencyKey, meta } = params;
    const scopedIdemKey = `select:${passenger.id}:${tripId}:${idempotencyKey}`;

    // Fast path idempotency check
    const cached = this.db
      .prepare('SELECT status_code, response_json FROM idempotency_records WHERE idempotency_key = ?')
      .get(scopedIdemKey) as Record<string, unknown> | undefined;
    if (cached) {
      return JSON.parse(String(cached.response_json));
    }

    // Phase 1: Synchronous Atomic Lock & Reservation (`BEGIN IMMEDIATE`)
    const reservation = runImmediateTransaction(this.db, () => {
      const innerCached = this.db
        .prepare('SELECT response_json FROM idempotency_records WHERE idempotency_key = ?')
        .get(scopedIdemKey) as Record<string, unknown> | undefined;
      if (innerCached) {
        return { alreadyCompleted: true as const, payload: JSON.parse(String(innerCached.response_json)) };
      }

      const trip = this.db
        .prepare('SELECT * FROM trip_requests WHERE id = ?')
        .get(tripId) as Record<string, unknown> | undefined;

      if (!trip) {
        throw new AppError(404, 'TRIP_NOT_FOUND', 'Yolculuk talebi bulunamadı.');
      }
      if (String(trip.passenger_id) !== passenger.id) {
        logSecurityEvent(this.db, {
          userId: passenger.id,
          userRole: passenger.role,
          eventType: 'UNAUTHORIZED_MATCH_SELECTION',
          resourceType: 'TRIP_REQUEST',
          resourceId: tripId,
          reason: 'Başka bir yolcuya ait talepte sürücü seçimi denendi.',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
        throw new AppError(403, 'NOT_TRIP_OWNER', 'Yalnızca talebi oluşturan yolcu sürücü seçebilir.');
      }

      if (Date.parse(String(trip.expires_at)) <= Date.now() && trip.status === 'OPEN') {
        this.db
          .prepare("UPDATE trip_requests SET status = 'EXPIRED', updated_at = ? WHERE id = ?")
          .run(new Date().toISOString(), tripId);
        throw new AppError(409, 'TRIP_EXPIRED', 'Bu yolculuk talebinin süresi dolmuştur.');
      }

      if (trip.status !== 'OPEN') {
        throw new AppError(
          409,
          'TRIP_ALREADY_MATCHED_OR_CLOSED',
          `Bu talep şu anda seçim yapılabilecek durumda değil (Durum: ${trip.status}).`
        );
      }

      const app = this.db
        .prepare(
          `SELECT a.*, dp.sub_merchant_key
           FROM trip_applications a
           LEFT JOIN driver_profiles dp ON dp.user_id = a.driver_id
           WHERE a.id = ? AND a.trip_request_id = ?`
        )
        .get(applicationId, tripId) as Record<string, unknown> | undefined;

      if (!app || app.status !== 'PENDING') {
        throw new AppError(
          409,
          'APPLICATION_NOT_AVAILABLE',
          'Seçilen sürücü başvurusu bulunamadı veya sürücü tarafından geri çekildi.'
        );
      }

      const driverId = String(app.driver_id);
      const compliance = evaluateDriverCompliance(this.db, driverId);
      if (!compliance.eligible) {
        throw new AppError(
          409,
          'DRIVER_NO_LONGER_COMPLIANT',
          'Seçilen sürücünün belge veya uygunluk durumu artık geçerli değil. Lütfen başka bir sürücü seçin.'
        );
      }

      // Conflict Prevention: verify driver has no overlapping active match
      const scheduledMs = Date.parse(String(trip.scheduled_at));
      const activeDriverTrips = this.db
        .prepare(
          `SELECT m.id, tr.scheduled_at, tr.is_immediate
           FROM matches m
           JOIN trip_requests tr ON tr.id = m.trip_request_id
           WHERE m.driver_id = ? AND m.status = 'ACTIVE'`
        )
        .all(driverId) as Array<Record<string, unknown>>;

      for (const active of activeDriverTrips) {
        const otherMs = Date.parse(String(active.scheduled_at));
        const withinOneHour = Math.abs(scheduledMs - otherMs) < 60 * 60 * 1000;
        if (trip.is_immediate || active.is_immediate || withinOneHour) {
          throw new AppError(
            409,
            'DRIVER_BUSY_CONFLICT',
            'Seçilen sürücü az önce başka bir yolculukla eşleşti. Lütfen listeden başka bir sürücü seçin.'
          );
        }
      }

      const policy = getFinancePolicy(this.db);
      const agreedPriceTry = Number(app.proposed_price_try);
      const commissionAmountTry =
        Math.round(((agreedPriceTry * policy.commissionRateBps) / 10_000) * 100) / 100;
      const driverNetAmountTry = Math.round((agreedPriceTry - commissionAmountTry) * 100) / 100;
      const boardingPin = generateNumericCode(4);
      const now = new Date().toISOString();
      const matchId = createId('mtc');

      const upd = this.db
        .prepare(
          `UPDATE trip_requests
           SET status = 'MATCHED', version = version + 1, updated_at = ?
           WHERE id = ? AND status = 'OPEN' AND version = ?`
        )
        .run(now, tripId, Number(trip.version));

      if (upd.changes !== 1) {
        throw new AppError(409, 'CONCURRENT_MODIFICATION', 'Eşzamanlı işlem çakışması önlendi.');
      }

      // Partial unique index `idx_matches_single_active` guarantees single ACTIVE match per trip!
      this.db
        .prepare(
          `INSERT INTO matches
            (id, trip_request_id, application_id, passenger_id, driver_id,
             agreed_price_try, commission_rate_bps, commission_amount_try, driver_net_amount_try,
             boarding_pin, status, reserved_at, confirmed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
        )
        .run(
          matchId,
          tripId,
          applicationId,
          passenger.id,
          driverId,
          agreedPriceTry,
          policy.commissionRateBps,
          commissionAmountTry,
          driverNetAmountTry,
          boardingPin,
          now,
          now
        );

      return {
        alreadyCompleted: false as const,
        matchId,
        driverId,
        subMerchantKey: app.sub_merchant_key ? String(app.sub_merchant_key) : null,
        agreedPriceTry,
        commissionRateBps: policy.commissionRateBps,
        commissionAmountTry,
        driverNetAmountTry,
        boardingPin,
        reservedAt: now,
      };
    });

    if (reservation.alreadyCompleted) {
      return reservation.payload;
    }

    // Phase 2: Payment Gateway Escrow Pre-Authorization
    let gatewayResult;
    try {
      gatewayResult = await paymentProvider.authorizeEscrow({
        idempotencyKey: scopedIdemKey,
        matchId: reservation.matchId,
        tripRequestId: tripId,
        passengerEmail: passenger.email,
        grossAmountTry: reservation.agreedPriceTry,
        commissionAmountTry: reservation.commissionAmountTry,
        driverNetAmountTry: reservation.driverNetAmountTry,
        subMerchantKey: reservation.subMerchantKey,
        paymentMethodToken,
      });
    } catch (paymentErr) {
      // Compensating atomic rollback so trip returns to OPEN pool cleanly!
      runImmediateTransaction(this.db, () => {
        const now = new Date().toISOString();
        this.db
          .prepare(
            "UPDATE matches SET status = 'CANCELLED', cancelled_at = ?, cancel_actor = 'SYSTEM', cancel_reason = 'PAYMENT_AUTH_FAILED' WHERE id = ?"
          )
          .run(now, reservation.matchId);
        this.db
          .prepare(
            "UPDATE trip_requests SET status = 'OPEN', version = version + 1, updated_at = ? WHERE id = ? AND status = 'MATCHED'"
          )
          .run(now, tripId);
        this.db
          .prepare(
            `INSERT INTO payment_transactions
              (id, match_id, trip_request_id, passenger_id, driver_id, provider, environment, provider_ref,
               payment_method_masked, gross_amount_try, commission_amount_try, driver_net_amount_try, status, raw_metadata_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 'test_escrow_gateway', 'TEST', 'failed_auth', 'Reddedilen Kart', ?, ?, ?, 'FAILED', ?, ?, ?)`
          )
          .run(
            createId('pay'),
            reservation.matchId,
            tripId,
            passenger.id,
            reservation.driverId,
            reservation.agreedPriceTry,
            reservation.commissionAmountTry,
            reservation.driverNetAmountTry,
            JSON.stringify({ error: paymentErr instanceof Error ? paymentErr.message : 'failed' }),
            now,
            now
          );
      });
      throw paymentErr;
    }

    // Phase 3: Synchronous Confirmation + Ledger + Idempotency Persistence
    const finalPayload = runImmediateTransaction(this.db, () => {
      const now = new Date().toISOString();
      const paymentTxId = createId('pay');

      this.db
        .prepare("UPDATE matches SET confirmed_at = ? WHERE id = ?")
        .run(now, reservation.matchId);

      this.db
        .prepare("UPDATE trip_applications SET status = 'ACCEPTED', updated_at = ? WHERE id = ?")
        .run(now, applicationId);

      const otherApps = this.db
        .prepare(
          "SELECT driver_id FROM trip_applications WHERE trip_request_id = ? AND id != ? AND status = 'PENDING'"
        )
        .all(tripId, applicationId) as Array<Record<string, unknown>>;

      this.db
        .prepare(
          "UPDATE trip_applications SET status = 'NOT_SELECTED', updated_at = ? WHERE trip_request_id = ? AND id != ? AND status = 'PENDING'"
        )
        .run(now, tripId, applicationId);

      this.db
        .prepare(
          `INSERT INTO payment_transactions
            (id, match_id, trip_request_id, passenger_id, driver_id, provider, environment,
             provider_ref, payment_method_masked, gross_amount_try, commission_amount_try,
             driver_net_amount_try, status, raw_metadata_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AUTHORIZED', ?, ?, ?)`
        )
        .run(
          paymentTxId,
          reservation.matchId,
          tripId,
          passenger.id,
          reservation.driverId,
          gatewayResult.provider,
          gatewayResult.environment,
          gatewayResult.providerRef,
          gatewayResult.paymentMethodMasked,
          reservation.agreedPriceTry,
          reservation.commissionAmountTry,
          reservation.driverNetAmountTry,
          JSON.stringify(gatewayResult.rawMetadata),
          now,
          now
        );

      logAuditEvent(this.db, {
        actorId: passenger.id,
        actorRole: 'PASSENGER',
        action: 'MATCH_CONFIRMED',
        entityType: 'MATCH',
        entityId: reservation.matchId,
        metadata: {
          tripId,
          driverId: reservation.driverId,
          agreedPriceTry: reservation.agreedPriceTry,
          commissionAmountTry: reservation.commissionAmountTry,
          driverNetAmountTry: reservation.driverNetAmountTry,
          paymentTxId,
          paymentEnvironment: gatewayResult.environment,
        },
        ipAddress: meta.ipAddress,
      });

      const responseBody = {
        ok: true,
        match: {
          id: reservation.matchId,
          tripRequestId: tripId,
          applicationId,
          passengerId: passenger.id,
          driverId: reservation.driverId,
          agreedPriceTry: reservation.agreedPriceTry,
          commissionRateBps: reservation.commissionRateBps,
          commissionAmountTry: reservation.commissionAmountTry,
          driverNetAmountTry: reservation.driverNetAmountTry,
          boardingPin: reservation.boardingPin,
          status: 'ACTIVE',
          confirmedAt: now,
          payment: {
            id: paymentTxId,
            provider: gatewayResult.provider,
            environment: gatewayResult.environment,
            status: 'AUTHORIZED',
            paymentMethodMasked: gatewayResult.paymentMethodMasked,
          },
          unselectedDriverIds: otherApps.map((o) => String(o.driver_id)),
        },
      };

      const storedBody = {
        ok: true,
        match: {
          ...responseBody.match,
          unselectedDriverIds: undefined,
        },
      };

      this.db
        .prepare(
          `INSERT INTO idempotency_records
            (idempotency_key, user_id, endpoint, status_code, response_json, created_at)
           VALUES (?, ?, ?, 200, ?, ?)`
        )
        .run(scopedIdemKey, passenger.id, `POST /api/trips/${tripId}/select-driver`, JSON.stringify(storedBody), now);

      return { storedBody, unselectedDriverIds: responseBody.match.unselectedDriverIds };
    });

    // Real-time WebSocket notifications
    this.hub.broadcastPoolRemoval('pool:trip_removed', tripId);
    this.hub.sendToUser(reservation.driverId, 'trip:matched', {
      tripId,
      matchId: reservation.matchId,
      agreedPriceTry: reservation.agreedPriceTry,
      driverNetAmountTry: reservation.driverNetAmountTry,
    });
    this.hub.sendToUser(passenger.id, 'trip:matched', {
      tripId,
      matchId: reservation.matchId,
      driverId: reservation.driverId,
    });
    for (const otherDriverId of finalPayload.unselectedDriverIds) {
      this.hub.sendToUser(otherDriverId, 'trip:status_changed', {
        tripId,
        applicationStatus: 'NOT_SELECTED',
      });
    }
    this.hub.sendToRole('ADMIN', 'trip:matched', {
      tripId,
      matchId: reservation.matchId,
      agreedPriceTry: reservation.agreedPriceTry,
    });

    return finalPayload.storedBody;
  }

  public async advanceTripStatus(params: {
    tripId: string;
    nextStatus: 'DRIVER_EN_ROUTE' | 'DRIVER_ARRIVED' | 'IN_PROGRESS' | 'COMPLETED';
    boardingPin?: string;
    actor: RequestActor;
    meta: RequestMeta;
  }) {
    const { tripId, nextStatus, boardingPin, actor, meta } = params;

    const VALID_TRANSITIONS: Record<string, TripStatus> = {
      MATCHED: 'DRIVER_EN_ROUTE',
      DRIVER_EN_ROUTE: 'DRIVER_ARRIVED',
      DRIVER_ARRIVED: 'IN_PROGRESS',
      IN_PROGRESS: 'COMPLETED',
    };

    const tripAndMatch = this.db
      .prepare(
        `SELECT t.status AS trip_status, t.passenger_id,
                m.id AS match_id, m.driver_id, m.boarding_pin, m.agreed_price_try, m.driver_net_amount_try
         FROM trip_requests t
         JOIN matches m ON m.trip_request_id = t.id AND m.status = 'ACTIVE'
         WHERE t.id = ?`
      )
      .get(tripId) as Record<string, unknown> | undefined;

    if (!tripAndMatch) {
      throw new AppError(404, 'ACTIVE_MATCH_NOT_FOUND', 'Aktif eşleşmeli yolculuk bulunamadı.');
    }

    const isMatchedDriver = actor.role === 'DRIVER' && String(tripAndMatch.driver_id) === actor.id;
    const isAdmin = actor.role === 'ADMIN';
    if (!isMatchedDriver && !isAdmin) {
      throw new AppError(403, 'FORBIDDEN_TRIP_UPDATE', 'Yolculuk durumunu yalnızca atanmış sürücü güncelleyebilir.');
    }

    const currentStatus = String(tripAndMatch.trip_status);
    if (VALID_TRANSITIONS[currentStatus] !== nextStatus) {
      throw new AppError(
        400,
        'INVALID_STATUS_TRANSITION',
        `Geçersiz durum geçişi: ${currentStatus} -> ${nextStatus}`
      );
    }

    if (nextStatus === 'IN_PROGRESS' && !isAdmin) {
      if (!boardingPin || boardingPin.trim() !== String(tripAndMatch.boarding_pin)) {
        throw new AppError(
          400,
          'INVALID_BOARDING_PIN',
          'Biniş doğrulama PIN kodu hatalı. Lütfen yolcudan 4 haneli biniş kodunu isteyin.'
        );
      }
    }

    const matchId = String(tripAndMatch.match_id);
    const driverId = String(tripAndMatch.driver_id);
    const passengerId = String(tripAndMatch.passenger_id);

    // If completing the trip, capture the escrow payment first!
    if (nextStatus === 'COMPLETED') {
      const payTx = this.db
        .prepare("SELECT * FROM payment_transactions WHERE match_id = ? AND status = 'AUTHORIZED'")
        .get(matchId) as Record<string, unknown> | undefined;

      if (payTx) {
        await paymentProvider.captureEscrow(
          String(payTx.provider_ref),
          Number(payTx.gross_amount_try)
        );
      }

      runImmediateTransaction(this.db, () => {
        const now = new Date().toISOString();
        this.db
          .prepare("UPDATE trip_requests SET status = 'COMPLETED', version = version + 1, updated_at = ? WHERE id = ?")
          .run(now, tripId);
        this.db
          .prepare("UPDATE matches SET status = 'COMPLETED', completed_at = ? WHERE id = ?")
          .run(now, matchId);
        this.db
          .prepare(
            "UPDATE driver_profiles SET total_completed_trips = total_completed_trips + 1, updated_at = ? WHERE user_id = ?"
          )
          .run(now, driverId);

        if (payTx) {
          this.db
            .prepare("UPDATE payment_transactions SET status = 'CAPTURED', updated_at = ? WHERE id = ?")
            .run(now, String(payTx.id));

          const drvProfile = this.db
            .prepare('SELECT payout_iban FROM driver_profiles WHERE user_id = ?')
            .get(driverId) as Record<string, unknown> | undefined;

          this.db
            .prepare(
              `INSERT INTO payout_records
                (id, match_id, driver_id, payment_transaction_id, net_amount_try, status, payout_iban_masked, created_at)
               VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?)`
            )
            .run(
              createId('pyo'),
              matchId,
              driverId,
              String(payTx.id),
              Number(tripAndMatch.driver_net_amount_try),
              maskIban(String(drvProfile?.payout_iban ?? 'TR330006100519786457841326')),
              now
            );
        }

        logAuditEvent(this.db, {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'TRIP_COMPLETED_AND_SETTLED',
          entityType: 'TRIP_REQUEST',
          entityId: tripId,
          metadata: { matchId, grossTry: tripAndMatch.agreed_price_try },
          ipAddress: meta.ipAddress,
        });
      });
    } else {
      runImmediateTransaction(this.db, () => {
        const now = new Date().toISOString();
        this.db
          .prepare('UPDATE trip_requests SET status = ?, version = version + 1, updated_at = ? WHERE id = ?')
          .run(nextStatus, now, tripId);
        if (nextStatus === 'IN_PROGRESS') {
          this.db.prepare('UPDATE matches SET started_at = ? WHERE id = ?').run(now, matchId);
        }
        logAuditEvent(this.db, {
          actorId: actor.id,
          actorRole: actor.role,
          action: `TRIP_STATUS_${nextStatus}`,
          entityType: 'TRIP_REQUEST',
          entityId: tripId,
          metadata: { matchId },
          ipAddress: meta.ipAddress,
        });
      });
    }

    this.hub.sendToUser(passengerId, 'trip:status_changed', { tripId, status: nextStatus });
    this.hub.sendToUser(driverId, 'trip:status_changed', { tripId, status: nextStatus });
    this.hub.sendToRole('ADMIN', 'trip:status_changed', { tripId, status: nextStatus });

    return { ok: true, tripId, status: nextStatus };
  }

  /**
   * Handles cancellation and optional Live Pool re-opening (`İptal ve yeniden açma`).
   */
  public async cancelTripOrMatch(params: {
    tripId: string;
    reason: string;
    reopenPool: boolean;
    actor: RequestActor;
    meta: RequestMeta;
  }) {
    const { tripId, reason, reopenPool, actor, meta } = params;
    const trip = this.db
      .prepare('SELECT * FROM trip_requests WHERE id = ?')
      .get(tripId) as Record<string, unknown> | undefined;

    if (!trip) {
      throw new AppError(404, 'TRIP_NOT_FOUND', 'Yolculuk talebi bulunamadı.');
    }

    const currentStatus = String(trip.status);
    if (['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(currentStatus)) {
      throw new AppError(400, 'TRIP_ALREADY_TERMINATED', 'Bu yolculuk zaten sonlandırılmış.');
    }
    if (currentStatus === 'IN_PROGRESS' && actor.role !== 'ADMIN') {
      throw new AppError(
        400,
        'CANNOT_CANCEL_IN_PROGRESS',
        'Başlamış bir yolculuk yalnızca Operasyon Merkezi müdahalesiyle iptal edilebilir.'
      );
    }

    const activeMatch = this.db
      .prepare("SELECT * FROM matches WHERE trip_request_id = ? AND status = 'ACTIVE'")
      .get(tripId) as Record<string, unknown> | undefined;

    const isPassengerOwner = actor.role === 'PASSENGER' && String(trip.passenger_id) === actor.id;
    const isMatchedDriver =
      actor.role === 'DRIVER' && Boolean(activeMatch) && String(activeMatch!.driver_id) === actor.id;
    const isAdmin = actor.role === 'ADMIN';

    if (!isPassengerOwner && !isMatchedDriver && !isAdmin) {
      throw new AppError(403, 'CANCEL_FORBIDDEN', 'Bu yolculuğu iptal etme yetkiniz bulunmuyor.');
    }

    // Case 1: Pre-match OPEN cancellation by Passenger or Admin
    if (!activeMatch) {
      runImmediateTransaction(this.db, () => {
        const now = new Date().toISOString();
        this.db
          .prepare(
            "UPDATE trip_requests SET status = 'CANCELLED', cancelled_by = ?, cancel_reason = ?, version = version + 1, updated_at = ? WHERE id = ?"
          )
          .run(actor.id, reason, now, tripId);
        this.db
          .prepare(
            "UPDATE trip_applications SET status = 'NOT_SELECTED', updated_at = ? WHERE trip_request_id = ? AND status = 'PENDING'"
          )
          .run(now, tripId);
        logAuditEvent(this.db, {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'TRIP_CANCELLED_PRE_MATCH',
          entityType: 'TRIP_REQUEST',
          entityId: tripId,
          metadata: { reason },
          ipAddress: meta.ipAddress,
        });
      });

      this.hub.broadcastPoolRemoval('pool:trip_removed', tripId);
      return { ok: true, tripId, newStatus: 'CANCELLED', cancellationFeeTry: 0 };
    }

    // Case 2: Active Match Cancellation (Refund / Cancellation Fee + Optional Pool Re-open)
    const matchId = String(activeMatch.id);
    const payTx = this.db
      .prepare("SELECT * FROM payment_transactions WHERE match_id = ? AND status = 'AUTHORIZED'")
      .get(matchId) as Record<string, unknown> | undefined;

    const policy = getFinancePolicy(this.db);
    const driverEnRouteOrArrived = ['DRIVER_EN_ROUTE', 'DRIVER_ARRIVED'].includes(currentStatus);
    const chargeCancelFee =
      isPassengerOwner &&
      driverEnRouteOrArrived &&
      policy.cancellationFeeTry > 0 &&
      Boolean(payTx);

    const grossTry = payTx ? Number(payTx.gross_amount_try) : 0;
    const feeTry = chargeCancelFee ? Math.min(policy.cancellationFeeTry, grossTry) : 0;
    const refundTry = Math.round((grossTry - feeTry) * 100) / 100;

    if (payTx && refundTry > 0) {
      await paymentProvider.refundEscrow(String(payTx.provider_ref), refundTry);
    }
    if (payTx && feeTry > 0) {
      await paymentProvider.captureEscrow(String(payTx.provider_ref), feeTry);
    }

    // Determine whether trip re-opens to Live Pool!
    // If Driver cancelled (or Passenger asked to reopen), we can re-open trip to OPEN!
    const shouldReopen =
      (isMatchedDriver && reopenPool) || (isPassengerOwner && reopenPool && currentStatus === 'MATCHED');
    const nextTripStatus: TripStatus = shouldReopen ? 'OPEN' : 'CANCELLED';

    runImmediateTransaction(this.db, () => {
      const now = new Date().toISOString();
      const newExpiry = new Date(Date.now() + 30 * 60 * 1000).toISOString();

      this.db
        .prepare(
          "UPDATE matches SET status = 'CANCELLED', cancelled_at = ?, cancel_actor = ?, cancel_reason = ? WHERE id = ?"
        )
        .run(now, actor.role, reason, matchId);

      if (isMatchedDriver) {
        this.db
          .prepare(
            'UPDATE driver_profiles SET cancellation_count = cancellation_count + 1, updated_at = ? WHERE user_id = ?'
          )
          .run(now, actor.id);
        this.db
          .prepare("UPDATE trip_applications SET status = 'WITHDRAWN', updated_at = ? WHERE id = ?")
          .run(now, String(activeMatch.application_id));
      }

      if (payTx) {
        const newPayStatus = feeTry > 0 ? 'PARTIAL_REFUNDED' : 'REFUNDED';
        this.db
          .prepare(
            `UPDATE payment_transactions
             SET status = ?, refunded_amount_try = ?, cancellation_fee_try = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(newPayStatus, refundTry, feeTry, now, String(payTx.id));
      }

      if (shouldReopen) {
        // Re-open trip to Live Pool AND restore other non-withdrawn applicants back to PENDING so passenger can immediately pick another!
        this.db
          .prepare(
            `UPDATE trip_requests
             SET status = 'OPEN', expires_at = ?, version = version + 1, updated_at = ?
             WHERE id = ?`
          )
          .run(newExpiry, now, tripId);
        this.db
          .prepare(
            `UPDATE trip_applications
             SET status = 'PENDING', updated_at = ?
             WHERE trip_request_id = ? AND id != ? AND status = 'NOT_SELECTED'`
          )
          .run(now, tripId, String(activeMatch.application_id));
      } else {
        this.db
          .prepare(
            `UPDATE trip_requests
             SET status = 'CANCELLED', cancelled_by = ?, cancel_reason = ?, version = version + 1, updated_at = ?
             WHERE id = ?`
          )
          .run(actor.id, reason, now, tripId);
      }

      logAuditEvent(this.db, {
        actorId: actor.id,
        actorRole: actor.role,
        action: shouldReopen ? 'MATCH_CANCELLED_AND_POOL_REOPENED' : 'MATCH_CANCELLED',
        entityType: 'MATCH',
        entityId: matchId,
        metadata: { tripId, reason, feeTry, refundTry, reopened: shouldReopen },
        ipAddress: meta.ipAddress,
      });
    });

    this.hub.sendToUser(String(trip.passenger_id), 'trip:cancelled', {
      tripId,
      newStatus: nextTripStatus,
      cancelledByRole: actor.role,
      cancellationFeeTry: feeTry,
    });
    this.hub.sendToUser(String(activeMatch.driver_id), 'trip:cancelled', {
      tripId,
      newStatus: nextTripStatus,
      cancelledByRole: actor.role,
    });
    if (shouldReopen) {
      this.hub.broadcastPoolTrip('pool:trip_created', tripId);
    }

    return {
      ok: true,
      tripId,
      newStatus: nextTripStatus,
      cancellationFeeTry: feeTry,
      refundedAmountTry: refundTry,
    };
  }
}
