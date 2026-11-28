import { useEffect, useState } from "react";
import { api } from "./api";

type ReviewRow = {
  id: string;
  verificationStatus: string;
  evidenceStatus: string;
  stationDiscrepancy?: boolean | null;
  evidenceAttachedAt?: string | null;
  version: number;
  validBallots: number;
  rejectedBallots: number;
  totalBallotsCast: number;
  pollingStation?: { stationNumber?: string; name?: string };
  contest?: { contestTitle?: string; constituency?: { code?: string } };
  voteEntries?: { votesReceived: number; contestCandidate?: { candidateName?: string; partyName?: string } }[];
  submittingUser?: { fullName?: string };
};

type FinalCorrection = {
  id: string;
  contestId: string;
  pollingStationId: string;
  contestantId: string;
  previousVotes: number;
  correctedVotes: number;
  reason: string;
  baseVersion: number;
};

export function VerificationWorkspace({ notify }: { notify: (message: string) => void }) {
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [selected, setSelected] = useState<ReviewRow | null>(null);
  const [error, setError] = useState("");
  const [corrections, setCorrections] = useState<FinalCorrection[]>([]);

  const load = () =>
    api
      .get("/agents/results/review-queue")
      .then((data: ReviewRow[]) => {
        setRows(data);
        setSelected((current) => data.find((row) => row.id === current?.id) || data[0] || null);
        setError("");
      })
      .catch((err: Error) => setError(err.message));

  const loadCorrections = () =>
    api
      .get("/results/final-corrections")
      .then((data: FinalCorrection[]) => setCorrections(data))
      .catch(() => setCorrections([]));

  useEffect(() => {
    load();
    loadCorrections();
  }, []);

  const decideCorrection = async (requestId: string, action: "apply" | "reject") => {
    try {
      if (action === "apply") {
        await api.post(`/results/final-corrections/${requestId}/apply`, { idempotencyKey: crypto.randomUUID() });
        notify("Final correction applied. Result views will refresh from the server.");
      } else {
        await api.post(`/results/final-corrections/${requestId}/reject`, {});
        notify("Final correction rejected.");
      }
      await loadCorrections();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Correction decision failed");
    }
  };

  const review = async (status: "VERIFIED" | "DISPUTED") => {
    if (!selected) return;
    try {
      await api.post(`/agents/results/${selected.id}/review`, { status });
      notify(status === "VERIFIED" ? "Submission marked verified" : "Submission marked disputed");
      await load();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Review failed");
    }
  };

  return (
    <>
      <div className="p3-heading">
        <div>
          <h1>Result verification</h1>
          <p>Party admins review the latest accepted internal reports for their organization. Verification does not change vote totals.</p>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {!error && !rows.length && <p className="empty-search">No accepted submissions to review.</p>}
      <div className="verification-workspace">
        <aside className="review-queue">
          {rows.map((row) => (
            <button key={row.id} className={selected?.id === row.id ? "active" : ""} onClick={() => setSelected(row)}>
              <strong>
                {row.contest?.constituency?.code || "—"} · {row.pollingStation?.stationNumber}
              </strong>
              <small>
                {row.verificationStatus} · v{row.version}
              </small>
            </button>
          ))}
        </aside>
        {selected && (
          <section className="p4-panel">
            <h2>
              {selected.pollingStation?.name} · {selected.contest?.contestTitle}
            </h2>
            <p>
              Submitted by {selected.submittingUser?.fullName || "agent"} · evidence {selected.evidenceStatus} · verification {selected.verificationStatus}
              {selected.evidenceAttachedAt ? ` · uploaded ${new Date(selected.evidenceAttachedAt).toLocaleString()}` : ""}
              {selected.stationDiscrepancy ? " · Form-45 mismatch" : ""}
            </p>
            <p>
              Valid {selected.validBallots} · Rejected {selected.rejectedBallots} · Cast {selected.totalBallotsCast}
            </p>
            <table className="export-table">
              <thead>
                <tr>
                  <th>Candidate</th>
                  <th>Party</th>
                  <th>Votes</th>
                </tr>
              </thead>
              <tbody>
                {(selected.voteEntries || []).map((entry, index) => (
                  <tr key={index}>
                    <td>{entry.contestCandidate?.candidateName}</td>
                    <td>{entry.contestCandidate?.partyName}</td>
                    <td>{entry.votesReceived}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="heading-actions" style={{ marginTop: 16 }}>
              <button className="button secondary" onClick={() => review("DISPUTED")} disabled={selected.verificationStatus === "DISPUTED"}>
                Mark disputed
              </button>
              <button className="button primary" onClick={() => review("VERIFIED")} disabled={selected.verificationStatus === "VERIFIED" || Boolean(selected.stationDiscrepancy)}>
                Mark verified
              </button>
            </div>
          </section>
        )}
      </div>
      <section className="p4-panel" style={{ marginTop: 24 }}>
        <h2>Final result corrections</h2>
        <p>A polling agent can request a change after counting is complete. Approving it replaces the current final snapshot and keeps the previous version. Verification above does not change vote totals.</p>
        {!corrections.length ? <p className="empty-search">No pending final corrections.</p> : null}
        {corrections.map((request) => (
          <article key={request.id} style={{ marginTop: 12 }}>
            <p>
              Contestant {request.contestantId} · previous {request.previousVotes} · proposed {request.correctedVotes} · difference {request.correctedVotes - request.previousVotes}
            </p>
            <p>Reason: {request.reason}</p>
            <div className="heading-actions">
              <button className="button secondary" type="button" onClick={() => void decideCorrection(request.id, "reject")}>
                Reject
              </button>
              <button className="button primary" type="button" onClick={() => void decideCorrection(request.id, "apply")}>
                Approve and apply
              </button>
            </div>
          </article>
        ))}
      </section>
    </>
  );
}
