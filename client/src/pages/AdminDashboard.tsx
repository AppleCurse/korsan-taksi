import React, { useCallback, useEffect, useState } from 'react';
import {
  Users,
  Car,
  Radio,
  CheckCircle2,
  TrendingUp,
  Map,
  ShieldCheck,
  ShieldAlert,
  Ban,
  FileCheck2,
  Wallet,
  ScrollText,
  RefreshCw,
  Loader2,
  Sliders,
  LifeBuoy,
  RotateCcw,
  ExternalLink,
} from 'lucide-react';
import type {
  AdminOverviewStats,
  AuditLogEntry,
  DriverVerificationStatus,
  FinancialTransaction,
  FullRideDetails,
  SupportTicket,
  TicketStatus,
  UserPublic,
  WsServerEvent,
} from '../../../shared/types';
import { adminApi, ticketApi, type AdminDriverItem } from '../lib/api';
import {
  formatDateTime,
  formatTRY,
  getCategoryLabel,
  getRideStatusMeta,
  getVerificationMeta,
} from '../lib/format';
import { useToast } from '../components/ToastContext';
import {
  getTicketCategoryLabel,
  getTicketStatusMeta,
} from '../components/SupportPanel';

interface AdminDashboardProps {
  user: UserPublic;
  lastWsEvent: WsServerEvent | null;
}

