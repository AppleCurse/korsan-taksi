import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  connectTestWs,
  SAMPLE_VALID_PDF,
  startTestServer,
  type RunningTestServer,
} from './helpers/testServer.js';
import { seedPilotData } from '../src/server/db/seed.js';

describe('Gizlilik, Veri Erişim İzinleri ve Güvenlik Kontrolleri (FAZ 7 & FAZ 11)', () => {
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

  it('Eşleşme öncesinde canlı havuzda ve WebSocket yayınında hiçbir özel yolcu verisini sızdırmaz', async () => {
    const passengerToken = await loginAs('elif.yilmaz@yolcu.test', 'Yolcu1234!');
    const driver1Token = await loginAs('ahmet.demir@surucu.test', 'Surucu1234!');

    const driverWs = await connectTestWs(ctx.wsBaseUrl, driver1Token);

    const createRes = await request(ctx.baseUrl)
      .post('/api/trips')
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({
        pickupRegion: 'Kadıköy / Moda',
        dropoffRegion: 'Sarıyer / Maslak',
        pickupExactAddress: 'GİZLİ APARTMAN NO 99 DAİRE 12 MODA',
        dropoffExactAddress: 'GİZLİ PLAZA KAT 18 MASLAK',
        pickupLat: 40.9851,
        pickupLng: 29.0262,
        scheduledAt: new Date().toISOString(),
        isImmediate: true,
        passengerCount: 2,
        luggageCount: 1,
        vehicleCategory: 'KONFOR',
        vehicleRequirements: ['Geniş Bagaj'],
        privateNotes: 'ÇOK GİZLİ KAPI ŞİFRESİ 9988',
      })
      .expect(201);

    const tripId = createRes.body.tripId as string;

    // Check WebSocket broadcast payload
    const wsEvent = await driverWs.waitForEvent('pool:trip_created');
    const wsSerialized = JSON.stringify(wsEvent);
    expect(wsSerialized).not.toContain('Elif Yılmaz');
    expect(wsSerialized).not.toContain('+905321112233');
    expect(wsSerialized).not.toContain('GİZLİ APARTMAN');
    expect(wsSerialized).not.toContain('GİZLİ PLAZA');
    expect(wsSerialized).not.toContain('9988');
    expect(wsSerialized).not.toContain('40.9851');

    // Check REST Pool API
    const poolRes = await request(ctx.baseUrl)
      .get('/api/driver/pool')
      .set('Authorization', `Bearer ${driver1Token}`)
      .expect(200);

    const poolTrip = poolRes.body.trips.find((t: { id: string }) => t.id === tripId);
    expect(poolTrip).toBeDefined();
    expect(poolTrip.pickupRegion).toBe('Kadıköy / Moda');
    expect(poolTrip).not.toHaveProperty('pickupExactAddress');
    expect(poolTrip).not.toHaveProperty('dropoffExactAddress');
    expect(poolTrip).not.toHaveProperty('privateNotes');
    expect(poolTrip).not.toHaveProperty('passengerPhone');
    expect(poolTrip).not.toHaveProperty('passengerName');

    // Unmatched driver attempting direct private endpoint MUST receive 403 and trigger Security Audit Log
    await request(ctx.baseUrl)
      .get(`/api/trips/${tripId}/private`)
      .set('Authorization', `Bearer ${driver1Token}`)
      .expect(403);

    const adminToken = await loginAs('operasyon@ulasimagi.test', 'Admin1234!');
    const auditRes = await request(ctx.baseUrl)
      .get('/api/admin/audit-logs')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(
      auditRes.body.securityLogs.some(
        (s: { eventType: string; resourceId: string }) =>
          s.eventType === 'UNAUTHORIZED_PRIVATE_DATA_ACCESS' && s.resourceId === tripId
      )
    ).toBe(true);

    driverWs.close();
  });

  it('Eşleşme sonrasında özel bilgileri yalnızca seçilen sürücüye açar; seçilmeyen sürücüyü ve diğer yolcuları engeller ve loglar', async () => {
    const passenger1Token = await loginAs('elif.yilmaz@yolcu.test', 'Yolcu1234!');
    const passenger2Token = await loginAs('mert.kaya@yolcu.test', 'Yolcu1234!');
    const driver1Token = await loginAs('ahmet.demir@surucu.test', 'Surucu1234!');
    const driver2Token = await loginAs('zeynep.arslan@surucu.test', 'Surucu1234!');

    // Elif selects Zeynep (`app_demo_zeynep`) on `trp_open_demo01`
    await request(ctx.baseUrl)
      .post('/api/trips/trp_open_demo01/select-driver')
      .set('Authorization', `Bearer ${passenger1Token}`)
      .set('Idempotency-Key', 'idem_sec_test_1')
      .send({ applicationId: 'app_demo_zeynep', paymentMethodToken: 'pm_test_card_visa_4242' })
      .expect(200);

    // Selected Driver (Zeynep) CAN access private details (but NOT passenger's boardingPin!)
    const zeynepPrivate = await request(ctx.baseUrl)
      .get('/api/trips/trp_open_demo01/private')
      .set('Authorization', `Bearer ${driver2Token}`)
      .expect(200);

    expect(zeynepPrivate.body.privateDetails.passengerFullName).toBe('Elif Yılmaz');
    expect(zeynepPrivate.body.privateDetails.pickupExactAddress).toContain('Moda Cad.');
    expect(zeynepPrivate.body.privateDetails.boardingPin).toBeUndefined();

    // Unselected Applicant Driver (Ahmet) MUST be blocked with 403 on BOTH /private and /:id
    await request(ctx.baseUrl)
      .get('/api/trips/trp_open_demo01/private')
      .set('Authorization', `Bearer ${driver1Token}`)
      .expect(403);

    await request(ctx.baseUrl)
      .get('/api/trips/trp_open_demo01')
      .set('Authorization', `Bearer ${driver1Token}`)
      .expect(403);

    // Another Passenger (Mert) MUST be blocked with 403
    await request(ctx.baseUrl)
      .get('/api/trips/trp_open_demo01')
      .set('Authorization', `Bearer ${passenger2Token}`)
      .expect(403);

    // Verify all unauthorized attempts were written to security_audit_logs
    const secCount = (
      ctx.db
        .prepare("SELECT COUNT(*) AS c FROM security_audit_logs WHERE resource_id = 'trp_open_demo01'")
        .get() as { c: number }
    ).c;
    expect(secCount).toBeGreaterThanOrEqual(3);
  });

  it('Başvuru notunda telefon/e-posta/link sızıntısını, sahte dosya yüklemeyi ve süresi dolmuş belgeli sürücüyü engeller', async () => {
    const passengerToken = await loginAs('elif.yilmaz@yolcu.test', 'Yolcu1234!');
    const driver1Token = await loginAs('ahmet.demir@surucu.test', 'Surucu1234!');
    const driver3Token = await loginAs('can.ozturk@surucu.test', 'Surucu1234!');

    const tripRes = await request(ctx.baseUrl)
      .post('/api/trips')
      .set('Authorization', `Bearer ${passengerToken}`)
      .send({
        pickupRegion: 'Beşiktaş / Levent',
        dropoffRegion: 'Beyoğlu / Taksim',
        pickupExactAddress: 'Levent Çarşı No: 10 Beşiktaş',
        dropoffExactAddress: 'Taksim Meydan Oteli Önü',
        scheduledAt: new Date().toISOString(),
        isImmediate: true,
        passengerCount: 2,
        luggageCount: 1,
        vehicleCategory: 'STANDART',
      })
      .expect(201);

    const tripId = tripRes.body.tripId as string;

    // 1. Pre-match phone leak in coverNote blocked
    const leakRes = await request(ctx.baseUrl)
      .post(`/api/trips/${tripId}/apply`)
      .set('Authorization', `Bearer ${driver1Token}`)
      .send({
        proposedPriceTry: 600,
        etaMinutes: 5,
        coverNote: 'Beni doğrudan arayın 0532 999 88 77 komisyonsuz gidelim',
      })
      .expect(400);
    expect(leakRes.body.error.code).toBe('CONTACT_LEAK_BLOCKED');

    // 2. Unapproved driver (Can) blocked from pool and from applying
    await request(ctx.baseUrl)
      .get('/api/driver/pool')
      .set('Authorization', `Bearer ${driver3Token}`)
      .expect(403);

    await request(ctx.baseUrl)
      .post(`/api/trips/${tripId}/apply`)
      .set('Authorization', `Bearer ${driver3Token}`)
      .send({ proposedPriceTry: 550, etaMinutes: 5, coverNote: 'Merhaba' })
      .expect(403);

    // 3. Spoofed executable disguised as .pdf rejected by magic-byte inspection
    const fakePdf = Buffer.from('MZ\x90\x00<script>alert(1)</script>', 'utf-8');
    const futureDate = new Date(Date.now() + 180 * 86400_000).toISOString();
    const uploadBad = await request(ctx.baseUrl)
      .post('/api/driver/documents')
      .set('Authorization', `Bearer ${driver3Token}`)
      .field('docType', 'KIMLIK')
      .field('expiresAt', futureDate)
      .attach('file', fakePdf, { filename: 'kimlik.pdf', contentType: 'application/pdf' })
      .expect(400);
    expect(uploadBad.body.error.code).toBe('UNSUPPORTED_DOCUMENT_FORMAT');

    // Valid PDF passes magic-byte check
    await request(ctx.baseUrl)
      .post('/api/driver/documents')
      .set('Authorization', `Bearer ${driver3Token}`)
      .field('docType', 'KIMLIK')
      .field('expiresAt', futureDate)
      .attach('file', SAMPLE_VALID_PDF, { filename: 'kimlik.pdf', contentType: 'application/pdf' })
      .expect(201);

    // 4. Cross-driver document download blocked and logged
    const ahmetDocs = await request(ctx.baseUrl)
      .get('/api/driver/profile')
      .set('Authorization', `Bearer ${driver1Token}`)
      .expect(200);
    const ahmetDocId = ahmetDocs.body.documents[0].id as string;

    await request(ctx.baseUrl)
      .get(`/api/driver/documents/${ahmetDocId}/download`)
      .set('Authorization', `Bearer ${driver3Token}`)
      .expect(403);

    // 5. Expired document immediately disqualifies an approved driver
    ctx.db
      .prepare("UPDATE driver_documents SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?")
      .run(ahmetDocId);

    const expiredApply = await request(ctx.baseUrl)
      .post(`/api/trips/${tripId}/apply`)
      .set('Authorization', `Bearer ${driver1Token}`)
      .send({ proposedPriceTry: 600, etaMinutes: 5, coverNote: 'Temiz araç' })
      .expect(403);
    expect(expiredApply.body.error.code).toBe('DRIVER_NOT_COMPLIANT');
  });

  it('Şifre sıfırlamada tüm eski oturumları düşürür, askıya alınan hesabı kilitler ve aşırı istekte 429 döner', async () => {
    const oldSessionToken = await loginAs('mert.kaya@yolcu.test', 'Yolcu1234!');
    const adminToken = await loginAs('operasyon@ulasimagi.test', 'Admin1234!');

    // Old session works initially
    await request(ctx.baseUrl)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldSessionToken}`)
      .expect(200);

    // 1. Forgot & reset password -> revokes old session
    const forgotRes = await request(ctx.baseUrl)
      .post('/api/auth/forgot-password')
      .send({ email: 'mert.kaya@yolcu.test' })
      .expect(200);
    expect(forgotRes.body.pilotTestResetToken).toMatch(/^\d{6}$/);

    await request(ctx.baseUrl)
      .post('/api/auth/reset-password')
      .send({
        email: 'mert.kaya@yolcu.test',
        token: forgotRes.body.pilotTestResetToken,
        newPassword: 'YeniGucluSifre99!',
      })
      .expect(200);

    // Old session token must now be invalid (401)
    await request(ctx.baseUrl)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldSessionToken}`)
      .expect(401);

    // Login with new password succeeds
    const newSessionToken = await loginAs('mert.kaya@yolcu.test', 'YeniGucluSifre99!');

    // 2. Admin suspends Mert Kaya -> active session immediately blocked
    await request(ctx.baseUrl)
      .patch('/api/admin/users/usr_pass_mert02/status')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED' })
      .expect(200);

    const suspendedCheck = await request(ctx.baseUrl)
      .get('/api/trips')
      .set('Authorization', `Bearer ${newSessionToken}`);
    expect([401, 403]).toContain(suspendedCheck.status);

    // 3. Burst >20 auth requests -> 429 RATE_LIMIT_EXCEEDED
    let lastStatus = 200;
    let lastCode = '';
    for (let i = 0; i < 22; i++) {
      const r = await request(ctx.baseUrl)
        .post('/api/auth/login')
        .send({ email: 'olmayan@yolcu.test', password: 'WrongPassword1!' });
      lastStatus = r.status;
      lastCode = r.body?.error?.code ?? '';
      if (lastStatus === 429) break;
    }
    expect(lastStatus).toBe(429);
    expect(lastCode).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('E-posta OTP doğrulaması telefonu otomatik doğrulamaz; telefon ayrı OTP ile doğrulanır', async () => {
    const regRes = await request(ctx.baseUrl)
      .post('/api/auth/register')
      .send({
        role: 'PASSENGER',
        fullName: 'Ayşe Test',
        email: 'ayse.otp@yolcu.test',
        phone: '+905391112233',
        password: 'GucluSifre123!',
        kvkkConsent: true,
      })
      .expect(201);

    const emailOtp = regRes.body.pilotTestVerificationCode as string;
    const verifyEmailRes = await request(ctx.baseUrl)
      .post('/api/auth/verify-contact')
      .send({ email: 'ayse.otp@yolcu.test', code: emailOtp })
      .expect(200);

    expect(verifyEmailRes.body.verifiedChannel).toBe('EMAIL');
    expect(verifyEmailRes.body.user.emailVerified).toBe(true);
    expect(verifyEmailRes.body.user.phoneVerified).toBe(false);

    const token = verifyEmailRes.body.sessionToken as string;
    const phoneOtpReq = await request(ctx.baseUrl)
      .post('/api/auth/request-phone-verification')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const phoneOtp = phoneOtpReq.body.pilotTestPhoneCode as string;
    expect(phoneOtp).toMatch(/^\d{6}$/);

    const verifyPhoneRes = await request(ctx.baseUrl)
      .post('/api/auth/verify-contact')
      .send({ email: 'ayse.otp@yolcu.test', code: phoneOtp })
      .expect(200);

    expect(verifyPhoneRes.body.verifiedChannel).toBe('PHONE');
    expect(verifyPhoneRes.body.user.emailVerified).toBe(true);
    expect(verifyPhoneRes.body.user.phoneVerified).toBe(true);
  });
});
