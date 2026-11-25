import { useEffect, useState } from "react";
import { api } from "./api";
import { EmptyState, PageHeader } from "./ui";

export function ReadOnlyResults({ notify, role }: { notify: (msg: string) => void; role: string }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const path = role === "CANDIDATE" ? "/results/candidate/dashboard" : role === "SUPER_ADMIN" ? "/results/party/dashboard" : "/results/party/dashboard";
    api
      .get(path)
      .then(setData)
      .catch((err) => {
        setError(err.message || "Results could not be loaded.");
        notify(err.message || "Results could not be loaded.");
      });
  }, [role]);

  const contests = data?.contests || [];
  return (
    <section className="ops-panel">
      <PageHeader
        title="Election results"
        description="Read-only internal provisional figures from PostgreSQL. Submitted numbers cannot be edited."
      />
      {error ? <EmptyState title="Unable to load results" body={error} /> : null}
      {!error && contests.length === 0 ? <EmptyState title="No authorized results" body="Contests appear here after accepted station reports exist in your scope." /> : null}
      <div className="ops-table-wrap">
        <table className="ops-table">
          <thead>
            <tr>
              <th>Contest</th>
              <th>Coverage</th>
              <th>Valid ballots</th>
              <th>Leading candidate</th>
            </tr>
          </thead>
          <tbody>
            {contests.map((row: any) => {
              const lead = [...(row.candidates || [])].sort((a: any, b: any) => (b.votes || 0) - (a.votes || 0))[0];
              return (
                <tr key={row.contestId}>
                  <td>
                    <strong>{row.contestTitle}</strong>
                    <div style={{ fontSize: "0.8rem" }}>{row.constituency?.code}</div>
                  </td>
                  <td>
                    {row.reportedStations}/{row.expectedStations} ({row.coveragePercent}%)
                  </td>
                  <td>{row.validBallots ?? "—"}</td>
                  <td>{lead ? `${lead.candidateName} (${lead.votes ?? "—"})` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
