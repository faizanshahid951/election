import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api, authStorage } from "./api";
import { filterStations, stationReportingProgress } from "./stationFilters";
import { EmptyState, SetupPager } from "./ui";
type Context = {
  id: string;
  contestTitle: string;
  constituency: {
    id: string;
    code: string;
    name: string;
    election: { id: string; title: string; status: string };
  };
};
type Agent = { id: string; fullName: string; email: string };
type Link = { id: string; userId: string; user: Agent };
type Station = {
  id: string;
  stationNumber: string;
  name: string;
  province: string;
  district: string;
  area: string;
  fullAddress: string;
  tehsil: string | null;
  latitude: number | null;
  longitude: number | null;
  registeredVoters: number;
  assignments: Link[];
};
type Preview = {
  id: string;
  valid: boolean;
  rows: { number: number; data: Partial<Station> & { agentEmail?: string }; errors: string[] }[];
};
type History = {
  id: string;
  filename: string;
  action: string;
  rowCount: number;
  createdAt: string;
  errors: { number: number; errors: string[] }[];
};
const fields = {
  stationNumber: "Station number",
  name: "Station name",
  province: "Province or territory",
  district: "District",
  tehsil: "Tehsil",
  area: "Area",
  fullAddress: "Full address",
  latitude: "Latitude",
  longitude: "Longitude",
  registeredVoters: "Registered voters",
};
const numeric = ["latitude", "longitude", "registeredVoters"];
const optional = ["tehsil", ...numeric];

