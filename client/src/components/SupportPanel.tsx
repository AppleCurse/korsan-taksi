import React, { useCallback, useEffect, useState } from 'react';
import {
  LifeBuoy,
  Send,
  Loader2,
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  MessageSquare,
  RefreshCw,
} from 'lucide-react';
import type {
  FullRideDetails,
  SupportTicket,
  TicketStatus,
  WsServerEvent,
} from '../../../shared/types';
import { ticketApi } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useToast } from './ToastContext';

interface SupportPanelProps {
  rides: FullRideDetails[];
  lastWsEvent: WsServerEvent | null;
}

const CATEGORY_OPTIONS: Array<{
  value: SupportTicket['category'];
  label: string;
}> = [
  { value: 'PAYMENT', label: 'Ödeme & Ücret' },
  { value: 'SAFETY', label: 'Güvenlik' },
  { value: 'BEHAVIOR', label: 'Davranış & İletişim' },
  { value: 'TECHNICAL', label: 'Teknik Sorun' },
  { value: 'OTHER', label: 'Diğer' },
];

export function getTicketStatusMeta(status: TicketStatus): {
  label: string;
  className: string;
  icon: typeof Clock;
} {
  switch (status) {
    case 'OPEN':
      return {
        label: 'Açık',
        className: 'bg-sky-500/15 text-sky-400 border border-sky-500/30',
        icon: Clock,
      };
    case 'IN_REVIEW':
      return {
        label: 'İnceleniyor',
        className: 'bg-amber-500/15 text-amber-400 border border-amber-500/30',
        icon: AlertTriangle,
      };
    case 'RESOLVED':
      return {
        label: 'Çözüldü',
        className: 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30',
        icon: CheckCircle2,
      };
    case 'REJECTED':
      return {
        label: 'Reddedildi',
        className: 'bg-rose-500/15 text-rose-400 border border-rose-500/30',
        icon: XCircle,
      };
  }
}

export function getTicketCategoryLabel(cat: SupportTicket['category']): string {
  return CATEGORY_OPTIONS.find((c) => c.value === cat)?.label || cat;
}

