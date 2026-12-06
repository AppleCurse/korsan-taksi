import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { createDb } from '../src/db.js';
import { createWsManager, type WsManager } from '../src/ws.js';
import { createApp } from '../src/app.js';
import type { WsServerEvent } from '../../shared/types.js';

let db: DatabaseSync;
let server: http.Server;
let wsManager: WsManager;
let baseUrl: string;
let wsBaseUrl: string;

async function api<T = Record<string, unknown>>(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = (await res.json()) as T;
  return { status: res.status, data };
}

function connectWs(token: string): Promise<{ ws: WebSocket; events: WsServerEvent[] }> {
  return new Promise((resolve, reject) => {
    const events: WsServerEvent[] = [];
    const ws = new WebSocket(`${wsBaseUrl}/ws?token=${encodeURIComponent(token)}`);
    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString()) as WsServerEvent;
      events.push(parsed);
      if (parsed.type === 'CONNECTED') {
        resolve({ ws, events });
      }
    });
    ws.on('error', reject);
  });
}

function waitForEvent(
  events: WsServerEvent[],
  predicate: (ev: WsServerEvent) => boolean,
  timeoutMs = 2000
): Promise<WsServerEvent> {
  const existing = events.find(predicate);
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      const found = events.find(predicate);
      if (found) {
        clearInterval(timer);
        resolve(found);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error('Timed out waiting for WebSocket event'));
      }
    }, 20);
  });
}

