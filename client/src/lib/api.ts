import { useEffect, useRef, useState } from 'react';
import type {
  AdminOverviewStats,
  AnonymizedPoolRide,
  AuditLogEntry,
  AuthResponse,
  DriverLocationUpdate,
  DriverProfile,
  DriverVerificationStatus,
  FinancialTransaction,
  FullRideDetails,
  RideApplicationView,
  SupportTicket,
  TicketStatus,
  UserPublic,
  UserRole,
  VehicleCategory,
  WsServerEvent,
} from '../../../shared/types';

const TOKEN_KEY = 'rota_jwt_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearStoredToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    const errObj = data as { error?: string; message?: string } | null;
    const msg =
      errObj?.error ||
      errObj?.message ||
      `Sunucu hatası (${res.status})`;
    throw new ApiError(msg, res.status);
  }

  return data as T;
}

export interface RegisterPayload {
  role: UserRole;
  fullName: string;
  email: string;
  phone: string;
  password: string;
  // Driver-specific fields
  category?: VehicleCategory;
  vehicleMake?: string;
  vehicleModel?: string;
  vehicleYear?: number;
  vehiclePlate?: string;
  vehicleColor?: string;
  seatCapacity?: number;
  licenseNumber?: string;
  identityDocUrl?: string;
  driverLicenseDocUrl?: string;
  vehicleRegistrationDocUrl?: string;
  insuranceDocUrl?: string;
  transportPermitDocUrl?: string;
  currentRegion?: string;
}

export const authApi = {
  login: (email: string, password: string) =>
    apiFetch<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  register: (payload: RegisterPayload) =>
    apiFetch<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  me: () =>
    apiFetch<{ user: UserPublic; driverProfile?: DriverProfile | null }>(
      '/api/auth/me'
    ),

  verifyContact: async (type: 'email' | 'phone' | 'both') => {
    if (type === 'both') {
      await apiFetch<{ user: UserPublic }>('/api/auth/verify-contact', {
        method: 'POST',
        body: JSON.stringify({ type: 'EMAIL' }),
      });
      return apiFetch<{ user: UserPublic }>('/api/auth/verify-contact', {
        method: 'POST',
        body: JSON.stringify({ type: 'PHONE' }),
      });
    }
    return apiFetch<{ user: UserPublic }>('/api/auth/verify-contact', {
      method: 'POST',
      body: JSON.stringify({ type: type.toUpperCase() }),
    });
  },
};

export interface CreateRidePayload {
  pickupRegion: string;
  pickupAddress: string;
  dropoffRegion: string;
  dropoffAddress: string;
  category: VehicleCategory;
  passengerCount: number;
  luggageCount: number;
  vehicleRequirements?: string;
  passengerNotes?: string;
  requestedTimeLabel?: string;
  paymentMethod: 'CARD' | 'CASH';
}

