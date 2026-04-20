import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { api, ApiUser, getToken, removeToken, setToken, registerSessionRevokedHandler } from "./api";
import { loadContactOverrides, clearContactOverrides } from "./contactOverrides";
import { getSavedAccounts, upsertSavedAccount, removeSavedAccount, SavedAccount } from "./multiAccount";
import { disconnectSocket } from "./socket";
import { clearUserCaches } from "./userCache";
import { clearAllProfileVideoPlayers } from "./profileVideoCache";
import { clearAllMessageCaches } from "./messageCache";
import { invalidatePrefetchCache } from "./prefetch";

/** Wipe all in-memory session caches so data from a previous account does
 *  not leak into the new one (avatar swap, stale chat list, etc). */
function clearAllSessionCaches() {
  clearUserCaches();
  clearAllProfileVideoPlayers();
  clearAllMessageCaches();
  invalidatePrefetchCache();
}

type RegisterData = {
  phone: string;
  username: string;
  password: string;
  firstName: string;
  lastName?: string;
};

type AuthState = {
  user: ApiUser | null;
  token: string | null;
  loading: boolean;
  savedAccounts: SavedAccount[];
  login: (login: string, password: string) => Promise<void>;
  register: (data: RegisterData) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  addAccount: (loginId: string, password: string) => Promise<void>;
  addAccountViaRegister: (data: RegisterData) => Promise<void>;
  switchAccount: (account: SavedAccount) => Promise<void>;
  removeAccount: (userId: number) => Promise<void>;
};

const AuthContext = createContext<AuthState>({
  user: null,
  token: null,
  loading: true,
  savedAccounts: [],
  login: async () => {},
  register: async () => {},
  logout: async () => {},
  refreshUser: async () => {},
  addAccount: async () => {},
  addAccountViaRegister: async () => {},
  switchAccount: async () => {},
  removeAccount: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<ApiUser | null>(null);
  const [token, setTokenState] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>([]);

  const refreshSavedAccounts = async () => {
    const all = await getSavedAccounts();
    setSavedAccounts(all);
  };

  useEffect(() => {
    (async () => {
      try {
        const t = await getToken();
        if (t) {
          setTokenState(t);
          const me = await api.get<ApiUser>("/auth/me");
          setUser(me);
          await upsertSavedAccount({ token: t, user: me });
          loadContactOverrides(true).catch(() => {});
        }
      } catch {
        await removeToken();
      } finally {
        setLoading(false);
        await refreshSavedAccounts();
      }
    })();
  }, []);

  const login = async (loginId: string, password: string) => {
    const res = await api.post<{ token: string; user: ApiUser }>("/auth/login", {
      login: loginId,
      password,
    });
    // Set in-memory state first so navigation fires immediately
    setTokenState(res.token);
    setUser(res.user);
    // Persist in background — don't block navigation
    setToken(res.token).catch(() => {});
    upsertSavedAccount({ token: res.token, user: res.user })
      .then(() => refreshSavedAccounts())
      .catch(() => {});
    loadContactOverrides(true).catch(() => {});
  };

  const register = async (data: {
    phone: string;
    username: string;
    firstName: string;
    lastName?: string;
    password: string;
  }) => {
    const res = await api.post<{ token: string; user: ApiUser }>("/auth/register", data);
    // Set in-memory state first so navigation fires immediately
    setTokenState(res.token);
    setUser(res.user);
    // Persist in background — don't block navigation
    setToken(res.token).catch(() => {});
    upsertSavedAccount({ token: res.token, user: res.user })
      .then(() => refreshSavedAccounts())
      .catch(() => {});
    loadContactOverrides(true).catch(() => {});
  };

  const logout = async () => {
    // 1) Мгновенно сбрасываем auth-стейт — это всё, что нужно для смены экрана.
    const userId = user?.id;
    setTokenState(null);
    setUser(null);

    // 2) ВСЁ остальное (сокет, кеши, сеть, AsyncStorage, video player release)
    // переносим за пределы текущего кадра. Иначе clearAllProfileVideoPlayers
    // и каскад re-render'ов всех потребителей useAuth() блокируют JS-тред
    // и переход к /auth ощущается с лагом ~1 сек.
    setTimeout(() => {
      disconnectSocket();
      clearAllSessionCaches();
      clearContactOverrides();
      api.delete("/push-tokens").catch(() => {});
      (async () => {
        try {
          if (userId) await removeSavedAccount(userId);
          await removeToken();
          await refreshSavedAccounts();
        } catch {}
      })();
    }, 0);
  };

  // Register handler so api.ts can trigger logout when session is revoked remotely
  const logoutRef = useRef(logout);
  logoutRef.current = logout;
  useEffect(() => {
    registerSessionRevokedHandler(() => {
      logoutRef.current();
    });
  }, []);

  const refreshUser = async () => {
    try {
      const me = await api.get<ApiUser>("/auth/me");
      setUser(me);
      const t = await getToken();
      if (t) {
        await upsertSavedAccount({ token: t, user: me });
        await refreshSavedAccounts();
      }
    } catch {}
  };

  const addAccount = async (loginId: string, password: string) => {
    if (user && token) {
      await upsertSavedAccount({ token, user });
    }
    const res = await api.post<{ token: string; user: ApiUser }>("/auth/login", {
      login: loginId,
      password,
    });
    await upsertSavedAccount({ token: res.token, user: res.user });
    disconnectSocket();
    clearAllSessionCaches();
    await setToken(res.token);
    setTokenState(res.token);
    setUser(res.user);
    await refreshSavedAccounts();
  };

  const addAccountViaRegister = async (data: RegisterData) => {
    if (user && token) {
      await upsertSavedAccount({ token, user });
    }
    const res = await api.post<{ token: string; user: ApiUser }>("/auth/register", data);
    await upsertSavedAccount({ token: res.token, user: res.user });
    disconnectSocket();
    clearAllSessionCaches();
    await setToken(res.token);
    setTokenState(res.token);
    setUser(res.user);
    await refreshSavedAccounts();
  };

  const switchAccount = async (account: SavedAccount) => {
    if (user && token) {
      upsertSavedAccount({ token, user }).catch(() => {});
    }
    disconnectSocket();
    clearAllSessionCaches();
    await setToken(account.token);
    setTokenState(account.token);
    setUser(account.user);
    api.get<ApiUser>("/auth/me").then(me => {
      setUser(me);
      upsertSavedAccount({ token: account.token, user: me }).catch(() => {});
    }).catch(() => {});
    refreshSavedAccounts().catch(() => {});
  };

  const removeAccount = async (userId: number) => {
    await removeSavedAccount(userId);
    await refreshSavedAccounts();
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, savedAccounts, login, register, logout, refreshUser, addAccount, addAccountViaRegister, switchAccount, removeAccount }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
