import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { SeatCommandMap } from "./SeatCommandMap";

type IconName = "activity" | "alert" | "arrow" | "clock" | "download" | "help" | "people" | "reports" | "search" | "verification";

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    activity: <path d="M3 12h3l2-7 4 14 2-7h7" />,
    alert: (
      <>
        <path d="M10.3 3.7 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4M12 17h.01" />
      </>
    ),
    arrow: <path d="m9 18 6-6-6-6" />,
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    download: <path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14" />,
    help: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M9.7 9a2.5 2.5 0 1 1 3.4 2.3c-.8.4-1.1.8-1.1 1.7M12 17h.01" />
      </>
    ),
    people: (
      <>
        <circle cx="8" cy="8" r="3" />
        <circle cx="17" cy="9" r="3" />
        <path d="M2 20a6 6 0 0 1 12 0M13 20a5 5 0 0 1 9 0" />
      </>
    ),
    reports: (
      <>
        <path d="M5 3h10l4 4v14H5V3Z" />
        <path d="M15 3v5h5M9 17v-4M12 17V9M15 17v-6" />
      </>
    ),
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4-4" />
      </>
    ),
    verification: (
      <>
        <path d="M12 3 4 6v6c0 5 3.4 8 8 9 4.6-1 8-4 8-9V6l-8-3Z" />
        <path d="m8.5 12 2.2 2.2 4.8-5" />
      </>
    ),
  };
  return (
    <svg aria-hidden="true" className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

function Progress({ value, tone = "green" }: { value: number; tone?: string }) {
  return (
    <div className="progress-track" aria-label={`${value}%`}>
      <span className={`progress-fill progress-${tone}`} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}

type ContestRow = {
  contestId?: string;
  contestTitle?: string;
  organizationStatus?: string;
  coveragePercent?: number;
  reportedStations?: number;
  expectedStations?: number;
  pendingStations?: number;
  evidenceAttached?: number;
  evidencePending?: number;
  margin?: number | null;
  lastUpdated?: string | null;
  candidates?: { candidateName?: string; partyName?: string; votes?: number | null }[];
  ownCandidate?: { candidateName?: string; partyName?: string; votes?: number | null };
  constituency?: { code?: string; name?: string; assembly?: string; district?: string; province?: string };
};

type OverviewLive = {
  kind?: string;
  label?: string;
  election?: { title?: string; status?: string; isSynthetic?: boolean } | null;
  kpis?: { label: string; value: string; helper: string; tone: string }[];
  contests?: ContestRow[];
  constituencies?: number;
  expectedStations?: number;
  reportedStations?: number;
  pendingStations?: number;
  leading?: number;
  trailing?: number;
  tied?: number;
  noResult?: number;
  evidencePending?: number;
  evidenceAttached?: number;
  coveragePercent?: number;
  organizationStatus?: string;
  activity?: { id: string; action: string; entityType: string; createdAt: string; user?: { fullName?: string } | null }[];
  attention?: { label: string; count: number; meta: string }[];
};

export function OverviewDashboard({
  live,
  liveError,
  role,
  onOpenReports,
  onOpenActivity,
}: {
  live: OverviewLive | null;
  liveError: string;
  role: string;
  onOpenReports: () => void;
  onOpenActivity: () => void;
}) {
  const [search, setSearch] = useState("");
  const contests = live?.contests || [];
  const isPlatform = live?.kind === "platform" || role === "SUPER_ADMIN";

  const liveMap = useMemo(() => {
    if (!contests.length) return null;
    return Object.fromEntries(
      contests.map((row) => {
        const ranked = [...(row.candidates || [])].sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1));
        const status =
          row.organizationStatus === "no_result"
            ? "pending"
            : row.organizationStatus === "leading"
              ? "leading"
              : row.organizationStatus === "trailing"
                ? "trailing"
                : row.organizationStatus === "tied"
                  ? "tied"
                  : "pending";
        return [
          row.constituency?.code || row.contestTitle || row.contestId,
          {
            status,
            reporting: row.coveragePercent || 0,
            reported: row.reportedStations || 0,
            total: row.expectedStations || 0,
            first: row.reportedStations ? ranked[0]?.candidateName || "—" : "No reported data",
            second: row.reportedStations ? ranked[1]?.candidateName || "—" : "—",
            margin: row.margin || 0,
            firstVotes: row.reportedStations ? `${ranked[0]?.votes ?? "—"} reported votes` : "No reported data",
            secondVotes: row.reportedStations ? `${ranked[1]?.votes ?? "—"} reported votes` : "No reported data",
            province: row.constituency?.province,
            district: row.constituency?.district,
          },
        ];
      }),
    );
  }, [contests]);

  const rows = useMemo(
    () =>
      contests
        .map((row) => {
          const ranked = [...(row.candidates || [])].sort((a, b) => (b.votes ?? -1) - (a.votes ?? -1));
          const own = row.ownCandidate || row.candidates?.[0];
          return {
            code: row.constituency?.code || row.contestTitle || row.contestId || "—",
            place: row.constituency?.name || "",
            assembly: row.constituency?.assembly || "",
            district: row.constituency?.district || "",
            candidate: own?.candidateName || "No organization candidate",
            party: own?.partyName || "",
            leader: row.reportedStations ? ranked[0]?.candidateName || "—" : "No reported data",
            own: row.reportedStations ? String(own?.votes ?? "—") : "—",
            margin: row.margin == null ? "—" : String(row.margin),
            report: `${row.reportedStations ?? 0} / ${row.expectedStations ?? 0}`,
            verified: `${row.evidenceAttached ?? 0} / ${row.reportedStations ?? 0}`,
            coverage: row.coveragePercent ?? 0,
            status: row.organizationStatus === "no_result" ? "No result" : row.organizationStatus || "—",
            tone:
              row.organizationStatus === "leading" ? "positive" : row.organizationStatus === "trailing" ? "negative" : "warning",
            updated: row.lastUpdated ? new Date(row.lastUpdated).toLocaleString() : "—",
          };
        })
        .filter((row) => `${row.code} ${row.place} ${row.candidate} ${row.district}`.toLowerCase().includes(search.toLowerCase())),
    [contests, search],
  );

  const kpiCards =
    live?.kpis ||
    (live
      ? [
          { label: "Constituencies in scope", value: String(live.constituencies ?? contests.length), helper: "Authorized contests only", tone: "neutral" },
          { label: "Expected stations", value: String(live.expectedStations ?? 0), helper: "Station links, not agent assignments", tone: "neutral" },
          { label: "Stations reported", value: String(live.reportedStations ?? 0), helper: "Latest accepted internal reports", tone: "positive" },
          { label: "Pending stations", value: String(live.pendingStations ?? 0), helper: "Missing results are not zero votes", tone: "warning" },
          { label: "Leading / tied", value: `${live.leading ?? 0} / ${live.tied ?? 0}`, helper: "Provisional, not official", tone: "info" },
          { label: "Evidence pending", value: String(live.evidencePending ?? 0), helper: "Does not change vote totals", tone: "warning" },
        ]
      : []);

  const reported = live?.reportedStations ?? 0;
  const expected = live?.expectedStations ?? 0;
  const coverage = expected ? Math.round((reported / expected) * 1000) / 10 : 0;
  const leading = live?.leading ?? 0;
  const trailing = live?.trailing ?? 0;
  const tied = live?.tied ?? 0;
  const none = live?.noResult ?? 0;
  const seatTotal = leading + trailing + tied + none || 1;

  return (
    <>
      <div className="demo-banner">
        <Icon name="alert" size={18} />
        <div>
          <strong>Internal operational view</strong>
          <span>
            {live?.label || "Internal provisional result. Not an official declaration."}
            {live?.election?.isSynthetic ? " Active election is labelled synthetic demonstration data." : ""}
          </span>
        </div>
      </div>

      <div className="page-heading">
        <div>
          <div className="breadcrumbs">
            <span>Election Command</span>
            <strong>Overview</strong>
          </div>
          <h1>{isPlatform ? "Platform overview" : "Central command overview"}</h1>
          <p>
            {isPlatform
              ? "Tenant and registry counts only. Party vote totals are not mixed across organizations."
              : "Monitor authorized reporting coverage. Figures come from PostgreSQL for your organization only."}
          </p>
        </div>
        <div className="heading-actions">
          <button className="button primary" onClick={onOpenReports}>
            <Icon name="reports" size={17} />
            Open report center
          </button>
        </div>
      </div>

      {liveError && (
        <p role="alert" className="empty-search">
          {liveError}
        </p>
      )}

      {!live && !liveError && <p className="empty-search">Loading authorized operational data…</p>}

      <section className="kpi-grid" aria-label="Election summary">
        {kpiCards.map((kpi) => (
          <article className={`kpi-card kpi-${kpi.tone}`} key={kpi.label}>
            <div className="kpi-top">
              <span>{kpi.label}</span>
            </div>
            <strong className="kpi-value">{kpi.value}</strong>
            <small>{kpi.helper}</small>
          </article>
        ))}
      </section>

      {!isPlatform && (
        <SeatCommandMap notify={() => undefined} live={liveMap} />
      )}

      <section className="dashboard-grid">
        <article className="panel reporting-panel">
          <div className="panel-header">
            <div>
              <h2>Reporting coverage</h2>
              <p>{isPlatform ? "Platform does not show cross-party vote shares" : "Station coverage in authorized contests"}</p>
            </div>
          </div>
          {isPlatform || !expected ? (
            <p className="empty-search">{isPlatform ? "Use Elections and Reports for registry detail. Party dashboards stay tenant-scoped." : "No station reports in scope yet."}</p>
          ) : (
            <>
              <div className="donut-block">
                <div className="donut" style={{ "--value": `${coverage}%` } as CSSProperties}>
                  <div>
                    <strong>{coverage}%</strong>
                    <span>reported</span>
                  </div>
                </div>
                <div className="donut-legend">
                  <div>
                    <span>
                      <i className="green" />
                      Reported stations
                    </span>
                    <strong>{reported}</strong>
                  </div>
                  <div>
                    <span>
                      <i className="gray" />
                      Awaiting reports
                    </span>
                    <strong>{Math.max(0, expected - reported)}</strong>
                  </div>
                </div>
              </div>
              <div className="coverage-row">
                <div>
                  <span>Evidence attached</span>
                  <strong>
                    {live?.evidenceAttached ?? 0} <small>/ {reported}</small>
                  </strong>
                </div>
                <Progress value={reported ? Math.round(((live?.evidenceAttached ?? 0) / reported) * 100) : 0} tone="teal" />
              </div>
            </>
          )}
        </article>

        {!isPlatform && (
          <article className="panel seat-panel">
            <div className="panel-header">
              <div>
                <h2>Seat status</h2>
                <p>Provisional position for this organization</p>
              </div>
            </div>
            <div className="seat-total">
              <span>{live?.constituencies ?? contests.length} authorized contests</span>
            </div>
            <div className="stacked-bar" aria-label="seat mix">
              <span className="lead" style={{ width: `${(leading / seatTotal) * 100}%` }} />
              <span className="trail" style={{ width: `${(trailing / seatTotal) * 100}%` }} />
              <span className="tie" style={{ width: `${(tied / seatTotal) * 100}%` }} />
              <span className="none" style={{ width: `${(none / seatTotal) * 100}%` }} />
            </div>
            <div className="seat-legend">
              <div>
                <span>
                  <i className="lead" />
                  Leading
                </span>
                <strong>{leading}</strong>
              </div>
              <div>
                <span>
                  <i className="trail" />
                  Trailing
                </span>
                <strong>{trailing}</strong>
              </div>
              <div>
                <span>
                  <i className="tie" />
                  Tied
                </span>
                <strong>{tied}</strong>
              </div>
              <div>
                <span>
                  <i className="none" />
                  No result
                </span>
                <strong>{none}</strong>
              </div>
            </div>
          </article>
        )}
      </section>

      <section className="lower-grid">
        <article className="panel attention-panel">
          <div className="panel-header">
            <div>
              <h2>Needs operational attention</h2>
              <p>Counts from PostgreSQL for this role</p>
            </div>
          </div>
          <div className="attention-list">
            {(live?.attention || []).map((item) => (
              <div key={item.label} className="attention-static">
                <span className="attention-copy">
                  <strong>{item.label}</strong>
                  <small>{item.meta}</small>
                </span>
                <b>{item.count}</b>
              </div>
            ))}
            {!live?.attention?.length && <p className="empty-search">No attention items.</p>}
          </div>
        </article>
        <article className="panel updates-panel">
          <div className="panel-header">
            <div>
              <h2>Recent updates</h2>
              <p>Authorized audit records</p>
            </div>
            <button className="text-button" onClick={onOpenActivity}>
              Activity log <Icon name="arrow" size={14} />
            </button>
          </div>
          <div className="feed">
            {(live?.activity || []).map((item) => (
              <div key={item.id}>
                <span className="feed-avatar">{(item.user?.fullName || "EC").slice(0, 2).toUpperCase()}</span>
                <span className="feed-copy">
                  <span>
                    <strong>{item.user?.fullName || "System"}</strong> {item.action.replace(/_/g, " ").toLowerCase()} · {item.entityType}
                  </span>
                  <small>
                    <Icon name="clock" size={12} />
                    {new Date(item.createdAt).toLocaleString()}
                  </small>
                </span>
              </div>
            ))}
            {!live?.activity?.length && <p className="empty-search">No audit events in scope.</p>}
          </div>
        </article>
      </section>

      {!isPlatform && (
        <section className="panel table-panel">
          <div className="panel-header table-heading">
            <div>
              <h2>Constituency overview</h2>
              <p>Latest accepted internal reports</p>
            </div>
            <label className="table-search">
              <Icon name="search" size={17} />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search constituencies" />
            </label>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Constituency</th>
                  <th>Organization candidate</th>
                  <th>Current leader</th>
                  <th className="numeric">Org. votes</th>
                  <th className="numeric">Margin</th>
                  <th>Reporting</th>
                  <th>Evidence</th>
                  <th>Status</th>
                  <th>Latest update</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.code}>
                    <td>
                      <strong>{row.code}</strong>
                      <span>
                        {row.place}
                        <small>
                          {row.assembly} · {row.district}
                        </small>
                      </span>
                    </td>
                    <td>
                      <strong>{row.candidate}</strong>
                      <small>{row.party}</small>
                    </td>
                    <td>{row.leader}</td>
                    <td className="numeric tabular">{row.own}</td>
                    <td className="numeric tabular">{row.margin}</td>
                    <td>
                      <strong>{row.report}</strong>
                      <Progress value={row.coverage} />
                    </td>
                    <td>{row.verified}</td>
                    <td>{row.status}</td>
                    <td>{row.updated}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && (
              <div className="empty-search">
                <strong>No authorized contest results</strong>
                <span>When stations report, rows appear here. Empty is not a zero-vote total.</span>
              </div>
            )}
          </div>
        </section>
      )}
    </>
  );
}
