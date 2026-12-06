import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { startTestServer, type RunningTestServer } from './helpers/testServer.js';
import { seedPilotData } from '../src/server/db/seed.js';

describe('Atomik Eşleşme, Yarış Durumu (Race Condition), Idempotency ve İptal/Yeniden Açma (FAZ 5-9)', () => {
  let ctx: RunningTestServer;

  beforeEach(async () => {
    ctx = await startTestServer();
    seedPilotData(ctx.db, `${ctx.tempDir}/uploads`);
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  async function loginAs(email: string, password: string): Promise<string> {
    const res = await request(ctx.baseUrl)
      .post('/api/auth/login')
      .send({ email, password })
      .expect(200);
    return res.body.sessionToken as string;
  }

  it('Aynı talebe eşzamanlı iki farklı sürücü seçimi gönderildiğinde yalnızca tek bir eşleşme ve tek ödeme üretir', async () => {
    const passengerToken = await loginAs('elif.yilmaz@yolcu.test', 'Yolcu1234!');

    // Fire two concurrent selection requests for the same OPEN trip (`trp_open_demo01`) with two different driver bids
    const [res1, res2] = await Promise.all([
      request(ctx.baseUrl)
        .post('/api/trips/trp_open_demo01/select-driver')
        .set('Authorization', `Bearer ${passengerToken}`)
        .set('Idempotency-Key', 'race_key_ahmet')
        .send({ applicationId: 'app_demo_ahmet', paymentMethodToken: 'pm_test_card_visa_4242' }),
      request(ctx.baseUrl)
        .post('/api/trips/trp_open_demo01/select-driver')
        .set('Authorization', `Bearer ${passengerToken}`)
        .set('Idempotency-Key', 'race_key_zeynep')
        .send({ applicationId: 'app_demo_zeynep', paymentMethodToken: 'pm_test_card_visa_4242' }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const activeMatchCount = (
      ctx.db
        .prepare("SELECT COUNT(*) AS c FROM matches WHERE trip_request_id = 'trp_open_demo01' AND status = 'ACTIVE'")
        .get() as { c: number }
    ).c;
    expect(activeMatchCount).toBe(1);

    const authorizedPayCount = (
      ctx.db
        .prepare(
          "SELECT COUNT(*) AS c FROM payment_transactions WHERE trip_request_id = 'trp_open_demo01' AND status = 'AUTHORIZED'"
        )
        .get() as { c: number }
    ).c;
    expect(authorizedPayCount).toBe(1);
  });

  it('Aynı Idempotency-Key ile tekrarlanan seçim isteğinde mükerrer ödeme çekmeden aynı yanıtı döner', async () => {
    const passengerToken = await loginAs('elif.yilmaz@yolcu.test', 'Yolcu1234!');

    const first = await request(ctx.baseUrl)
      .post('/api/trips/trp_open_demo01/select-driver')
      .set('Authorization', `Bearer ${passengerToken}`)
      .set('Idempotency-Key', 'idem_repeat_001')
      .send({ applicationId: 'app_demo_zeynep', paymentMethodToken: 'pm_test_card_visa_4242' })
      .expect(200);

    const second = await request(ctx.baseUrl)
      .post('/api/trips/trp_open_demo01/select-driver')
      .set('Authorization', `Bearer ${passengerToken}`)
      .set('Idempotency-Key', 'idem_repeat_001')
      .send({ applicationId: 'app_demo_zeynep', paymentMethodToken: 'pm_test_card_visa_4242' })
      .expect(200);

    expect(second.body.match.id).toBe(first.body.match.id);

    const txCount = (
      ctx.db
        .prepare("SELECT COUNT(*) AS c FROM payment_transactions WHERE trip_request_id = 'trp_open_demo01'")
        .get() as { c: number }
    ).c;
    expect(txCount).toBe(1);
  });

  it('Kart ön provizyonu reddedildiğinde (402) talebi atomik olarak OPEN durumuna geri alır ve geçerli kartla seçime izin verir', async () => {
    const passengerToken = await loginAs('elif.yilmaz@yolcu.test', 'Yolcu1234!');

    await request(ctx.baseUrl)
      .post('/api/trips/trp_open_demo01/select-driver')
      .set('Authorization', `Bearer ${passengerToken}`)
      .set('Idempotency-Key', 'idem_declined_card')
      .send({ applicationId: 'app_demo_zeynep', paymentMethodToken: 'pm_test_card_declined' })
      .expect(402);

    // Trip must still be OPEN so passenger can retry with a valid card!
    const retryOk = await request(ctx.baseUrl)
      .post('/api/trips/trp_open_demo01/select-driver')
      .set('Authorization', `Bearer ${passengerToken}`)
      .set('Idempotency-Key', 'idem_valid_card_after_decline')
      .send({ applicationId: 'app_demo_zeynep', paymentMethodToken: 'pm_test_card_visa_4242' })
      .expect(200);

    expect(retryOk.body.match.status).toBe('ACTIVE');
  });

  it('Aktif anlık yolculuğu olan sürücünün çakışan ikinci bir anlık yolculukla eşleşmesini engeller (Çakışma Önleme)', async () => {
    const passenger1Token = await loginAs('elif.yilmaz@yolcu.test', 'Yolcu1234!');
    const passenger2Token = await loginAs('mert.kaya@yolcu.test', 'Yolcu1234!');
    const driver1Token = await loginAs('ahmet.demir@surucu.test', 'Surucu1234!');

    // Passenger 2 creates a second OPEN trip and Ahmet applies to it BEFORE being selected on Trip 1
    const trip2Res = await request(ctx.baseUrl)
      .post('/api/trips')
      .set('Authorization', `Bearer ${passenger2Token}`)
      .send({
        pickupRegion: 'Şişli / Mecidiyeköy',
        dropoffRegion: 'Bakırköy / Yeşilköy',
        pickupExactAddress: 'Mecidiyeköy Meydan No: 14',
        dropoffExactAddress: 'Yeşilköy Sahil Cad. No: 8',
        scheduledAt: new Date().toISOString(),
        isImmediate: true,
        passengerCount: 2,
        luggageCount: 1,
        vehicleCategory: 'KONFOR',
      })
      .expect(201);

    const trip2Id = trip2Res.body.tripId as string;

    const appOnTrip2 = await request(ctx.baseUrl)
      .post(`/api/trips/${trip2Id}/apply`)
      .set('Authorization', `Bearer ${driver1Token}`)
      .send({ proposedPriceTry: 900, etaMinutes: 7, coverNote: 'Hazırım' })
      .expect(201);

    // Now Passenger 1 selects Ahmet on Trip 1 -> succeeds
    await request(ctx.baseUrl)
      .post('/api/trips/trp_open_demo01/select-driver')
      .set('Authorization', `Bearer ${passenger1Token}`)
      .set('Idempotency-Key', 'lock_ahmet_trip1')
      .send({ applicationId: 'app_demo_ahmet', paymentMethodToken: 'pm_test_card_visa_4242' })
      .expect(200);

    // Passenger 2 now tries to select Ahmet on Trip 2 while Ahmet is already ACTIVE on Trip 1 -> MUST FAIL 409!
    const conflictRes = await request(ctx.baseUrl)
      .post(`/api/trips/${trip2Id}/select-driver`)
      .set('Authorization', `Bearer ${passenger2Token}`)
      .set('Idempotency-Key', 'conflict_ahmet_trip2')
      .send({
        applicationId: appOnTrip2.body.application.id,
        paymentMethodToken: 'pm_test_card_visa_4242',
      })
      .expect(409);

    expect(conflictRes.body.error.code).toBe('DRIVER_BUSY_CONFLICT');
  });

  it('Sürücü eşleşmeyi iptal ettiğinde provizyonu iade eder, talebi havuza yeniden açar ve yolcunun diğer sürücüyü seçmesine olanak tanır', async () => {
    const passengerToken = await loginAs('elif.yilmaz@yolcu.test', 'Yolcu1234!');
    const driver1Token = await loginAs('ahmet.demir@surucu.test', 'Surucu1234!');

    // 1. Passenger selects Ahmet
    await request(ctx.baseUrl)
      .post('/api/trips/trp_open_demo01/select-driver')
      .set('Authorization', `Bearer ${passengerToken}`)
      .set('Idempotency-Key', 'sel_ahmet_before_cancel')
      .send({ applicationId: 'app_demo_ahmet', paymentMethodToken: 'pm_test_card_visa_4242' })
      .expect(200);

    // 2. Ahmet cancels match with reopenPool=true
    const cancelRes = await request(ctx.baseUrl)
      .post('/api/trips/trp_open_demo01/cancel')
      .set('Authorization', `Bearer ${driver1Token}`)
      .send({ reason: 'Araç arızası', reopenPool: true })
      .expect(200);

    expect(cancelRes.body.newStatus).toBe('OPEN');
    expect(cancelRes.body.refundedAmountTry).toBe(1500);

    // 3. Passenger can now select Zeynep (`app_demo_zeynep`) on the reopened trip!
    const reselectRes = await request(ctx.baseUrl)
      .post('/api/trips/trp_open_demo01/select-driver')
      .set('Authorization', `Bearer ${passengerToken}`)
      .set('Idempotency-Key', 'sel_zeynep_after_reopen')
      .send({ applicationId: 'app_demo_zeynep', paymentMethodToken: 'pm_test_card_visa_4242' })
      .expect(200);

    expect(reselectRes.body.match.driverId).toBe('usr_drv_zeynep02');
  });

  it('Sürücü yola çıktıktan sonra yolcu iptal ederse iptal kesintisi (cancellationFeeTry) uygular ve kalanı iade eder', async () => {
    const passengerToken = await loginAs('elif.yilmaz@yolcu.test', 'Yolcu1234!');
    const driver2Token = await loginAs('zeynep.arslan@surucu.test', 'Surucu1234!');

    await request(ctx.baseUrl)
      .post('/api/trips/trp_open_demo01/select-driver')
      .set('Authorization', `Bearer ${passengerToken}`)
      .set('Idempotency-Key', 'sel_zeynep_late_cancel')
      .send({ applicationId: 'app_demo_zeynep', paymentMethodToken: 'pm_test_card_visa_4242' })
      .expect(200);

    await request(ctx.baseUrl)
      .post('/api/trips/trp_open_demo01/status')
      .set('Authorization', `Bearer ${driver2Token}`)
      .send({ nextStatus: 'DRIVER_EN_ROUTE' })
      .expect(200);

    const lateCancel = await request(ctx.baseUrl)
      .post('/api/trips/trp_open_demo01/cancel')
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({ reason: 'Uçuşum iptal oldu', reopenPool: false })
      .expect(200);

    expect(lateCancel.body.cancellationFeeTry).toBe(75);
    expect(lateCancel.body.refundedAmountTry).toBe(1380 - 75);
  });

  it('Süresi dolan açık talepleri otomatik EXPIRED durumuna alır ve şikâyet/manuel iade akışını doğrular', async () => {
    const passengerToken = await loginAs('mert.kaya@yolcu.test', 'Yolcu1234!');
    const adminToken = await loginAs('operasyon@ulasimagi.test', 'Admin1234!');

    // Backdate open demo trip expiry to the past and run sweepExpiredTrips()
    ctx.db
      .prepare("UPDATE trip_requests SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = 'trp_open_demo01'")
      .run();

    const expiredIds = ctx.hub.sweepExpiredTrips();
    expect(expiredIds).toEqual(['trp_open_demo01']);

    const tripRow = ctx.db
      .prepare("SELECT status FROM trip_requests WHERE id = 'trp_open_demo01'")
      .get() as { status: string };
    expect(tripRow.status).toBe('EXPIRED');

    const pendingAppsCount = ctx.db
      .prepare("SELECT COUNT(*) AS cnt FROM trip_applications WHERE trip_request_id = 'trp_open_demo01' AND status = 'PENDING'")
      .get() as { cnt: number };
    expect(pendingAppsCount.cnt).toBe(0);

    // Passenger creates support ticket on completed demo trip, Admin resolves it and issues partial refund
    const ticketRes = await request(ctx.baseUrl)
      .post('/api/trips/tickets/create')
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({
        tripRequestId: 'trp_done_demo02',
        category: 'ODEME',
        subject: 'Otoyol geçiş ücreti farkı inceleme talebi',
        description: 'Tamamlanan yolculuğumda köprü geçiş farkı için 100 TL kısmi iade rica ediyorum.',
      })
      .expect(201);

    const ticketId = ticketRes.body.ticketId as string;
    await request(ctx.baseUrl)
      .patch(`/api/admin/tickets/${ticketId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'RESOLVED',
        adminNotes: 'İncelendi, 100 TL kısmi iade onaylandı.',
      })
      .expect(200);

    const finRes = await request(ctx.baseUrl)
      .get('/api/admin/finance')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const txId = finRes.body.transactions[0].id as string;

    const refundRes = await request(ctx.baseUrl)
      .post(`/api/admin/payments/${txId}/refund`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amountTry: 100, reason: 'Müşteri memnuniyeti kısmi iadesi' })
      .expect(200);

    expect(refundRes.body.refundedAmountTry).toBe(100);
  });
});
