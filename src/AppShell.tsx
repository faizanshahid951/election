import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { Icon } from "./Icon";
import { API_BASE, api } from "./api";
import { watchContests } from "./liveResults";
import { CandidateShell } from "./CandidateShell";
import { NAV_BY_ROLE, ROLE_HOME, profilePath } from "./routing";
import { useAppSidebar } from "./useAppSidebar";

export type ShellContext = {
  notify: (msg: string) => void;
  live: Record<string, unknown> | null;
  liveError: string;
  reloadLive: () => void;
  language: "EN" | "UR";
};

const SUPER_ADMIN_UR: Record<string, string> = {
  Workspace: "ورک اسپیس",
  Administration: "انتظام",
  Overview: "جائزہ",
  Parties: "پارٹیاں",
  Elections: "انتخابات",
  "Categories & Assemblies": "اقسام اور اسمبلیاں",
  Constituencies: "حلقے",
  "Polling Stations": "پولنگ اسٹیشن",
  "Activity Log": "سرگرمی لاگ",
  "Collapse sidebar": "سائیڈبار بند کریں",
  "Expand sidebar": "سائیڈبار کھولیں",
};

const ShellReactContext = createContext<ShellContext | null>(null);

export function useShell(): ShellContext {
  const value = useContext(ShellReactContext);
  if (!value) {
    throw new Error("useShell must be used within AppShell");
  }
  return value;
}

function ShellProvider({ value, children }: { value: ShellContext; children: ReactNode }) {
  return <ShellReactContext.Provider value={value}>{children}</ShellReactContext.Provider>;
}