export function StationWorkspace({
  teams,
  stationMode,
  selectedStationId,
}: {
  teams: boolean;
  stationMode?: string;
  selectedStationId?: string;
}) {
  const user = authStorage.getUser();
  const isCandidate = user?.role === "CANDIDATE";
  const [contexts, setContexts] = useState<Context[]>([]),
    [id, select] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api
      .get("/polling/contests")
      .then((rows: Context[]) => {
        if (live) {
          setContexts(rows);
          const assigned = user?.candidateProfile?.assignedContestId;
          select((assigned && rows.some((row) => row.id === assigned) ? assigned : rows[0]?.id) || "");
          if (!rows.length) setError("No authorized contests are available.");
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [user?.candidateProfile?.assignedContestId]);
  const active = contexts.find((c) => c.id === id);
  const setup = user?.role === "SUPER_ADMIN" && !teams;
  const electionChoices = [...new Map(contexts.map((row) => [row.constituency.election.id, row.constituency.election.title])).entries()];
  const seatChoices = contexts.filter((row) => row.constituency.election.id === active?.constituency.election.id);
  const uniqueSeats = [...new Map(seatChoices.map((row) => [row.constituency.id, row])).values()];
  const contestChoices = contexts.filter((row) => row.constituency.id === active?.constituency.id);
  return (
    <div className={`station-workspace ${isCandidate ? "candidate-stations" : ""}`}>
      {!setup ? <div className="ops-page-title">
        <div>
          <h1>{teams ? "Teams & appointments" : "Polling Stations"}</h1>
          {isCandidate && active ? (
            <p>
              {active.constituency.election.title} · {active.constituency.code} · {active.constituency.name}. These are
              the shared stations for your contest. Assign your own party agents.
            </p>
          ) : user?.role === "PARTY_ADMIN" ? (
            <p>Authorized polling stations and the agents assigned to them. Assignment stays with the candidate.</p>
          ) : null}
        </div>
      </div> : null}
      {!setup && !isCandidate && user?.role !== "PARTY_ADMIN" ? (
      <div className="ops-context-bar">
        <label>
          Election, constituency and contest{" "}
          <select value={id} onChange={(e) => select(e.target.value)}>
            {contexts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.constituency.election.title} · {c.constituency.code} · {c.contestTitle}
              </option>
            ))}
          </select>
        </label>
      </div>
      ) : null}
      {error && <p role="status">{error}</p>}
      {id && (
        <StationPanel
          key={id + teams}
          context={contexts.find((c) => c.id === id)!}
          teams={teams}
          stationMode={stationMode}
          selectedStationId={selectedStationId}
          toolbar={!teams && (setup || user?.role === "PARTY_ADMIN") ? (
        <>
          <select
            aria-label="Election"
            title={active?.constituency.election.title || "Election"}
            value={active?.constituency.election.id || ""}
            onChange={(event) => {
              const match = contexts.find((row) => row.constituency.election.id === event.target.value);
              if (match) select(match.id);
            }}
          >
            {electionChoices.map(([electionId, title]) => (
              <option key={electionId} value={electionId} title={title}>{title}</option>
            ))}
          </select>
          <select
            aria-label="Constituency"
            title={active ? `${active.constituency.code} · ${active.constituency.name}` : "Constituency"}
            value={active?.constituency.id || ""}
            onChange={(event) => {
              const match = contexts.find(
                (row) => row.constituency.id === event.target.value && row.constituency.election.id === active?.constituency.election.id,
              );
              if (match) select(match.id);
            }}
          >
            {uniqueSeats.map((row) => {
              const label = `${row.constituency.code} · ${row.constituency.name}`;
              return (
                <option key={row.constituency.id} value={row.constituency.id} title={label}>
                  {label}
                </option>
              );
            })}
          </select>
          {contestChoices.length > 1 ? (
            <select aria-label="Contest" title="Contest" value={id} onChange={(event) => select(event.target.value)}>
              {contestChoices.map((row, index) => (
                <option key={row.id} value={row.id}>Contest {index + 1}</option>
              ))}
            </select>
          ) : null}
        </>
      ) : null} />
      )}
    </div>
  );
}
function StationPanel({
  context,
  teams,
  stationMode,
  selectedStationId,
  toolbar,
}: {
  context: Context;
  teams: boolean;
  stationMode?: string;
  selectedStationId?: string;
  toolbar?: ReactNode;
}) {
  const role = authStorage.getUser()?.role,
    isCandidate = role === "CANDIDATE",
    base = "/polling/contests/" + context.id;
  const writable = role !== "POLLING_AGENT" && context.constituency.election.status !== "ARCHIVED",
    canManageStations = writable && role === "SUPER_ADMIN",
    canAssign = writable && role === "CANDIDATE";
  const partyView = role === "PARTY_ADMIN" && !teams;
  const [stations, setStations] = useState<Station[]>([]),
    [agents, setAgents] = useState<Agent[]>([]),
    [version, reload] = useState(0);
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [mode, setMode] = useState(""),
    [station, setStation] = useState<Station | null>(null),
    [link, setLink] = useState<Link | null>(null);
  const [query, setQuery] = useState(""),
    [page, setPage] = useState(1),
    [coverage, setCoverage] = useState("all"),
    [reporting, setReporting] = useState<"all" | "reported" | "pending">("all"),
    [reports, setReports] = useState<
      Record<
        string,
        {
          votes: number | null;
          reportingStatus: "reported" | "pending";
          photoStatus: string;
          submissionStatus: string;
        }
      >
    >({}),
    [preview, setPreview] = useState<Preview | null>(null);
  const [history, setHistory] = useState<History[]>([]),
    [tokens, setTokens] = useState<{ email: string; token: string }[]>([]);
  useEffect(() => {
    let live = true;
    setLoading(true);
    api
      .get(base)
      .then((data) => {
        if (live) {
          setStations(data.stations);
          setAgents(data.agents);
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [base, version]);
  useEffect(() => {
    if (!isCandidate) return;
    let live = true;
    api
      .get("/results/party-reported/candidate")
      .then((data) => {
        if (!live) return;
        const next: typeof reports = {};
        for (const row of data.stations || []) {
          next[row.pollingStationId] = {
            votes: row.votes,
            reportingStatus: row.reportingStatus === "reported" ? "reported" : "pending",
            photoStatus: row.photoStatus || "Photo Pending",
            submissionStatus: row.submissionStatus || (row.reportingStatus === "reported" ? "Accepted" : "Pending"),
          };
        }
        setReports(next);
      })
      .catch(() => {
        if (live) setReports({});
      });
    return () => {
      live = false;
    };
  }, [isCandidate, version, context.id]);
  useEffect(() => {
    if (!stations.length && !stationMode && !selectedStationId) return;
    const row = selectedStationId ? stations.find((s) => s.id === selectedStationId) || null : null;
    if (role === "SUPER_ADMIN" && stationMode === "import") open("import");
    else if (role === "SUPER_ADMIN" && stationMode === "station") open("station", row);
    else if (row) open(role === "SUPER_ADMIN" ? "station" : "details", row);
  }, [stations, stationMode, selectedStationId, role]);
  function open(next: string, row: Station | null = null, assignment: Link | null = null) {
    setMode(next);
    setStation(row);
    setLink(assignment);
    setPreview(null);
    setError("");
    setMessage("");
    setTokens([]);
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function saved(text: string) {
    open("");
    setMessage(text);
    reload((v) => v + 1);
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = new FormData(e.currentTarget);
    await run(async () => {
      if (mode === "station") {
        const data = Object.fromEntries(
          [...input.entries()]
            .filter(([, v]) => v !== "")
            .map(([k, v]) => [k, numeric.includes(k) ? Number(v) : String(v).trim()]),
        );
        if (station) await api.patch(base + "/stations/" + station.id, data);
        else await api.post(base + "/stations", data);
        saved("Station saved.");
      } else if (mode === "assign") {
        const data = Object.fromEntries(input);
        if (link) await api.patch(base + "/assignments/" + link.id, data);
        else await api.post(base + "/assignments", data);
        saved("Assignment saved.");
      } else {
        const form = new FormData();
        form.set("file", input.get("file")!);
        setPreview(null);
        setPreview(
          await (await api.file(base + "/imports", { method: "POST", body: form })).json(),
        );
      }
    });
  }
  const assigned = stations.filter((s) => s.assignments.length).length;
  const listed = useMemo(
    () =>
      stations.map((s) => {
        const report = reports[s.id];
        return {
          ...s,
          reportingStatus: report?.reportingStatus || ("pending" as const),
          votes: report ? report.votes : null,
          photoStatus: report?.photoStatus || "Photo Pending",
          submissionStatus: report?.submissionStatus || "Pending",
        };
      }),
    [stations, reports],
  );
  const setup = role === "SUPER_ADMIN" && !teams;
  const filtered = isCandidate
    ? filterStations(listed, query, reporting, coverage as "all" | "assigned" | "unassigned")
    : listed.filter(
        (s) =>
          (coverage === "all" || (coverage === "assigned") === Boolean(s.assignments.length)) &&
          [s.stationNumber, s.name, s.district, s.area].join(" ").toLowerCase().includes(query.toLowerCase()),
      );
  const progress = stationReportingProgress(listed);
  const halqa = `${context.constituency.code} · ${context.constituency.name}`;
  const pageSize = 20;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const visible = setup || partyView ? filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize) : filtered;
  const content = (
    <>
      {setup ? (
        <div className="setup-heading">
          <h1>Polling Stations</h1>
          {canManageStations ? (
            <div className="setup-actions">
              <button className="button secondary" onClick={() => open("import")}>Import Stations</button>
              <button
                className="button secondary"
                onClick={() =>
                  run(async () => {
                    open("history");
                    setHistory(await api.get(base + "/imports"));
                  })
                }
              >
                Import History
              </button>
              <button className="button primary" onClick={() => open("station")}>Add Station</button>
            </div>
          ) : null}
        </div>
      ) : null}
      {setup || partyView ? (
        <article className="setup-stat station-setup-total">
          <span>Total Polling Stations</span>
          <strong>{stations.length}</strong>
        </article>
      ) : (
      <div className="ops-stat-grid four">
        {(isCandidate
          ? [
              [progress.total, "Total polling stations"],
              [progress.reported, "Stations reported"],
              [progress.pending, "Stations pending"],
              [`${progress.percent}%`, "Reporting progress"],
            ]
          : [
              [stations.length, "Stations"],
              [assigned, "Assigned stations"],
              [stations.length - assigned, "Unassigned stations"],
              [stations.reduce((n, s) => n + s.assignments.length, 0), "Active assignments"],
            ]
        ).map(([n, label]) => (
          <div key={label} className="ops-stat">
            <strong>{n}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>
      )}
      <section className={setup || partyView ? "setup-panel station-setup-panel" : "ops-panel"}>
        {setup || partyView ? (
          <div className="station-setup-toolbar">
            {toolbar}
            <input
              aria-label="Search by station number or name"
              placeholder="Search by station number or name"
              title="Search by station number or name"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
          </div>
        ) : null}
        {!setup && !partyView ? <div className="ops-panel-head">
          <h2>{teams ? "Station appointment matrix" : "Polling stations"}</h2>
          <div className="ops-title-actions">
            {canManageStations && !setup && (
              <>
                <button className="button secondary" onClick={() => open("import")}>
                  Import stations
                </button>
                <button
                  className="button secondary"
                  onClick={() =>
                    run(async () => {
                      open("history");
                      setHistory(await api.get(base + "/imports"));
                    })
                  }
                >
                  Import history
                </button>
                <button className="button primary" onClick={() => open("station")}>
                  Add station
                </button>
              </>
            )}
            {canAssign && (
              <button className={teams ? "button primary" : "button secondary"} onClick={() => open("assign")}>
                Assign agent
              </button>
            )}
          </div>
        </div> : null}
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
        {tokens.map((t) => (
          <p key={t.token}>
            {t.email} · Deliver this invitation privately: <code>{t.token}</code>
          </p>
        ))}
        {mode && (
          <div className="ops-panel">
            <div className="ops-panel-head">
              <h3>
                {
                  {
                    station: station ? "Edit station" : "Add station",
                    assign: link ? "Reassign agent" : "Assign agent",
                    import: "Import stations",
                    history: "Import history",
                    details: station?.name,
                  }[mode]
                }
              </h3>
              <button className="button secondary" onClick={() => open("")}>
                Close
              </button>
            </div>
            {mode === "history" &&
              (!history.length ? (
                <p>No imports recorded.</p>
              ) : (
                history.map((h) => (
                  <article key={h.id + h.action}>
                    <strong>{h.filename}</strong> · {h.action} · {h.rowCount} rows ·{" "}
                    {new Date(h.createdAt).toLocaleString()}
                    {h.errors.map((r) => (
                      <p key={r.number}>
                        Row {r.number}: {r.errors.join(" ")}
                      </p>
                    ))}
                  </article>
                ))
              ))}
            {mode === "details" && station && (
              <>
                <dl>
                  {setup || partyView ? (
                    <div>
                      <dt>Constituency / Halqa</dt>
                      <dd>{halqa}</dd>
                    </div>
                  ) : null}
                  {partyView ? (
                    <div>
                      <dt>Assigned Agents</dt>
                      <dd>
                        {station.assignments.length
                          ? station.assignments.map((assignment) => assignment.user.fullName).join(", ")
                          : "Unassigned"}
                      </dd>
                    </div>
                  ) : null}
                  {Object.entries(fields).map(([key, label]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>{String(station[key as keyof typeof fields] ?? "—")}</dd>
                    </div>
                  ))}
                  {isCandidate ? (
                    <>
                      <div>
                        <dt>Constituency / Halqa</dt>
                        <dd>{halqa}</dd>
                      </div>
                      <div>
                        <dt>Assigned Polling Agent</dt>
                        <dd>
                          {station.assignments.length
                            ? station.assignments.map((a) => a.user.fullName).join(", ")
                            : "Unassigned"}
                        </dd>
                      </div>
                      <div>
                        <dt>Reported Candidate Votes</dt>
                        <dd>
                          {reports[station.id]?.reportingStatus === "reported" && reports[station.id].votes !== null
                            ? reports[station.id].votes
                            : "Pending — no accepted submission"}
                        </dd>
                      </div>
                      <div>
                        <dt>Form-45 Evidence Status</dt>
                        <dd>{reports[station.id]?.photoStatus || "Photo Pending"}</dd>
                      </div>
                    </>
                  ) : null}
                </dl>
                {role === "SUPER_ADMIN" && writable && (
                  <button className="button secondary" onClick={() => open("station", station)}>
                    Edit reference details
                  </button>
                )}
              </>
            )}
            {["station", "assign", "import"].includes(mode) && (
              <form
                key={mode + (station?.id || "") + (link?.id || "")}
                onSubmit={save}
                className="ops-context-bar"
              >
                {mode === "station" &&
                  Object.entries(fields).map(([key, label]) => (
                    <label key={key}>
                      {label}
                      <input
                        required={!optional.includes(key)}
                        defaultValue={station?.[key as keyof typeof fields] ?? ""}
                        name={key}
                        type={numeric.includes(key) ? "number" : "text"}
                        step={key === "latitude" || key === "longitude" ? "any" : undefined}
                      />
                    </label>
                  ))}
                {mode === "assign" && (
                  <>
                    <label>
                      Station
                      <select required name="stationId" defaultValue={station?.id || ""}>
                        <option value="">Select station</option>
                        {stations.map((s) => (
                          <option value={s.id} key={s.id}>
                            {s.stationNumber} · {s.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Activated agent
                      <select required name="userId" defaultValue={link?.userId || ""}>
                        <option value="">Select agent</option>
                        {agents.map((a) => (
                          <option value={a.id} key={a.id}>
                            {a.fullName} · {a.email}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                {mode === "import" && (
                  <>
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() =>
                        run(async () => {
                          const url = URL.createObjectURL(
                            await (await api.file("/polling/template.xlsx")).blob(),
                          );
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = "stations.xlsx";
                          a.click();
                          setTimeout(() => URL.revokeObjectURL(url), 5000);
                        })
                      }
                    >
                      Download XLSX template
                    </button>
                    <label>
                      XLSX or CSV · 2 MB maximum
                      <input
                        required
                        type="file"
                        name="file"
                        accept=".xlsx,.csv"
                        onChange={() => setPreview(null)}
                      />
                    </label>
                  </>
                )}
                <button disabled={busy} className="button primary">
                  {mode === "import" ? "Preview import" : "Save"}
                </button>
              </form>
            )}
            {preview && (
              <>
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Station</th>
                      <th>Agent email</th>
                      <th>Validation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((r) => (
                      <tr key={r.number}>
                        <td>{r.number}</td>
                        <td>
                          {r.data.stationNumber} · {r.data.name}
                        </td>
                        <td>{r.data.agentEmail || "—"}</td>
                        <td>{r.errors.join(" ") || "Ready"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button
                  disabled={busy || !preview.valid}
                  className="button primary"
                  onClick={() =>
                    run(async () => {
                      const r = await api.post(base + "/imports/" + preview.id + "/confirm");
                      saved(r.count + " station rows imported.");
                      setTokens(r.invitations);
                    })
                  }
                >
                  Confirm import
                </button>
              </>
            )}
          </div>
        )}
        {!setup ? (
        <div className="ops-panel-head">
          <div className="ops-search">
            <input
              aria-label="Search stations"
              placeholder="Search by station name or number"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {isCandidate ? (
            <select aria-label="Reporting status" value={reporting} onChange={(e) => setReporting(e.target.value as typeof reporting)}>
              <option value="all">All reporting</option>
              <option value="reported">Reported</option>
              <option value="pending">Pending</option>
            </select>
          ) : null}
          <select
            aria-label="Agent coverage"
            value={coverage}
            onChange={(e) => setCoverage(e.target.value)}
          >
            <option value="all">All assignment</option>
            <option value="assigned">Assigned</option>
            <option value="unassigned">Unassigned</option>
          </select>
        </div>
        ) : null}
        {loading ? (
          <p role="status">Loading stations…</p>
        ) : !filtered.length ? (
          setup || partyView ? <EmptyState title="No matching stations" body={setup ? "Adjust the search or add a station for this constituency." : "Adjust the election, halqa, or search."} /> : <p>No matching stations.</p>
        ) : (
          <div className={setup || partyView ? "setup-table-wrap" : "ops-table-wrap sa-table-wrap"}>
            <table className={isCandidate ? "sa-table" : setup || partyView ? "setup-table" : "ops-table"}>
              <thead>
                <tr>
                  {isCandidate ? (
                    <>
                      <th>Polling Station Number</th>
                      <th>Station Name</th>
                      <th>Constituency / Halqa</th>
                      <th>Assigned Polling Agent</th>
                      <th>Reported Candidate Votes</th>
                      <th>Reporting Status</th>
                      <th>Form-45 Evidence Status</th>
                      <th>Actions</th>
                    </>
                  ) : partyView ? (
                    <>
                      <th>Station Number / Name</th>
                      <th>Constituency / Halqa</th>
                      <th>District</th>
                      <th>Assigned Agents</th>
                      <th>Actions</th>
                    </>
                  ) : setup ? (
                    <>
                      <th>Station Number</th>
                      <th>Station Name</th>
                      <th>Constituency / Halqa</th>
                      <th>District</th>
                      <th>Registered Voters</th>
                      <th>Actions</th>
                    </>
                  ) : (
                    <>
                      <th>Station</th>
                      <th>District</th>
                      <th>Active agents</th>
                      <th>Actions</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {visible.map((s) => (
                  <tr key={s.id}>
                    {isCandidate ? (
                      <>
                        <td>{s.stationNumber}</td>
                        <td>{s.name}</td>
                        <td>{halqa}</td>
                        <td>
                          {s.assignments.length
                            ? s.assignments.map((a) => a.user.fullName).join(", ")
                            : "Unassigned"}
                        </td>
                        <td>
                          {s.reportingStatus === "reported" && s.votes !== null
                            ? s.votes
                            : "Pending"}
                        </td>
                        <td>{s.reportingStatus === "reported" ? "Reported" : "Pending"}</td>
                        <td>{s.photoStatus}</td>
                        <td>
                          <Link className="button secondary" to={`/candidate/stations/${s.id}`}>
                            Details
                          </Link>
                          {canAssign ? (
                            <button className="button secondary" onClick={() => open("assign", s)}>
                              Assign
                            </button>
                          ) : null}
                        </td>
                      </>
                    ) : partyView ? (
                      <>
                        <td>
                          <strong>{s.stationNumber}</strong>
                          <div className="sa-cell-meta setup-clip" title={s.name}>{s.name}</div>
                        </td>
                        <td><span className="setup-clip" title={halqa}>{halqa}</span></td>
                        <td>{s.district}</td>
                        <td>
                          {s.assignments.length
                            ? s.assignments.map((assignment) => assignment.user.fullName).join(", ")
                            : "Unassigned"}
                        </td>
                        <td>
                          <button className="button secondary small" onClick={() => open("details", s)}>View Details</button>
                        </td>
                      </>
                    ) : setup ? (
                      <>
                        <td>{s.stationNumber}</td>
                        <td><span className="setup-clip" title={s.name}>{s.name}</span></td>
                        <td><span className="setup-clip" title={halqa}>{halqa}</span></td>
                        <td>{s.district}</td>
                        <td>{s.registeredVoters.toLocaleString()}</td>
                        <td>
                          <button className="button secondary small" onClick={() => open("details", s)}>View Details</button>
                        </td>
                      </>
                    ) : (
                      <>
                    <td>
                      <strong>
                        {s.stationNumber} · {s.name}
                      </strong>
                    </td>
                    <td>{s.district}</td>
                    <td>
                      {!s.assignments.length
                        ? "Unassigned"
                        : s.assignments.map((a) => (
                            <div key={a.id}>
                              {a.user.fullName}
                              {teams && canAssign && (
                                <>
                                  <button
                                    className="button secondary"
                                    onClick={() => open("assign", s, a)}
                                  >
                                    Reassign
                                  </button>
                                  <button
                                    disabled={busy}
                                    className="button secondary"
                                    onClick={() =>
                                      run(async () => {
                                        await api.file(base + "/assignments/" + a.id, {
                                          method: "DELETE",
                                        });
                                        saved("Agent unassigned.");
                                      })
                                    }
                                  >
                                    Unassign
                                  </button>
                                </>
                              )}
                            </div>
                          ))}
                    </td>
                    <td>
                      <button className="button secondary" onClick={() => open("details", s)}>
                        Details
                      </button>
                      {canAssign && (
                        <button className="button secondary" onClick={() => open("assign", s)}>
                          Assign
                        </button>
                      )}
                    </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {setup || partyView ? <SetupPager page={currentPage} pages={pages} total={filtered.length} onPage={setPage} /> : null}
      </section>
    </>
  );
  return setup ? <div className="station-setup">{content}</div> : content;
}
