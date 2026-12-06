import React, { useCallback, useEffect, useState } from 'react';
import {
  Radio,
  MapPin,
  Lock,
  Unlock,
  Clock,
  Users,
  Briefcase,
  Car,
  Sparkles,
  CheckCircle2,
  XCircle,
  Play,
  Phone,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  FileText,
  Send,
  Loader2,
  RefreshCw,
  Filter,
} from 'lucide-react';
import { ISTANBUL_REGIONS } from '../../../shared/types';
import type {
  AnonymizedPoolRide,
  DriverProfile,
  FinancialTransaction,
  FullRideDetails,
  UserPublic,
  WsServerEvent,
} from '../../../shared/types';
import { driverApi, type DriverApplicationWithRide } from '../lib/api';
import {
  formatDateTime,
  formatElapsedTimer,
  formatTRY,
  getApplicationStatusMeta,
  getCategoryLabel,
  getRideStatusMeta,
  getVerificationMeta,
} from '../lib/format';
import { useToast } from '../components/ToastContext';

interface DriverDashboardProps {
  user: UserPublic;
  driverProfile: DriverProfile | null;
  onProfileUpdate: (profile: DriverProfile) => void;
  lastWsEvent: WsServerEvent | null;
}

export function DriverDashboard({
  user,
  driverProfile,
  onProfileUpdate,
  lastWsEvent,
}: DriverDashboardProps) {
  const { addToast } = useToast();
  const [activeTab, setActiveTab] = useState<'pool' | 'active' | 'earnings'>('pool');
  const [poolRides, setPoolRides] = useState<AnonymizedPoolRide[]>([]);
  const [myRides, setMyRides] = useState<FullRideDetails[]>([]);
  const [myApps, setMyApps] = useState<DriverApplicationWithRide[]>([]);
  const [earnings, setEarnings] = useState<{
    totalEarnings: number;
    completedCount: number;
    transactions: FinancialTransaction[];
  }>({ totalEarnings: 0, completedCount: 0, transactions: [] });

  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Pool filters
  const [regionFilter, setRegionFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');

  // Inline apply form state
  const [applyingRideId, setApplyingRideId] = useState<string | null>(null);
  const [etaMinutes, setEtaMinutes] = useState<number>(6);
  const [applyNote, setApplyNote] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Vehicle profile edit state
  const [editVehicleMake, setEditVehicleMake] = useState(
    driverProfile?.vehicleMake || ''
  );
  const [editVehicleModel, setEditVehicleModel] = useState(
    driverProfile?.vehicleModel || ''
  );
  const [editVehicleColor, setEditVehicleColor] = useState(
    driverProfile?.vehicleColor || ''
  );
  const [editVehiclePlate, setEditVehiclePlate] = useState(
    driverProfile?.vehiclePlate || ''
  );

  // 1-second ticking timer for live pool cards
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const fetchAll = useCallback(async () => {
    try {
      const [poolRes, ridesRes, appsRes, earnRes] = await Promise.all([
        driverApi.getPool({
          region: regionFilter || undefined,
          category: categoryFilter || undefined,
        }),
        driverApi.getMyRides(),
        driverApi.getMyApplications(),
        driverApi.getEarnings(),
      ]);
      setPoolRides(poolRes.rides);
      setMyRides(ridesRes.rides);
      setMyApps(appsRes.applications);
      setEarnings(earnRes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Veriler yüklenemedi.';
      addToast('error', 'Yükleme Hatası', msg);
    } finally {
      setLoading(false);
    }
  }, [regionFilter, categoryFilter, addToast]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  // Real-time WebSocket pool & match updates
  useEffect(() => {
    if (!lastWsEvent) return;

    if (lastWsEvent.type === 'POOL_RIDE_ADDED') {
      const newRide = lastWsEvent.payload;
      setPoolRides((prev) => {
        if (prev.some((r) => r.id === newRide.id)) return prev;
        return [newRide, ...prev];
      });
      addToast(
        'info',
        'Yeni İş Talebi Havuzda!',
        `${newRide.pickupRegion} → ${newRide.dropoffRegion}`
      );
    } else if (lastWsEvent.type === 'POOL_RIDE_UPDATED') {
      const { rideId, applicationCount, status } = lastWsEvent.payload;
      setPoolRides((prev) =>
        prev.map((r) =>
          r.id === rideId ? { ...r, applicationCount, status } : r
        )
      );
    } else if (lastWsEvent.type === 'POOL_RIDE_REMOVED') {
      const { rideId } = lastWsEvent.payload;
      setPoolRides((prev) => prev.filter((r) => r.id !== rideId));
    } else if (lastWsEvent.type === 'APPLICATION_ACCEPTED') {
      const { ride } = lastWsEvent.payload;
      setPoolRides((prev) => prev.filter((r) => r.id !== ride.id));
      setMyRides((prev) => {
        const exists = prev.some((r) => r.id === ride.id);
        return exists
          ? prev.map((r) => (r.id === ride.id ? ride : r))
          : [ride, ...prev];
      });
      setActiveTab('active');
      addToast(
        'success',
        'Tebrikler! Yolcu Sizi Seçti',
        `${ride.pickupRegion} → ${ride.dropoffRegion} için kilit açıldı!`
      );
    } else if (lastWsEvent.type === 'APPLICATION_REJECTED') {
      const { rideId } = lastWsEvent.payload;
      setMyApps((prev) =>
        prev.map((a) =>
          a.rideId === rideId ? { ...a, status: 'REJECTED' } : a
        )
      );
    } else if (lastWsEvent.type === 'RIDE_STATUS_CHANGED') {
      const { rideId, status, ride } = lastWsEvent.payload;
      if (ride) {
        setMyRides((prev) => prev.map((r) => (r.id === rideId ? ride : r)));
      } else {
        setMyRides((prev) =>
          prev.map((r) => (r.id === rideId ? { ...r, status } : r))
        );
      }
      if (status === 'COMPLETED') {
        driverApi.getEarnings().then(setEarnings).catch(() => {});
      }
    }
  }, [lastWsEvent, addToast]);

  const handleToggleOnline = async () => {
    if (!driverProfile) return;
    setBusyId('online');
    try {
      const { driverProfile: updated } = await driverApi.toggleOnline(
        !driverProfile.isOnline
      );
      onProfileUpdate(updated);
      addToast(
        updated.isOnline ? 'success' : 'info',
        updated.isOnline ? 'Çevrimiçi Oldunuz' : 'Çevrimdışı Oldunuz',
        updated.isOnline
          ? 'Canlı iş havuzundan anlık talepler alabilirsiniz.'
          : 'Yeni iş bildirimleri durduruldu.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Durum değiştirilemedi.';
      addToast('error', 'Hata', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleRegionChange = async (region: string) => {
    setBusyId('region');
    try {
      const { driverProfile: updated } = await driverApi.updateRegion(region);
      onProfileUpdate(updated);
      addToast('info', 'Bölge Güncellendi', `Aktif bölge: ${region}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bölge güncellenemedi.';
      addToast('error', 'Hata', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleApply = async (rideId: string) => {
    setBusyId(`apply-${rideId}`);
    try {
      const { application } = await driverApi.applyToRide(
        rideId,
        etaMinutes,
        applyNote
      );
      setPoolRides((prev) =>
        prev.map((r) =>
          r.id === rideId
            ? {
                ...r,
                hasApplied: true,
                myApplicationStatus: 'PENDING',
                applicationCount: r.applicationCount + 1,
              }
            : r
        )
      );
      setMyApps((prev) => [application, ...prev]);
      setApplyingRideId(null);
      setApplyNote('');
      addToast(
        'success',
        'Başvuru Gönderildi',
        `${etaMinutes} dk varış süresiyle teklifiniz yolcuya iletildi.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Başvuru gönderilemedi.';
      addToast('error', 'Başvuru Hatası', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleStartRide = async (rideId: string) => {
    setBusyId(`start-${rideId}`);
    try {
      const { ride } = await driverApi.startRide(rideId);
      setMyRides((prev) => prev.map((r) => (r.id === rideId ? ride : r)));
      addToast('success', 'Yolculuk Başladı', 'İyi yolculuklar!');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Başlatılamadı.';
      addToast('error', 'Hata', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleCompleteRide = async (rideId: string) => {
    setBusyId(`complete-${rideId}`);
    try {
      const { ride } = await driverApi.completeRide(rideId);
      setMyRides((prev) => prev.map((r) => (r.id === rideId ? ride : r)));
      const earnRes = await driverApi.getEarnings();
      setEarnings(earnRes);
      addToast(
        'success',
        'Yolculuk Tamamlandı',
        `Net kazancınız: ${formatTRY(ride.driverNetEarning)}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Tamamlanamadı.';
      addToast('error', 'Hata', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelRide = async (rideId: string) => {
    setBusyId(`cancel-${rideId}`);
    try {
      const { ride } = await driverApi.cancelRide(rideId, 'Şoför tarafından iptal edildi');
      setMyRides((prev) => prev.map((r) => (r.id === rideId ? ride : r)));
      addToast('warning', 'Yolculuk İptal Edildi', 'Talep iptal edildi.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'İptal edilemedi.';
      addToast('error', 'Hata', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('profile');
    try {
      const { driverProfile: updated } = await driverApi.updateProfile({
        vehicleMake: editVehicleMake,
        vehicleModel: editVehicleModel,
        vehicleColor: editVehicleColor,
        vehiclePlate: editVehiclePlate.toUpperCase(),
      });
      onProfileUpdate(updated);
      addToast('success', 'Araç Bilgileri Güncellendi', 'Profiliniz kaydedildi.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Güncellenemedi.';
      addToast('error', 'Hata', msg);
    } finally {
      setBusyId(null);
    }
  };

  const verMeta = driverProfile
    ? getVerificationMeta(driverProfile.verificationStatus)
    : getVerificationMeta('PENDING');

  const isApproved = driverProfile?.verificationStatus === 'APPROVED';

  const filteredPool = poolRides.filter((r) => {
    if (regionFilter && r.pickupRegion !== regionFilter && r.dropoffRegion !== regionFilter) {
      return false;
    }
    if (categoryFilter && r.category !== categoryFilter) {
      return false;
    }
    return true;
  });

  const activeOrMatchedRides = myRides.filter(
    (r) => r.status === 'MATCHED' || r.status === 'IN_PROGRESS'
  );

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
      {/* Top Status Bar */}
      <div className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-lg sm:text-xl font-bold text-white">
              {user.fullName}
            </h1>
            <span
              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${verMeta.className}`}
            >
              {verMeta.label}
            </span>
          </div>
          {driverProfile && (
            <p className="text-xs text-slate-400">
              {driverProfile.vehicleMake} {driverProfile.vehicleModel} (
              {driverProfile.vehicleYear}) •{' '}
              <span className="font-mono text-slate-200">
                {driverProfile.vehiclePlate}
              </span>{' '}
              • ★ {user.rating.toFixed(1)}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Current Region */}
          <div className="flex items-center gap-2 bg-[#090D16] border border-slate-800 rounded-xl px-3 py-1.5">
            <MapPin className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <select
              value={driverProfile?.currentRegion || ISTANBUL_REGIONS[0]}
              disabled={busyId === 'region'}
              onChange={(e) => handleRegionChange(e.target.value)}
              className="bg-transparent text-xs font-medium text-slate-200 focus:outline-none cursor-pointer"
            >
              {ISTANBUL_REGIONS.map((r) => (
                <option key={r} value={r} className="bg-[#111827]">
                  {r}
                </option>
              ))}
            </select>
          </div>

          {/* Online / Offline Toggle */}
          <button
            type="button"
            disabled={!isApproved || busyId === 'online'}
            onClick={handleToggleOnline}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
              driverProfile?.isOnline
                ? 'bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/20'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            <Radio
              className={`w-4 h-4 ${
                driverProfile?.isOnline ? 'animate-pulse' : ''
              }`}
            />
            {driverProfile?.isOnline ? 'ÇEVRİMİÇİ (Aktif)' : 'ÇEVRİMDIŞI'}
          </button>
        </div>
      </div>

      {/* Verification Warning Banner */}
      {driverProfile && driverProfile.verificationStatus !== 'APPROVED' && (
        <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-bold text-amber-300">
              {driverProfile.verificationStatus === 'PENDING'
                ? 'Belgeleriniz Yönetici Onayı Bekliyor'
                : `Hesap Durumu: ${verMeta.label}`}
            </p>
            <p className="text-amber-200/80">
              {driverProfile.rejectionReason
                ? `Açıklama: ${driverProfile.rejectionReason}`
                : 'Onay süreci tamamlandığında Çevrimiçi olabilir ve Canlı İş Havuzundaki taleplere başvurabilirsiniz.'}
            </p>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 p-1 bg-[#111827] border border-slate-800 rounded-xl">
          <button
            type="button"
            onClick={() => setActiveTab('pool')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center gap-2 ${
              activeTab === 'pool'
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                activeTab === 'pool' ? 'bg-slate-950' : 'bg-emerald-400 animate-pulse'
              }`}
            />
            Canlı İş Havuzu ({filteredPool.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('active')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === 'active'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Aktif Yolculuk & Başvurular ({activeOrMatchedRides.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('earnings')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === 'earnings'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Belgelerim & Kazançlarım
          </button>
        </div>

        <button
          type="button"
          onClick={fetchAll}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#111827] border border-slate-800 hover:bg-slate-800 text-xs font-medium text-slate-300 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Yenile
        </button>
      </div>

      {/* TAB 1: LIVE JOB POOL */}
      {activeTab === 'pool' && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="bg-[#111827] border border-slate-800 rounded-2xl p-3.5 flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <Filter className="w-3.5 h-3.5" />
              Filtrele:
            </div>
            <select
              value={regionFilter}
              onChange={(e) => setRegionFilter(e.target.value)}
              className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-1.5 text-xs text-slate-200"
            >
              <option value="">Tüm İstanbul Bölgeleri</option>
              {ISTANBUL_REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-1.5 text-xs text-slate-200"
            >
              <option value="">Tüm Kategoriler</option>
              <option value="TAXI">Sarı / Turkuaz Taksi</option>
              <option value="PRIVATE_TRANSFER">Özel Transfer (VIP)</option>
            </select>
          </div>

          {loading ? (
            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-12 flex flex-col items-center gap-2 text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
              <span className="text-xs">Canlı iş havuzu yükleniyor...</span>
            </div>
          ) : filteredPool.length === 0 ? (
            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-12 text-center space-y-2">
              <Radio className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-sm font-medium text-slate-300">
                Şu an seçili kriterlerde açık talep yok.
              </p>
              <p className="text-xs text-slate-500">
                Yeni bir yolcu talebi oluşturulduğunda anlık olarak burada belirecektir.
              </p>
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {filteredPool.map((ride) => {
                const isApplying = applyingRideId === ride.id;
                return (
                  <div
                    key={ride.id}
                    className="bg-[#111827] border border-slate-800 hover:border-slate-700 rounded-2xl p-5 flex flex-col justify-between gap-4 transition-all"
                  >
                    <div className="space-y-3">
                      {/* Card Top */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                              ride.category === 'TAXI'
                                ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                                : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                            }`}
                          >
                            {ride.category === 'TAXI' ? (
                              <Car className="w-3 h-3" />
                            ) : (
                              <Sparkles className="w-3 h-3" />
                            )}
                            {getCategoryLabel(ride.category)}
                          </span>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            {ride.applicationCount} başvuru
                          </span>
                        </div>

                        {/* Live Ticking Waiting Timer */}
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#090D16] border border-slate-800 text-xs font-mono font-bold text-sky-400 tabular-nums">
                          <Clock className="w-3.5 h-3.5" />
                          {formatElapsedTimer(ride.createdAt, nowMs)}
                        </div>
                      </div>

                      {/* Route */}
                      <div>
                        <div className="text-base font-bold text-white flex items-center gap-2 flex-wrap">
                          <span>{ride.pickupRegion}</span>
                          <span className="text-slate-500">→</span>
                          <span>{ride.dropoffRegion}</span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-4 text-xs text-slate-400 tabular-nums">
                          <span>~{ride.estimatedDistanceKm} km</span>
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3.5 h-3.5" /> {ride.passengerCount} Yolcu
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Briefcase className="w-3.5 h-3.5" /> {ride.luggageCount} Bavul
                          </span>
                        </div>
                      </div>

                      {/* Estimated Price & Net Earning Band */}
                      <div className="grid grid-cols-2 gap-2.5 bg-[#090D16] border border-slate-800/90 rounded-xl p-3">
                        <div>
                          <div className="text-[10px] text-slate-400">
                            Tahmini Yolcu Ücreti
                          </div>
                          <div className="text-sm font-semibold text-slate-200 tabular-nums">
                            {formatTRY(ride.estimatedPriceMin)} –{' '}
                            {formatTRY(ride.estimatedPriceMax)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-emerald-400 font-medium">
                            Tahmini Net Kazancınız
                          </div>
                          <div className="text-sm font-bold text-emerald-400 tabular-nums">
                            {formatTRY(ride.estimatedDriverEarningMin)} –{' '}
                            {formatTRY(ride.estimatedDriverEarningMax)}
                          </div>
                        </div>
                      </div>

                      {/* Strict Pre-Match Privacy Lock Indicator */}
                      <div className="flex items-center gap-2 text-[11px] text-slate-400 bg-slate-900/80 border border-slate-800/80 rounded-lg px-3 py-2">
                        <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>
                          Özel adres, yolcu adı ve kesin ücret eşleşme sonrası açılır
                        </span>
                      </div>
                    </div>

                    {/* Apply Action */}
                    {ride.hasApplied ? (
                      <div className="flex items-center justify-center gap-2 py-2.5 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-300 text-xs font-bold">
                        <CheckCircle2 className="w-4 h-4" />
                        Başvuruldu — Yolcu Seçimi Bekleniyor
                      </div>
                    ) : isApplying ? (
                      <div className="rounded-xl bg-[#090D16] border border-emerald-500/40 p-3 space-y-2.5">
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">
                              Varış (dk)
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={60}
                              value={etaMinutes}
                              onChange={(e) => setEtaMinutes(Number(e.target.value))}
                              className="w-full rounded-lg bg-[#111827] border border-slate-700 px-2.5 py-1.5 text-xs text-white tabular-nums"
                            />
                          </div>
                          <div className="col-span-2">
                            <label className="block text-[10px] text-slate-400 mb-1">
                              Yolcuya Kısa Not
                            </label>
                            <input
                              type="text"
                              value={applyNote}
                              onChange={(e) => setApplyNote(e.target.value)}
                              placeholder="Örn: Bölgedeyim, hemen çıkabilirim"
                              className="w-full rounded-lg bg-[#111827] border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                            />
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busyId === `apply-${ride.id}`}
                            onClick={() => handleApply(ride.id)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold cursor-pointer"
                          >
                            {busyId === `apply-${ride.id}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <>
                                <Send className="w-3.5 h-3.5" />
                                Teklifi Gönder
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setApplyingRideId(null)}
                            className="px-3 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs cursor-pointer"
                          >
                            Vazgeç
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={!isApproved || !driverProfile?.isOnline}
                        onClick={() => setApplyingRideId(ride.id)}
                        className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-bold transition-all cursor-pointer disabled:cursor-not-allowed"
                      >
                        {!isApproved
                          ? 'Onay Bekleniyor'
                          : !driverProfile?.isOnline
                          ? 'Başvurmak İçin Çevrimiçi Olun'
                          : 'Başvur (Teklif Gönder)'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ACTIVE RIDES & MY APPLICATIONS */}
      {activeTab === 'active' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-4">
            <h2 className="text-base font-bold text-white">
              Eşleşen & Tamamlanan Yolculuklarım ({myRides.length})
            </h2>
            {myRides.length === 0 ? (
              <div className="bg-[#111827] border border-slate-800 rounded-2xl p-8 text-center text-xs text-slate-400">
                Henüz eşleştiğiniz bir yolculuk bulunmuyor.
              </div>
            ) : (
              myRides.map((ride) => {
                const statusMeta = getRideStatusMeta(ride.status);
                const isUnlocked =
                  ride.status === 'MATCHED' ||
                  ride.status === 'IN_PROGRESS' ||
                  ride.status === 'COMPLETED';

                return (
                  <div
                    key={ride.id}
                    className="bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${statusMeta.className}`}
                          >
                            {statusMeta.label}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {formatDateTime(ride.createdAt)}
                          </span>
                        </div>
                        <div className="text-base font-bold text-white mt-1.5">
                          {ride.pickupRegion} → {ride.dropoffRegion}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-slate-400">Net Kazancınız</div>
                        <div className="text-lg font-bold text-emerald-400 tabular-nums">
                          {formatTRY(ride.driverNetEarning)}
                        </div>
                        <div className="text-[10px] text-slate-500 tabular-nums">
                          Toplam: {formatTRY(ride.exactPrice)}
                        </div>
                      </div>
                    </div>

                    {isUnlocked && (
                      <div className="rounded-xl bg-emerald-500/5 border border-emerald-500/25 p-4 space-y-2.5 text-xs">
                        <div className="flex items-center gap-1.5 text-emerald-400 font-bold">
                          <Unlock className="w-3.5 h-3.5" />
                          Kilit Açıldı — Yolcu & Adres Bilgileri
                        </div>
                        <div className="grid sm:grid-cols-2 gap-2">
                          <div>
                            <span className="text-slate-400">Yolcu:</span>{' '}
                            <span className="font-semibold text-white">
                              {ride.passengerName}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Phone className="w-3.5 h-3.5 text-emerald-400" />
                            <a
                              href={`tel:${ride.passengerPhone}`}
                              className="text-slate-200 hover:underline tabular-nums"
                            >
                              {ride.passengerPhone}
                            </a>
                          </div>
                        </div>
                        <div className="space-y-1 pt-1 border-t border-emerald-500/15">
                          <div>
                            <span className="text-emerald-400 font-medium">
                              Alış Adresi:
                            </span>{' '}
                            <span className="text-slate-200">{ride.pickupAddress}</span>
                          </div>
                          <div>
                            <span className="text-sky-400 font-medium">
                              Varış Adresi:
                            </span>{' '}
                            <span className="text-slate-200">{ride.dropoffAddress}</span>
                          </div>
                          {ride.passengerNotes && (
                            <div className="text-amber-300/90 italic">
                              Not: {ride.passengerNotes}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {(ride.status === 'MATCHED' || ride.status === 'IN_PROGRESS') && (
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {ride.status === 'MATCHED' && (
                          <button
                            type="button"
                            disabled={busyId === `start-${ride.id}`}
                            onClick={() => handleStartRide(ride.id)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Yolculuğu Başlat
                          </button>
                        )}
                        {ride.status === 'IN_PROGRESS' && (
                          <button
                            type="button"
                            disabled={busyId === `complete-${ride.id}`}
                            onClick={() => handleCompleteRide(ride.id)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Yolculuğu Tamamla
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === `cancel-${ride.id}`}
                          onClick={() => handleCancelRide(ride.id)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          İptal Et
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="lg:col-span-5 space-y-4">
            <h2 className="text-base font-bold text-white">
              Son Başvurularım ({myApps.length})
            </h2>
            <div className="space-y-2.5">
              {myApps.length === 0 ? (
                <div className="bg-[#111827] border border-slate-800 rounded-2xl p-6 text-center text-xs text-slate-400">
                  Henüz bir talebe başvurmadınız.
                </div>
              ) : (
                myApps.map((app) => {
                  const meta = getApplicationStatusMeta(app.status);
                  return (
                    <div
                      key={app.id}
                      className="bg-[#111827] border border-slate-800 rounded-xl p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate">
                          {app.pickupRegion && app.dropoffRegion
                            ? `${app.pickupRegion} → ${app.dropoffRegion}`
                            : `Talep #${app.rideId.slice(0, 8)}`}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          Varış: {app.etaMinutes} dk • {formatDateTime(app.createdAt)}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 text-[10px] font-semibold px-2.5 py-0.5 rounded-full ${meta.className}`}
                      >
                        {meta.label}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: DOCUMENTS & EARNINGS */}
      {activeTab === 'earnings' && (
        <div className="grid lg:grid-cols-12 gap-6">
          {/* Earnings */}
          <div className="lg:col-span-7 space-y-4">
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="bg-[#111827] border border-slate-800 rounded-2xl p-5">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <Wallet className="w-4 h-4 text-emerald-400" />
                  Toplam Net Kazanç
                </div>
                <div className="text-2xl font-extrabold text-emerald-400 mt-2 tabular-nums">
                  {formatTRY(earnings.totalEarnings)}
                </div>
              </div>
              <div className="bg-[#111827] border border-slate-800 rounded-2xl p-5">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <CheckCircle2 className="w-4 h-4 text-sky-400" />
                  Tamamlanan Yolculuk
                </div>
                <div className="text-2xl font-extrabold text-white mt-2 tabular-nums">
                  {earnings.completedCount}
                </div>
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white">Kazanç Geçmişi</h3>
              {earnings.transactions.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Henüz tamamlanmış bir ödeme kaydı yok.
                </p>
              ) : (
                <div className="space-y-2">
                  {earnings.transactions.map((tx) => (
                    <div
                      key={tx.id}
                      className="flex items-center justify-between bg-[#090D16] border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <div className="font-medium text-slate-200">
                          {tx.description}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {formatDateTime(tx.createdAt)}
                        </div>
                      </div>
                      <div className="font-bold text-emerald-400 tabular-nums">
                        +{formatTRY(tx.amount)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Documents & Vehicle Profile */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <FileText className="w-4 h-4 text-amber-400" />
                  Belgelerim & Doğrulama
                </h3>
                <span
                  className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full ${verMeta.className}`}
                >
                  {verMeta.label}
                </span>
              </div>

              {driverProfile && (
                <div className="space-y-2 text-xs">
                  {[
                    ['Kimlik Belgesi', driverProfile.identityDocUrl],
                    ['Sürücü Belgesi (Ehliyet)', driverProfile.driverLicenseDocUrl],
                    ['Araç Ruhsatı', driverProfile.vehicleRegistrationDocUrl],
                    ['Zorunlu Trafik Sigortası', driverProfile.insuranceDocUrl],
                    ['Ticari / Yetki Belgesi', driverProfile.transportPermitDocUrl],
                  ].map(([label, url]) => (
                    <div
                      key={label}
                      className="flex items-center justify-between bg-[#090D16] border border-slate-800 rounded-lg px-3 py-2"
                    >
                      <span className="text-slate-300">{label}</span>
                      <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {url ? 'Yüklendi' : 'Eksik'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleUpdateVehicle} className="space-y-3 pt-3 border-t border-slate-800">
                <h4 className="text-xs font-bold text-slate-200">
                  Araç Bilgilerini Güncelle
                </h4>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={editVehicleMake}
                    onChange={(e) => setEditVehicleMake(e.target.value)}
                    placeholder="Marka"
                    className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={editVehicleModel}
                    onChange={(e) => setEditVehicleModel(e.target.value)}
                    placeholder="Model"
                    className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={editVehicleColor}
                    onChange={(e) => setEditVehicleColor(e.target.value)}
                    placeholder="Renk"
                    className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={editVehiclePlate}
                    onChange={(e) => setEditVehiclePlate(e.target.value)}
                    placeholder="Plaka"
                    className="rounded-lg bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-white uppercase"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyId === 'profile'}
                  className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer"
                >
                  Bilgileri Kaydet
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
