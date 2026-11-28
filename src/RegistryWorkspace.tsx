import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, authStorage } from "./api";
import { DetailGrid, DetailLayout, DetailSection, EmptyState, SetupBadge, SetupPager } from "./ui";
import { useShell } from "./AppShell";
import { rolePrefix } from "./routing";

type Area = "elections" | "constituencies";
type Catalog = Area;
type Election = {
  id: string;
  title: string;
  date: string;
  type: string;
  status: string;
  isSynthetic: boolean;
  constituencies?: {
    id: string;
    code: string;
    name: string;
    assembly: string;
    province: string;
    district: string;
    registeredVoters: number;
    contests?: { id: string; contestTitle: string }[];
  }[];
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
  contests?: { id: string; contestTitle: string }[];
};
type Row = Election | Seat;
const labels: Record<Area, string> = {
  elections: "Elections",
  constituencies: "Constituencies",
};
const singular: Record<Area, string> = {
  elections: "election",
  constituencies: "constituency",
};
const types = ["NATIONAL_ASSEMBLY", "PROVINCIAL_ASSEMBLY", "LOCAL_GOVERNMENT"] as const;
const typeLabels: Record<(typeof types)[number], string> = {
  NATIONAL_ASSEMBLY: "National Assembly",
  PROVINCIAL_ASSEMBLY: "Provincial Assembly",
  LOCAL_GOVERNMENT: "Local Government",
};
const states = ["DRAFT", "SCHEDULED", "POLLING_ACTIVE", "POLLING_CONCLUDED", "ARCHIVED"];
const assemblies = [
  ["National Assembly", "NATIONAL_ASSEMBLY"],
  ["Provincial Assembly", "PROVINCIAL_ASSEMBLY"],
  ["Local Government", "LOCAL_GOVERNMENT"],
] as const;
const provinces = [
  "Punjab",
  "Sindh",
  "Khyber Pakhtunkhwa",
  "Balochistan",
  "Islamabad",
  "Gilgit-Baltistan",
  "AJK",
];
const pretty = (s: string) => s.replace(/_/g, " ").toLowerCase();
const statusLabels: Record<string, string> = {
  DRAFT: "Draft",
  SCHEDULED: "Scheduled",
  POLLING_ACTIVE: "Polling Active",
  POLLING_CONCLUDED: "Polling Concluded",
  ARCHIVED: "Archived",
};
function statusLabel(value: string) {
  return statusLabels[value] || value.replace(/_/g, " ");
}
function typeLabel(value: string) {
  return typeLabels[value as keyof typeof typeLabels] || value.replace(/_/g, " ");
}
function compactDate(iso: string) {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  if (!year || !month || !day) return iso.slice(0, 10);
  return `${day} ${months[month - 1]} ${year}`;
}
function statusTone(value: string): "green" | "amber" | "gray" {
  if (value === "POLLING_ACTIVE") return "green";
  if (value === "SCHEDULED" || value === "DRAFT") return "amber";
  return "gray";
}
function name(row: Row) {
  if ("title" in row) return row.title;
  return row.code + " · " + row.name;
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
      "Election contest": row.contests?.map((contest) => contest.contestTitle).join("; ") || "Not created",
    };
  return {};
}
async function options<T>(catalog: Catalog, query = ""): Promise<T[]> {
  const result: T[] = [];
  for (let page = 1; ; page++) {
    const response = await api.get("/" + catalog + "?limit=100&page=" + page + "&" + query);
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
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data: Record<string, unknown> = Object.fromEntries(new FormData(event.currentTarget));
    if ("registeredVoters" in data) data.registeredVoters = Number(data.registeredVoters);
    setBusy(true);
    setError("");
    try {
      if (row) await api.patch("/" + area + "/" + row.id, data);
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
  return (
    <form className="ops-panel" onSubmit={save}>
      <div className="ops-panel-head">
        <h2>
          {row ? "Update" : "New"} {singular[area]}
        </h2>
      </div>
      <div className="ops-context-bar">
        {area === "constituencies" && row && (
          <>
            {field("code", "Code")}
            {field("name", "Name")}
            {field("assembly", "Assembly")}
            {field("province", "Province or territory")}
            {field("district", "District")}
            {field("registeredVoters", "Registered voters", "number")}
          </>
        )}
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

function ElectionFormModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { notify } = useShell();
  const titleRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [type, setType] = useState<(typeof types)[number]>(types[0]);
  const [isSynthetic, setIsSynthetic] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const problems: Record<string, string> = {};
    if (!title.trim()) problems.title = "Election title is required.";
    if (!date) problems.date = "Election date is required.";
    if (!types.includes(type)) problems.type = "Election type is required.";
    setFieldErrors(problems);
    if (Object.keys(problems).length) return;
    setBusy(true);
    setError("");
    try {
      await api.post("/elections", {
        title: title.trim(),
        date,
        type,
        ...(isSynthetic ? { isSynthetic: true } : {}),
      });
      notify("Election created.");
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the election.");
      setBusy(false);
    }
  }

  return (
    <div className="election-modal-backdrop">
      <form
        className="election-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-election-title"
        noValidate
        onSubmit={save}
      >
        <header className="election-modal-head">
          <h2 id="new-election-title">New election</h2>
          <p>Create an election in the registry. This does not change existing elections.</p>
        </header>
        <div className="election-modal-body">
          <div className="election-form-grid">
            <label htmlFor="election-title">
              Election title
              <input
                id="election-title"
                ref={titleRef}
                name="title"
                value={title}
                placeholder="Enter the election title"
                required
                aria-invalid={Boolean(fieldErrors.title)}
                aria-describedby={fieldErrors.title ? "election-title-error" : undefined}
                onChange={(event) => setTitle(event.target.value)}
              />
              {fieldErrors.title ? <span id="election-title-error">{fieldErrors.title}</span> : null}
            </label>
            <div className="election-form-row">
              <label htmlFor="election-date">
                Election date
                <input
                  id="election-date"
                  name="date"
                  type="date"
                  value={date}
                  required
                  aria-invalid={Boolean(fieldErrors.date)}
                  aria-describedby={fieldErrors.date ? "election-date-error" : undefined}
                  onChange={(event) => setDate(event.target.value)}
                />
                {fieldErrors.date ? <span id="election-date-error">{fieldErrors.date}</span> : null}
              </label>
              <label htmlFor="election-type">
                Election type
                <select
                  id="election-type"
                  name="type"
                  value={type}
                  required
                  aria-invalid={Boolean(fieldErrors.type)}
                  onChange={(event) => setType(event.target.value as (typeof types)[number])}
                >
                  {types.map((item) => (
                    <option key={item} value={item}>
                      {typeLabels[item]}
                    </option>
                  ))}
                </select>
                {fieldErrors.type ? <span>{fieldErrors.type}</span> : null}
              </label>
            </div>
            <label className="election-check" htmlFor="election-demo">
              <input
                id="election-demo"
                name="isSynthetic"
                type="checkbox"
                checked={isSynthetic}
                onChange={(event) => setIsSynthetic(event.target.checked)}
              />
              <span>
                <strong>Demonstration election</strong>
                <small>Use this for testing and demonstration. It stays separate from reference elections.</small>
              </span>
            </label>
          </div>
          {error ? <p className="election-modal-error" role="alert">{error}</p> : null}
        </div>
        <footer className="election-modal-foot">
          <button type="button" className="button secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </footer>
      </form>
    </div>
  );
}

function portalBase(role?: string) {
  if (role === "SUPER_ADMIN" || role === "PARTY_ADMIN" || role === "CANDIDATE" || role === "POLLING_AGENT")
    return rolePrefix(role);
  return "";
}

export function ConstituencyCreatePage() {
  const navigate = useNavigate();
  const { notify } = useShell();
  const electionRef = useRef<HTMLSelectElement>(null);
  const [elections, setElections] = useState<Election[]>([]);
  const [loadError, setLoadError] = useState("");
  const [electionId, setElectionId] = useState("");
  const [code, setCode] = useState("");
  const [seatName, setSeatName] = useState("");
  const [assembly, setAssembly] = useState("");
  const [province, setProvince] = useState("");
  const [district, setDistrict] = useState("");
  const [registeredVoters, setRegisteredVoters] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const directory = portalBase(authStorage.getUser()?.role) + "/constituencies";

  useEffect(() => {
    let live = true;
    options<Election>("elections")
      .then((rows) => {
        if (live) setElections(rows.filter((row) => row.status !== "ARCHIVED"));
      })
      .catch((e) => {
        if (live) setLoadError(e instanceof Error ? e.message : "Could not load elections.");
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    electionRef.current?.focus();
  }, []);

  function chooseElection(id: string) {
    setElectionId(id);
    const election = elections.find((row) => row.id === id);
    const match = assemblies.find(([, type]) => type === election?.type);
    setAssembly(match ? match[0] : "");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const election = elections.find((row) => row.id === electionId);
    const expected = assemblies.find(([, type]) => type === election?.type)?.[0];
    const voters = registeredVoters.trim();
    const problems: Record<string, string> = {};
    if (!electionId) problems.electionId = "Election is required.";
    if (!code.trim()) problems.code = "Constituency code is required.";
    if (!seatName.trim()) problems.name = "Constituency name is required.";
    if (!assembly) problems.assembly = "Assembly is required.";
    else if (expected && assembly !== expected)
      problems.assembly = "Assembly must match the selected election type.";
    if (!province) problems.province = "Province or territory is required.";
    if (!district.trim()) problems.district = "District is required.";
    if (voters && (!/^\d+$/.test(voters) || Number(voters) < 0))
      problems.registeredVoters = "Registered voters must be a whole number of zero or more.";
    setFieldErrors(problems);
    setError("");
    if (Object.keys(problems).length) return;
    setBusy(true);
    const storedCode = code.trim().toUpperCase();
    try {
      await api.post("/constituencies", {
        electionId,
        code: storedCode,
        name: seatName.trim(),
        assembly,
        province,
        district: district.trim(),
        ...(voters ? { registeredVoters: Number(voters) } : {}),
      });
      notify("Constituency created.");
      navigate(directory, { state: { search: storedCode } });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create this constituency.");
      setBusy(false);
    }
  }

  return (
    <section className="constituency-create">
      <form className="election-modal constituency-create-card" noValidate onSubmit={save}>
        <header className="election-modal-head">
          <h1>Create New Constituency</h1>
          <p>
            Add a constituency to an existing election. Its election contest is created automatically as
            the election title and constituency code.
          </p>
        </header>
        <div className="election-modal-body">
          <div className="election-form-grid">
            <label>
              Election *
              <select
                ref={electionRef}
                required
                value={electionId}
                aria-invalid={Boolean(fieldErrors.electionId)}
                onChange={(event) => chooseElection(event.target.value)}
              >
                <option value="">Select an election</option>
                {elections.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.title} · {typeLabels[row.type as (typeof types)[number]] || pretty(row.type)}
                  </option>
                ))}
              </select>
              {fieldErrors.electionId ? <span>{fieldErrors.electionId}</span> : null}
            </label>
            <div className="election-form-row">
              <label>
                Constituency code *
                <input
                  required
                  value={code}
                  placeholder="NA-999"
                  aria-invalid={Boolean(fieldErrors.code)}
                  onChange={(event) => setCode(event.target.value)}
                />
                {fieldErrors.code ? <span>{fieldErrors.code}</span> : null}
              </label>
              <label>
                Constituency name *
                <input
                  required
                  value={seatName}
                  placeholder="Enter the full constituency name"
                  aria-invalid={Boolean(fieldErrors.name)}
                  onChange={(event) => setSeatName(event.target.value)}
                />
                {fieldErrors.name ? <span>{fieldErrors.name}</span> : null}
              </label>
            </div>
            <div className="election-form-row">
              <label>
                Assembly *
                <select
                  required
                  value={assembly}
                  aria-invalid={Boolean(fieldErrors.assembly)}
                  onChange={(event) => setAssembly(event.target.value)}
                >
                  <option value="">Select an assembly</option>
                  {assemblies.map(([label]) => (
                    <option key={label} value={label}>
                      {label}
                    </option>
                  ))}
                </select>
                {fieldErrors.assembly ? <span>{fieldErrors.assembly}</span> : null}
              </label>
              <label>
                Province or territory *
                <select
                  required
                  value={province}
                  aria-invalid={Boolean(fieldErrors.province)}
                  onChange={(event) => setProvince(event.target.value)}
                >
                  <option value="">Select a province or territory</option>
                  {provinces.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                {fieldErrors.province ? <span>{fieldErrors.province}</span> : null}
              </label>
            </div>
            <div className="election-form-row">
              <label>
                District *
                <input
                  required
                  value={district}
                  placeholder="Enter the district"
                  aria-invalid={Boolean(fieldErrors.district)}
                  onChange={(event) => setDistrict(event.target.value)}
                />
                {fieldErrors.district ? <span>{fieldErrors.district}</span> : null}
              </label>
              <label>
                Registered voters
                <input
                  inputMode="numeric"
                  value={registeredVoters}
                  placeholder="Optional"
                  aria-invalid={Boolean(fieldErrors.registeredVoters)}
                  onChange={(event) => setRegisteredVoters(event.target.value)}
                />
                {fieldErrors.registeredVoters ? <span>{fieldErrors.registeredVoters}</span> : null}
              </label>
            </div>
          </div>
          {loadError ? <p className="election-modal-error" role="alert">{loadError}</p> : null}
          {error ? <p className="election-modal-error" role="alert">{error}</p> : null}
        </div>
        <footer className="election-modal-foot">
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => navigate(directory)}
          >
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? "Creating…" : "Create Constituency"}
          </button>
        </footer>
      </form>
    </section>
  );
}

