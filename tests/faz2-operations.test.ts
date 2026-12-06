import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  connectTestWs,
  startTestServer,
  type RunningTestServer,
} from './helpers/testServer.js';
import { seedPilotData } from '../src/server/db/seed.js';
import { estimateZoneRouteMetrics } from '../src/shared/contracts.js';

describe('Faz 2: Güvenli Mesajlaşma, Canlı Telemetri/Harita, Acil SOS, Makbuz ve KVKK Özeti', () => {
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

  it('Kıtalararası rota metriklerini hesaplar ve eşleşme öncesi mesaj/telemetri erişimini engeller', async () => {
    const metrics = estimateZoneRouteMetrics(
      'Kadıköy / Moda',
      'Arnavutköy / İstanbul Havalimanı',
      'KONFOR'
    );
    expect(metrics.crossesBosphorus).toBe(true);
    expect(metrics.distanceKm).toBeGreaterThan(35);
    expect(metrics.suggestedMaxTry).toBeGreaterThan(metrics.suggestedMinTry);

    const driver1Token = await loginAs('ahmet.demir@surucu.test', 'Surucu1234!');

    // Trip trp_open_demo01 is still OPEN -> chat & telemetry must be 403 and logged!
    await request(ctx.baseUrl)
      .get('/api/trips/trp_open_demo01/messages')
      .set('Authorization', `Bearer ${driver1Token}`)
      .expect(403);

    await request(ctx.baseUrl)
      .get('/api/trips/trp_open_demo01/telemetry')
      .set('Authorization', `Bearer ${driver1Token}`)
      .expect(403);

    const secLogs = ctx.db
      .prepare('SELECT event_type FROM security_audit_logs ORDER BY created_at DESC LIMIT 2')
      .all() as Array<{ event_type: string }>;
    const types = secLogs.map((s) => s.event_type);
    expect(types).toContain('PRE_MATCH_CHAT_ACCESS_BLOCKED');
    expect(types).toContain('PRE_MATCH_TELEMETRY_BLOCKED');
  });

  it('Eşleşme sonrası gerçek zamanlı mesajlaşma ve canlı sürücü telemetrisini yalnızca yetkili taraflara açar', async () => {
    const passengerToken = await loginAs('elif.yilmaz@yolcu.test', 'Yolcu1234!');
    const otherPassengerToken = await loginAs('mert.kaya@yolcu.test', 'Yolcu1234!');
    const selectedDriverToken = await loginAs('zeynep.arslan@surucu.test', 'Surucu1234!');
    const unselectedDriverToken = await loginAs('ahmet.demir@surucu.test', 'Surucu1234!');

    const passengerWs = await connectTestWs(ctx.wsBaseUrl, passengerToken);
    const driverWs = await connectTestWs(ctx.wsBaseUrl, selectedDriverToken);

    try {
      await request(ctx.baseUrl)
        .post('/api/trips/trp_open_demo01/select-driver')
        .set('Authorization', `Bearer ${passengerToken}`)
        .set('Idempotency-Key', 'faz2_select_zeynep')
        .send({ applicationId: 'app_demo_zeynep', paymentMethodToken: 'pm_test_card_visa_4242' })
        .expect(200);

      // Unselected driver & other passenger are strictly blocked (403)
      await request(ctx.baseUrl)
        .post('/api/trips/trp_open_demo01/messages')
        .set('Authorization', `Bearer ${unselectedDriverToken}`)
        .send({ body: 'Yetkisiz mesaj' })
        .expect(403);

      await request(ctx.baseUrl)
        .post('/api/trips/trp_open_demo01/telemetry')
        .set('Authorization', `Bearer ${unselectedDriverToken}`)
        .send({ progressPct: 40 })
        .expect(403);

      await request(ctx.baseUrl)
        .get('/api/trips/trp_open_demo01/receipt')
        .set('Authorization', `Bearer ${otherPassengerToken}`)
        .expect(403);

      // Matched passenger sends message -> matched driver receives over WebSocket
      await request(ctx.baseUrl)
        .post('/api/trips/trp_open_demo01/messages')
        .set('Authorization', `Bearer ${passengerToken}`)
        .send({ body: 'Terminal C kapısı önündeyim, siyah valizim var.' })
        .expect(201);

      const chatEv = await driverWs.waitForEvent('match:message_created');
      expect((chatEv.data as { body: string }).body).toContain('Terminal C kapısı');

      // Matched driver pushes live GPS telemetry -> passenger receives over WebSocket
      const telRes = await request(ctx.baseUrl)
        .post('/api/trips/trp_open_demo01/telemetry')
        .set('Authorization', `Bearer ${selectedDriverToken}`)
        .send({ progressPct: 60, speedKmh: 58, statusNote: 'Avrasya / Köprü bağlantı yolundayım' })
        .expect(200);

      expect(telRes.body.telemetry.progressPct).toBe(60);
      expect(telRes.body.telemetry.remainingKm).toBeGreaterThan(0);

      const telEv = await passengerWs.waitForEvent('trip:telemetry_updated');
      expect((telEv.data as { progressPct: number }).progressPct).toBe(60);

      // Completed trip chat is read-only (409 CHAT_CLOSED)
      const closedChat = await request(ctx.baseUrl)
        .post('/api/trips/trp_done_demo02/messages')
        .set('Authorization', `Bearer ${otherPassengerToken}`)
        .send({ body: 'Geçmiş yolculuğa mesaj' })
        .expect(409);
      expect(closedChat.body.error.code).toBe('CHAT_CLOSED');
    } finally {
      passengerWs.ws.close();
      driverWs.ws.close();
    }
  });

  it('Acil SOS alarmını Admin WebSocket kanalına düşürür, mutabakat makbuzunu ve KVKK veri özetini üretir', async () => {
    const passengerToken = await loginAs('elif.yilmaz@yolcu.test', 'Yolcu1234!');
    const completedPassengerToken = await loginAs('mert.kaya@yolcu.test', 'Yolcu1234!');
    const adminToken = await loginAs('operasyon@ulasimagi.test', 'Admin1234!');

    const adminWs = await connectTestWs(ctx.wsBaseUrl, adminToken);

    try {
      await request(ctx.baseUrl)
        .post('/api/trips/trp_open_demo01/select-driver')
        .set('Authorization', `Bearer ${passengerToken}`)
        .set('Idempotency-Key', 'faz2_sos_match')
        .send({ applicationId: 'app_demo_zeynep', paymentMethodToken: 'pm_test_card_visa_4242' })
        .expect(200);

      const sosRes = await request(ctx.baseUrl)
        .post('/api/trips/trp_open_demo01/sos')
        .set('Authorization', `Bearer ${passengerToken}`)
        .send({
          reason: 'Araç lastiği patladı, emniyet şeridinde bekliyoruz.',
          severity: 'CRITICAL',
        })
        .expect(201);

      const sosId = sosRes.body.sosId as string;
      const sosWsEvent = await adminWs.waitForEvent('admin:sos_alert');
      expect((sosWsEvent.data as { sosId: string }).sosId).toBe(sosId);

      // Admin acknowledges and resolves SOS
      await request(ctx.baseUrl)
        .patch(`/api/admin/sos/${sosId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'ACKNOWLEDGED', resolutionNotes: 'Yol yardım yönlendirildi' })
        .expect(200);

      await request(ctx.baseUrl)
        .patch(`/api/admin/sos/${sosId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'RESOLVED', resolutionNotes: 'Yolcu ve sürücü güvenliği teyit edildi' })
        .expect(200);

      const adminDash = await request(ctx.baseUrl)
        .get('/api/admin/dashboard')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(adminDash.body.kpis.openSosCount).toBe(0);

      // Digital Settlement Receipt check
      const receiptRes = await request(ctx.baseUrl)
        .get('/api/trips/trp_done_demo02/receipt')
        .set('Authorization', `Bearer ${completedPassengerToken}`)
        .expect(200);
      expect(receiptRes.body.receipt.receiptNo).toMatch(/^UA-/);
      expect(receiptRes.body.receipt.financials.paymentStatus).toBe('CAPTURED');
      expect(receiptRes.body.receipt.legalDisclaimer).toContain('UNKNOWN');

      // KVKK m.11 Personal Data Export check
      const kvkkRes = await request(ctx.baseUrl)
        .get('/api/auth/kvkk-export')
        .set('Authorization', `Bearer ${completedPassengerToken}`)
        .expect(200);
      expect(kvkkRes.body.profile.email).toBe('mert.kaya@yolcu.test');
      expect(kvkkRes.body.legalBasis).toContain('6698');

      // Istanbul 12-district regionalStats check
      expect(Array.isArray(adminDash.body.regionalStats)).toBe(true);
      expect(adminDash.body.regionalStats.length).toBe(12);
      const kadikoy = adminDash.body.regionalStats.find((r: { region: string }) => r.region === 'Kadıköy / Moda');
      expect(kadikoy?.side).toBe('ANADOLU');
    } finally {
      adminWs.ws.close();
    }
  });

  it('Destek bileti güncellendiğinde WebSocket ile kullanıcıya bildirir ve KVKK m.7 hesap anonimleştirmesini uygular', async () => {
    const adminToken = await loginAs('operasyon@ulasimagi.test', 'Admin1234!');
    const passengerToken = await loginAs('mert.kaya@yolcu.test', 'Yolcu1234!');

    const passengerWs = await connectTestWs(ctx.baseUrl, passengerToken);
    try {
      const tktRes = await request(ctx.baseUrl)
        .post('/api/trips/tickets/create')
        .set('Authorization', `Bearer ${passengerToken}`)
        .send({
          category: 'ODEME',
          subject: 'Makbuz doğrulama talebi',
          description: 'Tamamlanan yolculuğuma ait dijital makbuz bilgisini rica ederim.',
        })
        .expect(201);

      const ticketId = tktRes.body.ticketId as string;

      await request(ctx.baseUrl)
        .patch(`/api/admin/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'RESOLVED', adminNotes: 'Dijital mutabakat makbuzunuz incelendi.' })
        .expect(200);

      const wsEv = await passengerWs.waitForEvent('ticket:updated');
      expect((wsEv.data as { ticketId: string; status: string }).ticketId).toBe(ticketId);
      expect((wsEv.data as { status: string }).status).toBe('RESOLVED');

      // KVKK m.7 Self-Service Account Anonymization (idle user)
      await request(ctx.baseUrl)
        .delete('/api/auth/account')
        .set('Authorization', `Bearer ${passengerToken}`)
        .expect(200);

      // Session must be revoked immediately
      await request(ctx.baseUrl)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${passengerToken}`)
        .expect(401);
    } finally {
      passengerWs.ws.close();
    }
  });
});
