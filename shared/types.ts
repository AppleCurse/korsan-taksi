export type UserRole = 'PASSENGER' | 'DRIVER' | 'ADMIN';

export type VehicleCategory = 'TAXI' | 'PRIVATE_TRANSFER';

export type DriverVerificationStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';

export type RideStatus =
  | 'OPEN'
  | 'MATCHED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED';

export type ApplicationStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'WITHDRAWN';

export interface UserPublic {
  id: string;
  role: UserRole;
  fullName: string;
  email: string;
  phone: string;
  emailVerified: boolean;
  phoneVerified: boolean;
  rating: number;
  ratingCount: number;
  completedTrips: number;
  isSuspended: boolean;
  createdAt: string;
}

export interface DriverProfile {
  userId: string;
  category: VehicleCategory;
  vehicleMake: string;
  vehicleModel: string;
  vehicleYear: number;
  vehiclePlate: string;
  vehicleColor: string;
  seatCapacity: number;
  licenseNumber: string;
  identityDocUrl: string;
  driverLicenseDocUrl: string;
  vehicleRegistrationDocUrl: string;
  insuranceDocUrl: string;
  transportPermitDocUrl: string;
  verificationStatus: DriverVerificationStatus;
  rejectionReason?: string | null;
  isOnline: boolean;
  currentRegion: string;
  verifiedAt?: string | null;
}

export interface AuthResponse {
  token: string;
  user: UserPublic;
  driverProfile?: DriverProfile | null;
}

/**
 * STRICT PRE-MATCH ANONYMIZED RIDE VIEW FOR LIVE POOL
 * Never contains passengerName, passengerPhone, pickupAddress, dropoffAddress, exactPrice, or passengerNotes.
 */
export interface AnonymizedPoolRide {
  id: string;
  pickupRegion: string;
  dropoffRegion: string;
  category: VehicleCategory;
  passengerCount: number;
  luggageCount: number;
  vehicleRequirements: string;
  requestedTimeLabel: string;
  scheduledFor?: string | null;
  estimatedDistanceKm: number;
  estimatedPriceMin: number;
  estimatedPriceMax: number;
  estimatedDriverEarningMin: number;
  estimatedDriverEarningMax: number;
  status: RideStatus;
  applicationCount: number;
  hasApplied: boolean;
  myApplicationStatus?: ApplicationStatus | null;
  createdAt: string;
  expiresAt: string;
}

/**
 * FULL RIDE DETAILS (Only visible to ride owner passenger, matched driver, or ADMIN)
 */
export interface FullRideDetails {
  id: string;
  passengerId: string;
  passengerName: string;
  passengerPhone: string;
  pickupRegion: string;
  pickupAddress: string;
  dropoffRegion: string;
  dropoffAddress: string;
  category: VehicleCategory;
  passengerCount: number;
  luggageCount: number;
  vehicleRequirements: string;
  passengerNotes: string;
  requestedTimeLabel: string;
  scheduledFor?: string | null;
  estimatedDistanceKm: number;
  exactPrice: number;
  commissionRate: number;
  platformCommission: number;
  driverNetEarning: number;
  paymentMethod: 'CARD' | 'CASH';
  paymentStatus: 'PENDING' | 'PAID' | 'REFUNDED';
  status: RideStatus;
  matchedDriverId?: string | null;
  matchedDriver?: {
    id: string;
    fullName: string;
    phone: string;
    rating: number;
    completedTrips: number;
    category: VehicleCategory;
    vehicleMake: string;
    vehicleModel: string;
    vehicleYear: number;
    vehiclePlate: string;
    vehicleColor: string;
  } | null;
  applicationCount: number;
  createdAt: string;
  matchedAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  expiresAt: string;
}

export interface RideApplicationView {
  id: string;
  rideId: string;
  driverId: string;
  driverName: string;
  driverRating: number;
  driverCompletedTrips: number;
  category: VehicleCategory;
  vehicleMake: string;
  vehicleModel: string;
  vehicleYear: number;
  vehicleColor: string;
  vehiclePlateMasked: string;
  isVerified: boolean;
  etaMinutes: number;
  note: string;
  status: ApplicationStatus;
  createdAt: string;
}

