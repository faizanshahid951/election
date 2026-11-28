type StationRow = {
  pollingStationId: string;
  stationNumber?: string;
  name?: string;
  reportingStatus?: string;
  votes: number | null;
  photoStatus?: string;
  form45EvidenceStatus?: string;
  countingStatus?: string;
  countingStatusLabel?: string;
  submittedAt?: string | null;
  agentName?: string;
  candidateName?: string;
  halqa?: string;
  submissionStatus?: string;
};

function formatTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function PartyReportedStationsTable({
  stations,
  candidateName,
  halqa,
}: {
  stations: StationRow[];
  candidateName?: string;
  halqa?: string;
}) {
  return (
    <div className="sa-table-wrap party-reported-table">
      <table className="sa-table">
        <thead>
          <tr>
            <th>Polling Agent</th>
            <th>Constituency / Halqa</th>
            <th>Polling Station</th>
            <th>Assigned Candidate</th>
            <th>Votes Cast for Candidate</th>
            <th>Submitted</th>
            <th>Form-45 Photo</th>
            <th>Counting</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {stations.map((station) => {
            const reported = station.reportingStatus === "reported";
            return (
              <tr key={station.pollingStationId}>
                <td>{station.agentName || "—"}</td>
                <td>{station.halqa || halqa || "—"}</td>
                <td>
                  {station.stationNumber} · {station.name}
                </td>
                <td>{station.candidateName || candidateName || "—"}</td>
                <td>{reported && station.votes !== null ? station.votes : "Pending"}</td>
                <td>{reported ? formatTime(station.submittedAt) : "—"}</td>
                <td>
                  <span
                    className={`ops-badge ${
                      station.form45EvidenceStatus === "Photo Attached" ||
                      station.form45EvidenceStatus === "Form-45 Attached" ||
                      station.photoStatus === "Photo Attached"
                        ? "green"
                        : "amber"
                    }`}
                  >
                    {station.form45EvidenceStatus || station.photoStatus || "Form-45 Pending"}
                  </span>
                </td>
                <td>
                  <span
                    className={`ops-badge ${
                      station.countingStatus === "COMPLETED" ? "green" : station.countingStatus === "IN_PROGRESS" ? "amber" : ""
                    }`}
                  >
                    {station.countingStatusLabel || "Not Started"}
                  </span>
                </td>
                <td>{station.submissionStatus || (reported ? "Accepted" : "Pending")}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
