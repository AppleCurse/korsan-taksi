import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  FileText,
  MessageSquare,
  Navigation2,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { VehicleCategory } from '../../shared/contracts.js';
import { apiRequest } from '../lib/api.js';
import { useToast } from './ToastContext.js';
import { IstanbulRouteMap, type TelemetrySnapshot } from './IstanbulRouteMap.js';

interface MatchMessageItem {
  id: string;
  senderId: string;
  senderRole: 'PASSENGER' | 'DRIVER';
  senderName: string;
  body: string;
  createdAt: string;
}

interface ReceiptData {
  receiptNo: string;
  tripId: string;
  matchId: string;
  tripStatus: string;
  pickupRegion: string;
  dropoffRegion: string;
  vehicleCategory: string;
  passengerNameMasked: string;
  driverName: string;
  vehicleSummary: string;
  confirmedAt: string;
  completedAt: string | null;
  financials: {
    grossAmountTry: number;
    commissionRatePct: number;
    commissionAmountTry: number;
    driverNetAmountTry: number;
    refundedAmountTry: number;
    cancellationFeeTry: number;
    paymentStatus: string;
    paymentProvider: string;
    paymentEnvironment: string;
    providerReference: string;
    paymentMethodMasked: string;
    payoutStatus: string;
    payoutIbanMasked: string | null;
  };
  legalDisclaimer: string;
}

interface ActiveMatchWorkspaceProps {
  tripId: string;
  pickupRegion: string;
  dropoffRegion: string;
  vehicleCategory: VehicleCategory;
  tripStatus: string;
  viewerRole: 'PASSENGER' | 'DRIVER';
  currentUserId: string;
  realtimeSignal: number;
}

