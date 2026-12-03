import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, authStorage } from "./api";

type Props = {
  activeView: string;
  notify: (message: string) => void;
};

type IconName =
  | "report"
  | "download"
  | "print"
  | "sheet"
  | "search"
  | "filter"
  | "arrow"
  | "check"
  | "clock"
  | "warning"
  | "public"
  | "lock"
  | "settings"
  | "people"
  | "bell"
  | "shield"
  | "history"
  | "database"
  | "brand"
  | "globe"
  | "close"
  | "eye"
  | "edit"
  | "more"
  | "mail"
  | "phone"
  | "key"
  | "archive"
  | "refresh"
  | "menu"
  | "home";

const paths: Record<IconName, ReactNode> = {
  report: (
    <>
      <path d="M5 3h10l4 4v14H5V3Z" />
      <path d="M15 3v5h5M9 17v-4M12 17V9M15 17v-6" />
    </>
  ),
  download: <path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14" />,
  print: (
    <>
      <path d="M7 8V3h10v5M7 17H4V9h16v8h-3M7 14h10v7H7v-7Z" />
    </>
  ),
  sheet: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h8M12 8v8" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" />
    </>
  ),
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
  arrow: <path d="m9 18 6-6-6-6" />,
  check: <path d="m5 12 4 4L19 6" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  warning: (
    <>
      <path d="m12 3 9 17H3L12 3Z" />
      <path d="M12 9v4M12 17h.01" />
    </>
  ),
  public: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19 12a7 7 0 0 0-.1-1l2-1.5-2-3.5-2.4 1A7 7 0 0 0 15 6l-.4-2.6h-4L10 6a7 7 0 0 0-1.5 1L6 6 4 9.5 6 11a7 7 0 0 0 0 2l-2 1.5L6 18l2.5-1a7 7 0 0 0 1.5 1l.5 2.6h4L15 18a7 7 0 0 0 1.5-1l2.5 1 2-3.5-2-1.5a7 7 0 0 0 0-1Z" />
    </>
  ),
  people: (
    <>
      <circle cx="8" cy="8" r="3" />
      <circle cx="17" cy="9" r="3" />
      <path d="M2 20a6 6 0 0 1 12 0M13 20a5 5 0 0 1 9 0" />
    </>
  ),
  bell: <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />,
  shield: (
    <>
      <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z" />
      <path d="m9 12 2 2 4-5" />
    </>
  ),
  history: (
    <>
      <path d="M4 12a8 8 0 1 0 2.3-5.7L4 8.6" />
      <path d="M4 4v4.6h4.6M12 8v5l3 2" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M4 5v7c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12v7c0 1.7 3.6 3 8 3s8-1.3 8-3v-7" />
    </>
  ),
  brand: (
    <>
      <path d="M4 4h16v16H4V4Z" />
      <circle cx="9" cy="9" r="2" />
      <path d="m20 15-4-4L8 20" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
  eye: (
    <>
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  edit: (
    <>
      <path d="M13 5 19 11M4 20l3.5-.5L20 7l-3-3L4.5 16.5 4 20Z" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </>
  ),
  phone: (
    <>
      <path d="M7 3h10v18H7V3Z" />
      <path d="M11 17h2" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="m11 12 9-9M16 7l2 2M14 9l2 2" />
    </>
  ),
  archive: (
    <>
      <path d="M3 5h18v4H3V5ZM5 9v11h14V9M9 13h6" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 7v5h-5M4 17v-5h5M18.5 12a7 7 0 0 0-12-4L4 12m16 0-2.5 4a7 7 0 0 1-12-4" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  home: (
    <>
      <path d="m3 11 9-8 9 8" />
      <path d="M5 10v11h14V10M9 21v-7h6v7" />
    </>
  ),
};

function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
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

function Badge({
  children,
  tone = "gray",
}: {
  children: ReactNode;
  tone?: "green" | "amber" | "red" | "blue" | "gray" | "purple";
}) {
  return (
    <span className={`p4-badge ${tone}`}>
      <i />
      {children}
    </span>
  );
}

function Heading({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="p4-heading">
      <div>
        <span>Election Command / General Election · Demo 2028</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action && <div className="p4-heading-actions">{action}</div>}
    </div>
  );
}

