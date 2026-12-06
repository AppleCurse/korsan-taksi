import { z } from 'zod';

export const USER_ROLES = ['PASSENGER', 'DRIVER', 'ADMIN'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ACCOUNT_STATUSES = ['ACTIVE', 'SUSPENDED', 'PENDING_VERIFICATION'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const VEHICLE_CATEGORIES = ['STANDART', 'KONFOR', 'VIP_MINIVAN', 'ENGELSIZ'] as const;
export type VehicleCategory = (typeof VEHICLE_CATEGORIES)[number];

export const DOCUMENT_TYPES = [
  'KIMLIK',
  'EHLIYET',
  'RUHSAT',
  'SIGORTA',
  'YETKI_BELGESI',
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const TRIP_STATUSES = [
  'OPEN',
  'MATCHED',
  'DRIVER_EN_ROUTE',
  'DRIVER_ARRIVED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED',
] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];

export const APPLICATION_STATUSES = [
  'PENDING',
  'ACCEPTED',
  'NOT_SELECTED',
  'WITHDRAWN',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const PAYMENT_STATUSES = [
  'AUTHORIZED',
  'CAPTURED',
  'REFUNDED',
  'PARTIAL_REFUNDED',
  'FAILED',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYOUT_STATUSES = ['PENDING', 'PAID', 'HELD'] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export const TICKET_STATUSES = ['OPEN', 'IN_REVIEW', 'RESOLVED'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const ISTANBUL_REGIONS = [
  'Kadıköy / Moda',
  'Üsküdar / Altunizade',
  'Ataşehir / Finans Merkezi',
  'Pendik / Sabiha Gökçen Havalimanı',
  'Beşiktaş / Levent',
  'Şişli / Mecidiyeköy',
  'Beyoğlu / Taksim',
  'Sarıyer / Maslak',
  'Bakırköy / Yeşilköy',
  'Arnavutköy / İstanbul Havalimanı',
  'Fatih / Tarihi Yarımada',
  'Başakşehir / İkitelli',
] as const;

export interface RegionCoordInfo {
  lat: number;
  lng: number;
  side: 'ANADOLU' | 'AVRUPA';
  shortLabel: string;
}

export const ISTANBUL_REGION_COORDS: Record<string, RegionCoordInfo> = {
  'Kadıköy / Moda': { lat: 40.9862, lng: 29.0287, side: 'ANADOLU', shortLabel: 'Kadıköy' },
  'Üsküdar / Altunizade': { lat: 41.0226, lng: 29.0389, side: 'ANADOLU', shortLabel: 'Üsküdar' },
  'Ataşehir / Finans Merkezi': { lat: 40.9923, lng: 29.1135, side: 'ANADOLU', shortLabel: 'Ataşehir' },
  'Pendik / Sabiha Gökçen Havalimanı': { lat: 40.8986, lng: 29.3092, side: 'ANADOLU', shortLabel: 'SAW Havalimanı' },
  'Beşiktaş / Levent': { lat: 41.0631, lng: 29.0128, side: 'AVRUPA', shortLabel: 'Beşiktaş' },
  'Şişli / Mecidiyeköy': { lat: 41.0647, lng: 28.9918, side: 'AVRUPA', shortLabel: 'Şişli' },
  'Beyoğlu / Taksim': { lat: 41.0369, lng: 28.985, side: 'AVRUPA', shortLabel: 'Taksim' },
  'Sarıyer / Maslak': { lat: 41.1126, lng: 29.0214, side: 'AVRUPA', shortLabel: 'Maslak' },
  'Bakırköy / Yeşilköy': { lat: 40.9792, lng: 28.8517, side: 'AVRUPA', shortLabel: 'Bakırköy' },
  'Arnavutköy / İstanbul Havalimanı': { lat: 41.2599, lng: 28.7427, side: 'AVRUPA', shortLabel: 'İST Havalimanı' },
  'Fatih / Tarihi Yarımada': { lat: 41.0122, lng: 28.955, side: 'AVRUPA', shortLabel: 'Fatih' },
  'Başakşehir / İkitelli': { lat: 41.0931, lng: 28.802, side: 'AVRUPA', shortLabel: 'Başakşehir' },
};

export function estimateZoneRouteMetrics(
  pickupRegion: string,
  dropoffRegion: string,
  category: VehicleCategory = 'STANDART'
): {
  distanceKm: number;
  estimatedDurationMin: number;
  suggestedMinTry: number;
  suggestedMaxTry: number;
  crossesBosphorus: boolean;
} {
  const from = ISTANBUL_REGION_COORDS[pickupRegion];
  const to = ISTANBUL_REGION_COORDS[dropoffRegion];
  if (!from || !to) {
    return {
      distanceKm: 15,
      estimatedDurationMin: 26,
      suggestedMinTry: 420,
      suggestedMaxTry: 580,
      crossesBosphorus: false,
    };
  }
  if (pickupRegion === dropoffRegion) {
    const mult = category === 'VIP_MINIVAN' ? 1.65 : category === 'KONFOR' ? 1.25 : category === 'ENGELSIZ' ? 1.3 : 1;
    return {
      distanceKm: 5,
      estimatedDurationMin: 14,
      suggestedMinTry: Math.round(220 * mult),
      suggestedMaxTry: Math.round(320 * mult),
      crossesBosphorus: false,
    };
  }

  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(to.lat - from.lat);
  const dLng = toRad(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const straightKm = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const crossesBosphorus = from.side !== to.side;
  const roadKm = Math.max(4, Math.round(straightKm * 1.35 + (crossesBosphorus ? 3.5 : 0)));
  const estimatedDurationMin = Math.max(12, Math.round(roadKm * 1.75 + (crossesBosphorus ? 8 : 4)));

  const catMultiplier =
    category === 'VIP_MINIVAN' ? 1.65 : category === 'KONFOR' ? 1.25 : category === 'ENGELSIZ' ? 1.3 : 1.0;
  const baseFare = (120 + roadKm * 24 + (crossesBosphorus ? 85 : 0)) * catMultiplier;

  return {
    distanceKm: roadKm,
    estimatedDurationMin,
    suggestedMinTry: Math.round(baseFare * 0.9),
    suggestedMaxTry: Math.round(baseFare * 1.15),
    crossesBosphorus,
  };
}

export const VEHICLE_REQUIREMENT_OPTIONS = [
  'Çocuk Koltuğu',
  'Geniş Bagaj',
  'Evcil Hayvan Uyumu',
  'Engelsiz Erişim Rampası',
  'Ücretsiz Wi-Fi / Şarj',
  'Yabancı Dil Bilen Sürücü',
] as const;

// ---- Zod Request Schemas ----

export const RegisterSchema = z.object({
  role: z.enum(['PASSENGER', 'DRIVER']),
  fullName: z.string().min(3, 'Ad soyad en az 3 karakter olmalıdır').max(100),
  email: z.string().email('Geçerli bir e-posta adresi giriniz').transform((v) => v.toLowerCase().trim()),
  phone: z
    .string()
    .regex(/^\+?[0-9]{10,14}$/, 'Geçerli bir telefon numarası giriniz (ör. +905551234567)'),
  password: z
    .string()
    .min(8, 'Şifre en az 8 karakter olmalıdır')
    .max(128),
  kvkkConsent: z.literal(true, {
    errorMap: () => ({ message: 'KVKK Aydınlatma Metni onayı zorunludur' }),
  }),
});

export const VerifyContactSchema = z.object({
  email: z.string().email().transform((v) => v.toLowerCase().trim()),
  code: z.string().length(6, 'Doğrulama kodu 6 haneli olmalıdır'),
});

export const LoginSchema = z.object({
  email: z.string().email().transform((v) => v.toLowerCase().trim()),
  password: z.string().min(1),
});

export const ForgotPasswordSchema = z.object({
  email: z.string().email().transform((v) => v.toLowerCase().trim()),
});

export const ResetPasswordSchema = z.object({
  email: z.string().email().transform((v) => v.toLowerCase().trim()),
  token: z.string().min(6),
  newPassword: z.string().min(8).max(128),
});

export const VehicleUpsertSchema = z.object({
  brand: z.string().min(2).max(50),
  model: z.string().min(1).max(50),
  year: z.number().int().min(2012).max(2027),
  plateNumber: z
    .string()
    .min(5)
    .max(15)
    .transform((v) => v.toUpperCase().replace(/\s+/g, ' ').trim()),
  color: z.string().min(2).max(30),
  category: z.enum(VEHICLE_CATEGORIES),
  seatCapacity: z.number().int().min(1).max(16),
  luggageCapacity: z.number().int().min(0).max(16),
  features: z.array(z.string()).max(10).default([]),
});

export const DriverAvailabilitySchema = z.object({
  isOnline: z.boolean(),
  currentRegion: z.string().min(2).max(100).optional(),
});

export const CreateTripRequestSchema = z.object({
  pickupRegion: z.string().min(3).max(100),
  dropoffRegion: z.string().min(3).max(100),
  pickupExactAddress: z.string().min(8, 'Açık kalkış adresi en az 8 karakter olmalıdır').max(300),
  dropoffExactAddress: z.string().min(8, 'Açık varış adresi en az 8 karakter olmalıdır').max(300),
  pickupLat: z.number().min(-90).max(90).optional(),
  pickupLng: z.number().min(-180).max(180).optional(),
  dropoffLat: z.number().min(-90).max(90).optional(),
  dropoffLng: z.number().min(-180).max(180).optional(),
  scheduledAt: z.string().datetime({ offset: true }).or(z.string().min(10)),
  isImmediate: z.boolean().default(true),
  passengerCount: z.number().int().min(1).max(14),
  luggageCount: z.number().int().min(0).max(14).default(0),
  vehicleCategory: z.enum(VEHICLE_CATEGORIES),
  vehicleRequirements: z.array(z.string()).max(10).default([]),
  estimatedDistanceKm: z.number().min(1).max(1000).default(15),
  passengerOfferTry: z.number().min(50).max(100000).optional(),
  privateNotes: z.string().max(500).optional().default(''),
  expiresInMinutes: z.number().int().min(5).max(1440).default(30),
});

export const CreateApplicationSchema = z.object({
  proposedPriceTry: z.number().min(50, 'Teklif en az 50 TL olmalıdır').max(100000),
  etaMinutes: z.number().int().min(1).max(180),
  coverNote: z.string().max(240).optional().default(''),
});

export const SelectDriverSchema = z.object({
  applicationId: z.string().min(1),
  paymentMethodToken: z.string().min(3).default('pm_test_card_visa_4242'),
});

export const UpdateTripStatusSchema = z.object({
  nextStatus: z.enum(['DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'COMPLETED']),
  boardingPin: z.string().optional(),
});

export const CancelTripSchema = z.object({
  reason: z.string().min(3).max(300),
  reopenPool: z.boolean().optional().default(true),
});

export const CreateReviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(500).optional().default(''),
});

export const CreateTicketSchema = z.object({
  tripRequestId: z.string().optional(),
  category: z.enum(['GUVENLIK', 'ODEME', 'SURUCU_DAVRANISI', 'YOLCU_DAVRANISI', 'TEKNIK', 'DIGER']),
  subject: z.string().min(4).max(140),
  description: z.string().min(10).max(1500),
});

export const AdminReviewDocumentSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  rejectionReason: z.string().max(300).optional().default(''),
});

export const AdminCommissionUpdateSchema = z.object({
  commissionRateBps: z.number().int().min(100).max(4000), // 1% to 40%
  cancellationFeeTry: z.number().min(0).max(1000),
});

export const SendMatchMessageSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'Mesaj boş olamaz')
    .max(400, 'Mesaj en fazla 400 karakter olabilir'),
});

export const UpdateTelemetrySchema = z.object({
  progressPct: z.number().min(0).max(100),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  speedKmh: z.number().min(0).max(200).optional().default(45),
  statusNote: z.string().max(140).optional().default(''),
});

export const CreateSosAlertSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(4, 'Lütfen acil durum/güvenlik bildirim nedenini kısaca belirtin')
    .max(500),
  severity: z.enum(['HIGH', 'CRITICAL']).default('CRITICAL'),
});

