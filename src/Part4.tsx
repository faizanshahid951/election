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

const permissionActions = [
  "View",
  "Create",
  "Assign",
  "Submit",
  "Review",
  "Approve",
  "Export",
  "Administer",
];
const roles = [
  ["Central Organization Admin", [1, 1, 1, 1, 1, 1, 1, 1]],
  ["Provincial / District Supervisor", [1, 1, 1, 1, 1, 0, 1, 0]],
  ["Candidate / Constituency Admin", [1, 1, 1, 1, 0, 0, 1, 0]],
  ["Team Coordinator", [1, 1, 1, 0, 0, 0, 0, 0]],
  ["Result Verifier", [1, 0, 0, 0, 1, 1, 0, 0]],
  ["Polling Agent", [1, 0, 0, 1, 0, 0, 0, 0]],
  ["Read-only Observer", [1, 0, 0, 0, 0, 0, 0, 0]],
] as const;

function SettingsView({ notify }: Pick<Props, "notify">) {
  const [section, setSection] = useState("Permissions");
  const [saved, setSaved] = useState(false);
  const sections = [
    ["Branding", "brand"],
    ["Election configuration", "settings"],
    ["Permissions", "shield"],
    ["Publication", "public"],
    ["Notifications", "bell"],
    ["Security & sessions", "key"],
    ["Data & retention", "database"],
    ["Authentication states", "lock"],
    ["Responsive & RTL", "globe"],
  ] as const;

  const save = () => {
    setSaved(true);
    notify(`${section} settings saved`);
    window.setTimeout(() => setSaved(false), 2000);
  };

  return (
    <>
      <Heading
        title="Settings, permissions & governance"
        description="Configure organization identity, role access, publication, security, retention, and localization."
        action={
          <button className="p4-primary" onClick={save}>
            <Icon name="check" />
            Save changes
          </button>
        }
      />
      <div className="settings-layout">
        <aside className="settings-nav">
          <div>
            <span>Organization settings</span>
            <strong>People’s Reform Alliance</strong>
            <small>General Election · Demo 2028</small>
          </div>
          <nav>
            {sections.map((item) => (
              <button
                className={section === item[0] ? "active" : ""}
                onClick={() => setSection(item[0])}
                key={item[0]}
              >
                <Icon name={item[1] as IconName} />
                {item[0]}
                <Icon name="arrow" size={14} />
              </button>
            ))}
          </nav>
        </aside>
        <section className="settings-content">
          {section === "Permissions" && <PermissionSettings notify={notify} />}
          {section === "Publication" && <PublicationSettings notify={notify} />}
          {section === "Notifications" && <NotificationSettings />}
          {section === "Security & sessions" && <SecuritySettings notify={notify} />}
          {section === "Data & retention" && <DataSettings />}
          {section === "Authentication states" && <AuthStates />}
          {section === "Responsive & RTL" && <RTLPreview />}
          {section === "Branding" && <BrandingSettings />}
          {section === "Election configuration" && <ElectionSettings />}
        </section>
      </div>
      {saved && (
        <div className="settings-saved">
          <Icon name="check" />
          Settings saved and audit entry created
        </div>
      )}
    </>
  );
}

function SettingHead({
  icon,
  title,
  description,
}: {
  icon: IconName;
  title: string;
  description: string;
}) {
  return (
    <header className="setting-head">
      <span>
        <Icon name={icon} />
      </span>
      <div>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
    </header>
  );
}

