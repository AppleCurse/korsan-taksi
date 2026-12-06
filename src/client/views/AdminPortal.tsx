import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  FileCheck,
  Activity,
  Users,
  Wallet,
  MessageSquareWarning,
  ShieldAlert,
  Download,
  DatabaseBackup,
  LogOut,
  RefreshCw,
  CheckCircle2,
  XCircle,
  ExternalLink,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { apiRequest, buildAuthenticatedUrl } from '../lib/api.js';
import { useRealtime } from '../lib/useRealtime.js';
import { useToast } from '../components/ToastContext.js';
import type { AuthenticatedUser } from './AuthView.js';

interface DashboardData {
  kpis: {
    passengerCount: number;
    driverCount: number;
    onlineDriverCount: number;
    pendingDocCount: number;
    openTripsCount: number;
    activeTripsCount: number;
    completedTripsCount: number;
    openTicketsCount: number;
    securityAlertsCount: number;
    capturedGrossTry: number;
    capturedCommissionTry: number;
    escrowHeldTry: number;
    cancellationFeesTry: number;
    totalRefundedTry: number;
    pendingPayoutTry: number;
  };
  financePolicy: {
    commissionRateBps: number;
    cancellationFeeTry: number;
  };
  paymentGateway: {
    provider: string;
    environment: string;
    liveCommercialActive: boolean;
  };
  regionalStats?: Array<{
    region: string;
    side: 'ANADOLU' | 'AVRUPA';
    onlineDrivers: number;
    openTrips: number;
    activeTrips: number;
    completedTrips: number;
  }>;
}

interface AdminDocItem {
  id: string;
  driverId: string;
  driverName: string;
  driverEmail: string;
  driverApprovalStatus: string;
  vehicleSummary: string;
  docType: string;
  originalName: string;
  status: string;
  rejectionReason: string;
  expiresAt: string;
  isExpired: boolean;
  createdAt: string;
}

interface AdminUserItem {
  id: string;
  role: string;
  fullName: string;
  email: string;
  phone: string;
  verified: boolean;
  status: string;
  ratingAvg: number;
  driverInfo: {
    isOnline: boolean;
    approvalStatus: string;
    totalCompletedTrips: number;
    cancellationCount: number;
    vehicleLabel: string;
    compliance: { eligible: boolean; reasons: string[] };
  } | null;
}

interface AdminOpsData {
  trips: Array<{
    id: string;
    status: string;
    passengerName: string;
    passengerPhone: string;
    pickupRegion: string;
    dropoffRegion: string;
    vehicleCategory: string;
    passengerCount: number;
    totalApplications: number;
    cancelReason: string;
    createdAt: string;
    match: {
      id: string;
      status: string;
      driverName: string;
      plateNumber: string;
      agreedPriceTry: number;
      commissionAmountTry: number;
      driverNetAmountTry: number;
    } | null;
  }>;
  recentApplications: Array<{
    id: string;
    tripRequestId: string;
    driverName: string;
    pickupRegion: string;
    dropoffRegion: string;
    proposedPriceTry: number;
    etaMinutes: number;
    status: string;
  }>;
}

interface AdminFinanceData {
  policy: { commissionRateBps: number; cancellationFeeTry: number };
  transactions: Array<{
    id: string;
    passengerName: string;
    driverName: string;
    route: string;
    provider: string;
    environment: string;
    paymentMethodMasked: string;
    grossAmountTry: number;
    commissionAmountTry: number;
    driverNetAmountTry: number;
    refundedAmountTry: number;
    cancellationFeeTry: number;
    status: string;
    createdAt: string;
  }>;
  payouts: Array<{
    id: string;
    driverName: string;
    route: string;
    grossAmountTry: number;
    commissionAmountTry: number;
    netAmountTry: number;
    payoutIbanMasked: string;
    status: string;
    settledAt: string | null;
  }>;
}

interface AdminTicketItem {
  id: string;
  userName: string;
  userRole: string;
  userEmail: string;
  category: string;
  subject: string;
  description: string;
  status: string;
  adminNotes: string;
  createdAt: string;
}

interface AuditData {
  auditLogs: Array<{
    id: string;
    actorName: string;
    actorRole: string;
    action: string;
    entityType: string;
    entityId: string;
    ipAddress: string;
    createdAt: string;
  }>;
  securityLogs: Array<{
    id: string;
    userName: string;
    userEmail: string;
    userRole: string;
    eventType: string;
    resourceType: string;
    resourceId: string;
    reason: string;
    ipAddress: string;
    createdAt: string;
  }>;
}

