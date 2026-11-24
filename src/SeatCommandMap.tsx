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

function buildSeats(): Seat[] {
  const statuses: SeatStatus[] = [
    ...Array(84).fill("leading"),
    ...Array(61).fill("trailing"),
    ...Array(9).fill("tied"),
    ...Array(32).fill("pending"),
    ...Array(14).fill("held"),
  ];
  const seats: Seat[] = [];
  let provinceIndex = 0;
  let provinceStart = 0;
  for (let index = 0; index < 200; index += 1) {
    while (index >= provinceStart + provinces[provinceIndex][1]) {
      provinceStart += provinces[provinceIndex][1];
      provinceIndex += 1;
    }
    const province = provinces[provinceIndex][0];
    const status = statuses[(index * 37) % 200];
    const total = 120 + ((index * 17) % 81);
    let reporting =
      status === "pending"
        ? (index * 7) % 24
        : status === "held"
          ? 38 + ((index * 11) % 27)
          : 58 + ((index * 13) % 43);
    if (index === 117) reporting = 70;
    const reported = Math.round((total * reporting) / 100);
    seats.push({
      id: index + 1,
      code:
        index < 80
          ? `NA-${index + 1}`
          : index < 140
            ? `PP-${index - 79}`
            : index < 175
              ? `PS-${index - 139}`
              : `PA-${index - 174}`,
      province,
      district: `${province} District ${((index - provinceStart) % 8) + 1}`,
      status,
      reporting,
      reported,
      total,
      first:
        status === "leading"
          ? "Organization candidate"
          : status === "pending"
            ? "No result"
            : "Leading opponent",
      second: status === "leading" ? "Nearest opponent" : "Organization candidate",
      margin: status === "tied" || status === "pending" ? 0 : 320 + ((index * 149) % 6240),
    });
  }
  seats[117] = {
    id: 118,
    code: "NA-118",
    province: "Punjab",
    district: "Lahore",
    status: "leading",
    reporting: 70,
    reported: 126,
    total: 180,
    first: "Amina Qureshi",
    second: "Hamid Mirza",
    margin: 2720,
  };
  const rebalanceSeat = seats.find((seat) => seat.id !== 118 && seat.status === "leading");
  if (rebalanceSeat) {
    rebalanceSeat.status = "trailing";
    rebalanceSeat.first = "Leading opponent";
    rebalanceSeat.second = "Organization candidate";
  }
  return seats;
}

const seats = buildSeats();

