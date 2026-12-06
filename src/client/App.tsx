import React, { useCallback, useEffect, useState } from 'react';
import { ToastProvider } from './components/ToastContext.js';
import { apiRequest, setStoredSessionToken } from './lib/api.js';
import { AuthView, type AuthenticatedUser } from './views/AuthView.js';
import { PassengerPortal } from './views/PassengerPortal.js';
import { DriverPortal } from './views/DriverPortal.js';
import { AdminPortal } from './views/AdminPortal.js';

function AppShell() {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  useEffect(() => {
    let mounted = true;
    apiRequest<{ ok: boolean; user: AuthenticatedUser }>('/api/auth/me')
      .then((res) => {
        if (mounted) setUser(res.user);
      })
      .catch(() => {
        if (mounted) setUser(null);
      })
      .finally(() => {
        if (mounted) setCheckingAuth(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setStoredSessionToken(null);
    setUser(null);
  }, []);

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="w-10 h-10 rounded-2xl bg-indigo-600 mx-auto flex items-center justify-center font-extrabold">
            UA
          </div>
          <p className="text-sm text-slate-300">UlaşımAğı güvenli oturum kontrol ediliyor...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthView onAuthenticated={setUser} />;
  }

  if (user.role === 'PASSENGER') {
    return <PassengerPortal user={user} onLogout={handleLogout} />;
  }

  if (user.role === 'DRIVER') {
    return <DriverPortal user={user} onLogout={handleLogout} />;
  }

  return <AdminPortal user={user} onLogout={handleLogout} />;
}

export function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}
