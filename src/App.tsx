import { lazy, Suspense, useState, useEffect, type ReactNode } from "react";
import { AuthModal } from "./AuthModal";
import { SuperAdminPortal } from "./SuperAdminPortal";
import { PartyAdminPortal } from "./PartyAdminPortal";
import { CandidatePortal } from "./CandidatePortal";
import { OverviewDashboard } from "./OverviewDashboard";
import { api, authStorage, AuthUser } from "./api";
import { watchContests } from "./liveResults";

const OperationsView = lazy(() =>
  import("./Operations").then((module) => ({ default: module.OperationsView })),
);

type IconName =
  | "activity"
  | "alert"
  | "arrow"
  | "building"
  | "calendar"
  | "candidates"
  | "check"
  | "chevron"
  | "clipboard"
  | "clock"
  | "close"
  | "download"
  | "elections"
  | "filter"
  | "help"
  | "home"
  | "map"
  | "menu"
  | "more"
  | "notification"
  | "people"
  | "reports"
  | "search"
  | "settings"
  | "stations"
  | "trend"
  | "verification";

const iconPaths: Record<IconName, ReactNode> = {
  activity: (
    <>
      <path d="M3 12h3l2-7 4 14 2-7h7" />
    </>
  ),
  alert: (
    <>
      <path d="M10.3 3.7 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4M12 17h.01" />
    </>
  ),
  arrow: (
    <>
      <path d="m9 18 6-6-6-6" />
    </>
  ),
  building: (
    <>
      <path d="M3 21h18M6 21V7l6-4 6 4v14M9 10h.01M15 10h.01M9 14h.01M15 14h.01M10 21v-3h4v3" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4M8 3v4M3 10h18" />
    </>
  ),
  candidates: (
    <>
      <circle cx="9" cy="8" r="4" />
      <path d="M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M17 14a7 7 0 0 1 5 7" />
    </>
  ),
  check: (
    <>
      <path d="m5 12 4 4L19 6" />
    </>
  ),
  chevron: (
    <>
      <path d="m9 18 6-6-6-6" />
    </>
  ),
  clipboard: (
    <>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4.5V3h6v1.5M9 10h6M9 14h6M9 18h3" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  close: (
    <>
      <path d="m6 6 12 12M18 6 6 18" />
    </>
  ),
  download: (
    <>
      <path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14" />
    </>
  ),
  elections: (
    <>
      <path d="M4 9h16l-2-5H6L4 9Z" />
      <path d="M5 9v11h14V9M9 13h6M9 17h6" />
    </>
  ),
  filter: (
    <>
      <path d="M4 5h16M7 12h10M10 19h4" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.7 9a2.5 2.5 0 1 1 3.4 2.3c-.8.4-1.1.8-1.1 1.7M12 17h.01" />
    </>
  ),
  home: (
    <>
      <path d="m3 11 9-8 9 8" />
      <path d="M5 10v11h14V10M9 21v-7h6v7" />
    </>
  ),
  map: (
    <>
      <path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z" />
      <path d="M9 3v15M15 6v15" />
    </>
  ),
  menu: (
    <>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  notification: (
    <>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
    </>
  ),
  people: (
    <>
      <circle cx="8" cy="8" r="3" />
      <circle cx="17" cy="9" r="3" />
      <path d="M2 20a6 6 0 0 1 12 0M13 20a5 5 0 0 1 9 0" />
    </>
  ),
  reports: (
    <>
      <path d="M5 3h10l4 4v14H5V3Z" />
      <path d="M15 3v5h5M9 17v-4M12 17V9M15 17v-6" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
    </>
  ),
  stations: (
    <>
      <path d="M4 21V8l8-5 8 5v13M8 21v-5h8v5M8 10h.01M12 10h.01M16 10h.01" />
    </>
  ),
  trend: (
    <>
      <path d="m3 17 6-6 4 4 8-9" />
      <path d="M15 6h6v6" />
    </>
  ),
  verification: (
    <>
      <path d="M12 3 4 6v6c0 5 3.4 8 8 9 4.6-1 8-4 8-9V6l-8-3Z" />
      <path d="m8.5 12 2.2 2.2 4.8-5" />
    </>
  ),
};

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {iconPaths[name]}
    </svg>
  );
}

