import React, { useEffect, useState } from 'react';
import {
  Car,
  ArrowRight,
  KeyRound,
  AlertCircle,
  Check,
  MapPin,
  Navigation,
  Users,
  Sparkles,
  Crown,
} from 'lucide-react';
import { apiRequest, ApiClientError, setStoredSessionToken } from '../lib/api.js';
import { useToast } from '../components/ToastContext.js';
import type { UserRole } from '../../shared/contracts.js';
import heroFleetImg from '../assets/istanbul-fleet.jpg';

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
    sub: 'Araç seç & yola çık',
    email: 'elif.yilmaz@yolcu.test',
    password: 'Yolcu1234!',
    dot: 'bg-sky-400',
  },
  {
    label: 'Onaylı Sürücü (Ahmet Demir)',
    sub: 'Mercedes Vito VIP · Müsait',
    email: 'ahmet.demir@surucu.test',
    password: 'Surucu1234!',
    dot: 'bg-yellow-400',
  },
  {
    label: 'Onaylı Sürücü (Zeynep Arslan)',
    sub: 'Toyota Corolla Hybrid · Müsait',
    email: 'zeynep.arslan@surucu.test',
    password: 'Surucu1234!',
    dot: 'bg-yellow-400',
  },
  {
    label: 'Belge Bekleyen Sürücü (Can)',
    sub: 'Yeni sürücü adayı',
    email: 'can.ozturk@surucu.test',
    password: 'Surucu1234!',
    dot: 'bg-slate-400',
  },
  {
    label: 'Operasyon Merkezi (Admin)',
    sub: 'Canlı filo & harita yönetimi',
    email: 'operasyon@ulasimagi.test',
    password: 'Admin1234!',
    dot: 'bg-amber-500',
  },
];

const FLEET_CLASSES = [
  {
    name: 'Sarı Taksi',
    models: 'Mercedes E-Serisi · Toyota Corolla',
    plate: '34 TSL 78',
    zone: 'Kadıköy · 3 dk',
    accent: 'border-yellow-400/50 bg-yellow-400/10 text-yellow-300',
    tag: 'TAKSİ',
  },
  {
    name: 'Konfor Sedan',
    models: 'Corolla Hybrid · VW Passat',
    plate: '34 KNF 42',
    zone: 'Beşiktaş · 4 dk',
    accent: 'border-sky-400/40 bg-sky-400/10 text-sky-300',
    tag: 'KONFOR',
  },
  {
    name: 'VIP Transfer',
    models: 'Mercedes-Benz Vito VIP',
    plate: '34 VIP 99',
    zone: 'Levent / İST · 5 dk',
    accent: 'border-amber-300/40 bg-amber-300/10 text-amber-200',
    tag: 'VIP VİTO',
  },
];

const LIVE_PASSENGER_FEED = [
  {
    passenger: 'Elif Y.',
    action: "Kadıköy'de Sarı Taksi'ye bindi",
    route: 'Kadıköy → Beşiktaş',
    vehicle: 'Mercedes E-Serisi Taksi',
    eta: 'Şimdi hareket etti',
  },
  {
    passenger: 'Mert K.',
    action: "Beşiktaş'tan VIP Transfer çağırdı",
    route: 'Beşiktaş → İST Havalimanı',
    vehicle: 'Mercedes Vito VIP · 34 VIP 99',
    eta: '4 dk içinde kapıda',
  },
  {
    passenger: 'Selin A.',
    action: "Nişantaşı'nda Konfor araca bindi",
    route: 'Şişli → Ataşehir',
    vehicle: 'Toyota Corolla Hybrid',
    eta: 'Yolculuk devam ediyor',
  },
];

