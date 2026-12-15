import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createDatabase, createDatabaseBackup } from '../src/server/db/database.js';
import { bootstrapAdminFromEnv } from '../src/server/db/seed.js';
import { createMarketplaceApp } from '../src/server/app.js';
import { AppError } from '../src/server/services/security.js';
import type { SmsSender } from '../src/server/services/smsProvider.js';
import http from 'node:http';

describe('FAZ P0.2: Üretim Altyapısı, SMS OTP, Admin Bootstrap ve Kalıcı Depolama', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    delete process.env.ADMIN_BOOTSTRAP_EMAIL;
    delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
    delete process.env.ADMIN_BOOTSTRAP_PHONE;
    delete process.env.ADMIN_BOOTSTRAP_NAME;
    delete process.env.SMS_PROVIDER;
    for (const d of tempDirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  function makeTempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rota-p02-'));
    tempDirs.push(dir);
    return dir;
  }

  it('Admin bootstrap transaction ile tekil yönetici oluşturur, sabit telefon kullanmaz ve çakışmaları engeller', () => {
    const dir = makeTempDir();
    const db = createDatabase(path.join(dir, 'prod.sqlite'));

    // 1. Missing phone -> MISSING_ENV (no hardcoded default phone)
    process.env.ADMIN_BOOTSTRAP_EMAIL = 'boss@rota.app';
    process.env.ADMIN_BOOTSTRAP_PASSWORD = 'VeryStrongAdminPassword!1';
    const missingPhone = bootstrapAdminFromEnv(db);
    expect(missingPhone.created).toBe(false);
    expect(missingPhone.reason).toBe('MISSING_ENV');

    // 2. Valid env -> creates single admin without any demo seed users
    process.env.ADMIN_BOOTSTRAP_PHONE = '+905321112233';
    const first = bootstrapAdminFromEnv(db);
    expect(first.created).toBe(true);
    expect(first.reason).toBe('CREATED');

    const userCount = Number((db.prepare('SELECT COUNT(*) AS c FROM users').get() as Record<string, unknown>).c);
    expect(userCount).toBe(1);

    // 3. Re-running bootstrap does NOT recreate or overwrite existing admin
    process.env.ADMIN_BOOTSTRAP_PASSWORD = 'DifferentPassword!2';
    const second = bootstrapAdminFromEnv(db);
    expect(second.created).toBe(false);
    expect(second.reason).toBe('ADMIN_ALREADY_EXISTS');

    db.close();
  });

  it('OTP tek kullanımlıktır, tekrar kullanılamaz, SMS hatasında telefon doğrulanmaz ve 60sn cooldown uygulanır', async () => {
    const dir = makeTempDir();
    const db = createDatabase(path.join(dir, 'otp.sqlite'));

    let shouldFailSms = false;
    const controllableSms: SmsSender = {
      async sendOtp() {
        if (shouldFailSms) {
          throw new AppError(502, 'SMS_DELIVERY_FAILED', 'Sağlayıcı geçici olarak erişilemiyor.');
        }
        return { delivered: true, provider: 'TEST_MOCK', messageId: 'msg_1' };
      },
    };

    const { app, hub } = createMarketplaceApp({ db, uploadDir: path.join(dir, 'uploads'), smsSender: controllableSms });
    const server = http.createServer(app);
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const reg = await request(baseUrl)
        .post('/api/auth/register')
        .send({
          role: 'PASSENGER',
          fullName: 'Deniz Test',
          email: 'deniz@yolcu.test',
          phone: '+905331234567',
          password: 'StrongPassword123!',
          kvkkConsent: true,
        })
        .expect(201);

      const emailOtp = reg.body.pilotTestVerificationCode as string;

      // Verify email OTP
      const v1 = await request(baseUrl)
        .post('/api/auth/verify-contact')
        .send({ email: 'deniz@yolcu.test', code: emailOtp })
        .expect(200);
      expect(v1.body.user.emailVerified).toBe(true);
      expect(v1.body.user.phoneVerified).toBe(false);

      // Replay same email OTP -> rejected (single-use)
      await request(baseUrl)
        .post('/api/auth/verify-contact')
        .send({ email: 'deniz@yolcu.test', code: emailOtp })
        .expect(400);

      const token = v1.body.sessionToken as string;

      // SMS provider failure -> 502, phone stays unverified, no OTP saved
      shouldFailSms = true;
      await request(baseUrl)
        .post('/api/auth/request-phone-verification')
        .set('Authorization', `Bearer ${token}`)
        .expect(502);

      // SMS provider recovers -> 200
      shouldFailSms = false;
      const smsReq = await request(baseUrl)
        .post('/api/auth/request-phone-verification')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const phoneOtp = smsReq.body.pilotTestPhoneCode as string;
      expect(phoneOtp).toMatch(/^\d{6}$/);

      // Immediate resend -> 429 OTP_RESEND_COOLDOWN
      const cooldownRes = await request(baseUrl)
        .post('/api/auth/request-phone-verification')
        .set('Authorization', `Bearer ${token}`)
        .expect(429);
      expect(cooldownRes.body.error.code).toBe('OTP_RESEND_COOLDOWN');

      // Verify phone OTP -> phoneVerified becomes true
      const v2 = await request(baseUrl)
        .post('/api/auth/verify-contact')
        .send({ email: 'deniz@yolcu.test', code: phoneOtp })
        .expect(200);
      expect(v2.body.user.phoneVerified).toBe(true);
    } finally {
      hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    }
  });

  it('Üretim modunda SMS sağlayıcısı yoksa 503 döner ve API yanıtında OTP sızdırmaz', async () => {
    const dir = makeTempDir();
    const db = createDatabase(path.join(dir, 'prod-sms.sqlite'));
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    const { app, hub } = createMarketplaceApp({ db, uploadDir: path.join(dir, 'uploads') });
    const server = http.createServer(app);
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const reg = await request(baseUrl)
        .post('/api/auth/register')
        .send({
          role: 'PASSENGER',
          fullName: 'Prod Yolcu',
          email: 'prod@yolcu.test',
          phone: '+905341112233',
          password: 'StrongPassword123!',
          kvkkConsent: true,
        })
        .expect(201);

      expect(reg.body.pilotTestVerificationCode).toBeUndefined();

      // Activate user directly in DB to test phone verification in production mode
      db.prepare("UPDATE users SET email_verified = 1, status = 'ACTIVE' WHERE email = 'prod@yolcu.test'").run();
      const loginRes = await request(baseUrl)
        .post('/api/auth/login')
        .send({ email: 'prod@yolcu.test', password: 'StrongPassword123!' })
        .expect(200);

      const smsRes = await request(baseUrl)
        .post('/api/auth/request-phone-verification')
        .set('Authorization', `Bearer ${loginRes.body.sessionToken}`)
        .expect(503);

      expect(smsRes.body.error.code).toBe('SMS_PROVIDER_NOT_CONFIGURED');
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    }
  });

  it('Veritabanı yeniden başlatmada verileri korur ve VACUUM INTO yedeğinden geri yüklenir', () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'persistent.sqlite');
    const backupDir = path.join(dir, 'backups');

    process.env.ADMIN_BOOTSTRAP_EMAIL = 'kalici@rota.app';
    process.env.ADMIN_BOOTSTRAP_PASSWORD = 'PersistentPassword!1';
    process.env.ADMIN_BOOTSTRAP_PHONE = '+905351112233';

    const db1 = createDatabase(dbPath);
    const boot = bootstrapAdminFromEnv(db1);
    expect(boot.created).toBe(true);
    const backup = createDatabaseBackup(db1, backupDir);
    expect(fs.existsSync(backup.backupPath)).toBe(true);
    expect(backup.sizeBytes).toBeGreaterThan(0);
    db1.close();

    // Reopen original DB -> data persists
    const db2 = createDatabase(dbPath);
    const adminRow = db2.prepare("SELECT email FROM users WHERE role = 'ADMIN'").get() as { email: string } | undefined;
    expect(adminRow?.email).toBe('kalici@rota.app');
    db2.close();

    // Restore from backup into a new file -> data matches
    const restoredPath = path.join(dir, 'restored.sqlite');
    fs.copyFileSync(backup.backupPath, restoredPath);
    const dbRestored = createDatabase(restoredPath);
    const restoredAdmin = dbRestored.prepare("SELECT email FROM users WHERE role = 'ADMIN'").get() as
      | { email: string }
      | undefined;
    expect(restoredAdmin?.email).toBe('kalici@rota.app');
    dbRestored.close();
  });
});