const navigation: { section?: string; label: string; icon: IconName }[] = [
  { section: "Workspace", label: "Overview", icon: "home" },
  { label: "Elections", icon: "elections" },
  { label: "Constituencies", icon: "map" },
  { label: "Candidates", icon: "candidates" },
  { label: "Party Admin Requests", icon: "clipboard" },
  { label: "Polling Stations", icon: "stations" },
  { label: "Teams & Appointments", icon: "people" },
  { section: "Operations", label: "Results", icon: "activity" },
  { label: "Verification", icon: "verification" },
  { label: "Reports", icon: "reports" },
  { section: "Administration", label: "Activity Log", icon: "clipboard" },
  { label: "Settings", icon: "settings" },
];

const NAV_FOR: Record<string, string[]> = {
  SUPER_ADMIN: ["Overview", "Party Admin Requests", "Elections", "Constituencies", "Results", "Reports", "Activity Log", "Settings"],
  PARTY_ADMIN: [
    "Overview",
    "Elections",
    "Constituencies",
    "Candidates",
    "Polling Stations",
    "Teams & Appointments",
    "Results",
    "Verification",
    "Reports",
    "Activity Log",
    "Settings",
  ],
  CANDIDATE: ["Overview", "Polling Stations", "Teams & Appointments", "Results", "Reports", "Activity Log"],
  POLLING_AGENT: ["Results"],
};

