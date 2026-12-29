import { AgentDirectory } from "../../AgentDirectory";
import { AddAgentForm } from "../../AddAgentForm";
import { CandidateOverview } from "./CandidateOverview";

interface CandidatePortalProps {
  notify: (msg: string) => void;
  mode?: "dashboard" | "agents" | "create-agent";
  selectedAgentId?: string;
}

export function CandidatePortal({ notify, mode = "dashboard", selectedAgentId }: CandidatePortalProps) {
  if (mode === "create-agent") {
    return <AddAgentForm notify={notify} />;
  }
  if (mode === "agents") {
    return <AgentDirectory notify={notify} selectedId={selectedAgentId} canCreate />;
  }

  return <CandidateOverview />;
}
