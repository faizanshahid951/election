import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { Icon } from "../../shared/components/Icon";
import { API_BASE } from "../../shared/api/api";
import { ConnectionStatus, type LinkState } from "../../shared/components/ConnectionStatus";
import { CandidateContestProvider, useCandidateContest } from "../../features/candidate/candidateContest";
import { NAV_BY_ROLE, ROLE_HOME, profilePath, type Role } from "../routing/routing";
import { useAppSidebar } from "./useAppSidebar";
import { ThemeToggle } from "../../shared/components/ThemeToggle";
import { LanguageToggle } from "../../shared/components/LanguageToggle";
import { HeaderBrand } from "../../shared/components/HeaderBrand";
import { SkipLink } from "../../shared/components/SkipLink";
import { NAV_UR } from "./navLabels";
import type { AuthUser } from "../../shared/api/api";
import { useLanguage } from "../providers/LanguageContext";
import { sharedText } from "../../shared/language/sharedLabels";

function partyAbbreviation(code: string | null | undefined, name: string) {
  const stored = code?.trim();
  if (stored) return stored;
  const letters = name.split(/\s+/).map((word) => word[0]).filter(Boolean).join("");
  return (letters || name).slice(0, 4);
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
  const { language } = useLanguage();
  const location = useLocation();
  const { drawerOpen, collapsed, expanded, mobile, menuRef: navButtonRef, closeDrawer, toggleSidebar } = useAppSidebar(location.pathname);
  const [menuOpen, setMenuOpen] = useState(false);
  const [link, setLink] = useState<LinkState>("up");
  const menuRef = useRef<HTMLDivElement>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const items = NAV_BY_ROLE.CANDIDATE;
  const role = user.role as Role;
  const selection = useCandidateContest();
  const navLabel = (label: string) => (language === "UR" ? NAV_UR[label] || label : label);
  const text = sharedText(language);
  const roleLabel = language === "UR" ? "امیدوار" : "Candidate";

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let cancelled = false;
    let down = false;
    const ping = async () => {
      if (down) setLink("reconnecting");
      try {
        const res = await fetch(`${API_BASE}/health/ready`);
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
  }, []);

  useEffect(() => {
    function onPointer(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      accountButtonRef.current?.focus();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  return (
    <div className={`app candidate-app ${collapsed ? "is-collapsed" : ""} ${language === "UR" ? "urdu-mode" : ""}`}>
      <SkipLink />
      <aside id="app-sidebar" className={`sidebar ${drawerOpen ? "mobile-open" : ""}`} inert={mobile && !drawerOpen ? true : undefined}>
        <div className="sidebar-mobile-bar">
          <button type="button" className="icon-button sidebar-close" onClick={closeDrawer} aria-label={text.closeNavigation}>
            <Icon name="close" />
          </button>
        </div>
        <div
          className="election-context"
          title={`${user.organizationName || user.fullName || (language === "UR" ? "آپ کی پارٹی" : "Your party")}, ${roleLabel}`}
        >
          <span className={`election-context-mark${(user.organizationCode || "").trim().length > 4 ? " is-compact" : ""}`}>
            {partyAbbreviation(user.organizationCode, user.organizationName || user.fullName || roleLabel)}
          </span>
          <div>
            <strong>{user.organizationName || user.fullName || roleLabel}</strong>
            <small>{roleLabel}</small>
          </div>
        </div>
        <nav className="main-nav" aria-label={language === "UR" ? "امیدوار نیویگیشن" : "Candidate navigation"}>
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              title={collapsed ? navLabel(item.label) : undefined}
              className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
              onClick={closeDrawer}
            >
              <Icon name={item.icon} size={19} />
              <span>{navLabel(item.label)}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-language">
            <LanguageToggle />
          </div>
          <button type="button" className="collapse-button" onClick={toggleSidebar} aria-expanded={!collapsed} aria-controls="app-sidebar">
            <Icon name="chevron" size={17} />
            <span>{navLabel(collapsed ? "Expand sidebar" : "Collapse sidebar")}</span>
          </button>
        </div>
      </aside>
      {drawerOpen ? (
        <button className="scrim" aria-label={text.closeNavigation} onClick={closeDrawer} />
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
              aria-label={expanded ? text.collapseNavigation : text.openNavigation}
            >
              <Icon name="menu" />
            </button>
            <HeaderBrand to={ROLE_HOME[role]} />
          </div>
          <div className="topbar-actions">
            <ConnectionStatus state={link} language={language} />
            <LanguageToggle />
            <ThemeToggle language={language} />
            <div className="candidate-account" ref={menuRef}>
              <button
                type="button"
                ref={accountButtonRef}
                className="profile-button candidate-account-trigger"
                aria-label={text.openProfile}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                aria-controls="candidate-account-menu"
                onClick={() => setMenuOpen((open) => !open)}
              >
                <span className="avatar">{user.fullName?.slice(0, 2).toUpperCase() || "EC"}</span>
                <span className="profile-copy">
                  <strong>{user.fullName}</strong>
                  <small>{roleLabel}</small>
                </span>
              </button>
              {menuOpen ? (
                <div id="candidate-account-menu" className="candidate-account-menu" role="menu">
                  <Link role="menuitem" to={profilePath(role)} onClick={() => setMenuOpen(false)}>
                    {language === "UR" ? "پروفائل" : "Profile"}
                  </Link>
                  <Link role="menuitem" to="/forgot-password" onClick={() => setMenuOpen(false)}>
                    {language === "UR" ? "پاس ورڈ ری سیٹ کریں" : "Reset Password"}
                  </Link>
                </div>
              ) : null}
            </div>
            <button
              type="button"
              className="logout-button"
              onClick={() => {
                void signOut().then(() => notify(text.signedOut)).catch(() => notify(text.logoutFailed));
              }}
              title={navLabel("Logout")}
              aria-label={navLabel("Logout")}
            >
              {navLabel("Logout")}
            </button>
          </div>
        </header>
        <main id="main-content" tabIndex={-1}>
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
