import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { api, type AuthUser } from "./api";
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


type AuthorizedContest = {
  id: string;
  contestTitle: string;
  constituency: {
    code: string;
    name: string;
    election: { title: string };
  };
};

export function CandidateProfile({ user }: { user: AuthUser }) {
  const [contests, setContests] = useState<AuthorizedContest[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    api
      .get("/polling/contests")
      .then((rows: AuthorizedContest[]) => {
        if (!live) return;
        setContests(rows);
        const assigned = user.candidateProfile?.assignedContestId;
        setSelectedId((assigned && rows.some((row) => row.id === assigned) ? assigned : rows[0]?.id) || "");
      })
      .catch((err: unknown) => {
        if (live) setError(err instanceof Error ? err.message : "Authorized elections could not be loaded.");
      });
    return () => {
      live = false;
    };
  }, [user.candidateProfile?.assignedContestId]);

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
        {contests.length > 1 ? (
          <label className="candidate-profile-select">
            Election / Halqa
            <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
              {contests.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.constituency.election.title} · {row.constituency.code} · {row.constituency.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {error ? (
          <p role="alert">{error}</p>
        ) : contests.length === 0 ? (
          <p>No authorized election is assigned.</p>
        ) : (
          <ul className="candidate-assignment-list">
            {contests.map((row) => (
              <li key={row.id} className={row.id === selectedId ? "is-selected" : undefined}>
                <strong>{row.constituency.election.title}</strong>
                <span>
                  {row.constituency.code} · {row.constituency.name}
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
