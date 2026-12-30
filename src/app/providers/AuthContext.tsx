import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api, authStorage, signOutSession, tryRefresh, type AuthUser, type SessionDeadlines } from "../../shared/api/api";
import { clearAgentDraft, clearOtherAgentDrafts } from "../../features/agent/agentDraft";
import { ROLE_HOME } from "../routing/routing";

const LOGOUT_HOME_KEY = "ec-logout-home";

export function beginLogoutHome() {
  sessionStorage.setItem(LOGOUT_HOME_KEY, "1");
}

export function logoutHomePending() {
  try {
    return sessionStorage.getItem(LOGOUT_HOME_KEY) === "1";
  } catch {
    return false;
  }
}

export function clearLogoutHome() {
  sessionStorage.removeItem(LOGOUT_HOME_KEY);
}

type AuthContextValue = {
  user: AuthUser | null;
  ready: boolean;
  session: SessionDeadlines | null;
  setUser: (user: AuthUser | null) => void;
  setSession: (session: SessionDeadlines | null) => void;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [user, setUserState] = useState<AuthUser | null>(null);
  const [session, setSessionState] = useState<SessionDeadlines | null>(null);
  const [ready, setReady] = useState(false);
  const userRef = useRef(user);
  userRef.current = user;

  const setUser = useCallback((next: AuthUser | null) => {
    if (next) clearOtherAgentDrafts(next.id);
    authStorage.setUser(next);
    setUserState(next);
  }, []);

  const setSession = useCallback((next: SessionDeadlines | null) => {
    setSessionState(next);
  }, []);

  useEffect(() => authStorage.subscribe((next) => setSessionState(next)), []);

  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      try {
        const ok = await tryRefresh();
        if (!ok || cancelled) return;
        const me = await api.get("/auth/me");
        if (cancelled) return;
        const next = {
          ...me,
          organizationName: me.organization?.name,
          organizationCode: me.organization?.code ?? null,
          mustChangePassword: Boolean(me.mustChangePassword),
        };
        clearOtherAgentDrafts(next.id);
        authStorage.setUser(next);
        setUserState(next);
        if (me.session) setSessionState(me.session);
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
    const onAccountChanged = (event: Event) => {
      const next = (event as CustomEvent<AuthUser>).detail;
      if (!next?.id) return;
      const current = userRef.current;
      if (current?.id === next.id && !next.mustChangePassword) {
        authStorage.setUser(next);
        setUserState(next);
        return;
      }
      if (current && current.id !== next.id) clearAgentDraft(current.id);
      clearOtherAgentDrafts(next.id);
      authStorage.setUser(next);
      setUserState(next);
      if (next.mustChangePassword) {
        navigate("/change-password", { replace: true });
        return;
      }
      navigate(ROLE_HOME[next.role], { replace: true });
    };
    window.addEventListener("ec-account-changed", onAccountChanged);
    return () => window.removeEventListener("ec-account-changed", onAccountChanged);
  }, [navigate]);

  useEffect(() => {
    const onSessionEnded = () => {
      setUserState(null);
      setSessionState(null);
      navigate("/login", { replace: true });
    };
    window.addEventListener("ec-session-ended", onSessionEnded);
    return () => window.removeEventListener("ec-session-ended", onSessionEnded);
  }, [navigate]);

  useEffect(() => {
    if (!user || user.mustChangePassword) return;
    let lastSent = 0;
    const mark = () => {
      const now = Date.now();
      if (now - lastSent < 60_000) return;
      lastSent = now;
      void api.post("/auth/activity").then((result) => {
        if (result?.session) setSessionState(result.session);
      }).catch(() => {
        // A rejected activity call ends the session through the shared 401 handler.
      });
    };
    window.addEventListener("pointerdown", mark);
    window.addEventListener("keydown", mark);
    window.addEventListener("touchstart", mark);
    return () => {
      window.removeEventListener("pointerdown", mark);
      window.removeEventListener("keydown", mark);
      window.removeEventListener("touchstart", mark);
    };
  }, [user]);

  const signOut = useCallback(async () => {
    beginLogoutHome();
    try {
      await signOutSession();
    } catch (error) {
      clearLogoutHome();
      throw error;
    }
    setUserState(null);
    setSessionState(null);
    navigate("/login", { replace: true });
  }, [navigate]);

  const value = useMemo(
    () => ({ user, ready, session, setUser, setSession, signOut }),
    [user, ready, session, setUser, setSession, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
