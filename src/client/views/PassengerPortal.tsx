import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  MapPin,
  PlusCircle,
  Clock,
  Users,
  Briefcase,
  Lock,
  Star,
  CheckCircle2,
  ShieldCheck,
  Phone,
  Car,
  CreditCard,
  HelpCircle,
  LogOut,
  RefreshCw,
  Wifi,
  WifiOff,
  XCircle,
  KeyRound,
  ArrowUpDown,
  Download,
} from 'lucide-react';
import {
  ISTANBUL_REGIONS,
  VEHICLE_CATEGORIES,
  VEHICLE_REQUIREMENT_OPTIONS,
  estimateZoneRouteMetrics,
  type VehicleCategory,
} from '../../shared/contracts.js';
import { apiRequest } from '../lib/api.js';
import { useRealtime } from '../lib/useRealtime.js';
import { useToast } from '../components/ToastContext.js';
import { IstanbulRouteMap } from '../components/IstanbulRouteMap.js';
import { ActiveMatchWorkspace } from '../components/ActiveMatchWorkspace.js';
import type { AuthenticatedUser } from './AuthView.js';

interface PassengerTripItem {
  id: string;
  pickupRegion: string;
  dropoffRegion: string;
  pickupExactAddress: string;
  dropoffExactAddress: string;
  scheduledAt: string;
  isImmediate: boolean;
  passengerCount: number;
  luggageCount: number;
  vehicleCategory: string;
  vehicleRequirements: string[];
  estimatedDistanceKm: number;
  passengerOfferTry: number | null;
  privateNotes: string;
  status: string;
  expiresAt: string;
  createdAt: string;
  pendingApplicationCount: number;
  match: {
    id: string;
    agreedPriceTry: number;
    commissionAmountTry: number;
    driverNetAmountTry: number;
    boardingPin: string;
    driverFullName: string;
    driverPhone: string;
    driverRatingAvg: number;
    vehicleLabel: string;
    plateNumber: string;
    paymentStatus: string | null;
    paymentMethodMasked: string | null;
    paymentEnvironment: string;
    refundedAmountTry: number;
    cancellationFeeTry: number;
  } | null;
  myReview: { rating: number; comment: string } | null;
}

interface DriverApplicationOffer {
  id: string;
  driverId: string;
  driverDisplayName: string;
  ratingAvg: number;
  ratingCount: number;
  completedTrips: number;
  proposedPriceTry: number;
  etaMinutes: number;
  coverNote: string;
  status: string;
  vehicle: {
    brand: string;
    model: string;
    year: number;
    color: string;
    category: string;
    seatCapacity: number;
    luggageCapacity: number;
    plateDisplay: string;
  };
}

interface TicketItem {
  id: string;
  tripRequestId: string | null;
  category: string;
  subject: string;
  description: string;
  status: string;
  adminNotes: string;
  createdAt: string;
}

interface SessionItem {
  id: string;
  userAgent: string;
  ipAddress: string;
  expiresAt: string;
  createdAt: string;
  isCurrent: boolean;
}

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  OPEN: { label: 'Canlı Havuzda · Teklif Bekliyor', color: 'bg-indigo-100 text-indigo-800' },
  MATCHED: { label: 'Sürücü Eşleşti · Hazırlanıyor', color: 'bg-emerald-100 text-emerald-800' },
  DRIVER_EN_ROUTE: { label: 'Sürücü Yola Çıktı', color: 'bg-sky-100 text-sky-800' },
  DRIVER_ARRIVED: { label: 'Sürücü Kalkış Noktasında!', color: 'bg-amber-100 text-amber-900' },
  IN_PROGRESS: { label: 'Yolculuk Devam Ediyor', color: 'bg-purple-100 text-purple-800' },
  COMPLETED: { label: 'Tamamlandı', color: 'bg-slate-200 text-slate-800' },
  CANCELLED: { label: 'İptal Edildi', color: 'bg-rose-100 text-rose-800' },
  EXPIRED: { label: 'Süre Aşımı', color: 'bg-slate-100 text-slate-600' },
};

