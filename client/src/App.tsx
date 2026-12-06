import React, { useCallback, useEffect, useState } from 'react';
import {
  Car,
  LogOut,
  Wifi,
  WifiOff,
  Loader2,
  ShieldAlert,
  CheckCircle2,
} from 'lucide-react';
import type {
  AuthResponse,
  DriverProfile,
  UserPublic,
  WsServerEvent,
} from '../../shared/types';
import {
  authApi,
  clearStoredToken,
  getStoredToken,
  setStoredToken,
  useWebSocket,
} from './lib/api';
import { ToastProvider, useToast } from './components/ToastContext';
import { AuthPage } from './pages/AuthPage';
import { PassengerDashboard } from './pages/PassengerDashboard';
import { DriverDashboard } from './pages/DriverDashboard';
import { AdminDashboard } from './pages/AdminDashboard';

function AppShell() {
  const { addToast } = useToast();
  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [user, setUser] = useState<UserPublic | null>(null);
  const [driverProfile, setDriverProfile] = useState<DriverProfile | null>(null);
  const [bootstrapping, setBootstrapping] = useState<boolean>(!!getStoredToken());
  const [lastWsEvent, setLastWsEvent] = useState<WsServerEvent | null>(null);
  const [verifyingContact, setVerifyingContact] = useState(false);

  const handleWsEvent = useCallback((event: WsServerEvent) => {
    setLastWsEvent(event);
  }, []);

  const wsState = useWebSocket(token && user ? token : null, handleWsEvent);

  useEffect(() => {
    if (!token) {
      setBootstrapping(false);
      return;
    }

    let cancelled = false;
    authApi
      .me()
      .then((res) => {
        if (cancelled) return;
        setUser(res.user);
        setDriverProfile(res.driverProfile ?? null);
      })
      .catch(() => {
        if (cancelled) return;
        clearStoredToken();
        setToken(null);
        setUser(null);
        setDriverProfile(null);
      })
      .finally(() => {
        if (!cancelled) setBootstrapping(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleAuthSuccess = (auth: AuthResponse) => {
    setStoredToken(auth.token);
    setToken(auth.token);
    setUser(auth.user);
    setDriverProfile(auth.driverProfile ?? null);
  };

  const handleLogout = () => {
    clearStoredToken();
    setToken(null);
    setUser(null);
    setDriverProfile(null);
    setLastWsEvent(null);
    addToast('info', 'Çıkış Yapıldı', 'Oturumunuz güvenli şekilde sonlandırıldı.');
  };

  const handleVerifyContact = async () => {
    setVerifyingContact(true);
    try {
      const res = await authApi.verifyContact('both');
      setUser(res.user);
      addToast(
        'success',
        'İletişim Bilgileri Doğrulandı',
        'E-posta ve telefon numaranız doğrulandı.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Doğrulama başarısız.';
      addToast('error', 'Hata', msg);
    } finally {
      setVerifyingContact(false);
    }
  };

  if (bootstrapping) {
    return (
      <div className="min-h-screen bg-[#090D16] flex flex-col items-center justify-center gap-3 text-slate-300">
        <Loader2 className="w-8 h-8 animate-spin text-emerald-400" />
        <span className="text-sm font-medium">ROTA Oturumu Yükleniyor...</span>
      </div>
    );
  }

  if (!user || !token) {
    return <AuthPage onAuthSuccess={handleAuthSuccess} />;
  }

  const roleLabel =
    user.role === 'PASSENGER'
      ? 'Yolcu'
      : user.role === 'DRIVER'
      ? 'Şoför'
      : 'Yönetici';

  const roleColor =
    user.role === 'PASSENGER'
      ? 'bg-sky-500/15 text-sky-400 border-sky-500/30'
      : user.role === 'DRIVER'
      ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
      : 'bg-purple-500/15 text-purple-400 border-purple-500/30';

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#0D1320]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-400 to-sky-500 flex items-center justify-center shadow-md shadow-emerald-500/15">
              <Car className="w-5 h-5 text-slate-950" />
            </div>
            <div>
              <div className="text-base font-extrabold tracking-tight text-white leading-none">
                ROTA
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                Dijital Ulaşım Pazaryeri
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* WebSocket Status */}
            <div
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium ${
                wsState === 'connected'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                  : wsState === 'connecting'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-400'
              }`}
            >
              {wsState === 'connected' ? (
                <Wifi className="w-3.5 h-3.5" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" />
              )}
              <span>
                {wsState === 'connected'
                  ? 'Canlı Bağlantı'
                  : wsState === 'connecting'
                  ? 'Bağlanıyor...'
                  : 'Bağlantı Yok'}
              </span>
            </div>

            <span
              className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border ${roleColor}`}
            >
              {roleLabel}
            </span>

            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Çıkış</span>
            </button>
          </div>
        </div>
      </header>

      {/* Contact Verification Banner */}
      {(!user.emailVerified || !user.phoneVerified) && (
        <div className="bg-amber-500/10 border-b border-amber-500/25">
          <div className="max-w-7xl mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-amber-300">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>
                Hesap güvenliğiniz için e-posta ve telefon numaranızı doğrulamanız önerilir.
              </span>
            </div>
            <button
              type="button"
              disabled={verifyingContact}
              onClick={handleVerifyContact}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {verifyingContact ? 'Doğrulanıyor...' : 'Hemen Doğrula'}
            </button>
          </div>
        </div>
      )}

      {/* Role-Based Dashboard */}
      <main className="flex-1">
        {user.role === 'PASSENGER' && (
          <PassengerDashboard user={user} lastWsEvent={lastWsEvent} />
        )}
        {user.role === 'DRIVER' && (
          <DriverDashboard
            user={user}
            driverProfile={driverProfile}
            onProfileUpdate={setDriverProfile}
            lastWsEvent={lastWsEvent}
          />
        )}
        {user.role === 'ADMIN' && (
          <AdminDashboard user={user} lastWsEvent={lastWsEvent} />
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}
