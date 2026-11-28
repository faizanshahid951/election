import { useEffect, useState } from "react";
import { api } from "./api";
import { EmptyState, PageHeader } from "./ui";

export function ReadOnlyResults({
  notify,
  electionId,
  stationId,
}: {
  notify: (msg: string) => void;
  electionId?: string;
  stationId?: string;
}) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get("/results/party/dashboard")
      .then(setData)
      .catch((err) => {
        setError(err.message || "Results could not be loaded.");
        notify(err.message || "Results could not be loaded.");
      });
  }, []);

  const contests = (data?.contests || []).filter((row: { electionId?: string; stations?: { pollingStationId: string }[] }) => {
    if (electionId && row.electionId && row.electionId !== electionId) return false;
    if (stationId && Array.isArray(row.stations) && !row.stations.some((s) => s.pollingStationId === stationId)) return false;
    return true;
  });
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
