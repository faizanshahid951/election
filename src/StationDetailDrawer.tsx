import { Link } from "react-router-dom";
import { Icon } from "./Icon";
import { KIND_LABEL, type StationRow, type TileKind } from "./stationTiles";

export type StationContestant = {
  contestCandidateId: string;
  name: string;
  party: string;
  votes: number | null;
  ballotNumber?: number | null;
  symbol?: string | null;
  isOwn?: boolean;
};

function formatTime(value?: string | null) {
  if (!value) return "Not available";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function sameAgent(left: string, right: string) {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

export function StationDetailDrawer({
  station,
  kind,
  assignedAgent,
  contestants,
  detailError,
  maxVotes,
  onClose,
  detailsTo,
}: {
  station: Pick<StationRow, "pollingStationId" | "stationNumber" | "name" | "agentName" | "submittedAt">;
  kind: TileKind;
  assignedAgent: string | null;
  contestants: StationContestant[] | null;
  detailError: string;
  maxVotes: number;
  onClose: () => void;
  detailsTo: string;
}) {
  const reported = Boolean(station.submittedAt);
  const reporter = reported && station.agentName !== "—" ? station.agentName : "";
  const assigned = reported ? assignedAgent || "" : station.agentName === "—" ? "" : station.agentName;
  const severalAssigned = /[,/]|\band\b/i.test(assigned);
  const samePerson = Boolean(reporter && assigned && !severalAssigned && sameAgent(assigned, reporter));

  return (
    <aside className="cand-drawer" role="dialog" aria-modal="true" aria-label="Polling station details">
      <header className="cand-drawer-head">
        <div>
          <h2>{station.stationNumber}</h2>
          <p>{station.name}</p>
          <span className={`cand-standing is-${kind}`}>{KIND_LABEL[kind]}</span>
        </div>
        <button type="button" onClick={onClose} aria-label="Close station details">
          <Icon name="close" size={18} />
        </button>
      </header>
      <div className="cand-drawer-body">
        {kind === "disputed" ? <p className="cand-drawer-note">This report is disputed. Vote records are unchanged.</p> : null}
        <section>
          <h3>Polling agents</h3>
          {samePerson ? (
            <p><span>Assigned and last reported by</span><strong>{reporter}</strong></p>
          ) : (
            <>
              <p><span>Assigned</span><strong>{assigned || "Unassigned"}</strong></p>
              <p><span>Last reported by</span><strong>{reporter || "—"}</strong></p>
            </>
          )}
          <p><span>Latest accepted report</span><strong>{formatTime(station.submittedAt)}</strong></p>
        </section>
        <section>
          <h3>Contestants</h3>
          {detailError ? <p className="cand-drawer-note">{detailError}</p> : null}
          {!contestants ? <p className="cand-drawer-note">Loading contestants…</p> : null}
          {contestants && contestants.length === 0 ? <p className="cand-drawer-note">No contestant votes yet.</p> : null}
          {contestants?.map((row) => (
            <div className={`cand-contestant ${row.isOwn ? "is-own" : ""}`} key={row.contestCandidateId}>
              <strong>{row.name}</strong>
              <span>{row.party}{row.symbol ? ` · ${row.symbol}` : ""}</span>
              <b>{row.votes === null ? "—" : row.votes}</b>
              <i style={{ width: `${Math.round(((row.votes || 0) / maxVotes) * 100)}%` }} />
            </div>
          ))}
        </section>
        <Link className="button primary" to={detailsTo}>View Full Details</Link>
      </div>
    </aside>
  );
}
