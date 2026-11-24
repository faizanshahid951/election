import { lazy, Suspense, useMemo, useState, useEffect, type ReactNode } from "react";
import { SeatCommandMap } from "./SeatCommandMap";
import { AuthModal } from "./AuthModal";
import { SuperAdminPortal } from "./SuperAdminPortal";
import { PartyAdminPortal } from "./PartyAdminPortal";
import { CandidatePortal } from "./CandidatePortal";
import { authStorage, AuthUser } from "./api";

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

const navigation: { section?: string; label: string; icon: IconName; count?: number }[] = [
  { section: "Workspace", label: "Overview", icon: "home" },
  { label: "Elections", icon: "elections" },
  { label: "Constituencies", icon: "map" },
  { label: "Candidates", icon: "candidates" },
  { label: "Polling Stations", icon: "stations" },
  { label: "Teams & Appointments", icon: "people", count: 18 },
  { section: "Operations", label: "Results", icon: "activity" },
  { label: "Verification", icon: "verification", count: 12 },
  { label: "Incidents", icon: "alert", count: 4 },
  { label: "Reports", icon: "reports" },
  { section: "Administration", label: "Activity Log", icon: "clipboard" },
  { label: "Settings", icon: "settings" },
];

const kpis = [
  { label: "Tracked constituencies", value: "200", helper: "80 NA · 120 PA", tone: "neutral" },
  {
    label: "Organization candidates",
    value: "186",
    helper: "14 seats without org. candidate",
    tone: "neutral",
  },
  { label: "Provisional leads", value: "84", helper: "+6 since 18:00", tone: "positive" },
  { label: "Currently trailing", value: "61", helper: "19 within 2,000 votes", tone: "negative" },
  { label: "Pending / no result", value: "32", helper: "Across 11 districts", tone: "warning" },
  { label: "Delayed / held", value: "14", helper: "Requires operational follow-up", tone: "info" },
];

const constituencies = [
  {
    code: "NA-118",
    place: "Lahore-II",
    assembly: "National Assembly",
    district: "Lahore",
    candidate: "Amina Qureshi",
    party: "People’s Reform Party",
    leader: "Amina Qureshi",
    own: "52,480",
    top: "52,480",
    margin: "+2,720",
    report: "126 / 180",
    verified: "112 / 180",
    status: "Provisional lead",
    tone: "positive",
    updated: "19:42",
  },
  {
    code: "NA-121",
    place: "Lahore-V",
    assembly: "National Assembly",
    district: "Lahore",
    candidate: "Hamza Siddiqui",
    party: "People’s Reform Party",
    leader: "Sara Mahmood",
    own: "41,208",
    top: "43,116",
    margin: "−1,908",
    report: "141 / 166",
    verified: "128 / 166",
    status: "Trailing",
    tone: "negative",
    updated: "19:40",
  },
  {
    code: "NA-53",
    place: "Islamabad-II",
    assembly: "National Assembly",
    district: "Islamabad",
    candidate: "Farah Naveed",
    party: "People’s Reform Party",
    leader: "—",
    own: "—",
    top: "—",
    margin: "—",
    report: "0 / 189",
    verified: "0 / 189",
    status: "No results",
    tone: "neutral",
    updated: "—",
  },
  {
    code: "PP-162",
    place: "Lahore-XVIII",
    assembly: "Punjab Assembly",
    district: "Lahore",
    candidate: "Bilal Raza",
    party: "People’s Reform Party",
    leader: "Bilal Raza",
    own: "31,840",
    top: "31,840",
    margin: "+4,125",
    report: "119 / 143",
    verified: "110 / 143",
    status: "Provisional lead",
    tone: "positive",
    updated: "19:38",
  },
  {
    code: "PS-104",
    place: "Karachi East-VI",
    assembly: "Sindh Assembly",
    district: "Karachi East",
    candidate: "Mariam Talpur",
    party: "People’s Reform Party",
    leader: "Usman Shah",
    own: "26,442",
    top: "26,442",
    margin: "Tie",
    report: "98 / 132",
    verified: "91 / 132",
    status: "Provisional tie",
    tone: "warning",
    updated: "19:36",
  },
];

