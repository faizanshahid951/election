import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, authStorage } from "./api";
import { EmptyState, SetupBadge, SetupPager } from "./ui";
import { useShell } from "./AppShell";
import { rolePrefix } from "./routing";

type Area = "elections" | "constituencies";
type Catalog = Area;
type ElectionTypeChoice = {
  id: string;
  name: string;
  active: boolean;
  constituencyCount?: number;
};
type Election = {
  id: string;
  title: string;
  date: string;
  status: string;
  isSynthetic: boolean;
  types?: ElectionTypeChoice[];
  constituencies?: {
    id: string;
    code: string;
    name: string;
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
  electionType?: { id: string; name: string; active: boolean } | null;
  typeLocked?: boolean;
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
const provinces = [
  "Punjab",
  "Sindh",
  "Khyber Pakhtunkhwa",
  "Balochistan",
  "Islamabad",
  "Gilgit-Baltistan",
  "AJK",
];
function wordStatus(value: string) {
  if (value === "DRAFT") return "Draft";
  if (value === "SCHEDULED" || value === "POLLING_ACTIVE") return "Open";
  if (value === "POLLING_CONCLUDED" || value === "ARCHIVED") return "Closed";
  return value.replace(/_/g, " ");
}
function moveAction(status: string): { label: "Open" | "Close"; next: string } | null {
  if (status === "DRAFT") return { label: "Open", next: "SCHEDULED" };
  if (status === "SCHEDULED" || status === "POLLING_ACTIVE") return { label: "Close", next: "ARCHIVED" };
  return null;
}
function closedElection(status?: string) {
  return status === "POLLING_CONCLUDED" || status === "ARCHIVED";
}
function typeNames(row: Pick<Election, "types">) {
  return row.types?.map((type) => type.name).join(", ") || "";
}
function compactDate(iso: string) {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  if (!year || !month || !day) return iso.slice(0, 10);
  return `${day} ${months[month - 1]} ${year}`;
}
function statusTone(value: string): "green" | "amber" | "gray" {
  if (value === "DRAFT") return "amber";
  if (value === "SCHEDULED" || value === "POLLING_ACTIVE") return "green";
  return "gray";
}
function name(row: Row) {
  if ("title" in row) return row.title;
  return row.code + " · " + row.name;
}
function details(row: Row): Record<string, string | number> {
  if ("title" in row)
    return {
      Type: typeNames(row),
      Date: compactDate(row.date),
      Status: wordStatus(row.status),
    };
  if ("code" in row)
    return {
      Election: row.election.title,
      "Election type": row.electionType?.name || "",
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

function ElectionFormDrawer({
  election,
  onClose,
  onCreated,
}: {
  election?: Election | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const { notify } = useShell();
  const titleRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(election?.title || "");
  const [date, setDate] = useState(election?.date.slice(0, 10) || "");
  const [catalog, setCatalog] = useState<ElectionTypeChoice[]>([]);
  const [selected, setSelected] = useState<string[]>(election?.types?.map((type) => type.id) || []);
  const [query, setQuery] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = new Set((election?.types || []).filter((type) => (type.constituencyCount || 0) > 0).map((type) => type.id));

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  useEffect(() => {
    let live = true;
    api
      .get("/election-types")
      .then((rows: ElectionTypeChoice[]) => {
        if (!live) return;
        const chosen = new Map((election?.types || []).map((type) => [type.id, type]));
        const available = rows.filter((row) => row.active || chosen.has(row.id));
        for (const type of chosen.values()) {
          if (!available.some((row) => row.id === type.id)) available.push(type);
        }
        available.sort((left, right) => left.name.localeCompare(right.name));
        setCatalog(available);
      })
      .catch((err) => {
        if (live) setError(err instanceof Error ? err.message : "Could not load election types.");
      });
    return () => {
      live = false;
    };
  }, [election]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const visible = catalog.filter(
    (type) => locked.has(type.id) || type.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  function toggle(id: string) {
    if (locked.has(id)) return;
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const problems: Record<string, string> = {};
    if (!title.trim()) problems.title = "Election title is required.";
    if (!date) problems.date = "Election date is required.";
    if (!selected.length) problems.type = "Select at least one election type.";
    setFieldErrors(problems);
    if (Object.keys(problems).length) return;
    setBusy(true);
    setError("");
    const body = { title: title.trim(), date, typeIds: selected };
    try {
      if (election) await api.patch("/elections/" + election.id, body);
      else await api.post("/elections", body);
      notify(election ? "Election updated." : "Election created.");
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the election.");
      setBusy(false);
    }
  }

  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label="Close" onClick={onClose} disabled={busy} />
      <aside className="agent-drawer" role="dialog" aria-modal="true" aria-labelledby="new-election-title">
        <header className="agent-drawer-head">
          <h2 id="new-election-title">{election ? "Edit election" : "New election"}</h2>
          <button type="button" className="button secondary" onClick={onClose} disabled={busy}>
            Close
          </button>
        </header>
        <form className="agent-drawer-form election-drawer-form" noValidate onSubmit={save}>
          <label htmlFor="election-title">
            Title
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
            {fieldErrors.title ? <span className="field-error" id="election-title-error">{fieldErrors.title}</span> : null}
          </label>
          <label htmlFor="election-date">
            Date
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
            {fieldErrors.date ? <span className="field-error" id="election-date-error">{fieldErrors.date}</span> : null}
          </label>
          <div className="election-type-picker">
            <span id="election-types-label">Election types</span>
            <input
              aria-label="Search election types"
              placeholder="Search election types"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div role="group" aria-labelledby="election-types-label" aria-invalid={Boolean(fieldErrors.type)} className="election-type-options">
              {visible.map((type) => (
                <label key={type.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(type.id)}
                    disabled={busy || locked.has(type.id)}
                    onChange={() => toggle(type.id)}
                  />
                  <span>{type.name}</span>
                  {locked.has(type.id) ? <em>Used by a constituency</em> : null}
                  {!type.active ? <em>Inactive</em> : null}
                </label>
              ))}
              {!catalog.length ? <p>No active election types.</p> : null}
              {catalog.length > 0 && !visible.length ? <p>No matching election types.</p> : null}
            </div>
            {fieldErrors.type ? <span className="field-error">{fieldErrors.type}</span> : null}
          </div>
          {error ? <p className="field-error" role="alert">{error}</p> : null}
          <div className="election-drawer-actions">
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}

function isElectionArea(value: Area): boolean {
  return value === "elections";
}
function portalBase(role?: string) {
  if (role === "SUPER_ADMIN" || role === "PARTY_ADMIN" || role === "CANDIDATE" || role === "POLLING_AGENT")
    return rolePrefix(role);
  return "";
}

export function ConstituencyCreatePage() {
  const navigate = useNavigate();
  const directory = portalBase(authStorage.getUser()?.role) + "/constituencies";
  useEffect(() => {
    navigate(directory, { replace: true, state: { createConstituency: true } });
  }, [directory, navigate]);
  return null;
}

function ConstituencyCreateDrawer({
  elections,
  onClose,
  onCreated,
}: {
  elections: Election[];
  onClose: () => void;
  onCreated: (code: string) => void;
}) {
  const { notify } = useShell();
  const electionRef = useRef<HTMLSelectElement>(null);
  const [electionId, setElectionId] = useState("");
  const [electionTypeId, setElectionTypeId] = useState("");
  const [code, setCode] = useState("");
  const [seatName, setSeatName] = useState("");
  const [province, setProvince] = useState("");
  const [district, setDistrict] = useState("");
  const [registeredVoters, setRegisteredVoters] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    electionRef.current?.focus();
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
    const election = elections.find((row) => row.id === electionId);
    const types = election?.types || [];
    const problems: Record<string, string> = {};
    if (!electionId) problems.electionId = "Election is required.";
    else if (!types.length) problems.electionId = "This election has no election types.";
    if (!electionTypeId) problems.electionTypeId = "Election type is required.";
    else if (!types.some((type) => type.id === electionTypeId)) problems.electionTypeId = "Choose an election type selected for this election.";
    if (!code.trim()) problems.code = "Constituency code is required.";
    if (!seatName.trim()) problems.name = "Constituency name is required.";
    if (!province) problems.province = "Province is required.";
    if (!district.trim()) problems.district = "District is required.";
    if (!/^[1-9]\d*$/.test(registeredVoters.trim())) problems.registeredVoters = "Registered voters must be a positive whole number.";
    setFieldErrors(problems);
    setError("");
    if (Object.keys(problems).length) return;
    setBusy(true);
    const storedCode = code.trim().toUpperCase();
    try {
      await api.post("/constituencies", {
        electionId,
        electionTypeId,
        code: storedCode,
        name: seatName.trim(),
        province,
        district: district.trim(),
        registeredVoters: Number(registeredVoters.trim()),
      });
      notify("Constituency created.");
      onCreated(storedCode);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create this constituency.");
      setBusy(false);
    }
  }

  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label="Close" onClick={onClose} disabled={busy} />
      <aside className="agent-drawer constituency-drawer" role="dialog" aria-modal="true" aria-labelledby="new-constituency-title">
        <header className="agent-drawer-head">
          <h2 id="new-constituency-title">New constituency</h2>
          <button type="button" className="button secondary" onClick={onClose} disabled={busy}>
            Close
          </button>
        </header>
        <form className="agent-drawer-form election-drawer-form" noValidate onSubmit={save}>
          <label>
            Election
            <select
              ref={electionRef}
              required
              value={electionId}
              aria-invalid={Boolean(fieldErrors.electionId)}
              onChange={(event) => {
                const nextId = event.target.value;
                const nextTypes = elections.find((row) => row.id === nextId)?.types || [];
                setElectionId(nextId);
                setElectionTypeId(nextTypes.length === 1 ? nextTypes[0].id : "");
              }}
            >
              <option value="">Select an election</option>
              {elections.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.title}
                </option>
              ))}
            </select>
            {fieldErrors.electionId ? <span className="field-error">{fieldErrors.electionId}</span> : null}
          </label>
          <label>
            Election type
            <select
              required
              value={electionTypeId}
              aria-invalid={Boolean(fieldErrors.electionTypeId)}
              onChange={(event) => setElectionTypeId(event.target.value)}
            >
              <option value="">Select an election type</option>
              {(elections.find((row) => row.id === electionId)?.types || []).map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </select>
            {fieldErrors.electionTypeId ? <span className="field-error">{fieldErrors.electionTypeId}</span> : null}
          </label>
          <label>
            Code
            <input
              required
              value={code}
              placeholder="NA-999"
              aria-invalid={Boolean(fieldErrors.code)}
              onChange={(event) => setCode(event.target.value)}
            />
            {fieldErrors.code ? <span className="field-error">{fieldErrors.code}</span> : null}
          </label>
          <label>
            Name
            <input
              required
              value={seatName}
              placeholder="Enter the full constituency name"
              aria-invalid={Boolean(fieldErrors.name)}
              onChange={(event) => setSeatName(event.target.value)}
            />
            {fieldErrors.name ? <span className="field-error">{fieldErrors.name}</span> : null}
          </label>
          <label>
            Province
            <select
              required
              value={province}
              aria-invalid={Boolean(fieldErrors.province)}
              onChange={(event) => setProvince(event.target.value)}
            >
              <option value="">Select a province</option>
              {provinces.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            {fieldErrors.province ? <span className="field-error">{fieldErrors.province}</span> : null}
          </label>
          <label>
            District
            <input
              required
              value={district}
              placeholder="Enter the district"
              aria-invalid={Boolean(fieldErrors.district)}
              onChange={(event) => setDistrict(event.target.value)}
            />
            {fieldErrors.district ? <span className="field-error">{fieldErrors.district}</span> : null}
          </label>
          <label>
            Registered voters
            <input
              required
              inputMode="numeric"
              value={registeredVoters}
              placeholder="Enter the registered voters"
              aria-invalid={Boolean(fieldErrors.registeredVoters)}
              onChange={(event) => setRegisteredVoters(event.target.value)}
            />
            {fieldErrors.registeredVoters ? <span className="field-error">{fieldErrors.registeredVoters}</span> : null}
          </label>
          {error ? <p className="field-error" role="alert">{error}</p> : null}
          <div className="election-drawer-actions">
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </aside>
    </div>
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
  const [editing, setEditing] = useState(
      () =>
        initial === "elections" &&
        Boolean((location.state as { createElection?: boolean } | null)?.createElection),
    ),
    [creating, setCreating] = useState(
      () =>
        initial === "constituencies" &&
        Boolean((location.state as { createConstituency?: boolean } | null)?.createConstituency),
    ),
    [elections, setElections] = useState<Election[]>([]);
  const [catalogTypes, setCatalogTypes] = useState<{ id: string; name: string }[]>([]);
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
    if (!admin || area !== "constituencies") return;
    let live = true;
    api
      .get("/election-types")
      .then((rows: { id: string; name: string }[]) => {
        if (live) setCatalogTypes(rows);
      })
      .catch(() => {
        if (live) setCatalogTypes([]);
      });
    return () => {
      live = false;
    };
  }, [admin, area, version]);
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
    setCreating(false);
    setSelected(null);
    reload((v) => v + 1);
  }
  function closeElectionForm() {
    setEditing(false);
    if ((location.state as { createElection?: boolean } | null)?.createElection) {
      navigate(portalBase(role) + "/elections", { replace: true, state: null });
    }
  }
  function closeCreate() {
    setCreating(false);
    if ((location.state as { createConstituency?: boolean } | null)?.createConstituency) {
      navigate(portalBase(role) + "/constituencies", { replace: true, state: null });
    }
  }
  function createdSeat(code: string) {
    setCreating(false);
    setEditing(false);
    setPage(1);
    setFilters((current) => ({ ...current, search: code }));
    reload((v) => v + 1);
    if ((location.state as { createConstituency?: boolean } | null)?.createConstituency) {
      navigate(portalBase(role) + "/constituencies", { replace: true, state: { search: code } });
    }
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
  useEffect(() => {
    const state = location.state as { createElection?: boolean; createConstituency?: boolean } | null;
    if (area === "elections" && state?.createElection) setEditing(true);
    if (area === "constituencies" && state?.createConstituency) setCreating(true);
  }, [area, location.state]);
  useEffect(() => {
    if (area !== "elections" || !showingElection || editing) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      navigate(portalBase(role) + "/elections");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [area, editing, navigate, role, showingElection]);
  if (isElectionArea(area)) {
    const electionRows = rows.filter((row): row is Election => "title" in row);
    const closeElection = () => navigate(portalBase(role) + "/elections");
    return (
      <>
        <section className="party-election-board" aria-labelledby="party-elections-title">
          <div className="party-election-head">
            <h1 id="party-elections-title">Elections</h1>
            {admin ? (
              <button
                type="button"
                className="button primary"
                onClick={() => {
                  setSelected(null);
                  if (showingElection) {
                    navigate(portalBase(role) + "/elections", { state: { createElection: true } });
                    return;
                  }
                  setEditing(true);
                }}
              >
                New Election
              </button>
            ) : null}
          </div>
          <div className="party-election-toolbar">
            <input
              aria-label="Search Elections"
              placeholder="Search Elections"
              value={filters.search || ""}
              onChange={(e) => filter("search", e.target.value)}
            />
          </div>
          {error ? <p role="alert">{error}</p> : null}
          {loading ? <p role="status">Loading records…</p> : null}
          {!loading && electionRows.length === 0 ? (
            <EmptyState
              title={error ? "Could not load elections" : "No matching records"}
              body={admin ? "Adjust the search or add a new election." : "No authorized elections match this search."}
            />
          ) : null}
          {electionRows.length ? (
            <>
              <div className="party-election-cols" aria-hidden="true">
                <span>Election name</span>
                <span>Date</span>
                <span>Status</span>
                <span />
              </div>
              <ul className="party-election-list">
                {electionRows.map((row) => (
                  <li key={row.id}>
                    <div>
                      <strong>{row.title}</strong>
                      <span>{typeNames(row)}</span>
                    </div>
                    <div className="party-election-date">{compactDate(row.date)}</div>
                    <div className="party-election-status">
                      <SetupBadge tone={statusTone(row.status)}>{wordStatus(row.status)}</SetupBadge>
                    </div>
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => {
                        const base = portalBase(role);
                        if (base) navigate(base + "/elections/" + row.id);
                      }}
                    >
                      View Details
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <SetupPager
            page={page}
            pages={Math.max(1, Math.ceil(total / 20))}
            total={total}
            onPage={(next) => {
              setPage(next);
              setSelected(null);
            }}
          />
        </section>
        {showingElection ? (
          <ElectionDetail
            loading={detailLoading}
            error={detailError}
            election={detail}
            admin={admin}
            onBack={closeElection}
            onEdit={() => setEditing(true)}
            onStatus={(next) => detail && status(detail, next)}
          />
        ) : null}
        {editing ? (
          <ElectionFormDrawer
            election={showingElection ? detail : null}
            onClose={closeElectionForm}
            onCreated={() => {
              saved();
              if ((location.state as { createElection?: boolean } | null)?.createElection) {
                navigate(portalBase(role) + "/elections", { replace: true, state: null });
              }
            }}
          />
        ) : null}
      </>
    );
  }
  return (
    <>
      <div className="ops-page-title">
        <div>
          <h1>{labels[area]}</h1>
        </div>
        <div className="ops-title-actions">
          {admin && area === "constituencies" && (
            <button
              className="button primary"
              onClick={() => {
                setEditing(false);
                if (showingSeat) {
                  navigate(portalBase(role) + "/constituencies", { state: { createConstituency: true } });
                  return;
                }
                setCreating(true);
              }}
            >
              New Constituency
            </button>
          )}
        </div>
      </div>
      {editing && area === "constituencies" && selected && !showingSeat && (
        <Editor
          key={selected.id}
          area={area}
          row={selected}
          onSave={saved}
          onClose={() => setEditing(false)}
        />
      )}
      <section className={electionTable ? "setup-panel" : "ops-panel"}>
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
                <select aria-label="Election type" value={filters.electionType || ""} onChange={(e) => filter("electionType", e.target.value)}>
                  <option value="">All election types</option>
                  {(catalogTypes.length ? catalogTypes.map((type) => type.name) : [...new Set(elections.flatMap((election) => election.types?.map((type) => type.name) || []))].sort()).map((name) => (
                    <option key={name} value={name}>{name}</option>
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
            {["election type", "province", "district"].map((key) => (
              <input
                key={key}
                aria-label={"Filter by " + key}
                placeholder={"Filter by " + key}
                value={filters[key === "election type" ? "electionType" : key] || ""}
                onChange={(e) => filter(key === "election type" ? "electionType" : key, e.target.value)}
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
                      <th>Code</th>
                      <th>Name</th>
                      <th>Election</th>
                      <th>Election type</th>
                      <th>Province</th>
                      <th>Actions</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {!loading && !rows.length ? (
                  <tr>
                    <td colSpan={area === "elections" ? 5 : 6}>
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
                          </td>
                          <td>{typeNames(row)}</td>
                          <td>{compactDate(row.date)}</td>
                          <td><SetupBadge tone={statusTone(row.status)}>{wordStatus(row.status)}</SetupBadge></td>
                        </>
                      ) : (
                        <>
                          <td>{row.code}</td>
                          <td><span className="setup-clip" title={row.name}>{row.name}</span></td>
                          <td><span className="setup-clip" title={row.election.title}>{row.election.title}</span></td>
                          <td>{row.electionType?.name || ""}</td>
                          <td>{row.province}</td>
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
                              setCreating(false);
                              setEditing(false);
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
            </dl>
            {admin && "code" in selected && !closedElection(selected.election.status) && (
              <button className="button secondary" onClick={() => setEditing(true)}>
                Update
              </button>
            )}
            {admin && "status" in selected && moveAction(selected.status) && (
              <button
                className="button primary"
                onClick={() => status(selected, moveAction(selected.status)!.next)}
              >
                {moveAction(selected.status)!.label}
              </button>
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
      </section>
      {showingSeat && (
        <ConstituencyDetail
          loading={seatLoading}
          error={seatError}
          seat={seat}
          editing={editing}
          onBack={() => navigate(portalBase(role) + "/constituencies")}
          onEdit={() => setEditing(true)}
          onSaved={saved}
        />
      )}
      {creating && (
        <ConstituencyCreateDrawer
          elections={elections.filter((row) => !closedElection(row.status))}
          onClose={closeCreate}
          onCreated={createdSeat}
        />
      )}
    </>
  );
}

function ElectionDetail({
  loading,
  error,
  election,
  admin,
  onBack,
  onEdit,
  onStatus,
}: {
  loading: boolean;
  error: string;
  election: Election | null;
  admin: boolean;
  onBack: () => void;
  onEdit: () => void;
  onStatus: (next: string) => void;
}) {
  const unavailable = error === "You cannot view this election.";
  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label="Close election details" onClick={onBack} />
      <aside className="agent-drawer election-detail-drawer" role="dialog" aria-modal="true" aria-labelledby="election-detail-title">
        <header className="agent-drawer-head">
          <h2 id="election-detail-title">{election?.title || "Election"}</h2>
          <button type="button" className="button secondary" onClick={onBack}>
            Close
          </button>
        </header>
        <div className="election-detail-body">
          {loading ? <p role="status">Loading election…</p> : null}
          {error ? <p role="alert">{unavailable ? "You cannot view this election." : error}</p> : null}
          {!loading && !error && !election ? <p>This election could not be found.</p> : null}
          {election ? (
            <>
              <dl>
                <div>
                  <dt>Date</dt>
                  <dd>{compactDate(election.date)}</dd>
                </div>
                <div>
                  <dt>Election types</dt>
                  <dd>{typeNames(election)}</dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>
                    <SetupBadge tone={statusTone(election.status)}>{wordStatus(election.status)}</SetupBadge>
                  </dd>
                </div>
              </dl>
              {admin && election.status !== "ARCHIVED" ? (
                <div className="election-detail-actions">
                  <button type="button" className="button secondary" onClick={onEdit}>
                    Edit
                  </button>
                  {moveAction(election.status) ? (
                    <button
                      type="button"
                      className="button primary"
                      onClick={() => {
                        const action = moveAction(election.status);
                        if (action) onStatus(action.next);
                      }}
                    >
                      {moveAction(election.status)?.label}
                    </button>
                  ) : null}
                </div>
              ) : null}
              <h3>Constituencies</h3>
              {election.constituencies?.length ? (
                <ul className="election-name-list">
                  {election.constituencies.map((item) => (
                    <li key={item.id}>{item.name}</li>
                  ))}
                </ul>
              ) : (
                <p>No constituencies are recorded for this election.</p>
              )}
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

function ConstituencyDetail({
  loading,
  error,
  seat,
  editing,
  onBack,
  onEdit,
  onSaved,
}: {
  loading: boolean;
  error: string;
  seat: Seat | null;
  editing: boolean;
  onBack: () => void;
  onEdit: () => void;
  onSaved: () => void;
}) {
  const { notify } = useShell();
  const mounted = useRef(true);
  const [formError, setFormError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const unavailable = error === "You cannot view this constituency.";
  const closed = closedElection(seat?.election.status);
  const canUpdate = Boolean(seat) && !closed;
  const [electionTypeId, setElectionTypeId] = useState("");
  const typeChoices = seat?.election.types || [];
  const selectedType = typeChoices.find((type) => type.id === electionTypeId);

  useEffect(() => {
    if (!seat) return;
    const match = seat.electionType?.id || "";
    setElectionTypeId(match);
  }, [seat]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!seat || busy) return;
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const code = String(data.code || "");
    const seatName = String(data.name || "");
    const province = String(data.province || "");
    const district = String(data.district || "");
    const voters = String(data.registeredVoters || "").trim();
    const problems: Record<string, string> = {};
    if (!code.trim()) problems.code = "Constituency code is required.";
    if (!seatName.trim()) problems.name = "Constituency name is required.";
    if (!province) problems.province = "Province is required.";
    if (!district.trim()) problems.district = "District is required.";
    if (!electionTypeId) problems.electionTypeId = "Election type is required.";
    else if (!typeChoices.some((type) => type.id === electionTypeId)) problems.electionTypeId = "Choose an election type selected for this election.";
    if (!/^\d+$/.test(voters)) problems.registeredVoters = "Registered voters must be a whole number of zero or more.";
    setFieldErrors(problems);
    setFormError("");
    if (Object.keys(problems).length) return;
    setBusy(true);
    try {
      await api.patch("/constituencies/" + seat.id, {
        code: code.trim().toUpperCase(),
        name: seatName.trim(),
        province,
        district: district.trim(),
        registeredVoters: Number(voters),
        electionTypeId,
      });
      if (!mounted.current) return;
      notify("Constituency updated.");
      onSaved();
      onBack();
    } catch (err) {
      if (!mounted.current) return;
      const message = err instanceof Error ? err.message : "Could not update this constituency.";
      setFormError(message || "Could not update this constituency.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label="Close constituency details" onClick={onBack} />
      <aside className="agent-drawer constituency-drawer" role="dialog" aria-modal="true" aria-labelledby="constituency-detail-title">
        <header className="agent-drawer-head">
          <h2 id="constituency-detail-title">Constituency</h2>
          <button type="button" className="button secondary" onClick={onBack}>
            Close
          </button>
        </header>
        <div className="election-detail-body">
          {loading ? <p role="status">Loading constituency…</p> : null}
          {error ? <p role="alert">{unavailable ? "You cannot view this constituency." : error}</p> : null}
          {!loading && !error && !seat ? <p>This constituency could not be found.</p> : null}
          {seat && editing && canUpdate ? (
            <form className="agent-drawer-form election-drawer-form" noValidate onSubmit={save}>
              <label>
                Code
                <input name="code" required defaultValue={seat.code} aria-invalid={Boolean(fieldErrors.code)} />
                {fieldErrors.code ? <span className="field-error">{fieldErrors.code}</span> : null}
              </label>
              <label>
                Name
                <input name="name" required defaultValue={seat.name} aria-invalid={Boolean(fieldErrors.name)} />
                {fieldErrors.name ? <span className="field-error">{fieldErrors.name}</span> : null}
              </label>
              <p className="form-note">Election: {seat.election.title}</p>
              {seat.typeLocked ? (
                <p className="form-note">Election type: {selectedType?.name || seat.electionType?.name || ""}</p>
              ) : (
                <label>
                  Election type
                  <select
                    required
                    value={electionTypeId}
                    aria-invalid={Boolean(fieldErrors.electionTypeId)}
                    onChange={(event) => setElectionTypeId(event.target.value)}
                  >
                    <option value="">Select an election type</option>
                    {typeChoices.map((type) => (
                      <option key={type.id} value={type.id}>{type.name}</option>
                    ))}
                  </select>
                  {fieldErrors.electionTypeId ? <span className="field-error">{fieldErrors.electionTypeId}</span> : null}
                </label>
              )}
              <label>
                Province
                <select name="province" required defaultValue={seat.province} aria-invalid={Boolean(fieldErrors.province)}>
                  {provinces.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
                {fieldErrors.province ? <span className="field-error">{fieldErrors.province}</span> : null}
              </label>
              <label>
                District
                <input name="district" required defaultValue={seat.district} aria-invalid={Boolean(fieldErrors.district)} />
                {fieldErrors.district ? <span className="field-error">{fieldErrors.district}</span> : null}
              </label>
              <label>
                Registered voters
                <input
                  name="registeredVoters"
                  inputMode="numeric"
                  required
                  defaultValue={String(seat.registeredVoters)}
                  aria-invalid={Boolean(fieldErrors.registeredVoters)}
                />
                {fieldErrors.registeredVoters ? <span className="field-error">{fieldErrors.registeredVoters}</span> : null}
              </label>
              {formError ? <p className="field-error" role="alert">{formError}</p> : null}
              <div className="election-drawer-actions">
                <button type="submit" className="button primary" disabled={busy}>
                  {busy ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          ) : null}
          {seat && (!editing || !canUpdate) ? (
            <>
              <dl>
                <div>
                  <dt>Code</dt>
                  <dd>{seat.code}</dd>
                </div>
                <div>
                  <dt>Name</dt>
                  <dd>{seat.name}</dd>
                </div>
                <div>
                  <dt>Election</dt>
                  <dd>{seat.election.title}</dd>
                </div>
                <div>
                  <dt>Election type</dt>
                  <dd>{seat.electionType?.name || ""}</dd>
                </div>
                <div>
                  <dt>Province</dt>
                  <dd>{seat.province}</dd>
                </div>
                <div>
                  <dt>District</dt>
                  <dd>{seat.district}</dd>
                </div>
                <div>
                  <dt>Registered voters</dt>
                  <dd>{seat.registeredVoters.toLocaleString()}</dd>
                </div>
              </dl>
              {canUpdate ? (
                <div className="election-detail-actions">
                  <button type="button" className="button secondary" onClick={onEdit}>
                    Update
                  </button>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
