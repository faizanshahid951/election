import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { Icon } from "./Icon";
import { API_BASE, api } from "./api";
import { watchContests } from "./liveResults";
import { CandidateShell } from "./CandidateShell";
import { breadcrumbLabel, NAV_BY_ROLE, ROLE_HOME, profilePath } from "./routing";

export type ShellContext = {
  notify: (msg: string) => void;
  live: Record<string, unknown> | null;
  liveError: string;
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
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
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

  const shellValue = useMemo(
    () => ({ notify, live, liveError }),
    [notify, live, liveError],
  );

  if (!user) return null;
  const items = NAV_BY_ROLE[user.role];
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
          <header className="agent-submit-topbar">
            <Link className="agent-submit-brand" to={ROLE_HOME[user.role]} aria-label="Election Command home">
              <div className="agent-submit-mark" aria-hidden="true">
                EC
              </div>
              <strong>Election Command</strong>
            </Link>
            <div className="agent-submit-topbar-actions">
              {agentConnected ? (
                <div className="agent-connection" role="status">
                  <span className="pulse" />
                  <span>Connected</span>
                </div>
              ) : null}
              <Link className="agent-submit-profile" to={profilePath(user.role)} title="Open profile">
                <span className="agent-avatar">{user.fullName?.slice(0, 2).toUpperCase() || "EC"}</span>
                <span className="agent-profile-name">{user.fullName}</span>
              </Link>
              <button
                type="button"
                className="logout-button"
                onClick={async () => {
                  await signOut();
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
      <aside className={`sidebar ${sidebarOpen ? "mobile-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">
            <span>EC</span>
          </div>
          <div className="brand-copy">
            <strong>Election Command</strong>
            <span>Operations platform</span>
          </div>
          <button className="icon-button sidebar-close" onClick={() => setSidebarOpen(false)} aria-label="Close navigation">
            <Icon name="close" />
          </button>
        </div>
        <div className="election-context">
          <div className="election-context-icon">
            <Icon name="calendar" size={18} />
          </div>
          <div>
            <span>Active election</span>
            <strong>{String((live as { election?: { title?: string } } | null)?.election?.title || "No election selected")}</strong>
            <small>{String((live as { election?: { status?: string } } | null)?.election?.status || "Registry")}</small>
          </div>
        </div>
        <nav className="main-nav" aria-label="Main navigation">
          {items.map((item) => (
            <div key={item.to}>
              {item.section && <div className="nav-section">{item.section}</div>}
              <NavLink
                to={item.to}
                end={item.end}
                title={collapsed ? item.label : undefined}
                className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
                onClick={() => setSidebarOpen(false)}
              >
                <Icon name={item.icon} size={19} />
                <span>{item.label}</span>
              </NavLink>
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className="collapse-button" onClick={() => setCollapsed(!collapsed)}>
            <Icon name="chevron" size={17} />
            <span>Collapse sidebar</span>
          </button>
        </div>
      </aside>
      {sidebarOpen && (
        <button className="scrim" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />
      )}
      <div className="workspace">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-button menu-button" onClick={() => setSidebarOpen(true)} aria-label="Open navigation">
              <Icon name="menu" />
            </button>
            <div className="org-switcher">
              <div className="org-logo">{(user.organizationName || user.role).slice(0, 2).toUpperCase()}</div>
              <div>
                <span>{user.role === "SUPER_ADMIN" ? "Platform" : "Organization"}</span>
                <strong>{user.organizationName || user.fullName}</strong>
              </div>
            </div>
            <div className="scope-pill">
              <Icon name="map" size={15} />
              <span>Scope</span>
              <strong>{user.role.replace(/_/g, " ")}</strong>
            </div>
          </div>
          <div className="topbar-actions">
            <div className="connection">
              <span className="pulse" />
              <div>
                <strong>Local API</strong>
                <small>{liveError ? "Overview unavailable" : "Authorized data"}</small>
              </div>
            </div>
            <button className="language" onClick={() => setLanguage(language === "EN" ? "UR" : "EN")}>
              <span className={language === "EN" ? "active" : ""}>EN</span>
              <span className={language === "UR" ? "active" : ""}>اردو</span>
            </button>
            <button className="icon-button notification-button" aria-label="Notifications" disabled title="No notification service in this release">
              <Icon name="notification" />
            </button>
            <Link className="profile-button" to={profilePath(user.role)} title="Open profile">
              <span className="avatar">{user.fullName?.slice(0, 2).toUpperCase() || "EC"}</span>
              <span className="profile-copy">
                <strong>{user.fullName}</strong>
                <small>
                  {user.role?.replace("_", " ")} {user.organizationName ? `· ${user.organizationName}` : ""}
                </small>
              </span>
            </Link>
            <button
              type="button"
              className="logout-button"
              onClick={async () => {
                await signOut();
                notify("Signed out successfully.");
              }}
              title="Logout"
              aria-label="Logout"
            >
              Logout
            </button>
          </div>
        </header>
        <main>
          <nav className="ops-breadcrumbs" aria-label="Breadcrumb" style={{ padding: "12px 24px 0" }}>
            {breadcrumbLabel(location.pathname).map((crumb, index, all) => (
              <span key={crumb.to}>
                {index > 0 ? " / " : null}
                {index === all.length - 1 ? (
                  <span>{crumb.label}</span>
                ) : (
                  <Link to={crumb.to}>{crumb.label}</Link>
                )}
              </span>
            ))}
          </nav>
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
