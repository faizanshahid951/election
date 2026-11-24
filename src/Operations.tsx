import { lazy, Suspense, useMemo, useState, type ReactNode } from "react";

const WorkflowView = lazy(() =>
  import("./Part3").then((module) => ({ default: module.WorkflowView })),
);
const GovernanceView = lazy(() =>
  import("./Part4").then((module) => ({ default: module.GovernanceView })),
);

type OperationsProps = {
  activeView: string;
  onNavigate: (view: string) => void;
  notify: (message: string) => void;
};

type BadgeTone = "green" | "amber" | "red" | "blue" | "gray" | "purple";

const stations = [
  {
    code: "NA-118-042",
    name: "Government Girls High School, Model Town",
    area: "Model Town · Lahore",
    voters: "1,284",
    booths: 3,
    primary: "Rabia Noor",
    backup: "Usman Tariq",
    appointment: "Accepted",
    accreditation: "Pending",
    reporting: "Corrected",
    verification: "Verified",
    last: "19:42 PKT",
  },
  {
    code: "NA-118-067",
    name: "Crescent Public School",
    area: "Faisal Town · Lahore",
    voters: "1,106",
    booths: 2,
    primary: "Sana Aslam",
    backup: "—",
    appointment: "Accepted",
    accreditation: "Confirmed",
    reporting: "Submitted",
    verification: "Under review",
    last: "19:38 PKT",
  },
  {
    code: "NA-118-088",
    name: "Community Centre Block H",
    area: "Garden Town · Lahore",
    voters: "978",
    booths: 2,
    primary: "Ali Imran",
    backup: "Hiba Javed",
    appointment: "Invitation sent",
    accreditation: "Not recorded",
    reporting: "Not received",
    verification: "—",
    last: "18:55 PKT",
  },
  {
    code: "NA-118-103",
    name: "Municipal Primary School",
    area: "Kot Lakhpat · Lahore",
    voters: "1,342",
    booths: 3,
    primary: "Unassigned",
    backup: "Unassigned",
    appointment: "Vacant",
    accreditation: "Not recorded",
    reporting: "Not received",
    verification: "—",
    last: "No activity",
  },
  {
    code: "NA-118-121",
    name: "Lahore Commerce College",
    area: "Township · Lahore",
    voters: "1,226",
    booths: 3,
    primary: "Fahad Sheikh",
    backup: "Mehwish Ali",
    appointment: "Accepted",
    accreditation: "Rejected",
    reporting: "Disputed",
    verification: "Disputed",
    last: "19:18 PKT",
  },
];

const people = [
  {
    name: "Rabia Noor",
    initials: "RN",
    id: "TM-2048",
    phone: "+92 300 ••• 4821",
    role: "Primary polling agent",
    station: "NA-118-042",
    appointment: "Accepted",
    accreditation: "Pending",
    account: "Active",
  },
  {
    name: "Sana Aslam",
    initials: "SA",
    id: "TM-2071",
    phone: "+92 321 ••• 1164",
    role: "Primary polling agent",
    station: "NA-118-067",
    appointment: "Accepted",
    accreditation: "Confirmed",
    account: "Active",
  },
  {
    name: "Ali Imran",
    initials: "AI",
    id: "TM-2119",
    phone: "+92 333 ••• 9072",
    role: "Primary polling agent",
    station: "NA-118-088",
    appointment: "Invitation sent",
    accreditation: "Not recorded",
    account: "Invited",
  },
  {
    name: "Hiba Javed",
    initials: "HJ",
    id: "TM-2162",
    phone: "+92 302 ••• 4388",
    role: "Backup polling agent",
    station: "NA-118-088",
    appointment: "Nominated",
    accreditation: "Not recorded",
    account: "Pending",
  },
];

const candidates = [
  {
    name: "Amina Qureshi",
    initials: "AQ",
    party: "People’s Reform Party",
    symbol: "Kite",
    constituency: "NA-118 · Lahore-II",
    assembly: "National Assembly",
    votes: "52,480",
    status: "Provisional lead",
    tone: "green" as BadgeTone,
  },
  {
    name: "Hamza Siddiqui",
    initials: "HS",
    party: "People’s Reform Party",
    symbol: "Lantern",
    constituency: "NA-121 · Lahore-V",
    assembly: "National Assembly",
    votes: "41,208",
    status: "Currently trailing",
    tone: "red" as BadgeTone,
  },
  {
    name: "Mariam Talpur",
    initials: "MT",
    party: "People’s Reform Party",
    symbol: "Kite",
    constituency: "PS-104 · Karachi East-VI",
    assembly: "Sindh Assembly",
    votes: "26,442",
    status: "Provisional tie",
    tone: "amber" as BadgeTone,
  },
  {
    name: "Farah Naveed",
    initials: "FN",
    party: "People’s Reform Party",
    symbol: "Book",
    constituency: "NA-53 · Islamabad-II",
    assembly: "National Assembly",
    votes: "—",
    status: "No result",
    tone: "gray" as BadgeTone,
  },
];

function Glyph({
  name,
  size = 18,
}: {
  name:
    | "plus"
    | "search"
    | "filter"
    | "arrow"
    | "check"
    | "warning"
    | "station"
    | "user"
    | "calendar"
    | "more"
    | "close"
    | "mail"
    | "shield"
    | "file";
  size?: number;
}) {
  const paths: Record<string, ReactNode> = {
    plus: <path d="M12 5v14M5 12h14" />,
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4-4" />
      </>
    ),
    filter: <path d="M4 6h16M7 12h10M10 18h4" />,
    arrow: <path d="m9 18 6-6-6-6" />,
    check: <path d="m5 12 4 4L19 6" />,
    warning: (
      <>
        <path d="m12 3 9 17H3L12 3Z" />
        <path d="M12 9v4M12 17h.01" />
      </>
    ),
    station: (
      <>
        <path d="M4 21V8l8-5 8 5v13M8 21v-5h8v5" />
        <path d="M8 10h.01M12 10h.01M16 10h.01" />
      </>
    ),
    user: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21a8 8 0 0 1 16 0" />
      </>
    ),
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M8 3v4M16 3v4M3 10h18" />
      </>
    ),
    more: (
      <>
        <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
        <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
        <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
      </>
    ),
    close: <path d="m6 6 12 12M18 6 6 18" />,
    mail: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m3 7 9 6 9-6" />
      </>
    ),
    shield: (
      <>
        <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z" />
        <path d="m9 12 2 2 4-5" />
      </>
    ),
    file: (
      <>
        <path d="M5 3h10l4 4v14H5V3Z" />
        <path d="M15 3v5h5M9 13h6M9 17h5" />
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

function Badge({ children, tone = "gray" }: { children: ReactNode; tone?: BadgeTone }) {
  return (
    <span className={`ops-badge ${tone}`}>
      <i />
      {children}
    </span>
  );
}

function toneFor(value: string): BadgeTone {
  if (["Accepted", "Confirmed", "Verified", "Corrected", "Active"].includes(value)) return "green";
  if (["Pending", "Invitation sent", "Nominated", "Under review", "Invited"].includes(value))
    return "amber";
  if (["Rejected", "Disputed", "Vacant"].includes(value)) return "red";
  if (["Submitted"].includes(value)) return "blue";
  return "gray";
}

function PageTitle({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="ops-page-title">
      <div>
        <div className="ops-breadcrumbs">Election Command / {eyebrow}</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions && <div className="ops-title-actions">{actions}</div>}
    </div>
  );
}