const attention = [
  {
    count: 18,
    label: "Stations without primary agents",
    meta: "6 high-priority locations",
    tone: "red",
    icon: "people" as IconName,
  },
  {
    count: 27,
    label: "Pending appointment responses",
    meta: "Oldest invitation: 3 days",
    tone: "amber",
    icon: "clock" as IconName,
  },
  {
    count: 12,
    label: "Results awaiting verification",
    meta: "4 older than 45 minutes",
    tone: "blue",
    icon: "verification" as IconName,
  },
  {
    count: 4,
    label: "Active result disputes",
    meta: "2 require escalation",
    tone: "red",
    icon: "alert" as IconName,
  },
];

const feed = [
  {
    initials: "SK",
    text: (
      <>
        <strong>Sana Khalid</strong> verified result for <strong>PS-104-067</strong>
      </>
    ),
    time: "2 min ago",
    tone: "green",
  },
  {
    initials: "AI",
    text: (
      <>
        <strong>Ali Imran</strong> submitted a correction for <strong>NA-118-042</strong>
      </>
    ),
    time: "6 min ago",
    tone: "blue",
  },
  {
    initials: "RN",
    text: (
      <>
        <strong>Rabia Noor</strong> accepted appointment at <strong>NA-121-088</strong>
      </>
    ),
    time: "11 min ago",
    tone: "purple",
  },
  {
    initials: "SY",
    text: (
      <>
        Sync restored for <strong>District Sheikhupura</strong> · 9 records received
      </>
    ),
    time: "18 min ago",
    tone: "amber",
  },
];

