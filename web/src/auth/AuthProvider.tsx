import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { ApiError, fetchMe, onUnauthorized, signInRequest, signOutRequest, signUpRequest } from "../api/client";
import type { User } from "../api/types";
import { getKitchen } from "../kitchen";

/**
 * loading     asking /api/auth/me
 * ready       the answer is known (user may be null = signed out)
 * unreachable the server did not answer; guards show a retry screen instead of redirecting
 */
export type AuthStatus = "loading" | "ready" | "unreachable";

export interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  signIn: (email: string, password: string) => Promise<User>;
  signUp: (email: string, password: string, displayName?: string) => Promise<User>;
  signOut: () => Promise<void>;
  /** Re-reads /api/auth/me (use after onboarding or a profile save changes the user). */
  refresh: () => Promise<User | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<User | null>(null);

  const refresh = useCallback(async () => {
    try {
      const u = await fetchMe();
      setUser(u);
      setStatus("ready");
      return u;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        setStatus("ready");
        return null;
      }
      setStatus("unreachable");
      return null;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Any other request that comes back 401 means the session ended: go back to sign-in.
  useEffect(
    () =>
      onUnauthorized(() => {
        getKitchen().reset();
        setUser(null);
      }),
    [],
  );

  // The kitchen socket was refused (close code 4401): the session is gone, so the guards send us to /signin.
  const kitchen = getKitchen();
  const kitchenSignedOut = useSyncExternalStore(kitchen.subscribe, () => kitchen.getState().signedOut);
  useEffect(() => {
    if (kitchenSignedOut) setUser(null);
  }, [kitchenSignedOut]);

  const signIn = useCallback(async (email: string, password: string) => {
    const u = await signInRequest(email, password);
    getKitchen().connect();
    setUser(u);
    setStatus("ready");
    return u;
  }, []);

  const signUp = useCallback(async (email: string, password: string, displayName?: string) => {
    const u = await signUpRequest(email, password, displayName?.trim() || undefined);
    getKitchen().connect();
    setUser(u);
    setStatus("ready");
    return u;
  }, []);

  const signOut = useCallback(async () => {
    try {
      await signOutRequest();
    } finally {
      getKitchen().reset();
      setUser(null);
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, signIn, signUp, signOut, refresh }),
    [status, user, signIn, signUp, signOut, refresh],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
