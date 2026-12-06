import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../../shared/types.js';

const JWT_SECRET = process.env.JWT_SECRET || 'rota-istanbul-secret-key-2026';

export interface AuthTokenPayload {
  userId: string;
  role: UserRole;
}

export interface AuthRequest extends Request {
  user?: {
    id: string;
    role: UserRole;
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function signToken(payload: AuthTokenPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' });
}

export function verifyToken(token: string): AuthTokenPayload | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as AuthTokenPayload;
    if (!decoded || !decoded.userId || !decoded.role) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function requireAuth(db: DatabaseSync) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Yetkilendirme başlığı eksik veya geçersiz.' });
      return;
    }

    const token = authHeader.slice(7).trim();
    const payload = verifyToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Geçersiz veya süresi dolmuş oturum.' });
      return;
    }

    const row = db
      .prepare('SELECT id, role, is_suspended FROM users WHERE id = ?')
      .get(payload.userId) as { id: string; role: UserRole; is_suspended: number } | undefined;

    if (!row) {
      res.status(401).json({ error: 'Kullanıcı bulunamadı.' });
      return;
    }

    if (row.is_suspended === 1) {
      res.status(403).json({ error: 'Hesabınız askıya alınmıştır.' });
      return;
    }

    req.user = { id: row.id, role: row.role };
    next();
  };
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Oturum açmanız gerekiyor.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Bu işlem için yetkiniz bulunmuyor.' });
      return;
    }
    next();
  };
}
