import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { Icon } from "./Icon";
import { API_BASE } from "./api";
import { CandidateContestProvider, useCandidateContest, type RegisteredContest } from "./candidateContest";
import { breadcrumbLabel, NAV_BY_ROLE, ROLE_HOME, profilePath, type Role } from "./routing";
import { useAppSidebar } from "./useAppSidebar";
import type { AuthUser } from "./api";

function contestLabel(row: RegisteredContest) {
  const typeName = row.constituency.electionType?.name;
  return [row.constituency.code, row.constituency.name, typeName].filter(Boolean).join(" · ");
}

function CandidateFrame({
  user,
  toast,
  notify,
  signOut,
}: {
  user: AuthUser;
  toast: string;
  notify: (message: string) => void;
  signOut: () => Promise<void>;
}) {
  const location = useLocation();
  const { drawerOpen, collapsed, expanded, menuRef: navButtonRef, closeDrawer, toggleSidebar } = useAppSidebar(location.pathname);
  const [menuOpen, setMenuOpen] = useState(false);
  const [connection, setConnection] = useState<"unknown" | "live" | "offline">("unknown");
  const menuRef = useRef<HTMLDivElement>(null);
  const items = NAV_BY_ROLE.CANDIDATE;
  const role = user.role as Role;
  const selection = useCandidateContest();

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let cancelled = false;
    const ping = async () => {
      try {
        const res = await fetch(`${API_BASE}/health/ready`);
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (!cancelled) setConnection(res.ok && data?.status === "ok" ? "live" : "offline");
      } catch {
        if (!cancelled) setConnection("offline");
      }
    };
    void ping();
    const timer = window.setInterval(() => void ping(), 20000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    function onPointer(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, []);

  return (
    <div className={`app candidate-app ${collapsed ? "is-collapsed" : ""}`}>
      <aside id="app-sidebar" className={`sidebar ${drawerOpen ? "mobile-open" : ""}`}>
        <div className="sidebar-mobile-bar">
          <button type="button" className="icon-button sidebar-close" onClick={closeDrawer} aria-label="Close navigation">
            <Icon name="close" />
          </button>
        </div>
        <nav className="main-nav" aria-label="Candidate navigation">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
              onClick={closeDrawer}
            >
              <Icon name={item.icon} size={19} />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button type="button" className="collapse-button" onClick={toggleSidebar} aria-expanded={!collapsed} aria-controls="app-sidebar">
            <Icon name="chevron" size={17} />
            <span>{collapsed ? "Expand sidebar" : "Collapse sidebar"}</span>
          </button>
        </div>
      </aside>
      {drawerOpen ? (
        <button className="scrim" aria-label="Close navigation" onClick={closeDrawer} />
      ) : null}
      <div className="workspace">
        <header className="topbar candidate-topbar">
          <div className="topbar-left">
            <button
              type="button"
              ref={navButtonRef}
              className="icon-button menu-button"
              onClick={toggleSidebar}
              aria-expanded={expanded}
              aria-controls="app-sidebar"
              aria-label={expanded ? "Collapse navigation" : "Open navigation"}
            >
              <Icon name="menu" />
            </button>
            <Link className="candidate-header-brand" to={ROLE_HOME[role]} aria-label="Election Command home">
              <span className="brand-mark">
                <span>EC</span>
              </span>
              <span>
                <strong>Election Command</strong>
              </span>
            </Link>
            {selection && selection.contests.length > 1 && location.pathname !== "/candidate/dashboard" ? (
              <label className="candidate-contest-switch">
                Constituency
                <select
                  aria-label="Constituency"
                  value={selection.contestId}
                  onChange={(event) => selection.select(event.target.value)}
                >
                  {selection.contests.map((row) => (
                    <option key={row.id} value={row.id}>
                      {contestLabel(row)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
          <div className="topbar-actions">
            {connection === "live" ? (
              <div className="cand-live is-live" role="status">
                <span className="pulse" />
                <span>Live</span>
              </div>
            ) : connection === "offline" ? (
              <div className="cand-live is-offline" role="status">
                <span className="pulse" />
                <span>Offline</span>
              </div>
            ) : null}
            <div className="candidate-account" ref={menuRef}>
              <button
                type="button"
                className="profile-button candidate-account-trigger"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => setMenuOpen((open) => !open)}
              >
                <span className="avatar">{user.fullName?.slice(0, 2).toUpperCase() || "EC"}</span>
                <span className="profile-copy">
                  <strong>{user.fullName}</strong>
                  <small>Candidate</small>
                </span>
              </button>
              {menuOpen ? (
                <div className="candidate-account-menu" role="menu">
                  <Link role="menuitem" to={profilePath(role)} onClick={() => setMenuOpen(false)}>
                    Profile
                  </Link>
                  <Link role="menuitem" to="/forgot-password" onClick={() => setMenuOpen(false)}>
                    Change Password
                  </Link>
                </div>
              ) : null}
            </div>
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
          {location.pathname.split("/").filter(Boolean).length > 2 ? (
            <nav className="ops-breadcrumbs candidate-breadcrumbs" aria-label="Breadcrumb">
              {breadcrumbLabel(location.pathname)
                .slice(1)
                .map((crumb, index, all) => (
                  <span key={crumb.to}>
                    {index > 0 ? " / " : null}
                    {index === all.length - 1 ? <span>{crumb.label}</span> : <Link to={crumb.to}>{crumb.label}</Link>}
                  </span>
                ))}
            </nav>
          ) : null}
          <Outlet key={selection?.contestId || "contest"} />
        </main>
      </div>
      {toast ? (
        <div className="toast" role="status" aria-live="polite">
          <span>
            <Icon name="check" size={16} />
          </span>
          {toast}
        </div>
      ) : null}
    </div>
  );
}

export function CandidateShell(props: {
  user: AuthUser;
  toast: string;
  notify: (message: string) => void;
  signOut: () => Promise<void>;
}) {
  return (
    <CandidateContestProvider userId={props.user.id} assignedContestId={props.user.candidateProfile?.assignedContestId}>
      <CandidateFrame {...props} />
    </CandidateContestProvider>
  );
}
