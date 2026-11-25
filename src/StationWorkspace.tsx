import { useEffect, useState, type FormEvent } from "react";
import { api, authStorage } from "./api";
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

export function StationWorkspace({ teams }: { teams: boolean }) {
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
          select(rows[0]?.id || "");
          if (!rows.length) setError("No authorized contests are available.");
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, []);
  return (
    <div className="station-workspace">
      <div className="ops-page-title">
        <div>
          <div className="ops-breadcrumbs">Election Command / Operations</div>
          <h1>{teams ? "Teams & appointments" : "Polling-station operations"}</h1>
        </div>
      </div>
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
      {error && <p role="status">{error}</p>}
      {id && (
        <StationPanel key={id + teams} context={contexts.find((c) => c.id === id)!} teams={teams} />
      )}
    </div>
  );
}
function StationPanel({ context, teams }: { context: Context; teams: boolean }) {
  const role = authStorage.getUser()?.role,
    base = "/polling/contests/" + context.id;
  const writable = role !== "POLLING_AGENT" && context.constituency.election.status !== "ARCHIVED",
    canAssign = writable && role !== "SUPER_ADMIN";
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
    [coverage, setCoverage] = useState("all"),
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
  const filtered = stations.filter(
    (s) =>
      (coverage === "all" || (coverage === "assigned") === Boolean(s.assignments.length)) &&
      [s.stationNumber, s.name, s.district, s.area]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  return (
    <>
      <div className="ops-stat-grid four">
        {[
          [stations.length, "Stations"],
          [assigned, "Assigned stations"],
          [stations.length - assigned, "Unassigned stations"],
          [stations.reduce((n, s) => n + s.assignments.length, 0), "Active assignments"],
        ].map(([n, label]) => (
          <div key={label} className="ops-stat">
            <strong>{n}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <section className="ops-panel">
        <div className="ops-panel-head">
          <h2>{teams ? "Station appointment matrix" : "Polling stations"}</h2>
          <div className="ops-title-actions">
            {writable && (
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
                <button className={teams && canAssign ? "button secondary" : "button primary"} onClick={() => open("station")}>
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
        </div>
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
                  {Object.entries(fields).map(([key, label]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>{String(station[key as keyof typeof fields] ?? "—")}</dd>
                    </div>
                  ))}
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
        <div className="ops-panel-head">
          <div className="ops-search">
            <input
              aria-label="Search stations"
              placeholder="Search stations"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select
            aria-label="Agent coverage"
            value={coverage}
            onChange={(e) => setCoverage(e.target.value)}
          >
            <option value="all">All stations</option>
            <option value="assigned">Assigned</option>
            <option value="unassigned">Unassigned</option>
          </select>
        </div>
        {loading ? (
          <p>Loading stations…</p>
        ) : !filtered.length ? (
          <p>No matching stations.</p>
        ) : (
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th>Station</th>
                  <th>District</th>
                  <th>Active agents</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => (
                  <tr key={s.id}>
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
