import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../providers/AuthContext";
import { Icon } from "../../shared/components/Icon";
import { API_BASE, api } from "../../shared/api/api";
import { holdResultsConnection } from "../../shared/live/liveResults";
import { ConnectionStatus, type LinkState } from "../../shared/components/ConnectionStatus";
import { CandidateShell } from "./CandidateShell";
import { NAV_BY_ROLE, ROLE_HOME, profilePath } from "../routing/routing";
import { useAppSidebar } from "./useAppSidebar";
import { NAV_UR } from "./navLabels";
import { LanguageToggle } from "../../shared/components/LanguageToggle";
import { ThemeToggle } from "../../shared/components/ThemeToggle";
import { BrandLogo } from "../../shared/components/BrandLogo";
import { HeaderBrand } from "../../shared/components/HeaderBrand";
import { SkipLink } from "../../shared/components/SkipLink";
import { useLanguage } from "../providers/LanguageContext";
import type { Language } from "../../shared/language/language";
import { sharedText } from "../../shared/language/sharedLabels";

export type ShellContext = {
  notify: (msg: string) => void;
  live: Record<string, unknown> | null;
  liveError: string;
  reloadLive: () => void;
  language: Language;
};

const ROLE_LABEL: Record<Language, Record<string, string>> = {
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
  const { drawerOpen, collapsed, expanded, mobile, menuRef, closeDrawer, toggleSidebar } = useAppSidebar(location.pathname);
  const { language } = useLanguage();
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
    if (!user || user.role !== "SUPER_ADMIN") {
      setLive(null);
      setLiveError("");
      return;
    }
    let cancelled = false;
    const load = async () => {
      setLink((current) => (current === "down" ? "reconnecting" : current));
      try {
        const data = await api.get("/results/command-overview");
        if (cancelled) return;
        setLive(data);
        setLiveError("");
        setLink("up");
      } catch (err: unknown) {
        if (cancelled) return;
        setLive(null);
        setLiveError(err instanceof Error ? err.message : sharedText(language).setupFailed);
        setLink("down");
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [user, language]);

  useEffect(() => {
    if (!user || user.role !== "PARTY_ADMIN") return undefined;
    return holdResultsConnection(setLink);
  }, [user]);

  const reloadLive = useCallback(() => {
    if (!user || user.role !== "SUPER_ADMIN") return;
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
  const navLabel = (label: string) => (language === "UR" ? NAV_UR[label] || label : label);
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
          <SkipLink />
          <header className="topbar agent-submit-topbar">
            <div className="topbar-left">
              <HeaderBrand to={ROLE_HOME[user.role]} />
            </div>
            <div className="topbar-actions">
              <ConnectionStatus state={link} language={language} />
              <LanguageToggle />
              <ThemeToggle language={language} />
              <Link className="profile-button" to={profilePath(user.role)} title={sharedText(language).openProfile} aria-label={sharedText(language).openProfile}>
                <span className="avatar">{user.fullName?.slice(0, 2).toUpperCase() || "EC"}</span>
                <span className="profile-copy">
                  <strong>{user.fullName}</strong>
                  <small>{ROLE_LABEL[language].POLLING_AGENT}</small>
                </span>
              </Link>
              <button
                type="button"
                className="logout-button"
                onClick={() => {
                  void signOut().catch(() => notify(sharedText(language).logoutFailed));
                }}
                title={navLabel("Logout")}
                aria-label={navLabel("Logout")}
              >
                {navLabel("Logout")}
              </button>
            </div>
          </header>
          <main id="main-content" className="agent-submit-main" tabIndex={-1}>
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
      <SkipLink />
      <aside id="app-sidebar" className={`sidebar ${drawerOpen ? "mobile-open" : ""}`} inert={mobile && !drawerOpen ? true : undefined}>
        <div className="sidebar-mobile-bar">
          <button className="icon-button sidebar-close" onClick={closeDrawer} aria-label={sharedText(language).closeNavigation}>
            <Icon name="close" />
          </button>
        </div>
        {user.role === "SUPER_ADMIN" ? (
          <div className="election-context" title={`Election Command, ${ROLE_LABEL[language].SUPER_ADMIN}`}>
            <span className="election-context-mark">EC</span>
            <div>
              <strong>Election Command</strong>
              <small>{ROLE_LABEL[language].SUPER_ADMIN}</small>
            </div>
          </div>
        ) : (
          <div className="election-context" title={`${user.organizationName || (language === "UR" ? "آپ کی پارٹی" : "Your party")}, ${ROLE_LABEL[language][user.role] || user.role}`}>
            <span className={`election-context-mark${(user.organizationCode || "").trim().length > 4 ? " is-compact" : ""}`}>
              {partyAbbreviation(user.organizationCode, user.organizationName || "")}
            </span>
            <div>
              <strong>{user.organizationName || (language === "UR" ? "آپ کی پارٹی" : "Your party")}</strong>
              <small>{ROLE_LABEL[language][user.role] || user.role}</small>
            </div>
          </div>
        )}
        <nav className="main-nav" aria-label={sharedText(language).mainNavigation}>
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
          <div className="sidebar-language">
            <LanguageToggle />
          </div>
          <button className="collapse-button" onClick={toggleSidebar} aria-expanded={!collapsed} aria-controls="app-sidebar">
            <Icon name="chevron" size={17} />
            <span>{navLabel(collapsed ? "Expand sidebar" : "Collapse sidebar")}</span>
          </button>
        </div>
      </aside>
      {drawerOpen && (
        <button className="scrim" aria-label={sharedText(language).closeNavigation} onClick={closeDrawer} />
      )}
      <div className="workspace">
        <header className="topbar">
          <div className="topbar-left">
            <button ref={menuRef} type="button" className="icon-button menu-button" onClick={toggleSidebar} aria-expanded={expanded} aria-controls="app-sidebar" aria-label={expanded ? sharedText(language).collapseNavigation : sharedText(language).openNavigation}>
              <Icon name="menu" />
            </button>
            <Link className="topbar-brand" to={ROLE_HOME[user.role]} aria-label={sharedText(language).electionCommandHome}>
              <BrandLogo />
              <strong>Election Command</strong>
            </Link>
          </div>
          <div className="topbar-actions">
            <ConnectionStatus state={link} language={language} />
            <LanguageToggle />
            <ThemeToggle language={language} />
            <Link className="profile-button" to={profilePath(user.role)} title={sharedText(language).openProfile} aria-label={sharedText(language).openProfile}>
              <span className="avatar">{user.fullName?.slice(0, 2).toUpperCase() || "EC"}</span>
            </Link>
            <button
              type="button"
              className="logout-button"
              onClick={() => {
                void signOut().then(() => notify(sharedText(language).signedOut)).catch(() => notify(sharedText(language).logoutFailed));
              }}
              title={navLabel("Logout")}
              aria-label={navLabel("Logout")}
            >
              {navLabel("Logout")}
            </button>
          </div>
        </header>
        <main id="main-content" tabIndex={-1}>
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