export function AppShell() {
  const { user, signOut } = useAuth();
  const location = useLocation();
  const { drawerOpen, collapsed, expanded, menuRef, closeDrawer, toggleSidebar } = useAppSidebar(location.pathname);
  const [language, setLanguage] = useState<"EN" | "UR">("EN");
  const [toast, setToast] = useState("");
  const [live, setLive] = useState<Record<string, unknown> | null>(null);
  const [liveError, setLiveError] = useState("");
  const [agentConnected, setAgentConnected] = useState(false);

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2800);
  }, []);

  useEffect(() => {
    if (!user || user.role !== "POLLING_AGENT") {
      setAgentConnected(false);
      return;
    }
    let cancelled = false;
    const ping = async () => {
      try {
        const res = await fetch(`${API_BASE}/health/live`);
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (!cancelled) setAgentConnected(Boolean(res.ok && data?.status === "ok"));
      } catch {
        if (!cancelled) setAgentConnected(false);
      }
    };
    void ping();
    const timer = window.setInterval(() => void ping(), 20000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [user]);

  useEffect(() => {
    if (!user || user.role === "POLLING_AGENT" || user.role === "CANDIDATE") {
      setLive(null);
      setLiveError("");
      return;
    }
    let stop = () => {};
    const load = async () => {
      try {
        const data = await api.get("/results/command-overview");
        setLive(data);
        setLiveError("");
        const contests = (data.contests || []) as { contestId?: string }[];
        const ids = contests.map((row) => row.contestId).filter(Boolean) as string[];
        stop();
        if (user.role !== "SUPER_ADMIN" && ids.length) {
          stop = watchContests(ids, () =>
            api.get("/results/command-overview").then(setLive).catch(() => undefined),
          );
        }
      } catch (err: unknown) {
        setLive(null);
        setLiveError(err instanceof Error ? err.message : user.role === "SUPER_ADMIN" ? "Setup status could not be loaded." : "Authorized results could not be loaded.");
      }
    };
    load();
    return () => stop();
  }, [user]);

  const reloadLive = useCallback(() => {
    if (!user || user.role === "POLLING_AGENT" || user.role === "CANDIDATE") return;
    api
      .get("/results/command-overview")
      .then((data) => {
        setLive(data);
        setLiveError("");
      })
      .catch(() => undefined);
  }, [user]);

  const shellValue = useMemo(
    () => ({ notify, live, liveError, reloadLive, language }),
    [notify, live, liveError, reloadLive, language],
  );

  if (!user) return null;
  const items = NAV_BY_ROLE[user.role];
  const superAdminUrdu = user.role === "SUPER_ADMIN" && language === "UR";
  const navLabel = (label: string) => (superAdminUrdu ? SUPER_ADMIN_UR[label] || label : label);
  const agentChrome = user.role === "POLLING_AGENT";
  if (user.role === "CANDIDATE") {
    return (
      <ShellProvider value={shellValue}>
        <CandidateShell user={user} toast={toast} notify={notify} signOut={signOut} />
      </ShellProvider>
    );
  }

  if (agentChrome) {
    return (
      <ShellProvider value={shellValue}>
        <div className="agent-submit-shell">
          <header className="topbar agent-submit-topbar">
            <div className="topbar-left">
              <Link className="candidate-header-brand" to={ROLE_HOME[user.role]} aria-label="Election Command home">
                <span className="brand-mark">
                  <span>EC</span>
                </span>
                <span>
                  <strong>Election Command</strong>
                </span>
              </Link>
            </div>
            <div className="topbar-actions">
              {agentConnected ? (
                <div className="agent-connection" role="status" aria-label="Connected" title="Connected">
                  <span className="pulse" />
                </div>
              ) : null}
              <Link className="profile-button" to={profilePath(user.role)} title="Open profile">
                <span className="avatar">{user.fullName?.slice(0, 2).toUpperCase() || "EC"}</span>
                <span className="profile-copy">
                  <strong>{user.fullName}</strong>
                  <small>Polling Agent</small>
                </span>
              </Link>
              <button
                type="button"
                className="logout-button"
                onClick={() => {
                  void signOut().catch(() => notify("Logout could not be completed."));
                }}
                title="Logout"
                aria-label="Logout"
              >
                Logout
              </button>
            </div>
          </header>
          <main className="agent-submit-main">
            <Outlet context={shellValue} />
          </main>
          {toast && (
            <div className="toast" role="status" aria-live="polite">
              <span>
                <Icon name="check" size={16} />
              </span>
              {toast}
            </div>
          )}
        </div>
      </ShellProvider>
    );
  }

  return (
    <ShellProvider value={shellValue}>
    <div className={`app ${collapsed ? "is-collapsed" : ""} ${language === "UR" ? "urdu-mode" : ""}`}>
      <aside id="app-sidebar" className={`sidebar ${drawerOpen ? "mobile-open" : ""}`}>
        {user.role === "SUPER_ADMIN" ? (
          <div className="sidebar-mobile-bar">
            <button className="icon-button sidebar-close" onClick={closeDrawer} aria-label="Close navigation">
              <Icon name="close" />
            </button>
          </div>
        ) : (
          <>
            <div className="sidebar-mobile-bar">
              <button className="icon-button sidebar-close" onClick={closeDrawer} aria-label="Close navigation">
                <Icon name="close" />
              </button>
            </div>
            <div className="election-context">
              <div className="election-context-icon">
                <Icon name="building" size={18} />
              </div>
              <div>
                <span>Political party</span>
                <strong>{user.organizationName || "Your party"}</strong>
                <small>Election filters stay on each page</small>
              </div>
            </div>
          </>
        )}
        <nav className="main-nav" aria-label="Main navigation">
          {items.map((item) => (
            <div key={item.to}>
              {item.section && <div className="nav-section">{navLabel(item.section)}</div>}
              <NavLink
                to={item.to}
                end={item.end}
                title={collapsed ? navLabel(item.label) : undefined}
                className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
                onClick={closeDrawer}
              >
                <Icon name={item.icon} size={19} />
                <span>{navLabel(item.label)}</span>
              </NavLink>
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className="collapse-button" onClick={toggleSidebar} aria-expanded={!collapsed} aria-controls="app-sidebar">
            <Icon name="chevron" size={17} />
            <span>{navLabel(collapsed ? "Expand sidebar" : "Collapse sidebar")}</span>
          </button>
        </div>
      </aside>
      {drawerOpen && (
        <button className="scrim" aria-label="Close navigation" onClick={closeDrawer} />
      )}
      <div className="workspace">
        <header className="topbar">
          <div className="topbar-left">
            <button ref={menuRef} type="button" className="icon-button menu-button" onClick={toggleSidebar} aria-expanded={expanded} aria-controls="app-sidebar" aria-label={expanded ? "Collapse navigation" : "Open navigation"}>
              <Icon name="menu" />
            </button>
            <Link className="topbar-brand" to={ROLE_HOME[user.role]} aria-label="Election Command home">
              <div className="brand-mark" aria-hidden="true">
                <span>EC</span>
              </div>
              <strong>Election Command</strong>
            </Link>
          </div>
          <div className="topbar-actions">
            {user.role === "SUPER_ADMIN" ? null : (
              <div className={`connection ${liveError ? "is-offline" : live ? "is-online" : ""}`} role="status">
                <span className="pulse" />
                <strong>{liveError ? "Unavailable" : live ? "Connected" : "Checking"}</strong>
              </div>
            )}
            <button className="language" onClick={() => setLanguage(language === "EN" ? "UR" : "EN")}>
              <span className={language === "EN" ? "active" : ""}>EN</span>
              <span className={language === "UR" ? "active" : ""}>اردو</span>
            </button>
            <Link className="profile-button" to={profilePath(user.role)} title="Open profile" aria-label="Open profile">
              <span className="avatar">{user.fullName?.slice(0, 2).toUpperCase() || "EC"}</span>
            </Link>
            <button
              type="button"
              className="logout-button"
              onClick={() => {
                void signOut().then(() => notify("Signed out successfully.")).catch(() => notify("Logout could not be completed."));
              }}
              title="Logout"
              aria-label="Logout"
            >
              Logout
            </button>
          </div>
        </header>
        <main>
          <Outlet context={shellValue} />
        </main>
      </div>
      {toast && (
        <div className="toast" role="status" aria-live="polite">
          <span>
            <Icon name="check" size={16} />
          </span>
          {toast}
        </div>
      )}
    </div>
    </ShellProvider>
  );
}
