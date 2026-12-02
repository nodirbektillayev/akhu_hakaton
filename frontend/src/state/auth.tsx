import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, api, setUnauthorizedHandler, tokenStore } from "../api/client";
import type { AuthResponse, User } from "../api/types";

interface AuthState {
  user: User | null;
  token: string | null;
  /** True until the stored token has been checked against /auth/me. */
  booting: boolean;
  /**
   * Set when the stored token could not be checked because the server was unreachable
   * (network error / 5xx). The token is kept and /auth/me is retried with backoff.
   */
  bootError: ApiError | null;
  /** Retry /auth/me right away (e.g. from a "Qayta urinish" button). */
  retryBoot: () => void;
  login: (login: string, password: string) => Promise<void>;
  register: (input: { username: string; email: string; password: string; displayName: string }) => Promise<void>;
  /** Sign in with a Google ID token from Google Identity Services. */
  loginWithGoogle: (credential: string) => Promise<void>;
  /** Set a new password with an emailed reset token; signs the user in on success. */
  resetPassword: (token: string, newPassword: string) => Promise<void>;
  logout: () => void;
  /** Merge fresh numbers (coins, rank) into the cached user. */
  patchUser: (patch: Partial<User>) => void;
}

const AuthCtx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => tokenStore.get());
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(Boolean(tokenStore.get()));
  const [bootError, setBootError] = useState<ApiError | null>(null);
  /** Pending backoff timer and a generation counter that invalidates stale attempts. */
  const retryTimer = useRef<number | undefined>(undefined);
  const bootGen = useRef(0);

  const stopBootRetries = useCallback(() => {
    bootGen.current += 1;
    if (retryTimer.current !== undefined) window.clearTimeout(retryTimer.current);
    retryTimer.current = undefined;
  }, []);

  const logout = useCallback(() => {
    stopBootRetries();
    tokenStore.set(null);
    setToken(null);
    setUser(null);
    setBootError(null);
    setBooting(false);
  }, [stopBootRetries]);

  /**
   * Check the stored token against /auth/me. Only a 401 ends the session (handled by
   * api() -> onUnauthorized -> logout). Network errors and 5xx (e.g. the Vite proxy
   * while the backend restarts) keep the token and retry with backoff. The first
   * couple of failures keep the boot spinner; after that a retry screen is shown.
   */
  const checkSession = useCallback(() => {
    stopBootRetries();
    const gen = bootGen.current;
    const attempt = (n: number) => {
      api<{ user: User }>("/auth/me")
        .then((r) => {
          if (gen !== bootGen.current) return;
          setUser(r.user);
          setBootError(null);
          setBooting(false);
        })
        .catch((err: unknown) => {
          if (gen !== bootGen.current) return;
          if (err instanceof ApiError && err.status === 401) {
            logout();
            return;
          }
          if (n >= 1) {
            setBootError(err instanceof ApiError ? err : new ApiError(0, "NETWORK", "Server bilan aloqa yo'q."));
            setBooting(false);
          }
          retryTimer.current = window.setTimeout(() => attempt(n + 1), Math.min(1000 * 2 ** n, 15_000));
        });
    };
    attempt(0);
  }, [logout, stopBootRetries]);

  const retryBoot = useCallback(() => {
    if (!tokenStore.get()) return;
    checkSession();
  }, [checkSession]);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    return () => setUnauthorizedHandler(null);
  }, [logout]);

  useEffect(() => {
    if (!token) {
      setBooting(false);
      return;
    }
    checkSession();
    return stopBootRetries;
    // Only on first load: login/register set the user directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const accept = useCallback((r: AuthResponse) => {
    stopBootRetries();
    setBootError(null);
    setBooting(false);
    tokenStore.set(r.token);
    setToken(r.token);
    setUser(r.user);
  }, [stopBootRetries]);

  const login = useCallback(
    async (loginValue: string, password: string) => {
      accept(await api<AuthResponse>("/auth/login", { method: "POST", body: { login: loginValue, password } }));
    },
    [accept],
  );

  const register = useCallback(
    async (input: { username: string; email: string; password: string; displayName: string }) => {
      accept(await api<AuthResponse>("/auth/register", { method: "POST", body: input }));
    },
    [accept],
  );

  const loginWithGoogle = useCallback(
    async (credential: string) => {
      accept(await api<AuthResponse>("/auth/google", { method: "POST", body: { credential } }));
    },
    [accept],
  );

  const resetPassword = useCallback(
    async (resetToken: string, newPassword: string) => {
      accept(
        await api<AuthResponse>("/auth/reset-password", { method: "POST", body: { token: resetToken, newPassword } }),
      );
    },
    [accept],
  );

  const patchUser = useCallback(
    (patch: Partial<User>) =>
      setUser((u) => {
        if (!u) return u;
        const next = { ...u, ...patch };
        // Earned coins raise the wallet by the same amount unless the patch sets the wallet itself.
        if (patch.coins !== undefined && patch.balance === undefined && u.balance !== undefined) {
          next.balance = u.balance + (patch.coins - u.coins);
        }
        return next;
      }),
    [],
  );

  const value = useMemo(
    () => ({ user, token, booting, bootError, retryBoot, login, register, loginWithGoogle, resetPassword, logout, patchUser }),
    [user, token, booting, bootError, retryBoot, login, register, loginWithGoogle, resetPassword, logout, patchUser],
  );
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

/** For components rendered only inside the authenticated shell. */
export function useUser(): User {
  const { user } = useAuth();
  if (!user) throw new Error("useUser without a logged-in user");
  return user;
}