function StatusBadge({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) {
  return (
    <span className={`status status-${tone}`}>
      <span className="status-dot" />
      {children}
    </span>
  );
}

function Progress({ value, tone = "green" }: { value: number; tone?: string }) {
  return (
    <div className="progress-track" aria-label={`${value}%`}>
      <span className={`progress-fill progress-${tone}`} style={{ width: `${value}%` }} />
    </div>
  );
}

function SelectBox({
  label,
  value,
  compact = false,
}: {
  label?: string;
  value: string;
  compact?: boolean;
}) {
  return (
    <button className={`select-box ${compact ? "compact" : ""}`} type="button">
      {label && <span>{label}</span>}
      <strong>{value}</strong>
      <Icon name="chevron" size={15} />
    </button>
  );
}

export default function App() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [activeNav, setActiveNav] = useState("Overview");
  const [language, setLanguage] = useState<"EN" | "UR">("EN");
  const [dataset, setDataset] = useState("Latest accepted");
  const [detail, setDetail] = useState<(typeof constituencies)[number] | null>(null);
  const [mapRegion, setMapRegion] = useState("Punjab");
  const [toast, setToast] = useState("");
  const [search, setSearch] = useState("");

  // Phase 2 Auth State
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    const savedUser = authStorage.getUser();
    if (savedUser) {
      setCurrentUser(savedUser);
      // Route by role
      if (savedUser.role === "POLLING_AGENT") {
        setActiveNav("Results");
      }
    }
  }, []);

  const handleSignOut = () => {
    authStorage.clear();
    setCurrentUser(null);
    notify("Signed out successfully.");
  };

  const filteredRows = useMemo(
    () =>
      constituencies.filter((row) =>
        `${row.code} ${row.place} ${row.candidate} ${row.district}`
          .toLowerCase()
          .includes(search.toLowerCase()),
      ),
    [search],
  );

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

        <button className="election-context" onClick={() => notify("Election switcher opened")}>
          <div className="election-context-icon">
            <Icon name="calendar" size={18} />
          </div>
          <div>
            <span>Active election</span>
            <strong>Pakistan General Election</strong>
            <small>Demo 2028 · Fictional data</small>
          </div>
          <Icon name="chevron" size={16} />
        </button>

        <nav className="main-nav" aria-label="Main navigation">
          {navigation.map((item) => (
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
                {item.count && <b>{item.count}</b>}
              </button>
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <button className="support-card" onClick={() => notify("Help center opened")}>
            <Icon name="help" size={20} />
            <div>
              <strong>Need operational help?</strong>
              <span>View guides or contact support</span>
            </div>
          </button>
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
              <div className="org-logo">PR</div>
              <div>
                <span>Organization</span>
                <strong>People’s Reform Alliance</strong>
              </div>
              <Icon name="chevron" size={15} />
            </div>
            <div className="scope-pill">
              <Icon name="map" size={15} />
              <span>Scope</span>
              <strong>National · All assigned areas</strong>
            </div>
          </div>
          <div className="topbar-actions">
            <div className="connection">
              <span className="pulse" />
              <div>
                <strong>Live</strong>
                <small>Updated 19:43 PKT</small>
              </div>
            </div>
            <button
              className="language"
              onClick={() => setLanguage(language === "EN" ? "UR" : "EN")}
            >
              <span className={language === "EN" ? "active" : ""}>EN</span>
              <span className={language === "UR" ? "active" : ""}>اردو</span>
            </button>
            <button
              className="icon-button notification-button"
              aria-label="Notifications"
              onClick={() => notify("You have 6 unread notifications")}
            >
              <Icon name="notification" />
              <b>6</b>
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
          {currentUser.role === "SUPER_ADMIN" && (
            <SuperAdminPortal notify={notify} />
          )}

          {currentUser.role === "PARTY_ADMIN" && (
            <PartyAdminPortal notify={notify} />
          )}

          {currentUser.role === "CANDIDATE" && (
            <CandidatePortal notify={notify} />
          )}

          {activeNav === "Overview" ? (
            <>
              <div className="demo-banner">
                <Icon name="alert" size={18} />
                <div>
                  <strong>Fictional demonstration environment</strong>
                  <span>
                    All organizations, candidates, places, and results shown are fictional and are
                    not official election information.
                  </span>
                </div>
                <button onClick={() => notify("Demo data guide opened")}>
                  About demo data <Icon name="arrow" size={14} />
                </button>
              </div>

              <div className="page-heading">
                <div>
                  <div className="breadcrumbs">
                    <span>Election Command</span>
                    <Icon name="chevron" size={12} />
                    <strong>Overview</strong>
                  </div>
                  <h1>{language === "UR" ? "مرکزی کمانڈ جائزہ" : "Central command overview"}</h1>
                  <p>
                    {language === "UR"
                      ? "قومی سطح پر نتائج، رپورٹنگ اور آپریشنل تیاری کی نگرانی کریں۔"
                      : "Monitor results, reporting coverage, and operational readiness across your authorized scope."}
                  </p>
                </div>
                <div className="heading-actions">
                  <button
                    className="button secondary"
                    onClick={() => notify("Snapshot export prepared")}
                  >
                    <Icon name="download" size={17} />
                    Export snapshot
                  </button>
                  <button
                    className="button primary"
                    onClick={() => notify("Report center will be delivered in Part 4")}
                  >
                    <Icon name="reports" size={17} />
                    Open report center
                  </button>
                </div>
              </div>

              <section className="filter-bar" aria-label="Dashboard filters">
                <SelectBox label="Election" value="General Election · Demo 2028" />
                <SelectBox label="Assembly" value="All assemblies" />
                <SelectBox label="Province" value="All provinces" />
                <SelectBox label="District" value="All districts" />
                <div className="filter-spacer" />
                <button className="saved-view">
                  <Icon name="filter" size={17} />
                  <span>Saved view: </span>
                  <strong>National overview</strong>
                  <Icon name="chevron" size={14} />
                </button>
              </section>

              <section className="kpi-grid" aria-label="Election summary">
                {kpis.map((kpi) => (
                  <article className={`kpi-card kpi-${kpi.tone}`} key={kpi.label}>
                    <div className="kpi-top">
                      <span>{kpi.label}</span>
                      {kpi.tone !== "neutral" && <span className="kpi-indicator" />}
                    </div>
                    <strong className="kpi-value">{kpi.value}</strong>
                    <small>{kpi.helper}</small>
                  </article>
                ))}
              </section>

              <SeatCommandMap notify={notify} />

              <section className="dashboard-grid">
                <article className="panel map-panel">
                  <div className="panel-header">
                    <div>
                      <h2>Geographic reporting overview</h2>
                      <p>Province-level reporting progress · click a region to drill down</p>
                    </div>
                    <div className="segmented">
                      <button className="active">Map</button>
                      <button onClick={() => notify("Accessible table view selected")}>
                        Table
                      </button>
                    </div>
                  </div>
                  <div className="map-content">
                    <div className="map-stage">
                      <svg
                        className="pakistan-map"
                        viewBox="0 0 370 420"
                        role="img"
                        aria-label="Stylized operational map, not an official boundary map"
                      >
                        <path
                          className={mapRegion === "Gilgit-Baltistan" ? "selected" : ""}
                          onClick={() => setMapRegion("Gilgit-Baltistan")}
                          d="M169 24 222 37 246 75 219 103 177 87 139 103 121 70Z"
                        >
                          <title>Gilgit-Baltistan · 42% reporting</title>
                        </path>
                        <path
                          className={mapRegion === "Khyber Pakhtunkhwa" ? "selected" : ""}
                          onClick={() => setMapRegion("Khyber Pakhtunkhwa")}
                          d="M111 92 175 102 188 145 163 184 109 176 72 137Z"
                        >
                          <title>Khyber Pakhtunkhwa · 61% reporting</title>
                        </path>
                        <path
                          className={mapRegion === "Punjab" ? "selected" : ""}
                          onClick={() => setMapRegion("Punjab")}
                          d="M180 105 237 95 276 135 251 173 267 218 235 274 177 251 159 187 190 144Z"
                        >
                          <title>Punjab · 74% reporting</title>
                        </path>
                        <path
                          className={mapRegion === "Balochistan" ? "selected" : ""}
                          onClick={() => setMapRegion("Balochistan")}
                          d="M70 151 152 184 174 254 138 314 65 299 32 241Z"
                        >
                          <title>Balochistan · 36% reporting</title>
                        </path>
                        <path
                          className={mapRegion === "Sindh" ? "selected" : ""}
                          onClick={() => setMapRegion("Sindh")}
                          d="M174 259 233 282 224 350 188 397 143 352 143 312Z"
                        >
                          <title>Sindh · 68% reporting</title>
                        </path>
                        <circle
                          cx="254"
                          cy="117"
                          r="8"
                          className={mapRegion === "Islamabad" ? "capital selected" : "capital"}
                          onClick={() => setMapRegion("Islamabad")}
                        >
                          <title>Islamabad Capital Territory · 52% reporting</title>
                        </circle>
                      </svg>
                      <div className="map-note">
                        <Icon name="help" size={14} />
                        Operational illustration — not official boundary data
                      </div>
                    </div>
                    <div className="region-list">
                      {[
                        ["Punjab", "74%", "1,238 / 1,674", 74],
                        ["Sindh", "68%", "612 / 900", 68],
                        ["Khyber Pakhtunkhwa", "61%", "386 / 633", 61],
                        ["Islamabad", "52%", "101 / 194", 52],
                        ["Gilgit-Baltistan", "42%", "74 / 176", 42],
                        ["Balochistan", "36%", "142 / 394", 36],
                      ].map(([name, percent, fraction, value]) => (
                        <button
                          key={name as string}
                          className={mapRegion === name ? "selected" : ""}
                          onClick={() => setMapRegion(name as string)}
                        >
                          <span className="region-name">
                            <i />
                            {name}
                          </span>
                          <strong>{percent}</strong>
                          <small>{fraction} stations</small>
                          <Progress value={value as number} />
                        </button>
                      ))}
                    </div>
                  </div>
                </article>

                <article className="panel reporting-panel">
                  <div className="panel-header">
                    <div>
                      <h2>Reporting & verification</h2>
                      <p>Exact station coverage across selected scope</p>
                    </div>
                    <button className="icon-button" aria-label="More options">
                      <Icon name="more" />
                    </button>
                  </div>
                  <div className="donut-block">
                    <div className="donut" style={{ "--value": "69.6%" } as React.CSSProperties}>
                      <div>
                        <strong>69.6%</strong>
                        <span>reported</span>
                      </div>
                    </div>
                    <div className="donut-legend">
                      <div>
                        <span>
                          <i className="green" />
                          Reported stations
                        </span>
                        <strong>2,553</strong>
                      </div>
                      <div>
                        <span>
                          <i className="gray" />
                          Awaiting reports
                        </span>
                        <strong>1,114</strong>
                      </div>
                      <small>2,553 of 3,667 expected stations</small>
                    </div>
                  </div>
                  <div className="coverage-row">
                    <div>
                      <span>Verified stations</span>
                      <strong>
                        2,208 <small>/ 3,667</small>
                      </strong>
                    </div>
                    <Progress value={60.2} tone="teal" />
                    <small>60.2% verification coverage</small>
                  </div>
                  <div className="coverage-row">
                    <div>
                      <span>Agent appointment coverage</span>
                      <strong>
                        3,494 <small>/ 3,667</small>
                      </strong>
                    </div>
                    <Progress value={95.3} tone="blue" />
                    <small>95.3% have an accepted primary agent</small>
                  </div>
                  <div className="basis-note">
                    <Icon name="activity" size={16} />
                    <div>
                      <strong>Aggregation basis</strong>
                      <span>{dataset} · Updated 14 Aug 2028, 19:43 PKT</span>
                    </div>
                  </div>
                </article>

                <article className="panel seat-panel">
                  <div className="panel-header">
                    <div>
                      <h2>Seat status</h2>
                      <p>Provisional position and official outcomes</p>
                    </div>
                    <SelectBox value="All assemblies" compact />
                  </div>
                  <div className="seat-total">
                    <span>200 tracked constituencies</span>
                    <strong>186 organization candidates</strong>
                  </div>
                  <div
                    className="stacked-bar"
                    aria-label="84 leading, 61 trailing, 9 tied, 32 pending, 14 delayed or held"
                  >
                    <span className="lead" style={{ width: "42%" }} />
                    <span className="trail" style={{ width: "30.5%" }} />
                    <span className="tie" style={{ width: "4.5%" }} />
                    <span className="none" style={{ width: "16%" }} />
                    <span className="held" style={{ width: "7%" }} />
                  </div>
                  <div className="seat-legend">
                    <div>
                      <span>
                        <i className="lead" />
                        Provisional lead
                      </span>
                      <strong>84</strong>
                    </div>
                    <div>
                      <span>
                        <i className="trail" />
                        Currently trailing
                      </span>
                      <strong>61</strong>
                    </div>
                    <div>
                      <span>
                        <i className="tie" />
                        Provisional tie
                      </span>
                      <strong>9</strong>
                    </div>
                    <div>
                      <span>
                        <i className="none" />
                        Pending / no result
                      </span>
                      <strong>32</strong>
                    </div>
                    <div>
                      <span>
                        <i className="held" />
                        Delayed / held
                      </span>
                      <strong>14</strong>
                    </div>
                  </div>
                  <div className="official-callout">
                    <Icon name="verification" size={20} />
                    <div>
                      <strong>3 officially declared outcomes</strong>
                      <span>Kept separate from provisional leads</span>
                    </div>
                    <Icon name="arrow" size={16} />
                  </div>
                </article>
              </section>

              <section className="lower-grid">
                <article className="panel attention-panel">
                  <div className="panel-header">
                    <div>
                      <h2>Needs operational attention</h2>
                      <p>Prioritized across your authorized scope</p>
                    </div>
                    <button
                      className="text-button"
                      onClick={() => notify("Operations queue opened")}
                    >
                      View all <Icon name="arrow" size={14} />
                    </button>
                  </div>
                  <div className="attention-list">
                    {attention.map((item) => (
                      <button key={item.label} onClick={() => notify(`${item.label} queue opened`)}>
                        <span className={`attention-icon ${item.tone}`}>
                          <Icon name={item.icon} size={18} />
                        </span>
                        <span className="attention-copy">
                          <strong>{item.label}</strong>
                          <small>{item.meta}</small>
                        </span>
                        <b>{item.count}</b>
                        <Icon name="arrow" size={16} />
                      </button>
                    ))}
                  </div>
                </article>
                <article className="panel updates-panel">
                  <div className="panel-header">
                    <div>
                      <h2>Recent updates</h2>
                      <p>Audit-aware activity across the organization</p>
                    </div>
                    <button className="text-button" onClick={() => notify("Activity log opened")}>
                      Activity log <Icon name="arrow" size={14} />
                    </button>
                  </div>
                  <div className="feed">
                    {feed.map((item, index) => (
                      <button key={index}>
                        <span className={`feed-avatar ${item.tone}`}>{item.initials}</span>
                        <span className="feed-copy">
                          <span>{item.text}</span>
                          <small>
                            <Icon name="clock" size={12} />
                            {item.time} · Asia/Karachi
                          </small>
                        </span>
                      </button>
                    ))}
                  </div>
                </article>
              </section>

              <section className="panel table-panel">
                <div className="panel-header table-heading">
                  <div>
                    <h2>Constituency overview</h2>
                    <p>Results and reporting status · {dataset}</p>
                  </div>
                  <div className="table-actions">
                    <label className="table-search">
                      <Icon name="search" size={17} />
                      <input
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder="Search constituencies"
                      />
                    </label>
                    <button className="button secondary small">
                      <Icon name="filter" size={16} />
                      Filters <span className="filter-count">2</span>
                    </button>
                    <button className="icon-button bordered" aria-label="Table options">
                      <Icon name="more" />
                    </button>
                  </div>
                </div>
                <div className="dataset-bar">
                  <span>Dataset basis</span>
                  {["Latest accepted", "Verified only", "Official source"].map((option) => (
                    <button
                      className={dataset === option ? "active" : ""}
                      onClick={() => setDataset(option)}
                      key={option}
                    >
                      {option}
                    </button>
                  ))}
                  <small>
                    <Icon name="help" size={14} />
                    Each station contributes once under the selected policy.
                  </small>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Constituency</th>
                        <th>Organization candidate</th>
                        <th>Current leader</th>
                        <th className="numeric">Org. votes</th>
                        <th className="numeric">Margin</th>
                        <th>Reporting</th>
                        <th>Verified</th>
                        <th>Status</th>
                        <th>Latest update</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.map((row) => (
                        <tr key={row.code}>
                          <td>
                            <button className="constituency-link" onClick={() => setDetail(row)}>
                              <strong>{row.code}</strong>
                              <span>{row.place}</span>
                              <small>
                                {row.assembly} · {row.district}
                              </small>
                            </button>
                          </td>
                          <td>
                            <div className="candidate-cell">
                              <span className="mini-avatar">
                                {row.candidate
                                  .split(" ")
                                  .map((word) => word[0])
                                  .join("")}
                              </span>
                              <div>
                                <strong>{row.candidate}</strong>
                                <small>{row.party}</small>
                              </div>
                            </div>
                          </td>
                          <td>
                            <strong>{row.leader}</strong>
                          </td>
                          <td className="numeric tabular">
                            <strong>{row.own}</strong>
                          </td>
                          <td className={`numeric tabular margin-${row.tone}`}>
                            <strong>{row.margin}</strong>
                          </td>
                          <td>
                            <div className="table-progress">
                              <strong>{row.report}</strong>
                              <Progress
                                value={
                                  row.code === "NA-118" ? 70 : row.report.startsWith("0") ? 0 : 78
                                }
                              />
                            </div>
                          </td>
                          <td>
                            <div className="table-progress">
                              <strong>{row.verified}</strong>
                              <Progress
                                value={
                                  row.code === "NA-118"
                                    ? 62.2
                                    : row.verified.startsWith("0")
                                      ? 0
                                      : 69
                                }
                                tone="teal"
                              />
                            </div>
                          </td>
                          <td>
                            <StatusBadge tone={row.tone}>{row.status}</StatusBadge>
                          </td>
                          <td>
                            <span className="update-time">
                              {row.updated === "—" ? "No update" : `${row.updated} PKT`}
                              <small>{row.updated === "—" ? "Awaiting data" : "14 Aug 2028"}</small>
                            </span>
                          </td>
                          <td>
                            <button
                              className="row-action"
                              onClick={() => setDetail(row)}
                              aria-label={`View ${row.code}`}
                            >
                              <Icon name="arrow" size={17} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {filteredRows.length === 0 && (
                    <div className="empty-search">
                      <Icon name="search" size={28} />
                      <strong>No matching constituencies</strong>
                      <span>Try a code, candidate, or district name.</span>
                    </div>
                  )}
                </div>
                <div className="table-footer">
                  <span>Showing {filteredRows.length} of 200 constituencies</span>
                  <div>
                    <button disabled>Previous</button>
                    <button className="active">1</button>
                    <button>2</button>
                    <button>3</button>
                    <button>Next</button>
                  </div>
                </div>
              </section>
            </>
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

      {detail && (
        <div className="drawer-layer">
          <button
            className="drawer-scrim"
            aria-label="Close detail"
            onClick={() => setDetail(null)}
          />
          <aside className="detail-drawer" aria-label={`${detail.code} details`}>
            <div className="drawer-header">
              <div>
                <span>Constituency snapshot</span>
                <h2>
                  {detail.code} · {detail.place}
                </h2>
              </div>
              <button className="icon-button" onClick={() => setDetail(null)}>
                <Icon name="close" />
              </button>
            </div>
            <div className="drawer-notice">
              <Icon name="alert" size={17} />
              <span>Fictional demo result · not an official election outcome</span>
            </div>
            <div className="candidate-hero">
              <span className="large-avatar">AQ</span>
              <div>
                <small>Organization candidate</small>
                <h3>{detail.candidate}</h3>
                <span>People’s Reform Party · Kite symbol</span>
              </div>
              <StatusBadge tone={detail.tone}>{detail.status}</StatusBadge>
            </div>
            <div className="drawer-metrics">
              <div>
                <span>Reported votes</span>
                <strong>{detail.own}</strong>
              </div>
              <div>
                <span>Lead margin</span>
                <strong className="positive-text">{detail.margin}</strong>
              </div>
              <div>
                <span>Current rank</span>
                <strong>{detail.status.includes("lead") ? "1st" : "2nd"}</strong>
              </div>
            </div>
            <div className="drawer-section">
              <div className="section-title">
                <h3>Reporting coverage</h3>
                <span>Updated 19:42 PKT</span>
              </div>
              <div className="coverage-detail">
                <div>
                  <span>Stations reported</span>
                  <strong>{detail.report}</strong>
                </div>
                <Progress value={detail.code === "NA-118" ? 70 : 78} />
                <small>
                  {detail.code === "NA-118" ? "70.0%" : "Current coverage"} · This is station
                  reporting, not vote-count percentage.
                </small>
              </div>
              <div className="coverage-detail">
                <div>
                  <span>Stations verified</span>
                  <strong>{detail.verified}</strong>
                </div>
                <Progress value={detail.code === "NA-118" ? 62.2 : 69} tone="teal" />
                <small>
                  {detail.code === "NA-118" ? "62.2%" : "Current coverage"} of expected stations
                </small>
              </div>
            </div>
            {detail.code === "NA-118" && (
              <div className="drawer-section">
                <div className="section-title">
                  <h3>Candidate totals</h3>
                  <span>Latest accepted</span>
                </div>
                {[
                  ["Amina Qureshi", "People’s Reform Party", "52,480", 100, "emerald"],
                  ["Hamid Mirza", "National Progress League", "49,760", 94.8, "navy"],
                  ["Zoya Khan", "Independent", "8,920", 17, "amber"],
                  ["Danish Ali", "Civic Justice Movement", "2,140", 4.1, "blue"],
                ].map((candidate, index) => (
                  <div className="result-row" key={candidate[0] as string}>
                    <span className={`rank ${index === 0 ? "first" : ""}`}>{index + 1}</span>
                    <div>
                      <strong>{candidate[0]}</strong>
                      <small>{candidate[1]}</small>
                      <div
                        className={`vote-bar ${candidate[4]}`}
                        style={{ width: `${candidate[3]}%` }}
                      />
                    </div>
                    <b>{candidate[2]}</b>
                  </div>
                ))}
              </div>
            )}
            <div className="drawer-section source-box">
              <Icon name="verification" />
              <div>
                <strong>Result basis & provenance</strong>
                <span>
                  126 accepted station submissions · 112 verified · mixed documented sources
                </span>
                <small>
                  Last aggregate change: +420 votes after accepted correction at station NA-118-042.
                </small>
              </div>
            </div>
            <div className="drawer-actions">
              <button
                className="button secondary"
                onClick={() => notify("Station breakdown opened")}
              >
                View station breakdown
              </button>
              <button
                className="button primary"
                onClick={() => notify("Full constituency workspace is planned for Part 2")}
              >
                Open constituency workspace
              </button>
            </div>
          </aside>
        </div>
      )}

      {toast && (
        <div className="toast">
          <span>
            <Icon name="check" size={16} />
          </span>
          {toast}
        </div>
      )}
    </div>
  );
}