export default function App() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [activeNav, setActiveNav] = useState("Overview");
  const [language, setLanguage] = useState<"EN" | "UR">("EN");
  const [toast, setToast] = useState("");
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [live, setLive] = useState<Record<string, unknown> | null>(null);
  const [liveError, setLiveError] = useState("");

  useEffect(() => {
    if (!currentUser || currentUser.role === "POLLING_AGENT") {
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
        if (ids.length) {
          stop = watchContests(ids, () =>
            api.get("/results/command-overview").then(setLive).catch(() => undefined),
          );
        }
      } catch (err: unknown) {
        setLive(null);
        setLiveError(err instanceof Error ? err.message : "Authorized results could not be loaded.");
      }
    };
    load();
    return () => stop();
  }, [currentUser]);

  useEffect(() => {
    const onSessionEnded = () => setCurrentUser(null);
    window.addEventListener("ec-session-ended", onSessionEnded);
    return () => window.removeEventListener("ec-session-ended", onSessionEnded);
  }, []);

  useEffect(() => {
    if (!authStorage.getToken()) return;
    let cancelled = false;
    const restore = async () => {
      try {
        const me = await api.get('/auth/me');
        if (cancelled) return;
        const user = { ...me, organizationName: me.organization?.name };
        authStorage.setUser(user);
        setCurrentUser(user);
        setActiveNav(user.role === 'POLLING_AGENT' ? 'Results' : 'Overview');
      } catch {
        if (!cancelled) {
          authStorage.clear();
          setCurrentUser(null);
        }
      }
    };
    void restore();
    return () => { cancelled = true; };
  }, []);

  const handleSignOut = async () => {
    try {
      await api.post('/auth/logout', { refreshToken: authStorage.getRefresh() });
    } catch {
      // Local sign-out also works when the API is unavailable.
    }
    authStorage.clear();
    setCurrentUser(null);
    notify("Signed out successfully.");
  };

  const allowedNav = NAV_FOR[currentUser?.role || ""] || ["Overview"];

  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2800);
  };

  if (!currentUser) {
    return (
      <>
        <AuthModal
          onSuccess={(user) => {
            setCurrentUser(user);
            if (user.role === "POLLING_AGENT") {
              setActiveNav("Results");
            } else if (user.role === "CANDIDATE") {
              setActiveNav("Overview");
            } else {
              setActiveNav("Overview");
            }
          }}
          notify={notify}
        />
        {toast && (
          <aside className="toast" role="status" aria-live="polite">
            <Icon name="check" size={16} />
            <span>{toast}</span>
          </aside>
        )}
      </>
    );
  }

  return (
    <div
      className={`app ${collapsed ? "is-collapsed" : ""} ${language === "UR" ? "urdu-mode" : ""}`}
    >
      <aside className={`sidebar ${sidebarOpen ? "mobile-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">
            <span>EC</span>
          </div>
          <div className="brand-copy">
            <strong>Election Command</strong>
            <span>Operations platform</span>
          </div>
          <button
            className="icon-button sidebar-close"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
          >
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
            <small>{String((live as { election?: { status?: string; isSynthetic?: boolean } } | null)?.election?.status || "Registry")}</small>
          </div>
        </div>

        <nav className="main-nav" aria-label="Main navigation">
          {navigation.filter(({ label }) => allowedNav.includes(label)).map((item) => (
            <div key={item.label}>
              {item.section && <div className="nav-section">{item.section}</div>}
              <button
                className={`nav-item ${activeNav === item.label ? "active" : ""}`}
                title={collapsed ? item.label : undefined}
                onClick={() => {
                  setActiveNav(item.label);
                  setSidebarOpen(false);
                }}
              >
                <Icon name={item.icon} size={19} />
                <span>{item.label}</span>
              </button>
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
        <button
          className="scrim"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <div className="workspace">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="icon-button menu-button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
            >
              <Icon name="menu" />
            </button>
            <div className="org-switcher">
              <div className="org-logo">{(currentUser.organizationName || currentUser.role).slice(0, 2).toUpperCase()}</div>
              <div>
                <span>{currentUser.role === "SUPER_ADMIN" ? "Platform" : "Organization"}</span>
                <strong>{currentUser.organizationName || currentUser.fullName}</strong>
              </div>
            </div>
            <div className="scope-pill">
              <Icon name="map" size={15} />
              <span>Scope</span>
              <strong>{currentUser.role.replace(/_/g, " ")}</strong>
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
            <button
              className="language"
              onClick={() => setLanguage(language === "EN" ? "UR" : "EN")}
            >
              <span className={language === "EN" ? "active" : ""}>EN</span>
              <span className={language === "UR" ? "active" : ""}>اردو</span>
            </button>
            <button className="icon-button notification-button" aria-label="Notifications" disabled title="No notification service in this release">
              <Icon name="notification" />
            </button>
            <button className="profile-button" onClick={handleSignOut} title="Click to Sign Out">
              <span className="avatar">
                {currentUser?.fullName?.slice(0, 2).toUpperCase() || "EC"}
              </span>
              <span className="profile-copy">
                <strong>{currentUser?.fullName}</strong>
                <small>{currentUser?.role?.replace("_", " ")} {currentUser?.organizationName ? `· ${currentUser.organizationName}` : ""}</small>
              </span>
              <Icon name="close" size={15} />
            </button>
          </div>
        </header>

        <main>
          {activeNav === "Overview" && currentUser.role === "SUPER_ADMIN" && (
            <SuperAdminPortal notify={notify} />
          )}
          {activeNav === "Overview" && currentUser.role === "PARTY_ADMIN" && (
            <PartyAdminPortal notify={notify} />
          )}
          {activeNav === "Overview" && currentUser.role === "CANDIDATE" && (
            <CandidatePortal notify={notify} />
          )}
          {activeNav === "Overview" ? (
            <OverviewDashboard
              live={live as never}
              liveError={liveError}
              role={currentUser.role}
              onOpenReports={() => setActiveNav("Reports")}
              onOpenActivity={() => setActiveNav("Activity Log")}
            />
          ) : (
            <Suspense
              fallback={
                <div className="route-loading">
                  <span />
                  <strong>Loading operational workspace…</strong>
                </div>
              }
            >
              <OperationsView activeView={activeNav} onNavigate={setActiveNav} notify={notify} />
            </Suspense>
          )}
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
  );
}
