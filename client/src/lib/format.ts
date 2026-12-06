import type {
  ApplicationStatus,
  DriverVerificationStatus,
  RideStatus,
  VehicleCategory,
} from '../../../shared/types';

export function formatTRY(amount: number): string {
  return new Intl.NumberFormat('tr-TR', {
    style: 'currency',
    currency: 'TRY',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatElapsedTimer(createdAtIso: string, nowMs: number): string {
  const createdMs = new Date(createdAtIso).getTime();
  const diffSec = Math.max(0, Math.floor((nowMs - createdMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('tr-TR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function getRideStatusMeta(status: RideStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'OPEN':
      return {
        label: 'Açık Talep',
        className: 'bg-sky-500/15 text-sky-400 border border-sky-500/30',
      };
    case 'MATCHED':
      return {
        label: 'Eşleşti',
        className: 'bg-amber-500/15 text-amber-400 border border-amber-500/30',
      };
    case 'IN_PROGRESS':
      return {
        label: 'Yolculukta',
        className: 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30',
      };
    case 'COMPLETED':
      return {
        label: 'Tamamlandı',
        className: 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20',
      };
    case 'CANCELLED':
      return {
        label: 'İptal Edildi',
        className: 'bg-rose-500/15 text-rose-400 border border-rose-500/30',
      };
    case 'EXPIRED':
      return {
        label: 'Süresi Doldu',
        className: 'bg-slate-500/15 text-slate-400 border border-slate-500/30',
      };
  }
}

export function getVerificationMeta(status: DriverVerificationStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'APPROVED':
      return {
        label: 'Onaylı Şoför',
        className: 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30',
      };
    case 'PENDING':
      return {
        label: 'Belge Onayı Bekliyor',
        className: 'bg-amber-500/15 text-amber-400 border border-amber-500/30',
      };
    case 'REJECTED':
      return {
        label: 'Başvuru Reddedildi',
        className: 'bg-rose-500/15 text-rose-400 border border-rose-500/30',
      };
    case 'SUSPENDED':
      return {
        label: 'Askıya Alındı',
        className: 'bg-rose-500/15 text-rose-400 border border-rose-500/30',
      };
  }
}

export function getCategoryLabel(category: VehicleCategory): string {
  return category === 'TAXI' ? 'Sarı / Turkuaz Taksi' : 'Özel Transfer (VIP)';
}

export function getApplicationStatusMeta(status: ApplicationStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'PENDING':
      return {
        label: 'Değerlendiriliyor',
        className: 'bg-sky-500/15 text-sky-400 border border-sky-500/30',
      };
    case 'ACCEPTED':
      return {
        label: 'Seçildi',
        className: 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30',
      };
    case 'REJECTED':
      return {
        label: 'Başka Şoför Seçildi',
        className: 'bg-slate-500/15 text-slate-400 border border-slate-500/30',
      };
    case 'WITHDRAWN':
      return {
        label: 'Geri Çekildi',
        className: 'bg-slate-500/15 text-slate-400 border border-slate-500/30',
      };
  }
}