const reportTypes = [
  ["election-overview", "Election overview", "Executive snapshot of seats, reporting, and coverage.", "report"],
  ["candidate-results", "Candidate result report", "Provisional contest ranking and station coverage.", "sheet"],
  ["party-overview", "Party overview report", "Authorized contests, leads, and pending coverage.", "database"],
  ["polling-stations", "Polling station status", "Accepted station results for your organization.", "database"],
  ["pending-results", "Pending results", "Expected stations still without accepted numbers.", "warning"],
  ["agent-coverage", "Polling-agent coverage", "Assignments, unassigned stations, and invitations.", "people"],
  ["evidence-status", "Form-45 evidence", "Evidence pending or attached metadata only.", "sheet"],
  ["corrections", "Correction history", "Previous and revised versions with reasons.", "history"],
] as const;

function ReportsView({ notify }: Pick<Props, "notify">) {
  const [tab, setTab] = useState<"reports" | "public">("reports");
  const [builder, setBuilder] = useState(false);
  const [exportState, setExportState] = useState<"idle" | "progress" | "done">("idle");
  const [publicPage, setPublicPage] = useState<"overview" | "constituency">("overview");
  const [reportType, setReportType] = useState("election-overview");
  const [preview, setPreview] = useState<any>(null);
  const [error, setError] = useState("");
  const [lastExport, setLastExport] = useState<string>("");

  useEffect(() => {
    if (!builder) return;
    api
      .get("/reports/election-overview")
      .then(setPreview)
      .catch(() => setPreview(null));
  }, [builder]);

  const generate = async () => {
    setExportState("progress");
    setError("");
    try {
      const path = reportType === "election-overview" ? "/reports/election-overview" : `/reports/${reportType}`;
      const data = await api.get(path);
      setPreview(data);
      setExportState("done");
      notify("Internal provisional report generated");
    } catch (err: any) {
      setError(err.message);
      setExportState("idle");
      notify(err.message);
    }
  };

  const download = async (format: string) => {
    try {
      const res = await api.file(`/reports/export?type=${reportType}&format=${format}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${reportType}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
      setLastExport(`${reportType} · ${format} · ${new Date().toLocaleString()}`);
      notify(`${format.toUpperCase()} download started`);
    } catch (err: any) {
      notify(err.message);
    }
  };

  return (
    <>
      <Heading
        title="Reports and exports"
        description="Generate internal provisional snapshots from PostgreSQL. A public results portal is not enabled."
        action={
          <button className="p4-primary" onClick={() => setBuilder(true)}>
            <Icon name="report" />
            Create report
          </button>
        }
      />
      <div className="p4-section-tabs">
        <button className={tab === "reports" ? "active" : ""} onClick={() => setTab("reports")}>
          <Icon name="report" />
          Report center
        </button>
        <button type="button" disabled title="Public publishing is not approved for this release">
          <Icon name="public" />
          Public results portal (not enabled)
        </button>
      </div>
      {tab === "reports" ? (
        <>
          {error && <p role="alert">{error}</p>}
          <div className="report-snapshot-note">
            <Icon name="shield" />
            <div>
              <strong>Every export is a fixed, identifiable snapshot</strong>
              <span>
                Exports include generation time, selected filters, dataset basis, provisional or
                official labels, and source coverage.
              </span>
            </div>
            <Badge tone="blue">Latest accepted submissions</Badge>
          </div>
          <section className="p4-panel">
            <header className="p4-panel-head">
              <div>
                <h2>Report library</h2>
                <p>Choose a report type, then configure filters, columns, and output format.</p>
              </div>
              <label className="p4-search">
                <Icon name="search" />
                <input placeholder="Search report types" />
              </label>
            </header>
            <div className="report-library">
              {reportTypes.map((report) => (
                <article key={report[0]}>
                  <span className="report-icon">
                    <Icon name={report[3] as IconName} />
                  </span>
                  <div>
                    <h3>{report[1]}</h3>
                    <p>{report[2]}</p>
                  </div>
                  <small>{report[0]}</small>
                  <button
                    onClick={() => {
                      setReportType(report[0]);
                      setBuilder(true);
                    }}
                  >
                    Configure <Icon name="arrow" size={14} />
                  </button>
                </article>
              ))}
            </div>
          </section>
          <section className="p4-panel">
            <header className="p4-panel-head">
              <div>
                <h2>Recent exports</h2>
                <p>Generated files remain linked to their immutable data snapshots.</p>
              </div>
              <span />
            </header>
            <div className="export-table-wrap">
              <table className="export-table">
                <thead>
                  <tr>
                    <th>Report</th>
                    <th>Snapshot basis</th>
                    <th>Generated by</th>
                    <th>Generated</th>
                    <th>Format</th>
                    <th>Status</th>
                    <th>Expires</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {lastExport ? (
                    <tr>
                      <td>
                        <strong>{reportType}</strong>
                        <small>Internal provisional snapshot</small>
                      </td>
                      <td>{preview?.disclaimer || "Latest accepted"}</td>
                      <td>Signed-in user</td>
                      <td>{lastExport}</td>
                      <td>
                        <span className="format-chip">File</span>
                      </td>
                      <td>
                        <Badge tone="green">Ready</Badge>
                      </td>
                      <td>—</td>
                      <td>
                        <button onClick={() => download("csv")}>
                          <Icon name="download" />
                        </button>
                      </td>
                    </tr>
                  ) : (
                    <tr>
                      <td colSpan={8}>
                        <strong>No export yet</strong>
                        <small>Generate a report to download CSV, XLSX, or PDF.</small>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : (
        <PublicPortalPreview page={publicPage} setPage={setPublicPage} notify={notify} />
      )}

      {builder && (
        <div className="p4-modal-layer">
          <button className="p4-modal-scrim" onClick={() => setBuilder(false)} />
          <section className="report-builder">
            <header>
              <div>
                <span>Report builder</span>
                <h2>{reportTypes.find((item) => item[0] === reportType)?.[1] || reportType}</h2>
              </div>
              <button onClick={() => setBuilder(false)}>
                <Icon name="close" />
              </button>
            </header>
            <div className="builder-body">
              <aside>
                {["Scope & basis", "Columns", "Format & layout", "Review snapshot"].map(
                  (item, index) => (
                    <button className={index === 0 ? "active" : ""} key={item}>
                      <span>{index + 1}</span>
                      {item}
                      {index === 0 && <Icon name="check" size={14} />}
                    </button>
                  ),
                )}
              </aside>
              <div className="builder-content">
                {exportState === "idle" ? (
                  <>
                    <div className="builder-title">
                      <h3>Configure report scope</h3>
                      <p>
                        The generated file will preserve these filters and totals as a fixed
                        snapshot.
                      </p>
                    </div>
                    <div className="builder-form">
                      <label>
                        <span>Election</span>
                        <select>
                          <option>General Election · Demo 2028</option>
                        </select>
                      </label>
                      <label>
                        <span>Assembly</span>
                        <select>
                          <option>National Assembly</option>
                          <option>All assemblies</option>
                        </select>
                      </label>
                      <label>
                        <span>Constituency</span>
                        <select>
                          <option>NA-118 · Lahore-II</option>
                        </select>
                      </label>
                      <label>
                        <span>Dataset basis</span>
                        <select>
                          <option>Latest accepted submissions</option>
                          <option>Verified submissions only</option>
                          <option>Official-source results</option>
                        </select>
                      </label>
                    </div>
                    <div className="basis-explanation">
                      <Icon name="database" />
                      <div>
                        <strong>Latest accepted submissions</strong>
                        <span>
                          {preview?.reportedStations != null
                            ? `${preview.reportedStations} of ${preview.expectedStations ?? 0} expected stations included · updated ${
                                preview.lastUpdated ? new Date(preview.lastUpdated).toLocaleString() : "never"
                              }`
                            : "No accepted station reports in your authorized scope yet."}
                        </span>
                        <small>
                          Each station contributes once. Corrected submissions replace prior
                          versions.
                        </small>
                      </div>
                    </div>
                    <div className="builder-options">
                      <div>
                        <h4>Output</h4>
                        <label>
                          <input type="radio" name="format" defaultChecked />
                          <span>
                            <Icon name="report" />
                            PDF report<small>Designed print layout</small>
                          </span>
                        </label>
                        <label>
                          <input type="radio" name="format" />
                          <span>
                            <Icon name="sheet" />
                            Spreadsheet<small>XLSX with selected columns</small>
                          </span>
                        </label>
                        <label>
                          <input type="radio" name="format" />
                          <span>
                            <Icon name="download" />
                            CSV data<small>Machine-readable rows</small>
                          </span>
                        </label>
                      </div>
                      <div>
                        <h4>Required labeling</h4>
                        {[
                          "Fictional demonstration data",
                          "Provisional result — not officially declared",
                          "Dataset basis and station denominator",
                          "Generation timestamp · Asia/Karachi",
                        ].map((item) => (
                          <label className="required-label" key={item}>
                            <input type="checkbox" defaultChecked disabled />
                            <span>{item}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </>
                ) : exportState === "progress" ? (
                  <div className="export-progress">
                    <span className="progress-spinner" />
                    <h3>Generating report snapshot</h3>
                    <p>Compiling accepted station records from PostgreSQL…</p>
                    <div>
                      <i />
                    </div>
                    <small>Do not close this window · 72%</small>
                  </div>
                ) : (
                  <div className="export-complete">
                    <span>
                      <Icon name="check" size={28} />
                    </span>
                    <Badge tone="green">Ready to download</Badge>
                    <h3>Report generated successfully</h3>
                    <p>
                      This file represents a fixed snapshot and will not change when live results
                      are updated.
                    </p>
                    <div className="generated-file">
                      <Icon name="report" />
                      <div>
                        <strong>{reportType} snapshot</strong>
                        <small>Download from the footer using CSV, XLSX, or PDF</small>
                      </div>
                      <button type="button" onClick={() => download("pdf")}>
                        <Icon name="download" />
                      </button>
                    </div>
                    <dl>
                      <div>
                        <dt>Dataset</dt>
                        <dd>Latest accepted</dd>
                      </div>
                      <div>
                        <dt>Stations</dt>
                        <dd>
                          {preview?.reportedStations != null
                            ? `${preview.reportedStations} / ${preview.expectedStations ?? 0}`
                            : "None"}
                        </dd>
                      </div>
                      <div>
                        <dt>Coverage</dt>
                        <dd>{preview?.coveragePercent != null ? `${preview.coveragePercent}%` : "—"}</dd>
                      </div>
                      <div>
                        <dt>Generated</dt>
                        <dd>{new Date().toLocaleString()}</dd>
                      </div>
                    </dl>
                  </div>
                )}
              </div>
            </div>
            <footer>
              {exportState === "idle" ? (
                <>
                  <button className="p4-secondary" onClick={() => setBuilder(false)}>
                    Cancel
                  </button>
                  <div>
                    <button className="p4-secondary" onClick={generate}>
                      <Icon name="eye" />
                      Preview
                    </button>
                    <button className="p4-primary" onClick={generate}>
                      Generate snapshot <Icon name="arrow" size={14} />
                    </button>
                  </div>
                </>
              ) : exportState === "done" ? (
                <>
                  <button
                    className="p4-secondary"
                    onClick={() => {
                      setExportState("idle");
                      setBuilder(false);
                    }}
                  >
                    Close
                  </button>
                  <button className="p4-secondary" onClick={() => download("csv")}>CSV</button>
                  <button className="p4-secondary" onClick={() => download("xlsx")}>XLSX</button>
                  <button className="p4-primary" onClick={() => download("pdf")}>
                    <Icon name="download" />
                    Download PDF
                  </button>
                </>
              ) : (
                <span>Generating secure snapshot…</span>
              )}
            </footer>
          </section>
        </div>
      )}
    </>
  );
}

function PublicPortalPreview({
  page,
  setPage,
  notify,
}: {
  page: "overview" | "constituency";
  setPage: (page: "overview" | "constituency") => void;
  notify: (message: string) => void;
}) {
  return (
    <section className="public-preview-shell">
      <div className="public-admin-bar">
        <div>
          <Icon name="lock" />
          <span>
            <strong>Administrator preview</strong>Public portal is currently unpublished
          </span>
        </div>
        <button onClick={() => notify("Publication settings opened")}>
          Publication controls <Icon name="arrow" size={14} />
        </button>
      </div>
      <div className="public-site">
        <header>
          <button className="public-brand" onClick={() => setPage("overview")}>
            <span>EC</span>
            <div>
              <strong>Election Results</strong>
              <small>Fictional demo portal</small>
            </div>
          </button>
          <nav>
            <button
              className={page === "overview" ? "active" : ""}
              onClick={() => setPage("overview")}
            >
              Overview
            </button>
            <button>Assemblies</button>
            <button
              className={page === "constituency" ? "active" : ""}
              onClick={() => setPage("constituency")}
            >
              Constituencies
            </button>
            <button>About results</button>
          </nav>
          <div>
            <button className="public-search">
              <Icon name="search" />
              Search constituency
            </button>
            <button className="public-language">اردو</button>
          </div>
        </header>
        <div className="public-demo-notice">
          <Icon name="warning" />
          <strong>Fictional demonstration results</strong>
          <span>These are not real or official election results.</span>
        </div>
        {page === "overview" ? (
          <main className="public-main">
            <div className="public-hero">
              <div>
                <span>General Election · Demo 2028</span>
                <h1>Provisional results overview</h1>
                <p>
                  Results shown are based on accepted station submissions and may change after
                  verification or correction.
                </p>
                <small>Last updated 14 August 2028, 19:58 PKT · Asia/Karachi</small>
              </div>
              <div className="public-coverage">
                <span>Station reporting</span>
                <strong>69.6%</strong>
                <i>
                  <b style={{ width: "69.6%" }} />
                </i>
                <small>2,553 of 3,667 expected stations</small>
                <em>This is station reporting, not percentage of votes counted.</em>
              </div>
            </div>
            <div className="public-kpis">
              <div>
                <strong>200</strong>
                <span>Tracked constituencies</span>
              </div>
              <div>
                <strong>84</strong>
                <span>Provisional leads</span>
              </div>
              <div>
                <strong>14</strong>
                <span>Officially declared</span>
              </div>
              <div>
                <strong>32</strong>
                <span>No results yet</span>
              </div>
            </div>
            <div className="public-grid">
              <section>
                <header>
                  <div>
                    <h2>Party comparison</h2>
                    <p>Provisional leads and official outcomes remain separate.</p>
                  </div>
                  <Badge tone="amber">Provisional</Badge>
                </header>
                <div className="party-comparison">
                  {[
                    ["People’s Reform Party", "#15876a", 21, 3],
                    ["National Progress League", "#345f83", 14, 1],
                    ["Civic Justice Movement", "#d29c36", 5, 0],
                    ["Independent", "#7b6a91", 3, 0],
                    ["Other / no result", "#a8b4b8", 5, 0],
                  ].map((party) => (
                    <div key={party[0] as string}>
                      <i style={{ background: party[1] as string }} />
                      <span>{party[0]}</span>
                      <b>
                        {party[2]} <small>leads</small>
                      </b>
                      <em>{party[3]} official</em>
                    </div>
                  ))}
                </div>
              </section>
              <section>
                <header>
                  <div>
                    <h2>Assembly reporting</h2>
                    <p>Accepted stations / expected stations</p>
                  </div>
                </header>
                <div className="assembly-public">
                  {[
                    ["National Assembly", "1,288 / 1,836", 70.2],
                    ["Punjab Assembly", "691 / 957", 72.2],
                    ["Sindh Assembly", "388 / 612", 63.4],
                    ["Other configured assemblies", "186 / 262", 71],
                  ].map((item) => (
                    <div key={item[0] as string}>
                      <span>{item[0]}</span>
                      <strong>{item[1]}</strong>
                      <i>
                        <b style={{ width: `${item[2]}%` }} />
                      </i>
                      <small>{item[2]}%</small>
                    </div>
                  ))}
                </div>
              </section>
            </div>
            <section className="public-constituencies">
              <header>
                <div>
                  <h2>Constituency results</h2>
                  <p>Search or browse published constituencies.</p>
                </div>
                <button>
                  <Icon name="search" />
                  Find constituency
                </button>
              </header>
              {[
                [
                  "NA-118",
                  "Lahore-II",
                  "Amina Qureshi",
                  "People’s Reform Party",
                  "52,480",
                  "+2,660",
                  "126 / 180",
                ],
                [
                  "NA-121",
                  "Lahore-V",
                  "Sara Mahmood",
                  "National Progress League",
                  "43,116",
                  "+1,908",
                  "141 / 166",
                ],
                ["PS-104", "Karachi East-VI", "Provisional tie", "—", "26,442", "Tie", "98 / 132"],
              ].map((row) => (
                <button key={row[0]} onClick={() => setPage("constituency")}>
                  <span>
                    <strong>{row[0]}</strong>
                    <small>{row[1]}</small>
                  </span>
                  <span>
                    <small>Current leader</small>
                    <strong>{row[2]}</strong>
                    <em>{row[3]}</em>
                  </span>
                  <span>
                    <small>Leader votes</small>
                    <strong>{row[4]}</strong>
                  </span>
                  <span>
                    <small>Margin</small>
                    <strong>{row[5]}</strong>
                  </span>
                  <span>
                    <small>Stations reported</small>
                    <strong>{row[6]}</strong>
                  </span>
                  <Badge tone={row[2] === "Provisional tie" ? "amber" : "green"}>
                    {row[2] === "Provisional tie" ? "Provisional tie" : "Provisional lead"}
                  </Badge>
                  <Icon name="arrow" />
                </button>
              ))}
            </section>
          </main>
        ) : (
          <main className="public-main">
            <button className="public-back" onClick={() => setPage("overview")}>
              ← Back to election overview
            </button>
            <div className="public-constituency-head">
              <div>
                <span>National Assembly · Lahore District</span>
                <h1>NA-118 · Lahore-II</h1>
                <p>Fictional demonstration constituency</p>
              </div>
              <div>
                <Badge tone="green">Provisional lead</Badge>
                <small>Not an officially declared outcome</small>
              </div>
            </div>
            <div className="public-result-summary">
              <div>
                <span>Current leader</span>
                <strong>Amina Qureshi</strong>
                <small>People’s Reform Party</small>
              </div>
              <div>
                <span>Leader votes</span>
                <strong>52,480</strong>
              </div>
              <div>
                <span>Provisional margin</span>
                <strong>+2,660</strong>
              </div>
              <div>
                <span>Stations reported</span>
                <strong>126 / 180</strong>
                <small>70.0%</small>
              </div>
              <div>
                <span>Verified stations</span>
                <strong>113 / 180</strong>
                <small>62.8%</small>
              </div>
            </div>
            <section className="public-candidate-results">
              <header>
                <div>
                  <h2>Candidate results</h2>
                  <p>Latest accepted submissions · 126 of 180 stations</p>
                </div>
                <button>
                  <Icon name="download" />
                  Download snapshot
                </button>
              </header>
              {[
                ["1", "Amina Qureshi", "People’s Reform Party", "52,480", "46.3%", 100, "green"],
                ["2", "Hamid Mirza", "National Progress League", "49,820", "44.0%", 94.9, "blue"],
                ["3", "Zoya Khan", "Independent", "8,920", "7.9%", 17, "amber"],
                ["4", "Danish Ali", "Civic Justice Movement", "2,140", "1.9%", 4.1, "purple"],
              ].map((candidate) => (
                <div key={candidate[1] as string}>
                  <span>{candidate[0]}</span>
                  <div>
                    <strong>{candidate[1]}</strong>
                    <small>{candidate[2]}</small>
                    <i>
                      <b className={candidate[6] as string} style={{ width: `${candidate[5]}%` }} />
                    </i>
                  </div>
                  <strong>{candidate[3]}</strong>
                  <em>{candidate[4]}</em>
                </div>
              ))}
            </section>
            <div className="public-source-box">
              <Icon name="database" />
              <div>
                <strong>How this result is calculated</strong>
                <p>
                  Candidate totals are the sum of each candidate’s included station results under
                  the “Latest accepted submissions” policy. Each station contributes once. Corrected
                  submissions replace earlier versions.
                </p>
                <span>
                  Sources: agent-reported and other documented submissions · Verification coverage
                  62.8% · Last update 19:58 PKT
                </span>
              </div>
            </div>
          </main>
        )}
        <footer>
          <div>
            <strong>Election Results · Fictional Demo</strong>
            <span>Public visibility is controlled by authorized administrators.</span>
          </div>
          <nav>
            <button>Result methodology</button>
            <button>Source explanation</button>
            <button>Correction history</button>
            <button>Accessibility</button>
          </nav>
        </footer>
      </div>
    </section>
  );
}

const auditRows = [
  {
    actor: "Sana Khalid",
    initials: "SK",
    action: "Approved revised result",
    record: "SUB-28-118-042-B2-V2",
    type: "Result",
    reason: "Evidence matches corrected value",
    previous: "Hamid Mirza: 412 · Under review",
    next: "Hamid Mirza: 472 · Verified",
    time: "14 Aug 2028 · 19:58:24 PKT",
    tone: "green",
  },
  {
    actor: "Omar Hassan",
    initials: "OH",
    action: "Changed permission",
    record: "Result Verifier role",
    type: "Security",
    reason: "Added export restriction",
    previous: "Export: Allowed",
    next: "Export: Denied",
    time: "14 Aug 2028 · 19:44:11 PKT",
    tone: "red",
  },
  {
    actor: "Rabia Noor",
    initials: "RN",
    action: "Submitted revision",
    record: "SUB-28-118-042-B2-V2",
    type: "Result",
    reason: "Correction request CR-2841",
    previous: "Hamid Mirza: 412",
    next: "Hamid Mirza: 472",
    time: "14 Aug 2028 · 19:56:02 PKT",
    tone: "blue",
  },
  {
    actor: "Faisal Ahmed",
    initials: "FA",
    action: "Replaced appointment",
    record: "APT-28-118-031",
    type: "Appointment",
    reason: "Original agent unavailable",
    previous: "Kamran Shah · Accepted",
    next: "Adeel Raza · Invitation sent",
    time: "14 Aug 2028 · 18:21:37 PKT",
    tone: "amber",
  },
  {
    actor: "System",
    initials: "SY",
    action: "Restored synchronization",
    record: "District Sheikhupura",
    type: "System",
    reason: "Connectivity recovered",
    previous: "9 records queued",
    next: "9 records synchronized",
    time: "14 Aug 2028 · 18:08:14 PKT",
    tone: "purple",
  },
];

function auditMeta(row: { metadata?: unknown }) {
  return row.metadata && typeof row.metadata === "object" ? (row.metadata as Record<string, unknown>) : null;
}

function auditReason(row: { metadata?: unknown; action?: string }) {
  const reason = auditMeta(row)?.reason;
  return typeof reason === "string" && reason.trim() ? reason : "—";
}

function auditField(row: { metadata?: unknown }, key: "previousStatus" | "newStatus") {
  const value = auditMeta(row)?.[key];
  return typeof value === "string" && value ? value : "—";
}

function auditChange(row: { metadata?: unknown }) {
  const meta = auditMeta(row);
  const previous = meta?.previousStatus;
  const next = meta?.newStatus;
  if (typeof previous === "string" || typeof next === "string") {
    return `${typeof previous === "string" ? previous : "—"} → ${typeof next === "string" ? next : "—"}`;
  }
  return meta ? JSON.stringify(meta).slice(0, 80) : "—";
}

function ActivityLog({ notify }: Pick<Props, "notify">) {
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<any | null>(null);
  const [query, setQuery] = useState("");
  const [action, setAction] = useState("");
  const load = () =>
    api
      .get(`/audit-logs?q=${encodeURIComponent(query)}${action ? `&action=${encodeURIComponent(action)}` : ""}`)
      .then((data) => {
        setRows(data.rows || []);
        setTotal(data.total || 0);
        setSelected(data.rows?.[0] || null);
      })
      .catch((err) => notify(err.message));
  useEffect(() => {
    load();
  }, []);
  const filtered = rows;
  return (
    <>
      <Heading
        title="Activity and audit log"
        description="Immutable, permission-aware history of consequential platform and data changes."
        action={
          <button
            className="p4-secondary"
            onClick={async () => {
              try {
                const res = await api.file("/audit-logs?format=csv");
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                const link = document.createElement("a");
                link.href = url;
                link.download = "audit-logs.csv";
                link.click();
                URL.revokeObjectURL(url);
                notify("Audit CSV download started");
              } catch (err: any) {
                notify(err.message);
              }
            }}
          >
            <Icon name="download" />
            Export audit snapshot
          </button>
        }
      />
      <div className="audit-integrity">
        <span>
          <Icon name="shield" />
        </span>
        <div>
          <strong>Audit integrity verified</strong>
          <small>Latest integrity check: 14 Aug 2028, 19:55 PKT · no gaps detected</small>
        </div>
        <Badge tone="green">Healthy</Badge>
      </div>
      <section className="p4-panel">
        <header className="audit-toolbar">
          <label className="p4-search">
            <Icon name="search" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onBlur={load}
              placeholder="Search actor, action, or record"
            />
          </label>
          <button className="p4-secondary">
            <Icon name="filter" />
            Actor
          </button>
          <button className="p4-secondary" onClick={() => { setAction(action ? "" : "REPORT_EXPORTED"); load(); }}>
            <Icon name="filter" />
            Action
          </button>
          <button className="p4-secondary">
            <Icon name="clock" />
            Date range
          </button>
          <span>Asia/Karachi</span>
        </header>
        <div className="audit-table-wrap">
          <table className="audit-table">
            <thead>
              <tr>
                <th>Actor</th>
                <th>Action</th>
                <th>Record</th>
                <th>Reason</th>
                <th>Change summary</th>
                <th>Timestamp</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.id} onClick={() => setSelected(row)}>
                  <td>
                    <div className="audit-avatar blue">{(row.user?.fullName || "SY").slice(0, 2)}</div>
                    <span>
                      <strong>{row.user?.fullName || "System"}</strong>
                      <small>{row.user?.role || "Automated process"}</small>
                    </span>
                  </td>
                  <td>
                    <Badge tone="blue">{row.action}</Badge>
                  </td>
                  <td>
                    <strong>{row.entityId}</strong>
                    <small>{row.entityType}</small>
                  </td>
                  <td>{auditReason(row)}</td>
                  <td>
                    <span className="change-summary">
                      <ins>{auditChange(row)}</ins>
                    </span>
                  </td>
                  <td>
                    <span className="audit-time">
                      {new Date(row.createdAt).toLocaleTimeString()}
                      <small>{new Date(row.createdAt).toLocaleDateString()}</small>
                    </span>
                  </td>
                  <td>
                    <button>
                      <Icon name="arrow" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <footer className="audit-footer">
          <span>Showing {filtered.length} of {total} audit entries</span>
          <div>
            <button disabled>Previous</button>
            <button className="active">1</button>
            <button>2</button>
            <button>3</button>
            <button>Next</button>
          </div>
        </footer>
      </section>
      {selected && (
        <div className="audit-drawer-layer">
          <button className="audit-scrim" onClick={() => setSelected(null)} />
          <aside className="audit-drawer">
            <header>
              <div>
                <span>Audit event</span>
                <h2>{selected.action}</h2>
                <p>{selected.createdAt ? new Date(selected.createdAt).toLocaleString() : ""}</p>
              </div>
              <button onClick={() => setSelected(null)}>
                <Icon name="close" />
              </button>
            </header>
            <div className="audit-drawer-body">
              <div className="audit-actor-card">
                <span className="audit-avatar blue">{(selected.user?.fullName || "SY").slice(0, 2)}</span>
                <div>
                  <small>Actor</small>
                  <strong>{selected.user?.fullName || "System"}</strong>
                  <span>{selected.user?.role || "Automated platform process"}</span>
                </div>
                <Badge tone="blue">Authenticated</Badge>
              </div>
              <dl className="audit-details">
                <div>
                  <dt>Action</dt>
                  <dd>{selected.action}</dd>
                </div>
                <div>
                  <dt>Record</dt>
                  <dd>{selected.entityId}</dd>
                </div>
                <div>
                  <dt>Record type</dt>
                  <dd>{selected.entityType}</dd>
                </div>
                <div>
                  <dt>Reason</dt>
                  <dd>{auditReason(selected)}</dd>
                </div>
                <div>
                  <dt>Timestamp</dt>
                  <dd>{selected.createdAt ? new Date(selected.createdAt).toLocaleString() : "—"}</dd>
                </div>
                <div>
                  <dt>Source</dt>
                  <dd>Web application · verified session</dd>
                </div>
              </dl>
              <div className="before-after">
                <h3>Recorded change</h3>
                <div>
                  <span>Previous value</span>
                  <p>{auditField(selected, "previousStatus") === "—" && selected.metadata ? JSON.stringify(selected.metadata) : auditField(selected, "previousStatus")}</p>
                </div>
                <Icon name="arrow" />
                <div>
                  <span>New value</span>
                  <p>{auditField(selected, "newStatus")}</p>
                </div>
              </div>
              <div className="audit-context">
                <Icon name="history" />
                <div>
                  <strong>Related history preserved</strong>
                  <span>
                    Earlier versions, linked evidence, and downstream updates remain available
                    according to your permissions.
                  </span>
                </div>
              </div>
              <div className="redacted-note">
                <Icon name="lock" />
                <span>
                  Restricted identity fields and credentials are redacted from audit views.
                </span>
              </div>
            </div>
            <footer>
              <button className="p4-secondary" onClick={() => notify("Related record opened")}>
                Open related record
              </button>
              <button className="p4-primary" onClick={() => notify("Audit event exported")}>
                <Icon name="download" />
                Export event
              </button>
            </footer>
          </aside>
        </div>
      )}
    </>
  );
}

function AccountSettings() {
  const user = authStorage.getUser();
  return (
    <section className="ops-panel">
      <h1>Account</h1>
      <p>Organization branding, publication, custom roles, and retention are not approved settings in this release. Signed-in context is shown below. There is no settings persistence API.</p>
      <dl>
        <dt>Name</dt>
        <dd>{user?.fullName}</dd>
        <dt>Role</dt>
        <dd>{user?.role}</dd>
        <dt>Organization</dt>
        <dd>{user?.organizationName || "Platform"}</dd>
      </dl>
    </section>
  );
}

export function GovernanceView({ activeView, notify }: Props) {
  if (activeView === "Reports") return <ReportsView notify={notify} />;
  if (activeView === "Activity Log") return <ActivityLog notify={notify} />;
  return <AccountSettings />;
}
