import React, { useState } from 'react';
import {
  ShieldCheck,
  Car,
  Lock,
  ArrowRight,
  KeyRound,
  AlertCircle,
  Compass,
  Check,
  MapPin,
} from 'lucide-react';
import { apiRequest, ApiClientError, setStoredSessionToken } from '../lib/api.js';
import { useToast } from '../components/ToastContext.js';
import type { UserRole } from '../../shared/contracts.js';

export interface AuthenticatedUser {
  id: string;
  role: UserRole;
  fullName: string;
  email: string;
  phone: string;
  status: string;
  ratingAvg?: number;
  ratingCount?: number;
}

interface AuthViewProps {
  onAuthenticated: (user: AuthenticatedUser) => void;
}

type AuthMode = 'LOGIN' | 'REGISTER' | 'VERIFY_OTP' | 'FORGOT_PASSWORD' | 'RESET_PASSWORD';

const PILOT_ACCOUNTS = [
  {
    label: 'Yolcu (Elif Yılmaz)',
    sub: 'Talep & teklif seçimi',
    email: 'elif.yilmaz@yolcu.test',
    password: 'Yolcu1234!',
    badge: 'YOLCU',
    dot: 'bg-sky-400',
  },
  {
    label: 'Onaylı Sürücü (Ahmet Demir)',
    sub: 'Mercedes Vito VIP · Onaylı',
    email: 'ahmet.demir@surucu.test',
    password: 'Surucu1234!',
    badge: 'SÜRÜCÜ',
    dot: 'bg-amber-400',
  },
  {
    label: 'Onaylı Sürücü (Zeynep Arslan)',
    sub: 'Corolla Hybrid · Çevrimiçi',
    email: 'zeynep.arslan@surucu.test',
    password: 'Surucu1234!',
    badge: 'SÜRÜCÜ',
    dot: 'bg-amber-400',
  },
  {
    label: 'Belge Bekleyen Sürücü (Can)',
    sub: 'Belge onay akışı testi',
    email: 'can.ozturk@surucu.test',
    password: 'Surucu1234!',
    badge: 'ADAY',
    dot: 'bg-slate-400',
  },
  {
    label: 'Operasyon Merkezi (Admin)',
    sub: 'Harita, finans & denetim',
    email: 'operasyon@ulasimagi.test',
    password: 'Admin1234!',
    badge: 'YÖNETİM',
    dot: 'bg-emerald-400',
  },
];

