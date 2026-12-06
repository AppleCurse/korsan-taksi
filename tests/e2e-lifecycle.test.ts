import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { DOCUMENT_TYPES } from '../src/shared/contracts.js';
import {
  connectTestWs,
  SAMPLE_VALID_PDF,
  startTestServer,
  type RunningTestServer,
} from './helpers/testServer.js';
import { seedPilotData } from '../src/server/db/seed.js';

describe('Uçtan Uca 12 Adımlı MVP Başarı Senaryosu (Sıfırdan Gerçek Kullanıcı Hesaplarıyla)', () => {
  let ctx: RunningTestServer;

  beforeEach(async () => {
    ctx = await startTestServer();
    // Seed admin operator so admin can review brand-new registered drivers
    seedPilotData(ctx.db, `${ctx.tempDir}/uploads`);
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  async function registerAndVerifyAccount(params: {
    role: 'PASSENGER' | 'DRIVER';
    fullName: string;
    email: string;
    phone: string;
    password: string;
  }): Promise<{ userId: string; sessionToken: string }> {
    const reg = await request(ctx.baseUrl)
      .post('/api/auth/register')
      .send({ ...params, kvkkConsent: true })
      .expect(201);

    const otp = reg.body.pilotTestVerificationCode as string;
    expect(otp).toMatch(/^\d{6}$/);

    const ver = await request(ctx.baseUrl)
      .post('/api/auth/verify-contact')
      .send({ email: params.email, code: otp })
      .expect(200);

    return {
      userId: ver.body.user.id as string,
      sessionToken: ver.body.sessionToken as string,
    };
  }

  it('Bölüm 12 deki 12 adımlı tam yaşam döngüsünü gerçek kayıt, belge onayı, WebSocket, PIN, ödeme ve değerlendirme ile doğrular', async () => {
    // Admin login
    const adminLogin = await request(ctx.baseUrl)
      .post('/api/auth/login')
      .send({ email: 'operasyon@ulasimagi.test', password: 'Admin1234!' })
      .expect(200);
    const adminToken = adminLogin.body.sessionToken as string;

    // STEP 1: Brand-new Passenger registers, verifies OTP, and logs in
    const passenger = await registerAndVerifyAccount({
      role: 'PASSENGER',
      fullName: 'Selin Aydın',
      email: 'selin.aydin@gercektest.com',
      phone: '+905412223344',
      password: 'GucluSifre123!',
    });

    // Onboard TWO brand-new Drivers from scratch (Vehicle + 5 Mandatory Documents + Admin Review)
    const driverFast = await registerAndVerifyAccount({
      role: 'DRIVER',
      fullName: 'Burak Yıldırım',
      email: 'burak.yildirim@gercektest.com',
      phone: '+905423334455',
      password: 'SurucuSifre123!',
    });
    const driverPreferred = await registerAndVerifyAccount({
      role: 'DRIVER',
      fullName: 'Derya Koç',
      email: 'derya.koc@gercektest.com',
      phone: '+905434445566',
      password: 'SurucuSifre123!',
    });

    const futureDate = new Date(Date.now() + 365 * 86400_000).toISOString();

    for (const [idx, drv] of [driverFast, driverPreferred].entries()) {
      await request(ctx.baseUrl)
        .put('/api/driver/vehicle')
        .set('Authorization', `Bearer ${drv.sessionToken}`)
        .send({
          brand: idx === 0 ? 'Volkswagen' : 'Mercedes-Benz',
          model: idx === 0 ? 'Passat Business' : 'EQV Elektrikli VIP',
          year: 2025,
          plateNumber: `34 ETE 10${idx}`,
          color: 'Siyah',
          category: 'VIP_MINIVAN',
          seatCapacity: 6,
          luggageCapacity: 5,
          features: ['Çocuk Koltuğu', 'Geniş Bagaj'],
        })
        .expect(200);

      for (const docType of DOCUMENT_TYPES) {
        const up = await request(ctx.baseUrl)
          .post('/api/driver/documents')
          .set('Authorization', `Bearer ${drv.sessionToken}`)
          .field('docType', docType)
          .field('expiresAt', futureDate)
          .attach('file', SAMPLE_VALID_PDF, {
            filename: `${docType}.pdf`,
            contentType: 'application/pdf',
          })
          .expect(201);

        // Admin reviews and approves each mandatory document
        await request(ctx.baseUrl)
          .post(`/api/admin/documents/${up.body.document.id}/review`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ decision: 'APPROVED' })
          .expect(200);
      }

      // Now driver is compliant and switches ONLINE
      await request(ctx.baseUrl)
        .post('/api/driver/availability')
        .set('Authorization', `Bearer ${drv.sessionToken}`)
        .send({ isOnline: true, currentRegion: 'Ataşehir / Finans Merkezi' })
        .expect(200);
    }

    // Connect real WebSockets for Passenger, DriverFast, DriverPreferred, and Admin
    const wsPassenger = await connectTestWs(ctx.wsBaseUrl, passenger.sessionToken);
    const wsDriverFast = await connectTestWs(ctx.wsBaseUrl, driverFast.sessionToken);
    const wsDriverPreferred = await connectTestWs(ctx.wsBaseUrl, driverPreferred.sessionToken);
    const wsAdmin = await connectTestWs(ctx.wsBaseUrl, adminToken);

    // STEP 2 & 3: Passenger creates trip request -> drops into Live Pool over WebSocket
    const tripRes = await request(ctx.baseUrl)
      .post('/api/trips')
      .set('Authorization', `Bearer ${passenger.sessionToken}`)
      .send({
        pickupRegion: 'Ataşehir / Finans Merkezi',
        dropoffRegion: 'Pendik / Sabiha Gökçen Havalimanı',
        pickupExactAddress: 'Barbaros Mah. Ihlamur Bulvarı No: 22 Ataşehir',
        dropoffExactAddress: 'Sabiha Gökçen Havalimanı Dış Hatlar Kapı 1',
        scheduledAt: new Date().toISOString(),
        isImmediate: true,
        passengerCount: 3,
        luggageCount: 3,
        vehicleCategory: 'VIP_MINIVAN',
        vehicleRequirements: ['Çocuk Koltuğu', 'Geniş Bagaj'],
        estimatedDistanceKm: 31,
        passengerOfferTry: 1100,
        privateNotes: 'Bebek pusetimiz var, lobi girişinde bekliyoruz.',
      })
      .expect(201);

    const tripId = tripRes.body.tripId as string;

    // STEP 4: Approved drivers receive anonymized trip in real-time pool
    const poolEv1 = await wsDriverFast.waitForEvent('pool:trip_created');
    const poolEv2 = await wsDriverPreferred.waitForEvent('pool:trip_created');
    expect((poolEv1.data as { id: string }).id).toBe(tripId);
    expect((poolEv2.data as { id: string }).id).toBe(tripId);

    // STEP 5: Driver #1 applies FIRST (1300 TL), Driver #2 applies SECOND (1150 TL)
    // Verify Driver #1 applying first does NOT auto-match the trip!
    await request(ctx.baseUrl)
      .post(`/api/trips/${tripId}/apply`)
      .set('Authorization', `Bearer ${driverFast.sessionToken}`)
      .send({
        proposedPriceTry: 1300,
        etaMinutes: 10,
        coverNote: 'Finans merkezi kavşağındayım.',
      })
      .expect(201);

    const checkStillOpen = await request(ctx.baseUrl)
      .get(`/api/trips/${tripId}`)
      .set('Authorization', `Bearer ${passenger.sessionToken}`)
      .expect(200);
    expect(checkStillOpen.body.trip.status).toBe('OPEN');

    const appPreferredRes = await request(ctx.baseUrl)
      .post(`/api/trips/${tripId}/apply`)
      .set('Authorization', `Bearer ${driverPreferred.sessionToken}`)
      .send({
        proposedPriceTry: 1150,
        etaMinutes: 6,
        coverNote: 'Çocuk koltuklu elektrikli VIP aracımla hemen gelebilirim.',
      })
      .expect(201);

    await wsPassenger.waitForEvent('trip:application_created');

    // STEP 6 & 7: Passenger compares both offers and explicitly selects Driver #2 (`driverPreferred`)
    const offerView = await request(ctx.baseUrl)
      .get(`/api/trips/${tripId}`)
      .set('Authorization', `Bearer ${passenger.sessionToken}`)
      .expect(200);
    expect(offerView.body.applications).toHaveLength(2);
    // Before match, driver surname and full plate are masked
    expect(offerView.body.applications[0].driverDisplayName).toBe('Derya K.');

    const selectRes = await request(ctx.baseUrl)
      .post(`/api/trips/${tripId}/select-driver`)
      .set('Authorization', `Bearer ${passenger.sessionToken}`)
      .set('Idempotency-Key', `e2e_select_${tripId}`)
      .send({
        applicationId: appPreferredRes.body.application.id,
        paymentMethodToken: 'pm_test_card_visa_4242',
      })
      .expect(200);

    const boardingPin = selectRes.body.match.boardingPin as string;
    expect(boardingPin).toMatch(/^\d{4}$/);
    expect(selectRes.body.match.agreedPriceTry).toBe(1150);
    expect(selectRes.body.match.commissionAmountTry).toBe(172.5); // 15% of 1150
    expect(selectRes.body.match.driverNetAmountTry).toBe(977.5); // 85% of 1150

    await wsDriverPreferred.waitForEvent('trip:matched');
    await wsAdmin.waitForEvent('trip:matched');

    // STEP 8: Private details unlocked ONLY to Passenger, Selected Driver (#2), and Admin; Driver #1 gets 403!
    const unlockedForDriver2 = await request(ctx.baseUrl)
      .get(`/api/trips/${tripId}/private`)
      .set('Authorization', `Bearer ${driverPreferred.sessionToken}`)
      .expect(200);
    expect(unlockedForDriver2.body.privateDetails.passengerFullName).toBe('Selin Aydın');
    expect(unlockedForDriver2.body.privateDetails.passengerPhone).toBe('+905412223344');
    expect(unlockedForDriver2.body.privateDetails.pickupExactAddress).toContain('Ihlamur Bulvarı');
    expect(unlockedForDriver2.body.privateDetails.privateNotes).toContain('Bebek pusetimiz var');

    await request(ctx.baseUrl)
      .get(`/api/trips/${tripId}/private`)
      .set('Authorization', `Bearer ${driverFast.sessionToken}`)
      .expect(403);

    // STEP 9: Trip operational execution with PIN verification
    await request(ctx.baseUrl)
      .post(`/api/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${driverPreferred.sessionToken}`)
      .send({ nextStatus: 'DRIVER_EN_ROUTE' })
      .expect(200);

    await request(ctx.baseUrl)
      .post(`/api/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${driverPreferred.sessionToken}`)
      .send({ nextStatus: 'DRIVER_ARRIVED' })
      .expect(200);

    // Wrong PIN must be rejected
    await request(ctx.baseUrl)
      .post(`/api/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${driverPreferred.sessionToken}`)
      .send({ nextStatus: 'IN_PROGRESS', boardingPin: '0000' })
      .expect(400);

    // Correct PIN starts the trip
    await request(ctx.baseUrl)
      .post(`/api/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${driverPreferred.sessionToken}`)
      .send({ nextStatus: 'IN_PROGRESS', boardingPin })
      .expect(200);

    // Complete the trip -> captures escrow & creates driver payout record
    await request(ctx.baseUrl)
      .post(`/api/trips/${tripId}/status`)
      .set('Authorization', `Bearer ${driverPreferred.sessionToken}`)
      .send({ nextStatus: 'COMPLETED' })
      .expect(200);

    // STEP 10 & 11: Verify payment, commission, payout & Admin visibility + settlement + CSV report + Backup
    const adminFinance = await request(ctx.baseUrl)
      .get('/api/admin/finance')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const capturedTx = adminFinance.body.transactions.find(
      (t: { passengerName: string; status: string }) =>
        t.passengerName === 'Selin Aydın' && t.status === 'CAPTURED'
    );
    expect(capturedTx).toBeDefined();
    expect(capturedTx.grossAmountTry).toBe(1150);
    expect(capturedTx.commissionAmountTry).toBe(172.5);
    expect(capturedTx.driverNetAmountTry).toBe(977.5);

    const driverPayout = adminFinance.body.payouts.find(
      (p: { driverName: string; status: string }) =>
        p.driverName === 'Derya Koç' && p.status === 'PENDING'
    );
    expect(driverPayout).toBeDefined();
    expect(driverPayout.netAmountTry).toBe(977.5);

    // Admin settles driver payout
    await request(ctx.baseUrl)
      .post(`/api/admin/payouts/${driverPayout.id}/settle`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const driverEarnings = await request(ctx.baseUrl)
      .get('/api/driver/earnings')
      .set('Authorization', `Bearer ${driverPreferred.sessionToken}`)
      .expect(200);
    expect(driverEarnings.body.summary.paidPayoutTry).toBe(977.5);

    // Verify CSV financial export & online SQLite backup
    const csvRes = await request(ctx.baseUrl)
      .get('/api/admin/reports/export')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(csvRes.text).toContain('1150,172.5,977.5');

    const backupRes = await request(ctx.baseUrl)
      .post('/api/admin/system/backup')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(backupRes.body.backup.sizeBytes).toBeGreaterThan(4096);

    // STEP 12: Bidirectional reviews (Passenger rates Driver & Driver rates Passenger)
    await request(ctx.baseUrl)
      .post(`/api/trips/${tripId}/reviews`)
      .set('Authorization', `Bearer ${passenger.sessionToken}`)
      .send({ rating: 5, comment: 'Derya Hanım çok dakik ve güvenli sürdü, teşekkürler!' })
      .expect(201);

    await request(ctx.baseUrl)
      .post(`/api/trips/${tripId}/reviews`)
      .set('Authorization', `Bearer ${driverPreferred.sessionToken}`)
      .send({ rating: 5, comment: 'Çok nazik bir yolcuydu, iyi uçuşlar dilerim.' })
      .expect(201);

    const updatedDriverMe = await request(ctx.baseUrl)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${driverPreferred.sessionToken}`)
      .expect(200);
    expect(updatedDriverMe.body.user.ratingAvg).toBe(5);
    expect(updatedDriverMe.body.user.ratingCount).toBe(1);

    wsPassenger.close();
    wsDriverFast.close();
    wsDriverPreferred.close();
    wsAdmin.close();
  });
});
