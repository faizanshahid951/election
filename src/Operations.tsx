import { StationWorkspace } from "./StationWorkspace";
import { RegistryWorkspace } from "./RegistryWorkspace";
import { PartyAdminRequests } from "./PartyAdminRequests";
import { ReadOnlyResults } from "./ReadOnlyResults";
import { authStorage } from "./api";
import { lazy, Suspense, type ReactNode } from "react";

const WorkflowView = lazy(() =>
  import("./Part3").then((module) => ({ default: module.WorkflowView })),
);
const GovernanceView = lazy(() =>
  import("./Part4").then((module) => ({ default: module.GovernanceView })),
);

type OperationsProps = {
  activeView: string;
  onNavigate: (view: string) => void;
  notify: (message: string) => void;
};

function Glyph({
  name,
  size = 18,
}: {
  name:
    | "plus"
    | "search"
    | "filter"
    | "arrow"
    | "check"
    | "warning"
    | "station"
    | "user"
    | "calendar"
    | "more"
    | "close"
    | "mail"
    | "shield"
    | "file";
  size?: number;
}) {
  const paths: Record<string, ReactNode> = {
    plus: <path d="M12 5v14M5 12h14" />,
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4-4" />
      </>
    ),
    filter: <path d="M4 6h16M7 12h10M10 18h4" />,
    arrow: <path d="m9 18 6-6-6-6" />,
    check: <path d="m5 12 4 4L19 6" />,
    warning: (
      <>
        <path d="m12 3 9 17H3L12 3Z" />
        <path d="M12 9v4M12 17h.01" />
      </>
    ),
    station: (
      <>
        <path d="M4 21V8l8-5 8 5v13M8 21v-5h8v5" />
        <path d="M8 10h.01M12 10h.01M16 10h.01" />
      </>
    ),
    user: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21a8 8 0 0 1 16 0" />
      </>
    ),
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M8 3v4M16 3v4M3 10h18" />
      </>
    ),
    more: (
      <>
        <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
        <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
        <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
      </>
    ),
    close: <path d="m6 6 12 12M18 6 6 18" />,
    mail: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m3 7 9 6 9-6" />
      </>
    ),
    shield: (
      <>
        <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z" />
        <path d="m9 12 2 2 4-5" />
      </>
    ),
    file: (
      <>
        <path d="M5 3h10l4 4v14H5V3Z" />
        <path d="M15 3v5h5M9 13h6M9 17h5" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

function PageTitle({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="ops-page-title">
      <div>
        <div className="ops-breadcrumbs">Election Command / {eyebrow}</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions && <div className="ops-title-actions">{actions}</div>}
    </div>
  );
}

function PlannedView({
  activeView,
  notify,
}: {
  activeView: string;
  notify: (message: string) => void;
}) {
  return (
    <>
      <PageTitle
        eyebrow={activeView}
        title={activeView}
        description="This workspace is scheduled for the next delivery phase."
      />
      <section className="ops-panel ops-empty large">
        <Glyph name="calendar" size={34} />
        <h2>{activeView} is planned for Part 3 or Part 4</h2>
        <p>The navigation and permission-aware shell are ready for this connected workflow.</p>
        <button className="button primary" onClick={() => notify("Roadmap context opened")}>
          View delivery roadmap
        </button>
      </section>
    </>
  );
}

export function OperationsView({ activeView, onNavigate, notify }: OperationsProps) {
  let content: ReactNode;
  if (activeView === "Party Admin Requests") {
    content = <PartyAdminRequests notify={notify} />;
  }
  else if (activeView === "Elections" || activeView === "Constituencies" || activeView === "Candidates") {
    const area = activeView === "Elections" ? "elections" : activeView === "Candidates" ? "candidates" : "constituencies";
    content = <RegistryWorkspace key={area} initial={area}/>;
  }
  else if (["Polling Stations","Teams & Appointments"].includes(activeView))
    content=<StationWorkspace key={activeView} teams={activeView==="Teams & Appointments"}/>;
  else if (activeView === "Results" && authStorage.getUser()?.role !== "POLLING_AGENT")
    content = <ReadOnlyResults notify={notify} role={authStorage.getUser()?.role || ""} />;
  else if (["Results", "Verification", "Incidents"].includes(activeView))
    content = (
      <Suspense
        fallback={
          <div className="route-loading">
            <span />
            <strong>Loading workflow workspace…</strong>
          </div>
        }
      >
        <WorkflowView activeView={activeView} notify={notify} />
      </Suspense>
    );
  else if (["Reports", "Activity Log", "Settings"].includes(activeView))
    content = (
      <Suspense
        fallback={
          <div className="route-loading">
            <span />
            <strong>Loading governance workspace…</strong>
          </div>
        }
      >
        <GovernanceView activeView={activeView} notify={notify} />
      </Suspense>
    );
  else content = <PlannedView activeView={activeView} notify={notify} />;

  return (
    <div className="operations-view">
      {!["Elections", "Constituencies", "Candidates", "Party Admin Requests", "Polling Stations", "Teams & Appointments", "Results"].includes(activeView) && <div className="ops-demo-banner">
        <Glyph name="warning" size={16} />
        <strong>Fictional demonstration environment</strong>
        <span>Operational records and results are not real election data.</span>
      </div>}
      {content}

    </div>
  );
}