export function AuthView({ onAuthenticated }: AuthViewProps) {
  const { notify } = useToast();
  const [mode, setMode] = useState<AuthMode>('LOGIN');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pilotCodeHint, setPilotCodeHint] = useState<string | null>(null);

  const [role, setRole] = useState<'PASSENGER' | 'DRIVER'>('PASSENGER');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('+905');
  const [password, setPassword] = useState('');
  const [kvkkConsent, setKvkkConsent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showKvkkModal, setShowKvkkModal] = useState(false);

  const performLogin = async (loginEmail: string, loginPassword: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        sessionToken: string;
        user: AuthenticatedUser;
      }>('/api/auth/login', {
        method: 'POST',
        body: { email: loginEmail, password: loginPassword },
      });
      setStoredSessionToken(res.sessionToken);
      notify('success', `Hoş geldiniz, ${res.user.fullName}`);
      onAuthenticated(res.user);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'VERIFICATION_REQUIRED') {
        const hint = err.payload.pilotTestVerificationCode as string | undefined;
        setEmail(loginEmail);
        if (hint) {
          setPilotCodeHint(hint);
          setOtpCode(hint);
        }
        setMode('VERIFY_OTP');
        setErrorMsg('Hesabınızın iletişim doğrulamasını tamamlamanız gerekiyor.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Giriş yapılamadı.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await performLogin(email, password);
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        pilotTestVerificationCode?: string;
        user: { email: string };
      }>('/api/auth/register', {
        method: 'POST',
        body: {
          role,
          fullName,
          email,
          phone,
          password,
          kvkkConsent,
        },
      });
      if (res.pilotTestVerificationCode) {
        setPilotCodeHint(res.pilotTestVerificationCode);
        setOtpCode(res.pilotTestVerificationCode);
      }
      setMode('VERIFY_OTP');
      notify('info', 'Kayıt oluşturuldu', 'Lütfen 6 haneli doğrulama kodunu onaylayın.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Kayıt işlemi başarısız oldu.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        sessionToken: string;
        user: AuthenticatedUser;
      }>('/api/auth/verify-contact', {
        method: 'POST',
        body: { email, code: otpCode },
      });
      setStoredSessionToken(res.sessionToken);
      notify('success', 'İletişim doğrulandı ve oturum açıldı!');
      onAuthenticated(res.user);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Doğrulama başarısız.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        message: string;
        pilotTestResetToken?: string;
      }>('/api/auth/forgot-password', {
        method: 'POST',
        body: { email },
      });
      if (res.pilotTestResetToken) {
        setPilotCodeHint(res.pilotTestResetToken);
        setOtpCode(res.pilotTestResetToken);
      }
      setMode('RESET_PASSWORD');
      notify('info', 'Sıfırlama kodu oluşturuldu', res.message);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    try {
      await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: { email, token: otpCode, newPassword },
      });
      setPilotCodeHint(null);
      setPassword('');
      setMode('LOGIN');
      notify('success', 'Şifreniz yenilendi', 'Yeni şifrenizle giriş yapabilirsiniz.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Şifre sıfırlanamadı.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="min-h-screen bg-[#07090F] text-slate-100 flex flex-col relative overflow-hidden"
      style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
    >
      {/* Subtle luxury ambient glow */}
      <div className="pointer-events-none absolute -top-40 -left-32 h-[520px] w-[520px] rounded-full bg-emerald-500/10 blur-[140px]" />
      <div className="pointer-events-none absolute top-1/3 -right-32 h-[460px] w-[460px] rounded-full bg-amber-500/8 blur-[150px]" />

      {/* Minimal Top Navigation Bar */}
      <header className="relative z-10 border-b border-white/[0.07] bg-[#07090F]/80 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <Compass className="w-5 h-5 text-slate-950" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-extrabold tracking-tight text-white">ROTA</span>
                <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-400 border-l border-white/15 pl-2">
                  UlaşımAğı
                </span>
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block">
                İstanbul Kontrollü Ulaşım & Transfer Pazaryeri
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden md:inline-flex items-center gap-1.5 text-xs text-slate-400">
              <MapPin className="w-3.5 h-3.5 text-emerald-400" />
              12 İstanbul Bölgesi Aktif
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] border border-white/10 px-3 py-1 text-[11px] font-medium text-slate-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Pilot Ortamı
            </span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-5 sm:px-8 py-10 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
        {/* Left Editorial Hero */}
        <div className="lg:col-span-7 space-y-8">
          <div className="space-y-5">
            <div className="inline-flex items-center gap-2 rounded-full bg-emerald-500/10 border border-emerald-400/25 px-3.5 py-1.5 text-xs font-medium text-emerald-300">
              <ShieldCheck className="w-3.5 h-3.5" />
              KVKK Korumalı · Belgeli Sürücü · Yolcu Seçimli Eşleşme
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-[52px] font-extrabold tracking-tight leading-[1.08] text-white">
              İlk Tıklayan Değil,{' '}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-300 via-teal-200 to-amber-200">
                Sizin Seçtiğiniz
              </span>{' '}
              Belgeli Sürücü.
            </h1>

            <p className="text-slate-400 text-base sm:text-lg leading-relaxed max-w-xl">
              Yolculuk talebiniz açık adresiniz gizlenerek canlı havuza düşer. Yalnızca kimlik ve yetki belgesi
              onaylı sürücüler teklif sunar; son karar her zaman sizdedir.
            </p>
          </div>

          {/* Sleek 3-Step Horizontal Feature Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
            <div className="rounded-2xl bg-white/[0.025] border border-white/[0.08] p-4 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono font-bold text-emerald-400">01</span>
                <Lock className="w-4 h-4 text-slate-400" />
              </div>
              <div className="text-sm font-bold text-white">Anonim Talep</div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Ad, telefon ve açık adres eşleşme kesinleşene kadar gizli kalır.
              </p>
            </div>

            <div className="rounded-2xl bg-white/[0.025] border border-white/[0.08] p-4 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono font-bold text-amber-300">02</span>
                <Car className="w-4 h-4 text-slate-400" />
              </div>
              <div className="text-sm font-bold text-white">Belgeli Teklifler</div>
              <p className="text-xs text-slate-400 leading-relaxed">
                5 resmi belgesi onaylı sürücüler fiyat ve varış süresiyle başvurur.
              </p>
            </div>

            <div className="rounded-2xl bg-white/[0.025] border border-white/[0.08] p-4 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono font-bold text-sky-300">03</span>
                <ShieldCheck className="w-4 h-4 text-slate-400" />
              </div>
              <div className="text-sm font-bold text-white">Biniş PIN & Emanet</div>
              <p className="text-xs text-slate-400 leading-relaxed">
                4 haneli biniş PIN doğrulaması ve şeffaf komisyon mutabakatı.
              </p>
            </div>
          </div>

          {/* Subtle Executive Pilot Role Switcher */}
          <div className="pt-2 border-t border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Hızlı Pilot Hesap Girişi
              </span>
              <span className="text-[11px] text-slate-500">Tek tıkla canlı oturum</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {PILOT_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  disabled={loading}
                  onClick={() => performLogin(acc.email, acc.password)}
                  className="group flex items-center justify-between gap-2.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] hover:border-white/20 px-3.5 py-2.5 text-left transition disabled:opacity-50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${acc.dot}`} />
                      <span className="text-xs font-semibold text-slate-100 truncate">{acc.label}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate mt-0.5 pl-3">{acc.sub}</p>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-emerald-300 group-hover:translate-x-0.5 transition shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right Dark Glassmorphic Auth Card */}
        <div className="lg:col-span-5">
          <div className="rounded-3xl bg-[#0D111C]/90 backdrop-blur-xl border border-white/10 shadow-[0_24px_80px_rgba(0,0,0,0.65)] p-6 sm:p-8">
            {/* Mode Tabs */}
            {(mode === 'LOGIN' || mode === 'REGISTER') && (
              <div className="grid grid-cols-2 gap-1 p-1 bg-white/[0.04] border border-white/[0.06] rounded-xl mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setMode('LOGIN');
                    setErrorMsg(null);
                  }}
                  className={`py-2.5 text-xs font-semibold rounded-lg transition ${
                    mode === 'LOGIN'
                      ? 'bg-white text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Giriş Yap
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('REGISTER');
                    setErrorMsg(null);
                  }}
                  className={`py-2.5 text-xs font-semibold rounded-lg transition ${
                    mode === 'REGISTER'
                      ? 'bg-white text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Yeni Hesap Oluştur
                </button>
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="mb-4 flex items-start gap-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {pilotCodeHint && (mode === 'VERIFY_OTP' || mode === 'RESET_PASSWORD') && (
              <div className="mb-4 rounded-xl bg-amber-500/10 border border-amber-400/30 p-3.5 text-xs text-amber-200">
                <p className="font-semibold text-amber-300">Pilot Doğrulama Kodu:</p>
                <p className="mt-1">
                  Test ortamı kodunuz:{' '}
                  <code className="font-mono font-bold text-sm bg-amber-400/20 text-amber-100 px-2 py-0.5 rounded">
                    {pilotCodeHint}
                  </code>
                </p>
              </div>
            )}

            {mode === 'LOGIN' && (
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <h2 className="text-xl font-bold text-white tracking-tight">Platforma Giriş Yapın</h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Yolcu, Sürücü veya Operasyon Merkezi hesabınızla devam edin.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5" htmlFor="login-email">
                    E-posta Adresi
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="ad@ornek.com"
                    className="w-full rounded-xl bg-[#07090F] border border-white/10 px-3.5 py-3 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none transition"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-slate-300" htmlFor="login-password">
                      Şifre
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('FORGOT_PASSWORD');
                        setErrorMsg(null);
                      }}
                      className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
                    >
                      Şifremi Unuttum
                    </button>
                  </div>
                  <input
                    id="login-password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl bg-[#07090F] border border-white/10 px-3.5 py-3 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none transition"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold py-3 text-sm transition shadow-lg shadow-emerald-500/15 disabled:opacity-50"
                >
                  {loading ? 'Oturum Açılıyor...' : 'Güvenli Giriş Yap'}
                </button>

                <p className="text-[11px] text-center text-slate-500 pt-1">
                  Tüm oturumlar uçtan uca şifrelenir ve güvenlik denetim kayıtlarında izlenir.
                </p>
              </form>
            )}

            {mode === 'REGISTER' && (
              <form onSubmit={handleRegisterSubmit} className="space-y-4">
                <div>
                  <h2 className="text-xl font-bold text-white tracking-tight">Yeni Hesap Oluştur</h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Hesap türünüzü seçerek doğrulama adımını tamamlayın.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setRole('PASSENGER')}
                    className={`rounded-xl border p-3 text-left transition ${
                      role === 'PASSENGER'
                        ? 'border-emerald-400/70 bg-emerald-500/10 text-white'
                        : 'border-white/10 bg-white/[0.02] text-slate-300 hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">Yolcu Hesabı</span>
                      {role === 'PASSENGER' && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">Talep oluştur & seç</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRole('DRIVER')}
                    className={`rounded-xl border p-3 text-left transition ${
                      role === 'DRIVER'
                        ? 'border-amber-400/70 bg-amber-500/10 text-white'
                        : 'border-white/10 bg-white/[0.02] text-slate-300 hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold">Sürücü Hesabı</span>
                      {role === 'DRIVER' && <Check className="w-3.5 h-3.5 text-amber-400" />}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">Belge yükle & teklif ver</div>
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5" htmlFor="reg-name">
                    Ad Soyad
                  </label>
                  <input
                    id="reg-name"
                    type="text"
                    required
                    minLength={3}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Adınız Soyadınız"
                    className="w-full rounded-xl bg-[#07090F] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5" htmlFor="reg-email">
                      E-posta
                    </label>
                    <input
                      id="reg-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="ad@ornek.com"
                      className="w-full rounded-xl bg-[#07090F] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5" htmlFor="reg-phone">
                      Telefon Numarası
                    </label>
                    <input
                      id="reg-phone"
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+905321234567"
                      className="w-full rounded-xl bg-[#07090F] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5" htmlFor="reg-password">
                    Şifre (En az 8 karakter)
                  </label>
                  <input
                    id="reg-password"
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="En az 8 karakterli şifre"
                    className="w-full rounded-xl bg-[#07090F] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                  />
                </div>

                <label className="flex items-start gap-2.5 text-xs text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={kvkkConsent}
                    onChange={(e) => setKvkkConsent(e.target.checked)}
                    className="mt-0.5 rounded border-white/20 bg-[#07090F] text-emerald-400 focus:ring-emerald-400"
                  />
                  <span>
                    6698 sayılı KVKK kapsamındaki{' '}
                    <button
                      type="button"
                      onClick={() => setShowKvkkModal(true)}
                      className="text-emerald-400 font-semibold underline hover:text-emerald-300"
                    >
                      Aydınlatma Metni ve Gizlilik Kurallarını
                    </button>{' '}
                    okudum, kişisel verilerimin eşleşme kuralları çerçevesinde işlenmesini onaylıyorum.
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold py-3 text-sm transition disabled:opacity-50"
                >
                  {loading ? 'Hesap Oluşturuluyor...' : 'Kayıt Ol ve Doğrulama Kodu Al'}
                </button>
              </form>
            )}

            {mode === 'VERIFY_OTP' && (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div className="flex items-center gap-2 text-emerald-400">
                  <KeyRound className="w-5 h-5" />
                  <h2 className="text-xl font-bold text-white">İletişim Doğrulaması</h2>
                </div>
                <p className="text-xs text-slate-400">
                  <strong className="text-slate-200">{email}</strong> hesabınız için üretilen 6 haneli doğrulama kodunu girin.
                </p>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5" htmlFor="otp-input">
                    6 Haneli Doğrulama Kodu
                  </label>
                  <input
                    id="otp-input"
                    type="text"
                    required
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="123456"
                    className="w-full rounded-xl bg-[#07090F] border border-white/10 px-3.5 py-3 text-center font-mono text-lg tracking-widest text-white focus:border-emerald-400 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold py-3 text-sm transition disabled:opacity-50"
                >
                  {loading ? 'Doğrulanıyor...' : 'Doğrula ve Devam Et'}
                </button>
                <button
                  type="button"
                  onClick={() => setMode('LOGIN')}
                  className="w-full text-xs text-slate-400 hover:text-white py-1"
                >
                  Giriş ekranına dön
                </button>
              </form>
            )}

            {mode === 'FORGOT_PASSWORD' && (
              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <h2 className="text-xl font-bold text-white">Şifre Sıfırlama</h2>
                <p className="text-xs text-slate-400">
                  Kayıtlı e-posta adresinizi girerek tek kullanımlık sıfırlama kodu alın.
                </p>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Kayıtlı e-posta adresiniz"
                  className="w-full rounded-xl bg-[#07090F] border border-white/10 px-3.5 py-3 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold py-3 text-sm"
                >
                  {loading ? 'Gönderiliyor...' : 'Sıfırlama Kodu Gönder'}
                </button>
                <button
                  type="button"
                  onClick={() => setMode('LOGIN')}
                  className="w-full text-xs text-slate-400 hover:text-white py-1"
                >
                  Giriş ekranına dön
                </button>
              </form>
            )}

            {mode === 'RESET_PASSWORD' && (
              <form onSubmit={handleResetSubmit} className="space-y-4">
                <h2 className="text-xl font-bold text-white">Yeni Şifre Belirle</h2>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Sıfırlama Kodu</label>
                  <input
                    type="text"
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    className="w-full rounded-xl bg-[#07090F] border border-white/10 px-3.5 py-2.5 text-sm font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Yeni Şifre (En az 8 karakter)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full rounded-xl bg-[#07090F] border border-white/10 px-3.5 py-2.5 text-sm text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold py-3 text-sm"
                >
                  {loading ? 'Güncelleniyor...' : 'Şifreyi Güncelle'}
                </button>
              </form>
            )}
          </div>
        </div>
      </main>

      {/* KVKK Illumination Modal */}
      {showKvkkModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0E131F] border border-white/10 text-slate-100 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold text-white">KVKK Aydınlatma Metni ve Veri Erişim İlkeleri</h3>
            <div className="text-xs text-slate-300 space-y-2.5 max-h-72 overflow-y-auto leading-relaxed">
              <p>
                <strong className="text-white">1. Veri Minimizasyonu:</strong> Yolculuk talebi oluşturulduğunda adınız,
                telefon numaranız, açık adresiniz ve özel notlarınız canlı iş havuzunda kesinlikle yayınlanmaz.
              </p>
              <p>
                <strong className="text-white">2. Yetkili Erişim:</strong> Özel iletişim ve adres verileriniz yalnızca
                sizin açık iradenizle seçtiğiniz ve eşleşmesi kesinleşen belgeli sürücüye yolculuk süresince açılır.
              </p>
              <p>
                <strong className="text-white">3. Güvenlik Denetimi:</strong> Tüm veri erişimleri ve yetkisiz erişim
                denemeleri güvenlik denetim kayıtlarında (Security Audit Logs) izlenmektedir.
              </p>
              <p>
                <strong className="text-white">4. Sürücü Belgeleri:</strong> Yüklenen kimlik, ehliyet, ruhsat, sigorta
                ve yetki belgeleri şifreli/özel dizinde saklanır ve yalnızca yetkili operasyon birimi tarafından
                incelenir.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setKvkkConsent(true);
                  setShowKvkkModal(false);
                }}
                className="rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 px-4 py-2 text-xs font-bold"
              >
                Okudum ve Onaylıyorum
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