export function PassengerPortal({
  user,
  onLogout,
}: {
  user: AuthenticatedUser;
  onLogout: () => void;
}) {
  const { notify } = useToast();
  const [activeTab, setActiveTab] = useState<'ACTIVE' | 'NEW_TRIP' | 'HISTORY' | 'SUPPORT'>('ACTIVE');
  const [trips, setTrips] = useState<PassengerTripItem[]>([]);
  const [loadingTrips, setLoadingTrips] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Selected trip offer comparison
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [offers, setOffers] = useState<DriverApplicationOffer[]>([]);
  const [loadingOffers, setLoadingOffers] = useState(false);
  const [sortBy, setSortBy] = useState<'PRICE' | 'ETA' | 'RATING'>('PRICE');
  const [paymentCard, setPaymentCard] = useState('pm_test_card_visa_4242');
  const [selectingAppId, setSelectingAppId] = useState<string | null>(null);

  // New trip form
  const [pickupRegion, setPickupRegion] = useState<string>(ISTANBUL_REGIONS[0]);
  const [dropoffRegion, setDropoffRegion] = useState<string>(ISTANBUL_REGIONS[9]);
  const [pickupExactAddress, setPickupExactAddress] = useState('');
  const [dropoffExactAddress, setDropoffExactAddress] = useState('');
  const [isImmediate, setIsImmediate] = useState(true);
  const [scheduledDateTime, setScheduledDateTime] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    return d.toISOString().slice(0, 16);
  });
  const [passengerCount, setPassengerCount] = useState(2);
  const [luggageCount, setLuggageCount] = useState(1);
  const [vehicleCategory, setVehicleCategory] = useState<VehicleCategory>('KONFOR');
  const [requirements, setRequirements] = useState<string[]>(['Geniş Bagaj']);
  const [estimatedDistanceKm, setEstimatedDistanceKm] = useState(28);
  const [passengerOfferTry, setPassengerOfferTry] = useState('950');
  const [privateNotes, setPrivateNotes] = useState('');
  const [submittingTrip, setSubmittingTrip] = useState(false);

  // Cancel modal
  const [cancelModalTripId, setCancelModalTripId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [reopenOnCancel, setReopenOnCancel] = useState(true);

  // Review state
  const [reviewTripId, setReviewTripId] = useState<string | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');

  // Support & Sessions & KVKK
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [ticketCategory, setTicketCategory] = useState('ODEME');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketDescription, setTicketDescription] = useState('');
  const [realtimeSignal, setRealtimeSignal] = useState(0);
  const [kvkkSummaryJson, setKvkkSummaryJson] = useState<string | null>(null);

  const routeSuggestion = useMemo(
    () => estimateZoneRouteMetrics(pickupRegion, dropoffRegion, vehicleCategory),
    [pickupRegion, dropoffRegion, vehicleCategory]
  );

  useEffect(() => {
    setEstimatedDistanceKm(routeSuggestion.distanceKm);
  }, [routeSuggestion.distanceKm]);

  const fetchTrips = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await apiRequest<{ ok: boolean; trips: PassengerTripItem[] }>('/api/trips');
      setTrips(res.trips);
      setSelectedTripId((prev) => {
        if (prev && res.trips.some((t) => t.id === prev)) return prev;
        const firstActive = res.trips.find((t) =>
          ['OPEN', 'MATCHED', 'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS'].includes(t.status)
        );
        return firstActive ? firstActive.id : null;
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Yolculuklar yüklenemedi.');
    } finally {
      setLoadingTrips(false);
    }
  }, []);

  const fetchOffersForTrip = useCallback(async (tripId: string) => {
    setLoadingOffers(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        applications: DriverApplicationOffer[];
      }>(`/api/trips/${tripId}`);
      setOffers(res.applications ?? []);
    } catch {
      setOffers([]);
    } finally {
      setLoadingOffers(false);
    }
  }, []);

  const fetchSupportAndSessions = useCallback(async () => {
    try {
      const [tRes, sRes] = await Promise.all([
        apiRequest<{ tickets: TicketItem[] }>('/api/trips/tickets/mine'),
        apiRequest<{ sessions: SessionItem[] }>('/api/auth/sessions'),
      ]);
      setTickets(tRes.tickets);
      setSessions(sRes.sessions);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetchTrips();
    fetchSupportAndSessions();
  }, [fetchTrips, fetchSupportAndSessions]);

  useEffect(() => {
    if (selectedTripId) {
      fetchOffersForTrip(selectedTripId);
    }
  }, [selectedTripId, fetchOffersForTrip]);

  const { connected } = useRealtime(true, (ev) => {
    if (ev.type === 'trip:application_created') {
      notify('info', 'Yeni Sürücü Teklifi Geldi!', 'Başvuruları karşılaştırıp seçim yapabilirsiniz.');
      fetchTrips();
      if (selectedTripId) fetchOffersForTrip(selectedTripId);
    } else if (
      ev.type === 'trip:application_withdrawn' ||
      ev.type === 'trip:matched' ||
      ev.type === 'trip:status_changed' ||
      ev.type === 'trip:cancelled' ||
      ev.type === 'pool:trip_expired'
    ) {
      if (ev.type === 'trip:status_changed') {
        const d = ev.data as { status?: string };
        if (d.status && STATUS_LABELS[d.status]) {
          notify('info', 'Yolculuk Durumu Güncellendi', STATUS_LABELS[d.status].label);
        }
      }
      if (ev.type === 'trip:cancelled') {
        notify('error', 'Yolculuk İptal Bildirimi', 'Eşleşme durumu güncellendi.');
      }
      fetchTrips();
      if (selectedTripId) fetchOffersForTrip(selectedTripId);
      setRealtimeSignal((n) => n + 1);
    } else if (ev.type === 'ticket:updated') {
      const d = ev.data as { subject?: string; status?: string };
      notify('info', `Destek Talebi Güncellendi: ${d.subject ?? ''}`, `Yeni durum: ${d.status ?? ''}`);
      fetchSupportAndSessions();
    } else if (ev.type === 'match:message_created' || ev.type === 'trip:telemetry_updated') {
      setRealtimeSignal((n) => n + 1);
    }
  });

  const activeTrips = useMemo(
    () =>
      trips.filter((t) =>
        ['OPEN', 'MATCHED', 'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS'].includes(t.status)
      ),
    [trips]
  );

  const pastTrips = useMemo(
    () => trips.filter((t) => ['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(t.status)),
    [trips]
  );

  const sortedOffers = useMemo(() => {
    const copy = [...offers];
    if (sortBy === 'PRICE') copy.sort((a, b) => a.proposedPriceTry - b.proposedPriceTry);
    if (sortBy === 'ETA') copy.sort((a, b) => a.etaMinutes - b.etaMinutes);
    if (sortBy === 'RATING') copy.sort((a, b) => b.ratingAvg - a.ratingAvg);
    return copy;
  }, [offers, sortBy]);

  const handleCreateTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingTrip(true);
    try {
      const scheduledIso = isImmediate
        ? new Date().toISOString()
        : new Date(scheduledDateTime).toISOString();

      const res = await apiRequest<{ ok: boolean; tripId: string }>('/api/trips', {
        method: 'POST',
        body: {
          pickupRegion,
          dropoffRegion,
          pickupExactAddress,
          dropoffExactAddress,
          scheduledAt: scheduledIso,
          isImmediate,
          passengerCount,
          luggageCount,
          vehicleCategory,
          vehicleRequirements: requirements,
          estimatedDistanceKm,
          passengerOfferTry: passengerOfferTry ? Number(passengerOfferTry) : undefined,
          privateNotes,
          expiresInMinutes: 45,
        },
      });
      notify(
        'success',
        'Talebiniz Canlı Havuza Yayınlandı!',
        'Kişisel verileriniz gizli tutularak uygun belgeli sürücülere iletildi.'
      );
      setPickupExactAddress('');
      setDropoffExactAddress('');
      setPrivateNotes('');
      await fetchTrips();
      setSelectedTripId(res.tripId);
      setActiveTab('ACTIVE');
    } catch (err) {
      notify('error', 'Talep Oluşturulamadı', err instanceof Error ? err.message : '');
    } finally {
      setSubmittingTrip(false);
    }
  };

  const handleSelectDriver = async (tripId: string, applicationId: string) => {
    setSelectingAppId(applicationId);
    try {
      const idemKey = `sel_${tripId}_${applicationId}_${Date.now()}`;
      await apiRequest(`/api/trips/${tripId}/select-driver`, {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKey },
        body: {
          applicationId,
          paymentMethodToken: paymentCard,
        },
      });
      notify(
        'success',
        'Eşleşme Kesinleştirildi!',
        'Ödeme ön provizyonu alındı ve sürücü iletişim bilgileri açıldı.'
      );
      await fetchTrips();
      await fetchOffersForTrip(tripId);
    } catch (err) {
      notify('error', 'Sürücü Seçimi Başarısız', err instanceof Error ? err.message : '');
    } finally {
      setSelectingAppId(null);
    }
  };

  const handleCancelConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelModalTripId) return;
    try {
      const res = await apiRequest<{
        newStatus: string;
        cancellationFeeTry: number;
      }>(`/api/trips/${cancelModalTripId}/cancel`, {
        method: 'POST',
        body: {
          reason: cancelReason || 'Yolcu talebiyle iptal edildi',
          reopenPool: reopenOnCancel,
        },
      });
      notify(
        'info',
        res.newStatus === 'OPEN' ? 'Talep Havuza Yeniden Açıldı' : 'Yolculuk İptal Edildi',
        res.cancellationFeeTry > 0
          ? `Sürücü yola çıktığı için ${res.cancellationFeeTry} ₺ iptal bedeli yansıtıldı.`
          : 'Herhangi bir kesinti uygulanmadı.'
      );
      setCancelModalTripId(null);
      setCancelReason('');
      await fetchTrips();
    } catch (err) {
      notify('error', 'İptal İşlemi Başarısız', err instanceof Error ? err.message : '');
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTripId) return;
    try {
      await apiRequest(`/api/trips/${reviewTripId}/reviews`, {
        method: 'POST',
        body: { rating: reviewRating, comment: reviewComment },
      });
      notify('success', 'Değerlendirmeniz Kaydedildi!');
      setReviewTripId(null);
      setReviewComment('');
      await fetchTrips();
    } catch (err) {
      notify('error', 'Değerlendirme Gönderilemedi', err instanceof Error ? err.message : '');
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/trips/tickets/create', {
        method: 'POST',
        body: {
          category: ticketCategory,
          subject: ticketSubject,
          description: ticketDescription,
        },
      });
      notify('success', 'Destek Talebiniz Operasyon Merkezine İletildi');
      setTicketSubject('');
      setTicketDescription('');
      fetchSupportAndSessions();
    } catch (err) {
      notify('error', 'Destek Talebi Gönderilemedi', err instanceof Error ? err.message : '');
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    try {
      await apiRequest(`/api/auth/sessions/${sessionId}`, { method: 'DELETE' });
      notify('info', 'Oturum sonlandırıldı.');
      fetchSupportAndSessions();
    } catch (err) {
      notify('error', 'Oturum kapatılamadı', err instanceof Error ? err.message : '');
    }
  };

  const toggleRequirement = (reqItem: string) => {
    setRequirements((prev) =>
      prev.includes(reqItem) ? prev.filter((x) => x !== reqItem) : [...prev, reqItem]
    );
  };

  const currentSelectedTrip = activeTrips.find((t) => t.id === selectedTripId) ?? activeTrips[0] ?? null;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Header */}
      <header className="bg-indigo-950 text-white sticky top-0 z-30 shadow-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center font-extrabold text-sm">
              UA
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-base tracking-tight">UlaşımAğı Yolcu</span>
                <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-indigo-800 text-indigo-200">
                  Pilot
                </span>
              </div>
              <p className="text-xs text-indigo-200 truncate max-w-[200px] sm:max-w-none">
                {user.fullName} · ★ {user.ratingAvg?.toFixed(2) ?? '5.00'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border ${
                connected
                  ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-400/30 text-amber-200'
              }`}
            >
              {connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {connected ? 'Canlı Bağlantı' : 'Bağlanıyor'}
            </span>
            <button
              type="button"
              onClick={fetchTrips}
              title="Yenile"
              className="p-2 rounded-xl bg-indigo-900/80 hover:bg-indigo-800 text-indigo-200"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-900 hover:bg-rose-700 px-3 py-2 text-xs font-semibold transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Çıkış</span>
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex gap-1 overflow-x-auto border-t border-indigo-900/80">
          {[
            { id: 'ACTIVE', label: `Aktif Yolculuk & Teklifler (${activeTrips.length})`, icon: Car },
            { id: 'NEW_TRIP', label: 'Yeni Talep Oluştur', icon: PlusCircle },
            { id: 'HISTORY', label: `Geçmiş & Ödemeler (${pastTrips.length})`, icon: CreditCard },
            { id: 'SUPPORT', label: 'Destek & Güvenlik', icon: HelpCircle },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className={`flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap transition ${
                  active
                    ? 'border-emerald-400 text-white bg-indigo-900/40'
                    : 'border-transparent text-indigo-300 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
        {loadError && (
          <div className="mb-6 rounded-2xl bg-rose-50 border border-rose-200 p-4 flex items-center justify-between gap-4">
            <span className="text-sm text-rose-800">{loadError}</span>
            <button
              type="button"
              onClick={fetchTrips}
              className="rounded-xl bg-rose-600 text-white px-3.5 py-1.5 text-xs font-semibold"
            >
              Tekrar Dene
            </button>
          </div>
        )}

        {/* TAB 1: ACTIVE TRIPS & DRIVER SELECTION */}
        {activeTab === 'ACTIVE' && (
          <div>
            {loadingTrips ? (
              <div className="rounded-2xl bg-white border border-slate-200 p-12 text-center text-sm text-slate-500">
                Aktif yolculuk talepleriniz yükleniyor...
              </div>
            ) : activeTrips.length === 0 ? (
              <div className="rounded-3xl bg-white border border-slate-200 p-10 text-center max-w-xl mx-auto space-y-4">
                <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto">
                  <MapPin className="w-7 h-7" />
                </div>
                <h2 className="text-lg font-bold text-slate-900">Aktif Yolculuk Talebiniz Yok</h2>
                <p className="text-sm text-slate-600">
                  Yeni bir yolculuk talebi oluşturarak bölgenizdeki onaylı sürücülerden anında fiyat ve varış
                  süresi teklifi alabilirsiniz.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('NEW_TRIP')}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold px-5 py-2.5 text-sm"
                >
                  <PlusCircle className="w-4 h-4" />
                  Yeni Yolculuk Talebi Oluştur
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Left Trip Selector */}
                <div className="lg:col-span-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-700 uppercase tracking-wider">
                      Aktif Talepleriniz
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('NEW_TRIP')}
                      className="text-xs font-semibold text-indigo-600 hover:underline flex items-center gap-1"
                    >
                      <PlusCircle className="w-3.5 h-3.5" /> Yeni Talep
                    </button>
                  </div>

                  {activeTrips.map((trip) => {
                    const st = STATUS_LABELS[trip.status] ?? {
                      label: trip.status,
                      color: 'bg-slate-100 text-slate-800',
                    };
                    const isSelected = currentSelectedTrip?.id === trip.id;
                    return (
                      <div
                        key={trip.id}
                        onClick={() => setSelectedTripId(trip.id)}
                        className={`cursor-pointer rounded-2xl border p-4 transition bg-white ${
                          isSelected
                            ? 'border-indigo-600 ring-2 ring-indigo-600/15 shadow-md'
                            : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${st.color}`}>
                            {st.label}
                          </span>
                          {trip.status === 'OPEN' && (
                            <span className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-full">
                              {trip.pendingApplicationCount} Teklif
                            </span>
                          )}
                        </div>
                        <div className="font-bold text-slate-900 text-sm">
                          {trip.pickupRegion} → {trip.dropoffRegion}
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-2 text-xs text-slate-500">
                          <span>{trip.vehicleCategory}</span>
                          <span>· {trip.passengerCount} Yolcu</span>
                          <span>· {trip.luggageCount} Bagaj</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Right Active Detail: Either Offer Comparison (OPEN) or Matched Live Tracker */}
                {currentSelectedTrip && (
                  <div className="lg:col-span-7 space-y-5">
                    {currentSelectedTrip.status === 'OPEN' ? (
                      <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 space-y-5 shadow-sm">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                          <div>
                            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full mb-2">
                              <Lock className="w-3.5 h-3.5" />
                              Gizlilik Koruması Aktif: Açık adres ve telefonunuz sürücülere kapalıdır
                            </div>
                            <h3 className="text-lg font-bold text-slate-900">
                              Başvuran Sürücüleri Karşılaştır & Seç
                            </h3>
                            <p className="text-xs text-slate-500 mt-0.5">
                              Sürücüler ilk başvurduğu için işi otomatik alamaz. Dilediğiniz teklifi seçin.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setCancelModalTripId(currentSelectedTrip.id);
                              setReopenOnCancel(false);
                            }}
                            className="text-xs font-semibold text-rose-600 hover:bg-rose-50 px-3 py-1.5 rounded-xl border border-rose-200"
                          >
                            Talebi İptal Et
                          </button>
                        </div>

                        {/* Payment Method & Sort Controls */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Ön Provizyon Kartı (Test Geçidi)
                            </label>
                            <select
                              value={paymentCard}
                              onChange={(e) => setPaymentCard(e.target.value)}
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium"
                            >
                              <option value="pm_test_card_visa_4242">
                                Visa •••• 4242 (Başarılı Emanet Provizyon)
                              </option>
                              <option value="pm_test_card_master_5555">
                                Mastercard •••• 5555 (Başarılı Emanet Provizyon)
                              </option>
                              <option value="pm_test_card_declined">
                                Reddedilen Kart Testi (Atomik Geri Alma Testi)
                              </option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              <ArrowUpDown className="w-3 h-3 inline mr-1" />
                              Teklif Sıralama Ölçütü
                            </label>
                            <select
                              value={sortBy}
                              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium"
                            >
                              <option value="PRICE">En Uygun Ücret Teklifi</option>
                              <option value="ETA">En Kısa Varış Süresi (Dakika)</option>
                              <option value="RATING">En Yüksek Sürücü Puanı</option>
                            </select>
                          </div>
                        </div>

                        {loadingOffers ? (
                          <p className="text-sm text-slate-500 py-8 text-center">
                            Sürücü başvuruları yükleniyor...
                          </p>
                        ) : sortedOffers.filter((o) => o.status === 'PENDING').length === 0 ? (
                          <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center space-y-2">
                            <Clock className="w-7 h-7 text-indigo-500 mx-auto" />
                            <p className="text-sm font-semibold text-slate-800">
                              Onaylı sürücülerin başvuruları bekleniyor...
                            </p>
                            <p className="text-xs text-slate-500">
                              Yeni bir sürücü başvurduğunda bu ekran yenilenmeden anında listelenecektir.
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {sortedOffers
                              .filter((o) => o.status === 'PENDING')
                              .map((offer) => (
                                <div
                                  key={offer.id}
                                  className="rounded-2xl border border-slate-200 hover:border-indigo-400 p-4 transition space-y-3"
                                >
                                  <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div>
                                      <div className="flex items-center gap-2">
                                        <span className="font-bold text-slate-900 text-base">
                                          {offer.driverDisplayName}
                                        </span>
                                        <span className="inline-flex items-center gap-1 text-xs font-semibold bg-amber-50 text-amber-800 px-2 py-0.5 rounded-full border border-amber-200">
                                          <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                                          {offer.ratingAvg.toFixed(2)} ({offer.completedTrips} sefer)
                                        </span>
                                        <span className="inline-flex items-center gap-1 text-[11px] font-medium bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full">
                                          <ShieldCheck className="w-3.5 h-3.5" /> Belgeli
                                        </span>
                                      </div>
                                      <p className="text-xs text-slate-600 mt-1">
                                        {offer.vehicle.brand} {offer.vehicle.model} ({offer.vehicle.year} ·{' '}
                                        {offer.vehicle.color}) · Plaka:{' '}
                                        <span className="font-mono">{offer.vehicle.plateDisplay}</span> ·{' '}
                                        {offer.vehicle.category}
                                      </p>
                                    </div>

                                    <div className="text-right">
                                      <div className="text-xl font-extrabold text-indigo-700">
                                        {offer.proposedPriceTry.toLocaleString('tr-TR')} ₺
                                      </div>
                                      <div className="text-xs font-semibold text-emerald-700">
                                        Tahmini Varış: {offer.etaMinutes} dk
                                      </div>
                                    </div>
                                  </div>

                                  {offer.coverNote && (
                                    <p className="text-xs text-slate-600 bg-slate-50 rounded-xl p-2.5 border border-slate-100 italic">
                                      “{offer.coverNote}”
                                    </p>
                                  )}

                                  <div className="flex justify-end pt-1">
                                    <button
                                      type="button"
                                      disabled={selectingAppId !== null}
                                      onClick={() => handleSelectDriver(currentSelectedTrip.id, offer.id)}
                                      className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold px-4 py-2.5 text-xs sm:text-sm transition disabled:opacity-50"
                                    >
                                      <CheckCircle2 className="w-4 h-4" />
                                      {selectingAppId === offer.id
                                        ? 'Eşleşme Kesinleştiriliyor...'
                                        : 'Bu Sürücüyü Seç & Eşleşmeyi Kesinleştir'}
                                    </button>
                                  </div>
                                </div>
                              ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      /* MATCHED / ACTIVE TRIP TRACKER */
                      <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 space-y-5 shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <span
                              className={`text-xs font-bold px-3 py-1 rounded-full ${
                                STATUS_LABELS[currentSelectedTrip.status]?.color ?? ''
                              }`}
                            >
                              {STATUS_LABELS[currentSelectedTrip.status]?.label ?? currentSelectedTrip.status}
                            </span>
                            <h3 className="text-lg font-bold text-slate-900 mt-2">
                              {currentSelectedTrip.pickupRegion} → {currentSelectedTrip.dropoffRegion}
                            </h3>
                          </div>

                          {currentSelectedTrip.match && (
                            <div className="rounded-2xl bg-indigo-950 text-white px-4 py-3 text-center">
                              <div className="text-[10px] uppercase tracking-wider text-indigo-300 flex items-center justify-center gap-1">
                                <KeyRound className="w-3 h-3" /> Biniş Doğrulama PIN Kodu
                              </div>
                              <div className="font-mono text-2xl font-extrabold tracking-widest text-emerald-300 mt-0.5">
                                {currentSelectedTrip.match.boardingPin}
                              </div>
                              <div className="text-[10px] text-indigo-200">
                                Araca binerken sürücüye söyleyin
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Step Progress */}
                        <div className="grid grid-cols-4 gap-2 pt-1">
                          {[
                            { key: 'MATCHED', label: '1. Eşleşti' },
                            { key: 'DRIVER_EN_ROUTE', label: '2. Yolda' },
                            { key: 'DRIVER_ARRIVED', label: '3. Noktada' },
                            { key: 'IN_PROGRESS', label: '4. Yolculukta' },
                          ].map((st, idx) => {
                            const order = ['MATCHED', 'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS'];
                            const curIdx = order.indexOf(currentSelectedTrip.status);
                            const done = idx <= curIdx;
                            return (
                              <div
                                key={st.key}
                                className={`rounded-xl p-2 text-center text-xs font-semibold border ${
                                  done
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                    : 'bg-slate-50 border-slate-200 text-slate-400'
                                }`}
                              >
                                {st.label}
                              </div>
                            );
                          })}
                        </div>

                        {currentSelectedTrip.match && (
                          <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-4 space-y-3">
                            <div className="text-xs font-bold text-emerald-900 uppercase tracking-wide">
                              Eşleşme Sonrası Açılan Sürücü & Araç Bilgileri
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                              <div>
                                <div className="text-xs text-slate-500">Belgeli Sürücü</div>
                                <div className="font-bold text-slate-900">
                                  {currentSelectedTrip.match.driverFullName} (★{' '}
                                  {currentSelectedTrip.match.driverRatingAvg.toFixed(2)})
                                </div>
                              </div>
                              <div>
                                <div className="text-xs text-slate-500">Doğrudan İletişim Telefonu</div>
                                <a
                                  href={`tel:${currentSelectedTrip.match.driverPhone}`}
                                  className="font-bold text-indigo-700 inline-flex items-center gap-1"
                                >
                                  <Phone className="w-3.5 h-3.5" />
                                  {currentSelectedTrip.match.driverPhone}
                                </a>
                              </div>
                              <div>
                                <div className="text-xs text-slate-500">Araç & Açık Plaka</div>
                                <div className="font-semibold text-slate-900">
                                  {currentSelectedTrip.match.vehicleLabel} ·{' '}
                                  <span className="font-mono bg-white px-2 py-0.5 rounded border border-slate-300">
                                    {currentSelectedTrip.match.plateNumber}
                                  </span>
                                </div>
                              </div>
                              <div>
                                <div className="text-xs text-slate-500">Emanet Ödeme Özeti</div>
                                <div className="font-semibold text-slate-900">
                                  {currentSelectedTrip.match.agreedPriceTry.toLocaleString('tr-TR')} ₺ (
                                  {currentSelectedTrip.match.paymentStatus} ·{' '}
                                  {currentSelectedTrip.match.paymentEnvironment})
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        {currentSelectedTrip.match && (
                          <ActiveMatchWorkspace
                            tripId={currentSelectedTrip.id}
                            pickupRegion={currentSelectedTrip.pickupRegion}
                            dropoffRegion={currentSelectedTrip.dropoffRegion}
                            vehicleCategory={currentSelectedTrip.vehicleCategory as VehicleCategory}
                            tripStatus={currentSelectedTrip.status}
                            viewerRole="PASSENGER"
                            currentUserId={user.id}
                            realtimeSignal={realtimeSignal}
                          />
                        )}

                        {currentSelectedTrip.status !== 'IN_PROGRESS' && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                setCancelModalTripId(currentSelectedTrip.id);
                                setReopenOnCancel(currentSelectedTrip.status === 'MATCHED');
                              }}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 px-3.5 py-2 rounded-xl border border-rose-200"
                            >
                              <XCircle className="w-4 h-4" />
                              Eşleşmeyi / Yolculuğu İptal Et
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: CREATE NEW TRIP REQUEST */}
        {activeTab === 'NEW_TRIP' && (
          <form
            onSubmit={handleCreateTrip}
            className="max-w-3xl mx-auto bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-6"
          >
            <div>
              <h2 className="text-xl font-bold text-slate-900">Yeni Yolculuk Talebi Oluştur</h2>
              <p className="text-xs text-slate-500 mt-1">
                Genel bölge ve araç gereksinimleri canlı havuzda anonim olarak paylaşılır; açık adres ve özel
                notlarınız yalnızca seçtiğiniz sürücüye açılır.
              </p>
            </div>

            <IstanbulRouteMap
              pickupRegion={pickupRegion}
              dropoffRegion={dropoffRegion}
              vehicleCategory={vehicleCategory}
              compact
            />

            <div className="rounded-2xl bg-indigo-50/70 border border-indigo-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-950">
              <span>
                <strong>Tahmini Bölge Mesafesi:</strong> ~{routeSuggestion.distanceKm} km (~
                {routeSuggestion.estimatedDurationMin} dk)
              </span>
              <button
                type="button"
                onClick={() =>
                  setPassengerOfferTry(
                    String(
                      Math.round(
                        (routeSuggestion.suggestedMinTry + routeSuggestion.suggestedMaxTry) / 2
                      )
                    )
                  )
                }
                className="font-semibold text-indigo-700 hover:underline"
              >
                Önerilen Bütçe Aralığı: {routeSuggestion.suggestedMinTry} –{' '}
                {routeSuggestion.suggestedMaxTry} ₺ (Uygula)
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Genel Kalkış Bölgesi (Havuzda Görünür)
                </label>
                <select
                  value={pickupRegion}
                  onChange={(e) => setPickupRegion(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm bg-white"
                >
                  {ISTANBUL_REGIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Genel Varış Bölgesi (Havuzda Görünür)
                </label>
                <select
                  value={dropoffRegion}
                  onChange={(e) => setDropoffRegion(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm bg-white"
                >
                  {ISTANBUL_REGIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="rounded-2xl bg-indigo-50/60 border border-indigo-200/80 p-4 space-y-4">
              <div className="flex items-center gap-2 text-xs font-bold text-indigo-900">
                <Lock className="w-4 h-4 text-indigo-600" />
                Kilitli Özel Bilgiler (Eşleşme Kesinleşmeden Hiçbir Sürücü Göremez)
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="exact-pickup">
                    Açık Kalkış Adresi
                  </label>
                  <input
                    id="exact-pickup"
                    type="text"
                    required
                    minLength={8}
                    value={pickupExactAddress}
                    onChange={(e) => setPickupExactAddress(e.target.value)}
                    placeholder="Mahalle, Cadde, Sokak, Bina No"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="exact-dropoff">
                    Açık Varış Adresi
                  </label>
                  <input
                    id="exact-dropoff"
                    type="text"
                    required
                    minLength={8}
                    value={dropoffExactAddress}
                    onChange={(e) => setDropoffExactAddress(e.target.value)}
                    placeholder="Varış noktası açık adresi / Terminal kapısı"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="private-notes">
                  Özel Karşılama Notu (Opsiyonel · Eşleşme Sonrası Açılır)
                </label>
                <input
                  id="private-notes"
                  type="text"
                  value={privateNotes}
                  onChange={(e) => setPrivateNotes(e.target.value)}
                  placeholder="Örn: Site güvenliğine misafir kaydı bırakıldı, bebek arabası var"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
                />
              </div>
            </div>

            {/* Timing & Capacity */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Zamanlama</label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setIsImmediate(true)}
                    className={`flex-1 py-2 rounded-xl text-xs font-semibold border ${
                      isImmediate
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Hemen Şimdi
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsImmediate(false)}
                    className={`flex-1 py-2 rounded-xl text-xs font-semibold border ${
                      !isImmediate
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    İleri Tarih / Saat
                  </button>
                </div>
                {!isImmediate && (
                  <input
                    type="datetime-local"
                    value={scheduledDateTime}
                    onChange={(e) => setScheduledDateTime(e.target.value)}
                    className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  <Users className="w-3.5 h-3.5 inline mr-1" /> Yolcu Sayısı
                </label>
                <input
                  type="number"
                  min={1}
                  max={14}
                  value={passengerCount}
                  onChange={(e) => setPassengerCount(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  <Briefcase className="w-3.5 h-3.5 inline mr-1" /> Bagaj Adedi
                </label>
                <input
                  type="number"
                  min={0}
                  max={14}
                  value={luggageCount}
                  onChange={(e) => setLuggageCount(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
                />
              </div>
            </div>

            {/* Vehicle Category & Budget */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Araç Kategorisi</label>
                <select
                  value={vehicleCategory}
                  onChange={(e) => setVehicleCategory(e.target.value as VehicleCategory)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm bg-white"
                >
                  {VEHICLE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tahmini Mesafe (km)</label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={estimatedDistanceKm}
                  onChange={(e) => setEstimatedDistanceKm(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Beklenen Bütçe (₺ · Opsiyonel)
                </label>
                <input
                  type="number"
                  min={50}
                  value={passengerOfferTry}
                  onChange={(e) => setPassengerOfferTry(e.target.value)}
                  placeholder="Örn: 950"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Ek Araç Gereksinimleri
              </label>
              <div className="flex flex-wrap gap-2">
                {VEHICLE_REQUIREMENT_OPTIONS.map((opt) => {
                  const selected = requirements.includes(opt);
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => toggleRequirement(opt)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                        selected
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              disabled={submittingTrip}
              className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3.5 text-sm transition disabled:opacity-50"
            >
              {submittingTrip ? 'Canlı Havuza Gönderiliyor...' : 'Talebi Canlı İş Havuzunda Yayınla'}
            </button>
          </form>
        )}

        {/* TAB 3: HISTORY, PAYMENTS & REVIEWS */}
        {activeTab === 'HISTORY' && (
          <div className="space-y-4">
            <h2 className="text-lg font-bold text-slate-900">Yolculuk Geçmişi, Ödemeler ve Değerlendirmeler</h2>
            {pastTrips.length === 0 ? (
              <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center text-sm text-slate-500">
                Henüz tamamlanmış veya geçmiş yolculuğunuz bulunmuyor.
              </div>
            ) : (
              pastTrips.map((trip) => (
                <div
                  key={trip.id}
                  className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                          STATUS_LABELS[trip.status]?.color ?? 'bg-slate-100'
                        }`}
                      >
                        {STATUS_LABELS[trip.status]?.label ?? trip.status}
                      </span>
                      <span className="text-xs text-slate-400">
                        {new Date(trip.createdAt).toLocaleString('tr-TR')}
                      </span>
                    </div>
                    <div className="font-bold text-slate-900">
                      {trip.pickupRegion} → {trip.dropoffRegion}
                    </div>
                    {trip.match && (
                      <div className="text-xs text-slate-600 space-y-0.5">
                        <p>
                          Sürücü: <strong>{trip.match.driverFullName}</strong> ({trip.match.vehicleLabel})
                        </p>
                        <p>
                          Ödeme: <strong>{trip.match.agreedPriceTry} ₺</strong> (Platform Komisyonu:{' '}
                          {trip.match.commissionAmountTry} ₺ · Durum: {trip.match.paymentStatus} ·{' '}
                          {trip.match.paymentMethodMasked})
                        </p>
                        {trip.match.refundedAmountTry > 0 && (
                          <p className="text-emerald-700 font-medium">
                            İade Edilen: {trip.match.refundedAmountTry} ₺
                            {trip.match.cancellationFeeTry > 0
                              ? ` (İptal Kesintisi: ${trip.match.cancellationFeeTry} ₺)`
                              : ''}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="shrink-0">
                    {trip.status === 'COMPLETED' && !trip.myReview && (
                      <button
                        type="button"
                        onClick={() => {
                          setReviewTripId(trip.id);
                          setReviewRating(5);
                          setReviewComment('');
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-semibold px-4 py-2 text-xs"
                      >
                        <Star className="w-4 h-4" />
                        Sürücüyü Değerlendir
                      </button>
                    )}
                    {trip.myReview && (
                      <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2 text-xs text-amber-900">
                        <div className="font-bold">Puanınız: {'★'.repeat(trip.myReview.rating)}</div>
                        {trip.myReview.comment && <div className="mt-0.5">“{trip.myReview.comment}”</div>}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 4: SUPPORT TICKETS & ACTIVE SESSIONS */}
        {activeTab === 'SUPPORT' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-3xl border border-slate-200 p-6 space-y-4">
              <h3 className="text-base font-bold text-slate-900">Destek veya Şikâyet Bildirimi</h3>
              <form onSubmit={handleCreateTicket} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kategori</label>
                  <select
                    value={ticketCategory}
                    onChange={(e) => setTicketCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="ODEME">Ödeme ve Fatura</option>
                    <option value="SURUCU_DAVRANISI">Sürücü Hizmet Kalitesi</option>
                    <option value="GUVENLIK">Güvenlik ve Gizlilik</option>
                    <option value="TEKNIK">Teknik Sorun</option>
                    <option value="DIGER">Diğer</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Konu Başlığı</label>
                  <input
                    type="text"
                    required
                    minLength={4}
                    value={ticketSubject}
                    onChange={(e) => setTicketSubject(e.target.value)}
                    placeholder="Kısa konu özeti"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Açıklama</label>
                  <textarea
                    required
                    minLength={10}
                    rows={3}
                    value={ticketDescription}
                    onChange={(e) => setTicketDescription(e.target.value)}
                    placeholder="Detaylı açıklamanızı yazınız..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold px-4 py-2.5 text-xs"
                >
                  Operasyon Merkezine Gönder
                </button>
              </form>

              <div className="pt-3 border-t border-slate-100 space-y-2">
                <h4 className="text-xs font-bold text-slate-600 uppercase">Geçmiş Taleplerim</h4>
                {tickets.length === 0 ? (
                  <p className="text-xs text-slate-500">Henüz açılmış destek kaydınız bulunmuyor.</p>
                ) : (
                  tickets.map((t) => (
                    <div key={t.id} className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs">
                      <div className="flex justify-between font-semibold">
                        <span>{t.subject}</span>
                        <span className="text-indigo-700">{t.status}</span>
                      </div>
                      <p className="text-slate-600 mt-1">{t.description}</p>
                      {t.adminNotes && (
                        <p className="mt-1.5 text-emerald-800 bg-emerald-50 p-2 rounded-lg">
                          <strong>Operasyon Yanıtı:</strong> {t.adminNotes}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-white rounded-3xl border border-slate-200 p-6 space-y-4">
              <h3 className="text-base font-bold text-slate-900">Aktif Oturum Yönetimi</h3>
              <p className="text-xs text-slate-500">
                Hesabınıza bağlı aktif oturumları inceleyebilir ve tanımadığınız cihazları kapatabilirsiniz.
              </p>
              <div className="space-y-2.5">
                {sessions.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">
                        {s.isCurrent ? 'Bu Cihaz (Aktif Oturum)' : s.userAgent || 'Tarayıcı Oturumu'}
                      </div>
                      <div className="text-slate-500">
                        IP: {s.ipAddress} · Açılış: {new Date(s.createdAt).toLocaleString('tr-TR')}
                      </div>
                    </div>
                    {!s.isCurrent && (
                      <button
                        type="button"
                        onClick={() => handleRevokeSession(s.id)}
                        className="text-rose-600 font-semibold hover:underline shrink-0"
                      >
                        Sonlandır
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="pt-4 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900">
                      KVKK m.11 Kişisel Veri Özeti
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Platformda tutulan açık rıza, profil, oturum ve işlem kayıtlarınızı inceleyin.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const data = await apiRequest('/api/auth/kvkk-export');
                          setKvkkSummaryJson(JSON.stringify(data, null, 2));
                          notify('success', 'KVKK Veri Özetiniz Hazırlandı');
                        } catch (err) {
                          notify(
                            'error',
                            'Veri özeti alınamadı',
                            err instanceof Error ? err.message : ''
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3 py-2 text-xs font-semibold"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Verilerimi Göster
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiRequest('/api/auth/account', { method: 'DELETE' });
                          notify('info', 'Hesabınız Anonimleştirildi', 'KVKK m.7 kapsamında verileriniz silindi.');
                          onLogout();
                        } catch (err) {
                          notify(
                            'error',
                            'Hesap anonimleştirilemedi',
                            err instanceof Error ? err.message : ''
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 px-3 py-2 text-xs font-semibold"
                    >
                      Hesabı Anonimleştir (KVKK)
                    </button>
                  </div>
                </div>
                {kvkkSummaryJson && (
                  <pre className="rounded-xl bg-slate-950 text-emerald-300 p-3 text-[11px] max-h-48 overflow-auto font-mono">
                    {kvkkSummaryJson}
                  </pre>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Cancel Modal */}
      {cancelModalTripId && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCancelConfirm}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-lg font-bold text-slate-900">İptal Onayı</h3>
            <p className="text-xs text-slate-600">
              İptal nedeninizi belirtin. Eşleşme yeni yapılmışsa talebi yeniden canlı havuza açabilirsiniz.
            </p>
            <input
              type="text"
              required
              minLength={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="İptal nedeni (örn. Plan değişikliği)"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={reopenOnCancel}
                onChange={(e) => setReopenOnCancel(e.target.checked)}
              />
              Eşleşme iptal edilirse talebi diğer sürücüler için havuza yeniden aç
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelModalTripId(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold"
              >
                İptali Onayla
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Review Modal */}
      {reviewTripId && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitReview}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-lg font-bold text-slate-900">Sürücüyü Değerlendir</h3>
            <div className="flex gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setReviewRating(n)}
                  className={`w-10 h-10 rounded-xl font-bold text-sm border ${
                    reviewRating >= n
                      ? 'bg-amber-400 border-amber-500 text-slate-950'
                      : 'bg-slate-100 border-slate-200 text-slate-400'
                  }`}
                >
                  {n}★
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              value={reviewComment}
              onChange={(e) => setReviewComment(e.target.value)}
              placeholder="Yolculuk deneyiminizi paylaşın..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTripId(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
              >
                Kapat
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold"
              >
                Kaydet
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
