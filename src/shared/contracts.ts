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
    | 'driver:document_reviewed'
    | 'admin:alert';
  timestamp: string;
  data: T;
}