export function AdminPortal({
  user,
  onLogout,
}: {
  user: AuthenticatedUser;
  onLogout: () => void;
}) {
  const { notify } = useToast();
  const [section, setSection] = useState<
    'DASHBOARD' | 'DOCUMENTS' | 'OPERATIONS' | 'USERS' | 'FINANCE' | 'TICKETS' | 'AUDIT'
  >('DASHBOARD');

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [documents, setDocuments] = useState<AdminDocItem[]>([]);
  const [ops, setOps] = useState<AdminOpsData | null>(null);
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [finance, setFinance] = useState<AdminFinanceData | null>(null);
  const [tickets, setTickets] = useState<AdminTicketItem[]>([]);
  const [audits, setAudits] = useState<AuditData | null>(null);
  const [sosIncidents, setSosIncidents] = useState<
    Array<{
      id: string;
      tripRequestId: string;
      reporterName: string;
      reporterPhone: string;
      reporterRole: string;
      severity: string;
      reason: string;
      status: string;
      resolutionNotes: string;
      route: string;
      driverName: string | null;
      plateNumber: string | null;
      createdAt: string;
    }>
  >([]);
  const [sosNotes, setSosNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  // Forms / Action states
  const [rejectDocId, setRejectDocId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [commPercent, setCommPercent] = useState('15');
  const [cancelFeeInput, setCancelFeeInput] = useState('75');
  const [ticketNotes, setTicketNotes] = useState<Record<string, string>>({});
  const [userRoleFilter, setUserRoleFilter] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [dRes, docRes, opRes, uRes, fRes, tRes, aRes, sosRes] = await Promise.all([
        apiRequest<DashboardData>('/api/admin/dashboard'),
        apiRequest<{ documents: AdminDocItem[] }>('/api/admin/documents'),
        apiRequest<AdminOpsData>('/api/admin/operations'),
        apiRequest<{ users: AdminUserItem[] }>(
          `/api/admin/users${userRoleFilter ? `?role=${userRoleFilter}` : ''}`
        ),
        apiRequest<AdminFinanceData>('/api/admin/finance'),
        apiRequest<{ tickets: AdminTicketItem[] }>('/api/admin/tickets'),
        apiRequest<AuditData>('/api/admin/audit-logs'),
        apiRequest<{
          incidents: Array<{
            id: string;
            tripRequestId: string;
            reporterName: string;
            reporterPhone: string;
            reporterRole: string;
            severity: string;
            reason: string;
            status: string;
            resolutionNotes: string;
            route: string;
            driverName: string | null;
            plateNumber: string | null;
            createdAt: string;
          }>;
        }>('/api/admin/sos'),
      ]);
      setDashboard(dRes);
      setDocuments(docRes.documents);
      setOps(opRes);
      setUsers(uRes.users);
      setFinance(fRes);
      setTickets(tRes.tickets);
      setAudits(aRes);
      setSosIncidents(sosRes.incidents);

      setCommPercent(String(dRes.financePolicy.commissionRateBps / 100));
      setCancelFeeInput(String(dRes.financePolicy.cancellationFeeTry));
    } catch (err) {
      notify('error', 'Yönetim verileri yüklenemedi', err instanceof Error ? err.message : '');
    } finally {
      setLoading(false);
    }
  }, [userRoleFilter, notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const { connected } = useRealtime(true, (ev) => {
    if (ev.type === 'admin:sos_alert') {
      const d = ev.data as { reporterName?: string; reason?: string };
      notify(
        'error',
        `ACİL SOS İHBARI: ${d.reporterName ?? 'Kullanıcı'}`,
        d.reason ?? 'Derhal inceleyiniz!'
      );
    }
    loadAll();
  });

  const handleReviewDoc = async (docId: string, decision: 'APPROVED' | 'REJECTED', reason = '') => {
    try {
      const res = await apiRequest<{ driverApproved: boolean }>(
        `/api/admin/documents/${docId}/review`,
        {
          method: 'POST',
          body: { decision, rejectionReason: reason },
        }
      );
      notify(
        'success',
        decision === 'APPROVED' ? 'Belge Onaylandı' : 'Belge Reddedildi',
        res.driverApproved
          ? 'Sürücünün tüm zorunlu belgeleri tamamlandığı için hesabı otomatik ONAYLANDI!'
          : undefined
      );
      setRejectDocId(null);
      setRejectReason('');
      loadAll();
    } catch (err) {
      notify('error', 'Belge işlemi başarısız', err instanceof Error ? err.message : '');
    }
  };

  const handleToggleUserSuspend = async (u: AdminUserItem) => {
    const nextStatus = u.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    try {
      await apiRequest(`/api/admin/users/${u.id}/status`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      notify(
        'info',
        nextStatus === 'SUSPENDED' ? `${u.fullName} askıya alındı.` : `${u.fullName} aktifleştirildi.`
      );
      loadAll();
    } catch (err) {
      notify('error', 'Durum değiştirilemedi', err instanceof Error ? err.message : '');
    }
  };

  const handleUpdateCommission = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const bps = Math.round(Number(commPercent) * 100);
      await apiRequest('/api/admin/settings/commission', {
        method: 'PUT',
        body: {
          commissionRateBps: bps,
          cancellationFeeTry: Number(cancelFeeInput),
        },
      });
      notify('success', 'Komisyon ve iptal politikası güncellendi.');
      loadAll();
    } catch (err) {
      notify('error', 'Ayarlar güncellenemedi', err instanceof Error ? err.message : '');
    }
  };

  const handleSettlePayout = async (payoutId: string) => {
    try {
      await apiRequest(`/api/admin/payouts/${payoutId}/settle`, { method: 'POST' });
      notify('success', 'Sürücü hakediş ödemesi (PAID) olarak mutabık kılındı.');
      loadAll();
    } catch (err) {
      notify('error', 'Hakediş kapatılamadı', err instanceof Error ? err.message : '');
    }
  };

  const handleRefundPayment = async (txId: string) => {
    try {
      await apiRequest(`/api/admin/payments/${txId}/refund`, {
        method: 'POST',
        body: { reason: 'Operasyon merkezi incelemesi sonucu iade' },
      });
      notify('success', 'Ödeme iadesi gerçekleştirildi.');
      loadAll();
    } catch (err) {
      notify('error', 'İade başarısız', err instanceof Error ? err.message : '');
    }
  };

  const handleResolveTicket = async (ticketId: string, status: 'IN_REVIEW' | 'RESOLVED') => {
    try {
      await apiRequest(`/api/admin/tickets/${ticketId}`, {
        method: 'PATCH',
        body: {
          status,
          adminNotes: ticketNotes[ticketId] ?? 'Operasyon ekibimiz tarafından incelenerek çözümlendi.',
        },
      });
      notify('success', `Destek kaydı ${status} olarak güncellendi.`);
      loadAll();
    } catch (err) {
      notify('error', 'Destek kaydı güncellenemedi', err instanceof Error ? err.message : '');
    }
  };

  const handleAdminCancelTrip = async (tripId: string) => {
    try {
      await apiRequest(`/api/trips/${tripId}/cancel`, {
        method: 'POST',
        body: { reason: 'Operasyon merkezi güvenlik/uyumluluk müdahalesi', reopenPool: false },
      });
      notify('info', 'Yolculuk operasyon merkezi tarafından iptal edildi.');
      loadAll();
    } catch (err) {
      notify('error', 'İptal edilemedi', err instanceof Error ? err.message : '');
    }
  };

  const handleTriggerBackup = async () => {
    try {
      const res = await apiRequest<{ backup: { backupPath: string; sizeBytes: number } }>(
        '/api/admin/system/backup',
        { method: 'POST' }
      );
      notify(
        'success',
        'Veritabanı Yedeği Oluşturuldu!',
        `Boyut: ${Math.round(res.backup.sizeBytes / 1024)} KB`
      );
      loadAll();
    } catch (err) {
      notify('error', 'Yedekleme başarısız', err instanceof Error ? err.message : '');
    }
  };

  const navItems = [
    { id: 'DASHBOARD', label: 'Gösterge Paneli', icon: LayoutDashboard },
    {
      id: 'DOCUMENTS',
      label: `Belge Onayları (${dashboard?.kpis.pendingDocCount ?? 0})`,
      icon: FileCheck,
    },
    { id: 'OPERATIONS', label: 'Canlı Operasyonlar', icon: Activity },
    { id: 'USERS', label: 'Kullanıcı & Sürücüler', icon: Users },
    { id: 'FINANCE', label: 'Finans & Komisyon', icon: Wallet },
    {
      id: 'TICKETS',
      label: `Destek & Şikâyet (${dashboard?.kpis.openTicketsCount ?? 0})`,
      icon: MessageSquareWarning,
    },
    {
      id: 'AUDIT',
      label: `Güvenlik & Denetim (${dashboard?.kpis.securityAlertsCount ?? 0})`,
      icon: ShieldAlert,
    },
  ] as const;

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col">
      {/* Admin Header */}
      <header className="bg-slate-950 text-white sticky top-0 z-30 border-b border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 flex items-center justify-center font-extrabold text-sm">
              OP
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-base">UlaşımAğı Yönetim & Operasyon Merkezi</span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  {dashboard?.paymentGateway.environment ?? 'TEST'} MODU
                </span>
              </div>
              <p className="text-xs text-slate-400">{user.fullName} · Tam Yetkili Yönetici</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-400 mr-1">
              {connected ? (
                <Wifi className="w-4 h-4 text-emerald-400" />
              ) : (
                <WifiOff className="w-4 h-4 text-amber-400" />
              )}
              Canlı İzleme
            </span>
            <button
              type="button"
              onClick={handleTriggerBackup}
              className="hidden md:inline-flex items-center gap-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs font-semibold"
            >
              <DatabaseBackup className="w-3.5 h-3.5 text-emerald-400" />
              Anlık Yedek Al
            </button>
            <a
              href={buildAuthenticatedUrl('/api/admin/reports/export')}
              className="hidden md:inline-flex items-center gap-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs font-semibold"
            >
              <Download className="w-3.5 h-3.5 text-indigo-400" />
              CSV Rapor İndir
            </a>
            <button
              type="button"
              onClick={loadAll}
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

        {/* Section Nav */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex gap-1 overflow-x-auto border-t border-slate-900">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex items-center gap-2 px-3.5 py-3 text-xs font-semibold border-b-2 whitespace-nowrap transition ${
                  active
                    ? 'border-emerald-400 text-emerald-300 bg-slate-900'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Live SOS Incident Banner */}
        {sosIncidents.filter((s) => s.status !== 'RESOLVED').length > 0 && (
          <div className="rounded-3xl border-2 border-rose-500 bg-rose-50 p-5 space-y-3 shadow-md">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-950 font-extrabold text-sm">
                <ShieldAlert className="w-5 h-5 text-rose-600" />
                <span>
                  AKTİF ACİL DURUM / SOS İHBARLARI (
                  {sosIncidents.filter((s) => s.status !== 'RESOLVED').length})
                </span>
              </div>
              <span className="text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-rose-600 text-white">
                Öncelikli Müdahale
              </span>
            </div>

            <div className="space-y-2.5">
              {sosIncidents
                .filter((s) => s.status !== 'RESOLVED')
                .map((sos) => (
                  <div
                    key={sos.id}
                    className="rounded-2xl bg-white border border-rose-200 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="font-bold text-slate-900">
                        [{sos.severity}] {sos.reporterName} ({sos.reporterRole}) · Tel:{' '}
                        {sos.reporterPhone}
                      </div>
                      <div className="text-slate-700">
                        Güzergâh: <strong>{sos.route}</strong>
                        {sos.driverName && (
                          <>
                            {' '}
                            · Sürücü: <strong>{sos.driverName}</strong> ({sos.plateNumber})
                          </>
                        )}
                      </div>
                      <div className="text-rose-800 font-semibold">Bildirim: {sos.reason}</div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={sosNotes[sos.id] ?? ''}
                        onChange={(e) =>
                          setSosNotes((prev) => ({ ...prev, [sos.id]: e.target.value }))
                        }
                        placeholder="Müdahale notu..."
                        className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                      />
                      {sos.status === 'OPEN' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/admin/sos/${sos.id}`, {
                              method: 'PATCH',
                              body: {
                                status: 'ACKNOWLEDGED',
                                resolutionNotes: sosNotes[sos.id] ?? 'İncelemeye alındı',
                              },
                            });
                            notify('info', 'SOS ihbarı incelemeye alındı');
                            loadAll();
                          }}
                          className="rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold px-3 py-1.5"
                        >
                          Üstlen
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/api/admin/sos/${sos.id}`, {
                            method: 'PATCH',
                            body: {
                              status: 'RESOLVED',
                              resolutionNotes:
                                sosNotes[sos.id] ?? 'Taraflarla görüşüldü, güvenlik doğrulandı',
                            },
                          });
                          notify('success', 'SOS ihbarı çözümlendi olarak kapatıldı');
                          loadAll();
                        }}
                        className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5"
                      >
                        Çözümlendi Kapat
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        )}

        {loading ? (
          <div className="bg-white rounded-2xl p-12 text-center text-sm text-slate-500">
            Operasyon merkezi verileri yükleniyor...
          </div>
        ) : (
          <>
            {/* 1. DASHBOARD */}
            {section === 'DASHBOARD' && dashboard && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                  <div className="bg-white rounded-2xl border border-slate-200 p-4">
                    <div className="text-xs text-slate-500">Canlı Havuzdaki Talepler</div>
                    <div className="text-2xl font-extrabold text-indigo-700 mt-1">
                      {dashboard.kpis.openTripsCount}
                    </div>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-4">
                    <div className="text-xs text-slate-500">Aktif Eşleşen Seferler</div>
                    <div className="text-2xl font-extrabold text-emerald-700 mt-1">
                      {dashboard.kpis.activeTripsCount}
                    </div>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-4">
                    <div className="text-xs text-slate-500">Tamamlanan Yolculuk</div>
                    <div className="text-2xl font-extrabold text-slate-900 mt-1">
                      {dashboard.kpis.completedTripsCount}
                    </div>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-4">
                    <div className="text-xs text-slate-500">Tahsil Edilen Ciro</div>
                    <div className="text-2xl font-extrabold text-slate-900 mt-1">
                      {dashboard.kpis.capturedGrossTry.toLocaleString('tr-TR')} ₺
                    </div>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-4">
                    <div className="text-xs text-slate-500">Net Platform Komisyonu</div>
                    <div className="text-2xl font-extrabold text-emerald-600 mt-1">
                      {dashboard.kpis.capturedCommissionTry.toLocaleString('tr-TR')} ₺
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
                    <h3 className="text-sm font-bold text-slate-900">Sürücü ve Kullanıcı Havuzu</h3>
                    <p className="text-xs text-slate-600">
                      Kayıtlı Yolcu: <strong>{dashboard.kpis.passengerCount}</strong> · Kayıtlı Sürücü:{' '}
                      <strong>{dashboard.kpis.driverCount}</strong> · Çevrimiçi Sürücü:{' '}
                      <strong className="text-emerald-700">{dashboard.kpis.onlineDriverCount}</strong>
                    </p>
                    <p className="text-xs text-amber-700 font-semibold">
                      Onay Bekleyen Belge: {dashboard.kpis.pendingDocCount} adet
                    </p>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
                    <h3 className="text-sm font-bold text-slate-900">Emanet ve Hakediş Dengesi</h3>
                    <p className="text-xs text-slate-600">
                      Açık Provizyon (Escrow): <strong>{dashboard.kpis.escrowHeldTry} ₺</strong>
                    </p>
                    <p className="text-xs text-slate-600">
                      Bekleyen Sürücü Hakedişi: <strong>{dashboard.kpis.pendingPayoutTry} ₺</strong>
                    </p>
                    <p className="text-xs text-slate-600">
                      İadeler: <strong>{dashboard.kpis.totalRefundedTry} ₺</strong> · İptal Geliri:{' '}
                      <strong>{dashboard.kpis.cancellationFeesTry} ₺</strong>
                    </p>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2">
                    <h3 className="text-sm font-bold text-slate-900">Yasal ve Ödeme Geçidi Durumu</h3>
                    <p className="text-xs text-slate-600">
                      Sağlayıcı: <strong className="font-mono">{dashboard.paymentGateway.provider}</strong>
                    </p>
                    <p className="text-xs text-slate-600">
                      Ortam: <strong>{dashboard.paymentGateway.environment}</strong> (Canlı Ticari Faaliyet:{' '}
                      {dashboard.paymentGateway.liveCommercialActive ? 'Açık' : 'Kapalı / Hukuk Onayı Bekliyor'})
                    </p>
                  </div>
                </div>

                {dashboard.regionalStats && dashboard.regionalStats.length > 0 && (
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          İstanbul Canlı Bölgesel Operasyon Haritası
                        </h3>
                        <p className="text-xs text-slate-500">
                          İlçe bazlı anlık çevrimiçi sürücü arzı, bekleyen talep yoğunluğu ve aktif sefer dağılımı
                        </p>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-emerald-500" /> Dengeli
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-amber-500" /> Yoğun Talep
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-rose-500" /> Arz Eksik
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                      {dashboard.regionalStats.map((reg) => {
                        const shortage = reg.openTrips > 0 && reg.onlineDrivers === 0;
                        const busy = reg.openTrips > reg.onlineDrivers;
                        const badgeClass = shortage
                          ? 'bg-rose-100 text-rose-800 border-rose-200'
                          : busy
                            ? 'bg-amber-100 text-amber-800 border-amber-200'
                            : 'bg-emerald-100 text-emerald-800 border-emerald-200';
                        const badgeText = shortage
                          ? 'Arz Eksik'
                          : busy
                            ? 'Yoğun Talep'
                            : 'Dengeli';

                        return (
                          <div
                            key={reg.region}
                            className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-xs font-bold text-slate-900">{reg.region}</div>
                                <div className="text-[10px] text-slate-500">
                                  {reg.side === 'ANADOLU' ? 'Anadolu Yakası' : 'Avrupa Yakası'}
                                </div>
                              </div>
                              <span
                                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${badgeClass}`}
                              >
                                {badgeText}
                              </span>
                            </div>
                            <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                              <div className="rounded-lg bg-white border border-slate-200 py-1.5">
                                <div className="text-xs font-extrabold text-emerald-700">
                                  {reg.onlineDrivers}
                                </div>
                                <div className="text-[10px] text-slate-500">Sürücü</div>
                              </div>
                              <div className="rounded-lg bg-white border border-slate-200 py-1.5">
                                <div className="text-xs font-extrabold text-indigo-700">
                                  {reg.openTrips}
                                </div>
                                <div className="text-[10px] text-slate-500">Bekleyen</div>
                              </div>
                              <div className="rounded-lg bg-white border border-slate-200 py-1.5">
                                <div className="text-xs font-extrabold text-slate-800">
                                  {reg.activeTrips}
                                </div>
                                <div className="text-[10px] text-slate-500">Aktif</div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 2. DRIVER DOCUMENT VERIFICATION */}
            {section === 'DOCUMENTS' && (
              <div className="space-y-4">
                <h2 className="text-lg font-bold text-slate-900">
                  Sürücü Yasal Belge Onay ve Geçerlilik Kuyruğu
                </h2>
                {documents.length === 0 ? (
                  <div className="bg-white rounded-2xl p-8 text-center text-xs text-slate-500">
                    Kayıtlı sürücü belgesi bulunmuyor.
                  </div>
                ) : (
                  <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600 uppercase">
                          <tr>
                            <th className="p-3.5">Sürücü & Araç</th>
                            <th className="p-3.5">Belge Türü</th>
                            <th className="p-3.5">Geçerlilik Tarihi</th>
                            <th className="p-3.5">Durum</th>
                            <th className="p-3.5">Dosya</th>
                            <th className="p-3.5 text-right">İşlem</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {documents.map((doc) => (
                            <tr key={doc.id}>
                              <td className="p-3.5">
                                <div className="font-bold text-slate-900">{doc.driverName}</div>
                                <div className="text-slate-500">{doc.vehicleSummary}</div>
                              </td>
                              <td className="p-3.5 font-semibold">{doc.docType}</td>
                              <td className="p-3.5">
                                <span className={doc.isExpired ? 'text-rose-600 font-bold' : ''}>
                                  {new Date(doc.expiresAt).toLocaleDateString('tr-TR')}
                                  {doc.isExpired ? ' (SÜRESİ DOLMUŞ)' : ''}
                                </span>
                              </td>
                              <td className="p-3.5">
                                <span
                                  className={`font-bold px-2.5 py-0.5 rounded-full ${
                                    doc.status === 'APPROVED'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : doc.status === 'REJECTED'
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  {doc.status}
                                </span>
                              </td>
                              <td className="p-3.5">
                                <a
                                  href={buildAuthenticatedUrl(
                                    `/api/driver/documents/${doc.id}/download`
                                  )}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-indigo-600 font-semibold hover:underline"
                                >
                                  İncele <ExternalLink className="w-3 h-3" />
                                </a>
                              </td>
                              <td className="p-3.5 text-right space-x-2">
                                {doc.status !== 'APPROVED' && (
                                  <button
                                    type="button"
                                    onClick={() => handleReviewDoc(doc.id, 'APPROVED')}
                                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 font-semibold"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" /> Onayla
                                  </button>
                                )}
                                {doc.status !== 'REJECTED' && (
                                  <button
                                    type="button"
                                    onClick={() => setRejectDocId(doc.id)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white px-2.5 py-1.5 font-semibold"
                                  >
                                    <XCircle className="w-3.5 h-3.5" /> Reddet
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 3. LIVE OPERATIONS */}
            {section === 'OPERATIONS' && ops && (
              <div className="space-y-6">
                <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden">
                  <div className="p-4 border-b border-slate-100 font-bold text-slate-900">
                    Canlı Talepler, Eşleşmeler ve Yolculuklar
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 uppercase">
                        <tr>
                          <th className="p-3.5">Durum</th>
                          <th className="p-3.5">Yolcu</th>
                          <th className="p-3.5">Güzergâh & Kategori</th>
                          <th className="p-3.5">Başvuru</th>
                          <th className="p-3.5">Eşleşen Sürücü & Ücret</th>
                          <th className="p-3.5 text-right">Müdahale</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {ops.trips.map((t) => (
                          <tr key={t.id}>
                            <td className="p-3.5 font-bold">{t.status}</td>
                            <td className="p-3.5">
                              <div className="font-semibold text-slate-900">{t.passengerName}</div>
                              <div className="text-slate-500">{t.passengerPhone}</div>
                            </td>
                            <td className="p-3.5">
                              <div className="font-semibold">
                                {t.pickupRegion} → {t.dropoffRegion}
                              </div>
                              <div className="text-slate-500">
                                {t.vehicleCategory} · {t.passengerCount} Yolcu
                              </div>
                            </td>
                            <td className="p-3.5 font-semibold">{t.totalApplications} teklif</td>
                            <td className="p-3.5">
                              {t.match ? (
                                <div>
                                  <div className="font-semibold text-emerald-800">
                                    {t.match.driverName} ({t.match.plateNumber})
                                  </div>
                                  <div className="text-slate-500">
                                    {t.match.agreedPriceTry} ₺ (Komisyon: {t.match.commissionAmountTry} ₺)
                                  </div>
                                </div>
                              ) : (
                                <span className="text-slate-400">Henüz Eşleşmedi</span>
                              )}
                            </td>
                            <td className="p-3.5 text-right">
                              {!['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(t.status) && (
                                <button
                                  type="button"
                                  onClick={() => handleAdminCancelTrip(t.id)}
                                  className="text-rose-600 font-semibold hover:underline"
                                >
                                  Operasyon İptali
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* 4. USERS & DRIVERS */}
            {section === 'USERS' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-lg font-bold text-slate-900">Kullanıcı ve Sürücü Yönetimi</h2>
                  <select
                    value={userRoleFilter}
                    onChange={(e) => setUserRoleFilter(e.target.value)}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
                  >
                    <option value="">Tüm Roller</option>
                    <option value="PASSENGER">Yalnızca Yolcular</option>
                    <option value="DRIVER">Yalnızca Sürücüler</option>
                    <option value="ADMIN">Yöneticiler</option>
                  </select>
                </div>

                <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 uppercase">
                        <tr>
                          <th className="p-3.5">Ad Soyad & Rol</th>
                          <th className="p-3.5">İletişim</th>
                          <th className="p-3.5">Puan</th>
                          <th className="p-3.5">Sürücü Uyumluluk & Araç</th>
                          <th className="p-3.5">Durum</th>
                          <th className="p-3.5 text-right">Yönetim</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {users.map((u) => (
                          <tr key={u.id}>
                            <td className="p-3.5">
                              <div className="font-bold text-slate-900">{u.fullName}</div>
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100">
                                {u.role}
                              </span>
                            </td>
                            <td className="p-3.5">
                              <div>{u.email}</div>
                              <div className="text-slate-500">{u.phone}</div>
                            </td>
                            <td className="p-3.5 font-semibold">★ {u.ratingAvg.toFixed(2)}</td>
                            <td className="p-3.5">
                              {u.driverInfo ? (
                                <div>
                                  <div className="font-semibold">{u.driverInfo.vehicleLabel}</div>
                                  <div
                                    className={
                                      u.driverInfo.compliance.eligible
                                        ? 'text-emerald-700 font-semibold'
                                        : 'text-amber-700'
                                    }
                                  >
                                    {u.driverInfo.compliance.eligible
                                      ? 'Tam Uyumlu & Onaylı'
                                      : u.driverInfo.compliance.reasons[0] ?? 'Onay Bekliyor'}
                                  </div>
                                </div>
                              ) : (
                                '-'
                              )}
                            </td>
                            <td className="p-3.5 font-bold">{u.status}</td>
                            <td className="p-3.5 text-right">
                              {u.role !== 'ADMIN' && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleUserSuspend(u)}
                                  className={`rounded-lg px-3 py-1.5 font-semibold ${
                                    u.status === 'SUSPENDED'
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-rose-50 text-rose-700 border border-rose-200'
                                  }`}
                                >
                                  {u.status === 'SUSPENDED' ? 'Aktifleştir' : 'Askıya Al'}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* 5. FINANCE, COMMISSION & PAYOUTS */}
            {section === 'FINANCE' && finance && (
              <div className="space-y-6">
                <form
                  onSubmit={handleUpdateCommission}
                  className="bg-white rounded-3xl border border-slate-200 p-5 flex flex-wrap items-end gap-4"
                >
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Platform Komisyon Oranı (%)
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={1}
                      max={40}
                      value={commPercent}
                      onChange={(e) => setCommPercent(e.target.value)}
                      className="w-36 rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Geç İptal Kesinti Bedeli (₺)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      value={cancelFeeInput}
                      onChange={(e) => setCancelFeeInput(e.target.value)}
                      className="w-36 rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold"
                    />
                  </div>
                  <button
                    type="submit"
                    className="rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold px-5 py-2.5 text-xs"
                  >
                    Finans Kurallarını Güncelle
                  </button>
                </form>

                {/* Driver Payouts */}
                <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden">
                  <div className="p-4 border-b border-slate-100 font-bold text-slate-900">
                    Sürücü Hakediş Ödemeleri (Mutabakat)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 uppercase">
                        <tr>
                          <th className="p-3.5">Sürücü</th>
                          <th className="p-3.5">Sefer</th>
                          <th className="p-3.5">Brüt / Komisyon / Net</th>
                          <th className="p-3.5">IBAN</th>
                          <th className="p-3.5">Durum</th>
                          <th className="p-3.5 text-right">İşlem</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {finance.payouts.map((p) => (
                          <tr key={p.id}>
                            <td className="p-3.5 font-bold">{p.driverName}</td>
                            <td className="p-3.5">{p.route}</td>
                            <td className="p-3.5">
                              {p.grossAmountTry} ₺ / -{p.commissionAmountTry} ₺ /{' '}
                              <strong className="text-emerald-700">{p.netAmountTry} ₺</strong>
                            </td>
                            <td className="p-3.5 font-mono text-slate-500">{p.payoutIbanMasked}</td>
                            <td className="p-3.5 font-bold">{p.status}</td>
                            <td className="p-3.5 text-right">
                              {p.status === 'PENDING' && (
                                <button
                                  type="button"
                                  onClick={() => handleSettlePayout(p.id)}
                                  className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 font-semibold"
                                >
                                  Hakedişi Öde & Kapat
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Payment Transactions */}
                <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden">
                  <div className="p-4 border-b border-slate-100 font-bold text-slate-900">
                    Ödeme Geçidi İşlem Defteri
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 uppercase">
                        <tr>
                          <th className="p-3.5">Yolcu → Sürücü</th>
                          <th className="p-3.5">Ortam / Kart</th>
                          <th className="p-3.5">Brüt</th>
                          <th className="p-3.5">Komisyon</th>
                          <th className="p-3.5">İade / Kesinti</th>
                          <th className="p-3.5">Durum</th>
                          <th className="p-3.5 text-right">İade</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {finance.transactions.map((tx) => (
                          <tr key={tx.id}>
                            <td className="p-3.5">
                              <div className="font-semibold">
                                {tx.passengerName} → {tx.driverName}
                              </div>
                              <div className="text-slate-500">{tx.route}</div>
                            </td>
                            <td className="p-3.5">
                              <span className="font-mono font-bold">{tx.environment}</span> ·{' '}
                              {tx.paymentMethodMasked}
                            </td>
                            <td className="p-3.5 font-bold">{tx.grossAmountTry} ₺</td>
                            <td className="p-3.5 text-emerald-700 font-semibold">
                              +{tx.commissionAmountTry} ₺
                            </td>
                            <td className="p-3.5">
                              İade: {tx.refundedAmountTry} ₺ · İptal: {tx.cancellationFeeTry} ₺
                            </td>
                            <td className="p-3.5 font-bold">{tx.status}</td>
                            <td className="p-3.5 text-right">
                              {['CAPTURED', 'AUTHORIZED'].includes(tx.status) && (
                                <button
                                  type="button"
                                  onClick={() => handleRefundPayment(tx.id)}
                                  className="text-rose-600 font-semibold hover:underline"
                                >
                                  Tam İade Et
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* 6. SUPPORT & COMPLAINTS */}
            {section === 'TICKETS' && (
              <div className="space-y-4">
                <h2 className="text-lg font-bold text-slate-900">Şikâyet ve Destek Talepleri</h2>
                {tickets.length === 0 ? (
                  <div className="bg-white rounded-2xl p-8 text-center text-xs text-slate-500">
                    Destek kaydı bulunmuyor.
                  </div>
                ) : (
                  tickets.map((t) => (
                    <div
                      key={t.id}
                      className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 mr-2">
                            {t.category}
                          </span>
                          <span className="font-bold text-slate-900">{t.subject}</span>
                        </div>
                        <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-slate-100">
                          {t.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">{t.description}</p>
                      <div className="text-[11px] text-slate-400">
                        Gönderen: {t.userName} ({t.userRole} · {t.userEmail})
                      </div>

                      {t.status !== 'RESOLVED' ? (
                        <div className="flex flex-col sm:flex-row gap-2 pt-2">
                          <input
                            type="text"
                            value={ticketNotes[t.id] ?? t.adminNotes}
                            onChange={(e) =>
                              setTicketNotes((prev) => ({ ...prev, [t.id]: e.target.value }))
                            }
                            placeholder="Kullanıcıya iletilecek çözüm / operasyon notu..."
                            className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleResolveTicket(t.id, 'RESOLVED')}
                            className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold px-4 py-2 text-xs"
                          >
                            Çözümlendi Olarak Kapat
                          </button>
                        </div>
                      ) : (
                        <div className="text-xs text-emerald-800 bg-emerald-50 p-2.5 rounded-xl">
                          <strong>Çözüm Notu:</strong> {t.adminNotes}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {/* 7. SECURITY & AUDIT LOGS */}
            {section === 'AUDIT' && audits && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white rounded-3xl border border-rose-200 overflow-hidden">
                  <div className="p-4 bg-rose-50 border-b border-rose-100 font-bold text-rose-950 text-sm">
                    Güvenlik ve Yetkisiz Erişim Kayıtları (Security Audit Logs)
                  </div>
                  {audits.securityLogs.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      Henüz engellenen yetkisiz erişim girişimi yok.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
                      {audits.securityLogs.map((s) => (
                        <div key={s.id} className="p-4 text-xs space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-rose-700">{s.eventType}</span>
                            <span className="text-slate-400">
                              {new Date(s.createdAt).toLocaleString('tr-TR')}
                            </span>
                          </div>
                          <div className="text-slate-800 font-medium">{s.reason}</div>
                          <div className="text-slate-500">
                            Aktör: {s.userName} ({s.userRole}) · Hedef: {s.resourceType}/{s.resourceId} · IP:{' '}
                            {s.ipAddress}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden">
                  <div className="p-4 bg-slate-50 border-b border-slate-100 font-bold text-slate-900 text-sm">
                    Operasyonel Denetim Kayıtları (Audit Trail)
                  </div>
                  <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
                    {audits.auditLogs.map((a) => (
                      <div key={a.id} className="p-4 text-xs space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-indigo-700">{a.action}</span>
                          <span className="text-slate-400">
                            {new Date(a.createdAt).toLocaleString('tr-TR')}
                          </span>
                        </div>
                        <div className="text-slate-600">
                          Aktör: <strong>{a.actorName}</strong> ({a.actorRole}) · Kayıt: {a.entityType}/
                          {a.entityId}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* Document Rejection Modal */}
      {rejectDocId && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">Belge Ret Gerekçesi</h3>
            <input
              type="text"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Örn: Belge okunaklı değil veya geçerlilik tarihi uyuşmuyor"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectDocId(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
              >
                Vazgeç
              </button>
              <button
                type="button"
                onClick={() => handleReviewDoc(rejectDocId, 'REJECTED', rejectReason)}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold"
              >
                Reddet
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