function OperationsFilter() {
  return (
    <div className="ops-context-bar">
      <div>
        <span>Election</span>
        <strong>General Election · Demo 2028</strong>
      </div>
      <div>
        <span>Constituency</span>
        <strong>NA-118 · Lahore-II</strong>
      </div>
      <div>
        <span>Active scope</span>
        <strong>National · Authorized records</strong>
      </div>
      <Badge tone="blue">Fictional demo</Badge>
    </div>
  );
}

function ElectionRegistry({ notify }: Pick<OperationsProps, "notify">) {
  return (
    <>
      <PageTitle
        eyebrow="Elections"
        title="Election registry"
        description="Configure election structures, reference sources, reporting rules, and lifecycle."
        actions={
          <>
            <button className="button secondary" onClick={() => notify("Import history opened")}>
              Import history
            </button>
            <button className="button primary" onClick={() => notify("New election setup opened")}>
              <Glyph name="plus" /> New election
            </button>
          </>
        }
      />
      <OperationsFilter />
      <div className="ops-stat-grid four">
        {[
          ["4", "Total elections", "Across all lifecycle states"],
          ["1", "Active election", "Reporting is currently open"],
          ["2", "Configured assemblies", "National and provincial"],
          ["6", "Reference sources", "All sources versioned"],
        ].map((item) => (
          <div className="ops-stat" key={item[1]}>
            <strong>{item[0]}</strong>
            <span>{item[1]}</span>
            <small>{item[2]}</small>
          </div>
        ))}
      </div>
      <section className="ops-panel">
        <div className="ops-panel-head">
          <div>
            <h2>Configured elections</h2>
            <p>Structural changes are versioned and audit logged.</p>
          </div>
          <div className="ops-search">
            <Glyph name="search" />
            <input placeholder="Search elections" />
          </div>
        </div>
        <div className="election-cards">
          <article className="election-card featured">
            <div className="election-card-top">
              <div className="election-symbol">
                <Glyph name="calendar" size={22} />
              </div>
              <Badge tone="green">Active</Badge>
            </div>
            <span className="fictional-label">Fictional demonstration election</span>
            <h3>Pakistan General Election · Demo 2028</h3>
            <p>National Assembly and configured Provincial Assembly contests.</p>
            <dl>
              <div>
                <dt>Election date</dt>
                <dd>14 August 2028</dd>
              </div>
              <div>
                <dt>Timezone</dt>
                <dd>Asia/Karachi</dd>
              </div>
              <div>
                <dt>Constituencies</dt>
                <dd>200 tracked</dd>
              </div>
              <div>
                <dt>Configuration</dt>
                <dd>Version 3.2</dd>
              </div>
            </dl>
            <div className="election-card-footer">
              <span>Reporting open · Last change by Omar Hassan</span>
              <button onClick={() => notify("Election configuration opened")}>
                Manage election <Glyph name="arrow" size={15} />
              </button>
            </div>
          </article>
          <article className="election-card">
            <div className="election-card-top">
              <div className="election-symbol muted">
                <Glyph name="calendar" size={22} />
              </div>
              <Badge tone="blue">Upcoming</Badge>
            </div>
            <h3>Local Council Pilot · Demo 2029</h3>
            <p>Configurable future election type with district and council structures.</p>
            <dl>
              <div>
                <dt>Election date</dt>
                <dd>Not scheduled</dd>
              </div>
              <div>
                <dt>Setup progress</dt>
                <dd>5 of 8 steps</dd>
              </div>
            </dl>
            <div className="mini-progress">
              <span style={{ width: "62.5%" }} />
            </div>
            <div className="election-card-footer">
              <span>Draft configuration</span>
              <button onClick={() => notify("Setup wizard resumed")}>
                Continue setup <Glyph name="arrow" size={15} />
              </button>
            </div>
          </article>
        </div>
      </section>
      <section className="ops-panel">
        <div className="ops-panel-head">
          <div>
            <h2>Configuration sources</h2>
            <p>Reference data provenance and latest successful imports.</p>
          </div>
          <button className="button secondary" onClick={() => notify("CSV import wizard opened")}>
            Import reference data
          </button>
        </div>
        <div className="source-list">
          {[
            [
              "Constituencies",
              "constituencies_demo_v3.csv",
              "200 records",
              "14 Aug 2028 · 09:14 PKT",
            ],
            [
              "Polling stations",
              "stations_na_pa_demo_v5.csv",
              "3,667 records",
              "14 Aug 2028 · 09:32 PKT",
            ],
            [
              "Candidates",
              "candidate_register_demo_v2.csv",
              "192 records",
              "13 Aug 2028 · 18:05 PKT",
            ],
          ].map((source) => (
            <div key={source[0]}>
              <span className="source-icon">
                <Glyph name="file" />
              </span>
              <div>
                <strong>{source[0]}</strong>
                <small>{source[1]}</small>
              </div>
              <span>{source[2]}</span>
              <span>{source[3]}</span>
              <Badge tone="green">Validated</Badge>
              <button aria-label="More options">
                <Glyph name="more" />
              </button>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function ConstituencyWorkspace({
  notify,
  onAppoint,
}: Pick<OperationsProps, "notify"> & { onAppoint: (station?: string) => void }) {
  const [tab, setTab] = useState("Overview");
  return (
    <>
      <PageTitle
        eyebrow="Constituencies / NA-118"
        title="NA-118 · Lahore-II"
        description="National Assembly constituency workspace · Lahore District, Punjab"
        actions={
          <>
            <button
              className="button secondary"
              onClick={() => notify("Constituency document center opened")}
            >
              Documents
            </button>
            <button className="button primary" onClick={() => onAppoint()}>
              <Glyph name="plus" /> Appoint polling agent
            </button>
          </>
        }
      />
      <OperationsFilter />
      <section className="candidate-banner">
        <div className="candidate-photo">AQ</div>
        <div className="candidate-main">
          <span>Organization candidate · National Assembly</span>
          <h2>Amina Qureshi</h2>
          <p>
            <i className="party-swatch" /> People’s Reform Party · Kite symbol
          </p>
        </div>
        <div className="candidate-manager">
          <span>Constituency manager</span>
          <strong>Faisal Ahmed</strong>
          <small>Scope: NA-118 only</small>
        </div>
        <div className="candidate-status">
          <Badge tone="green">Provisional lead</Badge>
          <small>Not an officially declared outcome</small>
        </div>
      </section>
      <div className="ops-tabs">
        {["Overview", "Polling stations", "Team & appointments", "Documents", "Activity"].map(
          (item) => (
            <button
              className={tab === item ? "active" : ""}
              onClick={() => setTab(item)}
              key={item}
            >
              {item}
            </button>
          ),
        )}
      </div>
      {tab === "Overview" ? (
        <>
          <div className="ops-stat-grid eight">
            {[
              ["52,480", "Own reported votes", ""],
              ["49,760", "Next candidate", "Hamid Mirza"],
              ["+2,720", "Provisional lead", "Latest accepted"],
              ["1st", "Current rank", "4 candidates"],
              ["126 / 180", "Stations reported", "70.0%"],
              ["112 / 180", "Stations verified", "62.2%"],
              ["54", "Pending results", "30.0%"],
              ["7", "Review items", "2 disputed"],
            ].map((item) => (
              <div className="ops-stat compact" key={item[1]}>
                <strong>{item[0]}</strong>
                <span>{item[1]}</span>
                <small>{item[2]}</small>
              </div>
            ))}
          </div>
          <div className="constituency-grid">
            <section className="ops-panel vote-comparison">
              <div className="ops-panel-head">
                <div>
                  <h2>Candidate vote comparison</h2>
                  <p>Latest accepted submissions · 126 of 180 stations</p>
                </div>
                <Badge tone="amber">Provisional</Badge>
              </div>
              <div className="vote-chart">
                {[
                  ["Amina Qureshi", "People’s Reform Party", "52,480", 100, "org"],
                  ["Hamid Mirza", "National Progress League", "49,760", 94.8, "competitor"],
                  ["Zoya Khan", "Independent", "8,920", 17, "independent"],
                  ["Danish Ali", "Civic Justice Movement", "2,140", 4.1, "minor"],
                ].map((candidate, index) => (
                  <div className="vote-chart-row" key={candidate[0] as string}>
                    <span>{index + 1}</span>
                    <div>
                      <strong>{candidate[0]}</strong>
                      <small>{candidate[1]}</small>
                      <div className="chart-track">
                        <i
                          className={candidate[4] as string}
                          style={{ width: `${candidate[3]}%` }}
                        />
                      </div>
                    </div>
                    <b>{candidate[2]}</b>
                  </div>
                ))}
              </div>
              <div className="chart-footnote">
                Total displayed candidate votes: 113,300 · Vote share uses only the selected result
                dataset.
              </div>
            </section>
            <section className="ops-panel coverage-card">
              <div className="ops-panel-head">
                <div>
                  <h2>Operational coverage</h2>
                  <p>Agent readiness and result arrival</p>
                </div>
              </div>
              {[
                ["Accepted primary agents", "157 / 180", 87.2, "green"],
                ["Backup coverage", "119 / 180", 66.1, "blue"],
                ["Official accreditation confirmed", "138 / 180", 76.7, "purple"],
                ["Results received", "126 / 180", 70, "green"],
              ].map((item) => (
                <div className="coverage-line" key={item[0] as string}>
                  <div>
                    <span>{item[0]}</span>
                    <strong>{item[1]}</strong>
                  </div>
                  <div className="ops-progress">
                    <i className={item[3] as string} style={{ width: `${item[2]}%` }} />
                  </div>
                  <small>{item[2]}%</small>
                </div>
              ))}
              <div className="separation-note">
                <Glyph name="shield" />
                <p>
                  <strong>Appointment ≠ official accreditation</strong>
                  Internal nomination never implies official polling access.
                </p>
              </div>
            </section>
          </div>
          <StationPreview onAppoint={onAppoint} notify={notify} />
        </>
      ) : tab === "Polling stations" ? (
        <StationPreview onAppoint={onAppoint} notify={notify} expanded />
      ) : tab === "Team & appointments" ? (
        <AppointmentMatrix onAppoint={onAppoint} notify={notify} embedded />
      ) : (
        <section className="ops-panel ops-empty">
          <Glyph name={tab === "Documents" ? "file" : "calendar"} size={30} />
          <h3>{tab}</h3>
          <p>This operational record is connected and ready for the detailed Part 3–4 workflow.</p>
          <button className="button primary" onClick={() => notify(`${tab} workspace opened`)}>
            Open {tab.toLowerCase()}
          </button>
        </section>
      )}
    </>
  );
}

function CandidateDirectory({
  notify,
  onNavigate,
}: Pick<OperationsProps, "notify" | "onNavigate">) {
  return (
    <>
      <PageTitle
        eyebrow="Candidates"
        title="Candidate directory"
        description="Registered organization candidates across National and Provincial Assembly contests."
        actions={
          <button
            className="button primary"
            onClick={() => notify("Candidate import wizard opened")}
          >
            <Glyph name="plus" /> Import candidates
          </button>
        }
      />
      <OperationsFilter />
      <div className="ops-stat-grid four">
        {[
          ["186", "Organization candidates", "74 NA · 112 PA"],
          ["84", "Provisional leads", "Not official outcomes"],
          ["61", "Currently trailing", "19 within 2,000 votes"],
          ["14", "Incomplete profiles", "Documents or manager missing"],
        ].map((item) => (
          <div className="ops-stat" key={item[1]}>
            <strong>{item[0]}</strong>
            <span>{item[1]}</span>
            <small>{item[2]}</small>
          </div>
        ))}
      </div>
      <section className="ops-panel">
        <div className="ops-panel-head">
          <div>
            <h2>Candidate records</h2>
            <p>Private contact details remain visible only to authorized staff.</p>
          </div>
          <div className="ops-table-tools">
            <div className="ops-search">
              <Glyph name="search" />
              <input placeholder="Search candidates" />
            </div>
            <button className="icon-square">
              <Glyph name="filter" />
            </button>
          </div>
        </div>
        <div className="candidate-directory">
          {candidates.map((candidate) => (
            <article key={candidate.name}>
              <div className="candidate-card-head">
                <div className="candidate-photo small">{candidate.initials}</div>
                <div>
                  <h3>{candidate.name}</h3>
                  <p>
                    <i className="party-swatch" /> {candidate.party}
                  </p>
                </div>
                <button aria-label="More options">
                  <Glyph name="more" />
                </button>
              </div>
              <dl>
                <div>
                  <dt>Constituency</dt>
                  <dd>{candidate.constituency}</dd>
                </div>
                <div>
                  <dt>Assembly</dt>
                  <dd>{candidate.assembly}</dd>
                </div>
                <div>
                  <dt>Election symbol</dt>
                  <dd>{candidate.symbol}</dd>
                </div>
                <div>
                  <dt>Reported votes</dt>
                  <dd>{candidate.votes}</dd>
                </div>
              </dl>
              <div className="candidate-card-footer">
                <Badge tone={candidate.tone}>{candidate.status}</Badge>
                <button
                  onClick={() =>
                    candidate.name === "Amina Qureshi"
                      ? onNavigate("Constituencies")
                      : notify(`${candidate.name} profile opened`)
                  }
                >
                  Open profile <Glyph name="arrow" size={15} />
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}

function StationPreview({
  onAppoint,
  notify,
  expanded = false,
}: {
  onAppoint: (station?: string) => void;
  notify: (message: string) => void;
  expanded?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<(typeof stations)[number] | null>(null);
  const filtered = useMemo(
    () =>
      stations.filter((station) =>
        `${station.code} ${station.name} ${station.primary}`
          .toLowerCase()
          .includes(query.toLowerCase()),
      ),
    [query],
  );
  return (
    <section className="ops-panel station-preview">
      <div className="ops-panel-head">
        <div>
          <h2>{expanded ? "Polling stations" : "Station readiness & results"}</h2>
          <p>
            {expanded
              ? "180 expected stations · staffing and result operations"
              : "Priority sample · NA-118"}
          </p>
        </div>
        <div className="ops-table-tools">
          <div className="ops-search">
            <Glyph name="search" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search station"
            />
          </div>
          <button className="button secondary" onClick={() => notify("Station filters opened")}>
            <Glyph name="filter" /> Filters
          </button>
        </div>
      </div>
      <div className="ops-table-wrap">
        <table className="ops-table">
          <thead>
            <tr>
              <th>Station</th>
              <th>Primary agent</th>
              <th>Appointment</th>
              <th>Accreditation</th>
              <th>Reporting</th>
              <th>Verification</th>
              <th>Last activity</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filtered.map((station) => (
              <tr key={station.code}>
                <td>
                  <button className="station-name" onClick={() => setSelected(station)}>
                    <strong>{station.code}</strong>
                    <span>{station.name}</span>
                    <small>
                      {station.area} · {station.booths} booths
                    </small>
                  </button>
                </td>
                <td>
                  {station.primary === "Unassigned" ? (
                    <button className="assign-inline" onClick={() => onAppoint(station.code)}>
                      <Glyph name="plus" size={14} /> Assign agent
                    </button>
                  ) : (
                    <div className="person-cell">
                      <span>
                        {station.primary
                          .split(" ")
                          .map((word) => word[0])
                          .join("")}
                      </span>
                      <strong>{station.primary}</strong>
                    </div>
                  )}
                </td>
                <td>
                  <Badge tone={toneFor(station.appointment)}>{station.appointment}</Badge>
                </td>
                <td>
                  <Badge tone={toneFor(station.accreditation)}>{station.accreditation}</Badge>
                </td>
                <td>
                  <Badge tone={toneFor(station.reporting)}>{station.reporting}</Badge>
                </td>
                <td>
                  {station.verification === "—" ? (
                    <span className="muted-value">—</span>
                  ) : (
                    <Badge tone={toneFor(station.verification)}>{station.verification}</Badge>
                  )}
                </td>
                <td className="timestamp">{station.last}</td>
                <td>
                  <button className="icon-square" onClick={() => setSelected(station)}>
                    <Glyph name="arrow" size={16} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ops-table-footer">
        <span>Showing {filtered.length} priority records of 180 stations</span>
        <button onClick={() => notify("Full station register opened")}>View all stations</button>
      </div>
      {selected && (
        <StationDrawer
          station={selected}
          close={() => setSelected(null)}
          onAppoint={() => onAppoint(selected.code)}
          notify={notify}
        />
      )}
    </section>
  );
}

function StationDrawer({
  station,
  close,
  onAppoint,
  notify,
}: {
  station: (typeof stations)[number];
  close: () => void;
  onAppoint: () => void;
  notify: (message: string) => void;
}) {
  const [tab, setTab] = useState("Overview");
  return (
    <div className="ops-drawer-layer">
      <button className="ops-drawer-scrim" onClick={close} aria-label="Close station" />
      <aside className="ops-drawer">
        <div className="ops-drawer-head">
          <div>
            <span>Polling station</span>
            <h2>{station.code}</h2>
            <p>{station.name}</p>
          </div>
          <button className="icon-square" onClick={close}>
            <Glyph name="close" />
          </button>
        </div>
        <div className="ops-drawer-tabs">
          {["Overview", "Booths", "Team", "Results", "Documents", "History"].map((item) => (
            <button
              className={tab === item ? "active" : ""}
              onClick={() => setTab(item)}
              key={item}
            >
              {item}
            </button>
          ))}
        </div>
        {tab === "Overview" ? (
          <div className="ops-drawer-body">
            <div className="station-identity">
              <span>
                <Glyph name="station" size={22} />
              </span>
              <div>
                <strong>{station.name}</strong>
                <small>{station.area}</small>
              </div>
            </div>
            <dl className="detail-list">
              <div>
                <dt>Election</dt>
                <dd>General Election · Demo 2028</dd>
              </div>
              <div>
                <dt>Constituency</dt>
                <dd>NA-118 · Lahore-II</dd>
              </div>
              <div>
                <dt>Registered voters</dt>
                <dd>{station.voters} · Import source v5</dd>
              </div>
              <div>
                <dt>Polling booths</dt>
                <dd>{station.booths} configured</dd>
              </div>
            </dl>
            <div className="drawer-section-card">
              <div className="card-title">
                <div>
                  <h3>Assigned team</h3>
                  <p>Internal appointment and official accreditation are separate.</p>
                </div>
                <button onClick={onAppoint}>
                  <Glyph name="plus" size={14} /> Appoint
                </button>
              </div>
              {station.primary === "Unassigned" ? (
                <div className="vacant-role">
                  <Glyph name="user" />
                  <div>
                    <strong>Primary role is vacant</strong>
                    <span>Nominate a person before the staffing deadline.</span>
                  </div>
                </div>
              ) : (
                <div className="assigned-person">
                  <span>
                    {station.primary
                      .split(" ")
                      .map((word) => word[0])
                      .join("")}
                  </span>
                  <div>
                    <strong>{station.primary}</strong>
                    <small>Primary polling agent</small>
                  </div>
                  <Badge tone={toneFor(station.appointment)}>{station.appointment}</Badge>
                </div>
              )}
              <div className="accreditation-row">
                <span>
                  <Glyph name="shield" /> Official accreditation
                </span>
                <Badge tone={toneFor(station.accreditation)}>{station.accreditation}</Badge>
              </div>
            </div>
            <div className="drawer-section-card">
              <div className="card-title">
                <div>
                  <h3>Result status</h3>
                  <p>Station aggregate is included only once.</p>
                </div>
              </div>
              <div className="status-dimensions">
                <div>
                  <span>Reporting</span>
                  <Badge tone={station.reporting === "Not received" ? "gray" : "green"}>
                    {station.reporting === "Not received" ? "Not received" : "Received"}
                  </Badge>
                </div>
                <div>
                  <span>Review</span>
                  <Badge tone={toneFor(station.verification)}>{station.verification}</Badge>
                </div>
                <div>
                  <span>Source</span>
                  <Badge tone="blue">
                    {station.reporting === "Not received" ? "—" : "Agent-reported"}
                  </Badge>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="ops-drawer-body">
            <div className="ops-empty drawer-empty">
              <Glyph
                name={tab === "Team" ? "user" : tab === "Documents" ? "file" : "station"}
                size={30}
              />
              <h3>{tab}</h3>
              <p>
                Detailed {tab.toLowerCase()} records for {station.code}.
              </p>
              <button className="button primary" onClick={() => notify(`${tab} record opened`)}>
                Open record
              </button>
            </div>
          </div>
        )}
        <div className="ops-drawer-actions">
          <button
            className="button secondary"
            onClick={() => notify("Operational issue form opened")}
          >
            Report issue
          </button>
          <button className="button primary" onClick={() => notify("Station workspace opened")}>
            Open full station
          </button>
        </div>
      </aside>
    </div>
  );
}

function AppointmentMatrix({
  onAppoint,
  notify,
  embedded = false,
}: {
  onAppoint: (station?: string) => void;
  notify: (message: string) => void;
  embedded?: boolean;
}) {
  const [view, setView] = useState("Assignments");
  return (
    <>
      {!embedded && (
        <>
          <PageTitle
            eyebrow="Teams & appointments"
            title="Team and appointment operations"
            description="Manage people, station staffing, invitations, replacement history, and official accreditation records."
            actions={
              <>
                <button
                  className="button secondary"
                  onClick={() => notify("Bulk appointment review opened")}
                >
                  Bulk review
                </button>
                <button className="button primary" onClick={() => onAppoint()}>
                  <Glyph name="plus" /> Nominate agent
                </button>
              </>
            }
          />
          <OperationsFilter />
          <div className="ops-stat-grid six">
            {[
              ["180", "Expected stations", "NA-118"],
              ["157", "Accepted primary", "87.2%"],
              ["119", "Backup covered", "66.1%"],
              ["18", "Primary vacancies", "10 high priority"],
              ["27", "Pending responses", "Oldest: 3 days"],
              ["138", "Accredited", "76.7%"],
            ].map((item) => (
              <div className="ops-stat compact" key={item[1]}>
                <strong>{item[0]}</strong>
                <span>{item[1]}</span>
                <small>{item[2]}</small>
              </div>
            ))}
          </div>
        </>
      )}
      <section className="ops-panel">
        <div className="appointment-tabs">
          {[
            "Assignments",
            "People directory",
            "Pending invitations",
            "Conflicts",
            "Replacement history",
          ].map((item) => (
            <button
              className={view === item ? "active" : ""}
              onClick={() => setView(item)}
              key={item}
            >
              {item}
              {item === "Pending invitations" && <b>27</b>}
              {item === "Conflicts" && <b>3</b>}
            </button>
          ))}
        </div>
        {view === "Assignments" ? (
          <>
            <div className="ops-panel-head border-top">
              <div>
                <h2>Station assignment matrix</h2>
                <p>Configurable staffing requirement: 1 primary and 1 backup per station.</p>
              </div>
              <div className="ops-table-tools">
                <div className="ops-search">
                  <Glyph name="search" />
                  <input placeholder="Search station or person" />
                </div>
                <button
                  className="button secondary"
                  onClick={() => notify("Vacancy filter applied")}
                >
                  <Glyph name="filter" /> Vacancies
                </button>
              </div>
            </div>
            <div className="assignment-grid">
              {stations.map((station) => (
                <article
                  key={station.code}
                  className={station.primary === "Unassigned" ? "vacant" : ""}
                >
                  <div className="assignment-station">
                    <span>
                      <Glyph name="station" size={18} />
                    </span>
                    <div>
                      <strong>{station.code}</strong>
                      <small>{station.name}</small>
                    </div>
                    <button>
                      <Glyph name="more" />
                    </button>
                  </div>
                  <div className="role-slot">
                    <span>Primary</span>
                    {station.primary === "Unassigned" ? (
                      <button className="vacant-slot" onClick={() => onAppoint(station.code)}>
                        <Glyph name="plus" size={14} /> Assign primary
                      </button>
                    ) : (
                      <div className="slot-person">
                        <i>
                          {station.primary
                            .split(" ")
                            .map((word) => word[0])
                            .join("")}
                        </i>
                        <div>
                          <strong>{station.primary}</strong>
                          <small>{station.appointment}</small>
                        </div>
                        <Badge tone={toneFor(station.accreditation)}>{station.accreditation}</Badge>
                      </div>
                    )}
                  </div>
                  <div className="role-slot">
                    <span>Backup</span>
                    {station.backup === "—" || station.backup === "Unassigned" ? (
                      <button
                        className="vacant-slot subtle"
                        onClick={() => onAppoint(station.code)}
                      >
                        <Glyph name="plus" size={14} /> Assign backup
                      </button>
                    ) : (
                      <div className="slot-person">
                        <i>
                          {station.backup
                            .split(" ")
                            .map((word) => word[0])
                            .join("")}
                        </i>
                        <div>
                          <strong>{station.backup}</strong>
                          <small>Backup · Accepted</small>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="assignment-foot">
                    <span>
                      Requirement:{" "}
                      {station.primary === "Unassigned"
                        ? "Not met"
                        : station.backup === "—"
                          ? "Partial"
                          : "Met"}
                    </span>
                    {station.primary !== "Unassigned" && (
                      <button
                        onClick={() => notify(`Replace agent workflow opened for ${station.code}`)}
                      >
                        Replace agent
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </>
        ) : view === "People directory" ? (
          <PeopleDirectory notify={notify} onAppoint={onAppoint} />
        ) : (
          <QueueState type={view} notify={notify} />
        )}
      </section>
    </>
  );
}

function PeopleDirectory({
  notify,
  onAppoint,
}: {
  notify: (message: string) => void;
  onAppoint: () => void;
}) {
  return (
    <>
      <div className="ops-panel-head border-top">
        <div>
          <h2>People directory</h2>
          <p>Identity details are minimized and masked by default.</p>
        </div>
        <button className="button primary" onClick={() => onAppoint()}>
          <Glyph name="plus" /> Add team member
        </button>
      </div>
      <div className="people-directory">
        {people.map((person) => (
          <div key={person.id}>
            <span className="person-avatar">{person.initials}</span>
            <div className="person-identity">
              <strong>{person.name}</strong>
              <small>
                {person.id} · {person.phone}
              </small>
            </div>
            <div>
              <span>Role</span>
              <strong>{person.role}</strong>
            </div>
            <div>
              <span>Assignment</span>
              <strong>{person.station}</strong>
            </div>
            <Badge tone={toneFor(person.appointment)}>{person.appointment}</Badge>
            <Badge tone={toneFor(person.accreditation)}>{person.accreditation}</Badge>
            <button onClick={() => notify(`${person.name} profile opened`)}>
              <Glyph name="arrow" />
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

function QueueState({ type, notify }: { type: string; notify: (message: string) => void }) {
  const content =
    type === "Pending invitations"
      ? [
          ["Ali Imran", "NA-118-088 · Primary", "Sent 13 Aug · expires in 2 days"],
          ["Hiba Javed", "NA-118-088 · Backup", "Nominated · invitation not sent"],
          ["Saad Malik", "NA-118-144 · Primary", "Sent 12 Aug · delivery confirmed"],
        ]
      : type === "Conflicts"
        ? [
            ["Same-time assignment", "Fahad Sheikh", "Assigned as primary at two stations"],
            [
              "Unavailable team member",
              "Mehwish Ali",
              "Availability marked unavailable on election day",
            ],
            ["Scope mismatch", "Saad Malik", "Current permission scope excludes NA-118"],
          ]
        : [
            ["NA-118-031", "Kamran Shah → Adeel Raza", "Replaced 12 Aug · access revoked"],
            ["NA-118-109", "Nadia Khan → Sara Faisal", "Replaced 11 Aug · history preserved"],
          ];
  return (
    <div className="queue-list">
      <div className="queue-intro">
        <h2>{type}</h2>
        <p>Every action preserves appointment history and actor attribution.</p>
      </div>
      {content.map((item) => (
        <div key={item[0]}>
          <span className={`queue-icon ${type === "Conflicts" ? "red" : "amber"}`}>
            <Glyph name={type === "Conflicts" ? "warning" : "mail"} />
          </span>
          <div>
            <strong>{item[0]}</strong>
            <span>{item[1]}</span>
          </div>
          <small>{item[2]}</small>
          <button onClick={() => notify(`${type} record opened`)}>
            Review <Glyph name="arrow" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

function AppointmentWizard({
  initialStation,
  close,
  notify,
}: {
  initialStation?: string;
  close: () => void;
  notify: (message: string) => void;
}) {
  const [step, setStep] = useState(1);
  const [station, setStation] = useState(initialStation || "NA-118-103");
  const [person, setPerson] = useState("new");
  const [role, setRole] = useState("Primary polling agent");
  const [sent, setSent] = useState(false);
  const steps = ["Location", "Person", "Role & access", "Conflict review", "Invitation", "Track"];

  const next = () => {
    if (step === 5) {
      setSent(true);
      setStep(6);
      notify("Appointment created and invitation sent");
    } else setStep(Math.min(6, step + 1));
  };

  return (
    <div className="wizard-layer">
      <button className="wizard-scrim" onClick={close} aria-label="Close wizard" />
      <section className="appointment-wizard">
        <header>
          <div>
            <span>New polling-agent appointment</span>
            <h2>{sent ? "Invitation sent" : `Step ${step} of 6 · ${steps[step - 1]}`}</h2>
          </div>
          <button className="icon-square" onClick={close}>
            <Glyph name="close" />
          </button>
        </header>
        <div className="wizard-stepper">
          {steps.map((label, index) => (
            <div
              className={step > index + 1 ? "complete" : step === index + 1 ? "active" : ""}
              key={label}
            >
              <span>{step > index + 1 ? <Glyph name="check" size={13} /> : index + 1}</span>
              <small>{label}</small>
            </div>
          ))}
        </div>
        <div className="wizard-body">
          {step === 1 && (
            <div className="wizard-content">
              <div className="wizard-heading">
                <span className="wizard-icon">
                  <Glyph name="station" />
                </span>
                <div>
                  <h3>Select assignment location</h3>
                  <p>Choose the exact election, constituency, station, and optional booth.</p>
                </div>
              </div>
              <div className="form-grid">
                <label>
                  <span>Election</span>
                  <select defaultValue="demo">
                    <option value="demo">General Election · Demo 2028</option>
                  </select>
                </label>
                <label>
                  <span>Constituency</span>
                  <select defaultValue="na118">
                    <option value="na118">NA-118 · Lahore-II</option>
                  </select>
                </label>
                <label className="full">
                  <span>Polling station</span>
                  <select value={station} onChange={(event) => setStation(event.target.value)}>
                    {stations.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.code} · {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Polling booth (optional)</span>
                  <select defaultValue="">
                    <option value="">Station-wide assignment</option>
                    <option>Booth 1 · Male</option>
                    <option>Booth 2 · Female</option>
                  </select>
                </label>
                <label>
                  <span>Designation</span>
                  <select defaultValue="primary">
                    <option value="primary">Primary</option>
                    <option>Backup</option>
                  </select>
                </label>
              </div>
              <div className="wizard-info">
                <Glyph name="shield" />
                <p>
                  This creates an <strong>internal appointment record</strong>. Official
                  accreditation is tracked separately and must be confirmed by an authorized user.
                </p>
              </div>
            </div>
          )}
          {step === 2 && (
            <div className="wizard-content">
              <div className="wizard-heading">
                <span className="wizard-icon">
                  <Glyph name="user" />
                </span>
                <div>
                  <h3>Select or add a person</h3>
                  <p>Search existing authorized team members before creating a duplicate.</p>
                </div>
              </div>
              <div className="person-choice">
                <button
                  className={person === "new" ? "selected" : ""}
                  onClick={() => setPerson("new")}
                >
                  <span>
                    <Glyph name="plus" />
                  </span>
                  <div>
                    <strong>Add a new team member</strong>
                    <small>Create a minimized identity record and send activation.</small>
                  </div>
                  <i />
                </button>
                {people.slice(0, 3).map((item) => (
                  <button
                    className={person === item.id ? "selected" : ""}
                    onClick={() => setPerson(item.id)}
                    key={item.id}
                  >
                    <span className="person-avatar">{item.initials}</span>
                    <div>
                      <strong>{item.name}</strong>
                      <small>
                        {item.id} · {item.phone} · {item.account}
                      </small>
                    </div>
                    <i />
                  </button>
                ))}
              </div>
              {person === "new" && (
                <div className="form-grid compact-form">
                  <label>
                    <span>Full name</span>
                    <input defaultValue="Adeel Raza" />
                  </label>
                  <label>
                    <span>Phone number</span>
                    <input defaultValue="+92 300 555 0183" />
                  </label>
                  <label>
                    <span>Email (optional)</span>
                    <input placeholder="name@example.com" />
                  </label>
                  <label>
                    <span>Internal team ID</span>
                    <input defaultValue="TM-2214" />
                  </label>
                </div>
              )}
            </div>
          )}
          {step === 3 && (
            <div className="wizard-content">
              <div className="wizard-heading">
                <span className="wizard-icon">
                  <Glyph name="shield" />
                </span>
                <div>
                  <h3>Set role and permitted actions</h3>
                  <p>Grant only the access needed for this assignment and scope.</p>
                </div>
              </div>
              <div className="form-grid">
                <label className="full">
                  <span>Appointment role</span>
                  <select value={role} onChange={(event) => setRole(event.target.value)}>
                    <option>Primary polling agent</option>
                    <option>Backup polling agent</option>
                    <option>Booth agent</option>
                  </select>
                </label>
              </div>
              <div className="permissions-list">
                {[
                  ["View assigned station", "See location, coordinator, and readiness tasks", true],
                  ["Submit result record", "Enter candidate votes for the selected location", true],
                  ["Upload evidence", "Capture and attach authorized result documents", true],
                  ["Report operational issue", "Create station-scoped incidents", true],
                  ["Review other submissions", "Not required for a polling-agent role", false],
                  ["Export constituency data", "Restricted to administrative roles", false],
                ].map((permission) => (
                  <label key={permission[0] as string}>
                    <input type="checkbox" defaultChecked={permission[2] as boolean} />
                    <span>
                      <strong>{permission[0]}</strong>
                      <small>{permission[1]}</small>
                    </span>
                  </label>
                ))}
              </div>
              <div className="scope-summary">
                <span>Permission scope</span>
                <strong>General Election · Demo 2028 / NA-118 / {station}</strong>
              </div>
            </div>
          )}
          {step === 4 && (
            <div className="wizard-content">
              <div className="wizard-heading">
                <span className="wizard-icon">
                  <Glyph name="warning" />
                </span>
                <div>
                  <h3>Review conflicts and staffing rules</h3>
                  <p>Resolve blocking conflicts before creating the appointment.</p>
                </div>
              </div>
              <div className="conflict-summary success">
                <span>
                  <Glyph name="check" />
                </span>
                <div>
                  <strong>No blocking assignment conflicts found</strong>
                  <p>
                    Availability, scope, duplicate identity, and same-time assignments were checked.
                  </p>
                </div>
              </div>
              <div className="review-checks">
                {[
                  [
                    "Station staffing requirement",
                    "1 primary required · role becomes filled",
                    "Pass",
                  ],
                  ["Existing appointments", "No active appointment for Adeel Raza", "Pass"],
                  ["Election-day availability", "Marked available for 14 Aug 2028", "Pass"],
                  ["Geographic permission scope", "NA-118 access will be granted", "Pass"],
                  [
                    "Official accreditation",
                    "Not recorded · action required separately",
                    "Attention",
                  ],
                ].map((check) => (
                  <div key={check[0]}>
                    <span className={check[2] === "Pass" ? "pass" : "attention"}>
                      <Glyph name={check[2] === "Pass" ? "check" : "warning"} size={15} />
                    </span>
                    <div>
                      <strong>{check[0]}</strong>
                      <small>{check[1]}</small>
                    </div>
                    <Badge tone={check[2] === "Pass" ? "green" : "amber"}>{check[2]}</Badge>
                  </div>
                ))}
              </div>
            </div>
          )}
          {step === 5 && (
            <div className="wizard-content">
              <div className="wizard-heading">
                <span className="wizard-icon">
                  <Glyph name="mail" />
                </span>
                <div>
                  <h3>Review appointment and invitation</h3>
                  <p>Confirm the assignment record before sending the invitation.</p>
                </div>
              </div>
              <div className="appointment-review">
                <div className="review-person">
                  <span className="person-avatar">AR</span>
                  <div>
                    <strong>
                      {person === "new"
                        ? "Adeel Raza"
                        : people.find((item) => item.id === person)?.name}
                    </strong>
                    <small>{role} · Primary designation</small>
                  </div>
                  <Badge tone="blue">Ready to nominate</Badge>
                </div>
                <dl>
                  <div>
                    <dt>Election</dt>
                    <dd>General Election · Demo 2028</dd>
                  </div>
                  <div>
                    <dt>Location</dt>
                    <dd>{station} · Station-wide</dd>
                  </div>
                  <div>
                    <dt>Appointment status after send</dt>
                    <dd>Invitation sent</dd>
                  </div>
                  <div>
                    <dt>Official accreditation</dt>
                    <dd>Not recorded</dd>
                  </div>
                  <div>
                    <dt>Nominated by</dt>
                    <dd>Omar Hassan · Central Organization Admin</dd>
                  </div>
                  <div>
                    <dt>Invitation expiry</dt>
                    <dd>17 Aug 2028 · 23:59 PKT</dd>
                  </div>
                </dl>
              </div>
              <label className="confirmation-check">
                <input type="checkbox" defaultChecked />
                <span>
                  I confirm this is an internal appointment and does not itself grant official
                  polling-station access.
                </span>
              </label>
            </div>
          )}
          {step === 6 && (
            <div className="wizard-content wizard-success">
              <span className="success-mark">
                <Glyph name="check" size={30} />
              </span>
              <Badge tone="amber">Appointment pending acceptance</Badge>
              <h3>Invitation sent to Adeel Raza</h3>
              <p>
                The appointment record has been created. Access remains pending until the invitee
                activates their account and accepts.
              </p>
              <div className="receipt-card">
                <dl>
                  <div>
                    <dt>Appointment ID</dt>
                    <dd>APT-28-118-2214</dd>
                  </div>
                  <div>
                    <dt>Station</dt>
                    <dd>{station}</dd>
                  </div>
                  <div>
                    <dt>Role</dt>
                    <dd>{role}</dd>
                  </div>
                  <div>
                    <dt>Sent</dt>
                    <dd>14 Aug 2028 · 19:46 PKT</dd>
                  </div>
                  <div>
                    <dt>Appointment</dt>
                    <dd>Invitation sent</dd>
                  </div>
                  <div>
                    <dt>Accreditation</dt>
                    <dd>Not recorded</dd>
                  </div>
                </dl>
              </div>
              <div className="next-steps">
                <strong>What happens next</strong>
                <span>
                  <i>1</i> Agent receives a secure invitation by configured channels.
                </span>
                <span>
                  <i>2</i> Agent activates the account and accepts or declines.
                </span>
                <span>
                  <i>3</i> Authorized staff record official accreditation separately.
                </span>
              </div>
            </div>
          )}
        </div>
        <footer>
          {step < 6 ? (
            <>
              <button
                className="button secondary"
                onClick={step === 1 ? close : () => setStep(step - 1)}
              >
                {step === 1 ? "Cancel" : "Back"}
              </button>
              <div>
                <button className="text-action" onClick={() => notify("Appointment draft saved")}>
                  Save draft
                </button>
                <button className="button primary" onClick={next}>
                  {step === 5 ? "Create & send invitation" : "Continue"}{" "}
                  <Glyph name="arrow" size={15} />
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                className="button secondary"
                onClick={() => notify("Invitation preview opened")}
              >
                Preview invitation
              </button>
              <div>
                <button
                  className="button secondary"
                  onClick={() => notify("Appointment record opened")}
                >
                  View appointment
                </button>
                <button className="button primary" onClick={close}>
                  Done
                </button>
              </div>
            </>
          )}
        </footer>
      </section>
    </div>
  );
}

function PlannedView({
  activeView,
  notify,
}: {
  activeView: string;
  notify: (message: string) => void;
}) {
  return (
    <>
      <PageTitle
        eyebrow={activeView}
        title={activeView}
        description="This workspace is scheduled for the next delivery phase."
      />
      <section className="ops-panel ops-empty large">
        <Glyph name="calendar" size={34} />
        <h2>{activeView} is planned for Part 3 or Part 4</h2>
        <p>The navigation and permission-aware shell are ready for this connected workflow.</p>
        <button className="button primary" onClick={() => notify("Roadmap context opened")}>
          View delivery roadmap
        </button>
      </section>
    </>
  );
}

export function OperationsView({ activeView, onNavigate, notify }: OperationsProps) {
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStation, setWizardStation] = useState<string | undefined>();
  const openWizard = (station?: string) => {
    setWizardStation(station);
    setWizardOpen(true);
  };

  let content: ReactNode;
  if (activeView === "Elections") content = <ElectionRegistry notify={notify} />;
  else if (activeView === "Constituencies")
    content = <ConstituencyWorkspace notify={notify} onAppoint={openWizard} />;
  else if (activeView === "Candidates")
    content = <CandidateDirectory notify={notify} onNavigate={onNavigate} />;
  else if (activeView === "Polling Stations")
    content = (
      <>
        <PageTitle
          eyebrow="Polling stations"
          title="Polling-station operations"
          description="Manage station reference data, booths, staffing, reporting, evidence, and activity."
          actions={
            <>
              <button
                className="button secondary"
                onClick={() => notify("Station CSV import opened")}
              >
                Import stations
              </button>
              <button className="button primary" onClick={() => openWizard()}>
                <Glyph name="plus" /> Appoint agent
              </button>
            </>
          }
        />
        <OperationsFilter />
        <div className="ops-stat-grid six">
          {[
            ["180", "Expected stations", "NA-118"],
            ["126", "Results received", "70.0%"],
            ["112", "Verified", "62.2%"],
            ["18", "No primary agent", "10 high priority"],
            ["3", "Assignment conflicts", "Action required"],
            ["2", "Disputed results", "Under review"],
          ].map((item) => (
            <div className="ops-stat compact" key={item[1]}>
              <strong>{item[0]}</strong>
              <span>{item[1]}</span>
              <small>{item[2]}</small>
            </div>
          ))}
        </div>
        <StationPreview onAppoint={openWizard} notify={notify} expanded />
      </>
    );
  else if (activeView === "Teams & Appointments")
    content = <AppointmentMatrix notify={notify} onAppoint={openWizard} />;
  else if (["Results", "Verification", "Incidents"].includes(activeView))
    content = (
      <Suspense
        fallback={
          <div className="route-loading">
            <span />
            <strong>Loading workflow workspace…</strong>
          </div>
        }
      >
        <WorkflowView activeView={activeView} notify={notify} />
      </Suspense>
    );
  else if (["Reports", "Activity Log", "Settings"].includes(activeView))
    content = (
      <Suspense
        fallback={
          <div className="route-loading">
            <span />
            <strong>Loading governance workspace…</strong>
          </div>
        }
      >
        <GovernanceView activeView={activeView} notify={notify} />
      </Suspense>
    );
  else content = <PlannedView activeView={activeView} notify={notify} />;

  return (
    <div className="operations-view">
      <div className="ops-demo-banner">
        <Glyph name="warning" size={16} />
        <strong>Fictional demonstration environment</strong>
        <span>Operational records and results are not real election data.</span>
      </div>
      {content}
      {wizardOpen && (
        <AppointmentWizard
          initialStation={wizardStation}
          close={() => setWizardOpen(false)}
          notify={notify}
        />
      )}
    </div>
  );
}
