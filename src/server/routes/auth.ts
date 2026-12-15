import { Router } from 'express';
import {
  ForgotPasswordSchema,
  LoginSchema,
  RegisterSchema,
  ResetPasswordSchema,
  VerifyContactSchema,
} from '../../shared/contracts.js';
import { runImmediateTransaction, type SQLiteDB } from '../db/database.js';
import {
  AppError,
  createId,
  generateNumericCode,
  generateSessionToken,
  hashPassword,
  sha256,
  verifyPassword,
} from '../services/security.js';
import { logAuditEvent, logSecurityEvent } from '../services/privacyGuard.js';
import { defaultSmsSender, type SmsSender } from '../services/smsProvider.js';
import { createAuthMiddleware, globalRateLimiter } from '../middleware/authMiddleware.js';

export function createAuthRouter(db: SQLiteDB, smsSender: SmsSender = defaultSmsSender): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  const authRateLimit = globalRateLimiter.middleware({
    bucketPrefix: 'auth',
    windowMs: 60_000,
    maxRequests: 20,
  });

  router.post('/register', authRateLimit, (req, res, next) => {
    try {
      const input = RegisterSchema.parse(req.body);

      const existing = db
        .prepare('SELECT id, email, phone FROM users WHERE email = ? OR phone = ?')
        .get(input.email, input.phone) as Record<string, unknown> | undefined;

      if (existing) {
        throw new AppError(
          409,
          'ACCOUNT_ALREADY_EXISTS',
          'Bu e-posta adresi veya telefon numarası ile kayıtlı bir hesap zaten mevcut.'
        );
      }

      const now = new Date().toISOString();
      const userId = createId('usr');
      const passwordHash = hashPassword(input.password);
      const otpCode = generateNumericCode(6);
      const otpExpiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      const isNonProd = process.env.NODE_ENV !== 'production';

      runImmediateTransaction(db, () => {
        db.prepare(
          `INSERT INTO users
            (id, role, full_name, email, phone, password_hash, email_verified, phone_verified,
             status, kvkk_consent_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0, 'PENDING_VERIFICATION', ?, ?, ?)`
        ).run(userId, input.role, input.fullName, input.email, input.phone, passwordHash, now, now, now);

        if (input.role === 'DRIVER') {
          db.prepare(
            `INSERT INTO driver_profiles
              (user_id, is_online, current_region, approval_status, sub_merchant_key, updated_at)
             VALUES (?, 0, 'Kadıköy / Moda', 'PENDING', ?, ?)`
          ).run(userId, `subm_${userId}`, now);
        }

        db.prepare(
          `INSERT INTO verification_codes
            (id, user_id, channel, target, code_hash, debug_code_preview, expires_at, created_at)
           VALUES (?, ?, 'EMAIL', ?, ?, ?, ?, ?)`
        ).run(
          createId('vrf'),
          userId,
          input.email,
          sha256(otpCode),
          isNonProd ? otpCode : null,
          otpExpiresAt,
          now
        );

        logAuditEvent(db, {
          actorId: userId,
          actorRole: input.role,
          action: 'USER_REGISTERED',
          entityType: 'USER',
          entityId: userId,
          metadata: { email: input.email, role: input.role },
          ipAddress: req.reqMeta.ipAddress,
        });
      });

      res.status(201).json({
        ok: true,
        requiresVerification: true,
        user: {
          id: userId,
          role: input.role,
          fullName: input.fullName,
          email: input.email,
          phone: input.phone,
          status: 'PENDING_VERIFICATION',
        },
        // Exposed only in Pilot/Test environment so real OTP verification can be executed without external SMS/SMTP!
        pilotTestVerificationCode: isNonProd ? otpCode : undefined,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/verify-contact', authRateLimit, (req, res, next) => {
    try {
      const input = VerifyContactSchema.parse(req.body);
      const user = db
        .prepare('SELECT * FROM users WHERE email = ?')
        .get(input.email) as Record<string, unknown> | undefined;

      if (!user) {
        throw new AppError(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı.');
      }

      const codeRow = db
        .prepare(
          `SELECT * FROM verification_codes
           WHERE user_id = ? AND channel IN ('EMAIL', 'PHONE') AND consumed_at IS NULL
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(String(user.id)) as Record<string, unknown> | undefined;

      if (!codeRow || Date.parse(String(codeRow.expires_at)) <= Date.now()) {
        throw new AppError(400, 'OTP_EXPIRED', 'Doğrulama kodunun süresi dolmuş veya geçersiz.');
      }

      if (String(codeRow.code_hash) !== sha256(input.code)) {
        logSecurityEvent(db, {
          userId: String(user.id),
          userRole: String(user.role),
          eventType: 'INVALID_OTP_ATTEMPT',
          resourceType: 'VERIFICATION_CODE',
          resourceId: String(codeRow.id),
          reason: 'Hatalı doğrulama kodu girildi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(400, 'OTP_INVALID', 'Doğrulama kodu hatalı.');
      }

      const rawSessionToken = generateSessionToken();
      const sessionExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const now = new Date().toISOString();

      const verifiedChannel = String(codeRow.channel) === 'PHONE' ? 'PHONE' : 'EMAIL';

      runImmediateTransaction(db, () => {
        db.prepare('UPDATE verification_codes SET consumed_at = ? WHERE id = ?').run(
          now,
          String(codeRow.id)
        );
        if (verifiedChannel === 'EMAIL') {
          db.prepare(
            `UPDATE users
             SET email_verified = 1,
                 status = CASE WHEN status = 'PENDING_VERIFICATION' THEN 'ACTIVE' ELSE status END,
                 updated_at = ?
             WHERE id = ?`
          ).run(now, String(user.id));
        } else {
          db.prepare(
            `UPDATE users
             SET phone_verified = 1,
                 status = CASE WHEN status = 'PENDING_VERIFICATION' THEN 'ACTIVE' ELSE status END,
                 updated_at = ?
             WHERE id = ?`
          ).run(now, String(user.id));
        }

        db.prepare(
          `INSERT INTO sessions (id, user_id, token_hash, user_agent, ip_address, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          createId('ses'),
          String(user.id),
          sha256(rawSessionToken),
          req.reqMeta.userAgent,
          req.reqMeta.ipAddress,
          sessionExpiresAt,
          now
        );

        logAuditEvent(db, {
          actorId: String(user.id),
          actorRole: String(user.role),
          action: verifiedChannel === 'PHONE' ? 'PHONE_VERIFIED' : 'EMAIL_VERIFIED',
          entityType: 'USER',
          entityId: String(user.id),
          ipAddress: req.reqMeta.ipAddress,
        });
      });

      const updatedUser = db
        .prepare('SELECT email_verified, phone_verified, status FROM users WHERE id = ?')
        .get(String(user.id)) as { email_verified: number; phone_verified: number; status: string };

      res.cookie('ua_session', rawSessionToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });

      res.json({
        ok: true,
        verifiedChannel,
        sessionToken: rawSessionToken,
        user: {
          id: String(user.id),
          role: String(user.role),
          fullName: String(user.full_name),
          email: String(user.email),
          phone: String(user.phone),
          status: updatedUser.status,
          emailVerified: Boolean(updatedUser.email_verified),
          phoneVerified: Boolean(updatedUser.phone_verified),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/request-phone-verification', requireAuth, authRateLimit, async (req, res, next) => {
    try {
      const actor = req.actor!;
      const userRow = db
        .prepare('SELECT id, phone, phone_verified FROM users WHERE id = ?')
        .get(actor.id) as { id: string; phone: string; phone_verified: number } | undefined;

      if (!userRow) {
        throw new AppError(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı.');
      }
      if (userRow.phone_verified === 1) {
        res.json({ ok: true, alreadyVerified: true, message: 'Telefon numaranız zaten doğrulanmış.' });
        return;
      }

      const lastPhoneOtp = db
        .prepare(
          `SELECT created_at FROM verification_codes
           WHERE user_id = ? AND channel = 'PHONE'
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(actor.id) as { created_at: string } | undefined;

      if (lastPhoneOtp && Date.now() - Date.parse(lastPhoneOtp.created_at) < 60_000) {
        throw new AppError(
          429,
          'OTP_RESEND_COOLDOWN',
          'Yeni SMS doğrulama kodu istemek için lütfen 60 saniye bekleyin.'
        );
      }

      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const hourlyCount = Number(
        (
          db
            .prepare(
              `SELECT COUNT(*) AS c FROM verification_codes
               WHERE user_id = ? AND channel = 'PHONE' AND created_at >= ?`
            )
            .get(actor.id, oneHourAgo) as Record<string, unknown>
        ).c
      );

      if (hourlyCount >= 5) {
        throw new AppError(
          429,
          'RATE_LIMIT_EXCEEDED',
          'Saatlik SMS doğrulama limiti (5) aşıldı. Lütfen daha sonra tekrar deneyin.'
        );
      }

      const rawCode = generateNumericCode(6);
      const delivery = await smsSender.sendOtp(userRow.phone, rawCode);

      const now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

      db.prepare(
        `INSERT INTO verification_codes (id, user_id, channel, target, code_hash, expires_at, created_at)
         VALUES (?, ?, 'PHONE', ?, ?, ?, ?)`
      ).run(createId('otp'), actor.id, userRow.phone, sha256(rawCode), expiresAt, now);

      logAuditEvent(db, {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'PHONE_OTP_ISSUED',
        entityType: 'USER',
        entityId: actor.id,
        metadata: { provider: delivery.provider, messageId: delivery.messageId },
        ipAddress: req.reqMeta.ipAddress,
      });

      res.json({
        ok: true,
        provider: delivery.provider,
        message: 'Doğrulama kodu telefon numaranıza SMS olarak gönderildi.',
        ...(process.env.NODE_ENV !== 'production' ? { pilotTestPhoneCode: rawCode } : {}),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', authRateLimit, (req, res, next) => {
    try {
      const input = LoginSchema.parse(req.body);
      const user = db
        .prepare('SELECT * FROM users WHERE email = ?')
        .get(input.email) as Record<string, unknown> | undefined;

      if (!user || !verifyPassword(input.password, String(user.password_hash))) {
        logSecurityEvent(db, {
          userId: user ? String(user.id) : null,
          userRole: user ? String(user.role) : 'ANONYMOUS',
          eventType: 'LOGIN_FAILED',
          resourceType: 'AUTH',
          resourceId: input.email,
          reason: 'Geçersiz e-posta veya şifre denemesi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(401, 'INVALID_CREDENTIALS', 'E-posta adresi veya şifre hatalı.');
      }

      if (user.status === 'SUSPENDED') {
        throw new AppError(
          403,
          'ACCOUNT_SUSPENDED',
          'Hesabınız güvenlik veya operasyon incelemesi nedeniyle askıya alınmıştır.'
        );
      }

      if (user.status === 'PENDING_VERIFICATION' || !user.email_verified) {
        const otpCode = generateNumericCode(6);
        const now = new Date().toISOString();
        const isNonProd = process.env.NODE_ENV !== 'production';
        db.prepare(
          `INSERT INTO verification_codes
            (id, user_id, channel, target, code_hash, debug_code_preview, expires_at, created_at)
           VALUES (?, ?, 'EMAIL', ?, ?, ?, ?, ?)`
        ).run(
          createId('vrf'),
          String(user.id),
          String(user.email),
          sha256(otpCode),
          isNonProd ? otpCode : null,
          new Date(Date.now() + 15 * 60 * 1000).toISOString(),
          now
        );

        res.status(403).json({
          ok: false,
          requiresVerification: true,
          email: String(user.email),
          pilotTestVerificationCode: isNonProd ? otpCode : undefined,
          error: {
            code: 'VERIFICATION_REQUIRED',
            message: 'Giriş yapmadan önce iletişim doğrulamasını tamamlamanız gerekmektedir.',
          },
        });
        return;
      }

      const rawSessionToken = generateSessionToken();
      const now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

      db.prepare(
        `INSERT INTO sessions (id, user_id, token_hash, user_agent, ip_address, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        createId('ses'),
        String(user.id),
        sha256(rawSessionToken),
        req.reqMeta.userAgent,
        req.reqMeta.ipAddress,
        expiresAt,
        now
      );

      res.cookie('ua_session', rawSessionToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });

      res.json({
        ok: true,
        sessionToken: rawSessionToken,
        user: {
          id: String(user.id),
          role: String(user.role),
          fullName: String(user.full_name),
          email: String(user.email),
          phone: String(user.phone),
          status: String(user.status),
          ratingAvg: Number(user.rating_avg),
          ratingCount: Number(user.rating_count),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/forgot-password', authRateLimit, (req, res, next) => {
    try {
      const input = ForgotPasswordSchema.parse(req.body);
      const user = db
        .prepare('SELECT id, email FROM users WHERE email = ?')
        .get(input.email) as Record<string, unknown> | undefined;

      const isNonProd = process.env.NODE_ENV !== 'production';
      let resetCode: string | undefined;

      if (user) {
        resetCode = generateNumericCode(6);
        const now = new Date().toISOString();
        db.prepare(
          `INSERT INTO verification_codes
            (id, user_id, channel, target, code_hash, debug_code_preview, expires_at, created_at)
           VALUES (?, ?, 'PASSWORD_RESET', ?, ?, ?, ?, ?)`
        ).run(
          createId('vrf'),
          String(user.id),
          String(user.email),
          sha256(resetCode),
          isNonProd ? resetCode : null,
          new Date(Date.now() + 15 * 60 * 1000).toISOString(),
          now
        );
      }

      res.json({
        ok: true,
        message: 'Hesap mevcutsa şifre sıfırlama kodu iletişim adresinize gönderilmiştir.',
        pilotTestResetToken: isNonProd ? resetCode : undefined,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/reset-password', authRateLimit, (req, res, next) => {
    try {
      const input = ResetPasswordSchema.parse(req.body);
      const user = db
        .prepare('SELECT id, role FROM users WHERE email = ?')
        .get(input.email) as Record<string, unknown> | undefined;

      if (!user) {
        throw new AppError(400, 'RESET_INVALID', 'Şifre sıfırlama kodu geçersiz veya süresi dolmuş.');
      }

      const codeRow = db
        .prepare(
          `SELECT * FROM verification_codes
           WHERE user_id = ? AND channel = 'PASSWORD_RESET' AND consumed_at IS NULL
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(String(user.id)) as Record<string, unknown> | undefined;

      if (
        !codeRow ||
        Date.parse(String(codeRow.expires_at)) <= Date.now() ||
        String(codeRow.code_hash) !== sha256(input.token)
      ) {
        throw new AppError(400, 'RESET_INVALID', 'Şifre sıfırlama kodu geçersiz veya süresi dolmuş.');
      }

      const now = new Date().toISOString();
      const newHash = hashPassword(input.newPassword);

      runImmediateTransaction(db, () => {
        db.prepare('UPDATE verification_codes SET consumed_at = ? WHERE id = ?').run(
          now,
          String(codeRow.id)
        );
        db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
          newHash,
          now,
          String(user.id)
        );
        // Revoke all previous sessions on password reset for security
        db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
          now,
          String(user.id)
        );
        logAuditEvent(db, {
          actorId: String(user.id),
          actorRole: String(user.role),
          action: 'PASSWORD_RESET_COMPLETED',
          entityType: 'USER',
          entityId: String(user.id),
          ipAddress: req.reqMeta.ipAddress,
        });
      });

      res.clearCookie('ua_session');
      res.json({ ok: true, message: 'Şifreniz başarıyla güncellendi ve eski oturumlar kapatıldı.' });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, (req, res) => {
    const user = db
      .prepare('SELECT id, role, full_name, email, phone, status, rating_avg, rating_count, created_at FROM users WHERE id = ?')
      .get(req.actor!.id) as Record<string, unknown>;

    res.json({
      ok: true,
      user: {
        id: String(user.id),
        role: String(user.role),
        fullName: String(user.full_name),
        email: String(user.email),
        phone: String(user.phone),
        status: String(user.status),
        ratingAvg: Number(user.rating_avg),
        ratingCount: Number(user.rating_count),
        createdAt: String(user.created_at),
      },
    });
  });

  router.get('/sessions', requireAuth, (req, res) => {
    const currentHash = req.rawSessionToken ? sha256(req.rawSessionToken) : '';
    const rows = db
      .prepare(
        `SELECT id, token_hash, user_agent, ip_address, expires_at, created_at
         FROM sessions
         WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
         ORDER BY created_at DESC`
      )
      .all(req.actor!.id, new Date().toISOString()) as Array<Record<string, unknown>>;

    res.json({
      ok: true,
      sessions: rows.map((r) => ({
        id: String(r.id),
        userAgent: String(r.user_agent),
        ipAddress: String(r.ip_address),
        expiresAt: String(r.expires_at),
        createdAt: String(r.created_at),
        isCurrent: String(r.token_hash) === currentHash,
      })),
    });
  });

  router.delete('/sessions/:id', requireAuth, (req, res, next) => {
    try {
      const now = new Date().toISOString();
      const upd = db
        .prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?')
        .run(now, req.params.id, req.actor!.id);
      if (upd.changes === 0) {
        throw new AppError(404, 'SESSION_NOT_FOUND', 'Oturum kaydı bulunamadı.');
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/kvkk-export', requireAuth, (req, res) => {
    const actor = req.actor!;
    const userRow = db
      .prepare(
        `SELECT id, role, full_name, email, phone, email_verified, phone_verified,
                status, rating_avg, rating_count, kvkk_consent_at, created_at, updated_at
         FROM users WHERE id = ?`
      )
      .get(actor.id) as Record<string, unknown>;

    const activeSessions = db
      .prepare(
        'SELECT id, user_agent, ip_address, created_at, expires_at FROM sessions WHERE user_id = ? AND revoked_at IS NULL'
      )
      .all(actor.id);

    const tripsAsPassenger = db
      .prepare(
        'SELECT id, pickup_region, dropoff_region, scheduled_at, status, created_at FROM trip_requests WHERE passenger_id = ? ORDER BY created_at DESC'
      )
      .all(actor.id);

    const matchesAsParty = db
      .prepare(
        'SELECT id, trip_request_id, agreed_price_try, commission_amount_try, driver_net_amount_try, status, confirmed_at, completed_at FROM matches WHERE passenger_id = ? OR driver_id = ? ORDER BY confirmed_at DESC'
      )
      .all(actor.id, actor.id);

    const driverDocuments =
      actor.role === 'DRIVER'
        ? db
            .prepare(
              'SELECT id, doc_type, original_name, mime_type, status, expires_at, created_at FROM driver_documents WHERE driver_id = ?'
            )
            .all(actor.id)
        : [];

    const tickets = db
      .prepare(
        'SELECT id, category, subject, status, created_at, resolved_at FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC'
      )
      .all(actor.id);

    logAuditEvent(db, {
      actorId: actor.id,
      actorRole: actor.role,
      action: 'KVKK_PERSONAL_DATA_EXPORTED',
      entityType: 'USER',
      entityId: actor.id,
      metadata: { exportedAt: new Date().toISOString() },
      ipAddress: req.reqMeta.ipAddress,
    });

    res.json({
      ok: true,
      exportedAt: new Date().toISOString(),
      legalBasis: '6698 sayılı KVKK m.11 (İlgili Kişinin Bilgi Talep Etme Hakkı)',
      retentionPolicyStatus: 'UNKNOWN — Resmi saklama ve imha süreleri hukuk müşavirliği onayına tabidir.',
      profile: userRow,
      activeSessions,
      tripsAsPassenger,
      matches: matchesAsParty,
      driverDocuments,
      supportTickets: tickets,
    });
  });

  router.delete('/account', requireAuth, (req, res, next) => {
    try {
      const actor = req.actor!;
      if (actor.role === 'ADMIN') {
        throw new AppError(403, 'ADMIN_CANNOT_SELF_DELETE', 'Yönetici hesapları bu uç noktadan silinemez.');
      }

      const activePassengerTrips = Number(
        (
          db
            .prepare(
              `SELECT COUNT(*) AS c FROM trip_requests
               WHERE passenger_id = ? AND status IN ('OPEN', 'MATCHED', 'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS')`
            )
            .get(actor.id) as Record<string, unknown>
        ).c
      );
      const activeDriverMatches = Number(
        (
          db
            .prepare(
              `SELECT COUNT(*) AS c FROM matches
               WHERE driver_id = ? AND status = 'ACTIVE'`
            )
            .get(actor.id) as Record<string, unknown>
        ).c
      );

      if (activePassengerTrips > 0 || activeDriverMatches > 0) {
        throw new AppError(
          409,
          'ACTIVE_TRIPS_EXIST',
          'Aktif veya açık yolculuğunuz varken hesabınızı anonimleştiremezsiniz.'
        );
      }

      const now = new Date().toISOString();
      const anonSuffix = actor.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);

      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(
          `UPDATE users
           SET full_name = 'Anonim Kullanıcı (KVKK)',
               email = ?,
               phone = ?,
               password_hash = 'ANONYMIZED',
               status = 'SUSPENDED',
               email_verified = 0,
               phone_verified = 0,
               updated_at = ?
           WHERE id = ?`
        ).run(`deleted_${anonSuffix}@anon.local`, `+90000${anonSuffix.slice(0, 7)}`, now, actor.id);

        if (actor.role === 'DRIVER') {
          db.prepare('UPDATE driver_profiles SET is_online = 0, updated_at = ? WHERE user_id = ?').run(now, actor.id);
        }

        db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, actor.id);

        db.prepare(
          `INSERT INTO security_audit_logs (id, user_id, user_role, event_type, resource_type, resource_id, reason, ip_address, user_agent, created_at)
           VALUES (?, ?, ?, 'KVKK_ACCOUNT_ANONYMIZED', 'USER', ?, ?, ?, ?, ?)`
        ).run(
          `sec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          actor.id,
          actor.role,
          actor.id,
          `KVKK m.7 self-service anonymization at ${now}`,
          req.reqMeta.ipAddress,
          req.reqMeta.userAgent,
          now
        );

        logAuditEvent(db, {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'KVKK_ACCOUNT_ANONYMIZED',
          entityType: 'USER',
          entityId: actor.id,
          metadata: { anonymizedAt: now },
          ipAddress: req.reqMeta.ipAddress,
        });

        db.exec('COMMIT');
      } catch (innerErr) {
        db.exec('ROLLBACK');
        throw innerErr;
      }

      res.clearCookie('ua_session');
      res.json({
        ok: true,
        anonymizedAt: now,
        message: 'Hesabınız KVKK m.7 kapsamında anonimleştirildi ve tüm oturumlarınız kapatıldı.',
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', requireAuth, (req, res) => {
    if (req.rawSessionToken) {
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?').run(
        new Date().toISOString(),
        sha256(req.rawSessionToken)
      );
    }
    res.clearCookie('ua_session');
    res.json({ ok: true });
  });

  return router;
}