export function AdminDashboard({ user, lastWsEvent }: AdminDashboardProps) {
  const { addToast } = useToast();
  const [activeTab, setActiveTab] = useState<
    'overview' | 'drivers' | 'rides' | 'finance' | 'tickets' | 'audit'
  >('overview');

  const [stats, setStats] = useState<AdminOverviewStats | null>(null);
  const [drivers, setDrivers] = useState<AdminDriverItem[]>([]);
  const [rides, setRides] = useState<FullRideDetails[]>([]);
  const [ledger, setLedger] = useState<FinancialTransaction[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Commission settings
  const [taxiRate, setTaxiRate] = useState<number>(12);
  const [transferRate, setTransferRate] = useState<number>(15);

  // Ride filter
  const [rideStatusFilter, setRideStatusFilter] = useState<string>('');

  // Rejection reason input & ticket resolution input
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [ticketResolutions, setTicketResolutions] = useState<Record<string, string>>({});

  const fetchAll = useCallback(async () => {
    try {
      const [ovRes, drvRes, ridesRes, ledRes, tktRes, logRes] = await Promise.all([
        adminApi.getOverview(),
        adminApi.getDrivers(),
        adminApi.getAllRides(),
        adminApi.getLedger(),
        ticketApi.adminGetAll().catch(() => ({ tickets: [] as SupportTicket[] })),
        adminApi.getAuditLogs(),
      ]);
      setStats(ovRes.stats);
      setTaxiRate(Math.round(ovRes.stats.commissionRateTaxi * 100));
      setTransferRate(Math.round(ovRes.stats.commissionRateTransfer * 100));
      setDrivers(drvRes.drivers);
      setRides(ridesRes.rides);
      setLedger(ledRes.transactions);
      setTickets(tktRes.tickets);
      setAuditLogs(logRes.logs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Admin verileri yüklenemedi.';
      addToast('error', 'Yükleme Hatası', msg);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  // Refresh overview on live WebSocket events
  useEffect(() => {
    if (!lastWsEvent) return;
    if (
      lastWsEvent.type === 'POOL_RIDE_ADDED' ||
      lastWsEvent.type === 'POOL_RIDE_REMOVED' ||
      lastWsEvent.type === 'RIDE_STATUS_CHANGED'
    ) {
      adminApi.getOverview().then((r) => setStats(r.stats)).catch(() => {});
      adminApi.getAllRides().then((r) => setRides(r.rides)).catch(() => {});
    } else if (lastWsEvent.type === 'TICKET_UPDATED') {
      const updated = lastWsEvent.payload;
      setTickets((prev) => {
        const exists = prev.some((t) => t.id === updated.id);
        return exists
          ? prev.map((t) => (t.id === updated.id ? updated : t))
          : [updated, ...prev];
      });
    }
  }, [lastWsEvent]);

  const handleVerifyDriver = async (
    userId: string,
    status: DriverVerificationStatus
  ) => {
    setBusyId(userId);
    try {
      const reason = rejectReasons[userId] || undefined;
      const { driverProfile } = await adminApi.verifyDriver(
        userId,
        status,
        reason
      );
      setDrivers((prev) =>
        prev.map((d) =>
          d.user.id === userId ? { ...d, profile: driverProfile } : d
        )
      );
      addToast(
        status === 'APPROVED' ? 'success' : 'warning',
        'Şoför Durumu Güncellendi',
        `Yeni durum: ${getVerificationMeta(status).label}`
      );
      adminApi.getOverview().then((r) => setStats(r.stats)).catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'İşlem başarısız.';
      addToast('error', 'Hata', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveCommission = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('commission');
    try {
      await adminApi.updateCommission(taxiRate / 100, transferRate / 100);
      addToast(
        'success',
        'Komisyon Oranları Güncellendi',
        `Taksi: %${taxiRate} • VIP Transfer: %${transferRate}`
      );
      adminApi.getOverview().then((r) => setStats(r.stats)).catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Kaydedilemedi.';
      addToast('error', 'Hata', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleRefundRide = async (rideId: string) => {
    const reason = window.prompt(
      'İade nedenini girin:',
      'Yolcu talebi / Operasyonel iade'
    );
    if (reason === null) return;
    setBusyId(`refund-${rideId}`);
    try {
      const { ride } = await adminApi.refundRide(
        rideId,
        reason.trim() || 'Operasyonel iade'
      );
      setRides((prev) => prev.map((r) => (r.id === rideId ? ride : r)));
      addToast(
        'success',
        'İade İşlendi',
        `${formatTRY(ride.exactPrice)} tutarındaki yolculuk ücreti iade edildi.`
      );
      adminApi.getLedger().then((r) => setLedger(r.transactions)).catch(() => {});
      adminApi.getOverview().then((r) => setStats(r.stats)).catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'İade işlemi başarısız.';
      addToast('error', 'İade Hatası', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveTicket = async (
    ticketId: string,
    status: TicketStatus
  ) => {
    const resolution =
      ticketResolutions[ticketId]?.trim() ||
      (status === 'RESOLVED'
        ? 'Talebiniz incelenmiş ve çözüme kavuşturulmuştur.'
        : status === 'REJECTED'
        ? 'Talebiniz değerlendirilmiş ancak uygun görülmemiştir.'
        : 'Talebiniz operasyon ekibi tarafından incelemeye alınmıştır.');
    setBusyId(`ticket-${ticketId}`);
    try {
      const { ticket } = await ticketApi.adminResolve(
        ticketId,
        status,
        resolution
      );
      setTickets((prev) => prev.map((t) => (t.id === ticketId ? ticket : t)));
      addToast(
        status === 'RESOLVED' ? 'success' : 'info',
        'Destek Talebi Güncellendi',
        `Durum: ${getTicketStatusMeta(status).label}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Talep güncellenemedi.';
      addToast('error', 'Hata', msg);
    } finally {
      setBusyId(null);
    }
  };

  const pendingDrivers = drivers.filter(
    (d) => d.profile.verificationStatus === 'PENDING'
  );
  const openTicketsCount = tickets.filter(
    (t) => t.status === 'OPEN' || t.status === 'IN_REVIEW'
  ).length;

  const filteredRides = rides.filter((r) =>
    rideStatusFilter ? r.status === rideStatusFilter : true
  );

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
      {/* Header */}
      <div className="bg-[#111827] border border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white">
            ROTA Operasyon & Kontrol Merkezi
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Yönetici: {user.fullName} • İstanbul Canlı Pazar Yeri İzleme
          </p>
        </div>
        <button
          type="button"
          onClick={fetchAll}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Verileri Yenile
        </button>
      </div>

      {/* KPI Cards */}
      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
          <div className="bg-[#111827] border border-slate-800 rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Toplam Yolcu</span>
              <Users className="w-4 h-4 text-sky-400" />
            </div>
            <div className="text-2xl font-extrabold text-white mt-2 tabular-nums">
              {stats.totalPassengers}
            </div>
          </div>

          <div className="bg-[#111827] border border-slate-800 rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Online / Onaylı Şoför</span>
              <Car className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-extrabold text-emerald-400 mt-2 tabular-nums">
              {stats.onlineDrivers}{' '}
              <span className="text-xs font-medium text-slate-400">
                / {stats.approvedDrivers}
              </span>
            </div>
          </div>

          <div className="bg-[#111827] border border-slate-800 rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Açık / Aktif Talep</span>
              <Radio className="w-4 h-4 text-amber-400" />
            </div>
            <div className="text-2xl font-extrabold text-amber-400 mt-2 tabular-nums">
              {stats.openRides}{' '}
              <span className="text-xs font-medium text-slate-400">
                / {stats.activeRides} aktif
              </span>
            </div>
          </div>

          <div className="bg-[#111827] border border-slate-800 rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Tamamlanan</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-extrabold text-white mt-2 tabular-nums">
              {stats.completedRides}
            </div>
          </div>

          <div className="col-span-2 lg:col-span-1 bg-[#111827] border border-emerald-500/30 rounded-2xl p-4">
            <div className="flex items-center justify-between text-xs text-emerald-300">
              <span>Platform Komisyonu</span>
              <TrendingUp className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-extrabold text-emerald-400 mt-2 tabular-nums">
              {formatTRY(stats.totalPlatformCommission)}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
              Brüt Hacim: {formatTRY(stats.totalGrossVolume)}
            </div>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1 bg-[#111827] border border-slate-800 rounded-xl w-fit">
        {[
          { id: 'overview', label: 'İstanbul Operasyon Haritası', icon: Map },
          {
            id: 'drivers',
            label: `Şoför Onay Kuyruğu (${pendingDrivers.length})`,
            icon: FileCheck2,
          },
          { id: 'rides', label: `Yolculuklar (${rides.length})`, icon: Car },
          { id: 'finance', label: 'Finans & Komisyon', icon: Wallet },
          {
            id: 'tickets',
            label: `Destek Talepleri (${openTicketsCount})`,
            icon: LifeBuoy,
          },
          { id: 'audit', label: 'Denetim Kayıtları', icon: ScrollText },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() =>
                setActiveTab(t.id as typeof activeTab)
              }
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                active
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="bg-[#111827] border border-slate-800 rounded-2xl p-12 flex flex-col items-center gap-2 text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
          <span className="text-xs">Operasyon verileri yükleniyor...</span>
        </div>
      ) : (
        <>
          {/* TAB 1: ISTANBUL LIVE OPERATIONS MAP */}
          {activeTab === 'overview' && stats && (
            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <Map className="w-4 h-4 text-emerald-400" />
                    İstanbul Canlı Bölgesel Operasyon Haritası
                  </h2>
                  <p className="text-xs text-slate-400">
                    İlçe ve havalimanı bazında çevrimiçi şoför, açık talep ve aktif yolculuk yoğunluğu
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                    Online Şoför
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                    Açık Talep
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-sky-400" />
                    Aktif Yolculuk
                  </span>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                {stats.regionalStats.map((reg) => {
                  const hasDemand = reg.openRides > 0;
                  const hasDrivers = reg.onlineDrivers > 0;
                  return (
                    <div
                      key={reg.region}
                      className={`rounded-xl border p-4 space-y-3 transition-all ${
                        hasDemand
                          ? 'bg-amber-500/5 border-amber-500/35'
                          : hasDrivers
                          ? 'bg-emerald-500/5 border-emerald-500/25'
                          : 'bg-[#090D16] border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-white truncate">
                          {reg.region}
                        </span>
                        {hasDemand && (
                          <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping shrink-0" />
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div className="rounded-lg bg-[#111827] border border-slate-800/80 py-1.5">
                          <div className="text-sm font-bold text-emerald-400 tabular-nums">
                            {reg.onlineDrivers}
                          </div>
                          <div className="text-[10px] text-slate-400">Şoför</div>
                        </div>
                        <div className="rounded-lg bg-[#111827] border border-slate-800/80 py-1.5">
                          <div className="text-sm font-bold text-amber-400 tabular-nums">
                            {reg.openRides}
                          </div>
                          <div className="text-[10px] text-slate-400">Talep</div>
                        </div>
                        <div className="rounded-lg bg-[#111827] border border-slate-800/80 py-1.5">
                          <div className="text-sm font-bold text-sky-400 tabular-nums">
                            {reg.activeRides}
                          </div>
                          <div className="text-[10px] text-slate-400">Aktif</div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 2: DRIVER APPROVAL QUEUE */}
          {activeTab === 'drivers' && (
            <div className="space-y-4">
              {drivers.map(({ user: drvUser, profile }) => {
                const verMeta = getVerificationMeta(profile.verificationStatus);
                return (
                  <div
                    key={drvUser.id}
                    className="bg-[#111827] border border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="text-base font-bold text-white">
                          {drvUser.fullName}
                        </span>
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${verMeta.className}`}
                        >
                          {verMeta.label}
                        </span>
                        <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300">
                          {getCategoryLabel(profile.category)}
                        </span>
                        {profile.isOnline && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400">
                            Çevrimiçi ({profile.currentRegion})
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-slate-300 flex flex-wrap gap-x-4 gap-y-1">
                        <span>{drvUser.email}</span>
                        <span>{drvUser.phone}</span>
                        <span>
                          Araç: {profile.vehicleMake} {profile.vehicleModel} (
                          {profile.vehicleYear}) • {profile.vehicleColor}
                        </span>
                        <span className="font-mono text-white">
                          Plaka: {profile.vehiclePlate}
                        </span>
                        <span>Belge No: {profile.licenseNumber}</span>
                      </div>

                      <div className="flex flex-wrap gap-2 text-[11px]">
                        {[
                          ['Kimlik', profile.identityDocUrl],
                          ['Ehliyet', profile.driverLicenseDocUrl],
                          ['Ruhsat', profile.vehicleRegistrationDocUrl],
                          ['Sigorta', profile.insuranceDocUrl],
                          ['Yetki Belgesi', profile.transportPermitDocUrl],
                        ].map(([docLabel, docUrl]) =>
                          docUrl ? (
                            <a
                              key={docLabel}
                              href={docUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 hover:bg-emerald-500/20 transition-colors"
                            >
                              <span>✓ {docLabel}</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          ) : (
                            <span
                              key={docLabel}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 text-slate-500"
                            >
                              {docLabel} (Eksik)
                            </span>
                          )
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                      <input
                        type="text"
                        value={rejectReasons[drvUser.id] || ''}
                        onChange={(e) =>
                          setRejectReasons((prev) => ({
                            ...prev,
                            [drvUser.id]: e.target.value,
                          }))
                        }
                        placeholder="Red/Askı nedeni (opsiyonel)"
                        className="rounded-xl bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-200"
                      />
                      {profile.verificationStatus !== 'APPROVED' && (
                        <button
                          type="button"
                          disabled={busyId === drvUser.id}
                          onClick={() =>
                            handleVerifyDriver(drvUser.id, 'APPROVED')
                          }
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold cursor-pointer"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Onayla
                        </button>
                      )}
                      {profile.verificationStatus !== 'REJECTED' && (
                        <button
                          type="button"
                          disabled={busyId === drvUser.id}
                          onClick={() =>
                            handleVerifyDriver(drvUser.id, 'REJECTED')
                          }
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold cursor-pointer"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                          Reddet
                        </button>
                      )}
                      {profile.verificationStatus !== 'SUSPENDED' && (
                        <button
                          type="button"
                          disabled={busyId === drvUser.id}
                          onClick={() =>
                            handleVerifyDriver(drvUser.id, 'SUSPENDED')
                          }
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          Askıya Al
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* TAB 3: ALL RIDES */}
          {activeTab === 'rides' && (
            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-bold text-white">
                  Tüm Yolculuklar & Canlı Havuz
                </h2>
                <select
                  value={rideStatusFilter}
                  onChange={(e) => setRideStatusFilter(e.target.value)}
                  className="rounded-xl bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-200"
                >
                  <option value="">Tüm Durumlar</option>
                  <option value="OPEN">Açık Talep</option>
                  <option value="MATCHED">Eşleşti</option>
                  <option value="IN_PROGRESS">Yolculukta</option>
                  <option value="COMPLETED">Tamamlandı</option>
                  <option value="CANCELLED">İptal Edildi</option>
                </select>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-2.5 pr-3">Durum</th>
                      <th className="py-2.5 pr-3">Güzergah</th>
                      <th className="py-2.5 pr-3">Yolcu</th>
                      <th className="py-2.5 pr-3">Şoför</th>
                      <th className="py-2.5 pr-3">Ücret</th>
                      <th className="py-2.5 pr-3">Komisyon</th>
                      <th className="py-2.5 pr-3">Tarih</th>
                      <th className="py-2.5 text-right">İşlem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredRides.map((r) => {
                      const meta = getRideStatusMeta(r.status);
                      const canRefund =
                        (r.status === 'COMPLETED' || r.status === 'CANCELLED') &&
                        r.paymentStatus !== 'REFUNDED';
                      return (
                        <tr key={r.id} className="hover:bg-slate-900/40">
                          <td className="py-3 pr-3">
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${meta.className}`}
                            >
                              {meta.label}
                            </span>
                          </td>
                          <td className="py-3 pr-3 font-medium text-white">
                            {r.pickupRegion} → {r.dropoffRegion}
                          </td>
                          <td className="py-3 pr-3 text-slate-300">
                            {r.passengerName}
                          </td>
                          <td className="py-3 pr-3 text-slate-300">
                            {r.matchedDriver?.fullName || '—'}
                          </td>
                          <td className="py-3 pr-3 font-bold text-slate-100 tabular-nums">
                            {formatTRY(r.exactPrice)}
                          </td>
                          <td className="py-3 pr-3 font-semibold text-emerald-400 tabular-nums">
                            {formatTRY(r.platformCommission)}
                          </td>
                          <td className="py-3 pr-3 text-slate-400">
                            {formatDateTime(r.createdAt)}
                          </td>
                          <td className="py-3 text-right">
                            {r.paymentStatus === 'REFUNDED' ? (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/30">
                                İade Edildi
                              </span>
                            ) : canRefund ? (
                              <button
                                type="button"
                                disabled={busyId === `refund-${r.id}`}
                                onClick={() => handleRefundRide(r.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <RotateCcw className="w-3 h-3" />
                                İade Et
                              </button>
                            ) : (
                              <span className="text-slate-600">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: FINANCE & COMMISSION */}
          {activeTab === 'finance' && (
            <div className="grid lg:grid-cols-12 gap-6">
              <div className="lg:col-span-4 bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-4 h-fit">
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-emerald-400" />
                  Komisyon Oranı Ayarları
                </h2>
                <form onSubmit={handleSaveCommission} className="space-y-4">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      Taksi Komisyon Oranı (%)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={40}
                      value={taxiRate}
                      onChange={(e) => setTaxiRate(Number(e.target.value))}
                      className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3.5 py-2.5 text-sm text-white tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      Özel Transfer (VIP) Komisyon Oranı (%)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={40}
                      value={transferRate}
                      onChange={(e) => setTransferRate(Number(e.target.value))}
                      className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3.5 py-2.5 text-sm text-white tabular-nums"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyId === 'commission'}
                    className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold cursor-pointer"
                  >
                    Oranları Kaydet
                  </button>
                </form>
              </div>

              <div className="lg:col-span-8 bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-4">
                <h2 className="text-base font-bold text-white">
                  Finansal İşlem Defteri ({ledger.length})
                </h2>
                {ledger.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Henüz finansal işlem kaydı bulunmuyor.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-[500px] overflow-y-auto pr-1">
                    {ledger.map((tx) => (
                      <div
                        key={tx.id}
                        className="flex items-center justify-between bg-[#090D16] border border-slate-800 rounded-xl px-4 py-3 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-white">
                            {tx.description}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {tx.type} • {formatDateTime(tx.createdAt)}
                          </div>
                        </div>
                        <div className="font-bold text-emerald-400 tabular-nums">
                          {formatTRY(tx.amount)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: SUPPORT TICKETS */}
          {activeTab === 'tickets' && (
            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <LifeBuoy className="w-4 h-4 text-sky-400" />
                  Destek & Şikâyet Talepleri ({tickets.length})
                </h2>
              </div>

              {tickets.length === 0 ? (
                <div className="rounded-xl bg-[#090D16] border border-slate-800 p-8 text-center text-xs text-slate-400">
                  Henüz açık veya geçmiş destek talebi bulunmuyor.
                </div>
              ) : (
                <div className="space-y-3">
                  {tickets.map((t) => {
                    const statusMeta = getTicketStatusMeta(t.status);
                    return (
                      <div
                        key={t.id}
                        className="bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full ${statusMeta.className}`}
                              >
                                {statusMeta.label}
                              </span>
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
                                {getTicketCategoryLabel(t.category)}
                              </span>
                              <span className="text-xs font-bold text-white">
                                {t.userName} ({t.userRole === 'DRIVER' ? 'Şoför' : 'Yolcu'})
                              </span>
                              {t.rideId && (
                                <span className="text-[10px] font-mono text-sky-400">
                                  Yolculuk #{t.rideId.slice(0, 8)}
                                </span>
                              )}
                            </div>
                            <div className="text-sm font-bold text-slate-100">
                              {t.subject}
                            </div>
                          </div>
                          <span className="text-[11px] text-slate-500">
                            {formatDateTime(t.createdAt)}
                          </span>
                        </div>

                        <p className="text-xs text-slate-300">{t.description}</p>

                        {t.adminResolution && (
                          <div className="text-xs text-emerald-300 bg-emerald-500/5 border border-emerald-500/20 rounded-lg px-3 py-2">
                            <span className="font-semibold">Mevcut Yanıt:</span>{' '}
                            {t.adminResolution}
                          </div>
                        )}

                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-slate-800/80">
                          <input
                            type="text"
                            value={ticketResolutions[t.id] ?? t.adminResolution ?? ''}
                            onChange={(e) =>
                              setTicketResolutions((prev) => ({
                                ...prev,
                                [t.id]: e.target.value,
                              }))
                            }
                            placeholder="Yönetici çözüm notu yazın..."
                            className="flex-1 rounded-lg bg-[#111827] border border-slate-800 px-3 py-2 text-xs text-slate-200"
                          />
                          <div className="flex items-center gap-2 shrink-0">
                            {t.status === 'OPEN' && (
                              <button
                                type="button"
                                disabled={busyId === `ticket-${t.id}`}
                                onClick={() => handleResolveTicket(t.id, 'IN_REVIEW')}
                                className="px-3 py-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-semibold cursor-pointer"
                              >
                                İncelemeye Al
                              </button>
                            )}
                            {t.status !== 'RESOLVED' && (
                              <button
                                type="button"
                                disabled={busyId === `ticket-${t.id}`}
                                onClick={() => handleResolveTicket(t.id, 'RESOLVED')}
                                className="px-3 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold cursor-pointer"
                              >
                                Çözüldü
                              </button>
                            )}
                            {t.status !== 'REJECTED' && (
                              <button
                                type="button"
                                disabled={busyId === `ticket-${t.id}`}
                                onClick={() => handleResolveTicket(t.id, 'REJECTED')}
                                className="px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-semibold cursor-pointer"
                              >
                                Reddet
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 6: AUDIT LOGS */}
          {activeTab === 'audit' && (
            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-4">
              <h2 className="text-base font-bold text-white">
                Güvenlik & Denetim Kayıtları ({auditLogs.length})
              </h2>
              <div className="space-y-2 max-h-[560px] overflow-y-auto pr-1">
                {auditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="bg-[#090D16] border border-slate-800 rounded-xl p-3.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-sky-400">
                          {log.action}
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                          {log.actorRole || 'SYSTEM'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Hedef: {log.targetType} ({log.targetId}) • {log.metadata}
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-500 shrink-0">
                      {formatDateTime(log.createdAt)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
