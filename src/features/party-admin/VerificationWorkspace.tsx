import { useEffect, useState } from "react";
import { api } from "../../shared/api/api";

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

export function VerificationWorkspace({ notify }: { notify: (message: string) => void }) {
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [selected, setSelected] = useState<ReviewRow | null>(null);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");

  const load = () =>
    api
      .get("/agents/results/review-queue")
      .then((data: ReviewRow[]) => {
        setRows(data);
        setSelected((current) => data.find((row) => row.id === current?.id) || data[0] || null);
        setError("");
      })
      .catch((err: Error) => setError(err.message));

  useEffect(() => {
    load();
  }, []);

  const review = async (status: "VERIFIED" | "DISPUTED") => {
    if (!selected) return;
    try {
      await api.post(`/agents/results/${selected.id}/review`, {
        status,
        reason: status === "DISPUTED" ? reason.trim() : undefined,
      });
      setReason("");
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
            <label className="halqa-verify" style={{ display: "grid", gap: 8, marginTop: 16 }}>
              Reason for dispute
              <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} />
            </label>
            <div className="heading-actions" style={{ marginTop: 16 }}>
              <button className="button secondary" onClick={() => review("DISPUTED")} disabled={selected.verificationStatus === "DISPUTED" || reason.trim().length < 3}>
                Mark disputed
              </button>
              <button className="button primary" onClick={() => review("VERIFIED")} disabled={selected.verificationStatus === "VERIFIED"}>
                Mark verified
              </button>
            </div>
          </section>
        )}
      </div>
    </>
  );
}