export function RegistryWorkspace({ initial, selectedId }: { initial: Area; selectedId?: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const area = initial;
  const [rows, setRows] = useState<Row[]>([]),
    [total, setTotal] = useState(0);
  const [page, setPage] = useState(1),
    [filters, setFilters] = useState<Record<string, string>>(() => {
      const search = (location.state as { search?: string } | null)?.search;
      const initial: Record<string, string> = {};
      if (search) initial.search = search;
      return initial;
    }),
    [version, reload] = useState(0);
  const [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [selected, setSelected] = useState<Row | null>(null);
  const [editing, setEditing] = useState(false),
    [elections, setElections] = useState<Election[]>([]);
  const [detail, setDetail] = useState<Election | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [seat, setSeat] = useState<Seat | null>(null);
  const [seatLoading, setSeatLoading] = useState(false);
  const [seatError, setSeatError] = useState("");
  const role = authStorage.getUser()?.role,
    admin = role === "SUPER_ADMIN";
  const electionTable = admin || (role === "PARTY_ADMIN" && area === "elections");
  const showingElection = area === "elections" && Boolean(selectedId);
  const showingSeat = admin && area === "constituencies" && Boolean(selectedId);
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
  useEffect(() => {
    if (!selectedId || !rows.length || area === "elections" || showingSeat) return;
    const match = rows.find((row) => row.id === selectedId);
    if (match) setSelected(match);
  }, [selectedId, rows, area, showingSeat]);
  useEffect(() => {
    if (!showingElection || !selectedId) {
      setDetail(null);
      setDetailError("");
      setDetailLoading(false);
      return;
    }
    let live = true;
    setDetailLoading(true);
    setDetailError("");
    api
      .get("/elections/" + selectedId)
      .then((row: Election) => {
        if (live) setDetail(row);
      })
      .catch((e) => {
        if (!live) return;
        setDetail(null);
        const message = e instanceof Error ? e.message : "Could not load this election.";
        setDetailError(message === "Not Found" ? "You cannot view this election." : message);
      })
      .finally(() => {
        if (live) setDetailLoading(false);
      });
    return () => {
      live = false;
    };
  }, [showingElection, selectedId, version]);
  useEffect(() => {
    if (!showingSeat || !selectedId) {
      setSeat(null);
      setSeatError("");
      setSeatLoading(false);
      return;
    }
    let live = true;
    setSeatLoading(true);
    setSeatError("");
    api
      .get("/constituencies/" + selectedId)
      .then((row: Seat) => {
        if (live) setSeat(row);
      })
      .catch((e) => {
        if (!live) return;
        setSeat(null);
        const message = e instanceof Error ? e.message : "Could not load this constituency.";
        setSeatError(message === "Not Found" ? "You cannot view this constituency." : message);
      })
      .finally(() => {
        if (live) setSeatLoading(false);
      });
    return () => {
      live = false;
    };
  }, [showingSeat, selectedId, version]);
  function filter(key: string, value: string) {
    setFilters({ ...filters, [key]: value });
    setPage(1);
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
      const message = (e as Error).message;
      if (showingElection) setDetailError(message);
      else setError(message);
    }
  }
  return (
    <>
      {!showingElection && !showingSeat && (
      <div className="ops-page-title">
        <div>
          <h1>{showingElection ? "Election details" : labels[area]}</h1>
        </div>
        <div className="ops-title-actions">
          {admin && (area === "elections" || area === "constituencies") && !showingElection && (
            <button
              className="button primary"
              onClick={() => {
                if (area === "constituencies") {
                  navigate(portalBase(role) + "/constituencies/new");
                  return;
                }
                setSelected(null);
                setEditing(true);
              }}
            >
              {area === "elections" ? "New Election" : "New Constituency"}
            </button>
          )}
        </div>
      </div>
      )}
      {showingElection && (
        <ElectionDetail
          loading={detailLoading}
          error={detailError}
          election={detail}
          admin={admin}
          onBack={() => navigate(portalBase(role) + "/elections")}
          onStatus={(next) => detail && status(detail, next)}
        />
      )}
      {editing && area === "elections" && (
        <ElectionFormModal onClose={() => setEditing(false)} onCreated={saved} />
      )}
      {showingSeat && (
        <ConstituencyDetail
          loading={seatLoading}
          error={seatError}
          seat={seat}
          editing={editing}
          onBack={() => navigate(portalBase(role) + "/constituencies")}
          onEdit={() => setEditing(true)}
        />
      )}
      {editing && area === "constituencies" && (selected || seat) && (
        <Editor
          key={(seat || selected)?.id || area}
          area={area}
          row={seat || selected}
          onSave={saved}
          onClose={() => setEditing(false)}
        />
      )}
      {!showingElection && !showingSeat && <section className={electionTable ? "setup-panel" : "ops-panel"}>
        {electionTable ? (
          <div className="setup-toolbar">
            <input
              aria-label={area === "elections" ? "Search Elections" : "Search Constituencies"}
              placeholder={area === "elections" ? "Search Elections" : "Search Constituencies"}
              value={filters.search || ""}
              onChange={(e) => filter("search", e.target.value)}
            />
            {area === "constituencies" ? (
              <>
                <select aria-label="Election" value={filters.electionId || ""} onChange={(e) => filter("electionId", e.target.value)}>
                  <option value="">All elections</option>
                  {elections.map((election) => (
                    <option key={election.id} value={election.id}>{election.title}</option>
                  ))}
                </select>
                <select aria-label="Assembly" value={filters.assembly || ""} onChange={(e) => filter("assembly", e.target.value)}>
                  <option value="">All assemblies</option>
                  {assemblies.map(([label]) => (
                    <option key={label} value={label}>{label}</option>
                  ))}
                </select>
                <select aria-label="Province" value={filters.province || ""} onChange={(e) => filter("province", e.target.value)}>
                  <option value="">All provinces</option>
                  {provinces.map((province) => (
                    <option key={province} value={province}>{province}</option>
                  ))}
                </select>
                <input
                  aria-label="District"
                  placeholder="District"
                  value={filters.district || ""}
                  onChange={(e) => filter("district", e.target.value)}
                />
              </>
            ) : null}
          </div>
        ) : (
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
        )}
        {!admin && area !== "elections" && (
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
        {electionTable ? (
          <div className="setup-table-wrap">
            <table className="setup-table">
              <thead>
                <tr>
                  {area === "elections" ? (
                    <>
                      <th>Election Name</th>
                      <th>Election Type</th>
                      <th>Election Date</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </>
                  ) : (
                    <>
                      <th>Constituency Code</th>
                      <th>Constituency Name</th>
                      <th>Election</th>
                      <th>Province</th>
                      <th>District</th>
                      <th>Registered Voters</th>
                      <th>Actions</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {!loading && !rows.length ? (
                  <tr>
                    <td colSpan={area === "elections" ? 5 : 7}>
                      <EmptyState title="No matching records" body={admin ? "Adjust the search or filters, or add a new record." : "No authorized elections match this search."} />
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={row.id}>
                      {"title" in row ? (
                        <>
                          <td>
                            <strong className="setup-clip" title={row.title}>{row.title}</strong>
                            {row.isSynthetic ? <span className="setup-flag">Demonstration</span> : null}
                          </td>
                          <td>{typeLabel(row.type)}</td>
                          <td>{compactDate(row.date)}</td>
                          <td><SetupBadge tone={statusTone(row.status)}>{statusLabel(row.status)}</SetupBadge></td>
                        </>
                      ) : (
                        <>
                          <td>{row.code}</td>
                          <td><span className="setup-clip" title={row.name}>{row.name}</span></td>
                          <td><span className="setup-clip" title={row.election.title}>{row.election.title}</span></td>
                          <td>{row.province}</td>
                          <td><span className="setup-clip" title={row.district}>{row.district}</span></td>
                          <td>{row.registeredVoters.toLocaleString()}</td>
                        </>
                      )}
                      <td>
                        <button
                          type="button"
                          className="button secondary small"
                          onClick={() => {
                            if (area === "elections" && "title" in row) {
                              const base = portalBase(role);
                              if (base) navigate(base + "/elections/" + row.id);
                              return;
                            }
                            if (admin && area === "constituencies" && "code" in row) {
                              navigate(portalBase(role) + "/constituencies/" + row.id);
                              return;
                            }
                            setSelected(row);
                            setEditing(false);
                          }}
                        >
                          View Details
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : null}
        {!electionTable ? <div className={area === "elections" ? "election-cards" : "candidate-directory"}>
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
                  if (area === "elections" && "title" in row) {
                    const base = portalBase(role);
                    if (base) navigate(base + "/elections/" + row.id);
                    return;
                  }
                  setSelected(row);
                  setEditing(false);
                }}
              >
                View details
              </button>
            </article>
          ))}
        </div> : null}
        {selected && !editing && (
          <div className="ops-panel">
            <div className="ops-panel-head">
              <h2>{name(selected)}</h2>
              <button className="button secondary" onClick={() => setSelected(null)}>
                Close
              </button>
            </div>
            <dl>
              {Object.entries(details(selected))
                .filter(([key]) => !(admin && key === "Election contest"))
                .map(([key, v]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
              {admin && "code" in selected ? (
                <div>
                  <dt>Election contests</dt>
                  <dd>
                    {!selected.contests?.length
                      ? "Not created"
                      : selected.contests.map((contest) => (
                          <span key={contest.id} className="setup-clip" title={contest.contestTitle}>
                            {contest.contestTitle}
                          </span>
                        ))}
                  </dd>
                </div>
              ) : null}
            </dl>
            {admin && (area === "elections" || area === "constituencies") && (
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
                    Move to {statusLabel(states[states.indexOf(selected.status) + 1])}
                  </button>
                )}
                <button className="button secondary" onClick={() => status(selected, "ARCHIVED")}>
                  Archive election
                </button>
              </>
            )}
          </div>
        )}
        {electionTable ? (
          <SetupPager
            page={page}
            pages={Math.max(1, Math.ceil(total / 20))}
            total={total}
            onPage={(next) => {
              setPage(next);
              setSelected(null);
            }}
          />
        ) : (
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
        )}
      </section>}
    </>
  );
}

function ElectionDetail({
  loading,
  error,
  election,
  admin,
  onBack,
  onStatus,
}: {
  loading: boolean;
  error: string;
  election: Election | null;
  admin: boolean;
  onBack: () => void;
  onStatus: (next: string) => void;
}) {
  const unavailable = error === "You cannot view this election.";
  return (
    <DetailLayout
      title={election?.title || "Election"}
      subtitle={election ? typeLabel(election.type) : undefined}
      onBack={onBack}
      badge={election ? <SetupBadge tone={statusTone(election.status)}>{statusLabel(election.status)}</SetupBadge> : undefined}
      actions={
        admin && election && election.status !== "ARCHIVED" ? (
          <>
            {election.status !== "POLLING_CONCLUDED" ? (
              <button type="button" className="button primary" onClick={() => onStatus(states[states.indexOf(election.status) + 1])}>
                Move to {statusLabel(states[states.indexOf(election.status) + 1])}
              </button>
            ) : null}
            <button type="button" className="button secondary" onClick={() => onStatus("ARCHIVED")}>
              Archive election
            </button>
          </>
        ) : null
      }
    >
      {loading ? <p role="status">Loading election…</p> : null}
      {error ? <p role="alert">{unavailable ? "You cannot view this election." : error}</p> : null}
      {!loading && !error && !election ? <p>This election could not be found.</p> : null}
      {election ? (
        <>
          <DetailSection title="Election">
            <DetailGrid
              items={[
                { label: "Election name", value: election.title },
                { label: "Election type", value: typeLabel(election.type) },
                { label: "Election date", value: compactDate(election.date) },
                { label: "Status", value: statusLabel(election.status) },
                { label: "Dataset", value: election.isSynthetic ? "Demonstration" : "Reference" },
              ]}
            />
          </DetailSection>
          <DetailSection title="Constituencies">
            {election.constituencies?.length ? (
              <div className="setup-table-wrap">
                <table className="setup-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Name</th>
                      <th>Assembly</th>
                      <th>Province</th>
                      <th>District</th>
                      <th>Registered voters</th>
                      <th>Contests</th>
                    </tr>
                  </thead>
                  <tbody>
                    {election.constituencies.map((item) => (
                      <tr key={item.id}>
                        <td>{item.code}</td>
                        <td><span className="setup-clip" title={item.name}>{item.name}</span></td>
                        <td>{item.assembly}</td>
                        <td>{item.province}</td>
                        <td><span className="setup-clip" title={item.district}>{item.district}</span></td>
                        <td>{item.registeredVoters.toLocaleString()}</td>
                        <td>{contestLabel(item.contests)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>No constituencies are recorded for this election.</p>
            )}
          </DetailSection>
        </>
      ) : null}
    </DetailLayout>
  );
}

function contestLabel(contests?: { contestTitle: string }[]) {
  if (!contests?.length) return "Not created";
  if (contests.length === 1) return contests[0].contestTitle;
  return `${contests.length} contests`;
}

function ConstituencyDetail({
  loading,
  error,
  seat,
  editing,
  onBack,
  onEdit,
}: {
  loading: boolean;
  error: string;
  seat: Seat | null;
  editing: boolean;
  onBack: () => void;
  onEdit: () => void;
}) {
  const unavailable = error === "You cannot view this constituency.";
  return (
    <DetailLayout
      title={seat ? `${seat.code} · ${seat.name}` : "Constituency"}
      subtitle={seat?.election.title}
      onBack={onBack}
      actions={
        seat && !editing ? (
          <button type="button" className="button secondary" onClick={onEdit}>
            Update constituency
          </button>
        ) : null
      }
    >
      {loading ? <p role="status">Loading constituency…</p> : null}
      {error ? <p role="alert">{unavailable ? "You cannot view this constituency." : error}</p> : null}
      {!loading && !error && !seat ? <p>This constituency could not be found.</p> : null}
      {seat && !editing ? (
        <>
          <DetailSection title="Constituency">
            <DetailGrid
              items={[
                { label: "Code", value: seat.code },
                { label: "Name", value: seat.name },
                { label: "Election", value: seat.election.title },
                { label: "Assembly", value: seat.assembly },
                { label: "Province", value: seat.province },
                { label: "District", value: seat.district },
                { label: "Registered voters", value: seat.registeredVoters.toLocaleString() },
              ]}
            />
          </DetailSection>
          <DetailSection title="Election contests">
            {seat.contests?.length ? (
              <ul className="detail-list">
                {seat.contests.map((contest, index) => (
                  <li key={contest.id}>
                    <span>Contest {index + 1}</span>
                    <strong className="setup-clip" title={contest.contestTitle}>{contest.contestTitle}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Not created</p>
            )}
          </DetailSection>
        </>
      ) : null}
    </DetailLayout>
  );
}
