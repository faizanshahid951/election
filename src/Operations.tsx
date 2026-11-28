import { StationWorkspace } from "./StationWorkspace";
import { ConstituencyCreatePage, RegistryWorkspace } from "./RegistryWorkspace";
import { PartyAdminRequests } from "./PartyAdminRequests";
import { PartyCandidateDirectory } from "./PartyCandidateDirectory";
import { ReadOnlyResults } from "./ReadOnlyResults";
import { RoleResults } from "./RoleResults";
import { CandidateActivityLog } from "./CandidateActivityLog";
import { VerificationWorkspace } from "./VerificationWorkspace";
import { authStorage } from "./api";
import { lazy, Suspense, type ReactNode } from "react";

const GovernanceView = lazy(() =>
  import("./Part4").then((module) => ({ default: module.GovernanceView })),
);

type OperationsProps = {
  activeView: string;
  notify: (message: string) => void;
  selectedId?: string;
  stationMode?: string;
  mode?: "create";
  electionId?: string;
  contestId?: string;
  stationId?: string;
};

function Glyph({
  name,
  size = 18,
}: {
  name: "warning" | "calendar";
  size?: number;
}) {
  const paths: Record<string, ReactNode> = {
    warning: (
      <>
        <path d="m12 3 9 17H3L12 3Z" />
        <path d="M12 9v4M12 17h.01" />
      </>
    ),
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M8 3v4M16 3v4M3 10h18" />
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

export function OperationsView({
  activeView,
  notify,
  selectedId,
  stationMode,
  mode,
  electionId,
  contestId,
  stationId,
}: OperationsProps) {
  let content: ReactNode;
  if (activeView === "Party Admin Requests") {
    content = <PartyAdminRequests notify={notify} />;
  }
  else if (activeView === "Candidates" && authStorage.getUser()?.role === "PARTY_ADMIN") {
    content = <PartyCandidateDirectory notify={notify} selectedId={selectedId} />;
  }
  else if (activeView === "Constituencies" && mode === "create") {
    content = <ConstituencyCreatePage />;
  }
  else if (activeView === "Elections" || activeView === "Constituencies" || activeView === "Candidates") {
    const area = activeView === "Elections" ? "elections" : activeView === "Candidates" ? "candidates" : "constituencies";
    content = <RegistryWorkspace key={area} initial={area} selectedId={selectedId} />;
  }
  else if (["Polling Stations","Teams & Appointments"].includes(activeView))
    content=<StationWorkspace key={activeView} teams={activeView==="Teams & Appointments"} stationMode={stationMode} selectedStationId={selectedId} />;
  else if (activeView === "Results")
    content =
      authStorage.getUser()?.role === "CANDIDATE" ? (
        <RoleResults mode="candidate" stationId={stationId} />
      ) : authStorage.getUser()?.role === "PARTY_ADMIN" ? (
        <RoleResults mode="party" contestId={contestId} stationId={stationId} />
      ) : (
        <ReadOnlyResults notify={notify} electionId={electionId} stationId={stationId} />
      );
  else if (activeView === "Verification")
    content = <VerificationWorkspace notify={notify} />;
  else if (activeView === "Activity Log" && authStorage.getUser()?.role === "CANDIDATE")
    content = <CandidateActivityLog notify={notify} />;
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
      {!["Elections", "Constituencies", "Candidates", "Party Admin Requests", "Polling Stations", "Teams & Appointments", "Results"].includes(activeView) &&
        !(activeView === "Activity Log" && authStorage.getUser()?.role === "CANDIDATE") && <div className="ops-demo-banner">
        <Glyph name="warning" size={16} />
        <strong>Fictional demonstration environment</strong>
        <span>Operational records and results are not real election data.</span>
      </div>}
      {content}

    </div>
  );
}
