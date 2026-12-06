import React, { useState } from 'react';
import {
  ShieldCheck,
  Car,
  Users,
  Lock,
  CheckCircle2,
  ArrowRight,
  KeyRound,
  AlertCircle,
  Sparkles,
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
    sub: 'Açık talebi + 2 sürücü teklifi hazır',
    email: 'elif.yilmaz@yolcu.test',
    password: 'Yolcu1234!',
    badge: 'YOLCU',
    color: 'bg-indigo-600 hover:bg-indigo-700 text-white',
  },
  {
    label: 'Onaylı Sürücü (Ahmet Demir)',
    sub: 'Mercedes Vito VIP · Tüm belgeler onaylı',
    email: 'ahmet.demir@surucu.test',
    password: 'Surucu1234!',
    badge: 'SÜRÜCÜ',
    color: 'bg-amber-600 hover:bg-amber-700 text-white',
  },
  {
    label: 'Onaylı Sürücü (Zeynep Arslan)',
    sub: 'Corolla Hybrid Konfor · Çevrimiçi',
    email: 'zeynep.arslan@surucu.test',
    password: 'Surucu1234!',
    badge: 'SÜRÜCÜ',
    color: 'bg-amber-600 hover:bg-amber-700 text-white',
  },
  {
    label: 'Belge Bekleyen Sürücü (Can)',
    sub: 'Yönetici belge onay testi için',
    email: 'can.ozturk@surucu.test',
    password: 'Surucu1234!',
    badge: 'ADAY SÜRÜCÜ',
    color: 'bg-slate-700 hover:bg-slate-800 text-white',
  },
  {
    label: 'Operasyon Merkezi (Admin)',
    sub: 'Belge onay, finans, denetim ve izleme',
    email: 'operasyon@ulasimagi.test',
    password: 'Admin1234!',
    badge: 'YÖNETİM',
    color: 'bg-emerald-700 hover:bg-emerald-800 text-white',
  },
];

