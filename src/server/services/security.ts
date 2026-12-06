import crypto from 'node:crypto';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function createId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export function sha256(value: string | Buffer): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function generateNumericCode(digits = 6): string {
  const max = 10 ** digits;
  const min = 10 ** (digits - 1);
  return String(crypto.randomInt(min, max));
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

/**
 * Prevents contact information leakage or off-platform bypass in pre-match cover notes.
 * Rejects phone numbers, email addresses, or external links before a match is confirmed.
 */
export function validateSafePreMatchNote(note: string): string {
  const trimmed = note.trim();
  if (!trimmed) return '';

  const emailPattern = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
  const urlPattern = /(https?:\/\/|www\.|\.com\b|\.net\b|\.org\b|wa\.me|t\.me)/i;
  const digitsOnly = trimmed.replace(/\D/g, '');

  if (emailPattern.test(trimmed)) {
    throw new AppError(
      400,
      'CONTACT_LEAK_BLOCKED',
      'Eşleşme öncesinde başvuru notunda e-posta adresi paylaşılamaz.'
    );
  }
  if (urlPattern.test(trimmed)) {
    throw new AppError(
      400,
      'CONTACT_LEAK_BLOCKED',
      'Eşleşme öncesinde başvuru notunda harici bağlantı paylaşılamaz.'
    );
  }
  if (digitsOnly.length >= 7) {
    throw new AppError(
      400,
      'CONTACT_LEAK_BLOCKED',
      'Eşleşme öncesinde başvuru notunda telefon numarası veya iletişim numarası paylaşılamaz.'
    );
  }

  return trimmed;
}

export function maskPlateBeforeMatch(plate: string): string {
  const clean = plate.trim().toUpperCase();
  if (clean.length <= 4) return '34 *** **';
  const prefix = clean.slice(0, 2);
  const lastTwo = clean.slice(-2);
  return `${prefix} *** ${lastTwo}`;
}

export function maskDriverNameBeforeMatch(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

export function maskIban(iban: string): string {
  const clean = iban.replace(/\s+/g, '');
  if (clean.length < 10) return 'TR** **** ****';
  return `${clean.slice(0, 4)} **** **** **** ${clean.slice(-4)}`;
}

/**
 * Validates uploaded driver compliance document using binary magic bytes
 * (never trusting client-supplied Content-Type or filename extension alone).
 */
export function validateUploadedDocumentBuffer(
  buffer: Buffer,
  originalName: string
): { detectedMime: string; safeExtension: string } {
  if (!buffer || buffer.length < 8) {
    throw new AppError(400, 'INVALID_DOCUMENT_FILE', 'Yüklenen belge dosyası boş veya geçersiz.');
  }
  if (buffer.length > 5 * 1024 * 1024) {
    throw new AppError(400, 'FILE_TOO_LARGE', 'Belge boyutu en fazla 5 MB olabilir.');
  }

  // PDF: %PDF-
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return { detectedMime: 'application/pdf', safeExtension: '.pdf' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { detectedMime: 'image/png', safeExtension: '.png' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { detectedMime: 'image/jpeg', safeExtension: '.jpg' };
  }

  throw new AppError(
    400,
    'UNSUPPORTED_DOCUMENT_FORMAT',
    `Güvenlik kontrolü reddedildi (${originalName}): Yalnızca gerçek PDF, PNG veya JPEG belgeleri yüklenebilir.`
  );
}