export function ActiveMatchWorkspace({
  tripId,
  pickupRegion,
  dropoffRegion,
  vehicleCategory,
  tripStatus,
  viewerRole,
  currentUserId,
  realtimeSignal,
}: ActiveMatchWorkspaceProps) {
  const { notify } = useToast();

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [messages, setMessages] = useState<MatchMessageItem[]>([]);
  const [chatOpen, setChatOpen] = useState(true);
  const [draftMsg, setDraftMsg] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [updatingTelemetry, setUpdatingTelemetry] = useState(false);

  const [sosOpen, setSosOpen] = useState(false);
  const [sosReason, setSosReason] = useState('');
  const [sendingSos, setSendingSos] = useState(false);

  const [receiptModal, setReceiptModal] = useState<ReceiptData | null>(null);
  const [loadingReceipt, setLoadingReceipt] = useState(false);

  const isActiveTrip = ['MATCHED', 'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS'].includes(
    tripStatus
  );

  const refreshData = useCallback(async () => {
    try {
      const [telRes, msgRes] = await Promise.all([
        apiRequest<{ ok: boolean; telemetry: TelemetrySnapshot }>(
          `/api/trips/${tripId}/telemetry`
        ),
        apiRequest<{ ok: boolean; chatOpen: boolean; messages: MatchMessageItem[] }>(
          `/api/trips/${tripId}/messages`
        ),
      ]);
      setTelemetry(telRes.telemetry);
      setMessages(msgRes.messages);
      setChatOpen(msgRes.chatOpen);
    } catch {
      // ignore if cancelled or not authorized
    }
  }, [tripId]);

  useEffect(() => {
    refreshData();
  }, [refreshData, realtimeSignal, tripStatus]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftMsg.trim() || sendingMsg) return;
    setSendingMsg(true);
    try {
      await apiRequest(`/api/trips/${tripId}/messages`, {
        method: 'POST',
        body: { body: draftMsg.trim() },
      });
      setDraftMsg('');
      await refreshData();
    } catch (err) {
      notify('error', 'Mesaj Gönderilemedi', err instanceof Error ? err.message : '');
    } finally {
      setSendingMsg(false);
    }
  };

  const handlePushTelemetry = async (pct: number, note: string) => {
    setUpdatingTelemetry(true);
    try {
      const res = await apiRequest<{ ok: boolean; telemetry: TelemetrySnapshot }>(
        `/api/trips/${tripId}/telemetry`,
        {
          method: 'POST',
          body: {
            progressPct: pct,
            speedKmh: pct >= 95 ? 18 : 54,
            statusNote: note,
          },
        }
      );
      setTelemetry(res.telemetry);
      notify('info', 'Canlı Konum Güncellendi', `${note} (%${pct})`);
    } catch (err) {
      notify('error', 'Konum Güncellenemedi', err instanceof Error ? err.message : '');
    } finally {
      setUpdatingTelemetry(false);
    }
  };

  const handleTriggerSos = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sosReason.trim().length < 4 || sendingSos) return;
    setSendingSos(true);
    try {
      const res = await apiRequest<{ emergencyHotlineNotice: string }>(
        `/api/trips/${tripId}/sos`,
        {
          method: 'POST',
          body: { reason: sosReason.trim(), severity: 'CRITICAL' },
        }
      );
      notify('error', 'ACİL GÜVENLİK BİLDİRİMİ İLETİLDİ', res.emergencyHotlineNotice);
      setSosReason('');
      setSosOpen(false);
    } catch (err) {
      notify('error', 'Acil bildirim gönderilemedi', err instanceof Error ? err.message : '');
    } finally {
      setSendingSos(false);
    }
  };

  const handleOpenReceipt = async () => {
    setLoadingReceipt(true);
    try {
      const res = await apiRequest<{ ok: boolean; receipt: ReceiptData }>(
        `/api/trips/${tripId}/receipt`
      );
      setReceiptModal(res.receipt);
    } catch (err) {
      notify('error', 'Mutabakat özeti alınamadı', err instanceof Error ? err.message : '');
    } finally {
      setLoadingReceipt(false);
    }
  };

  return (
    <div className="space-y-4 pt-2 border-t border-slate-100">
      {/* Live Route Map & Telemetry Controls */}
      <div className="space-y-2.5">
        <IstanbulRouteMap
          pickupRegion={pickupRegion}
          dropoffRegion={dropoffRegion}
          vehicleCategory={vehicleCategory}
          telemetry={telemetry}
          compact
        />

        {telemetry && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2 text-xs text-slate-700">
            <span>
              <strong>Canlı Telemetri:</strong> %{Math.round(telemetry.progressPct)} tamamlandı ·{' '}
              {telemetry.statusNote || 'Aktif rota takibi'}
            </span>
            <span className="font-mono text-[11px] text-slate-500">
              {telemetry.lat.toFixed(4)}, {telemetry.lng.toFixed(4)} · {telemetry.speedKmh} km/s
            </span>
          </div>
        )}

        {viewerRole === 'DRIVER' && isActiveTrip && (
          <div className="rounded-xl bg-amber-50/80 border border-amber-200 p-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-amber-950 flex items-center gap-1.5">
              <Navigation2 className="w-3.5 h-3.5 text-amber-600" />
              Canlı GPS / Rota İlerlemesi Bildir:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {[
                { pct: 20, label: '%20 Yola Çıktım' },
                { pct: 50, label: '%50 Köprü / Ana Hat' },
                { pct: 80, label: '%80 Yaklaştım' },
                { pct: 98, label: '%98 Kapı Önündeyim' },
              ].map((step) => (
                <button
                  key={step.pct}
                  type="button"
                  disabled={updatingTelemetry}
                  onClick={() => handlePushTelemetry(step.pct, step.label)}
                  className="rounded-lg bg-white hover:bg-amber-100 border border-amber-300 px-2.5 py-1 text-[11px] font-semibold text-amber-950 transition disabled:opacity-50"
                >
                  {step.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Audited In-App Match Chat */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
            <MessageSquare className="w-4 h-4 text-indigo-600" />
            <span>Güvenli Eşleşme İçi Mesajlaşma</span>
          </div>
          <span className="text-[11px] text-slate-500">
            {chatOpen ? 'Uçtan uca kayıtlı & yetkili kanal' : 'Salt okunur arşiv'}
          </span>
        </div>

        <div className="p-3.5 max-h-48 overflow-y-auto space-y-2 bg-slate-50/40">
          {messages.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-3">
              Henüz mesaj yok. Buluşma noktası detaylarını buradan güvenle yazabilirsiniz.
            </p>
          ) : (
            messages.map((m) => {
              const mine = m.senderId === currentUserId;
              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-xs ${
                      mine
                        ? 'bg-indigo-600 text-white rounded-br-sm'
                        : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                    }`}
                  >
                    <div className="font-semibold text-[10px] opacity-80 mb-0.5">
                      {m.senderName} ({m.senderRole === 'DRIVER' ? 'Sürücü' : 'Yolcu'})
                    </div>
                    <p className="leading-relaxed break-words">{m.body}</p>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {chatOpen && isActiveTrip && (
          <form
            onSubmit={handleSendMessage}
            className="p-2.5 border-t border-slate-200 bg-white flex gap-2"
          >
            <input
              type="text"
              value={draftMsg}
              onChange={(e) => setDraftMsg(e.target.value)}
              placeholder="Buluşma veya konum notu yazın..."
              maxLength={400}
              className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              type="submit"
              disabled={sendingMsg || !draftMsg.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold px-3.5 py-2 text-xs transition disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              Gönder
            </button>
          </form>
        )}
      </div>

      {/* Action Footer: Receipt & Emergency SOS */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={handleOpenReceipt}
          disabled={loadingReceipt}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition"
        >
          <FileText className="w-3.5 h-3.5 text-indigo-600" />
          {loadingReceipt ? 'Yükleniyor...' : 'Dijital Mutabakat Özeti'}
        </button>

        {isActiveTrip && (
          <button
            type="button"
            onClick={() => setSosOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-2 text-xs font-bold shadow-sm transition"
          >
            <AlertOctagon className="w-3.5 h-3.5" />
            Acil Güvenlik / SOS Bildir
          </button>
        )}
      </div>

      {/* SOS Inline Panel */}
      {sosOpen && (
        <form
          onSubmit={handleTriggerSos}
          className="rounded-2xl border-2 border-rose-300 bg-rose-50 p-4 space-y-3"
        >
          <div className="flex items-start gap-2 text-rose-950">
            <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="text-xs">
              <p className="font-bold">Operasyon Merkezi Acil Güvenlik İhbarı</p>
              <p className="text-rose-800 mt-0.5">
                Bu bildirim anında Yönetim & Operasyon Merkezine sesli/görsel alarm düşürür ve güvenlik kaydı açar.
                Hayati tehlike anında doğrudan <strong>112 Acil Çağrı Merkezini</strong> arayınız.
              </p>
            </div>
          </div>
          <textarea
            rows={2}
            required
            minLength={4}
            value={sosReason}
            onChange={(e) => setSosReason(e.target.value)}
            placeholder="Acil durumu kısaca açıklayın (ör. Güzergâh dışı sürüş, güvenlik endişesi, araç arızası)..."
            className="w-full rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setSosOpen(false)}
              className="rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-white"
            >
              Vazgeç
            </button>
            <button
              type="submit"
              disabled={sendingSos || sosReason.trim().length < 4}
              className="rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 py-1.5 text-xs font-bold disabled:opacity-50"
            >
              {sendingSos ? 'İletiliyor...' : 'Acil SOS Alarmı Gönder'}
            </button>
          </div>
        </form>
      )}

      {/* Digital Settlement Receipt Modal */}
      {receiptModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                  {receiptModal.financials.paymentEnvironment} MODU BİLGİ FİŞİ
                </span>
                <h4 className="text-base font-extrabold text-slate-900 mt-1">
                  Dijital Aracılık & Emanet Mutabakat Özeti
                </h4>
                <p className="text-xs text-slate-500 font-mono">Belge No: {receiptModal.receiptNo}</p>
              </div>
              <button
                type="button"
                onClick={() => setReceiptModal(null)}
                aria-label="Makbuzu kapat"
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 rounded-2xl p-3.5 border border-slate-200">
              <div>
                <div className="text-slate-400">Güzergâh</div>
                <div className="font-bold text-slate-900">
                  {receiptModal.pickupRegion} → {receiptModal.dropoffRegion}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Sürücü & Araç</div>
                <div className="font-bold text-slate-900">{receiptModal.driverName}</div>
                <div className="text-slate-600">{receiptModal.vehicleSummary}</div>
              </div>
              <div>
                <div className="text-slate-400">Yolcu (Maskeli)</div>
                <div className="font-semibold text-slate-800">{receiptModal.passengerNameMasked}</div>
              </div>
              <div>
                <div className="text-slate-400">Ödeme Referansı</div>
                <div className="font-mono text-[11px] text-slate-700">
                  {receiptModal.financials.providerReference}
                </div>
              </div>
            </div>

            <div className="space-y-1.5 text-xs border-t border-b border-slate-100 py-3">
              <div className="flex justify-between">
                <span className="text-slate-600">Brüt Yolculuk Tutarı:</span>
                <span className="font-bold text-slate-900">
                  {receiptModal.financials.grossAmountTry.toFixed(2)} ₺
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">
                  Platform Aracılık Komisyonu (%{receiptModal.financials.commissionRatePct}):
                </span>
                <span className="font-semibold text-indigo-700">
                  {receiptModal.financials.commissionAmountTry.toFixed(2)} ₺
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Sürücü Net Hakediş Tutarı:</span>
                <span className="font-bold text-emerald-700">
                  {receiptModal.financials.driverNetAmountTry.toFixed(2)} ₺
                </span>
              </div>
              {receiptModal.financials.refundedAmountTry > 0 && (
                <div className="flex justify-between text-amber-700">
                  <span>İade Edilen Tutar:</span>
                  <span className="font-semibold">
                    -{receiptModal.financials.refundedAmountTry.toFixed(2)} ₺
                  </span>
                </div>
              )}
              {receiptModal.financials.cancellationFeeTry > 0 && (
                <div className="flex justify-between text-rose-700">
                  <span>İptal Kesintisi:</span>
                  <span className="font-semibold">
                    {receiptModal.financials.cancellationFeeTry.toFixed(2)} ₺
                  </span>
                </div>
              )}
              <div className="flex justify-between pt-1 text-[11px] text-slate-500">
                <span>Tahsilat Durumu: {receiptModal.financials.paymentStatus}</span>
                <span>Hakediş Aktarımı: {receiptModal.financials.payoutStatus}</span>
              </div>
            </div>

            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 leading-relaxed">
              {receiptModal.legalDisclaimer}
            </p>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setReceiptModal(null)}
                className="rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-4 py-2 text-xs font-semibold"
              >
                Kapat
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
