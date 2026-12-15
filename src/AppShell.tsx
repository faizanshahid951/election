import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { Icon } from "./Icon";
import { API_BASE, api } from "./api";
import { watchContests } from "./liveResults";
import { ConnectionStatus, type LinkState } from "./ConnectionStatus";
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

const ROLE_LABEL: Record<"EN" | "UR", Record<string, string>> = {
  EN: {
    SUPER_ADMIN: "Super Admin",
    PARTY_ADMIN: "Party Admin",
    CANDIDATE: "Candidate",
    POLLING_AGENT: "Polling Agent",
  },
  UR: {
    SUPER_ADMIN: "سپر ایڈمن",
    PARTY_ADMIN: "پارٹی ایڈمن",
    CANDIDATE: "امیدوار",
    POLLING_AGENT: "پولنگ ایجنٹ",
  },
};

function partyAbbreviation(code: string | null | undefined, name: string) {
  const stored = code?.trim();
  if (stored) return stored;
  const letters = name.split(/\s+/).map((word) => word[0]).filter(Boolean).join("");
  return (letters || name).slice(0, 4);
}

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
  const [link, setLink] = useState<LinkState>("up");
  const linkRef = useRef(link);
  linkRef.current = link;

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2800);
  }, []);

  useEffect(() => {
    if (!user || user.role !== "POLLING_AGENT") return;
    let cancelled = false;
    let down = false;
    const ping = async () => {
      if (down) setLink("reconnecting");
      try {
        const res = await fetch(`${API_BASE}/health/live`);
        const data = res.ok ? await res.json().catch(() => null) : null;
        const ok = Boolean(res.ok && data?.status === "ok");
        down = !ok;
        if (!cancelled) setLink(ok ? "up" : "down");
      } catch {
        down = true;
        if (!cancelled) setLink("down");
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
      setLink((current) => (current === "down" ? "reconnecting" : current));
      try {
        const data = await api.get("/results/command-overview");
        setLive(data);
        setLiveError("");
        setLink("up");
        const contests = (data.contests || []) as { contestId?: string }[];
        const ids = contests.map((row) => row.contestId).filter(Boolean) as string[];
        stop();
        if (user.role !== "SUPER_ADMIN" && ids.length) {
          stop = watchContests(ids, () =>
            api.get("/results/command-overview").then(setLive).catch(() => undefined),
            setLink,
          );
        }
      } catch (err: unknown) {
        setLive(null);
        setLiveError(err instanceof Error ? err.message : user.role === "SUPER_ADMIN" ? "Setup status could not be loaded." : "Authorized results could not be loaded.");
        setLink("down");
      }
    };
    load();
    return () => stop();
  }, [user]);

  const reloadLive = useCallback(() => {
    if (!user || user.role === "POLLING_AGENT" || user.role === "CANDIDATE") return;
    if (linkRef.current === "down") setLink("reconnecting");
    api
      .get("/results/command-overview")
      .then((data) => {
        setLive(data);
        setLiveError("");
        setLink("up");
      })
      .catch(() => setLink("down"));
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
        <CandidateShell user={user} toast={toast} notify={notify} signOut={signOut} language={language} />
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
              <ConnectionStatus state={link} language={language} />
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
            <div className="election-context" title={`${user.organizationName || (language === "UR" ? "آپ کی پارٹی" : "Your party")}, ${ROLE_LABEL[language][user.role] || user.role}`}>
              <span className={`election-context-mark${(user.organizationCode || "").trim().length > 4 ? " is-compact" : ""}`}>
                {partyAbbreviation(user.organizationCode, user.organizationName || "")}
              </span>
              <div>
                <strong>{user.organizationName || (language === "UR" ? "آپ کی پارٹی" : "Your party")}</strong>
                <small>{ROLE_LABEL[language][user.role] || user.role}</small>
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
            <ConnectionStatus state={link} language={language} />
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