export const ResolveSosAlertSchema = z.object({
  status: z.enum(['ACKNOWLEDGED', 'RESOLVED']),
  resolutionNotes: z.string().max(500).optional().default(''),
});

// ---- Response / DTO Interfaces ----

/**
 * PUBLIC / ANONYMIZED Trip representation safe for unmatched drivers in the Live Pool.
 * NEVER contains passenger name, phone, exact address, coordinates, private notes, or boarding PIN.
 */
export interface PublicPoolTripDTO {
  id: string;
  pickupRegion: string;
  dropoffRegion: string;
  scheduledAt: string;
  isImmediate: boolean;
  passengerCount: number;
  luggageCount: number;
  vehicleCategory: VehicleCategory;
  vehicleRequirements: string[];
  estimatedDistanceKm: number;
  passengerOfferTry: number | null;
  status: TripStatus;
  expiresAt: string;
  createdAt: string;
  applicationCount: number;
  myApplication?: {
    id: string;
    proposedPriceTry: number;
    etaMinutes: number;
    status: ApplicationStatus;
    coverNote: string;
  } | null;
}

/**
 * PRIVATE details unlocked strictly AFTER match confirmation and ONLY to authorized parties
 * (matched passenger, matched driver, or admin).
 */
export interface UnlockedTripPrivateDetailsDTO {
  tripRequestId: string;
  passengerFullName: string;
  passengerPhone: string;
  passengerRatingAvg: number;
  pickupExactAddress: string;
  dropoffExactAddress: string;
  pickupLat: number | null;
  pickupLng: number | null;
  dropoffLat: number | null;
  dropoffLng: number | null;
  privateNotes: string;
  boardingPin?: string; // Full PIN visible to passenger & admin; driver verifies by entering PIN
  driverFullName: string;
  driverPhone: string;
  driverPlateNumber: string;
  driverVehicleLabel: string;
}

export interface RealtimeEventPayload<T = unknown> {
  type:
    | 'connected'
    | 'pool:trip_created'
    | 'pool:trip_updated'
    | 'pool:trip_removed'
    | 'pool:trip_expired'
    | 'trip:application_created'
    | 'trip:application_withdrawn'
    | 'trip:matched'
    | 'trip:status_changed'
    | 'trip:cancelled'
    | 'trip:telemetry_updated'
    | 'match:message_created'
    | 'driver:document_reviewed'
    | 'ticket:updated'
    | 'admin:alert'
    | 'admin:sos_alert';
  timestamp: string;
  data: T;
}