export const passengerApi = {
  createRide: (payload: CreateRidePayload) =>
    apiFetch<{ ride: FullRideDetails }>('/api/rides', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getMyRides: () => apiFetch<{ rides: FullRideDetails[] }>('/api/rides/my'),

  getRideApplications: (rideId: string) =>
    apiFetch<{ applications: RideApplicationView[] }>(
      `/api/rides/${rideId}/applications`
    ),

  selectDriver: (rideId: string, applicationId: string) =>
    apiFetch<{ ride: FullRideDetails }>(
      `/api/rides/${rideId}/select-driver`,
      {
        method: 'POST',
        body: JSON.stringify({ applicationId }),
      }
    ),

  cancelRide: (rideId: string, reason?: string) =>
    apiFetch<{ ride: FullRideDetails }>(`/api/rides/${rideId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  completeRide: (rideId: string) =>
    apiFetch<{ ride: FullRideDetails }>(`/api/rides/${rideId}/complete`, {
      method: 'POST',
    }),

  rateRide: (rideId: string, rating: number, comment?: string) =>
    apiFetch<{ ok: boolean }>(`/api/rides/${rideId}/rate`, {
      method: 'POST',
      body: JSON.stringify({ score: rating, comment }),
    }),
};

export interface DriverApplicationWithRide extends RideApplicationView {
  rideStatus?: string;
  pickupRegion?: string;
  dropoffRegion?: string;
}

export const driverApi = {
  getPool: (params?: { region?: string; category?: string }) => {
    const qs = new URLSearchParams();
    if (params?.region) qs.set('region', params.region);
    if (params?.category) qs.set('category', params.category);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ rides: AnonymizedPoolRide[] }>(`/api/pool${suffix}`);
  },

  applyToRide: (rideId: string, etaMinutes: number, note?: string) =>
    apiFetch<{ application: RideApplicationView }>(
      `/api/rides/${rideId}/apply`,
      {
        method: 'POST',
        body: JSON.stringify({ etaMinutes, note: note || '' }),
      }
    ),

  getMyRides: () =>
    apiFetch<{ rides: FullRideDetails[] }>('/api/rides/my'),

  getMyApplications: () =>
    apiFetch<{ applications: DriverApplicationWithRide[] }>(
      '/api/driver/applications'
    ),

  toggleOnline: (isOnline: boolean) =>
    apiFetch<{ driverProfile: DriverProfile }>('/api/driver/status', {
      method: 'POST',
      body: JSON.stringify({ isOnline }),
    }),

  updateRegion: (currentRegion: string) =>
    apiFetch<{ driverProfile: DriverProfile }>('/api/driver/status', {
      method: 'POST',
      body: JSON.stringify({ currentRegion }),
    }),

  updateProfile: (payload: Partial<DriverProfile>) =>
    apiFetch<{ driverProfile: DriverProfile }>('/api/driver/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  startRide: (rideId: string) =>
    apiFetch<{ ride: FullRideDetails }>(`/api/rides/${rideId}/start`, {
      method: 'POST',
    }),

  completeRide: (rideId: string) =>
    apiFetch<{ ride: FullRideDetails }>(`/api/rides/${rideId}/complete`, {
      method: 'POST',
    }),

  cancelRide: (rideId: string, reason?: string) =>
    apiFetch<{ ride: FullRideDetails }>(`/api/rides/${rideId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  getEarnings: async () => {
    const res = await apiFetch<{
      totalGross: number;
      totalCommission: number;
      totalNet: number;
      transactions: FinancialTransaction[];
    }>('/api/driver/earnings');
    return {
      totalEarnings: res.totalNet ?? 0,
      completedCount: res.transactions.filter((t) => t.type === 'DRIVER_PAYOUT').length,
      transactions: res.transactions,
    };
  },

  sendLocation: (rideId: string, lat: number, lng: number, heading?: number) =>
    apiFetch<{ ok: boolean; location?: DriverLocationUpdate }>(
      '/api/driver/location',
      {
        method: 'POST',
        body: JSON.stringify({ rideId, lat, lng, heading }),
      }
    ),

  uploadDocument: (
    docType:
      | 'identity'
      | 'driverLicense'
      | 'vehicleRegistration'
      | 'insurance'
      | 'transportPermit',
    fileName: string,
    mimeType: string,
    contentBase64: string
  ) =>
    apiFetch<{ driverProfile: DriverProfile; url?: string }>(
      '/api/driver/documents/upload',
      {
        method: 'POST',
        body: JSON.stringify({ docType, fileName, mimeType, contentBase64 }),
      }
    ),
};

export interface AdminDriverItem {
  user: UserPublic;
  profile: DriverProfile;
}

export const adminApi = {
  getOverview: async () => {
    const stats = await apiFetch<AdminOverviewStats>('/api/admin/overview');
    return { stats };
  },

  getDrivers: () =>
    apiFetch<{ drivers: AdminDriverItem[] }>('/api/admin/drivers'),

  verifyDriver: (
    userId: string,
    status: DriverVerificationStatus,
    rejectionReason?: string
  ) =>
    apiFetch<{ driverProfile: DriverProfile }>(
      `/api/admin/drivers/${userId}/verify`,
      {
        method: 'POST',
        body: JSON.stringify({ status, rejectionReason }),
      }
    ),

  getAllRides: () =>
    apiFetch<{ rides: FullRideDetails[] }>('/api/admin/rides'),

  getLedger: () =>
    apiFetch<{ transactions: FinancialTransaction[] }>('/api/admin/transactions'),

  updateCommission: (commissionRateTaxi: number, commissionRateTransfer: number) =>
    apiFetch<{ commissionRateTaxi: number; commissionRateTransfer: number }>(
      '/api/admin/settings',
      {
        method: 'PUT',
        body: JSON.stringify({ commissionRateTaxi, commissionRateTransfer }),
      }
    ),

  getAuditLogs: () =>
    apiFetch<{ logs: AuditLogEntry[] }>('/api/admin/audit-logs'),

  refundRide: (rideId: string, reason: string) =>
    apiFetch<{ ride: FullRideDetails }>(`/api/admin/rides/${rideId}/refund`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
};

export interface CreateTicketPayload {
  category: SupportTicket['category'];
  rideId?: string;
  subject: string;
  description: string;
}

export const ticketApi = {
  create: (payload: CreateTicketPayload) =>
    apiFetch<{ ticket: SupportTicket }>('/api/tickets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getMyTickets: () =>
    apiFetch<{ tickets: SupportTicket[] }>('/api/tickets/my'),

  adminGetAll: () =>
    apiFetch<{ tickets: SupportTicket[] }>('/api/admin/tickets'),

  adminResolve: (
    id: string,
    status: TicketStatus,
    adminResolution: string
  ) =>
    apiFetch<{ ticket: SupportTicket }>(`/api/admin/tickets/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ status, adminResolution }),
    }),
};

export type WsConnectionState = 'connected' | 'connecting' | 'disconnected';

export function useWebSocket(
  token: string | null,
  onEvent: (event: WsServerEvent) => void
): WsConnectionState {
  const [state, setState] = useState<WsConnectionState>('disconnected');
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!token) {
      setState('disconnected');
      return;
    }

    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;
    let closedByUser = false;

    const connect = () => {
      if (closedByUser) return;
      setState('connecting');
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        attempt = 0;
        setState('connected');
      };

      ws.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data) as WsServerEvent;
          onEventRef.current(parsed);
        } catch {
          // ignore malformed ws frame
        }
      };

      ws.onclose = () => {
        if (closedByUser) {
          setState('disconnected');
          return;
        }
        setState('disconnected');
        const delay = Math.min(10000, 1000 * Math.pow(1.5, attempt));
        attempt += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      closedByUser = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      ws?.close();
    };
  }, [token]);

  return state;
}
