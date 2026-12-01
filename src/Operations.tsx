import { ElectionTypesPage } from "./ElectionTypesPage";
import { StationWorkspace } from "./StationWorkspace";
import { ConstituencyCreatePage, RegistryWorkspace } from "./RegistryWorkspace";
import { PartyCandidateDirectory } from "./PartyCandidateDirectory";
import { RoleResults } from "./RoleResults";
import { CandidateResults } from "./CandidateResults";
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
  contestId?: string;
  stationId?: string;
};

function Glyph({
  name,
  size = 18,
}: {
  name: "warning";
  size?: number;
}) {
  const paths: Record<string, ReactNode> = {
    warning: (
      <>
        <path d="m12 3 9 17H3L12 3Z" />
        <path d="M12 9v4M12 17h.01" />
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

export function OperationsView({
  activeView,
  notify,
  selectedId,
  stationMode,
  mode,
  contestId,
  stationId,
}: OperationsProps) {
  const role = authStorage.getUser()?.role;
  let content: ReactNode = null;
  if (activeView === "Candidates") {
    content = <PartyCandidateDirectory notify={notify} selectedId={selectedId} />;
  }
  else if (activeView === "Constituencies" && mode === "create") {
    content = <ConstituencyCreatePage />;
  }
  else if (activeView === "Election Types")
    content = <ElectionTypesPage notify={notify} />;
  else if (activeView === "Elections" || activeView === "Constituencies") {
    const area = activeView === "Elections" ? "elections" : "constituencies";
    content = <RegistryWorkspace key={area} initial={area} selectedId={selectedId} />;
  }
  else if (["Polling Stations","Teams & Appointments"].includes(activeView))
    content=<StationWorkspace key={activeView} teams={activeView==="Teams & Appointments"} stationMode={stationMode} selectedStationId={selectedId} />;
  else if (activeView === "Results")
    content =
      role === "CANDIDATE" ? (
        <CandidateResults stationId={stationId} />
      ) : (
        <RoleResults mode="party" contestId={contestId} stationId={stationId} />
      );
  else if (activeView === "Verification")
    content = <VerificationWorkspace notify={notify} />;
  else if (activeView === "Activity Log" && role === "CANDIDATE")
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

  return (
    <div className="operations-view">
      {!["Elections", "Election Types", "Constituencies", "Candidates", "Polling Stations", "Teams & Appointments", "Results"].includes(activeView) &&
        !(activeView === "Activity Log" && role === "CANDIDATE") && <div className="ops-demo-banner">
        <Glyph name="warning" size={16} />
        <strong>Fictional demonstration environment</strong>
        <span>Operational records and results are not real election data.</span>
      </div>}
      {content}

    </div>
  );
}
