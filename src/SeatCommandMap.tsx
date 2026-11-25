import { useMemo, useState, type ReactNode } from "react";

type SeatStatus = "leading" | "trailing" | "tied" | "pending" | "held";

type Seat = {
  id: number;
  code: string;
  province: string;
  district: string;
  status: SeatStatus;
  reporting: number;
  reported: number;
  total: number;
  first: string;
  second: string;
  margin: number;
  live?: boolean;
  firstVotes?: string;
  secondVotes?: string;
};

const statusConfig: Record<SeatStatus, { label: string; short: string }> = {
  leading: { label: "Organization candidate leading", short: "1st" },
  trailing: { label: "Organization candidate trailing", short: "2nd" },
  tied: { label: "Provisional tie", short: "Tie" },
  pending: { label: "Pending / no result", short: "Pending" },
  held: { label: "Delayed / result held", short: "Held" },
};

const provinces = [
  ["Punjab", 80],
  ["Sindh", 45],
  ["Khyber Pakhtunkhwa", 35],
  ["Balochistan", 22],
  ["Islamabad", 8],
  ["Gilgit-Baltistan", 6],
  ["AJK", 4],
] as const;

function MapIcon({
  name,
  size = 18,
}: {
  name: "map" | "close" | "search" | "warning";
  size?: number;
}) {
  const paths: Record<string, ReactNode> = {
    map: (
      <>
        <path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z" />
        <path d="M9 3v15M15 6v15" />
      </>
    ),
    close: <path d="m6 6 12 12M18 6 6 18" />,
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4-4" />
      </>
    ),
    warning: (
      <>
        <path d="m12 3 9 17H3L12 3Z" />
        <path d="M12 9v4M12 17h.01" />
      </>
    ),
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

function Drawer({
  seat,
  close,
}: {
  seat: Seat;
  close: () => void;
  notify: (message: string) => void;
}) {
  return (
    <div className="seat-detail-layer">
      <button className="seat-detail-scrim" onClick={close} aria-label="Close seat detail" />
      <aside className="seat-detail-drawer">
        <header>
          <div>
            <span>Constituency command detail</span>
            <h2>
              {seat.code} · {seat.district}
            </h2>
            <p>{seat.province} · authorized contest</p>
          </div>
          <button onClick={close}>
            <MapIcon name="close" />
          </button>
        </header>
        <div className={`seat-status-banner ${seat.status}`}>
          <div>
            <span>{statusConfig[seat.status].short}</span>
            <strong>{statusConfig[seat.status].label}</strong>
            <small>
              {seat.status === "held"
                ? "Result is excluded pending resolution"
                : "Provisional operational status"}
            </small>
          </div>
          <div>
            <span>Reporting</span>
            <strong>{seat.reporting}%</strong>
            <small>
              {seat.reported} / {seat.total} stations
            </small>
          </div>
        </div>
        <div className="seat-rank-grid">
          <div>
            <span>1st position</span>
            <strong>{seat.first}</strong>
            <small>
              {seat.firstVotes || "No reported data"}
            </small>
          </div>
          <div>
            <span>2nd position</span>
            <strong>{seat.second}</strong>
            <small>
              {seat.secondVotes || "No reported data"}
            </small>
          </div>
          <div>
            <span>{seat.status === "trailing" ? "Organization deficit" : "Lead margin"}</span>
            <strong>{seat.margin ? seat.margin.toLocaleString() : "—"}</strong>
            <small>{seat.status === "tied" ? "Provisional tie" : "Votes"}</small>
          </div>
        </div>
        <div className="seat-coverage-detail">
          <div className="coverage-title">
            <div>
              <h3>Polling-station coverage</h3>
              <p>Reporting is station coverage, not percentage of votes counted.</p>
            </div>
            <span>Latest accepted reports</span>
          </div>
          <div className="coverage-bars">
            <div>
              <span>
                Results received{" "}
                <b>
                  {seat.reported} / {seat.total}
                </b>
              </span>
              <i>
                <em style={{ width: `${seat.reporting}%` }} />
              </i>
              <strong>{seat.reporting}%</strong>
            </div>
            <div>
              <span>
                Pending <b>{seat.total - seat.reported} stations</b>
              </span>
              <i>
                <em className="pending" style={{ width: `${100 - seat.reporting}%` }} />
              </i>
              <strong>{100 - seat.reporting}%</strong>
            </div>
          </div>
        </div>
        <div className="station-reason-panel">
          <p className="empty-search">Station lists and agent phone numbers are in Polling Stations and Teams. This drawer does not invent coverage rows.</p>
        </div>
        <footer>
          <button type="button" disabled>
            Station detail is in Polling Stations
          </button>
        </footer>
      </aside>
    </div>
  );
}


export function SeatCommandMap({
  notify,
  live,
}: {
  notify: (message: string) => void;
  live?: Record<string, Partial<Seat>> | null;
}) {
  const [selected, setSelected] = useState<Seat | null>(null);
  const [statusFilter, setStatusFilter] = useState<SeatStatus | "all">("all");
  const [provinceFilter, setProvinceFilter] = useState("All provinces");
  const [query, setQuery] = useState("");
  const board = useMemo(() => {
    if (!live) return [] as Seat[];
    return Object.entries(live)
      .filter(([code]) => Boolean(code) && code !== "undefined")
      .map(([code, row], index) => ({
        id: index + 1,
        code,
        province: row.province || "—",
        district: row.district || "—",
        status: (row.status as SeatStatus) || "pending",
        reporting: row.reporting ?? 0,
        reported: row.reported ?? 0,
        total: row.total ?? 0,
        first: row.first || "No reported data",
        second: row.second || "—",
        margin: row.margin ?? 0,
        live: true,
        firstVotes: row.firstVotes,
        secondVotes: row.secondVotes,
      }));
  }, [live]);
  const filteredSeats = useMemo(
    () =>
      board.filter(
        (seat) =>
          (statusFilter === "all" || seat.status === statusFilter) &&
          (provinceFilter === "All provinces" || seat.province === provinceFilter) &&
          `${seat.code} ${seat.district} ${seat.province}`
            .toLowerCase()
            .includes(query.toLowerCase()),
      ),
    [board, statusFilter, provinceFilter, query],
  );

  return (
    <>
      <section className="panel seat-command-map">
        <div className="seat-map-head">
          <div>
            <span className="map-head-icon">
              <MapIcon name="map" />
            </span>
            <div>
              <h2>Authorized contest map</h2>
              <p>Seats in this view are contests your organization can see. Empty seats mean no authorized data, not zero votes.</p>
            </div>
          </div>
          <div className="seat-map-tools">
            <label>
              <MapIcon name="search" size={15} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search seat or district"
              />
            </label>
            <select
              value={provinceFilter}
              onChange={(event) => setProvinceFilter(event.target.value)}
            >
              <option>All provinces</option>
              {provinces.map(([province]) => (
                <option key={province}>{province}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="seat-map-summary">
          {(["leading", "trailing", "tied", "pending", "held"] as SeatStatus[]).map((status) => (
            <button
              className={`${status} ${statusFilter === status ? "active" : ""}`}
              onClick={() => setStatusFilter(statusFilter === status ? "all" : status)}
              key={status}
            >
              <i />
              <span>
                <strong>{board.filter((seat) => seat.status === status).length}</strong>
                {statusConfig[status].label}
              </span>
            </button>
          ))}
          <button
            className={`all-seats ${statusFilter === "all" ? "active" : ""}`}
            onClick={() => setStatusFilter("all")}
          >
            <strong>{board.length}</strong>
            <span>Authorized seats</span>
          </button>
        </div>
        <div className="seat-map-body">
          {!board.length && <p className="empty-search">No authorized contests to plot yet.</p>}
          <div className="seat-grid" aria-label="Authorized constituency status tiles">
            {board.map((seat) => {
              const visible = filteredSeats.some((item) => item.id === seat.id);
              return (
                <button
                  className={`seat-tile ${seat.status} ${visible ? "" : "dimmed"} ${seat.code === "NA-118" ? "featured" : ""}`}
                  onClick={() => setSelected(seat)}
                  title={`${seat.code} · ${statusConfig[seat.status].label} · ${seat.reporting}% reporting`}
                  key={seat.id}
                >
                  <strong>{seat.code}</strong>
                  <span>{statusConfig[seat.status].short}</span>
                  <small>{seat.reporting}%</small>
                </button>
              );
            })}
          </div>
          <aside className="seat-map-legend">
            <div className="legend-title">
              <h3>Map legend</h3>
              <span>Operational seat status</span>
            </div>
            {(Object.keys(statusConfig) as SeatStatus[]).map((status) => (
              <button onClick={() => setStatusFilter(status)} key={status}>
                <i className={status} />
                <span>
                  <strong>{statusConfig[status].label}</strong>
                  <small>
                    {status === "leading"
                      ? "Green · organization candidate is 1st"
                      : status === "trailing"
                        ? "Red · organization candidate is 2nd or lower"
                        : status === "tied"
                          ? "Amber · equal highest totals"
                          : status === "pending"
                            ? "Gray · qualifying result not received"
                            : "Purple · delayed, disputed, or held"}
                  </small>
                </span>
              </button>
            ))}
            <div className="tile-reading">
              <strong>How to read a tile</strong>
              <div className="seat-tile leading example">
                <strong>NA-118</strong>
                <span>1st</span>
                <small>70%</small>
              </div>
              <p>Seat code · current position · station reporting percentage</p>
            </div>
            <div className="map-disclaimer">
              <MapIcon name="warning" size={15} />
              <span>
                This is an operational seat matrix, not an official geographic boundary map. Use the
                province map below for geographic drill-down.
              </span>
            </div>
          </aside>
        </div>
      </section>
      {selected && <Drawer seat={selected} close={() => setSelected(null)} notify={notify} />}
    </>
  );
}
