import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { Icon } from "./Icon";
import { breadcrumbLabel, NAV_BY_ROLE, ROLE_HOME, profilePath, type Role } from "./routing";
import type { AuthUser } from "./api";

export function CandidateShell({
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
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const items = NAV_BY_ROLE.CANDIDATE;
  const role = user.role as Role;

  useEffect(() => {
    setSidebarOpen(false);
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    function onPointer(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, []);

  return (
    <div className={`app candidate-app ${collapsed ? "is-collapsed" : ""}`}>
      <aside className={`sidebar ${sidebarOpen ? "mobile-open" : ""}`}>
        <div className="brand">
          <Link className="candidate-brand" to={ROLE_HOME[role]} aria-label="Election Command home">
            <div className="brand-mark">
              <span>EC</span>
            </div>
            <div className="brand-copy">
              <strong>Election Command</strong>
              <span>Candidate portal</span>
            </div>
          </Link>
          <button
            type="button"
            className="icon-button sidebar-close"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="election-context">
          <div className="election-context-icon">
            <Icon name="candidates" size={18} />
          </div>
          <div>
            <span>Political party</span>
            <strong>{user.organizationName || "Your party"}</strong>
            <small>Candidate workspace</small>
          </div>
        </div>
        <nav className="main-nav" aria-label="Candidate navigation">
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
              onClick={() => setSidebarOpen(false)}
            >
              <Icon name={item.icon} size={19} />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button type="button" className="collapse-button" onClick={() => setCollapsed(!collapsed)}>
            <Icon name="chevron" size={17} />
            <span>Collapse sidebar</span>
          </button>
        </div>
      </aside>
      {sidebarOpen ? (
        <button className="scrim" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />
      ) : null}
      <div className="workspace">
        <header className="topbar candidate-topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-button menu-button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
            >
              <Icon name="menu" />
            </button>
            <Link className="candidate-header-brand" to={ROLE_HOME[role]} aria-label="Election Command home">
              <span className="brand-mark">
                <span>EC</span>
              </span>
              <span>
                <strong>Election Command</strong>
                <small>Candidate portal</small>
              </span>
            </Link>
            <div className="candidate-identity">
              <span>Signed in</span>
              <strong>{user.fullName}</strong>
              <small>{user.organizationName || "Party"}</small>
            </div>
          </div>
          <div className="topbar-actions">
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
                  <small>
                    Candidate {user.organizationName ? `· ${user.organizationName}` : ""}
                  </small>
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
          <nav className="ops-breadcrumbs candidate-breadcrumbs" aria-label="Breadcrumb">
            {breadcrumbLabel(location.pathname).map((crumb, index, all) => (
              <span key={crumb.to}>
                {index > 0 ? " / " : null}
                {index === all.length - 1 ? <span>{crumb.label}</span> : <Link to={crumb.to}>{crumb.label}</Link>}
              </span>
            ))}
          </nav>
          <Outlet />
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