export function SupportPanel({ rides, lastWsEvent }: SupportPanelProps) {
  const { addToast } = useToast();
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [category, setCategory] = useState<SupportTicket['category']>('PAYMENT');
  const [rideId, setRideId] = useState<string>('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');

  const fetchTickets = useCallback(async () => {
    try {
      const { tickets: myTickets } = await ticketApi.getMyTickets();
      setTickets(myTickets);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Destek talepleri yüklenemedi.';
      addToast('error', 'Yükleme Hatası', msg);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    fetchTickets();
  }, [fetchTickets]);

  useEffect(() => {
    if (!lastWsEvent) return;
    if (lastWsEvent.type === 'TICKET_UPDATED') {
      const updated = lastWsEvent.payload;
      setTickets((prev) => {
        const exists = prev.some((t) => t.id === updated.id);
        return exists
          ? prev.map((t) => (t.id === updated.id ? updated : t))
          : [updated, ...prev];
      });
      const meta = getTicketStatusMeta(updated.status);
      addToast(
        updated.status === 'RESOLVED' ? 'success' : 'info',
        'Destek Talebi Güncellendi',
        `"${updated.subject}" → ${meta.label}`
      );
    }
  }, [lastWsEvent, addToast]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !description.trim()) {
      addToast('warning', 'Eksik Bilgi', 'Lütfen konu ve açıklama alanlarını doldurun.');
      return;
    }

    setSubmitting(true);
    try {
      const { ticket } = await ticketApi.create({
        category,
        rideId: rideId || undefined,
        subject: subject.trim(),
        description: description.trim(),
      });
      setTickets((prev) => [ticket, ...prev]);
      setSubject('');
      setDescription('');
      setRideId('');
      addToast(
        'success',
        'Destek Talebi Oluşturuldu',
        'Operasyon ekibimiz en kısa sürede inceleyecektir.'
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Destek talebi gönderilemedi.';
      addToast('error', 'Gönderim Hatası', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid lg:grid-cols-12 gap-6 items-start">
      {/* Left: Create Support Ticket Form */}
      <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <LifeBuoy className="w-4 h-4 text-sky-400" />
            Yeni Destek & Şikâyet Talebi
          </h2>
        </div>
        <p className="text-xs text-slate-400">
          Yolculuk, ödeme veya güvenlik ile ilgili bildirimlerinizi doğrudan ROTA operasyon merkezine iletin.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Kategori
            </label>
            <select
              value={category}
              onChange={(e) =>
                setCategory(e.target.value as SupportTicket['category'])
              }
              className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3 py-2.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              İlgili Yolculuk (Opsiyonel)
            </label>
            <select
              value={rideId}
              onChange={(e) => setRideId(e.target.value)}
              className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3 py-2.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
            >
              <option value="">Genel Talep (Yolculuk Seçilmedi)</option>
              {rides.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.pickupRegion} → {r.dropoffRegion} ({formatDateTime(r.createdAt)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Konu
            </label>
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Örn: Fazla ücret kesintisi / Kayıp eşya"
              className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3 py-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Açıklama
            </label>
            <textarea
              required
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Yaşadığınız durumu detaylı şekilde açıklayın..."
              className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3 py-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500 resize-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold py-2.5 text-xs transition-all cursor-pointer disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <>
                <Send className="w-3.5 h-3.5" />
                Destek Talebi Gönder
              </>
            )}
          </button>
        </form>
      </div>

      {/* Right: Ticket List */}
      <div className="lg:col-span-7 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-emerald-400" />
            Taleplerim ({tickets.length})
          </h2>
          <button
            type="button"
            onClick={fetchTickets}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111827] border border-slate-800 hover:bg-slate-800 text-xs font-medium text-slate-300 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Yenile
          </button>
        </div>

        {loading ? (
          <div className="bg-[#111827] border border-slate-800 rounded-2xl p-10 flex flex-col items-center gap-2 text-slate-400">
            <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
            <span className="text-xs">Talepler yükleniyor...</span>
          </div>
        ) : tickets.length === 0 ? (
          <div className="bg-[#111827] border border-slate-800 rounded-2xl p-10 text-center space-y-2">
            <LifeBuoy className="w-8 h-8 text-slate-600 mx-auto" />
            <p className="text-sm font-medium text-slate-300">
              Henüz bir destek talebiniz bulunmuyor.
            </p>
            <p className="text-xs text-slate-500">
              İhtiyaç duyduğunuzda soldaki form üzerinden destek kaydı açabilirsiniz.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {tickets.map((ticket) => {
              const statusMeta = getTicketStatusMeta(ticket.status);
              const StatusIcon = statusMeta.icon;
              return (
                <div
                  key={ticket.id}
                  className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2.5 py-0.5 rounded-full ${statusMeta.className}`}
                        >
                          <StatusIcon className="w-3 h-3" />
                          {statusMeta.label}
                        </span>
                        <span className="text-[10px] font-medium px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300">
                          {getTicketCategoryLabel(ticket.category)}
                        </span>
                        {ticket.rideId && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#090D16] border border-slate-800 text-slate-400">
                            Yolculuk #{ticket.rideId.slice(0, 8)}
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-bold text-white pt-1">
                        {ticket.subject}
                      </h3>
                    </div>
                    <span className="text-[11px] text-slate-500">
                      {formatDateTime(ticket.createdAt)}
                    </span>
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed">
                    {ticket.description}
                  </p>

                  {ticket.adminResolution && (
                    <div className="rounded-xl bg-emerald-500/5 border border-emerald-500/25 p-3 text-xs space-y-1">
                      <div className="font-bold text-emerald-400 flex items-center justify-between">
                        <span>Operasyon Merkezi Yanıtı</span>
                        {ticket.resolvedAt && (
                          <span className="text-[10px] font-normal text-slate-400">
                            {formatDateTime(ticket.resolvedAt)}
                          </span>
                        )}
                      </div>
                      <p className="text-slate-200">{ticket.adminResolution}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