function PermissionSettings({ notify }: Pick<Props, "notify">) {
  const [scope, setScope] = useState("Organization roles");
  return (
    <>
      <SettingHead
        icon="shield"
        title="Role and permission matrix"
        description="Grant actions by role. Geographic and record scope restrictions apply in addition to these permissions."
      />
      <div className="setting-toolbar">
        <div className="settings-segment">
          {["Organization roles", "Custom roles", "Users"].map((item) => (
            <button
              className={scope === item ? "active" : ""}
              onClick={() => setScope(item)}
              key={item}
            >
              {item}
            </button>
          ))}
        </div>
        <button className="p4-secondary" onClick={() => notify("Custom role creator opened")}>
          Create custom role
        </button>
      </div>
      <div className="permission-warning">
        <Icon name="shield" />
        <div>
          <strong>Cross-organization access is explicitly permissioned and audited</strong>
          <span>No role below has implicit access to another organization’s records.</span>
        </div>
      </div>
      <div className="permission-wrap">
        <table className="permission-table">
          <thead>
            <tr>
              <th>Role</th>
              {permissionActions.map((action) => (
                <th key={action}>{action}</th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {roles.map((role) => (
              <tr key={role[0]}>
                <td>
                  <strong>{role[0]}</strong>
                  <small>
                    {role[0] === "Polling Agent"
                      ? "Assigned station / booth only"
                      : role[0] === "Read-only Observer"
                        ? "Explicitly shared records"
                        : "Authorized geographic scope"}
                  </small>
                </td>
                {role[1].map((enabled, index) => (
                  <td key={permissionActions[index]}>
                    <button
                      className={`permission-check ${enabled ? "enabled" : ""}`}
                      aria-label={`${role[0]} ${permissionActions[index]}`}
                    >
                      {enabled ? <Icon name="check" size={13} /> : "—"}
                    </button>
                  </td>
                ))}
                <td>
                  <button className="matrix-more">
                    <Icon name="more" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="separation-setting">
        <div>
          <Icon name="shield" />
          <span>
            <strong>Separation of duties</strong>Prevent users from approving their own submissions.
          </span>
        </div>
        <label className="switch">
          <input type="checkbox" defaultChecked />
          <i />
        </label>
      </div>
    </>
  );
}

function PublicationSettings({ notify }: Pick<Props, "notify">) {
  return (
    <>
      <SettingHead
        icon="public"
        title="Data publication rules"
        description="Control what can leave the internal operational platform and when it becomes visible."
      />
      <div className="publication-status">
        <span>
          <Icon name="lock" />
        </span>
        <div>
          <Badge tone="amber">Unpublished</Badge>
          <h3>Public results portal is not live</h3>
          <p>
            Only authorized administrators can publish. Internal agent, identity, evidence, and
            review data are always excluded.
          </p>
        </div>
        <button className="p4-primary" onClick={() => notify("Publication confirmation opened")}>
          Review & publish
        </button>
      </div>
      <div className="settings-card">
        <h3>Publication scope</h3>
        <p>Select the minimum result state allowed on the public portal.</p>
        {[
          [
            "Publish election overview",
            "Show reporting totals, assembly comparison, and published constituency count.",
            true,
          ],
          [
            "Publish provisional constituency results",
            "Clearly labeled as provisional and subject to correction.",
            true,
          ],
          [
            "Publish officially declared outcomes",
            "Only records marked from an authorized official source.",
            true,
          ],
          [
            "Publish station-level values",
            "Disabled for this organization’s public policy.",
            false,
          ],
          [
            "Publish correction history",
            "Show material public changes without internal notes or identities.",
            true,
          ],
        ].map((item) => (
          <div className="setting-row" key={item[0] as string}>
            <span>
              <strong>{item[0]}</strong>
              <small>{item[1]}</small>
            </span>
            <label className="switch">
              <input type="checkbox" defaultChecked={item[2] as boolean} />
              <i />
            </label>
          </div>
        ))}
      </div>
      <div className="settings-card privacy-exclusions">
        <h3>Always excluded from public views</h3>
        <div>
          {[
            "Agent identities",
            "Phone and email",
            "Identity documents",
            "Internal notes",
            "Operational incidents",
            "Private evidence",
            "Assignment history",
            "Reviewer identities",
          ].map((item) => (
            <span key={item}>
              <Icon name="lock" size={13} />
              {item}
            </span>
          ))}
        </div>
      </div>
      <div className="settings-card">
        <h3>Publication safeguards</h3>
        {[
          ["Minimum station reporting before constituency publication", "10%"],
          ["Required verification coverage", "No minimum · display exact coverage"],
          ["Public update delay", "5 minutes"],
          ["Correction labeling period", "24 hours"],
          ["Portal language", "English and Urdu"],
        ].map((item) => (
          <div className="setting-select-row" key={item[0]}>
            <span>{item[0]}</span>
            <button>
              {item[1]} <Icon name="arrow" size={13} />
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

function NotificationSettings() {
  const events = [
    "Appointment received",
    "Invitation accepted or declined",
    "Correction requested",
    "Result verified",
    "Conflicting submission",
    "Upload failed",
    "Missing expected report",
    "Access changed",
  ];
  return (
    <>
      <SettingHead
        icon="bell"
        title="Notification preferences"
        description="Configure in-app and supported delivery channels by event and role."
      />
      <div className="channel-status">
        {[
          ["In-app", "Connected", "green", "bell"],
          ["Email", "Connected", "green", "mail"],
          ["SMS", "Configurable", "amber", "phone"],
          ["WhatsApp / messaging", "Not connected", "gray", "message"],
        ].map((item) => (
          <div key={item[0]}>
            <span>
              <Icon name={(item[3] === "message" ? "mail" : item[3]) as IconName} />
            </span>
            <div>
              <strong>{item[0]}</strong>
              <small>{item[1]}</small>
            </div>
            <Badge tone={item[2] as "green" | "amber" | "gray"}>{item[1]}</Badge>
          </div>
        ))}
      </div>
      <div className="settings-card notification-matrix">
        <div className="notification-head">
          <h3>Central Organization Admin</h3>
          <div>
            <span>In-app</span>
            <span>Email</span>
            <span>SMS</span>
          </div>
        </div>
        {events.map((event, index) => (
          <div className="notification-row" key={event}>
            <span>{event}</span>
            <div>
              <input type="checkbox" defaultChecked />
              <input type="checkbox" defaultChecked={index < 5} />
              <input type="checkbox" defaultChecked={index === 2 || index === 4 || index === 5} />
            </div>
          </div>
        ))}
      </div>
      <div className="settings-card quiet-hours">
        <div>
          <h3>Quiet hours</h3>
          <p>High-priority operational alerts can bypass quiet hours.</p>
        </div>
        <label className="switch">
          <input type="checkbox" defaultChecked />
          <i />
        </label>
        <button>
          23:00 — 06:00 PKT <Icon name="arrow" size={13} />
        </button>
      </div>
    </>
  );
}

function SecuritySettings({ notify }: Pick<Props, "notify">) {
  return (
    <>
      <SettingHead
        icon="key"
        title="Security and active sessions"
        description="Manage authentication policies, second-factor requirements, and signed-in devices."
      />
      <div className="security-grid">
        {[
          [
            "Optional two-factor authentication",
            "Allow users to secure their accounts using a second factor.",
            true,
          ],
          [
            "Require 2FA for approving roles",
            "Mandatory for verifiers and organization administrators.",
            true,
          ],
          [
            "Invitation-only account creation",
            "New accounts must originate from an authorized invitation.",
            true,
          ],
          [
            "Block concurrent high-risk actions",
            "Require re-authentication for publication and permission changes.",
            true,
          ],
        ].map((item) => (
          <div className="security-policy" key={item[0] as string}>
            <span>
              <Icon name="shield" />
            </span>
            <div>
              <strong>{item[0]}</strong>
              <small>{item[1]}</small>
            </div>
            <label className="switch">
              <input type="checkbox" defaultChecked={item[2] as boolean} />
              <i />
            </label>
          </div>
        ))}
      </div>
      <div className="settings-card sessions">
        <div className="card-headline">
          <div>
            <h3>Active sessions</h3>
            <p>Sessions can be revoked without revealing credentials or access tokens.</p>
          </div>
          <button className="p4-secondary" onClick={() => notify("All other sessions revoked")}>
            Revoke all others
          </button>
        </div>
        {[
          ["Current session", "Chrome · Lahore, Pakistan", "Active now", "Current"],
          ["Mobile review", "Safari on iPhone · Lahore, Pakistan", "18 min ago", "Active"],
          ["Office workstation", "Edge · Islamabad, Pakistan", "2 days ago", "Expired"],
        ].map((session) => (
          <div className="session-row" key={session[0]}>
            <span className="session-icon">
              <Icon name={session[0] === "Mobile review" ? "phone" : "settings"} />
            </span>
            <div>
              <strong>{session[0]}</strong>
              <small>{session[1]}</small>
            </div>
            <span>{session[2]}</span>
            <Badge tone={session[3] === "Expired" ? "gray" : "green"}>{session[3]}</Badge>
            <button>
              <Icon name="more" />
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

function DataSettings() {
  return (
    <>
      <SettingHead
        icon="database"
        title="Data retention, archive & backup"
        description="Set lifecycle controls without silently deleting operational or audit history."
      />
      <div className="backup-status">
        <span>
          <Icon name="check" />
        </span>
        <div>
          <strong>Latest backup completed successfully</strong>
          <small>14 Aug 2028, 19:30 PKT · encrypted · integrity verified</small>
        </div>
        <Badge tone="green">Healthy</Badge>
      </div>
      <div className="settings-card">
        {[
          ["Operational result records", "7 years after election archive", "Required history"],
          ["Original evidence files", "7 years after election archive", "Restricted access"],
          ["Agent identity documents", "90 days after accreditation expiry", "Minimized"],
          ["Notification delivery logs", "180 days", "Metadata only"],
          ["Audit log", "Indefinite or statutory policy", "Immutable"],
        ].map((item) => (
          <div className="retention-row" key={item[0]}>
            <span>
              <strong>{item[0]}</strong>
              <small>{item[2]}</small>
            </span>
            <button>
              {item[1]} <Icon name="arrow" size={13} />
            </button>
          </div>
        ))}
      </div>
      <div className="archive-card">
        <span>
          <Icon name="archive" />
        </span>
        <div>
          <h3>Archive election</h3>
          <p>
            Archived elections become read-only. Publication can remain available under a preserved
            snapshot policy.
          </p>
        </div>
        <button>Review archive readiness</button>
      </div>
    </>
  );
}

function BrandingSettings() {
  return (
    <>
      <SettingHead
        icon="brand"
        title="Organization branding"
        description="The working product and organization identities remain editable."
      />
      <div className="branding-preview">
        <div className="brand-upload">
          <span>PR</span>
          <button>Replace logo</button>
          <small>PNG or SVG · max 2 MB</small>
        </div>
        <div className="branding-form">
          <label>
            <span>Product name</span>
            <input defaultValue="Election Command" />
          </label>
          <label>
            <span>Organization display name</span>
            <input defaultValue="People’s Reform Alliance" />
          </label>
          <label>
            <span>Short name</span>
            <input defaultValue="PRA" />
          </label>
          <label>
            <span>Support contact</span>
            <input defaultValue="operations@example.demo" />
          </label>
        </div>
      </div>
      <div className="settings-card color-settings">
        <h3>Brand colors</h3>
        <p>Party identity colors remain separate from workflow status colors.</p>
        <div>
          <label>
            <i style={{ background: "#0b8168" }} />
            <span>Primary brand</span>
            <input defaultValue="#0B8168" />
          </label>
          <label>
            <i style={{ background: "#8b4fb0" }} />
            <span>Party identity</span>
            <input defaultValue="#8B4FB0" />
          </label>
          <label>
            <i style={{ background: "#0b2733" }} />
            <span>Navigation</span>
            <input defaultValue="#0B2733" />
          </label>
        </div>
      </div>
    </>
  );
}

function ElectionSettings() {
  return (
    <>
      <SettingHead
        icon="settings"
        title="Election configuration"
        description="Versioned structural rules for assemblies, reporting, validation, and review."
      />
      <div className="config-version">
        <span>
          <Icon name="history" />
        </span>
        <div>
          <strong>Active configuration · Version 3.2</strong>
          <small>Published 13 Aug 2028, 18:05 PKT by Omar Hassan</small>
        </div>
        <button>View change history</button>
      </div>
      <div className="settings-card election-settings">
        {[
          ["Election timezone", "Asia/Karachi (PKT)"],
          ["Configured assembly types", "National Assembly, Provincial Assembly"],
          [
            "Station aggregation policy",
            "Accepted station aggregate overrides booth supporting detail",
          ],
          ["Result validation rules", "Candidate sum, evidence, duplicate and denominator checks"],
          ["Correction workflow", "Mandatory reason, versioning, downstream impact"],
          ["Reporting close", "Manual authorized control"],
        ].map((item) => (
          <div key={item[0]}>
            <span>{item[0]}</span>
            <button>
              {item[1]} <Icon name="arrow" size={13} />
            </button>
          </div>
        ))}
      </div>
      <div className="structural-warning">
        <Icon name="warning" />
        <div>
          <strong>Structural changes require confirmation</strong>
          <span>
            Changing constituency, station, or candidate structures after reporting begins creates a
            new configuration version and audit entry.
          </span>
        </div>
      </div>
    </>
  );
}

function AuthStates() {
  const [state, setState] = useState("Login");
  const states = [
    "Login",
    "Invitation",
    "Multiple roles",
    "2FA",
    "Session expired",
    "Access denied",
  ];
  return (
    <>
      <SettingHead
        icon="lock"
        title="Authentication and access states"
        description="Invitation-based onboarding, verification, role selection, and protected error states."
      />
      <div className="auth-state-tabs">
        {states.map((item) => (
          <button
            className={state === item ? "active" : ""}
            onClick={() => setState(item)}
            key={item}
          >
            {item}
          </button>
        ))}
      </div>
      <div className="auth-preview-stage">
        <div className="auth-card">
          <div className="auth-brand">
            <span>EC</span>
            <div>
              <strong>Election Command</strong>
              <small>Secure operations platform</small>
            </div>
          </div>
          {state === "Login" && (
            <>
              <div className="auth-copy">
                <h2>Welcome back</h2>
                <p>Sign in to your authorized organization and election scope.</p>
              </div>
              <label>
                <span>Email or phone</span>
                <input defaultValue="omar.hassan@example.demo" />
              </label>
              <label>
                <span>Password</span>
                <div className="password-field">
                  <input type="password" defaultValue="demopassword" />
                  <Icon name="eye" />
                </div>
              </label>
              <div className="auth-help">
                <label>
                  <input type="checkbox" />
                  Keep me signed in
                </label>
                <button>Forgot password?</button>
              </div>
              <button className="auth-primary">Sign in securely</button>
              <small className="auth-security">
                <Icon name="shield" size={13} />
                Protected by organization security policies
              </small>
            </>
          )}
          {state === "Invitation" && (
            <>
              <div className="auth-symbol green">
                <Icon name="mail" size={26} />
              </div>
              <div className="auth-copy centered">
                <Badge tone="green">Valid invitation</Badge>
                <h2>Join People’s Reform Alliance</h2>
                <p>Omar Hassan invited you as a Polling Agent for NA-118-042.</p>
              </div>
              <div className="invite-scope">
                <span>
                  Election<strong>General Election · Demo 2028</strong>
                </span>
                <span>
                  Role<strong>Primary polling agent</strong>
                </span>
                <span>
                  Scope<strong>NA-118-042 · Booth 2</strong>
                </span>
              </div>
              <button className="auth-primary">Activate account</button>
              <button className="auth-link">Decline invitation</button>
            </>
          )}
          {state === "Multiple roles" && (
            <>
              <div className="auth-copy">
                <h2>Choose your active role</h2>
                <p>Your navigation and accessible records will change with the selected role.</p>
              </div>
              <div className="role-options">
                <button className="selected">
                  <span>
                    <Icon name="shield" />
                  </span>
                  <div>
                    <strong>Central Organization Admin</strong>
                    <small>National scope · People’s Reform Alliance</small>
                  </div>
                  <i />
                </button>
                <button>
                  <span>
                    <Icon name="check" />
                  </span>
                  <div>
                    <strong>Result Verifier</strong>
                    <small>Assigned review items · Punjab</small>
                  </div>
                  <i />
                </button>
              </div>
              <button className="auth-primary">Continue with selected role</button>
            </>
          )}
          {state === "2FA" && (
            <>
              <div className="auth-symbol blue">
                <Icon name="key" size={26} />
              </div>
              <div className="auth-copy centered">
                <h2>Enter verification code</h2>
                <p>We sent a six-digit code to your verified phone ending in ••21.</p>
              </div>
              <div className="otp-inputs">
                {[3, 8, 1, 4, 9, 2].map((number, index) => (
                  <input value={number} readOnly key={index} />
                ))}
              </div>
              <button className="auth-primary">Verify and continue</button>
              <button className="auth-link">Resend code in 00:28</button>
            </>
          )}
          {state === "Session expired" && (
            <>
              <div className="auth-symbol amber">
                <Icon name="clock" size={26} />
              </div>
              <div className="auth-copy centered">
                <h2>Your session expired</h2>
                <p>
                  For your security, sign in again. Your unsaved local draft remains available on
                  this device.
                </p>
              </div>
              <button className="auth-primary">Sign in again</button>
              <button className="auth-link">Return to login</button>
            </>
          )}
          {state === "Access denied" && (
            <>
              <div className="auth-symbol red">
                <Icon name="lock" size={26} />
              </div>
              <div className="auth-copy centered">
                <h2>Access denied</h2>
                <p>
                  Your current role cannot view this record, or the record is outside your assigned
                  geographic scope.
                </p>
              </div>
              <div className="access-reference">
                <span>Reference</span>
                <strong>NA-121 / Result submission / View</strong>
              </div>
              <button className="auth-primary">Return to authorized workspace</button>
              <button className="auth-link">Request access review</button>
            </>
          )}
        </div>
        <div className="auth-state-notes">
          <h3>Designed states</h3>
          {[
            "Phone and email verification",
            "Forgot and reset password",
            "Optional two-factor authentication",
            "Invalid or expired invitation",
            "Multiple-role selection",
            "Session expiry with draft preservation",
            "Permission and scope denial",
            "No secrets or passwords exposed",
          ].map((item) => (
            <span key={item}>
              <Icon name="check" size={13} />
              {item}
            </span>
          ))}
        </div>
      </div>
    </>
  );
}

function RTLPreview() {
  const [preview, setPreview] = useState<"desktop" | "mobile">("desktop");
  return (
    <>
      <SettingHead
        icon="globe"
        title="Responsive and Urdu RTL previews"
        description="Complete right-to-left desktop and mobile examples using Asia/Karachi formatting."
      />
      <div className="rtl-toolbar">
        <div className="settings-segment">
          <button
            className={preview === "desktop" ? "active" : ""}
            onClick={() => setPreview("desktop")}
          >
            Desktop · 1440
          </button>
          <button
            className={preview === "mobile" ? "active" : ""}
            onClick={() => setPreview("mobile")}
          >
            Mobile · 390
          </button>
        </div>
        <Badge tone="green">Noto Sans Arabic</Badge>
      </div>
      <div className={`rtl-stage ${preview}`}>
        {preview === "desktop" ? <UrduDesktop /> : <UrduMobile />}
      </div>
      <div className="system-states-grid">
        {[
          ["Offline mode", "Changes saved locally", "amber"],
          ["Reconnecting", "Attempt 2 of 5", "blue"],
          ["Archived election", "Read-only period", "gray"],
          ["Concurrent edit", "Compare before refresh", "red"],
          ["No results", "Awaiting station reports", "gray"],
          ["Maintenance", "Expected return 22:30 PKT", "amber"],
        ].map((state) => (
          <div key={state[0]}>
            <span className={`state-icon ${state[2]}`}>
              <Icon
                name={
                  state[0] === "Offline mode"
                    ? "refresh"
                    : state[0] === "Concurrent edit"
                      ? "warning"
                      : "clock"
                }
              />
            </span>
            <div>
              <strong>{state[0]}</strong>
              <small>{state[1]}</small>
            </div>
            <Icon name="arrow" size={14} />
          </div>
        ))}
      </div>
    </>
  );
}

function UrduDesktop() {
  return (
    <div className="urdu-desktop" dir="rtl">
      <aside>
        <div className="urdu-brand">
          <span>EC</span>
          <strong>الیکشن کمانڈ</strong>
        </div>
        <nav>
          {[
            "مرکزی جائزہ",
            "انتخابات",
            "حلقے",
            "امیدوار",
            "پولنگ اسٹیشن",
            "ٹیم اور تقرریاں",
            "نتائج",
            "تصدیق",
            "رپورٹس",
          ].map((item, index) => (
            <span className={index === 0 ? "active" : ""} key={item}>
              <i />
              <b>{item}</b>
            </span>
          ))}
        </nav>
      </aside>
      <section>
        <header>
          <div className="urdu-user">
            <span>ع ح</span>
            <div>
              <strong>عمر حسن</strong>
              <small>مرکزی تنظیمی منتظم</small>
            </div>
          </div>
          <div className="urdu-live">
            <i />
            براہ راست · 19:58 PKT
          </div>
          <button>EN</button>
        </header>
        <main>
          <div className="urdu-demo">
            <Icon name="warning" />
            یہ ایک فرضی مظاہرے کا ماحول ہے۔ تمام نتائج غیر حقیقی ہیں۔
          </div>
          <div className="urdu-title">
            <span>الیکشن کمانڈ / جائزہ</span>
            <h2>مرکزی کمانڈ کا جائزہ</h2>
            <p>اپنے مجاز دائرہ کار میں نتائج، رپورٹنگ اور آپریشنل تیاری کی نگرانی کریں۔</p>
          </div>
          <div className="urdu-filters">
            <span>
              انتخاب<strong>عام انتخابات · ڈیمو 2028</strong>
            </span>
            <span>
              اسمبلی<strong>تمام اسمبلیاں</strong>
            </span>
            <span>
              صوبہ<strong>تمام صوبے</strong>
            </span>
          </div>
          <div className="urdu-kpis">
            {[
              ["200", "زیر نگرانی حلقے"],
              ["84", "عارضی برتری"],
              ["61", "پیچھے حلقے"],
              ["14", "سرکاری نتائج"],
            ].map((item) => (
              <div key={item[1]}>
                <strong>{item[0]}</strong>
                <span>{item[1]}</span>
                <small>آخری تازہ کاری 19:58 PKT</small>
              </div>
            ))}
          </div>
          <div className="urdu-panels">
            <section>
              <header>
                <h3>رپورٹنگ کی پیش رفت</h3>
                <span>2,553 / 3,667 اسٹیشن</span>
              </header>
              <div className="urdu-progress">
                <i style={{ width: "69.6%" }} />
              </div>
              <strong>69.6%</strong>
              <p>یہ پولنگ اسٹیشن رپورٹنگ ہے، ووٹوں کی گنتی کا فیصد نہیں۔</p>
            </section>
            <section>
              <header>
                <h3>توجہ طلب امور</h3>
              </header>
              {[
                ["18", "بغیر پرائمری ایجنٹ کے اسٹیشن"],
                ["12", "تصدیق کے منتظر نتائج"],
                ["4", "فعال تنازعات"],
              ].map((item) => (
                <div key={item[1]}>
                  <span>{item[1]}</span>
                  <strong>{item[0]}</strong>
                </div>
              ))}
            </section>
          </div>
        </main>
      </section>
    </div>
  );
}

function UrduMobile() {
  return (
    <div className="urdu-mobile" dir="rtl">
      <div className="urdu-phone-status">
        <span>19:58</span>
        <span>82% · PKT</span>
      </div>
      <div className="urdu-connection">
        <i />
        براہ راست · مکمل ہم آہنگ
      </div>
      <header>
        <span className="urdu-mobile-logo">EC</span>
        <strong>الیکشن کمانڈ</strong>
        <Icon name="bell" />
      </header>
      <main>
        <div className="urdu-mobile-greeting">
          <div>
            <span>شام بخیر</span>
            <h2>رابعہ نور</h2>
          </div>
          <b>ر ن</b>
        </div>
        <div className="urdu-mobile-election">
          <span>فعال انتخاب</span>
          <strong>عام انتخابات · ڈیمو 2028</strong>
          <small>فرضی مظاہرے کا ماحول</small>
        </div>
        <div className="urdu-assignment">
          <div>
            <Badge tone="green">تقرری قبول شدہ</Badge>
            <h3>NA-118-042 · بوتھ 2</h3>
            <p>سرکاری منظوری: زیر التوا</p>
          </div>
          <Icon name="arrow" />
        </div>
        <div className="urdu-station">
          <span>آپ کا فعال مقام</span>
          <h3>گورنمنٹ گرلز ہائی اسکول</h3>
          <p>ماڈل ٹاؤن، لاہور</p>
          <dl>
            <div>
              <dt>اسٹیشن</dt>
              <dd>NA-118-042</dd>
            </div>
            <div>
              <dt>بوتھ</dt>
              <dd>2 · خواتین</dd>
            </div>
          </dl>
        </div>
        <button className="urdu-submit">
          <Icon name="report" />
          اسٹیشن کا نتیجہ جمع کریں
        </button>
        <div className="urdu-task">
          <strong>آج کے کام</strong>
          {["مقام کی تصدیق مکمل", "تیاری کی فہرست مکمل", "نتیجہ اور ثبوت جمع کریں"].map(
            (item, index) => (
              <span key={item}>
                <i className={index < 2 ? "done" : ""}>
                  {index < 2 && <Icon name="check" size={11} />}
                </i>
                {item}
              </span>
            ),
          )}
        </div>
      </main>
      <nav>
        {[
          ["home", "ہوم"],
          ["public", "میرے اسٹیشن"],
          ["report", "جمع شدہ"],
          ["bell", "اطلاعات"],
          ["people", "پروفائل"],
        ].map((item, index) => (
          <span className={index === 0 ? "active" : ""} key={item[1]}>
            <Icon name={item[0] as IconName} />
            <small>{item[1]}</small>
          </span>
        ))}
      </nav>
    </div>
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
                  <td>{row.action}</td>
                  <td>
                    <span className="change-summary">
                      <ins>{row.metadata ? JSON.stringify(row.metadata).slice(0, 80) : "—"}</ins>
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
                  <dd>{selected.action}</dd>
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
                  <p>{selected.metadata ? JSON.stringify(selected.metadata) : "—"}</p>
                </div>
                <Icon name="arrow" />
                <div>
                  <span>New value</span>
                  <p>—</p>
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
      <p>Organization branding, publication, custom roles, and retention are not approved settings in this release. Signed-in context is shown below.</p>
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
