import { useEffect, useState, type FormEvent } from "react";
import { api, authStorage } from "./api";

type Area = "elections" | "constituencies" | "contests" | "candidates";
type Election = {
  id: string;
  title: string;
  date: string;
  type: string;
  status: string;
  isSynthetic: boolean;
};
type Seat = {
  id: string;
  name: string;
  code: string;
  election: Election;
  province: string;
  district: string;
  assembly: string;
  registeredVoters: number;
};
type Contest = {
  id: string;
  contestTitle: string;
  constituency: Seat;
  candidates: { candidateName: string; partyName: string; ballotNumber: number }[];
};
type Candidate = {
  id: string;
  user: { fullName: string; status: string };
  organization: { name: string };
  assignedContest: Contest | null;
  electoralSymbol: string | null;
};
type Row = Election | Seat | Contest | Candidate;
const labels = {
  elections: "Election registry",
  constituencies: "Constituency workspace",
  contests: "Election contests",
  candidates: "Candidate directory",
};
const singular = {
  elections: "election",
  constituencies: "constituency",
  contests: "contest",
  candidates: "assignment",
};
const types = ["NATIONAL_ASSEMBLY", "PROVINCIAL_ASSEMBLY", "LOCAL_GOVERNMENT"];
const states = ["DRAFT", "SCHEDULED", "POLLING_ACTIVE", "POLLING_CONCLUDED", "ARCHIVED"];
const pretty = (s: string) => s.replace(/_/g, " ").toLowerCase();
function name(row: Row) {
  if ("title" in row) return row.title;
  if ("code" in row) return row.code + " · " + row.name;
  if ("contestTitle" in row) return row.contestTitle;
  return row.user.fullName;
}
function details(row: Row): Record<string, string | number> {
  if ("title" in row)
    return {
      Type: pretty(row.type),
      Date: row.date.slice(0, 10),
      Status: pretty(row.status),
      Dataset: row.isSynthetic ? "Demonstration" : "Reference",
    };
  if ("code" in row)
    return {
      Election: row.election.title,
      Assembly: row.assembly,
      Province: row.province,
      District: row.district,
      "Registered voters": row.registeredVoters,
    };
  if ("contestTitle" in row)
    return {
      Election: row.constituency.election.title,
      Constituency: name(row.constituency),
      Participants: row.candidates.length,
    };
  return {
    Party: row.organization.name,
    Election: row.assignedContest?.constituency.election.title || "Unassigned",
    Constituency: row.assignedContest?.constituency.code || "—",
    Contest: row.assignedContest?.contestTitle || "—",
    Status: pretty(row.user.status),
  };
}
export async function options<T>(area: Area, query = ""): Promise<T[]> {
  const result: T[] = [];
  for (let page = 1; ; page++) {
    const response = await api.get("/" + area + "?limit=100&page=" + page + "&" + query);
    result.push(...response.items);
    if (result.length >= response.total || !response.items.length) return result;
  }
}
function Editor({
  area,
  row,
  onSave,
  onClose,
}: {
  area: Area;
  row: Row | null;
  onSave: () => void;
  onClose: () => void;
}) {
  const [choices, setChoices] = useState<Row[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const source =
      area === "candidates"
        ? "contests"
        : !row && area === "constituencies"
          ? "elections"
          : !row && area === "contests"
            ? "constituencies"
            : null;
    if (source)
      options<Row>(source)
        .then((items) => {
          if (live) setChoices(items);
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    return () => {
      live = false;
    };
  }, [area, row]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data: Record<string, unknown> = Object.fromEntries(new FormData(event.currentTarget));
    if ("registeredVoters" in data) data.registeredVoters = Number(data.registeredVoters);
    if ("isSynthetic" in data) data.isSynthetic = true;
    setBusy(true);
    setError("");
    try {
      if (row)
        await api.patch(
          "/" + area + "/" + row.id + (area === "candidates" ? "/assignment" : ""),
          data,
        );
      else await api.post("/" + area, data);
      onSave();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const field = (key: string, label: string, type = "text") => (
    <label key={key}>
      {label}
      <input
        required
        name={key}
        type={type}
        min={type === "number" ? 0 : undefined}
        defaultValue={
          row && key in row
            ? String(Reflect.get(row, key)).slice(0, type === "date" ? 10 : undefined)
            : undefined
        }
      />
    </label>
  );
  const select = (key: string, label: string) => (
    <label>
      {label}
      <select required name={key} defaultValue="">
        <option value="" disabled>
          Select {label.toLowerCase()}
        </option>
        {choices
          .filter(
            (r) =>
              area !== "candidates" ||
              ("constituency" in r && r.constituency.election.status === "SCHEDULED"),
          )
          .map((r) => (
            <option key={r.id} value={r.id}>
              {name(r)}
              {"constituency" in r
                ? " · " + r.constituency.code + " · " + r.constituency.election.title
                : ""}
            </option>
          ))}
      </select>
    </label>
  );
  return (
    <form className="ops-panel" onSubmit={save}>
      <div className="ops-panel-head">
        <h2>
          {row ? "Update" : "New"} {singular[area]}
        </h2>
      </div>
      <div className="ops-context-bar">
        {area === "elections" && (
          <>
            {field("title", "Election title")}
            {field("date", "Election date", "date")}
            <label>
              Election type
              <select name="type" defaultValue={row && "type" in row ? row.type : types[0]}>
                {types.map((t) => (
                  <option key={t} value={t}>
                    {pretty(t)}
                  </option>
                ))}
              </select>
            </label>
            {!row && (
              <label>
                <input name="isSynthetic" type="checkbox" /> Demonstration election
              </label>
            )}
          </>
        )}
        {area === "constituencies" && (
          <>
            {!row && select("electionId", "Election")}
            {field("code", "Code")}
            {field("name", "Name")}
            {field("assembly", "Assembly")}
            {field("province", "Province or territory")}
            {field("district", "District")}
            {field("registeredVoters", "Registered voters", "number")}
          </>
        )}
        {area === "contests" && (
          <>
            {!row && select("constituencyId", "Constituency")}
            {field("contestTitle", "Contest title")}
          </>
        )}
        {area === "candidates" && select("contestId", "Scheduled contest")}
        <button className="button primary" disabled={busy}>
          Save
        </button>
        <button type="button" className="button secondary" onClick={onClose}>
          Cancel
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function RegistryWorkspace({ initial }: { initial: Area }) {
  const [area, setArea] = useState(initial),
    [rows, setRows] = useState<Row[]>([]),
    [total, setTotal] = useState(0);
  const [page, setPage] = useState(1),
    [filters, setFilters] = useState<Record<string, string>>({}),
    [version, reload] = useState(0);
  const [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [selected, setSelected] = useState<Row | null>(null);
  const [editing, setEditing] = useState(false),
    [elections, setElections] = useState<Election[]>([]);
  const role = authStorage.getUser()?.role,
    admin = role === "SUPER_ADMIN";
  useEffect(() => {
    let live = true;
    options<Election>("elections")
      .then((r) => {
        if (live) setElections(r);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [version]);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    setRows([]);
    const query = new URLSearchParams({
      page: String(page),
      ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
    });
    api
      .get("/" + area + "?" + query)
      .then((r) => {
        if (live) {
          setRows(r.items);
          setTotal(r.total);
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
  }, [area, page, filters, version]);
  function filter(key: string, value: string) {
    setFilters({ ...filters, [key]: value });
    setPage(1);
    setSelected(null);
    setEditing(false);
  }
  function changeArea(next: Area) {
    setArea(next);
    setPage(1);
    setFilters({});
    setSelected(null);
    setEditing(false);
  }
  function saved() {
    setEditing(false);
    setSelected(null);
    reload((v) => v + 1);
  }
  async function status(row: Election, next: string) {
    try {
      await api.patch("/elections/" + row.id + "/status", { status: next });
      saved();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <>
      <div className="ops-page-title">
        <div>
          <div className="ops-breadcrumbs">Election Command / {labels[area]}</div>
          <h1>{labels[area]}</h1>
        </div>
        <div className="ops-title-actions">
          {initial === "constituencies" && (
            <button
              className="button secondary"
              onClick={() => changeArea(area === "contests" ? "constituencies" : "contests")}
            >
              {area === "contests" ? "Constituencies" : "Election contests"}
            </button>
          )}
          {admin && area !== "candidates" && (
            <button
              className="button primary"
              onClick={() => {
                setSelected(null);
                setEditing(true);
              }}
            >
              New {singular[area]}
            </button>
          )}
        </div>
      </div>
      {editing && (
        <Editor
          key={selected?.id || area}
          area={area}
          row={selected}
          onSave={saved}
          onClose={() => setEditing(false)}
        />
      )}
      <section className="ops-panel">
        <div className="ops-panel-head">
          <h2>{labels[area]}</h2>
          <div className="ops-search">
            <input
              aria-label="Search records"
              placeholder={"Search " + area}
              value={filters.search || ""}
              onChange={(e) => filter("search", e.target.value)}
            />
          </div>
        </div>
        {area !== "elections" && (
          <div className="ops-context-bar">
            <select
              aria-label="Filter by election"
              value={filters.electionId || ""}
              onChange={(e) => filter("electionId", e.target.value)}
            >
              <option value="">All elections</option>
              {elections.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
            {["assembly", "province", "district"].map((key) => (
              <input
                key={key}
                aria-label={"Filter by " + key}
                placeholder={"Filter by " + key}
                value={filters[key] || ""}
                onChange={(e) => filter(key, e.target.value)}
              />
            ))}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {loading ? (
          <p role="status">Loading records…</p>
        ) : !rows.length && !error ? (
          <p>No matching records.</p>
        ) : null}
        <div className={area === "elections" ? "election-cards" : "candidate-directory"}>
          {rows.map((row) => (
            <article className={area === "elections" ? "election-card" : undefined} key={row.id}>
              <div className="candidate-card-head">
                <h3>{name(row)}</h3>
              </div>
              <dl>
                {Object.entries(details(row)).map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <button
                className="button secondary"
                onClick={() => {
                  setSelected(row);
                  setEditing(false);
                }}
              >
                View details
              </button>
            </article>
          ))}
        </div>
        {selected && !editing && (
          <div className="ops-panel">
            <div className="ops-panel-head">
              <h2>{name(selected)}</h2>
              <button className="button secondary" onClick={() => setSelected(null)}>
                Close
              </button>
            </div>
            <dl>
              {Object.entries(details(selected)).map(([key, v]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {"electoralSymbol" in selected && (
              <p>Electoral symbol · {selected.electoralSymbol || "Unspecified"}</p>
            )}
            {"candidates" in selected &&
              selected.candidates.map((c) => (
                <p key={c.ballotNumber}>
                  {c.ballotNumber} · {c.candidateName} · {c.partyName}
                </p>
              ))}
            {((admin && area !== "candidates") ||
              (role === "PARTY_ADMIN" && area === "candidates")) && (
              <button className="button secondary" onClick={() => setEditing(true)}>
                Update {singular[area]}
              </button>
            )}
            {admin && "status" in selected && selected.status !== "ARCHIVED" && (
              <>
                {selected.status !== "POLLING_CONCLUDED" && (
                  <button
                    className="button primary"
                    onClick={() => status(selected, states[states.indexOf(selected.status) + 1])}
                  >
                    Move to {pretty(states[states.indexOf(selected.status) + 1])}
                  </button>
                )}
                <button className="button secondary" onClick={() => status(selected, "ARCHIVED")}>
                  Archive election
                </button>
              </>
            )}
          </div>
        )}
        <div className="ops-panel-head">
          <button
            className="button secondary"
            disabled={page === 1}
            onClick={() => {
              setPage(page - 1);
              setSelected(null);
            }}
          >
            Previous
          </button>
          <span>
            Page {page} of {Math.max(1, Math.ceil(total / 20))}
          </span>
          <button
            className="button secondary"
            disabled={page * 20 >= total}
            onClick={() => {
              setPage(page + 1);
              setSelected(null);
            }}
          >
            Next
          </button>
        </div>
      </section>
    </>
  );
}
