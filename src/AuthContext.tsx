import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api, authStorage, type AuthUser } from "./api";

type AuthContextValue = {
  user: AuthUser | null;
  ready: boolean;
  setUser: (user: AuthUser | null) => void;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [user, setUserState] = useState<AuthUser | null>(() =>
    authStorage.getToken() ? authStorage.getUser() : null,
  );
  const [ready, setReady] = useState(!authStorage.getToken());

  const setUser = useCallback((next: AuthUser | null) => {
    authStorage.setUser(next);
    setUserState(next);
  }, []);

  useEffect(() => {
    const token = authStorage.getToken();
    if (!token) {
      setReady(true);
      return;
    }
    let cancelled = false;
    const restore = async () => {
      try {
        const me = await api.get("/auth/me");
        if (cancelled) return;
        const next = {
          ...me,
          organizationName: me.organization?.name,
          mustChangePassword: Boolean(me.mustChangePassword),
        };
        authStorage.setUser(next);
        setUserState(next);
      } catch {
        if (!cancelled) {
          authStorage.clear();
          setUserState(null);
        }
      } finally {
        if (!cancelled) setReady(true);
      }
    };
    void restore();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onSessionEnded = () => {
      setUserState(null);
      navigate("/login", { replace: true });
    };
    window.addEventListener("ec-session-ended", onSessionEnded);
    return () => window.removeEventListener("ec-session-ended", onSessionEnded);
  }, [navigate]);

  const signOut = useCallback(async () => {
    try {
      await api.post("/auth/logout", { refreshToken: authStorage.getRefresh() });
    } catch {
      // Local sign-out also works when the API is unavailable.
    }
    authStorage.clear();
    setUserState(null);
    navigate("/login", { replace: true });
  }, [navigate]);

  const value = useMemo(() => ({ user, ready, setUser, signOut }), [user, ready, setUser, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