export interface FinancialTransaction {
  id: string;
  rideId: string;
  driverId: string;
  passengerId: string;
  type: 'RIDE_PAYMENT' | 'PLATFORM_COMMISSION' | 'DRIVER_PAYOUT' | 'REFUND';
  amount: number;
  description: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  targetType: string;
  targetId: string;
  metadata: string;
  createdAt: string;
}

export interface AdminOverviewStats {
  totalPassengers: number;
  totalDrivers: number;
  approvedDrivers: number;
  pendingDriverApprovals: number;
  onlineDrivers: number;
  openRides: number;
  activeRides: number;
  completedRides: number;
  cancelledRides: number;
  totalGrossVolume: number;
  totalPlatformCommission: number;
  totalDriverPayouts: number;
  commissionRateTaxi: number;
  commissionRateTransfer: number;
  regionalStats: Array<{
    region: string;
    onlineDrivers: number;
    openRides: number;
    activeRides: number;
  }>;
}

export type TicketStatus = 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'REJECTED';

export interface SupportTicket {
  id: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  rideId?: string | null;
  category: 'PAYMENT' | 'SAFETY' | 'BEHAVIOR' | 'TECHNICAL' | 'OTHER';
  subject: string;
  description: string;
  status: TicketStatus;
  adminResolution?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface DriverLocationUpdate {
  rideId: string;
  driverId: string;
  lat: number;
  lng: number;
  heading?: number;
  updatedAt: string;
}

export type WsServerEvent =
  | { type: 'CONNECTED'; payload: { userId: string; role: UserRole } }
  | { type: 'POOL_RIDE_ADDED'; payload: AnonymizedPoolRide }
  | { type: 'POOL_RIDE_UPDATED'; payload: { rideId: string; applicationCount: number; status: RideStatus } }
  | { type: 'POOL_RIDE_REMOVED'; payload: { rideId: string; reason: string } }
  | { type: 'APPLICATION_RECEIVED'; payload: RideApplicationView }
  | { type: 'APPLICATION_ACCEPTED'; payload: { rideId: string; ride: FullRideDetails } }
  | { type: 'APPLICATION_REJECTED'; payload: { rideId: string } }
  | { type: 'RIDE_STATUS_CHANGED'; payload: { rideId: string; status: RideStatus; ride?: FullRideDetails } }
  | { type: 'DRIVER_LOCATION_UPDATED'; payload: DriverLocationUpdate }
  | { type: 'TICKET_UPDATED'; payload: SupportTicket };

export const ISTANBUL_REGIONS = [
  'Kadıköy',
  'Beşiktaş',
  'Şişli',
  'Üsküdar',
  'Ataşehir',
  'Taksim / Beyoğlu',
  'Bakırköy',
  'Sarıyer',
  'Levent / Maslak',
  'İstanbul Havalimanı (IST)',
  'Sabiha Gökçen Havalimanı (SAW)',
] as const;

export const ISTANBUL_COORDS: Record<string, { lat: number; lng: number }> = {
  'Kadıköy': { lat: 40.9904, lng: 29.0292 },
  'Beşiktaş': { lat: 41.0422, lng: 29.0067 },
  'Şişli': { lat: 41.0602, lng: 28.9877 },
  'Üsküdar': { lat: 41.0234, lng: 29.0152 },
  'Ataşehir': { lat: 40.9923, lng: 29.1244 },
  'Taksim / Beyoğlu': { lat: 41.0370, lng: 28.9850 },
  'Bakırköy': { lat: 40.9808, lng: 28.8772 },
  'Sarıyer': { lat: 41.1669, lng: 29.0572 },
  'Levent / Maslak': { lat: 41.0824, lng: 29.0113 },
  'İstanbul Havalimanı (IST)': { lat: 41.2753, lng: 28.7519 },
  'Sabiha Gökçen Havalimanı (SAW)': { lat: 40.8986, lng: 29.3092 },
};