export function AuthView({ onAuthenticated }: AuthViewProps) {
  const { notify } = useToast();
  const [mode, setMode] = useState<AuthMode>('LOGIN');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pilotCodeHint, setPilotCodeHint] = useState<string | null>(null);
  const [feedIdx, setFeedIdx] = useState(0);

  const [role, setRole] = useState<'PASSENGER' | 'DRIVER'>('PASSENGER');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('+905');
  const [password, setPassword] = useState('');
  const [kvkkConsent, setKvkkConsent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showKvkkModal, setShowKvkkModal] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => {
      setFeedIdx((prev) => (prev + 1) % LIVE_PASSENGER_FEED.length);
    }, 3000);
    return () => window.clearInterval(id);
  }, []);

  const activeFeed = LIVE_PASSENGER_FEED[feedIdx];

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
    <div className="min-h-screen bg-[#090A0F] bg-dispatch-grid text-slate-100 flex flex-col relative overflow-hidden">
      {/* Warm Taxi-Gold Ambient Spotlights */}
      <div className="pointer-events-none absolute -top-40 left-1/4 h-[480px] w-[480px] rounded-full bg-yellow-400/10 blur-[150px]" />
      <div className="pointer-events-none absolute bottom-0 -right-24 h-[420px] w-[420px] rounded-full bg-amber-500/10 blur-[150px]" />

      {/* Classic Taxi Checkered Top Accent */}
      <div className="h-1.5 w-full bg-taxi-checker opacity-90" />

      {/* Top Navigation */}
      <header className="relative z-10 border-b border-white/[0.08] bg-[#090A0F]/85 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-yellow-400 flex items-center justify-center shadow-lg shadow-yellow-400/20">
              <Car className="w-5 h-5 text-slate-950 stroke-[2.4]" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <span className="font-display text-xl font-extrabold tracking-tight text-white">ROTA</span>
                <span className="text-[10px] font-bold uppercase tracking-[0.22em] text-yellow-400 border-l border-white/15 pl-2.5">
                  TAKSİ & VIP TRANSFER
                </span>
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block">
                İstanbul Özel Ulaşım Ağı
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden md:inline-flex items-center gap-1.5 text-xs text-slate-300">
              <MapPin className="w-3.5 h-3.5 text-yellow-400" />
              İstanbul Geneli · 7/24 Hazır Filo
            </span>
            <span className="inline-flex items-center gap-2 rounded-full bg-yellow-400/10 border border-yellow-400/30 px-3 py-1 text-[11px] font-bold text-yellow-300">
              <span className="h-2 w-2 rounded-full bg-yellow-400 animate-pulse" />
              42 ARAÇ MÜSAİT
            </span>
          </div>
        </div>
      </header>

      {/* Main Layout */}
      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-5 sm:px-8 py-8 lg:py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
        {/* Left: 3D Istanbul Fleet Showcase + Live Map + Boarding Feed */}
        <div className="lg:col-span-7 space-y-6">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full bg-yellow-400/10 border border-yellow-400/25 px-3.5 py-1 text-xs font-semibold text-yellow-300">
              <Crown className="w-3.5 h-3.5" />
              Sarı Taksi · Konfor Sedan · VIP Mercedes Vito
            </div>

            <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.06] text-white">
              İstanbul’un Seçkin{' '}
              <span className="text-yellow-400">Taksi ve VIP</span>{' '}
              Transfer Ağı.
            </h1>

            <p className="text-slate-300 text-sm sm:text-base leading-relaxed max-w-xl">
              Nereye gideceğinizi seçin; yakınınızdaki hazır Sarı Taksi, Konfor Sedan ve VIP Vito araçlarını
              görün, aracınızı ve şoförünüzü kendiniz seçerek konforla yola çıkın.
            </p>
          </div>

          {/* 3D Photorealistic Istanbul Taxi & VIP Fleet Visual */}
          <div className="relative rounded-3xl overflow-hidden border border-yellow-400/20 shadow-[0_24px_70px_rgba(0,0,0,0.75)] bg-[#0E1017]">
            <img
              src={heroFleetImg}
              alt="İstanbul Sarı Taksi ve VIP Mercedes Vito Filosu"
              className="w-full h-56 sm:h-72 object-cover object-center"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#090A0F] via-[#090A0F]/25 to-transparent" />

            {/* Floating Live Passenger & Taxi Activity Ticker */}
            <div className="absolute bottom-3 left-3 right-3 sm:bottom-4 sm:left-4 sm:right-4 rounded-2xl bg-[#090A0F]/90 backdrop-blur-md border border-white/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-9 w-9 rounded-xl bg-yellow-400/15 border border-yellow-400/30 flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4 text-yellow-400" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">
                    {activeFeed.passenger} <span className="font-normal text-slate-300">— {activeFeed.action}</span>
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {activeFeed.route} · <span className="text-yellow-300 font-medium">{activeFeed.vehicle}</span>
                  </div>
                </div>
              </div>
              <span className="text-[11px] font-mono-hud font-bold text-yellow-300 bg-yellow-400/10 border border-yellow-400/25 px-2.5 py-1 rounded-full shrink-0">
                {activeFeed.eta}
              </span>
            </div>
          </div>

          {/* Ready Fleet Classes + Interactive Istanbul Map */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            {/* Fleet Classes */}
            <div className="md:col-span-7 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-yellow-400" />
                  Hazır Bekleyen Araç Sınıfları
                </span>
                <span className="text-[11px] text-slate-400">Anlık müsaitlik</span>
              </div>
              <div className="space-y-2">
                {FLEET_CLASSES.map((item) => (
                  <div
                    key={item.name}
                    className="rounded-2xl bg-[#10121A] border border-white/[0.08] hover:border-yellow-400/35 px-4 py-3 flex items-center justify-between gap-3 transition"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${item.accent}`}>
                          {item.tag}
                        </span>
                        <span className="text-sm font-bold text-white">{item.name}</span>
                      </div>
                      <p className="text-xs text-slate-400 mt-1 truncate">{item.models}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono-hud text-xs font-bold text-yellow-300">{item.plate}</div>
                      <div className="text-[11px] text-slate-400">{item.zone}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Live Istanbul Map */}
            <div className="md:col-span-5 rounded-2xl bg-[#10121A] border border-white/[0.08] p-3.5 flex flex-col justify-between">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Navigation className="w-3.5 h-3.5 text-yellow-400" />
                  İstanbul Canlı Harita
                </span>
                <span className="text-[10px] font-mono-hud text-yellow-300">CANLI AKIŞ</span>
              </div>
              <svg viewBox="0 0 260 175" className="w-full h-auto rounded-xl bg-[#07090F] border border-white/[0.05]">
                <defs>
                  <linearGradient id="bosphorusGold" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#1e293b" stopOpacity="0.9" />
                    <stop offset="100%" stopColor="#0f172a" stopOpacity="0.95" />
                  </linearGradient>
                </defs>
                {/* Bosphorus */}
                <path
                  d="M 135 0 C 125 40, 145 72, 130 105 C 120 132, 134 156, 124 175 L 152 175 C 160 152, 146 128, 158 100 C 168 68, 150 38, 162 0 Z"
                  fill="url(#bosphorusGold)"
                />
                {/* Moving Taxi Routes */}
                <path d="M 185 120 Q 125 55 48 36" fill="none" stroke="#FACC15" strokeWidth="2" className="animate-dash-flow" />
                <path d="M 108 75 Q 155 90 205 112" fill="none" stroke="#38BDF8" strokeWidth="1.75" className="animate-dash-flow" />
                <path d="M 96 106 Q 170 115 228 145" fill="none" stroke="#F59E0B" strokeWidth="1.5" className="animate-dash-flow" />

                {/* Taxis & Districts */}
                <circle cx="48" cy="36" r="4.5" fill="#38BDF8" />
                <text x="56" y="39" fill="#CBD5E1" fontSize="8.5" fontWeight="600">İST Havalimanı</text>

                <circle cx="108" cy="75" r="5" fill="#FACC15" />
                <text x="58" y="72" fill="#FEF08A" fontSize="9" fontWeight="700">Beşiktaş</text>

                <circle cx="96" cy="106" r="4" fill="#F59E0B" />
                <text x="54" y="118" fill="#E2E8F0" fontSize="8">Taksim</text>

                <circle cx="185" cy="120" r="5.5" fill="#FACC15" />
                <text x="194" y="124" fill="#FEF08A" fontSize="9" fontWeight="700">Kadıköy</text>

                <circle cx="205" cy="112" r="4" fill="#38BDF8" />
                <text x="208" y="105" fill="#CBD5E1" fontSize="8">Ataşehir</text>

                <circle cx="228" cy="145" r="4" fill="#F59E0B" />
                <text x="200" y="162" fill="#CBD5E1" fontSize="8">SAW</text>
              </svg>
              <p className="text-[11px] text-slate-400 mt-2">
                Anadolu & Avrupa yakasında müsait araçlar anlık eşleşmeye hazır.
              </p>
            </div>
          </div>

          {/* Quick Pilot Demo Access */}
          <div className="pt-2 border-t border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-yellow-400">
                Hızlı Demo Girişi
              </span>
              <span className="text-[11px] text-slate-400">Tek tıkla tüm rolleri deneyin</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {PILOT_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  disabled={loading}
                  onClick={() => performLogin(acc.email, acc.password)}
                  className="group flex items-center justify-between gap-2 rounded-xl bg-[#10121A] hover:bg-[#161925] border border-white/[0.08] hover:border-yellow-400/50 px-3 py-2.5 text-left transition disabled:opacity-50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className={`h-2 w-2 rounded-full shrink-0 ${acc.dot}`} />
                      <span className="text-xs font-semibold text-white truncate">{acc.label}</span>
                    </div>
                    <p className="text-[10px] text-slate-400 truncate mt-0.5 pl-3.5">{acc.sub}</p>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-yellow-400 group-hover:translate-x-0.5 transition shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Taxi-Gold & Obsidian Auth Card */}
        <div className="lg:col-span-5">
          <div className="rounded-3xl bg-[#10121A]/95 backdrop-blur-2xl border border-yellow-400/20 shadow-[0_30px_90px_rgba(0,0,0,0.8)] overflow-hidden">
            <div className="h-1 w-full bg-taxi-checker" />
            <div className="p-6 sm:p-8">
              {(mode === 'LOGIN' || mode === 'REGISTER') && (
                <div className="grid grid-cols-2 gap-1 p-1 bg-white/[0.04] border border-white/[0.06] rounded-xl mb-6">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('LOGIN');
                      setErrorMsg(null);
                    }}
                    className={`py-2.5 text-xs font-bold rounded-lg transition ${
                      mode === 'LOGIN'
                        ? 'bg-yellow-400 text-slate-950 shadow-sm'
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
                    className={`py-2.5 text-xs font-bold rounded-lg transition ${
                      mode === 'REGISTER'
                        ? 'bg-yellow-400 text-slate-950 shadow-sm'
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
                <div className="mb-4 rounded-xl bg-yellow-400/10 border border-yellow-400/30 p-3.5 text-xs text-yellow-200">
                  <p className="font-semibold text-yellow-300">Doğrulama Kodu:</p>
                  <p className="mt-1">
                    Kodunuz:{' '}
                    <code className="font-mono-hud font-bold text-sm bg-yellow-400/20 text-yellow-100 px-2 py-0.5 rounded">
                      {pilotCodeHint}
                    </code>
                  </p>
                </div>
              )}

              {mode === 'LOGIN' && (
                <form onSubmit={handleLoginSubmit} className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl font-bold text-white tracking-tight">
                      Platforma Giriş Yapın
                    </h2>
                    <p className="text-xs text-slate-400 mt-1">
                      Yolcu, Sürücü veya Operasyon hesabınızla devam edin.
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
                      className="w-full rounded-xl bg-[#07080D] border border-white/10 px-3.5 py-3 text-sm text-white placeholder:text-slate-600 focus:border-yellow-400 focus:outline-none transition"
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
                        className="text-xs font-medium text-yellow-400 hover:text-yellow-300"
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
                      className="w-full rounded-xl bg-[#07080D] border border-white/10 px-3.5 py-3 text-sm text-white placeholder:text-slate-600 focus:border-yellow-400 focus:outline-none transition"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold py-3.5 text-sm transition shadow-lg shadow-yellow-400/20 disabled:opacity-50"
                  >
                    {loading ? 'Oturum Açılıyor...' : 'Giriş Yap ve Devam Et'}
                  </button>
                </form>
              )}

              {mode === 'REGISTER' && (
                <form onSubmit={handleRegisterSubmit} className="space-y-4">
                  <div>
                    <h2 className="font-display text-xl font-bold text-white tracking-tight">Yeni Hesap Oluştur</h2>
                    <p className="text-xs text-slate-400 mt-1">
                      Yolcu veya Sürücü hesabınızı hemen açın.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setRole('PASSENGER')}
                      className={`rounded-xl border p-3 text-left transition ${
                        role === 'PASSENGER'
                          ? 'border-yellow-400 bg-yellow-400/10 text-white'
                          : 'border-white/10 bg-white/[0.02] text-slate-300 hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold">Yolcu Hesabı</span>
                        {role === 'PASSENGER' && <Check className="w-3.5 h-3.5 text-yellow-400" />}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">Araç çağır & seç</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRole('DRIVER')}
                      className={`rounded-xl border p-3 text-left transition ${
                        role === 'DRIVER'
                          ? 'border-yellow-400 bg-yellow-400/10 text-white'
                          : 'border-white/10 bg-white/[0.02] text-slate-300 hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold">Sürücü Hesabı</span>
                        {role === 'DRIVER' && <Check className="w-3.5 h-3.5 text-yellow-400" />}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">Aracını kaydet & kazan</div>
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
                      className="w-full rounded-xl bg-[#07080D] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-600 focus:border-yellow-400 focus:outline-none"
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
                        className="w-full rounded-xl bg-[#07080D] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-600 focus:border-yellow-400 focus:outline-none"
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
                        className="w-full rounded-xl bg-[#07080D] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-600 focus:border-yellow-400 focus:outline-none"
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
                      className="w-full rounded-xl bg-[#07080D] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-600 focus:border-yellow-400 focus:outline-none"
                    />
                  </div>

                  <label className="flex items-start gap-2.5 text-xs text-slate-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={kvkkConsent}
                      onChange={(e) => setKvkkConsent(e.target.checked)}
                      className="mt-0.5 rounded border-white/20 bg-[#07080D] text-yellow-400 focus:ring-yellow-400"
                    />
                    <span>
                      <button
                        type="button"
                        onClick={() => setShowKvkkModal(true)}
                        className="text-yellow-400 font-semibold underline hover:text-yellow-300"
                      >
                        Kullanıcı Sözleşmesi ve KVKK Metnini
                      </button>{' '}
                      okudum, onaylıyorum.
                    </span>
                  </label>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold py-3 text-sm transition disabled:opacity-50"
                  >
                    {loading ? 'Hesap Oluşturuluyor...' : 'Kayıt Ol ve Devam Et'}
                  </button>
                </form>
              )}

              {mode === 'VERIFY_OTP' && (
                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  <div className="flex items-center gap-2 text-yellow-400">
                    <KeyRound className="w-5 h-5" />
                    <h2 className="font-display text-xl font-bold text-white">İletişim Doğrulaması</h2>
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
                      className="w-full rounded-xl bg-[#07080D] border border-white/10 px-3.5 py-3 text-center font-mono-hud text-lg tracking-widest text-white focus:border-yellow-400 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold py-3 text-sm transition disabled:opacity-50"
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
                  <h2 className="font-display text-xl font-bold text-white">Şifre Sıfırlama</h2>
                  <p className="text-xs text-slate-400">
                    Kayıtlı e-posta adresinizi girerek tek kullanımlık sıfırlama kodu alın.
                  </p>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Kayıtlı e-posta adresiniz"
                    className="w-full rounded-xl bg-[#07080D] border border-white/10 px-3.5 py-3 text-sm text-white placeholder:text-slate-600 focus:border-yellow-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold py-3 text-sm"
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
                  <h2 className="font-display text-xl font-bold text-white">Yeni Şifre Belirle</h2>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Sıfırlama Kodu</label>
                    <input
                      type="text"
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      className="w-full rounded-xl bg-[#07080D] border border-white/10 px-3.5 py-2.5 text-sm font-mono-hud text-white"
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
                      className="w-full rounded-xl bg-[#07080D] border border-white/10 px-3.5 py-2.5 text-sm text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold py-3 text-sm"
                  >
                    {loading ? 'Güncelleniyor...' : 'Şifreyi Güncelle'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* KVKK Modal */}
      {showKvkkModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#10121A] border border-white/10 text-slate-100 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <h3 className="font-display text-lg font-bold text-white">
              Kullanıcı Sözleşmesi ve Gizlilik İlkeleri
            </h3>
            <div className="text-xs text-slate-300 space-y-2.5 max-h-72 overflow-y-auto leading-relaxed">
              <p>
                <strong className="text-white">1. Gizlilik:</strong> Yolculuk talebi oluşturulduğunda adınız,
                telefonunuz ve açık adresiniz yalnızca seçtiğiniz şoför ile paylaşılır.
              </p>
              <p>
                <strong className="text-white">2. Belgeli Taşımacılık:</strong> Platformdaki tüm sürücüler kimlik,
                ehliyet, ruhsat ve sigorta kontrollerinden geçer.
              </p>
              <p>
                <strong className="text-white">3. Güvenlik:</strong> Tüm yolculuklar biniş PIN kodu ve denetim
                kayıtları ile korunur.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setKvkkConsent(true);
                  setShowKvkkModal(false);
                }}
                className="rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 px-4 py-2 text-xs font-bold"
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
