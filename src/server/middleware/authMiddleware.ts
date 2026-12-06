import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import type { SQLiteDB } from '../db/database.js';
import type { UserRole } from '../../shared/contracts.js';
import { AppError, sha256 } from '../services/security.js';
import { logSecurityEvent, type RequestActor, type RequestMeta } from '../services/privacyGuard.js';

declare global {
  namespace Express {
    interface Request {
      actor?: RequestActor;
      rawSessionToken?: string;
      reqMeta: RequestMeta;
    }
  }
}

export function attachRequestMeta(req: Request, _res: Response, next: NextFunction): void {
  const forwarded = req.headers['x-forwarded-for'];
  const ip =
    typeof forwarded === 'string'
      ? forwarded.split(',')[0].trim()
      : req.socket.remoteAddress ?? '127.0.0.1';
  req.reqMeta = {
    ipAddress: ip,
    userAgent: String(req.headers['user-agent'] ?? ''),
  };
  next();
}

export function extractSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieToken = req.cookies?.ua_session;
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

export function createAuthMiddleware(db: SQLiteDB) {
  return function requireAuth(req: Request, _res: Response, next: NextFunction): void {
    try {
      const rawToken = extractSessionToken(req);
      if (!rawToken) {
        throw new AppError(401, 'UNAUTHENTICATED', 'Oturum açmanız gerekiyor.');
      }

      const tokenHash = sha256(rawToken);
      const row = db
        .prepare(
          `SELECT s.id AS session_id, s.expires_at, s.revoked_at,
                  u.id, u.role, u.email, u.full_name, u.status
           FROM sessions s
           JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = ?`
        )
        .get(tokenHash) as Record<string, unknown> | undefined;

      if (!row || row.revoked_at || Date.parse(String(row.expires_at)) <= Date.now()) {
        throw new AppError(401, 'SESSION_INVALID', 'Oturum süresi dolmuş veya geçersiz.');
      }

      if (row.status === 'SUSPENDED') {
        logSecurityEvent(db, {
          userId: String(row.id),
          userRole: String(row.role),
          eventType: 'SUSPENDED_ACCOUNT_ACCESS_BLOCKED',
          resourceType: 'API',
          resourceId: req.originalUrl,
          reason: 'Askıya alınmış hesap ile işlem denemesi engellendi.',
          ipAddress: req.reqMeta.ipAddress,
          userAgent: req.reqMeta.userAgent,
        });
        throw new AppError(
          403,
          'ACCOUNT_SUSPENDED',
          'Hesabınız operasyon merkezi tarafından askıya alınmıştır.'
        );
      }

      req.actor = {
        id: String(row.id),
        role: String(row.role) as UserRole,
        email: String(row.email),
        fullName: String(row.full_name),
        status: String(row.status),
      };
      req.rawSessionToken = rawToken;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRoles(db: SQLiteDB, ...allowedRoles: UserRole[]) {
  return function roleGuard(req: Request, _res: Response, next: NextFunction): void {
    if (!req.actor) {
      next(new AppError(401, 'UNAUTHENTICATED', 'Oturum açmanız gerekiyor.'));
      return;
    }
    if (!allowedRoles.includes(req.actor.role)) {
      logSecurityEvent(db, {
        userId: req.actor.id,
        userRole: req.actor.role,
        eventType: 'ROLE_FORBIDDEN',
        resourceType: 'ENDPOINT',
        resourceId: `${req.method} ${req.originalUrl}`,
        reason: `Gerekli roller: ${allowedRoles.join(', ')}; mevcut rol: ${req.actor.role}`,
        ipAddress: req.reqMeta.ipAddress,
        userAgent: req.reqMeta.userAgent,
      });
      next(
        new AppError(
          403,
          'FORBIDDEN_ROLE',
          'Bu işlemi gerçekleştirmek için rol yetkiniz bulunmuyor.'
        )
      );
      return;
    }
    next();
  };
}

interface BucketEntry {
  timestamps: number[];
}

export class SlidingWindowRateLimiter {
  private buckets = new Map<string, BucketEntry>();

  public middleware(options: { bucketPrefix: string; windowMs: number; maxRequests: number }) {
    return (req: Request, res: Response, next: NextFunction): void => {
      if (process.env.DISABLE_RATE_LIMIT === 'true') {
        next();
        return;
      }
      const key = `${options.bucketPrefix}:${req.actor?.id ?? req.reqMeta.ipAddress}`;
      const now = Date.now();
      const cutoff = now - options.windowMs;
      const entry = this.buckets.get(key) ?? { timestamps: [] };
      entry.timestamps = entry.timestamps.filter((t) => t > cutoff);

      if (entry.timestamps.length >= options.maxRequests) {
        res.setHeader('Retry-After', String(Math.ceil(options.windowMs / 1000)));
        next(
          new AppError(
            429,
            'RATE_LIMIT_EXCEEDED',
            'Çok fazla istek gönderildi. Lütfen kısa bir süre bekleyip tekrar deneyin.'
          )
        );
        return;
      }

      entry.timestamps.push(now);
      this.buckets.set(key, entry);
      next();
    };
  }

  public reset(): void {
    this.buckets.clear();
  }
}

export const globalRateLimiter = new SlidingWindowRateLimiter();

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      ok: false,
      error: {
        code: err.code,
        message: err.message,
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    const firstIssue = err.issues[0];
    res.status(400).json({
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: firstIssue
          ? `${firstIssue.path.join('.') || 'Alan'}: ${firstIssue.message}`
          : 'Geçersiz istek verisi.',
        issues: err.issues,
      },
    });
    return;
  }

  // SQLite unique constraint violation mapping
  if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
    res.status(409).json({
      ok: false,
      error: {
        code: 'CONFLICT_DUPLICATE',
        message: 'Bu kayıt zaten mevcut veya eşzamanlı bir işlem tarafından kilitlendi.',
      },
    });
    return;
  }

  console.error('[UnhandledServerError]', err);
  res.status(500).json({
    ok: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Sunucu tarafında beklenmeyen bir hata oluştu.',
    },
  });
}
