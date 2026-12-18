import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as firebaseSignOut } from 'firebase/auth';
import { firebaseAuth, googleAuthProvider } from '../lib/firebase.ts';
import { apiFetch, getStoredToken, setStoredToken } from '../lib/api.ts';

export interface UserProfileData {
  id: number;
  userId: number;
  fullName: string;
  avatarUrl: string | null;
  onboardingCompleted: boolean;
  onboardingStep: number;
  theme: 'light' | 'dark';
  currency: string;
  deletionRequestedAt: string | null;
}

export interface AuthUserData {
  id: number;
  uid: string;
  email: string;
  role: string;
  createdAt: string;
  profile: UserProfileData;
  settings?: {
    notifyDaysBefore: string;
    browserNotifications: boolean;
    autoCloseInvoices: boolean;
    fiscalStartDay: number;
  };
}

interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant?: 'default' | 'success' | 'error' | 'warning';
}

interface AuthContextValue {
  user: AuthUserData | null;
  loading: boolean;
  theme: 'light' | 'dark';
  realtimeTick: number;
  toasts: ToastMessage[];
  notifyToast: (title: string, description?: string, variant?: ToastMessage['variant']) => void;
  dismissToast: (id: string) => void;
  loginWithEmail: (
    email: string,
    password: string,
    rememberMe: boolean
  ) => Promise<{
    requiresTwoFactor?: boolean;
    challengeToken?: string;
    method?: 'totp' | 'sms';
    maskedPhone?: string | null;
    smsPreviewCode?: string | null;
  }>;
  verifyTwoFactorLogin: (challengeToken: string, code: string, rememberMe: boolean) => Promise<void>;
  registerWithEmail: (payload: {
    fullName: string;
    email: string;
    password: string;
    confirmPassword: string;
    acceptedTerms: boolean;
  }) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
  toggleTheme: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUserData | null>(null);
  const [loading, setLoading] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('kendyweb_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [realtimeTick, setRealtimeTick] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const eventSourceRef = useRef<EventSource | null>(null);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notifyToast = useCallback(
    (title: string, description?: string, variant: ToastMessage['variant'] = 'default') => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-4), { id, title, description, variant }]);
      setTimeout(() => {
        dismissToast(id);
      }, 4500);
    },
    [dismissToast]
  );

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('kendyweb_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const refreshMe = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setUser(null);
      return;
    }
    try {
      const me = await apiFetch<AuthUserData>('/api/me');
      setUser(me);
      if (me.profile?.theme === 'dark' || me.profile?.theme === 'light') {
        setTheme(me.profile.theme);
      }
    } catch {
      setStoredToken(null);
      setUser(null);
    }
  }, []);

  // Bootstrap session from storage or Firebase auth state
  useEffect(() => {
    let mounted = true;
    const init = async () => {
      const stored = getStoredToken();
      if (stored && stored.startsWith('kw_')) {
        await refreshMe();
        if (mounted) setLoading(false);
        return;
      }
      const unsub = onAuthStateChanged(firebaseAuth, async (fbUser) => {
        if (fbUser) {
          const idToken = await fbUser.getIdToken();
          setStoredToken(idToken, false);
          await refreshMe();
        } else if (!getStoredToken()?.startsWith('kw_')) {
          setUser(null);
        }
        if (mounted) setLoading(false);
      });
      return unsub;
    };

    const unsubPromise = init();
    return () => {
      mounted = false;
      void unsubPromise.then((u) => {
        if (typeof u === 'function') u();
      });
    };
  }, [refreshMe]);

  // Real-time SSE sync stream
  useEffect(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    const token = getStoredToken();
    if (!user || !token) return;

    const es = new EventSource(`/api/realtime/stream?token=${encodeURIComponent(token)}`);
    eventSourceRef.current = es;

    const bump = () => setRealtimeTick((n) => n + 1);

    const events = [
      'transaction:created',
      'transaction:updated',
      'transaction:deleted',
      'account:created',
      'account:updated',
      'account:deleted',
      'transfer:created',
      'transfer:deleted',
      'card:created',
      'card:updated',
      'card:deleted',
      'card:purchase',
      'invoice:closed',
      'invoice:paid',
      'payable:created',
      'payable:updated',
      'payable:paid',
      'payable:deleted',
      'receivable:created',
      'receivable:updated',
      'receivable:received',
      'receivable:deleted',
      'budget:updated',
      'goal:updated',
      'patrimony:updated',
      'category:updated',
      'subcategory:updated',
      'contact:updated',
      'registry:updated',
      'profile:updated',
      'onboarding:updated',
      'data:refresh',
    ];

    for (const ev of events) {
      es.addEventListener(ev, bump);
    }

    es.addEventListener('system:version', (e) => {
      try {
        const parsed = JSON.parse((e as MessageEvent).data);
        notifyToast(
          `Nova versão disponível: v${parsed.payload?.version}`,
          parsed.payload?.title || 'Atualize ou consulte as notas em Configurações.',
          'warning'
        );
      } catch {
        // ignore
      }
      bump();
    });

    es.addEventListener('budget:alert', (e) => {
      try {
        const parsed = JSON.parse((e as MessageEvent).data);
        const payload = parsed.payload || {};
        const showToastPref = localStorage.getItem('kendyweb_budget_toast_alerts') !== 'false';
        if (showToastPref) {
          const isExceeded = Boolean(payload.isExceeded);
          notifyToast(
            isExceeded
              ? `Limite ultrapassado: ${payload.categoryName || 'Orçamento'}`
              : `Alerta de Orçamento (${payload.thresholdPercent || 80}%): ${payload.categoryName || 'Categoria'}`,
            `Gasto atingiu ${payload.percentUsed ?? 80}% do valor definido em ${payload.month || ''}.`,
            isExceeded ? 'error' : 'warning'
          );
        }
      } catch {
        // ignore
      }
      bump();
    });

    return () => {
      es.close();
    };
  }, [user, notifyToast]);

  const loginWithEmail = async (email: string, password: string, rememberMe: boolean) => {
    const res = await apiFetch<{
      token?: string;
      user?: AuthUserData;
      requiresTwoFactor?: boolean;
      challengeToken?: string;
      method?: 'totp' | 'sms';
      maskedPhone?: string | null;
      smsPreviewCode?: string | null;
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, rememberMe }),
    });
    if (res.requiresTwoFactor) {
      return res;
    }
    if (res.token) {
      setStoredToken(res.token, rememberMe);
      await refreshMe();
    }
    return {};
  };

  const verifyTwoFactorLogin = async (challengeToken: string, code: string, rememberMe: boolean) => {
    const res = await apiFetch<{ token: string; user: AuthUserData }>('/api/auth/verify-2fa', {
      method: 'POST',
      body: JSON.stringify({ challengeToken, code }),
    });
    setStoredToken(res.token, rememberMe);
    await refreshMe();
  };

  const registerWithEmail = async (payload: {
    fullName: string;
    email: string;
    password: string;
    confirmPassword: string;
    acceptedTerms: boolean;
  }) => {
    const res = await apiFetch<{ token: string; user: AuthUserData }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setStoredToken(res.token, true);
    await refreshMe();
    notifyToast('Bem-vindo ao KendyWeb!', 'Seu ambiente financeiro exclusivo foi criado.', 'success');
  };

  const loginWithGoogle = async () => {
    const cred = await signInWithPopup(firebaseAuth, googleAuthProvider);
    const idToken = await cred.user.getIdToken();
    setStoredToken(idToken, false);
    await refreshMe();
  };

  const logout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    try {
      await firebaseSignOut(firebaseAuth);
    } catch {
      // ignore
    }
    setStoredToken(null);
    setUser(null);
  };

  const toggleTheme = async () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    if (user) {
      try {
        await apiFetch('/api/me', {
          method: 'PATCH',
          body: JSON.stringify({ theme: next }),
        });
      } catch {
        // ignore
      }
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        theme,
        realtimeTick,
        toasts,
        notifyToast,
        dismissToast,
        loginWithEmail,
        verifyTwoFactorLogin,
        registerWithEmail,
        loginWithGoogle,
        logout,
        refreshMe,
        toggleTheme,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
