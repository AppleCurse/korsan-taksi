import React, { useState } from 'react';
import {
  Car,
  ShieldCheck,
  Zap,
  Lock,
  UserCheck,
  ArrowRight,
  Sparkles,
  User,
  Crown,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { ISTANBUL_REGIONS } from '../../../shared/types';
import type { AuthResponse, UserRole, VehicleCategory } from '../../../shared/types';
import { authApi } from '../lib/api';
import { useToast } from '../components/ToastContext';

interface AuthPageProps {
  onAuthSuccess: (auth: AuthResponse) => void;
}

const DEMO_ACCOUNTS = [
  {
    label: 'Yolcu (Ahmet)',
    sub: 'Talep Oluştur & Şoför Seç',
    email: 'ahmet@rota.app',
    pass: 'Yolcu123!',
    badge: 'YOLCU',
    color: 'border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300',
    icon: User,
  },
  {
    label: 'Şoför 1 (Mehmet)',
    sub: 'Online • Taksi • Kadıköy',
    email: 'mehmet@rota.app',
    pass: 'Sofor123!',
    badge: 'ŞOFÖR',
    color: 'border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300',
    icon: Car,
  },
  {
    label: 'Şoför 2 (Can)',
    sub: 'Online • VIP Transfer • Beşiktaş',
    email: 'can@rota.app',
    pass: 'Sofor123!',
    badge: 'VIP ŞOFÖR',
    color: 'border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300',
    icon: Sparkles,
  },
  {
    label: 'Yönetici (Admin)',
    sub: 'Operasyon & Belge Onay',
    email: 'admin@rota.app',
    pass: 'Admin123!',
    badge: 'ADMİN',
    color: 'border-purple-500/40 bg-purple-500/10 hover:bg-purple-500/20 text-purple-300',
    icon: Crown,
  },
] as const;

export function AuthPage({ onAuthSuccess }: AuthPageProps) {
  const { addToast } = useToast();
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [loading, setLoading] = useState(false);
  const [demoLoadingEmail, setDemoLoadingEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Login state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register state
  const [role, setRole] = useState<UserRole>('PASSENGER');
  const [fullName, setFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [phone, setPhone] = useState('+90 5');
  const [regPassword, setRegPassword] = useState('');

  // Driver registration fields
  const [category, setCategory] = useState<VehicleCategory>('TAXI');
  const [vehicleMake, setVehicleMake] = useState('Fiat');
  const [vehicleModel, setVehicleModel] = useState('Egea');
  const [vehicleYear, setVehicleYear] = useState(2023);
  const [vehiclePlate, setVehiclePlate] = useState('34 T');
  const [vehicleColor, setVehicleColor] = useState('Sarı');
  const [seatCapacity, setSeatCapacity] = useState(4);
  const [licenseNumber, setLicenseNumber] = useState('TR-IST-');
  const [currentRegion, setCurrentRegion] = useState<string>(ISTANBUL_REGIONS[0]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await authApi.login(loginEmail.trim(), loginPassword);
      addToast('success', 'Hoş geldiniz', `${res.user.fullName} olarak giriş yapıldı.`);
      onAuthSuccess(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Giriş başarısız.';
      setError(msg);
      addToast('error', 'Giriş Hatası', msg);
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async (email: string, pass: string) => {
    setError(null);
    setDemoLoadingEmail(email);
    try {
      const res = await authApi.login(email, pass);
      addToast('success', 'Demo Girişi Başarılı', `${res.user.fullName} (${res.user.role})`);
      onAuthSuccess(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Demo girişi başarısız.';
      setError(msg);
      addToast('error', 'Demo Giriş Hatası', msg);
    } finally {
      setDemoLoadingEmail(null);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await authApi.register({
        role,
        fullName: fullName.trim(),
        email: regEmail.trim(),
        phone: phone.trim(),
        password: regPassword,
        ...(role === 'DRIVER'
          ? {
              category,
              vehicleMake,
              vehicleModel,
              vehicleYear: Number(vehicleYear),
              vehiclePlate: vehiclePlate.toUpperCase(),
              vehicleColor,
              seatCapacity: Number(seatCapacity),
              licenseNumber,
              currentRegion,
              identityDocUrl: 'https://docs.rota.app/demo/kimlik.pdf',
              driverLicenseDocUrl: 'https://docs.rota.app/demo/ehliyet.pdf',
              vehicleRegistrationDocUrl: 'https://docs.rota.app/demo/ruhsat.pdf',
              insuranceDocUrl: 'https://docs.rota.app/demo/sigorta.pdf',
              transportPermitDocUrl: 'https://docs.rota.app/demo/yetki-belgesi.pdf',
            }
          : {}),
      });
      addToast(
        'success',
        'Kayıt Tamamlandı',
        role === 'DRIVER'
          ? 'Şoför hesabınız oluşturuldu. Belge onayı sonrası havuza katılabilirsiniz.'
          : 'ROTA hesabınız oluşturuldu.'
      );
      onAuthSuccess(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Kayıt başarısız.';
      setError(msg);
      addToast('error', 'Kayıt Hatası', msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex flex-col">
      {/* Top Demo Bar */}
      <div className="border-b border-slate-800/80 bg-[#0D1320]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 py-3">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
              <Zap className="w-4 h-4 shrink-0" />
              <span>Hızlı Demo Girişi (Tek Tıkla Test Et):</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {DEMO_ACCOUNTS.map((acc) => {
                const Icon = acc.icon;
                const isBusy = demoLoadingEmail === acc.email;
                return (
                  <button
                    key={acc.email}
                    type="button"
                    disabled={demoLoadingEmail !== null}
                    onClick={() => handleDemoLogin(acc.email, acc.pass)}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-60 ${acc.color}`}
                  >
                    {isBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <Icon className="w-4 h-4 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-100 truncate">
                        {acc.label}
                      </div>
                      <div className="text-[10px] opacity-80 truncate">{acc.sub}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 max-w-7xl w-full mx-auto px-4 py-8 lg:py-12 grid lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* Left Hero */}
        <div className="lg:col-span-6 space-y-6">
          <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs font-semibold tracking-wide">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            İSTANBUL CANLI ULAŞIM PAZARYERİ
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-400 to-sky-500 flex items-center justify-center shadow-lg shadow-emerald-500/20">
                <Car className="w-6 h-6 text-slate-950" />
              </div>
              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
                ROTA
              </h1>
            </div>
            <p className="text-xl sm:text-2xl font-semibold text-slate-200 leading-snug">
              Yolcu ve Onaylı Şoförler İçin{' '}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-sky-400">
                Şeffaf & Anlık Eşleşme
              </span>{' '}
              Pazaryeri
            </p>
            <p className="text-sm sm:text-base text-slate-400 leading-relaxed max-w-xl">
              ROTA’da yolcular talebini canlı iş havuzuna bırakır; belgeleri doğrulanmış
              taksi ve özel transfer şoförleri tahmini varış süresiyle teklif verir.
              Yolcu şoförünü özgürce seçer!
            </p>
          </div>

          <div className="grid sm:grid-cols-3 gap-3 pt-2">
            <div className="rounded-2xl bg-[#111827]/90 border border-slate-800 p-4 space-y-2">
              <div className="w-8 h-8 rounded-lg bg-sky-500/15 text-sky-400 flex items-center justify-center">
                <Lock className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-semibold text-slate-100">
                Eşleşme Öncesi Gizlilik
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Açık adres, telefon ve yolcu adı eşleşme gerçekleşene kadar havuzda gizli tutulur.
              </p>
            </div>

            <div className="rounded-2xl bg-[#111827]/90 border border-slate-800 p-4 space-y-2">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
                <UserCheck className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-semibold text-slate-100">
                Şoförünü Kendin Seç
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Gelen başvuruları puan, araç modeli ve varış süresine göre canlı karşılaştır.
              </p>
            </div>

            <div className="rounded-2xl bg-[#111827]/90 border border-slate-800 p-4 space-y-2">
              <div className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-semibold text-slate-100">
                Doğrulanmış Filo
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Tüm şoförler ruhsat, ehliyet, sigorta ve yetki belgesi onayı ile sisteme kabul edilir.
              </p>
            </div>
          </div>
        </div>

        {/* Right Auth Card */}
        <div className="lg:col-span-6">
          <div className="bg-[#111827] border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl">
            {/* Tabs */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#090D16] rounded-xl border border-slate-800 mb-6">
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setError(null);
                }}
                className={`py-2.5 text-sm font-semibold rounded-lg transition-all cursor-pointer ${
                  tab === 'login'
                    ? 'bg-slate-800 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Giriş Yap
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('register');
                  setError(null);
                }}
                className={`py-2.5 text-sm font-semibold rounded-lg transition-all cursor-pointer ${
                  tab === 'register'
                    ? 'bg-slate-800 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Kayıt Ol
              </button>
            </div>

            {error && (
              <div className="mb-5 flex items-start gap-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {tab === 'login' ? (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    E-posta Adresi
                  </label>
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="ornek@rota.app"
                    className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Şifre
                  </label>
                  <input
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition-colors"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold py-3 text-sm transition-all cursor-pointer disabled:opacity-60"
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <span>Sisteme Giriş Yap</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            ) : (
              <form onSubmit={handleRegister} className="space-y-4">
                {/* Role selector */}
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Hesap Türü
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setRole('PASSENGER')}
                      className={`flex items-center justify-center gap-2 py-2.5 rounded-xl border text-sm font-semibold transition-all cursor-pointer ${
                        role === 'PASSENGER'
                          ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                          : 'border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <User className="w-4 h-4" />
                      Yolcu
                    </button>
                    <button
                      type="button"
                      onClick={() => setRole('DRIVER')}
                      className={`flex items-center justify-center gap-2 py-2.5 rounded-xl border text-sm font-semibold transition-all cursor-pointer ${
                        role === 'DRIVER'
                          ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                          : 'border-slate-800 bg-[#090D16] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Car className="w-4 h-4" />
                      Şoför
                    </button>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Ad Soyad
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Adınız Soyadınız"
                      className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3.5 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Telefon
                    </label>
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+90 532 000 00 00"
                      className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3.5 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      E-posta
                    </label>
                    <input
                      type="email"
                      required
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      placeholder="ornek@rota.app"
                      className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3.5 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Şifre
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      placeholder="En az 6 karakter"
                      className="w-full rounded-xl bg-[#090D16] border border-slate-800 px-3.5 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                {role === 'DRIVER' && (
                  <div className="rounded-2xl bg-[#090D16] border border-slate-800 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-amber-400">
                        Araç & Belge Bilgileri
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Admin onayı sonrası aktifleşir
                      </span>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Hizmet Kategorisi
                        </label>
                        <select
                          value={category}
                          onChange={(e) => setCategory(e.target.value as VehicleCategory)}
                          className="w-full rounded-lg bg-[#111827] border border-slate-700 px-3 py-2 text-xs text-slate-100"
                        >
                          <option value="TAXI">Sarı / Turkuaz Taksi</option>
                          <option value="PRIVATE_TRANSFER">Özel Transfer (VIP)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Başlangıç Bölgesi
                        </label>
                        <select
                          value={currentRegion}
                          onChange={(e) => setCurrentRegion(e.target.value)}
                          className="w-full rounded-lg bg-[#111827] border border-slate-700 px-3 py-2 text-xs text-slate-100"
                        >
                          {ISTANBUL_REGIONS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Marka
                        </label>
                        <input
                          type="text"
                          required
                          value={vehicleMake}
                          onChange={(e) => setVehicleMake(e.target.value)}
                          className="w-full rounded-lg bg-[#111827] border border-slate-700 px-3 py-2 text-xs text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Model
                        </label>
                        <input
                          type="text"
                          required
                          value={vehicleModel}
                          onChange={(e) => setVehicleModel(e.target.value)}
                          className="w-full rounded-lg bg-[#111827] border border-slate-700 px-3 py-2 text-xs text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Yıl
                        </label>
                        <input
                          type="number"
                          required
                          min={2010}
                          max={2027}
                          value={vehicleYear}
                          onChange={(e) => setVehicleYear(Number(e.target.value))}
                          className="w-full rounded-lg bg-[#111827] border border-slate-700 px-3 py-2 text-xs text-slate-100"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Plaka
                        </label>
                        <input
                          type="text"
                          required
                          value={vehiclePlate}
                          onChange={(e) => setVehiclePlate(e.target.value)}
                          className="w-full rounded-lg bg-[#111827] border border-slate-700 px-3 py-2 text-xs text-slate-100 uppercase"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Renk
                        </label>
                        <input
                          type="text"
                          required
                          value={vehicleColor}
                          onChange={(e) => setVehicleColor(e.target.value)}
                          className="w-full rounded-lg bg-[#111827] border border-slate-700 px-3 py-2 text-xs text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Koltuk
                        </label>
                        <input
                          type="number"
                          required
                          min={2}
                          max={16}
                          value={seatCapacity}
                          onChange={(e) => setSeatCapacity(Number(e.target.value))}
                          className="w-full rounded-lg bg-[#111827] border border-slate-700 px-3 py-2 text-xs text-slate-100"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Ticari / Yetki Belge No
                      </label>
                      <input
                        type="text"
                        required
                        value={licenseNumber}
                        onChange={(e) => setLicenseNumber(e.target.value)}
                        className="w-full rounded-lg bg-[#111827] border border-slate-700 px-3 py-2 text-xs text-slate-100"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold py-3 text-sm transition-all cursor-pointer disabled:opacity-60"
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <span>Hesap Oluştur</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
