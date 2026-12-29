import { ElectionTypesPage } from "./features/super-admin/ElectionTypesPage";
import { StationWorkspace } from "./features/registry/StationWorkspace";
import { ConstituencyCreatePage, RegistryWorkspace } from "./features/registry/RegistryWorkspace";
import { PartyCandidateDirectory } from "./features/party-admin/PartyCandidateDirectory";
import { RoleResults } from "./features/party-admin/RoleResults";
import { CandidateResults } from "./features/candidate/CandidateResults";
import { VerificationWorkspace } from "./features/party-admin/VerificationWorkspace";
import { authStorage } from "./shared/api/api";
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
  stationId?: string;
};

export function OperationsView({
  activeView,
  notify,
  selectedId,
  stationMode,
  mode,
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
        <RoleResults />
      );
  else if (activeView === "Verification")
    content = <VerificationWorkspace notify={notify} />;
  else if (["Reports", "Activity Log"].includes(activeView))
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
      {content}
    </div>
  );
}
