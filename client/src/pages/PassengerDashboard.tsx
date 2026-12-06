import React, { useCallback, useEffect, useState } from 'react';
import {
  MapPin,
  Navigation,
  Car,
  Sparkles,
  Users,
  Briefcase,
  CreditCard,
  Banknote,
  Lock,
  ShieldCheck,
  Star,
  Clock,
  Phone,
  CheckCircle2,
  XCircle,
  Loader2,
  Plus,
  RefreshCw,
  Award,
  LifeBuoy,
} from 'lucide-react';
import { ISTANBUL_REGIONS } from '../../../shared/types';
import type {
  DriverLocationUpdate,
  FullRideDetails,
  RideApplicationView,
  UserPublic,
  VehicleCategory,
  WsServerEvent,
} from '../../../shared/types';
import { passengerApi } from '../lib/api';
import {
  formatDateTime,
  formatTRY,
  getCategoryLabel,
  getRideStatusMeta,
} from '../lib/format';
import { useToast } from '../components/ToastContext';
import { LiveRouteTracker } from '../components/LiveRouteTracker';
import { SupportPanel } from '../components/SupportPanel';

interface PassengerDashboardProps {
  user: UserPublic;
  lastWsEvent: WsServerEvent | null;
}

export function PassengerDashboard({ user, lastWsEvent }: PassengerDashboardProps) {
  const { addToast } = useToast();
  const [activeTab, setActiveTab] = useState<'rides' | 'support'>('rides');
  const [rides, setRides] = useState<FullRideDetails[]>([]);
  const [appsByRide, setAppsByRide] = useState<Record<string, RideApplicationView[]>>({});
  const [driverLocations, setDriverLocations] = useState<
    Record<string, DriverLocationUpdate>
  >({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Create Ride Form State
  const [pickupRegion, setPickupRegion] = useState<string>(ISTANBUL_REGIONS[0]);
  const [pickupAddress, setPickupAddress] = useState('');
  const [dropoffRegion, setDropoffRegion] = useState<string>(ISTANBUL_REGIONS[9]);
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [category, setCategory] = useState<VehicleCategory>('TAXI');
  const [passengerCount, setPassengerCount] = useState(1);
  const [luggageCount, setLuggageCount] = useState(1);
  const [paymentMethod, setPaymentMethod] = useState<'CARD' | 'CASH'>('CARD');
  const [vehicleRequirements, setVehicleRequirements] = useState('');
  const [passengerNotes, setPassengerNotes] = useState('');

  // Rating State per ride
  const [ratingValues, setRatingValues] = useState<Record<string, number>>({});
  const [ratingComments, setRatingComments] = useState<Record<string, string>>({});
  const [ratedRides, setRatedRides] = useState<Record<string, boolean>>({});

  const fetchRidesAndApps = useCallback(async () => {
    try {
      const { rides: myRides } = await passengerApi.getMyRides();
      setRides(myRides);

      const openRides = myRides.filter((r) => r.status === 'OPEN');
      if (openRides.length > 0) {
        const entries = await Promise.all(
          openRides.map(async (r) => {
            try {
              const { applications } = await passengerApi.getRideApplications(r.id);
              return [r.id, applications] as const;
            } catch {
              return [r.id, [] as RideApplicationView[]] as const;
            }
          })
        );
        setAppsByRide((prev) => {
          const next = { ...prev };
          for (const [id, apps] of entries) {
            next[id] = apps;
          }
          return next;
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Talepler yüklenemedi.';
      addToast('error', 'Yükleme Hatası', msg);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    fetchRidesAndApps();
  }, [fetchRidesAndApps]);

  // Real-time WebSocket updates
  useEffect(() => {
    if (!lastWsEvent) return;

    if (lastWsEvent.type === 'APPLICATION_RECEIVED') {
      const app = lastWsEvent.payload;
      setAppsByRide((prev) => {
        const current = prev[app.rideId] || [];
        if (current.some((a) => a.id === app.id)) return prev;
        return { ...prev, [app.rideId]: [app, ...current] };
      });
      setRides((prev) =>
        prev.map((r) =>
          r.id === app.rideId
            ? { ...r, applicationCount: r.applicationCount + 1 }
            : r
        )
      );
      addToast(
        'info',
        'Yeni Şoför Başvurusu!',
        `${app.driverName} (${app.etaMinutes} dk) talebinize başvurdu.`
      );
    } else if (lastWsEvent.type === 'RIDE_STATUS_CHANGED') {
      const { rideId, status, ride } = lastWsEvent.payload;
      if (ride) {
        setRides((prev) => prev.map((r) => (r.id === rideId ? ride : r)));
      } else {
        setRides((prev) =>
          prev.map((r) => (r.id === rideId ? { ...r, status } : r))
        );
      }
      const meta = getRideStatusMeta(status);
      addToast('info', 'Yolculuk Durumu Güncellendi', `Yeni durum: ${meta.label}`);
    } else if (lastWsEvent.type === 'APPLICATION_ACCEPTED') {
      const { ride } = lastWsEvent.payload;
      setRides((prev) => prev.map((r) => (r.id === ride.id ? ride : r)));
    } else if (lastWsEvent.type === 'DRIVER_LOCATION_UPDATED') {
      const loc = lastWsEvent.payload;
      setDriverLocations((prev) => ({ ...prev, [loc.rideId]: loc }));
    }
  }, [lastWsEvent, addToast]);

  const handleCreateRide = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pickupAddress.trim() || !dropoffAddress.trim()) {
      addToast('warning', 'Eksik Bilgi', 'Lütfen alış ve varış açık adreslerini girin.');
      return;
    }
    setSubmitting(true);
    try {
      const { ride } = await passengerApi.createRide({
        pickupRegion,
        pickupAddress: pickupAddress.trim(),
        dropoffRegion,
        dropoffAddress: dropoffAddress.trim(),
        category,
        passengerCount,
        luggageCount,
        paymentMethod,
        vehicleRequirements: vehicleRequirements.trim(),
        passengerNotes: passengerNotes.trim(),
        requestedTimeLabel: 'Hemen',
      });
      setRides((prev) => [ride, ...prev]);
      setAppsByRide((prev) => ({ ...prev, [ride.id]: [] }));
      setPickupAddress('');
      setDropoffAddress('');
      setPassengerNotes('');
      setVehicleRequirements('');
      addToast(
        'success',
        'Talep Havuza Yayınlandı',
        `${pickupRegion} → ${dropoffRegion} talebiniz canlı şoför havuzuna düştü.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Talep oluşturulamadı.';
      addToast('error', 'Talep Hatası', msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSelectDriver = async (rideId: string, applicationId: string) => {
    setActionBusyId(applicationId);
    try {
      const { ride } = await passengerApi.selectDriver(rideId, applicationId);
      setRides((prev) => prev.map((r) => (r.id === rideId ? ride : r)));
      addToast(
        'success',
        'Şoför Seçildi & Eşleşme Tamamlandı!',
        `${ride.matchedDriver?.fullName || 'Şoför'} ile eşleştiniz. İletişim ve plaka bilgileri açıldı.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Eşleşme başarısız.';
      addToast('error', 'Hata', msg);
    } finally {
      setActionBusyId(null);
    }
  };

  const handleCancelRide = async (rideId: string) => {
    setActionBusyId(rideId);
    try {
      const { ride } = await passengerApi.cancelRide(rideId, 'Yolcu tarafından iptal edildi');
      setRides((prev) => prev.map((r) => (r.id === rideId ? ride : r)));
      addToast('warning', 'Talep İptal Edildi', 'Yolculuk talebiniz iptal edildi.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'İptal edilemedi.';
      addToast('error', 'Hata', msg);
    } finally {
      setActionBusyId(null);
    }
  };

  const handleCompleteRide = async (rideId: string) => {
    setActionBusyId(rideId);
    try {
      const { ride } = await passengerApi.completeRide(rideId);
      setRides((prev) => prev.map((r) => (r.id === rideId ? ride : r)));
      addToast('success', 'Yolculuk Tamamlandı', 'Güvenli yolculuk için teşekkürler!');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Tamamlanamadı.';
      addToast('error', 'Hata', msg);
    } finally {
      setActionBusyId(null);
    }
  };

  const handleRateRide = async (rideId: string) => {
    const rating = ratingValues[rideId] ?? 5;
    const comment = ratingComments[rideId] ?? '';
    setActionBusyId(`rate-${rideId}`);
    try {
      await passengerApi.rateRide(rideId, rating, comment);
      setRatedRides((prev) => ({ ...prev, [rideId]: true }));
      addToast('success', 'Değerlendirme Kaydedildi', `${rating} yıldız puanınız iletildi.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Puanlama gönderilemedi.';
      addToast('error', 'Hata', msg);
    } finally {
      setActionBusyId(null);
    }
  };

  const activeStepIndex = (status: FullRideDetails['status']) => {
    if (status === 'OPEN') return 0;
    if (status === 'MATCHED') return 1;
    if (status === 'IN_PROGRESS') return 2;
    if (status === 'COMPLETED') return 3;
    return -1;
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
      {/* Header Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-[#111827] border border-slate-800 rounded-2xl p-5">
        <div>
          <h1 className="text-xl font-bold text-white">
            Merhaba, {user.fullName}
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
            Yolculuk talebi oluşturun, canlı havuzdan gelen onaylı şoför tekliflerini karşılaştırıp seçin.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="px-3.5 py-2 rounded-xl bg-[#090D16] border border-slate-800 text-xs">
            <span className="text-slate-400">Tamamlanan:</span>{' '}
            <span className="font-semibold text-emerald-400 tabular-nums">
              {user.completedTrips} Yolculuk
            </span>
          </div>
          <button
            type="button"
            onClick={fetchRidesAndApps}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Yenile
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1.5 p-1 bg-[#111827] border border-slate-800 rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('rides')}
          className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-2 ${
            activeTab === 'rides'
              ? 'bg-emerald-500 text-slate-950'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Car className="w-3.5 h-3.5" />
          Yolculuklarım & Yeni Talep ({rides.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('support')}
          className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-2 ${
            activeTab === 'support'
              ? 'bg-sky-500 text-slate-950'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <LifeBuoy className="w-3.5 h-3.5" />
          Destek & Şikâyet
        </button>
      </div>

      {activeTab === 'support' ? (
        <SupportPanel rides={rides} lastWsEvent={lastWsEvent} />
      ) : (
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Left: Create Ride Request Form */}
        <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Plus className="w-4 h-4 text-emerald-400" />
              Yeni Yolculuk Talebi
            </h2>
            <span className="inline-flex items-center gap-1 text-[11px] text-sky-400 bg-sky-500/10 border border-sky-500/25 px-2.5 py-1 rounded-full">
              <Lock className="w-3 h-3" />
              Adres Gizliliği Aktif
            </span>
          </div>

          <form onSubmit={handleCreateRide} className="space-y-4">
            {/* Category */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setCategory('TAXI')}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                  category === 'TAXI'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                    : 'border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'
                }`}
              >
                <Car className="w-4 h-4" />
                Taksi
              </button>
              <button
                type="button"
                onClick={() => setCategory('PRIVATE_TRANSFER')}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                  category === 'PRIVATE_TRANSFER'
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'
                }`}
              >
                <Sparkles className="w-4 h-4" />
                Özel Transfer (VIP)
              </button>
            </div>

            {/* Pickup */}
            <div className="space-y-2 rounded-xl bg-[#090D16] border border-slate-800/90 p-3.5">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                <MapPin className="w-3.5 h-3.5" />
                Alış Noktası
              </label>
              <select
                value={pickupRegion}
                onChange={(e) => setPickupRegion(e.target.value)}
                className="w-full rounded-lg bg-[#111827] border border-slate-700 px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
              >
                {ISTANBUL_REGIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={pickupAddress}
                onChange={(e) => setPickupAddress(e.target.value)}
                placeholder="Açık adres (örn: Caferağa Mah. Moda Cad. No:42)"
                className="w-full rounded-lg bg-[#111827] border border-slate-700 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
              <p className="text-[10px] text-slate-500 flex items-center gap-1">
                <Lock className="w-3 h-3 text-slate-400" />
                Açık adresiniz eşleşme onaylanana kadar şoförlere gösterilmez.
              </p>
            </div>

            {/* Dropoff */}
            <div className="space-y-2 rounded-xl bg-[#090D16] border border-slate-800/90 p-3.5">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-sky-400">
                <Navigation className="w-3.5 h-3.5" />
                Varış Noktası
              </label>
              <select
                value={dropoffRegion}
                onChange={(e) => setDropoffRegion(e.target.value)}
                className="w-full rounded-lg bg-[#111827] border border-slate-700 px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
              >
                {ISTANBUL_REGIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={dropoffAddress}
                onChange={(e) => setDropoffAddress(e.target.value)}
                placeholder="Varış açık adresi (örn: Terminal Dış Hatlar Gidiş)"
                className="w-full rounded-lg bg-[#111827] border border-slate-700 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>

            {/* Counts & Payment */}
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="flex items-center gap-1 text-[11px] text-slate-400 mb-1">
                  <Users className="w-3 h-3" /> Yolcu
                </label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={passengerCount}
                  onChange={(e) => setPassengerCount(Number(e.target.value))}
                  className="w-full rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 tabular-nums"
                />
              </div>
              <div>
                <label className="flex items-center gap-1 text-[11px] text-slate-400 mb-1">
                  <Briefcase className="w-3 h-3" /> Bavul
                </label>
                <input
                  type="number"
                  min={0}
                  max={15}
                  value={luggageCount}
                  onChange={(e) => setLuggageCount(Number(e.target.value))}
                  className="w-full rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Ödeme
                </label>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('CARD')}
                    className={`flex items-center justify-center py-2 rounded-lg border text-[11px] font-medium cursor-pointer ${
                      paymentMethod === 'CARD'
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-800 bg-[#090D16] text-slate-400'
                    }`}
                    title="Kart"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('CASH')}
                    className={`flex items-center justify-center py-2 rounded-lg border text-[11px] font-medium cursor-pointer ${
                      paymentMethod === 'CASH'
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-800 bg-[#090D16] text-slate-400'
                    }`}
                    title="Nakit"
                  >
                    <Banknote className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={vehicleRequirements}
                onChange={(e) => setVehicleRequirements(e.target.value)}
                placeholder="Araç tercihi (örn: Geniş bagaj)"
                className="w-full rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
              />
              <input
                type="text"
                value={passengerNotes}
                onChange={(e) => setPassengerNotes(e.target.value)}
                placeholder="Şoföre not (eşleşme sonrası görünür)"
                className="w-full rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold py-3 text-sm transition-all cursor-pointer disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>Talebi Canlı Havuza Gönder</span>
                </>
              )}
            </button>
          </form>
        </div>

        {/* Right: My Rides & Live Applications */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-white">
              Yolculuklarım & Canlı Başvurular ({rides.length})
            </h2>
          </div>

          {loading ? (
            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-10 flex flex-col items-center justify-center text-slate-400 gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
              <span className="text-xs">Talepleriniz yükleniyor...</span>
            </div>
          ) : rides.length === 0 ? (
            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-10 text-center space-y-2">
              <Car className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-sm font-medium text-slate-300">
                Henüz bir yolculuk talebiniz yok.
              </p>
              <p className="text-xs text-slate-500">
                Soldaki formdan yeni bir talep oluşturarak onaylı şoförlerden anlık teklif alabilirsiniz.
              </p>
            </div>
          ) : (
            rides.map((ride) => {
              const statusMeta = getRideStatusMeta(ride.status);
              const apps = appsByRide[ride.id] || [];
              const stepIdx = activeStepIndex(ride.status);

              return (
                <div
                  key={ride.id}
                  className="bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-4"
                >
                  {/* Ride Header */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${statusMeta.className}`}
                        >
                          {statusMeta.label}
                        </span>
                        <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300">
                          {getCategoryLabel(ride.category)}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {formatDateTime(ride.createdAt)}
                        </span>
                      </div>
                      <div className="text-sm sm:text-base font-bold text-white flex items-center gap-2 pt-1">
                        <span>{ride.pickupRegion}</span>
                        <span className="text-slate-500">→</span>
                        <span>{ride.dropoffRegion}</span>
                      </div>
                      <p className="text-xs text-slate-400">
                        {ride.pickupAddress} → {ride.dropoffAddress}
                      </p>
                    </div>

                    <div className="text-right">
                      <div className="text-lg font-bold text-emerald-400 tabular-nums">
                        {formatTRY(ride.exactPrice)}
                      </div>
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        ~{ride.estimatedDistanceKm} km •{' '}
                        {ride.paymentMethod === 'CARD' ? 'Kart' : 'Nakit'}
                      </div>
                    </div>
                  </div>

                  {/* Stepper for active rides */}
                  {stepIdx >= 0 && (
                    <div className="grid grid-cols-4 gap-1.5 pt-1">
                      {['Havuzda', 'Eşleşti', 'Yolculukta', 'Tamamlandı'].map(
                        (label, idx) => (
                          <div key={label} className="space-y-1">
                            <div
                              className={`h-1.5 rounded-full transition-colors ${
                                idx <= stepIdx ? 'bg-emerald-500' : 'bg-slate-800'
                              }`}
                            />
                            <div
                              className={`text-[10px] font-medium ${
                                idx <= stepIdx ? 'text-emerald-400' : 'text-slate-500'
                              }`}
                            >
                              {label}
                            </div>
                          </div>
                        )
                      )}
                    </div>
                  )}

                  {/* OPEN: Live Driver Applications */}
                  {ride.status === 'OPEN' && (
                    <div className="space-y-3 pt-2 border-t border-slate-800/80">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-sky-400 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
                          Gelen Şoför Başvuruları ({apps.length})
                        </span>
                        <button
                          type="button"
                          disabled={actionBusyId === ride.id}
                          onClick={() => handleCancelRide(ride.id)}
                          className="text-xs text-rose-400 hover:text-rose-300 font-medium cursor-pointer"
                        >
                          Talebi İptal Et
                        </button>
                      </div>

                      {apps.length === 0 ? (
                        <div className="rounded-xl bg-[#090D16] border border-slate-800/80 p-4 text-center text-xs text-slate-400">
                          Talebiniz canlı havuzda. Çevrimiçi şoförlerin başvuruları anlık olarak burada görünecektir...
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {apps.map((app) => (
                            <div
                              key={app.id}
                              className="rounded-xl bg-[#090D16] border border-slate-800 hover:border-emerald-500/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all"
                            >
                              <div className="space-y-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-sm font-bold text-white">
                                    {app.driverName}
                                  </span>
                                  {app.isVerified && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                                      <ShieldCheck className="w-3 h-3" />
                                      Onaylı
                                    </span>
                                  )}
                                  <span className="inline-flex items-center gap-1 text-xs text-amber-400 font-semibold tabular-nums">
                                    <Star className="w-3.5 h-3.5 fill-amber-400" />
                                    {app.driverRating.toFixed(1)}
                                  </span>
                                  <span className="text-[11px] text-slate-400 tabular-nums">
                                    ({app.driverCompletedTrips} yolculuk)
                                  </span>
                                </div>

                                <div className="text-xs text-slate-300 flex items-center gap-2 flex-wrap">
                                  <span>
                                    {app.vehicleMake} {app.vehicleModel} ({app.vehicleYear}) •{' '}
                                    {app.vehicleColor}
                                  </span>
                                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 font-mono text-[11px]">
                                    {app.vehiclePlateMasked}
                                  </span>
                                </div>

                                {app.note && (
                                  <p className="text-[11px] text-slate-400 italic">
                                    “{app.note}”
                                  </p>
                                )}
                              </div>

                              <div className="flex items-center gap-3 shrink-0">
                                <div className="text-right">
                                  <div className="inline-flex items-center gap-1 text-xs font-bold text-sky-400 tabular-nums">
                                    <Clock className="w-3.5 h-3.5" />
                                    {app.etaMinutes} dk
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    Tahmini Varış
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={actionBusyId === app.id}
                                  onClick={() => handleSelectDriver(ride.id, app.id)}
                                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition-all cursor-pointer disabled:opacity-60"
                                >
                                  {actionBusyId === app.id ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                  ) : (
                                    'Şoförü Seç & Eşleş'
                                  )}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* MATCHED / IN_PROGRESS: Unlocked Driver Details */}
                  {(ride.status === 'MATCHED' || ride.status === 'IN_PROGRESS') &&
                    ride.matchedDriver && (
                      <div className="rounded-xl bg-emerald-500/5 border border-emerald-500/30 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <ShieldCheck className="w-4 h-4 text-emerald-400" />
                            <span className="text-xs font-bold text-emerald-300">
                              Eşleşen Şoför Bilgileri (Kilit Açıldı)
                            </span>
                          </div>
                          <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 border border-slate-700 font-mono text-xs font-bold text-white">
                            {ride.matchedDriver.vehiclePlate}
                          </span>
                        </div>

                        <div className="grid sm:grid-cols-2 gap-3 text-xs">
                          <div className="space-y-1">
                            <div className="font-bold text-sm text-white">
                              {ride.matchedDriver.fullName}
                            </div>
                            <div className="text-slate-300 flex items-center gap-1.5">
                              <Phone className="w-3.5 h-3.5 text-emerald-400" />
                              <a
                                href={`tel:${ride.matchedDriver.phone}`}
                                className="hover:underline tabular-nums"
                              >
                                {ride.matchedDriver.phone}
                              </a>
                            </div>
                          </div>
                          <div className="space-y-1 sm:text-right">
                            <div className="text-slate-200 font-medium">
                              {ride.matchedDriver.vehicleMake}{' '}
                              {ride.matchedDriver.vehicleModel} (
                              {ride.matchedDriver.vehicleYear}) •{' '}
                              {ride.matchedDriver.vehicleColor}
                            </div>
                            <div className="text-amber-400 font-semibold tabular-nums">
                              ★ {ride.matchedDriver.rating.toFixed(1)} •{' '}
                              {ride.matchedDriver.completedTrips} yolculuk
                            </div>
                          </div>
                        </div>

                        <LiveRouteTracker
                          pickupRegion={ride.pickupRegion}
                          dropoffRegion={ride.dropoffRegion}
                          driverLocation={driverLocations[ride.id] ?? null}
                          status={ride.status}
                        />

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-emerald-500/20">
                          {ride.status === 'IN_PROGRESS' && (
                            <button
                              type="button"
                              disabled={actionBusyId === ride.id}
                              onClick={() => handleCompleteRide(ride.id)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Yolculuğu Tamamla
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={actionBusyId === ride.id}
                            onClick={() => handleCancelRide(ride.id)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-semibold cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            İptal Et
                          </button>
                        </div>
                      </div>
                    )}

                  {/* COMPLETED: Exact Price & Rating */}
                  {ride.status === 'COMPLETED' && (
                    <div className="rounded-xl bg-[#090D16] border border-slate-800 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 text-emerald-400 font-semibold">
                          <CheckCircle2 className="w-4 h-4" />
                          Yolculuk Tamamlandı ({formatDateTime(ride.completedAt)})
                        </div>
                        <div className="text-slate-400 tabular-nums">
                          Ücret:{' '}
                          <span className="text-white font-bold">
                            {formatTRY(ride.exactPrice)}
                          </span>{' '}
                          • Ödeme: {ride.paymentStatus === 'PAID' ? 'Ödendi' : 'Bekliyor'}
                        </div>
                      </div>

                      {!ratedRides[ride.id] ? (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-2 border-t border-slate-800/80">
                          <div className="flex items-center gap-1">
                            {[1, 2, 3, 4, 5].map((star) => {
                              const current = ratingValues[ride.id] ?? 5;
                              return (
                                <button
                                  key={star}
                                  type="button"
                                  onClick={() =>
                                    setRatingValues((prev) => ({
                                      ...prev,
                                      [ride.id]: star,
                                    }))
                                  }
                                  className="p-1 cursor-pointer"
                                >
                                  <Star
                                    className={`w-4 h-4 ${
                                      star <= current
                                        ? 'text-amber-400 fill-amber-400'
                                        : 'text-slate-600'
                                    }`}
                                  />
                                </button>
                              );
                            })}
                          </div>
                          <input
                            type="text"
                            value={ratingComments[ride.id] || ''}
                            onChange={(e) =>
                              setRatingComments((prev) => ({
                                ...prev,
                                [ride.id]: e.target.value,
                              }))
                            }
                            placeholder="Yorum ekle (opsiyonel)"
                            className="flex-1 rounded-lg bg-[#111827] border border-slate-700 px-3 py-1.5 text-xs text-slate-100"
                          />
                          <button
                            type="button"
                            disabled={actionBusyId === `rate-${ride.id}`}
                            onClick={() => handleRateRide(ride.id)}
                            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
                          >
                            <Award className="w-3.5 h-3.5" />
                            Puanla
                          </button>
                        </div>
                      ) : (
                        <div className="text-xs text-emerald-400 font-medium pt-1">
                          ★ Değerlendirmeniz için teşekkürler!
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
      )}
    </div>
  );
}