describe('ROTA Backend API & Real-Time Matching Tests', () => {
  before(async () => {
    db = createDb(':memory:');
    server = http.createServer();
    wsManager = createWsManager(server);
    const app = createApp(db, wsManager);
    server.on('request', app);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    wsManager.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  it('healthcheck returns ok', async () => {
    const res = await api<{ ok: boolean; service: string }>('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.equal(res.data.service, 'rota-server');
  });

  it('registers a new passenger and verifies email & phone', async () => {
    const reg = await api<{ token: string; user: { id: string; emailVerified: boolean; phoneVerified: boolean } }>(
      '/api/auth/register',
      {
        method: 'POST',
        body: {
          fullName: 'Test Yolcu',
          email: 'testyolcu@rota.app',
          phone: '+90 555 000 1122',
          password: 'Password123!',
          role: 'PASSENGER',
        },
      }
    );
    assert.equal(reg.status, 201);
    assert.ok(reg.data.token);
    assert.equal(reg.data.user.emailVerified, false);

    const verEmail = await api<{ user: { emailVerified: boolean } }>('/api/auth/verify-contact', {
      method: 'POST',
      token: reg.data.token,
      body: { type: 'EMAIL' },
    });
    assert.equal(verEmail.status, 200);
    assert.equal(verEmail.data.user.emailVerified, true);

    const verPhone = await api<{ user: { phoneVerified: boolean } }>('/api/auth/verify-contact', {
      method: 'POST',
      token: reg.data.token,
      body: { type: 'PHONE' },
    });
    assert.equal(verPhone.status, 200);
    assert.equal(verPhone.data.user.phoneVerified, true);
  });

  it('enforces strict pre-match privacy on /api/pool and /api/rides/:id', async () => {
    const driverLogin = await api<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { email: 'mehmet@rota.app', password: 'Sofor123!' },
    });
    assert.equal(driverLogin.status, 200);
    const driverToken = driverLogin.data.token;

    const poolRes = await api<{ rides: Array<Record<string, unknown>> }>('/api/pool', {
      token: driverToken,
    });
    assert.equal(poolRes.status, 200);
    assert.ok(poolRes.data.rides.length >= 3);

    for (const ride of poolRes.data.rides) {
      assert.equal(ride.passengerName, undefined);
      assert.equal(ride.passengerPhone, undefined);
      assert.equal(ride.pickupAddress, undefined);
      assert.equal(ride.dropoffAddress, undefined);
      assert.equal(ride.exactPrice, undefined);
      assert.equal(ride.passengerNotes, undefined);
      assert.ok(ride.pickupRegion);
      assert.ok(ride.dropoffRegion);
      assert.ok(typeof ride.estimatedPriceMin === 'number');
      assert.ok(typeof ride.estimatedDriverEarningMin === 'number');
    }

    const targetRideId = String(poolRes.data.rides[0].id);
    const unauthView = await api<{ error: string }>(`/api/rides/${targetRideId}`, {
      token: driverToken,
    });
    assert.equal(unauthView.status, 403);

    // Check audit log recorded UNAUTHORIZED_ACCESS_ATTEMPT
    const adminLogin = await api<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@rota.app', password: 'Admin123!' },
    });
    const logsRes = await api<{ logs: Array<{ action: string; targetId: string }> }>(
      '/api/admin/audit-logs',
      { token: adminLogin.data.token }
    );
    assert.equal(logsRes.status, 200);
    assert.ok(
      logsRes.data.logs.some(
        (l) => l.action === 'UNAUTHORIZED_ACCESS_ATTEMPT' && l.targetId === targetRideId
      )
    );
  });

  it('blocks unapproved driver from going online or applying until admin approves', async () => {
    const pendingLogin = await api<{ token: string; user: { id: string } }>('/api/auth/login', {
      method: 'POST',
      body: { email: 'burak@rota.app', password: 'Sofor123!' },
    });
    assert.equal(pendingLogin.status, 200);
    const pendingToken = pendingLogin.data.token;
    const pendingDriverId = pendingLogin.data.user.id;

    const onlineAttempt = await api('/api/driver/status', {
      method: 'POST',
      token: pendingToken,
      body: { isOnline: true },
    });
    assert.equal(onlineAttempt.status, 403);

    const applyAttempt = await api('/api/rides/ride_open_1/apply', {
      method: 'POST',
      token: pendingToken,
      body: { etaMinutes: 7 },
    });
    assert.equal(applyAttempt.status, 403);

    // Admin approves Burak
    const adminLogin = await api<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@rota.app', password: 'Admin123!' },
    });
    const approveRes = await api<{ driverProfile: { verificationStatus: string } }>(
      `/api/admin/drivers/${pendingDriverId}/verify`,
      {
        method: 'POST',
        token: adminLogin.data.token,
        body: { status: 'APPROVED' },
      }
    );
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.data.driverProfile.verificationStatus, 'APPROVED');

    // Now Burak can go online
    const onlineSuccess = await api<{ driverProfile: { isOnline: boolean } }>('/api/driver/status', {
      method: 'POST',
      token: pendingToken,
      body: { isOnline: true, currentRegion: 'Kadıköy' },
    });
    assert.equal(onlineSuccess.status, 200);
    assert.equal(onlineSuccess.data.driverProfile.isOnline, true);
  });

  it('handles full atomic matching, prevents duplicates & double-matching, unlocks post-match details, and records financial ledger', async () => {
    const passengerLogin = await api<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { email: 'ahmet@rota.app', password: 'Yolcu123!' },
    });
    const passengerToken = passengerLogin.data.token;

    const driver1Login = await api<{ token: string; user: { id: string } }>('/api/auth/login', {
      method: 'POST',
      body: { email: 'mehmet@rota.app', password: 'Sofor123!' },
    });
    const driver1Token = driver1Login.data.token;

    const driver2Login = await api<{ token: string; user: { id: string } }>('/api/auth/login', {
      method: 'POST',
      body: { email: 'can@rota.app', password: 'Sofor123!' },
    });
    const driver2Token = driver2Login.data.token;

    // Connect WebSockets
    const wsPassenger = await connectWs(passengerToken);
    const wsDriver1 = await connectWs(driver1Token);
    const wsDriver2 = await connectWs(driver2Token);

    try {
      // 1. Passenger creates a new ride
      const createRes = await api<{ ride: { id: string; exactPrice: number; status: string } }>(
        '/api/rides',
        {
          method: 'POST',
          token: passengerToken,
          body: {
            pickupRegion: 'Kadıköy',
            pickupAddress: 'Bağdat Caddesi No: 210, Suadiye',
            dropoffRegion: 'Beşiktaş',
            dropoffAddress: 'Akaretler Sıraevler No: 15',
            category: 'TAXI',
            passengerCount: 2,
            luggageCount: 1,
            vehicleRequirements: 'Klima açık',
            passengerNotes: 'Suadiye Zara önündeyim.',
            estimatedDistanceKm: 18,
            exactPrice: 500,
            paymentMethod: 'CARD',
          },
        }
      );
      assert.equal(createRes.status, 201);
      const rideId = createRes.data.ride.id;

      // Drivers should receive POOL_RIDE_ADDED
      const addedEv = await waitForEvent(
        wsDriver1.events,
        (e) => e.type === 'POOL_RIDE_ADDED' && e.payload.id === rideId
      );
      assert.equal(addedEv.type, 'POOL_RIDE_ADDED');

      // 2. Driver 1 applies
      const apply1 = await api<{ application: { id: string } }>(`/api/rides/${rideId}/apply`, {
        method: 'POST',
        token: driver1Token,
        body: { etaMinutes: 4, note: '4 dakikaya Suadiye’deyim' },
      });
      assert.equal(apply1.status, 201);
      const app1Id = apply1.data.application.id;

      // Duplicate application by Driver 1 fails with 409
      const dupApply = await api(`/api/rides/${rideId}/apply`, {
        method: 'POST',
        token: driver1Token,
        body: { etaMinutes: 3 },
      });
      assert.equal(dupApply.status, 409);

      // Driver 2 applies
      const apply2 = await api<{ application: { id: string } }>(`/api/rides/${rideId}/apply`, {
        method: 'POST',
        token: driver2Token,
        body: { etaMinutes: 8, note: 'VIP Vito ile geliyorum' },
      });
      assert.equal(apply2.status, 201);
      const app2Id = apply2.data.application.id;

      // Passenger views applications
      const appsList = await api<{ applications: Array<{ id: string; vehiclePlateMasked: string }> }>(
        `/api/rides/${rideId}/applications`,
        { token: passengerToken }
      );
      assert.equal(appsList.status, 200);
      assert.equal(appsList.data.applications.length, 2);

      // 3. Passenger atomically selects Driver 1
      const selectRes = await api<{
        ride: {
          status: string;
          matchedDriverId: string;
          platformCommission: number;
          driverNetEarning: number;
        };
      }>(`/api/rides/${rideId}/select-driver`, {
        method: 'POST',
        token: passengerToken,
        body: { applicationId: app1Id },
      });
      assert.equal(selectRes.status, 200);
      assert.equal(selectRes.data.ride.status, 'MATCHED');
      assert.equal(selectRes.data.ride.matchedDriverId, driver1Login.data.user.id);
      assert.equal(selectRes.data.ride.platformCommission, 60); // 12% of 500
      assert.equal(selectRes.data.ride.driverNetEarning, 440);

      // Second selection attempt fails with 409
      const doubleSelect = await api(`/api/rides/${rideId}/select-driver`, {
        method: 'POST',
        token: passengerToken,
        body: { applicationId: app2Id },
      });
      assert.equal(doubleSelect.status, 409);

      // Check WS notifications
      const accEv = await waitForEvent(
        wsDriver1.events,
        (e) => e.type === 'APPLICATION_ACCEPTED' && e.payload.rideId === rideId
      );
      assert.equal(accEv.type, 'APPLICATION_ACCEPTED');
      if (accEv.type === 'APPLICATION_ACCEPTED') {
        assert.equal(accEv.payload.ride.pickupAddress, 'Bağdat Caddesi No: 210, Suadiye');
        assert.equal(accEv.payload.ride.passengerName, 'Ahmet Yılmaz');
      }

      const rejEv = await waitForEvent(
        wsDriver2.events,
        (e) => e.type === 'APPLICATION_REJECTED' && e.payload.rideId === rideId
      );
      assert.equal(rejEv.type, 'APPLICATION_REJECTED');

      // 4. Post-match privacy check: Driver 1 can view full details, Driver 2 still gets 403
      const d1View = await api<{ ride: { pickupAddress: string; passengerPhone: string } }>(
        `/api/rides/${rideId}`,
        { token: driver1Token }
      );
      assert.equal(d1View.status, 200);
      assert.equal(d1View.data.ride.pickupAddress, 'Bağdat Caddesi No: 210, Suadiye');
      assert.ok(d1View.data.ride.passengerPhone);

      const d2View = await api(`/api/rides/${rideId}`, { token: driver2Token });
      assert.equal(d2View.status, 403);

      // 5. Start & Complete ride
      const startRes = await api<{ ride: { status: string } }>(`/api/rides/${rideId}/start`, {
        method: 'POST',
        token: driver1Token,
      });
      assert.equal(startRes.status, 200);
      assert.equal(startRes.data.ride.status, 'IN_PROGRESS');

      const completeRes = await api<{ ride: { status: string; paymentStatus: string } }>(
        `/api/rides/${rideId}/complete`,
        {
          method: 'POST',
          token: driver1Token,
        }
      );
      assert.equal(completeRes.status, 200);
      assert.equal(completeRes.data.ride.status, 'COMPLETED');
      assert.equal(completeRes.data.ride.paymentStatus, 'PAID');

      // Verify financial ledger entries
      const earningsRes = await api<{
        transactions: Array<{ rideId: string; type: string; amount: number }>;
      }>('/api/driver/earnings', { token: driver1Token });
      assert.equal(earningsRes.status, 200);

      const rideTxs = earningsRes.data.transactions.filter((t) => t.rideId === rideId);
      assert.equal(rideTxs.length, 3);
      assert.equal(rideTxs.find((t) => t.type === 'RIDE_PAYMENT')?.amount, 500);
      assert.equal(rideTxs.find((t) => t.type === 'PLATFORM_COMMISSION')?.amount, 60);
      assert.equal(rideTxs.find((t) => t.type === 'DRIVER_PAYOUT')?.amount, 440);

      // 6. Passenger rates Driver 1
      const rateRes = await api<{ ok: boolean; rating: number }>(`/api/rides/${rideId}/rate`, {
        method: 'POST',
        token: passengerToken,
        body: { score: 5, comment: 'Harika yolculuk!' },
      });
      assert.equal(rateRes.status, 200);
      assert.equal(rateRes.data.ok, true);

      // Duplicate rating prevented
      const dupRate = await api(`/api/rides/${rideId}/rate`, {
        method: 'POST',
        token: passengerToken,
        body: { score: 4 },
      });
      assert.equal(dupRate.status, 409);
    } finally {
      wsPassenger.ws.close();
      wsDriver1.ws.close();
      wsDriver2.ws.close();
    }
  });

  it('returns accurate admin overview KPIs and updates commission settings', async () => {
    const adminLogin = await api<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@rota.app', password: 'Admin123!' },
    });
    const adminToken = adminLogin.data.token;

    const overview = await api<{
      completedRides: number;
      totalGrossVolume: number;
      totalPlatformCommission: number;
      regionalStats: Array<{ region: string }>;
    }>('/api/admin/overview', { token: adminToken });

    assert.equal(overview.status, 200);
    assert.ok(overview.data.completedRides >= 2);
    assert.ok(overview.data.totalGrossVolume >= 840); // 340 seeded + 500 test
    assert.ok(overview.data.totalPlatformCommission >= 100.8);
    assert.ok(overview.data.regionalStats.length > 0);

    const updateSettings = await api<{ commissionRateTaxi: number; commissionRateTransfer: number }>(
      '/api/admin/settings',
      {
        method: 'PUT',
        token: adminToken,
        body: { commissionRateTaxi: 0.14, commissionRateTransfer: 0.18 },
      }
    );
    assert.equal(updateSettings.status, 200);
    assert.equal(updateSettings.data.commissionRateTaxi, 0.14);
    assert.equal(updateSettings.data.commissionRateTransfer, 0.18);
  });
});