function MapIcon({
  name,
  size = 18,
}: {
  name:
    | "map"
    | "close"
    | "search"
    | "filter"
    | "phone"
    | "station"
    | "warning"
    | "check"
    | "arrow"
    | "eye";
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
    filter: <path d="M4 6h16M7 12h10M10 18h4" />,
    phone: <path d="M7 3h10v18H7V3ZM11 17h2" />,
    station: (
      <>
        <path d="M4 21V8l8-5 8 5v13M8 21v-5h8v5" />
        <path d="M8 10h.01M12 10h.01M16 10h.01" />
      </>
    ),
    warning: (
      <>
        <path d="m12 3 9 17H3L12 3Z" />
        <path d="M12 9v4M12 17h.01" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
    arrow: <path d="m9 18 6-6-6-6" />,
    eye: (
      <>
        <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
        <circle cx="12" cy="12" r="2.5" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

const stationDetails = [
  {
    code: "NA-118-001",
    name: "Government Model School",
    area: "Model Town Block A",
    status: "Verified",
    result: "Received 19:12",
    reason: "—",
    agent: "Rabia Noor",
    phone: "+92 300 555 4821",
    masked: "+92 300 ••• 4821",
  },
  {
    code: "NA-118-002",
    name: "Crescent Public School",
    area: "Faisal Town",
    status: "Under review",
    result: "Received 19:28",
    reason: "Evidence comparison in progress",
    agent: "Sana Aslam",
    phone: "+92 321 555 1164",
    masked: "+92 321 ••• 1164",
  },
  {
    code: "NA-118-003",
    name: "Community Centre Block H",
    area: "Garden Town",
    status: "Pending",
    result: "Not received",
    reason: "Agent invitation accepted; count document awaited",
    agent: "Ali Imran",
    phone: "+92 333 555 9072",
    masked: "+92 333 ••• 9072",
  },
  {
    code: "NA-118-004",
    name: "Municipal Primary School",
    area: "Kot Lakhpat",
    status: "Delayed",
    result: "41 min overdue",
    reason: "Agent device offline; encrypted draft confirmed",
    agent: "Adeel Raza",
    phone: "+92 300 555 0183",
    masked: "+92 300 ••• 0183",
  },
  {
    code: "NA-118-005",
    name: "Lahore Commerce College",
    area: "Township",
    status: "Held",
    result: "Result held",
    reason: "Conflicting documented report; verifier escalation open",
    agent: "Fahad Sheikh",
    phone: "+92 302 555 7719",
    masked: "+92 302 ••• 7719",
  },
  {
    code: "NA-118-006",
    name: "Women Community Hall",
    area: "Model Town Block C",
    status: "No agent",
    result: "Not received",
    reason: "Primary role vacant; coordinator dispatched",
    agent: "Unassigned",
    phone: "—",
    masked: "—",
  },
];

function Drawer({
  seat,
  close,
  notify,
}: {
  seat: Seat;
  close: () => void;
  notify: (message: string) => void;
}) {
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [stationFilter, setStationFilter] = useState("All");
  const isSample = seat.code === "NA-118";
  const displayedStations = isSample
    ? stationDetails.filter(
        (station) => stationFilter === "All" || station.status === stationFilter,
      )
    : stationDetails.slice(0, 4).map((station, index) => ({
        ...station,
        code: `${seat.code}-${String(index + 1).padStart(3, "0")}`,
        area: `${seat.district} · Area ${index + 1}`,
      }));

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
            <p>{seat.province} · General Election Demo 2028</p>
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
              {seat.status === "pending"
                ? "Awaiting qualifying results"
                : isSample
                  ? "52,480 votes"
                  : `${(43000 + seat.id * 83).toLocaleString()} votes`}
            </small>
          </div>
          <div>
            <span>2nd position</span>
            <strong>{seat.second}</strong>
            <small>
              {seat.status === "pending"
                ? "Not available"
                : isSample
                  ? "49,760 votes"
                  : `${(42000 + seat.id * 71).toLocaleString()} votes`}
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
            <span>Updated 19:58 PKT</span>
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
                Verified{" "}
                <b>
                  {Math.max(0, seat.reported - 14)} / {seat.total}
                </b>
              </span>
              <i>
                <em className="verified" style={{ width: `${Math.max(0, seat.reporting - 8)}%` }} />
              </i>
              <strong>{Math.max(0, seat.reporting - 8)}%</strong>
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
          <div className="station-panel-head">
            <div>
              <h3>Station status and missing-result reasons</h3>
              <p>Click any station to continue investigation or contact its assigned agent.</p>
            </div>
            <label>
              <MapIcon name="search" size={15} />
              <input placeholder="Search station or agent" />
            </label>
          </div>
          <div className="station-filter-chips">
            {["All", "Pending", "Delayed", "Held", "No agent"].map((filter) => (
              <button
                className={stationFilter === filter ? "active" : ""}
                onClick={() => setStationFilter(filter)}
                key={filter}
              >
                {filter}
                {filter !== "All" && (
                  <b>{stationDetails.filter((station) => station.status === filter).length}</b>
                )}
              </button>
            ))}
          </div>
          <div className="seat-station-list">
            {displayedStations.map((station) => (
              <article
                key={station.code}
                className={`station-state-${station.status.toLowerCase().replace(" ", "-")}`}
              >
                <div className="station-main">
                  <span className="station-state-icon">
                    {station.status === "Verified" ? (
                      <MapIcon name="check" size={14} />
                    ) : (
                      <MapIcon
                        name={station.status === "Under review" ? "eye" : "warning"}
                        size={14}
                      />
                    )}
                  </span>
                  <div>
                    <strong>
                      {station.code} · {station.name}
                    </strong>
                    <small>{station.area}</small>
                  </div>
                  <span
                    className={`station-status-label ${station.status.toLowerCase().replace(" ", "-")}`}
                  >
                    {station.status}
                  </span>
                </div>
                <div className="station-result-reason">
                  <span>
                    <small>Result status</small>
                    <strong>{station.result}</strong>
                  </span>
                  <span>
                    <small>Why pending / delayed</small>
                    <strong>{station.reason}</strong>
                  </span>
                </div>
                <div className="station-agent-row">
                  <span className="agent-initial">
                    {station.agent === "Unassigned"
                      ? "—"
                      : station.agent
                          .split(" ")
                          .map((word) => word[0])
                          .join("")}
                  </span>
                  <div>
                    <small>Assigned agent · {station.area}</small>
                    <strong>{station.agent}</strong>
                    <span>{revealed[station.code] ? station.phone : station.masked}</span>
                  </div>
                  {station.phone !== "—" && (
                    <button
                      onClick={() =>
                        setRevealed((current) => ({
                          ...current,
                          [station.code]: !current[station.code],
                        }))
                      }
                    >
                      <MapIcon name={revealed[station.code] ? "eye" : "phone"} size={14} />
                      {revealed[station.code] ? "Hide number" : "Show number"}
                    </button>
                  )}
                  <button
                    className="contact-agent"
                    onClick={() => notify(`${station.agent} contact panel opened`)}
                  >
                    Contact
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
        <footer>
          <button onClick={() => notify(`${seat.code} missing coverage report opened`)}>
            Investigate missing coverage
          </button>
          <button onClick={() => notify(`${seat.code} full constituency workspace opened`)}>
            Open full constituency <MapIcon name="arrow" size={15} />
          </button>
        </footer>
      </aside>
    </div>
  );
}

export function SeatCommandMap({ notify }: { notify: (message: string) => void }) {
  const [selected, setSelected] = useState<Seat | null>(null);
  const [statusFilter, setStatusFilter] = useState<SeatStatus | "all">("all");
  const [provinceFilter, setProvinceFilter] = useState("All provinces");
  const [query, setQuery] = useState("");
  const filteredSeats = useMemo(
    () =>
      seats.filter(
        (seat) =>
          (statusFilter === "all" || seat.status === statusFilter) &&
          (provinceFilter === "All provinces" || seat.province === provinceFilter) &&
          `${seat.code} ${seat.district} ${seat.province}`
            .toLowerCase()
            .includes(query.toLowerCase()),
      ),
    [statusFilter, provinceFilter, query],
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
              <h2>200-seat election command map</h2>
              <p>
                Click any seat to inspect ranking, reporting coverage, polling stations, agents, and
                delay reasons.
              </p>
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
          {(
            [
              ["leading", 84],
              ["trailing", 61],
              ["tied", 9],
              ["pending", 32],
              ["held", 14],
            ] as [SeatStatus, number][]
          ).map(([status, count]) => (
            <button
              className={`${status} ${statusFilter === status ? "active" : ""}`}
              onClick={() => setStatusFilter(statusFilter === status ? "all" : status)}
              key={status}
            >
              <i />
              <span>
                <strong>{count}</strong>
                {statusConfig[status].label}
              </span>
            </button>
          ))}
          <button
            className={`all-seats ${statusFilter === "all" ? "active" : ""}`}
            onClick={() => setStatusFilter("all")}
          >
            <strong>200</strong>
            <span>All seats</span>
          </button>
        </div>
        <div className="seat-map-body">
          <div className="seat-grid" aria-label="200 constituency status tiles">
            {seats.map((seat) => {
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