export function AuthView({ onAuthenticated }: AuthViewProps) {
  const { notify } = useToast();
  const [mode, setMode] = useState<AuthMode>('LOGIN');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pilotCodeHint, setPilotCodeHint] = useState<string | null>(null);

  // Form states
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
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-white flex flex-col">
      {/* Pilot Compliance Banner */}
      <div className="bg-amber-500/15 border-b border-amber-400/30 px-4 py-2 text-center text-xs text-amber-200">
        <span className="font-semibold text-amber-300">PİLOT / TEST ORTAMI:</span> Bu platform, belgeli ulaşım
        sağlayıcıları ile yolcuları buluşturan dijital aracılık altyapısıdır. Canlı ticari tahsilat kapalıdır; tüm ödemeler
        test emanet geçidinde simüle edilmektedir.
      </div>

      <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Value Proposition & Core Product Mechanic */}
        <div className="lg:col-span-7 space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full bg-indigo-500/20 border border-indigo-400/30 px-3.5 py-1.5 text-xs font-medium text-indigo-200">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            KVKK Korumalı · Belgeli Sürücü Doğrulamalı · Yolcu Seçimli Pazaryeri
          </div>

          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-tight">
            İlk Tıklayan Değil,{' '}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-300 to-emerald-300">
              Yolcunun Seçtiği Belgeli Sürücü
            </span>{' '}
            Eşleşir.
          </h1>

          <p className="text-slate-300 text-base sm:text-lg leading-relaxed max-w-2xl">
            UlaşımAğı klasik taksi çağırma uygulaması değildir. Yolcu talebi anonim olarak canlı iş havuzuna
            düşer; yetki belgeli sürücüler teklif verir, seçim hakkı her zaman yolcuda kalır.
          </p>

          {/* 4-Step Product Flow */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2">
            <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
              <div className="flex items-center gap-2.5 text-indigo-300 font-semibold text-sm">
                <Lock className="w-4 h-4" />
                1. Anonim Talep & Gizlilik Kilidi
              </div>
              <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
                Eşleşme kesinleşmeden önce yolcunun adı, telefonu, açık adresi ve özel notları hiçbir sürücüye
                açılmaz; yalnızca genel bölge ve araç ihtiyacı yayınlanır.
              </p>
            </div>

            <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
              <div className="flex items-center gap-2.5 text-amber-300 font-semibold text-sm">
                <Car className="w-4 h-4" />
                2. Belgeli Sürücü Başvuruları
              </div>
              <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
                Kimlik, ehliyet, ruhsat, sigorta ve ulaşım yetki belgesi yönetici onaylı sürücüler ücret ve varış
                süresi teklifiyle başvurur.
              </p>
            </div>

            <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
              <div className="flex items-center gap-2.5 text-emerald-300 font-semibold text-sm">
                <Users className="w-4 h-4" />
                3. Yolcu Karşılaştırır & Seçer
              </div>
              <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
                Yolcu; teklif edilen ücret, tahmini varış süresi, araç modeli ve sürücü puanlarını karşılaştırıp
                dilediği sürücüyü atomik işlemle kesinleştirir.
              </p>
            </div>

            <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
              <div className="flex items-center gap-2.5 text-sky-300 font-semibold text-sm">
                <CheckCircle2 className="w-4 h-4" />
                4. Biniş PIN Kodu & Emanet Ödeme
              </div>
              <p className="mt-1.5 text-xs text-slate-300 leading-relaxed">
                Özel bilgiler yalnızca eşleşen taraflara açılır. 4 haneli biniş PIN doğrulaması, şeffaf platform
                komisyonu ve sürücü hakediş mutabakatı kaydedilir.
              </p>
            </div>
          </div>

          {/* One-Click Real Pilot Test Accounts */}
          <div className="rounded-2xl bg-slate-900/90 border border-slate-700/80 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Sparkles className="w-4 h-4 text-amber-400" />
                Hızlı Pilot Hesap Girişi (Gerçek Veritabanı Oturumu)
              </div>
              <span className="text-[11px] text-slate-400">
                Farklı sekmelerde farklı rollerle eşzamanlı canlı test yapabilirsiniz
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {PILOT_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  disabled={loading}
                  onClick={() => performLogin(acc.email, acc.password)}
                  className="flex items-center justify-between gap-3 rounded-xl bg-slate-800/90 hover:bg-slate-800 border border-slate-700 px-3.5 py-2.5 text-left transition group disabled:opacity-50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${acc.color}`}>
                        {acc.badge}
                      </span>
                      <span className="text-xs font-semibold text-white truncate">{acc.label}</span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate mt-0.5">{acc.sub}</p>
                  </div>
                  <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-white shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right Authentication Card */}
        <div className="lg:col-span-5 bg-white text-slate-900 rounded-3xl shadow-2xl border border-slate-200 p-6 sm:p-8">
          {/* Mode Tabs */}
          {(mode === 'LOGIN' || mode === 'REGISTER') && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl mb-6">
              <button
                type="button"
                onClick={() => {
                  setMode('LOGIN');
                  setErrorMsg(null);
                }}
                className={`py-2.5 text-sm font-semibold rounded-lg transition ${
                  mode === 'LOGIN' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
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
                className={`py-2.5 text-sm font-semibold rounded-lg transition ${
                  mode === 'REGISTER'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Yeni Hesap Oluştur
              </button>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {pilotCodeHint && (mode === 'VERIFY_OTP' || mode === 'RESET_PASSWORD') && (
            <div className="mb-4 rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900">
              <p className="font-semibold">Pilot Test Doğrulama Kodu Kutusu:</p>
              <p className="mt-1">
                Harici SMS/E-posta ağ geçidi yerine test doğrulama kodunuz:{' '}
                <code className="font-mono font-bold text-sm bg-amber-100 px-2 py-0.5 rounded">
                  {pilotCodeHint}
                </code>
              </p>
            </div>
          )}

          {mode === 'LOGIN' && (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Platforma Giriş Yapın</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Yolcu, Sürücü veya Operasyon Merkezi hesabınızla oturum açın.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="login-email">
                  E-posta Adresi
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ornek@eposta.com"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700" htmlFor="login-password">
                    Şifre
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('FORGOT_PASSWORD');
                      setErrorMsg(null);
                    }}
                    className="text-xs font-medium text-indigo-600 hover:underline"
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
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3 text-sm transition disabled:opacity-50"
              >
                {loading ? 'Oturum Açılıyor...' : 'Güvenli Giriş Yap'}
              </button>
            </form>
          )}

          {mode === 'REGISTER' && (
            <form onSubmit={handleRegisterSubmit} className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Yeni Hesap Oluştur</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Hesap türünüzü seçerek kayıt ve doğrulama adımını tamamlayın.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setRole('PASSENGER')}
                  className={`rounded-xl border p-3 text-left transition ${
                    role === 'PASSENGER'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-950'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs font-bold">Yolcu Hesabı</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Talep oluştur & sürücü seç</div>
                </button>
                <button
                  type="button"
                  onClick={() => setRole('DRIVER')}
                  className={`rounded-xl border p-3 text-left transition ${
                    role === 'DRIVER'
                      ? 'border-amber-600 bg-amber-50 text-amber-950'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs font-bold">Sürücü Hesabı</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Belge yükle & teklif ver</div>
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="reg-name">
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
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="reg-email">
                    E-posta
                  </label>
                  <input
                    id="reg-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="ad@ornek.com"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="reg-phone">
                    Telefon Numarası
                  </label>
                  <input
                    id="reg-phone"
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+905321234567"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="reg-password">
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
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-600 focus:outline-none"
                />
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={kvkkConsent}
                  onChange={(e) => setKvkkConsent(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>
                  6698 sayılı KVKK kapsamındaki{' '}
                  <button
                    type="button"
                    onClick={() => setShowKvkkModal(true)}
                    className="text-indigo-600 font-semibold underline"
                  >
                    Aydınlatma Metni ve Gizlilik Kurallarını
                  </button>{' '}
                  okudum, kişisel verilerimin eşleşme kuralları çerçevesinde işlenmesini onaylıyorum.
                </span>
              </label>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3 text-sm transition disabled:opacity-50"
              >
                {loading ? 'Hesap Oluşturuluyor...' : 'Kayıt Ol ve Doğrulama Kodu Al'}
              </button>
            </form>
          )}

          {mode === 'VERIFY_OTP' && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="flex items-center gap-2 text-indigo-600">
                <KeyRound className="w-5 h-5" />
                <h2 className="text-xl font-bold text-slate-900">İletişim Doğrulaması</h2>
              </div>
              <p className="text-xs text-slate-600">
                <strong>{email}</strong> hesabınız için üretilen 6 haneli doğrulama kodunu girin.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1" htmlFor="otp-input">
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
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-center font-mono text-lg tracking-widest focus:border-indigo-600 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-3 text-sm transition disabled:opacity-50"
              >
                {loading ? 'Doğrulanıyor...' : 'Doğrula ve Devam Et'}
              </button>
              <button
                type="button"
                onClick={() => setMode('LOGIN')}
                className="w-full text-xs text-slate-500 hover:text-slate-800 py-1"
              >
                Giriş ekranına dön
              </button>
            </form>
          )}

          {mode === 'FORGOT_PASSWORD' && (
            <form onSubmit={handleForgotSubmit} className="space-y-4">
              <h2 className="text-xl font-bold text-slate-900">Şifre Sıfırlama</h2>
              <p className="text-xs text-slate-600">
                Kayıtlı e-posta adresinizi girerek tek kullanımlık sıfırlama kodu alın.
              </p>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Kayıtlı e-posta adresiniz"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3 text-sm"
              >
                {loading ? 'Gönderiliyor...' : 'Sıfırlama Kodu Gönder'}
              </button>
              <button
                type="button"
                onClick={() => setMode('LOGIN')}
                className="w-full text-xs text-slate-500 hover:text-slate-800 py-1"
              >
                Giriş ekranına dön
              </button>
            </form>
          )}

          {mode === 'RESET_PASSWORD' && (
            <form onSubmit={handleResetSubmit} className="space-y-4">
              <h2 className="text-xl font-bold text-slate-900">Yeni Şifre Belirle</h2>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Sıfırlama Kodu</label>
                <input
                  type="text"
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Yeni Şifre (En az 8 karakter)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-3 text-sm"
              >
                {loading ? 'Güncelleniyor...' : 'Şifreyi Güncelle'}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* KVKK Illumination Modal */}
      {showKvkkModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white text-slate-900 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-lg font-bold">KVKK Aydınlatma Metni ve Veri Erişim İlkeleri</h3>
            <div className="text-xs text-slate-600 space-y-2 max-h-72 overflow-y-auto leading-relaxed">
              <p>
                <strong>1. Veri Minimizasyonu:</strong> Yolculuk talebi oluşturulduğunda adınız, telefon
                numaranız, açık adresiniz ve özel notlarınız canlı iş havuzunda kesinlikle yayınlanmaz.
              </p>
              <p>
                <strong>2. Yetkili Erişim:</strong> Özel iletişim ve adres verileriniz yalnızca sizin açık
                iradenizle seçtiğiniz ve eşleşmesi kesinleşen belgeli sürücüye yolculuk süresince açılır.
              </p>
              <p>
                <strong>3. Güvenlik Denetimi:</strong> Tüm veri erişimleri ve yetkisiz erişim denemeleri
                güvenlik denetim kayıtlarında (Security Audit Logs) izlenmektedir.
              </p>
              <p>
                <strong>4. Sürücü Belgeleri:</strong> Yüklenen kimlik, ehliyet, ruhsat, sigorta ve yetki
                belgeleri şifreli/özel dizinde saklanır ve yalnızca yetkili operasyon birimi tarafından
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
                className="rounded-xl bg-indigo-600 text-white px-4 py-2 text-xs font-semibold"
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
