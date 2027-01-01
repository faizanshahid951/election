import { ElectionTypesPage } from "./features/super-admin/ElectionTypesPage";
import { StationWorkspace } from "./features/registry/StationWorkspace";
import { ConstituencyCreatePage, RegistryWorkspace } from "./features/registry/RegistryWorkspace";
import { PartyCandidateDirectory } from "./features/party-admin/PartyCandidateDirectory";
import { RoleResults } from "./features/party-admin/RoleResults";
import { CandidateResults } from "./features/candidate/CandidateResults";
import { authStorage } from "./shared/api/api";
import { lazy, Suspense, type ReactNode } from "react";
import { useShell } from "./app/layout/shellContext";
import { sharedText } from "./shared/language/sharedLabels";
import { pageDir } from "./shared/language/uiText";

const AuditActivityLog = lazy(() =>
  import("./features/super-admin/AuditActivityLog").then((module) => ({ default: module.AuditActivityLog })),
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
  const { language } = useShell();
  const text = sharedText(language);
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
  else if (activeView === "Polling Stations")
    content = <StationWorkspace stationMode={stationMode} selectedStationId={selectedId} />;
  else if (activeView === "Results")
    content =
      role === "CANDIDATE" ? (
        <CandidateResults stationId={stationId} />
      ) : (
        <RoleResults />
      );
  else if (activeView === "Activity Log")
    content = (
      <Suspense
        fallback={
          <div className="route-loading">
            <span />
            <strong>{text.loadingActivity}</strong>
          </div>
        }
      >
        <AuditActivityLog notify={notify} />
      </Suspense>
    );

  return (
    <div className="operations-view" dir={pageDir(language)}>
      {content}
    </div>
  );
}
