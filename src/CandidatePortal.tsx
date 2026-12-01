import { Link } from "react-router-dom";
import type { AuthUser } from "./api";
import { useCandidateContest } from "./candidateContest";
import { AgentDirectory } from "./AgentDirectory";
import { AddAgentForm } from "./AddAgentForm";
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


export function CandidateProfile({ user }: { user: AuthUser }) {
  const selection = useCandidateContest();
  const contests = selection?.contests || [];
  const selectedId = selection?.contestId || "";

  return (
    <section className="candidate-profile" aria-labelledby="candidate-profile-title">
      <header>
        <h1 id="candidate-profile-title">Profile</h1>
        <p>Signed-in identity and every election assignment authorized for this account.</p>
      </header>
      <dl className="candidate-profile-facts">
        <div>
          <dt>Candidate Name</dt>
          <dd>{user.fullName}</dd>
        </div>
        <div>
          <dt>Role</dt>
          <dd>Candidate</dd>
        </div>
        <div>
          <dt>Political Party</dt>
          <dd>{user.organizationName || "—"}</dd>
        </div>
        <div>
          <dt>Email</dt>
          <dd>{user.email}</dd>
        </div>
        <div>
          <dt>Account status</dt>
          <dd>{user.status}</dd>
        </div>
        {user.candidateProfile?.electoralSymbol ? (
          <div>
            <dt>Election symbol</dt>
            <dd>{user.candidateProfile.electoralSymbol}</dd>
          </div>
        ) : null}
      </dl>
      <section aria-labelledby="candidate-assignments-title">
        <h2 id="candidate-assignments-title">Authorized elections</h2>
        {!selection?.ready ? (
          <p>Loading constituencies…</p>
        ) : contests.length === 0 ? (
          <p>No authorized election is assigned.</p>
        ) : (
          <ul className="candidate-assignment-list">
            {contests.map((row) => (
              <li key={row.id} className={row.id === selectedId ? "is-selected" : undefined}>
                <strong>{row.constituency.election.title}</strong>
                <span>
                  {row.constituency.code} · {row.constituency.name}
                  {row.constituency.electionType?.name ? ` · ${row.constituency.electionType.name}` : ""}
                </span>
                {row.contestTitle ? <small>{row.contestTitle}</small> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <Link className="button secondary" to="/forgot-password">
        Change Password
      </Link>
    </section>
  );
}
