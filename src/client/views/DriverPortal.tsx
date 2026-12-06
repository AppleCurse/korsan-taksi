import React, { useCallback, useEffect, useState } from 'react';
import {
  Radio,
  FileCheck2,
  Car,
  Wallet,
  Send,
  ShieldAlert,
  CheckCircle2,
  Phone,
  MapPin,
  Lock,
  Upload,
  LogOut,
  RefreshCw,
  Wifi,
  WifiOff,
  Star,
  Navigation,
  ExternalLink,
  HelpCircle,
  Download,
} from 'lucide-react';
import {
  DOCUMENT_TYPES,
  ISTANBUL_REGIONS,
  VEHICLE_CATEGORIES,
  VEHICLE_REQUIREMENT_OPTIONS,
  type PublicPoolTripDTO,
  type VehicleCategory,
} from '../../shared/contracts.js';
import { apiRequest, buildAuthenticatedUrl } from '../lib/api.js';
import { useRealtime } from '../lib/useRealtime.js';
import { useToast } from '../components/ToastContext.js';
import { ActiveMatchWorkspace } from '../components/ActiveMatchWorkspace.js';
import type { AuthenticatedUser } from './AuthView.js';

const DOC_LABELS: Record<string, string> = {
  KIMLIK: 'Kimlik Belgesi (T.C. Kimlik / Pasaport)',
  EHLIYET: 'Sürücü Belgesi (Ehliyet)',
  RUHSAT: 'Araç Tescil Ruhsatı',
  SIGORTA: 'Zorunlu Trafik & Koltuk Sigortası',
  YETKI_BELGESI: 'Ulaşım / Taşımacılık Yetki Belgesi (D2 / Yol Belgesi)',
};

interface DriverProfileResponse {
  profile: {
    isOnline: boolean;
    currentRegion: string;
    approvalStatus: string;
    complianceNotes: string;
    totalCompletedTrips: number;
    cancellationCount: number;
    payoutIbanMasked: string;
    payoutIban: string;
  } | null;
  vehicle: {
    id: string;
    brand: string;
    model: string;
    year: number;
    plateNumber: string;
    color: string;
    category: VehicleCategory;
    seatCapacity: number;
    luggageCapacity: number;
    features: string[];
  } | null;
  documents: Array<{
    id: string;
    docType: string;
    originalName: string;
    mimeType: string;
    status: string;
    rejectionReason: string;
    expiresAt: string;
  }>;
  compliance: {
    eligible: boolean;
    reasons: string[];
    approvedDocTypes: string[];
    expiredDocTypes: string[];
    missingDocTypes: string[];
  };
}

interface DriverMatchedTrip {
  id: string;
  matchId: string;
  matchStatus: string;
  status: string;
  pickupRegion: string;
  dropoffRegion: string;
  scheduledAt: string;
  passengerCount: number;
  luggageCount: number;
  vehicleCategory: string;
  agreedPriceTry: number;
  commissionAmountTry: number;
  driverNetAmountTry: number;
  unlockedPassenger: {
    fullName: string;
    phone: string;
    ratingAvg: number;
    pickupExactAddress: string;
    dropoffExactAddress: string;
    privateNotes: string;
  } | null;
  myReview: { rating: number; comment: string } | null;
}

interface DriverApplicationItem {
  id: string;
  tripRequestId: string;
  proposedPriceTry: number;
  etaMinutes: number;
  coverNote: string;
  status: string;
  createdAt: string;
  tripSummary: {
    pickupRegion: string;
    dropoffRegion: string;
    scheduledAt: string;
    vehicleCategory: string;
    passengerCount: number;
    tripStatus: string;
  };
}

interface EarningsData {
  summary: {
    totalGrossTry: number;
    totalCommissionTry: number;
    totalNetTry: number;
    pendingPayoutTry: number;
    paidPayoutTry: number;
    completedCount: number;
  };
  payouts: Array<{
    id: string;
    pickupRegion: string;
    dropoffRegion: string;
    grossAmountTry: number;
    commissionAmountTry: number;
    netAmountTry: number;
    status: string;
    payoutIbanMasked: string;
    completedAt: string | null;
    settledAt: string | null;
  }>;
}

export function DriverPortal({
  user,
  onLogout,
}: {
  user: AuthenticatedUser;
  onLogout: () => void;
}) {
  const { notify } = useToast();
  const [activeTab, setActiveTab] = useState<
    'POOL' | 'JOBS' | 'COMPLIANCE' | 'EARNINGS' | 'SUPPORT'
  >('POOL');
  const [driverData, setDriverData] = useState<DriverProfileResponse | null>(null);
  const [poolTrips, setPoolTrips] = useState<PublicPoolTripDTO[]>([]);
  const [matchedTrips, setMatchedTrips] = useState<DriverMatchedTrip[]>([]);
  const [applications, setApplications] = useState<DriverApplicationItem[]>([]);
  const [earnings, setEarnings] = useState<EarningsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [realtimeSignal, setRealtimeSignal] = useState(0);

  // Driver Support, Sessions & KVKK
  const [tickets, setTickets] = useState<
    Array<{
      id: string;
      category: string;
      subject: string;
      description: string;
      status: string;
      adminNotes: string;
      createdAt: string;
    }>
  >([]);
  const [sessions, setSessions] = useState<
    Array<{ id: string; userAgent: string; ipAddress: string; createdAt: string; isCurrent: boolean }>
  >([]);
  const [ticketCategory, setTicketCategory] = useState('ODEME');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketDescription, setTicketDescription] = useState('');
  const [kvkkSummaryJson, setKvkkSummaryJson] = useState<string | null>(null);

  // Pool Filters
  const [filterRegion, setFilterRegion] = useState('');
  const [filterCategory, setFilterCategory] = useState('');

  // Bid Composer State
  const [biddingTripId, setBiddingTripId] = useState<string | null>(null);
  const [bidPrice, setBidPrice] = useState('1250');
  const [bidEta, setBidEta] = useState('8');
  const [bidNote, setBidNote] = useState('');
  const [submittingBid, setSubmittingBid] = useState(false);

  // Boarding PIN Input for active job
  const [pinInputs, setPinInputs] = useState<Record<string, string>>({});

  // Vehicle Form
  const [vehBrand, setVehBrand] = useState('Mercedes-Benz');
  const [vehModel, setVehModel] = useState('Vito Tourer');
  const [vehYear, setVehYear] = useState(2024);
  const [vehPlate, setVehPlate] = useState('');
  const [vehColor, setVehColor] = useState('Siyah');
  const [vehCategory, setVehCategory] = useState<VehicleCategory>('KONFOR');
  const [vehSeats, setVehSeats] = useState(4);
  const [vehLuggage, setVehLuggage] = useState(3);
  const [vehFeatures, setVehFeatures] = useState<string[]>([]);
  const [payoutIban, setPayoutIban] = useState('TR330006100519786457841326');

  // Document Upload State
  const [uploadingDocType, setUploadingDocType] = useState<string | null>(null);
  const [docExpiryDate, setDocExpiryDate] = useState(() => {
    const nextYear = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    return nextYear.toISOString().slice(0, 10);
  });

  // Passenger Rating Modal
  const [reviewTripId, setReviewTripId] = useState<string | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');

  const refreshAll = useCallback(async () => {
    try {
      const prof = await apiRequest<DriverProfileResponse>('/api/driver/profile');
      setDriverData(prof);

      if (prof.vehicle) {
        setVehBrand(prof.vehicle.brand);
        setVehModel(prof.vehicle.model);
        setVehYear(prof.vehicle.year);
        setVehPlate(prof.vehicle.plateNumber);
        setVehColor(prof.vehicle.color);
        setVehCategory(prof.vehicle.category);
        setVehSeats(prof.vehicle.seatCapacity);
        setVehLuggage(prof.vehicle.luggageCapacity);
        setVehFeatures(prof.vehicle.features);
      }
      if (prof.profile) {
        setPayoutIban(prof.profile.payoutIban);
      }

      if (!prof.compliance.eligible) {
        setPoolTrips([]);
      } else {
        const params = new URLSearchParams();
        if (filterRegion) params.set('pickupRegion', filterRegion);
        if (filterCategory) params.set('category', filterCategory);
        const poolRes = await apiRequest<{ trips: PublicPoolTripDTO[] }>(
          `/api/driver/pool?${params.toString()}`
        );
        setPoolTrips(poolRes.trips);
      }

      const [tRes, aRes, eRes, tkRes, sesRes] = await Promise.all([
        apiRequest<{ trips: DriverMatchedTrip[] }>('/api/trips'),
        apiRequest<{ applications: DriverApplicationItem[] }>('/api/driver/applications'),
        apiRequest<EarningsData>('/api/driver/earnings'),
        apiRequest<{
          tickets: Array<{
            id: string;
            category: string;
            subject: string;
            description: string;
            status: string;
            adminNotes: string;
            createdAt: string;
          }>;
        }>('/api/trips/tickets/mine'),
        apiRequest<{
          sessions: Array<{
            id: string;
            userAgent: string;
            ipAddress: string;
            createdAt: string;
            isCurrent: boolean;
          }>;
        }>('/api/auth/sessions'),
      ]);
      setMatchedTrips(tRes.trips);
      setApplications(aRes.applications);
      setEarnings(eRes);
      setTickets(tkRes.tickets);
      setSessions(sesRes.sessions);
    } catch (err) {
      notify('error', 'Veri güncellenemedi', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [filterRegion, filterCategory, notify]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const formatWaitTimer = (iso: string) => {
    const diffSec = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 1000));
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const { connected } = useRealtime(true, (ev) => {
    if (ev.type === 'pool:trip_created') {
      notify('info', 'Canlı Havuza Yeni Talep Düştü!', 'Hemen inceleyip teklif verebilirsiniz.');
      refreshAll();
    } else if (
      ev.type === 'pool:trip_updated' ||
      ev.type === 'pool:trip_removed' ||
      ev.type === 'pool:trip_expired'
    ) {
      refreshAll();
    } else if (ev.type === 'trip:matched') {
      notify(
        'success',
        'Tebrikler! Yolcu Sizi Seçti!',
        'Yolcunun açık adresi ve iletişim bilgileri Aktif İşim ekranında açıldı.'
      );
      setActiveTab('JOBS');
      refreshAll();
    } else if (ev.type === 'driver:document_reviewed') {
      const d = ev.data as { decision?: string; docType?: string };
      notify(
        d.decision === 'APPROVED' ? 'success' : 'error',
        `Belge İnceleme Sonucu: ${d.docType}`,
        d.decision === 'APPROVED' ? 'Belgeniz onaylandı.' : 'Belgeniz reddedildi, lütfen kontrol edin.'
      );
      refreshAll();
    } else if (ev.type === 'ticket:updated') {
      const d = ev.data as { subject?: string; status?: string };
      notify('info', `Destek Talebi Güncellendi: ${d.subject ?? ''}`, `Yeni durum: ${d.status ?? ''}`);
      refreshAll();
    } else if (ev.type === 'trip:cancelled' || ev.type === 'trip:status_changed') {
      refreshAll();
      setRealtimeSignal((n) => n + 1);
    } else if (ev.type === 'match:message_created' || ev.type === 'trip:telemetry_updated') {
      setRealtimeSignal((n) => n + 1);
    }
  });

  const handleToggleOnline = async () => {
    if (!driverData?.profile) return;
    const nextOnline = !driverData.profile.isOnline;
    try {
      await apiRequest('/api/driver/availability', {
        method: 'POST',
        body: {
          isOnline: nextOnline,
          currentRegion: driverData.profile.currentRegion,
        },
      });
      notify(
        'success',
        nextOnline ? 'Çevrimiçi Oldunuz!' : 'Çevrimdışı Moda Geçtiniz',
        nextOnline ? 'Canlı iş havuzundaki taleplere başvurabilirsiniz.' : undefined
      );
      refreshAll();
    } catch (err) {
      notify('error', 'Durum Değiştirilemedi', err instanceof Error ? err.message : '');
      setActiveTab('COMPLIANCE');
    }
  };

  const handleRegionChange = async (region: string) => {
    if (!driverData?.profile) return;
    try {
      await apiRequest('/api/driver/availability', {
        method: 'POST',
        body: { isOnline: driverData.profile.isOnline, currentRegion: region },
      });
      refreshAll();
    } catch {
      // ignore
    }
  };

  const handleApplySubmit = async (e: React.FormEvent, tripId: string) => {
    e.preventDefault();
    setSubmittingBid(true);
    try {
      await apiRequest(`/api/trips/${tripId}/apply`, {
        method: 'POST',
        body: {
          proposedPriceTry: Number(bidPrice),
          etaMinutes: Number(bidEta),
          coverNote: bidNote,
        },
      });
      notify('success', 'Başvurunuz Yolcuya İletildi!', 'Yolcu teklifleri karşılaştırıp seçim yapacaktır.');
      setBiddingTripId(null);
      setBidNote('');
      refreshAll();
    } catch (err) {
      notify('error', 'Başvuru Gönderilemedi', err instanceof Error ? err.message : '');
    } finally {
      setSubmittingBid(false);
    }
  };

  const handleWithdrawApplication = async (tripId: string, appId: string) => {
    try {
      await apiRequest(`/api/trips/${tripId}/applications/${appId}`, { method: 'DELETE' });
      notify('info', 'Başvurunuz geri çekildi.');
      refreshAll();
    } catch (err) {
      notify('error', 'Geri çekilemedi', err instanceof Error ? err.message : '');
    }
  };

  const handleAdvanceStatus = async (
    tripId: string,
    nextStatus: 'DRIVER_EN_ROUTE' | 'DRIVER_ARRIVED' | 'IN_PROGRESS' | 'COMPLETED'
  ) => {
    try {
      await apiRequest(`/api/trips/${tripId}/status`, {
        method: 'POST',
        body: {
          nextStatus,
          boardingPin: nextStatus === 'IN_PROGRESS' ? pinInputs[tripId] ?? '' : undefined,
        },
      });
      notify(
        'success',
        nextStatus === 'COMPLETED'
          ? 'Yolculuk Tamamlandı ve Hakedişiniz Kaydedildi!'
          : 'Yolculuk Durumu Güncellendi'
      );
      refreshAll();
    } catch (err) {
      notify('error', 'Durum Güncellenemedi', err instanceof Error ? err.message : '');
    }
  };

  const handleDriverCancelMatch = async (tripId: string) => {
    try {
      await apiRequest(`/api/trips/${tripId}/cancel`, {
        method: 'POST',
        body: {
          reason: 'Sürücü operasyonel mazeret nedeniyle eşleşmeyi iptal etti',
          reopenPool: true,
        },
      });
      notify('info', 'Eşleşme iptal edildi ve talep yolcu için havuza yeniden açıldı.');
      refreshAll();
    } catch (err) {
      notify('error', 'İptal edilemedi', err instanceof Error ? err.message : '');
    }
  };

  const handleSaveVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/driver/vehicle', {
        method: 'PUT',
        body: {
          brand: vehBrand,
          model: vehModel,
          year: Number(vehYear),
          plateNumber: vehPlate,
          color: vehColor,
          category: vehCategory,
          seatCapacity: Number(vehSeats),
          luggageCapacity: Number(vehLuggage),
          features: vehFeatures,
          payoutIban,
        },
      });
      notify('success', 'Araç ve Hakediş Bilgileriniz Kaydedildi!');
      refreshAll();
    } catch (err) {
      notify('error', 'Araç Kaydedilemedi', err instanceof Error ? err.message : '');
    }
  };

  const handleFileUpload = async (docType: string, file: File) => {
    setUploadingDocType(docType);
    try {
      const fd = new FormData();
      fd.append('docType', docType);
      fd.append('expiresAt', new Date(docExpiryDate).toISOString());
      fd.append('file', file);

      await apiRequest('/api/driver/documents', {
        method: 'POST',
        body: fd,
        isFormData: true,
      });
      notify('success', `${docType} Belgesi Yüklendi`, 'Operasyon merkezi onayına gönderildi.');
      refreshAll();
    } catch (err) {
      notify('error', 'Belge Yükleme Hatası', err instanceof Error ? err.message : '');
    } finally {
      setUploadingDocType(null);
    }
  };

  const handleSubmitPassengerReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTripId) return;
    try {
      await apiRequest(`/api/trips/${reviewTripId}/reviews`, {
        method: 'POST',
        body: { rating: reviewRating, comment: reviewComment },
      });
      notify('success', 'Yolcu değerlendirmeniz kaydedildi.');
      setReviewTripId(null);
      setReviewComment('');
      refreshAll();
    } catch (err) {
      notify('error', 'Değerlendirme gönderilemedi', err instanceof Error ? err.message : '');
    }
  };

  const activeJobs = matchedTrips.filter(
    (t) =>
      t.matchStatus === 'ACTIVE' &&
      ['MATCHED', 'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS'].includes(t.status)
  );

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col">
      {/* Driver Top Cockpit Header */}
      <header className="bg-slate-900 text-white sticky top-0 z-30 shadow-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center font-extrabold text-sm">
              SR
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-base">UlaşımAğı Sürücü Merkezi</span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    driverData?.compliance.eligible
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                  }`}
                >
                  {driverData?.compliance.eligible ? 'BELGELİ & ONAYLI' : 'BELGE ONAYI GEREKLİ'}
                </span>
              </div>
              <p className="text-xs text-slate-300">
                {user.fullName} · ★ {user.ratingAvg?.toFixed(2) ?? '5.00'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {driverData?.profile && (
              <>
                <select
                  aria-label="Aktif Bölge"
                  value={driverData.profile.currentRegion}
                  onChange={(e) => handleRegionChange(e.target.value)}
                  className="rounded-xl bg-slate-800 border border-slate-700 text-xs px-2.5 py-2 text-slate-200"
                >
                  {ISTANBUL_REGIONS.map((r) => (
                    <option key={r} value={r}>
                      📍 {r}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={handleToggleOnline}
                  className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                    driverData.profile.isOnline
                      ? 'bg-emerald-500 hover:bg-emerald-600 text-slate-950'
                      : 'bg-slate-700 hover:bg-slate-600 text-slate-200'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      driverData.profile.isOnline ? 'bg-slate-950 animate-pulse' : 'bg-slate-400'
                    }`}
                  />
                  {driverData.profile.isOnline ? 'ÇEVRİMİÇİ (ONLINE)' : 'ÇEVRİMDIŞI (OFFLINE)'}
                </button>
              </>
            )}

            <span className="hidden md:inline-flex items-center gap-1 text-xs text-slate-400">
              {connected ? (
                <Wifi className="w-4 h-4 text-emerald-400" />
              ) : (
                <WifiOff className="w-4 h-4 text-amber-400" />
              )}
            </span>

            <button
              type="button"
              onClick={refreshAll}
              title="Yenile"
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 hover:bg-rose-700 px-3 py-2 text-xs font-semibold"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Çıkış</span>
            </button>
          </div>
        </div>

        {/* Driver Tabs */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex gap-1 overflow-x-auto border-t border-slate-800">
          {[
            { id: 'POOL', label: `Canlı İş Havuzu (${poolTrips.length})`, icon: Radio },
            { id: 'JOBS', label: `Aktif İş & Başvurularım (${activeJobs.length})`, icon: Navigation },
            { id: 'COMPLIANCE', label: 'Araç & Yasal Belgeler', icon: FileCheck2 },
            { id: 'EARNINGS', label: 'Kazanç & Hakediş', icon: Wallet },
            { id: 'SUPPORT', label: 'Destek & KVKK', icon: HelpCircle },
          ].map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id as typeof activeTab)}
                className={`flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap transition ${
                  active
                    ? 'border-amber-400 text-amber-300 bg-slate-800/60'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
                {t.label}
              </button>
            );
          })}
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
        {loading ? (
          <div className="rounded-2xl bg-white p-12 text-center text-sm text-slate-500">
            Sürücü operasyon verileri yükleniyor...
          </div>
        ) : (
          <>
            {/* Compliance Warning Banner if ineligible */}
            {driverData && !driverData.compliance.eligible && (
              <div className="mb-6 rounded-2xl bg-amber-50 border border-amber-300 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <ShieldAlert className="w-6 h-6 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-950 space-y-1">
                    <p className="font-bold text-sm">
                      Canlı İş Havuzu Erişimi İçin Yasal Belge Doğrulaması Bekleniyor
                    </p>
                    <ul className="list-disc list-inside space-y-0.5">
                      {driverData.compliance.reasons.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('COMPLIANCE')}
                  className="rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 text-xs font-bold shrink-0"
                >
                  Belgeleri Tamamla
                </button>
              </div>
            )}

            {/* TAB 1: LIVE JOB POOL */}
            {activeTab === 'POOL' && (
              <div className="space-y-5">
                <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <Lock className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span>
                      <strong>KVKK Anonim Havuz:</strong> Eşleşme kesinleşene kadar yalnızca genel bölge ve
                      araç gereksinimleri gösterilir. İlk başvuran işi otomatik alamaz; yolcu seçer.
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <select
                      value={filterRegion}
                      onChange={(e) => setFilterRegion(e.target.value)}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    >
                      <option value="">Tüm Kalkış Bölgeleri</option>
                      {ISTANBUL_REGIONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>

                    <select
                      value={filterCategory}
                      onChange={(e) => setFilterCategory(e.target.value)}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    >
                      <option value="">Tüm Araç Kategorileri</option>
                      {VEHICLE_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {!driverData?.compliance.eligible ? (
                  <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center text-sm text-slate-500">
                    Yasal belgeleriniz ve araç kaydınız onaylandığında canlı iş havuzu burada açılacaktır.
                  </div>
                ) : poolTrips.length === 0 ? (
                  <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-2">
                    <Radio className="w-8 h-8 text-slate-400 mx-auto" />
                    <p className="text-sm font-semibold text-slate-800">
                      Şu anda filtrenize uygun açık talep bulunmuyor
                    </p>
                    <p className="text-xs text-slate-500">
                      Yeni bir yolcu talebi oluşturulduğunda WebSocket üzerinden anında bu ekrana düşer.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {poolTrips.map((trip) => {
                      const netPreview = Math.round(Number(bidPrice || 0) * 0.85 * 100) / 100;
                      return (
                        <div
                          key={trip.id}
                          className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between gap-4"
                        >
                          <div className="space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900">
                                  {trip.vehicleCategory} · {trip.isImmediate ? 'Hemen' : 'Planlı'}
                                </span>
                                <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-900 text-emerald-300 tabular-nums">
                                  ⏱ {formatWaitTimer(trip.createdAt)}
                                </span>
                              </div>
                              <span className="text-xs text-slate-500">
                                {trip.applicationCount} sürücü başvurdu
                              </span>
                            </div>

                            <div className="font-bold text-base text-slate-900">
                              {trip.pickupRegion} → {trip.dropoffRegion}
                            </div>

                            <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-600 flex items-center gap-1.5">
                              <span>🔒</span>
                              <span>Açık adres, yolcu telefonu ve biniş PIN'i eşleşme sonrası açılır</span>
                            </div>

                            <div className="flex flex-wrap gap-2 text-xs text-slate-600">
                              <span>👥 {trip.passengerCount} Yolcu</span>
                              <span>🧳 {trip.luggageCount} Bagaj</span>
                              <span>📏 ~{trip.estimatedDistanceKm} km</span>
                              {trip.passengerOfferTry && (
                                <span className="font-semibold text-indigo-700">
                                  Yolcu Bütçe Beklentisi: {trip.passengerOfferTry} ₺
                                </span>
                              )}
                            </div>

                            {trip.vehicleRequirements.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {trip.vehicleRequirements.map((reqItem) => (
                                  <span
                                    key={reqItem}
                                    className="text-[11px] bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md"
                                  >
                                    {reqItem}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          {trip.myApplication && trip.myApplication.status === 'PENDING' ? (
                            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 flex items-center justify-between gap-3">
                              <div className="text-xs text-emerald-900">
                                <span className="font-bold">Başvurunuz İletildi:</span>{' '}
                                {trip.myApplication.proposedPriceTry} ₺ · {trip.myApplication.etaMinutes} dk
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  handleWithdrawApplication(trip.id, trip.myApplication!.id)
                                }
                                className="text-xs font-semibold text-rose-600 hover:underline"
                              >
                                Geri Çek
                              </button>
                            </div>
                          ) : biddingTripId === trip.id ? (
                            <form
                              onSubmit={(e) => handleApplySubmit(e, trip.id)}
                              className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-3"
                            >
                              <div className="grid grid-cols-2 gap-2.5">
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                    Teklif Ücreti (₺)
                                  </label>
                                  <input
                                    type="number"
                                    required
                                    min={50}
                                    value={bidPrice}
                                    onChange={(e) => setBidPrice(e.target.value)}
                                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-bold"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                    Tahmini Varış (Dk)
                                  </label>
                                  <input
                                    type="number"
                                    required
                                    min={1}
                                    max={180}
                                    value={bidEta}
                                    onChange={(e) => setBidEta(e.target.value)}
                                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm"
                                  />
                                </div>
                              </div>

                              <div>
                                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                  Karşılama Notu (Telefon/E-posta yazılamaz)
                                </label>
                                <input
                                  type="text"
                                  maxLength={200}
                                  value={bidNote}
                                  onChange={(e) => setBidNote(e.target.value)}
                                  placeholder="Örn: Bölgeye yakınım, aracım temiz ve klimalı."
                                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                />
                              </div>

                              <div className="flex items-center justify-between text-[11px] text-slate-600">
                                <span>Tahmini Net Hakedişiniz (~%85):</span>
                                <strong className="text-emerald-700">{netPreview} ₺</strong>
                              </div>

                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setBiddingTripId(null)}
                                  className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold"
                                >
                                  Vazgeç
                                </button>
                                <button
                                  type="submit"
                                  disabled={submittingBid}
                                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  {submittingBid ? 'Gönderiliyor...' : 'Teklifi Gönder'}
                                </button>
                              </div>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setBiddingTripId(trip.id);
                                setBidPrice(String(trip.passengerOfferTry ?? 1200));
                              }}
                              className="w-full rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold py-2.5 text-xs transition"
                            >
                              Bu Talebe Teklif Ver / Başvur
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: ACTIVE JOBS & APPLICATIONS */}
            {activeTab === 'JOBS' && (
              <div className="space-y-6">
                {/* Active Matched Trips */}
                <div className="space-y-3">
                  <h2 className="text-base font-bold text-slate-900">Aktif Eşleşen Yolculuklarım</h2>
                  {activeJobs.length === 0 ? (
                    <div className="rounded-2xl bg-white border border-slate-200 p-6 text-xs text-slate-500">
                      Şu anda devam eden aktif bir yolculuğunuz yok.
                    </div>
                  ) : (
                    activeJobs.map((job) => (
                      <div
                        key={job.id}
                        className="bg-white rounded-3xl border-2 border-emerald-500 p-5 sm:p-6 space-y-4 shadow-sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900">
                              AKTİF GÖREV · {job.status}
                            </span>
                            <h3 className="text-lg font-bold text-slate-900 mt-1.5">
                              {job.pickupRegion} → {job.dropoffRegion}
                            </h3>
                          </div>
                          <div className="text-right">
                            <div className="text-xs text-slate-500">Net Sürücü Hakedişi</div>
                            <div className="text-xl font-extrabold text-emerald-700">
                              {job.driverNetAmountTry.toLocaleString('tr-TR')} ₺
                            </div>
                            <div className="text-[11px] text-slate-400">
                              Brüt: {job.agreedPriceTry} ₺ · Komisyon: {job.commissionAmountTry} ₺
                            </div>
                          </div>
                        </div>

                        {job.unlockedPassenger && (
                          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                            <div>
                              <div className="text-xs text-slate-500">Yolcu Adı ve Puanı</div>
                              <div className="font-bold text-slate-900">
                                {job.unlockedPassenger.fullName} (★{' '}
                                {job.unlockedPassenger.ratingAvg.toFixed(2)})
                              </div>
                            </div>
                            <div>
                              <div className="text-xs text-slate-500">Yolcu Telefonu</div>
                              <a
                                href={`tel:${job.unlockedPassenger.phone}`}
                                className="font-bold text-indigo-700 inline-flex items-center gap-1"
                              >
                                <Phone className="w-3.5 h-3.5" /> {job.unlockedPassenger.phone}
                              </a>
                            </div>
                            <div>
                              <div className="text-xs text-slate-500">
                                <MapPin className="w-3.5 h-3.5 inline text-emerald-600" /> Açık Kalkış Adresi
                              </div>
                              <div className="font-medium text-slate-900">
                                {job.unlockedPassenger.pickupExactAddress}
                              </div>
                            </div>
                            <div>
                              <div className="text-xs text-slate-500">
                                <MapPin className="w-3.5 h-3.5 inline text-rose-600" /> Açık Varış Adresi
                              </div>
                              <div className="font-medium text-slate-900">
                                {job.unlockedPassenger.dropoffExactAddress}
                              </div>
                            </div>
                            {job.unlockedPassenger.privateNotes && (
                              <div className="sm:col-span-2 bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-xs text-amber-950">
                                <strong>Yolcu Özel Notu:</strong> {job.unlockedPassenger.privateNotes}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Operational Status Progression Buttons */}
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {job.status === 'MATCHED' && (
                              <button
                                type="button"
                                onClick={() => handleAdvanceStatus(job.id, 'DRIVER_EN_ROUTE')}
                                className="rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold px-4 py-2.5 text-xs"
                              >
                                1. Yola Çıktım Olarak İşaretle
                              </button>
                            )}
                            {job.status === 'DRIVER_EN_ROUTE' && (
                              <button
                                type="button"
                                onClick={() => handleAdvanceStatus(job.id, 'DRIVER_ARRIVED')}
                                className="rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold px-4 py-2.5 text-xs"
                              >
                                2. Kalkış Noktasındayım
                              </button>
                            )}
                            {job.status === 'DRIVER_ARRIVED' && (
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  maxLength={4}
                                  value={pinInputs[job.id] ?? ''}
                                  onChange={(e) =>
                                    setPinInputs((prev) => ({
                                      ...prev,
                                      [job.id]: e.target.value.replace(/\D/g, ''),
                                    }))
                                  }
                                  placeholder="4 Haneli PIN"
                                  className="w-32 rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-center"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleAdvanceStatus(job.id, 'IN_PROGRESS')}
                                  className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-4 py-2.5 text-xs"
                                >
                                  3. PIN Doğrula & Yolculuğu Başlat
                                </button>
                              </div>
                            )}
                            {job.status === 'IN_PROGRESS' && (
                              <button
                                type="button"
                                onClick={() => handleAdvanceStatus(job.id, 'COMPLETED')}
                                className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-5 py-2.5 text-xs"
                              >
                                4. Yolculuğu Tamamla & Hakedişi Kesinleştir
                              </button>
                            )}
                          </div>

                        <ActiveMatchWorkspace
                          tripId={job.id}
                          pickupRegion={job.pickupRegion}
                          dropoffRegion={job.dropoffRegion}
                          vehicleCategory={job.vehicleCategory as VehicleCategory}
                          tripStatus={job.status}
                          viewerRole="DRIVER"
                          currentUserId={user.id}
                          realtimeSignal={realtimeSignal}
                        />

                        {job.status !== 'IN_PROGRESS' && (
                            <button
                              type="button"
                              onClick={() => handleDriverCancelMatch(job.id)}
                              className="text-xs font-semibold text-rose-600 hover:underline"
                            >
                              Mazeret Bildir & Eşleşmeyi İptal Et
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Completed Matched Trips & Passenger Review */}
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-slate-700 uppercase">
                    Tamamlanan Yolculuklar & Yolcu Değerlendirme
                  </h3>
                  {matchedTrips.filter((t) => t.status === 'COMPLETED').length === 0 ? (
                    <p className="text-xs text-slate-500">Henüz tamamlanmış yolculuk bulunmuyor.</p>
                  ) : (
                    matchedTrips
                      .filter((t) => t.status === 'COMPLETED')
                      .map((done) => (
                        <div
                          key={done.matchId}
                          className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div>
                            <div className="font-bold text-sm text-slate-900">
                              {done.pickupRegion} → {done.dropoffRegion}
                            </div>
                            <div className="text-xs text-slate-500">
                              Net Kazanç: <strong>{done.driverNetAmountTry} ₺</strong>
                            </div>
                          </div>
                          {!done.myReview ? (
                            <button
                              type="button"
                              onClick={() => {
                                setReviewTripId(done.id);
                                setReviewRating(5);
                              }}
                              className="inline-flex items-center gap-1 rounded-xl bg-amber-500 text-slate-950 font-bold px-3.5 py-1.5 text-xs"
                            >
                              <Star className="w-3.5 h-3.5" /> Yolcuyu Değerlendir
                            </button>
                          ) : (
                            <span className="text-xs font-semibold text-amber-800 bg-amber-50 px-3 py-1 rounded-lg">
                              Yolcu Puanınız: {'★'.repeat(done.myReview.rating)}
                            </span>
                          )}
                        </div>
                      ))
                  )}
                </div>

                {/* All Applications History */}
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-slate-700 uppercase">Tüm Başvurularım</h3>
                  {applications.length === 0 ? (
                    <p className="text-xs text-slate-500">Henüz başvuru yapmadınız.</p>
                  ) : (
                    <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
                      {applications.map((app) => (
                        <div key={app.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                          <div>
                            <div className="font-bold text-slate-900 text-sm">
                              {app.tripSummary.pickupRegion} → {app.tripSummary.dropoffRegion}
                            </div>
                            <div className="text-slate-500 mt-0.5">
                              Teklifiniz: {app.proposedPriceTry} ₺ · {app.etaMinutes} dk
                            </div>
                          </div>
                          <span className="font-bold px-2.5 py-1 rounded-full bg-slate-100 text-slate-800">
                            {app.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: VEHICLE & COMPLIANCE DOCUMENTS */}
            {activeTab === 'COMPLIANCE' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Vehicle Form */}
                <form
                  onSubmit={handleSaveVehicle}
                  className="lg:col-span-5 bg-white rounded-3xl border border-slate-200 p-6 space-y-4 h-fit"
                >
                  <div className="flex items-center gap-2">
                    <Car className="w-5 h-5 text-amber-600" />
                    <h2 className="text-base font-bold text-slate-900">Araç ve Hakediş IBAN Bilgileri</h2>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Marka</label>
                      <input
                        type="text"
                        required
                        value={vehBrand}
                        onChange={(e) => setVehBrand(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Model</label>
                      <input
                        type="text"
                        required
                        value={vehModel}
                        onChange={(e) => setVehModel(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Model Yılı</label>
                      <input
                        type="number"
                        min={2012}
                        max={2027}
                        value={vehYear}
                        onChange={(e) => setVehYear(Number(e.target.value))}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Plaka</label>
                      <input
                        type="text"
                        required
                        value={vehPlate}
                        onChange={(e) => setVehPlate(e.target.value)}
                        placeholder="34 ABC 123"
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Renk</label>
                      <input
                        type="text"
                        required
                        value={vehColor}
                        onChange={(e) => setVehColor(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Kategori</label>
                      <select
                        value={vehCategory}
                        onChange={(e) => setVehCategory(e.target.value as VehicleCategory)}
                        className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs bg-white"
                      >
                        {VEHICLE_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Yolcu Kap.</label>
                      <input
                        type="number"
                        min={1}
                        max={16}
                        value={vehSeats}
                        onChange={(e) => setVehSeats(Number(e.target.value))}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Bagaj Kap.</label>
                      <input
                        type="number"
                        min={0}
                        max={16}
                        value={vehLuggage}
                        onChange={(e) => setVehLuggage(Number(e.target.value))}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Hakediş Ödeme IBAN
                    </label>
                    <input
                      type="text"
                      value={payoutIban}
                      onChange={(e) => setPayoutIban(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Araç Donanımları
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {VEHICLE_REQUIREMENT_OPTIONS.map((f) => {
                        const on = vehFeatures.includes(f);
                        return (
                          <button
                            key={f}
                            type="button"
                            onClick={() =>
                              setVehFeatures((prev) =>
                                prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f]
                              )
                            }
                            className={`text-[11px] px-2.5 py-1 rounded-full border ${
                              on
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-slate-50 text-slate-700 border-slate-200'
                            }`}
                          >
                            {f}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="w-full rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold py-2.5 text-xs"
                  >
                    Araç Bilgilerini Kaydet
                  </button>
                </form>

                {/* Mandatory Documents Upload */}
                <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200 p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        Zorunlu Yasal Belgeler (5 Belge)
                      </h2>
                      <p className="text-xs text-slate-500">
                        Yalnızca gerçek PDF, PNG veya JPEG dosyaları kabul edilir (sihirli bayt doğrulamalı).
                      </p>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Belge Geçerlilik Tarihi
                      </label>
                      <input
                        type="date"
                        value={docExpiryDate}
                        onChange={(e) => setDocExpiryDate(e.target.value)}
                        className="rounded-xl border border-slate-300 px-2.5 py-1 text-xs"
                      />
                    </div>
                  </div>

                  <div className="space-y-3">
                    {DOCUMENT_TYPES.map((dtype) => {
                      const existingDoc = driverData?.documents.find((d) => d.docType === dtype);
                      return (
                        <div
                          key={dtype}
                          className="rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1">
                            <div className="font-semibold text-sm text-slate-900">
                              {DOC_LABELS[dtype] ?? dtype}
                            </div>
                            {existingDoc ? (
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span
                                  className={`font-bold px-2 py-0.5 rounded-full ${
                                    existingDoc.status === 'APPROVED'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : existingDoc.status === 'REJECTED'
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  {existingDoc.status}
                                </span>
                                <span className="text-slate-500">
                                  Bitiş: {new Date(existingDoc.expiresAt).toLocaleDateString('tr-TR')}
                                </span>
                                <a
                                  href={buildAuthenticatedUrl(
                                    `/api/driver/documents/${existingDoc.id}/download`
                                  )}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-indigo-600 font-semibold hover:underline"
                                >
                                  Belgeyi Görüntüle <ExternalLink className="w-3 h-3" />
                                </a>
                                {existingDoc.rejectionReason && (
                                  <p className="w-full text-rose-700 font-medium">
                                    Ret Gerekçesi: {existingDoc.rejectionReason}
                                  </p>
                                )}
                              </div>
                            ) : (
                              <p className="text-xs text-rose-600 font-medium">Henüz yüklenmedi</p>
                            )}
                          </div>

                          <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold px-3.5 py-2 text-xs shrink-0">
                            <Upload className="w-3.5 h-3.5" />
                            {uploadingDocType === dtype
                              ? 'Yükleniyor...'
                              : existingDoc
                              ? 'Yenile / Güncelle'
                              : 'Dosya Yükle'}
                            <input
                              type="file"
                              accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) handleFileUpload(dtype, f);
                                e.target.value = '';
                              }}
                            />
                          </label>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: EARNINGS & PAYOUTS */}
            {activeTab === 'EARNINGS' && earnings && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-white rounded-2xl border border-slate-200 p-4">
                    <div className="text-xs text-slate-500">Toplam Brüt Yolculuk</div>
                    <div className="text-2xl font-extrabold text-slate-900 mt-1">
                      {earnings.summary.totalGrossTry.toLocaleString('tr-TR')} ₺
                    </div>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-4">
                    <div className="text-xs text-slate-500">Platform Hizmet Komisyonu</div>
                    <div className="text-2xl font-extrabold text-rose-600 mt-1">
                      -{earnings.summary.totalCommissionTry.toLocaleString('tr-TR')} ₺
                    </div>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-4">
                    <div className="text-xs text-slate-500">Bekleyen Net Hakediş</div>
                    <div className="text-2xl font-extrabold text-amber-600 mt-1">
                      {earnings.summary.pendingPayoutTry.toLocaleString('tr-TR')} ₺
                    </div>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-4">
                    <div className="text-xs text-slate-500">IBAN’a Ödenen Net Hakediş</div>
                    <div className="text-2xl font-extrabold text-emerald-600 mt-1">
                      {earnings.summary.paidPayoutTry.toLocaleString('tr-TR')} ₺
                    </div>
                  </div>
                </div>

                <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden">
                  <div className="p-5 border-b border-slate-100 font-bold text-slate-900">
                    Hakediş ve Komisyon Dökümü
                  </div>
                  {earnings.payouts.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      Henüz tamamlanmış yolculuk hakedişi bulunmuyor.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600 uppercase">
                          <tr>
                            <th className="p-3.5">Güzergâh</th>
                            <th className="p-3.5">Brüt Ücret</th>
                            <th className="p-3.5">Komisyon</th>
                            <th className="p-3.5">Net Kazanç</th>
                            <th className="p-3.5">IBAN</th>
                            <th className="p-3.5">Durum</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {earnings.payouts.map((p) => (
                            <tr key={p.id}>
                              <td className="p-3.5 font-semibold text-slate-900">
                                {p.pickupRegion} → {p.dropoffRegion}
                              </td>
                              <td className="p-3.5">{p.grossAmountTry} ₺</td>
                              <td className="p-3.5 text-rose-600">-{p.commissionAmountTry} ₺</td>
                              <td className="p-3.5 font-bold text-emerald-700">{p.netAmountTry} ₺</td>
                              <td className="p-3.5 font-mono text-slate-500">{p.payoutIbanMasked}</td>
                              <td className="p-3.5">
                                <span
                                  className={`font-bold px-2.5 py-0.5 rounded-full ${
                                    p.status === 'PAID'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  {p.status === 'PAID' ? 'ÖDENDİ' : 'MUTABAKAT BEKLİYOR'}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 5: DRIVER SUPPORT, SESSIONS & KVKK */}
            {activeTab === 'SUPPORT' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white rounded-3xl border border-slate-200 p-6 space-y-4">
                  <h3 className="text-base font-bold text-slate-900">
                    Sürücü Operasyon Destek & İtiraz Talebi
                  </h3>
                  <form
                    onSubmit={async (e) => {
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
                        notify('success', 'Destek Talebiniz Oluşturuldu');
                        setTicketSubject('');
                        setTicketDescription('');
                        refreshAll();
                      } catch (err) {
                        notify(
                          'error',
                          'Talep gönderilemedi',
                          err instanceof Error ? err.message : ''
                        );
                      }
                    }}
                    className="space-y-3"
                  >
                    <select
                      value={ticketCategory}
                      onChange={(e) => setTicketCategory(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
                    >
                      <option value="ODEME">Hakediş / Komisyon Mutabakatı</option>
                      <option value="YOLCU_DAVRANISI">Yolcu Davranışı / Kurallar</option>
                      <option value="GUVENLIK">Güvenlik Bildirimi</option>
                      <option value="TEKNIK">Belge / Teknik Sorun</option>
                      <option value="DIGER">Diğer</option>
                    </select>
                    <input
                      type="text"
                      required
                      minLength={4}
                      value={ticketSubject}
                      onChange={(e) => setTicketSubject(e.target.value)}
                      placeholder="Konu başlığı..."
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                    <textarea
                      rows={3}
                      required
                      minLength={10}
                      value={ticketDescription}
                      onChange={(e) => setTicketDescription(e.target.value)}
                      placeholder="Detaylı açıklamanız..."
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      className="rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold px-4 py-2 text-xs"
                    >
                      Operasyon Merkezine Gönder
                    </button>
                  </form>

                  <div className="space-y-2 pt-3 border-t border-slate-100">
                    <h4 className="text-xs font-bold text-slate-700 uppercase">
                      Geçmiş Destek Taleplerim ({tickets.length})
                    </h4>
                    {tickets.length === 0 ? (
                      <p className="text-xs text-slate-400">Henüz destek talebiniz bulunmuyor.</p>
                    ) : (
                      tickets.map((tk) => (
                        <div
                          key={tk.id}
                          className="rounded-xl border border-slate-200 p-3 text-xs space-y-1"
                        >
                          <div className="flex justify-between font-bold text-slate-900">
                            <span>{tk.subject}</span>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100">
                              {tk.status}
                            </span>
                          </div>
                          <p className="text-slate-600">{tk.description}</p>
                          {tk.adminNotes && (
                            <p className="text-emerald-700 font-medium">
                              Operasyon Yanıtı: {tk.adminNotes}
                            </p>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="bg-white rounded-3xl border border-slate-200 p-6 space-y-5">
                  <div className="space-y-2">
                    <h3 className="text-base font-bold text-slate-900">Aktif Cihaz Oturumları</h3>
                    {sessions.map((s) => (
                      <div
                        key={s.id}
                        className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">
                            {s.isCurrent ? 'Bu Cihaz (Aktif)' : s.userAgent || 'Tarayıcı Oturumu'}
                          </div>
                          <div className="text-slate-500">IP: {s.ipAddress}</div>
                        </div>
                        {!s.isCurrent && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/auth/sessions/${s.id}`, { method: 'DELETE' });
                              refreshAll();
                            }}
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
                          KVKK m.11 Sürücü Kişisel Veri Özeti
                        </h4>
                        <p className="text-[11px] text-slate-500">
                          Profil, yasal belge meta verileri ve hakediş kayıtlarınızı görüntüleyin.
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
                          className="inline-flex items-center gap-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 px-3 py-2 text-xs font-semibold"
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
          </>
        )}
      </main>

      {/* Passenger Review Modal */}
      {reviewTripId && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitPassengerReview}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-lg font-bold text-slate-900">Yolcuyu Değerlendir</h3>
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
              placeholder="Yolcu değerlendirme notunuz..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTripId(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold"
              >
                <CheckCircle2 className="w-4 h-4" /> Kaydet
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
