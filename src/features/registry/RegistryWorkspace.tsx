import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, authStorage } from "../../shared/api/api";
import { EmptyState, SetupBadge, SetupPager } from "../../shared/components/ui";
import { useShell } from "../../app/layout/AppShell";
import { BulkImportButton } from "../imports/BulkImportDialog";
import { normalizeConstituencyCode } from "./constituencyRules";
import { validateConstituencyUpdate, validateNewConstituency } from "./constituencyFormValidation";
import { rolePrefix } from "../../app/routing/routing";
import { writeOverviewMemory } from "../results/overviewMemory";
import { registryText } from "./registryLabels";
import { fill, provinceLabel } from "../../shared/language/sharedLabels";
import { pageDir } from "../../shared/language/uiText";
import type { Language } from "../../shared/language/language";

type Area = "elections" | "constituencies";
type Catalog = Area;
type ElectionTypeChoice = {
  id: string;
  code?: string | null;
  name: string;
  active?: boolean;
  constituencyCount?: number;
};
type CatalogChoice = { id: string; code: string; name: string; description?: string | null };
type Election = {
  id: string;
  code?: string | null;
  title: string;
  description?: string | null;
  date: string;
  status: string;
  isSynthetic: boolean;
  reopen?: { allowed: boolean; explanation: string | null };
  category?: { id: string; code: string; name: string } | null;
  assemblies?: ElectionTypeChoice[];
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
  assemblyBody?: { id: string; code: string; name: string } | null;
  typeLocked?: boolean;
  registeredVoters: number;
  maleRegisteredVoters?: number | null;
  femaleRegisteredVoters?: number | null;
  extentOfConstituency?: string | null;
  contests?: { id: string; contestTitle: string }[];
};
type Row = Election | Seat;
const labels: Record<Area, "elections" | "constituencies"> = {
  elections: "elections",
  constituencies: "constituencies",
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
function wordStatus(value: string, language: Language = "EN") {
  const text = registryText(language);
  if (value === "DRAFT") return text.draft;
  if (value === "SCHEDULED" || value === "POLLING_ACTIVE") return text.open;
  if (value === "POLLING_CONCLUDED" || value === "ARCHIVED") return text.closed;
  return value.replace(/_/g, " ");
}
function moveAction(status: string, language: Language = "EN"): { label: string; next: string } | null {
  const text = registryText(language);
  if (status === "DRAFT") return { label: text.open, next: "SCHEDULED" };
  if (status === "SCHEDULED" || status === "POLLING_ACTIVE") return { label: text.close, next: "ARCHIVED" };
  return null;
}
function closedElection(status?: string) {
  return status === "POLLING_CONCLUDED" || status === "ARCHIVED";
}
function assemblyFilterNames(catalog: { name: string }[], elections: Election[], rows: Row[]) {
  const names = catalog.length
    ? catalog.map((type) => type.name)
    : [...new Set(elections.flatMap((election) => (election.assemblies || []).map((item) => item.name)))].sort();
  const extra = rows
    .filter((row): row is Seat => !("title" in row))
    .map((row) => (row.assemblyBody?.name ? "" : row.electionType?.name || ""))
    .filter((name) => name && !names.includes(name));
  return [...names, ...new Set(extra)];
}
function structureLabel(row: Pick<Election, "category" | "assemblies">) {
  const category = row.category?.name || "";
  const assemblies = (row.assemblies || []).map((item) => item.name).join(", ");
  return [category, assemblies].filter(Boolean).join(" · ");
}
function compactDate(iso: string, language: Language = "EN") {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  const months = language === "UR"
    ? ["جنوری", "فروری", "مارچ", "اپریل", "مئی", "جون", "جولائی", "اگست", "ستمبر", "اکتوبر", "نومبر", "دسمبر"]
    : ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  if (!year || !month || !day) return iso.slice(0, 10);
  return `${day} ${months[month - 1]} ${year}`;
}
function electionDateParts(iso: string, language: Language = "EN") {
  const label = compactDate(iso, language);
  const match = /^(\d{1,2}) (.+) (\d{4})$/.exec(label);
  if (!match) return { label, day: "", month: "", year: "" };
  return { label, day: match[1], month: match[2], year: match[3] };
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
function details(row: Row, language: Language = "EN"): Record<string, string | number> {
  const text = registryText(language);
  if ("title" in row)
    return {
      [text.category]: row.category?.name || "",
      [text.assemblies]: (row.assemblies || []).map((item) => item.name).join(", "),
      [text.date]: compactDate(row.date, language),
      [text.description]: row.description || "",
      [text.status]: wordStatus(row.status, language),
    };
  if ("code" in row)
    return {
      [text.election]: row.election.title,
      [text.assembly]: row.assemblyBody?.name || row.electionType?.name || "",
      [text.province]: provinceLabel(language, row.province),
      [text.district]: row.district,
      [text.maleVoters]: row.maleRegisteredVoters ?? "",
      [text.femaleVoters]: row.femaleRegisteredVoters ?? "",
      [text.registeredVoters]: row.registeredVoters,
      [text.extent]: row.extentOfConstituency || "",
      [text.contest]: row.contests?.map((contest) => contest.contestTitle).join("; ") || text.notCreated,
    };
  return {};
}
function readRegistryPage<T>(payload: unknown): { items: T[]; total: number } {
  if (Array.isArray(payload)) return { items: payload as T[], total: payload.length };
  if (payload && typeof payload === "object" && Array.isArray((payload as { items?: unknown }).items)) {
    const page = payload as { items: T[]; total?: number };
    return { items: page.items, total: typeof page.total === "number" ? page.total : page.items.length };
  }
  throw new Error(registryText("EN").unexpected);
}
async function options<T>(catalog: Catalog, query = ""): Promise<T[]> {
  const result: T[] = [];
  for (let page = 1; ; page++) {
    const response = readRegistryPage<T>(await api.get("/" + catalog + "?limit=100&page=" + page + "&" + query));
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
  const { language } = useShell();
  const text = registryText(language);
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
          {row ? text.update : language === "UR" ? "نیا" : "New"} {area === "elections" ? text.election : text.constituency}
        </h2>
      </div>
      <div className="ops-context-bar">
        {area === "constituencies" && row && (
          <>
            {field("code", text.code)}
            {field("name", text.name)}
            {field("province", text.provinceOrTerritory)}
            {field("district", text.district)}
            {field("registeredVoters", text.registeredVoters, "number")}
          </>
        )}
        <button className="button primary" disabled={busy}>
          {text.save}
        </button>
        <button type="button" className="button secondary" onClick={onClose}>
          {text.cancel}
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
  const { notify, language } = useShell();
  const text = registryText(language);
  const titleRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(election?.title || "");
  const [code, setCode] = useState(election?.code || "");
  const [description, setDescription] = useState(election?.description || "");
  const [date, setDate] = useState(election?.date.slice(0, 10) || "");
  const [categories, setCategories] = useState<CatalogChoice[]>([]);
  const [assemblies, setAssemblies] = useState<CatalogChoice[]>([]);
  const [categoryCode, setCategoryCode] = useState(election?.category?.code || "");
  const [selected, setSelected] = useState<string[]>(election?.assemblies?.map((item) => item.code || "") || []);
  const [query, setQuery] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const locked = new Set((election?.assemblies || []).filter((item) => (item.constituencyCount || 0) > 0).map((item) => item.code || ""));

  function requestClose() {
    if (busy || closing) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onClose();
      return;
    }
    setClosing(true);
  }

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  useEffect(() => {
    let live = true;
    Promise.all([api.get("/election-categories"), api.get("/assembly-bodies")])
      .then(([categoryRows, assemblyRows]: [CatalogChoice[], CatalogChoice[]]) => {
        if (!live) return;
        setCategories(categoryRows);
        setAssemblies(assemblyRows);
      })
      .catch((err) => {
        if (live) setError(err instanceof Error ? err.message : text.categoriesFailed);
      });
    return () => {
      live = false;
    };
  }, [election]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, closing, onClose]);

  useEffect(() => {
    if (!closing) return undefined;
    const timer = window.setTimeout(onClose, 180);
    return () => window.clearTimeout(timer);
  }, [closing, onClose]);

  const visible = assemblies.filter(
    (item) => locked.has(item.code) || item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  function toggle(id: string) {
    if (locked.has(id)) return;
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const problems: Record<string, string> = {};
    if (!title.trim()) problems.title = text.titleRequired;
    const electionCode = code.trim();
    if (!electionCode) problems.code = text.codeRequired;
    else if (!/^[A-Za-z0-9_-]+$/.test(electionCode) || electionCode.length > 32) problems.code = text.codeRules;
    if (!date) problems.date = text.dateRequired;
    if (description.trim().length > 2000) problems.description = text.descriptionLimit;
    if (!categoryCode) problems.category = text.categoryRequired;
    if (!selected.length) problems.type = text.assemblyRequiredSelect;
    setFieldErrors(problems);
    if (Object.keys(problems).length) return;
    setBusy(true);
    setError("");
    const body = { title: title.trim(), code: electionCode, date, description: description.trim(), categoryCode, assemblyCodes: selected };
    try {
      if (election) await api.patch("/elections/" + election.id, body);
      else await api.post("/elections", body);
      notify(election ? text.electionUpdated : text.electionCreated);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : text.electionSaveFailed);
      setBusy(false);
    }
  }

  return (
    <div className={`election-modal-layer${closing ? " is-closing" : ""}`}>
      <button type="button" className="election-modal-scrim" aria-label={text.close} onClick={requestClose} disabled={busy || closing} />
      <section className={`election-modal${closing ? " is-closing" : ""}`} role="dialog" aria-modal="true" aria-labelledby="new-election-title">
        <header className="election-modal-head">
          <h2 id="new-election-title">{election ? text.editElection : text.newElection}</h2>
        </header>
        <form className="election-modal-form" noValidate onSubmit={save}>
          <div className="election-modal-body">
            <label htmlFor="election-title">
              {text.electionTitle}
              <input
                id="election-title"
                ref={titleRef}
                name="title"
                value={title}
                placeholder={text.enterTitle}
                required
                aria-invalid={Boolean(fieldErrors.title)}
                aria-describedby={fieldErrors.title ? "election-title-error" : undefined}
                onChange={(event) => setTitle(event.target.value)}
              />
              {fieldErrors.title ? <span className="field-error" id="election-title-error">{fieldErrors.title}</span> : null}
            </label>
            <div className="election-modal-pair">
              <label htmlFor="election-code">
                {text.electionCode}
                <input
                  id="election-code"
                  name="code"
                  value={code}
                  placeholder={text.enterCode}
                  required
                  maxLength={32}
                  aria-invalid={Boolean(fieldErrors.code)}
                  aria-describedby={fieldErrors.code ? "election-code-error" : undefined}
                  onChange={(event) => setCode(event.target.value)}
                />
                {fieldErrors.code ? <span className="field-error" id="election-code-error">{fieldErrors.code}</span> : null}
              </label>
              <label htmlFor="election-date">
                {text.electionDate}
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
            </div>
            <label htmlFor="election-category">
              {text.electionCategory}
              <select
                id="election-category"
                value={categoryCode}
                aria-invalid={Boolean(fieldErrors.category)}
                onChange={(event) => setCategoryCode(event.target.value)}
              >
                <option value="">{text.selectCategory}</option>
                {categories.map((item) => (
                  <option key={item.code} value={item.code}>{item.name}</option>
                ))}
              </select>
              {fieldErrors.category ? <span className="field-error">{fieldErrors.category}</span> : null}
            </label>
            <div className="election-modal-assemblies">
              <div className="election-modal-assemblies-head">
                <span id="election-types-label">{text.assemblies}</span>
                <small>{fill(text.selectedCount, { count: selected.length })}</small>
              </div>
              <input
                aria-label={text.searchAssemblies}
                placeholder={text.searchAssemblies}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <div role="group" aria-labelledby="election-types-label" aria-invalid={Boolean(fieldErrors.type)} className="election-modal-assembly-grid">
                {visible.map((item) => (
                  <label key={item.code} className={selected.includes(item.code) ? "is-selected" : ""}>
                    <input
                      type="checkbox"
                      checked={selected.includes(item.code)}
                      disabled={busy || locked.has(item.code)}
                      onChange={() => toggle(item.code)}
                    />
                    <span>{item.name}</span>
                    {locked.has(item.code) ? <em>{text.usedByConstituency}</em> : null}
                  </label>
                ))}
                {!assemblies.length ? <p>{text.noAssemblies}</p> : null}
                {assemblies.length > 0 && !visible.length ? <p>{text.noMatchingAssemblies}</p> : null}
              </div>
              {fieldErrors.type ? <span className="field-error">{fieldErrors.type}</span> : null}
            </div>
            <label htmlFor="election-description">
              {text.description}
              <textarea
                id="election-description"
                name="description"
                value={description}
                rows={2}
                maxLength={2000}
                placeholder={text.describeElection}
                aria-invalid={Boolean(fieldErrors.description)}
                onChange={(event) => setDescription(event.target.value)}
              />
              {fieldErrors.description ? <span className="field-error">{fieldErrors.description}</span> : null}
            </label>
            {error ? <p className="field-error" role="alert">{error}</p> : null}
          </div>
          <footer className="election-modal-footer">
            <button type="button" className="button secondary" onClick={requestClose} disabled={busy || closing}>
              {text.cancel}
            </button>
            <button type="submit" className="button primary" disabled={busy || closing}>
              {busy ? text.saving : election ? text.save : text.createElection}
            </button>
          </footer>
        </form>
      </section>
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
  const { notify, language } = useShell();
  const text = registryText(language);
  const electionRef = useRef<HTMLSelectElement>(null);
  const [electionId, setElectionId] = useState("");
  const [electionTypeId, setElectionTypeId] = useState("");
  const [code, setCode] = useState("");
  const [seatName, setSeatName] = useState("");
  const [province, setProvince] = useState("");
  const [district, setDistrict] = useState("");
  const [registeredVoters, setRegisteredVoters] = useState("");
  const [maleRegisteredVoters, setMaleRegisteredVoters] = useState("");
  const [femaleRegisteredVoters, setFemaleRegisteredVoters] = useState("");
  const [extentOfConstituency, setExtentOfConstituency] = useState("");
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
    const types = election?.assemblies || [];
    const { problems, maleCount, femaleCount } = validateNewConstituency(
      { electionId, electionTypeId, code, seatName, province, district, registeredVoters, maleRegisteredVoters, femaleRegisteredVoters },
      types,
      language,
    );
    setFieldErrors(problems);
    setError("");
    if (Object.keys(problems).length) return;
    setBusy(true);
    const storedCode = normalizeConstituencyCode(code);
    try {
      await api.post("/constituencies", {
        electionId,
        assemblyCode: electionTypeId,
        code: storedCode,
        name: seatName.trim(),
        province,
        district: district.trim(),
        registeredVoters: Number(registeredVoters.trim()),
        maleRegisteredVoters: maleCount,
        femaleRegisteredVoters: femaleCount,
        extentOfConstituency: extentOfConstituency.trim() || null,
      });
      notify(text.constituencyCreated);
      onCreated(storedCode);
    } catch (e) {
      setError(e instanceof Error ? e.message : text.constituencyCreateFailed);
      setBusy(false);
    }
  }

  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label={text.close} onClick={onClose} disabled={busy} />
      <aside className="agent-drawer constituency-drawer" role="dialog" aria-modal="true" aria-labelledby="new-constituency-title">
        <header className="agent-drawer-head">
          <h2 id="new-constituency-title">{text.newConstituencyTitle}</h2>
          <button type="button" className="button secondary" onClick={onClose} disabled={busy}>
            {text.close}
          </button>
        </header>
        <form className="agent-drawer-form election-drawer-form" noValidate onSubmit={save}>
          <label>
            {text.election}
            <select
              ref={electionRef}
              required
              value={electionId}
              aria-invalid={Boolean(fieldErrors.electionId)}
              onChange={(event) => {
                const nextId = event.target.value;
                const nextTypes = elections.find((row) => row.id === nextId)?.assemblies || [];
                setElectionId(nextId);
                setElectionTypeId(nextTypes.length === 1 ? nextTypes[0].code || "" : "");
              }}
            >
              <option value="">{text.selectElection}</option>
              {elections.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.title}
                </option>
              ))}
            </select>
            {fieldErrors.electionId ? <span className="field-error">{fieldErrors.electionId}</span> : null}
          </label>
          <label>
            {text.assembly}
            <select
              required
              value={electionTypeId}
              aria-invalid={Boolean(fieldErrors.electionTypeId)}
              onChange={(event) => setElectionTypeId(event.target.value)}
            >
              <option value="">{text.selectAssembly}</option>
              {(elections.find((row) => row.id === electionId)?.assemblies || []).map((type) => (
                <option key={type.code} value={type.code || ""}>
                  {type.name}
                </option>
              ))}
            </select>
            {fieldErrors.electionTypeId ? <span className="field-error">{fieldErrors.electionTypeId}</span> : null}
          </label>
          <label>
            {text.code}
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
            {text.name}
            <input
              required
              value={seatName}
              placeholder={text.enterConstituencyName}
              aria-invalid={Boolean(fieldErrors.name)}
              onChange={(event) => setSeatName(event.target.value)}
            />
            {fieldErrors.name ? <span className="field-error">{fieldErrors.name}</span> : null}
          </label>
          <label>
            {text.province}
            <select
              required
              value={province}
              aria-invalid={Boolean(fieldErrors.province)}
              onChange={(event) => setProvince(event.target.value)}
            >
              <option value="">{text.selectProvince}</option>
              {provinces.map((item) => (
                <option key={item} value={item}>
                  {provinceLabel(language, item)}
                </option>
              ))}
            </select>
            {fieldErrors.province ? <span className="field-error">{fieldErrors.province}</span> : null}
          </label>
          <label>
            {text.district}
            <input
              required
              value={district}
              placeholder={text.enterDistrict}
              aria-invalid={Boolean(fieldErrors.district)}
              onChange={(event) => setDistrict(event.target.value)}
            />
            {fieldErrors.district ? <span className="field-error">{fieldErrors.district}</span> : null}
          </label>
          <label>
            {text.registeredVoters}
            <input
              required
              inputMode="numeric"
              value={registeredVoters}
              placeholder={text.enterVoters}
              aria-invalid={Boolean(fieldErrors.registeredVoters)}
              onChange={(event) => setRegisteredVoters(event.target.value)}
            />
            {fieldErrors.registeredVoters ? <span className="field-error">{fieldErrors.registeredVoters}</span> : null}
          </label>
          <label>
            {text.maleVoters}
            <input
              inputMode="numeric"
              value={maleRegisteredVoters}
              placeholder={text.optional}
              aria-invalid={Boolean(fieldErrors.maleRegisteredVoters)}
              onChange={(event) => setMaleRegisteredVoters(event.target.value)}
            />
            {fieldErrors.maleRegisteredVoters ? <span className="field-error">{fieldErrors.maleRegisteredVoters}</span> : null}
          </label>
          <label>
            {text.femaleVoters}
            <input
              inputMode="numeric"
              value={femaleRegisteredVoters}
              placeholder={text.optional}
              aria-invalid={Boolean(fieldErrors.femaleRegisteredVoters)}
              onChange={(event) => setFemaleRegisteredVoters(event.target.value)}
            />
            {fieldErrors.femaleRegisteredVoters ? <span className="field-error">{fieldErrors.femaleRegisteredVoters}</span> : null}
          </label>
          <label>
            {text.extent}
            <textarea
              value={extentOfConstituency}
              placeholder={text.extentPlaceholder}
              rows={3}
              onChange={(event) => setExtentOfConstituency(event.target.value)}
            />
          </label>
          {error ? <p className="field-error" role="alert">{error}</p> : null}
          <div className="election-drawer-actions">
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? text.saving : text.save}
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}

export function RegistryWorkspace({ initial, selectedId }: { initial: Area; selectedId?: string }) {
  const { language } = useShell();
  const text = registryText(language);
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
        if (live) setError(/unauthorized|401/i.test(e.message) ? text.cannotViewElection : e.message);
      });
    return () => {
      live = false;
    };
  }, [version]);
  useEffect(() => {
    if (!admin || area !== "constituencies") return;
    let live = true;
    api
      .get("/assembly-bodies")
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
          const pageRows = readRegistryPage<Row>(r);
          setRows(pageRows.items);
          setTotal(pageRows.total);
        }
      })
      .catch((e) => {
        if (live) setError(/unauthorized|401/i.test(e.message) ? (area === "elections" ? text.cannotViewElection : text.cannotViewConstituency) : e.message);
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
        const message = e instanceof Error ? e.message : text.electionFailed;
        setDetailError(message === "Not Found" ? text.cannotViewElection : message);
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
        const message = e instanceof Error ? e.message : text.constituencyFailed;
        setSeatError(message === "Not Found" ? text.cannotViewConstituency : message);
      })
      .finally(() => {
        if (live) setSeatLoading(false);
      });
    return () => {
      live = false;
    };
  }, [showingSeat, selectedId, version]);
  function openPartyOverview(electionId: string, title: string) {
    writeOverviewMemory("party", {
      electionId,
      electionTitle: title,
      typeId: "all",
      province: "all",
      candidateId: "all",
      query: "",
      standing: "",
      scroll: 0,
      tileScroll: 0,
    });
    navigate("/party-admin/dashboard");
  }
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
        <section className="party-election-board party-election-directory" aria-labelledby="party-elections-title" dir={pageDir(language)}>
          <div className="party-election-head">
            <h1 id="party-elections-title">{text.elections}</h1>
            {admin ? (
              <div className="import-actions">
                <BulkImportButton module="elections" onImported={() => reload((value) => value + 1)} />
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
                  {text.newElection}
                </button>
              </div>
            ) : null}
          </div>
          <div className="party-election-toolbar">
            <svg className="party-election-search" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              aria-label={text.searchElections}
              placeholder={text.searchElections}
              value={filters.search || ""}
              onChange={(e) => filter("search", e.target.value)}
            />
          </div>
          {error ? <p role="alert">{error}</p> : null}
          {loading ? <p role="status">{text.loading}</p> : null}
          {!loading && electionRows.length === 0 ? (
            <EmptyState
              title={error ? text.electionFailed : text.noMatching}
              body={admin ? text.noMatchingElectionsAdmin : text.noAuthorizedElections}
            />
          ) : null}
          {electionRows.length ? (
            <ul className="party-election-list">
              {electionRows.map((row) => {
                const stamp = electionDateParts(row.date, language);
                const tone = statusTone(row.status);
                return (
                  <li key={row.id} className={`tone-${tone}`}>
                    {stamp.day ? (
                      <time className="party-election-date" dateTime={row.date.slice(0, 10)}>
                        <span className="party-election-date-label">{stamp.label}</span>
                        <span className="party-election-day" aria-hidden="true">{stamp.day}</span>
                        <span className="party-election-when" aria-hidden="true">
                          <span>{stamp.month}</span>
                          <span>{stamp.year}</span>
                        </span>
                      </time>
                    ) : (
                      <div className="party-election-date">{stamp.label}</div>
                    )}
                    <div className="party-election-identity">
                      {role === "PARTY_ADMIN" ? (
                        <button type="button" className="party-election-open" onClick={() => openPartyOverview(row.id, row.title)}>
                          {row.title}
                        </button>
                      ) : (
                        <strong>{row.title}</strong>
                      )}
                      <span>{structureLabel(row) || "—"}</span>
                    </div>
                    <div className="party-election-meta">
                      <div className="party-election-status">
                        <SetupBadge tone={tone}>{wordStatus(row.status, language)}</SetupBadge>
                      </div>
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => {
                          if (role === "PARTY_ADMIN") {
                            openPartyOverview(row.id, row.title);
                            return;
                          }
                          const base = portalBase(role);
                          if (base) navigate(base + "/elections/" + row.id);
                        }}
                      >
                        {role === "PARTY_ADMIN" ? text.overview : text.viewDetails}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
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
            onReopened={saved}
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
    <div className="sa-registry-page" dir={pageDir(language)}>
      <div className="ops-page-title">
        <div>
          <h1>{text[labels[area]]}</h1>
        </div>
        <div className="ops-title-actions">
          {admin && area === "constituencies" && (
            <div className="import-actions">
            <BulkImportButton module="constituencies" onImported={() => reload((value) => value + 1)} />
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
              {text.newConstituency}
            </button>
            </div>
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
              aria-label={area === "elections" ? text.searchElections : text.searchConstituencies}
              placeholder={area === "elections" ? text.searchElections : text.searchConstituencies}
              value={filters.search || ""}
              onChange={(e) => filter("search", e.target.value)}
            />
            {area === "constituencies" ? (
              <>
                <select aria-label={text.election} value={filters.electionId || ""} onChange={(e) => filter("electionId", e.target.value)}>
                  <option value="">{text.allElections}</option>
                  {elections.map((election) => (
                    <option key={election.id} value={election.id}>{election.title}</option>
                  ))}
                </select>
                <select aria-label={text.assembly} value={filters.electionType || ""} onChange={(e) => filter("electionType", e.target.value)}>
                  <option value="">{text.allAssemblies}</option>
                  {assemblyFilterNames(catalogTypes, elections, rows).map((name) => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
                <select aria-label={text.province} value={filters.province || ""} onChange={(e) => filter("province", e.target.value)}>
                  <option value="">{text.allProvinces}</option>
                  {provinces.map((province) => (
                    <option key={province} value={province}>{provinceLabel(language, province)}</option>
                  ))}
                </select>
                <input
                  aria-label={text.district}
                  placeholder={text.district}
                  value={filters.district || ""}
                  onChange={(e) => filter("district", e.target.value)}
                />
              </>
            ) : null}
          </div>
        ) : (
          <div className="ops-panel-head">
            <h2>{text[labels[area]]}</h2>
            <div className="ops-search">
              <input
                aria-label={text.searchRecords}
                placeholder={fill(text.searchArea, { area: text[area] })}
                value={filters.search || ""}
                onChange={(e) => filter("search", e.target.value)}
              />
            </div>
          </div>
        )}
        {!admin && area !== "elections" && (
          <div className="ops-context-bar">
            <select
              aria-label={text.filterElection}
              value={filters.electionId || ""}
              onChange={(e) => filter("electionId", e.target.value)}
            >
              <option value="">{text.allElections}</option>
              {elections.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
            {["assembly", "province", "district"].map((key) => (
              <input
                key={key}
                aria-label={fill(text.filterBy, { key })}
                placeholder={fill(text.filterBy, { key })}
                value={filters[key === "assembly" ? "electionType" : key] || ""}
                onChange={(e) => filter(key === "assembly" ? "electionType" : key, e.target.value)}
              />
            ))}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {loading ? (
          <p role="status">{text.loading}</p>
        ) : !rows.length && !error ? (
          <p>{text.noMatching}.</p>
        ) : null}
        {electionTable ? (
          <div className="setup-table-wrap">
            <table className="setup-table">
              <thead>
                <tr>
                  {area === "elections" ? (
                    <>
                      <th>{text.electionName}</th>
                      <th>{text.category}</th>
                      <th>{text.assemblies}</th>
                      <th>{text.electionDate}</th>
                      <th>{text.status}</th>
                      <th>{text.actions}</th>
                    </>
                  ) : (
                    <>
                      <th>{text.code}</th>
                      <th>{text.name}</th>
                      <th>{text.election}</th>
                      <th>{text.assembly}</th>
                      <th>{text.province}</th>
                      <th>{text.actions}</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {!loading && !rows.length ? (
                  <tr>
                    <td colSpan={area === "elections" ? 6 : 6}>
                      <EmptyState title={text.noMatching} body={admin ? text.noMatchingBodyAdmin : text.noAuthorizedElections} />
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
                          <td>{row.category?.name || "—"}</td>
                          <td>{(row.assemblies || []).map((item) => item.name).join(", ") || "—"}</td>
                          <td>{compactDate(row.date, language)}</td>
                          <td><SetupBadge tone={statusTone(row.status)}>{wordStatus(row.status, language)}</SetupBadge></td>
                        </>
                      ) : (
                        <>
                          <td data-label={text.code} dir="ltr">{row.code}</td>
                          <td data-label={text.name}><span className="setup-clip" title={row.name}>{row.name}</span></td>
                          <td data-label={text.election}><span className="setup-clip" title={row.election.title}>{row.election.title}</span></td>
                          <td data-label={text.assembly}>{row.assemblyBody?.name || row.electionType?.name || ""}</td>
                          <td data-label={text.province}>{provinceLabel(language, row.province)}</td>
                        </>
                      )}
                      <td data-label={text.actions}>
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
                          {text.viewDetails}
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
                {Object.entries(details(row, language)).map(([key, value]) => (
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
                {text.viewDetails}
              </button>
            </article>
          ))}
        </div> : null}
        {selected && !editing && (
          <div className="ops-panel">
            <div className="ops-panel-head">
              <h2>{name(selected)}</h2>
              <button className="button secondary" onClick={() => setSelected(null)}>
                {text.close}
              </button>
            </div>
            <dl>
              {Object.entries(details(selected, language))
                .filter(([key]) => !(admin && key === text.contest))
                .map(([key, v]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {admin && "code" in selected && !("title" in selected) && !closedElection(selected.election.status) && (
              <button className="button secondary" onClick={() => setEditing(true)}>
                {text.update}
              </button>
            )}
            {admin && "status" in selected && moveAction(selected.status, language) && (
              <button
                className="button primary"
                onClick={() => status(selected, moveAction(selected.status, language)!.next)}
              >
                {moveAction(selected.status, language)!.label}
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
            {text.previous}
          </button>
          <span>
            {fill(text.pageOf, { page, pages: Math.max(1, Math.ceil(total / 20)) })}
          </span>
          <button
            className="button secondary"
            disabled={page * 20 >= total}
            onClick={() => {
              setPage(page + 1);
              setSelected(null);
            }}
          >
            {text.next}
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
    </div>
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
  onReopened,
}: {
  loading: boolean;
  error: string;
  election: Election | null;
  admin: boolean;
  onBack: () => void;
  onEdit: () => void;
  onStatus: (next: string) => void;
  onReopened: () => void;
}) {
  const { notify, language } = useShell();
  const text = registryText(language);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [reopenError, setReopenError] = useState("");
  const [busy, setBusy] = useState(false);
  const unavailable = error === text.cannotViewElection;
  const closed = closedElection(election?.status);
  const blocked = Boolean(election?.reopen && election.reopen.allowed === false);

  useEffect(() => {
    setReopenOpen(false);
    setReason("");
    setConfirmed(false);
    setReopenError("");
    setBusy(false);
  }, [election?.id, election?.status]);

  async function reopen(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!election || busy || blocked) return;
    if (!reason.trim()) {
      setReopenError(text.reopenReasonRequired);
      return;
    }
    if (!confirmed) {
      setReopenError(text.reopenConfirmRequired);
      return;
    }
    setBusy(true);
    setReopenError("");
    try {
      await api.post("/elections/" + election.id + "/reopen", { reason: reason.trim(), confirm: true });
      notify(text.electionReopened);
      onReopened();
    } catch (err) {
      setReopenError(err instanceof Error ? err.message : text.reopenFailed);
      setBusy(false);
    }
  }

  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label={text.closeElection} onClick={onBack} />
      <aside className="agent-drawer election-detail-drawer" role="dialog" aria-modal="true" aria-labelledby="election-detail-title">
        <header className="agent-drawer-head">
          <h2 id="election-detail-title">{election?.title || text.election}</h2>
          <button type="button" className="button secondary" onClick={onBack}>
            {text.close}
          </button>
        </header>
        <div className="election-detail-body">
          {loading ? <p role="status">{text.loadingElection}</p> : null}
          {error ? <p role="alert">{unavailable ? text.cannotViewElection : error}</p> : null}
          {!loading && !error && !election ? <p>{text.electionMissing}</p> : null}
          {election ? (
            <>
              <dl>
                {election.code ? (
                  <div>
                    <dt>{text.electionCode}</dt>
                    <dd dir="ltr">{election.code}</dd>
                  </div>
                ) : null}
                <div>
                  <dt>{text.date}</dt>
                  <dd>{compactDate(election.date, language)}</dd>
                </div>
                <div>
                  <dt>{text.description}</dt>
                  <dd>{election.description || "—"}</dd>
                </div>
                <div>
                  <dt>{text.category}</dt>
                  <dd>{election.category?.name || "—"}</dd>
                </div>
                <div>
                  <dt>{text.assemblies}</dt>
                  <dd>{(election.assemblies || []).map((item) => item.name).join(", ") || "—"}</dd>
                </div>
                <div>
                  <dt>{text.status}</dt>
                  <dd>
                    <SetupBadge tone={statusTone(election.status)}>{wordStatus(election.status, language)}</SetupBadge>
                  </dd>
                </div>
              </dl>
              {admin ? (
                <div className="election-detail-actions">
                  <button type="button" className="button secondary" onClick={onEdit}>
                    {text.edit}
                  </button>
                  {moveAction(election.status, language) ? (
                    <button
                      type="button"
                      className="button primary"
                      onClick={() => {
                        const action = moveAction(election.status, language);
                        if (action) onStatus(action.next);
                      }}
                    >
                      {moveAction(election.status, language)?.label}
                    </button>
                  ) : null}
                  {closed ? (
                    <button type="button" className="button primary" onClick={() => setReopenOpen((open) => !open)}>
                      {text.reopenElection}
                    </button>
                  ) : null}
                </div>
              ) : null}
              {admin && closed && reopenOpen ? (
                <form className="election-reopen" onSubmit={reopen}>
                  {blocked ? (
                    <p role="alert">{election.reopen?.explanation}</p>
                  ) : (
                    <p>{text.reopenCopy}</p>
                  )}
                  <label htmlFor="reopen-reason">
                    {text.reopenReason}
                    <textarea
                      id="reopen-reason"
                      value={reason}
                      maxLength={500}
                      required
                      disabled={blocked || busy}
                      onChange={(event) => setReason(event.target.value)}
                    />
                  </label>
                  <label className="election-reopen-confirm">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      disabled={blocked || busy}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />
                    <span>{text.reopenConfirm}</span>
                  </label>
                  {reopenError ? <p className="field-error" role="alert">{reopenError}</p> : null}
                  <button type="submit" className="button primary" disabled={busy || blocked || !reason.trim() || !confirmed}>
                    {busy ? text.reopening : text.reopen}
                  </button>
                </form>
              ) : null}
              <h3>{text.constituencies}</h3>
              {election.constituencies?.length ? (
                <ul className="election-name-list">
                  {election.constituencies.map((item) => (
                    <li key={item.id}>{item.name}</li>
                  ))}
                </ul>
              ) : (
                <p>{text.noConstituencies}</p>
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
  const { notify, language } = useShell();
  const text = registryText(language);
  const mounted = useRef(true);
  const [formError, setFormError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const unavailable = error === text.cannotViewConstituency;
  const closed = closedElection(seat?.election.status);
  const canUpdate = Boolean(seat) && !closed;
  const [electionTypeId, setElectionTypeId] = useState("");
  const typeChoices = seat?.election.assemblies || [];
  const selectedType = typeChoices.find((type) => type.code === electionTypeId);

  useEffect(() => {
    if (!seat) return;
    setElectionTypeId(seat.assemblyBody?.code || "");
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
    const male = String(data.maleRegisteredVoters || "");
    const female = String(data.femaleRegisteredVoters || "");
    const extent = String(data.extentOfConstituency || "");
    const keepsLegacyAssembly = !seat.assemblyBody && !electionTypeId;
    const { problems, maleCount, femaleCount } = validateConstituencyUpdate(
      {
        electionTypeId,
        code,
        seatName,
        province,
        district,
        registeredVoters: voters,
        maleRegisteredVoters: male,
        femaleRegisteredVoters: female,
      },
      typeChoices,
      seat,
      language,
    );
    setFieldErrors(problems);
    setFormError("");
    if (Object.keys(problems).length) return;
    setBusy(true);
    try {
      await api.patch("/constituencies/" + seat.id, {
        code: normalizeConstituencyCode(code),
        name: seatName.trim(),
        province,
        district: district.trim(),
        registeredVoters: Number(voters),
        maleRegisteredVoters: maleCount,
        femaleRegisteredVoters: femaleCount,
        extentOfConstituency: extent.trim() || null,
        ...(keepsLegacyAssembly ? {} : { assemblyCode: electionTypeId }),
      });
      if (!mounted.current) return;
      notify(text.constituencyUpdated);
      onSaved();
      onBack();
    } catch (err) {
      if (!mounted.current) return;
      const message = err instanceof Error ? err.message : text.constituencyUpdateFailed;
      setFormError(message || text.constituencyUpdateFailed);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label={text.closeConstituency} onClick={onBack} />
      <aside className="agent-drawer constituency-drawer" role="dialog" aria-modal="true" aria-labelledby="constituency-detail-title">
        <header className="agent-drawer-head">
          <h2 id="constituency-detail-title">{text.constituency}</h2>
          <button type="button" className="button secondary" onClick={onBack}>
            {text.close}
          </button>
        </header>
        <div className="election-detail-body">
          {loading ? <p role="status">{text.loadingConstituency}</p> : null}
          {error ? <p role="alert">{unavailable ? text.cannotViewConstituency : error}</p> : null}
          {!loading && !error && !seat ? <p>{text.constituencyMissing}</p> : null}
          {seat && editing && canUpdate ? (
            <form className="agent-drawer-form election-drawer-form" noValidate onSubmit={save}>
              <label>
                {text.code}
                <input name="code" required defaultValue={seat.code} aria-invalid={Boolean(fieldErrors.code)} />
                {fieldErrors.code ? <span className="field-error">{fieldErrors.code}</span> : null}
              </label>
              <label>
                {text.name}
                <input name="name" required defaultValue={seat.name} aria-invalid={Boolean(fieldErrors.name)} />
                {fieldErrors.name ? <span className="field-error">{fieldErrors.name}</span> : null}
              </label>
              <p className="form-note">{text.election}: {seat.election.title}</p>
              {seat.typeLocked ? (
                <p className="form-note">{text.assembly}: {selectedType?.name || seat.assemblyBody?.name || seat.electionType?.name || ""}</p>
              ) : (
                <label>
                  {text.assembly}
                  <select
                    required={Boolean(seat.assemblyBody)}
                    value={electionTypeId}
                    aria-invalid={Boolean(fieldErrors.electionTypeId)}
                    onChange={(event) => setElectionTypeId(event.target.value)}
                  >
                    <option value="">{seat.assemblyBody ? text.selectAssembly : fill(text.keepCurrent, { name: seat.electionType?.name || text.currentRecord })}</option>
                    {typeChoices.map((type) => (
                      <option key={type.code} value={type.code || ""}>{type.name}</option>
                    ))}
                  </select>
                  {fieldErrors.electionTypeId ? <span className="field-error">{fieldErrors.electionTypeId}</span> : null}
                </label>
              )}
              <label>
                {text.province}
                <select name="province" required defaultValue={seat.province} aria-invalid={Boolean(fieldErrors.province)}>
                  {provinces.map((item) => (
                    <option key={item} value={item}>{provinceLabel(language, item)}</option>
                  ))}
                </select>
                {fieldErrors.province ? <span className="field-error">{fieldErrors.province}</span> : null}
              </label>
              <label>
                {text.district}
                <input name="district" required defaultValue={seat.district} aria-invalid={Boolean(fieldErrors.district)} />
                {fieldErrors.district ? <span className="field-error">{fieldErrors.district}</span> : null}
              </label>
              <label>
                {text.registeredVoters}
                <input
                  name="registeredVoters"
                  inputMode="numeric"
                  required
                  defaultValue={String(seat.registeredVoters)}
                  aria-invalid={Boolean(fieldErrors.registeredVoters)}
                />
                {fieldErrors.registeredVoters ? <span className="field-error">{fieldErrors.registeredVoters}</span> : null}
              </label>
              <label>
                {text.maleVoters}
                <input name="maleRegisteredVoters" inputMode="numeric" defaultValue={seat.maleRegisteredVoters ?? ""} aria-invalid={Boolean(fieldErrors.maleRegisteredVoters)} />
                {fieldErrors.maleRegisteredVoters ? <span className="field-error">{fieldErrors.maleRegisteredVoters}</span> : null}
              </label>
              <label>
                {text.femaleVoters}
                <input name="femaleRegisteredVoters" inputMode="numeric" defaultValue={seat.femaleRegisteredVoters ?? ""} aria-invalid={Boolean(fieldErrors.femaleRegisteredVoters)} />
                {fieldErrors.femaleRegisteredVoters ? <span className="field-error">{fieldErrors.femaleRegisteredVoters}</span> : null}
              </label>
              <label>
                {text.extent}
                <textarea
                  name="extentOfConstituency"
                  rows={3}
                  placeholder={text.extentPlaceholder}
                  defaultValue={seat.extentOfConstituency || ""}
                />
              </label>
              {formError ? <p className="field-error" role="alert">{formError}</p> : null}
              <div className="election-drawer-actions">
                <button type="submit" className="button primary" disabled={busy}>
                  {busy ? text.saving : text.save}
                </button>
              </div>
            </form>
          ) : null}
          {seat && (!editing || !canUpdate) ? (
            <>
              <dl>
                <div>
                  <dt>{text.code}</dt>
                  <dd dir="ltr">{seat.code}</dd>
                </div>
                <div>
                  <dt>{text.name}</dt>
                  <dd>{seat.name}</dd>
                </div>
                <div>
                  <dt>{text.election}</dt>
                  <dd>{seat.election.title}</dd>
                </div>
                <div>
                  <dt>{text.assembly}</dt>
                  <dd>{seat.assemblyBody?.name || seat.electionType?.name || ""}</dd>
                </div>
                <div>
                  <dt>{text.province}</dt>
                  <dd>{provinceLabel(language, seat.province)}</dd>
                </div>
                <div>
                  <dt>{text.district}</dt>
                  <dd>{seat.district}</dd>
                </div>
                <div>
                  <dt>{text.registeredVoters}</dt>
                  <dd>{seat.registeredVoters.toLocaleString()}</dd>
                </div>
                <div>
                  <dt>{text.maleVoters}</dt>
                  <dd>{seat.maleRegisteredVoters == null ? "—" : seat.maleRegisteredVoters.toLocaleString()}</dd>
                </div>
                <div>
                  <dt>{text.femaleVoters}</dt>
                  <dd>{seat.femaleRegisteredVoters == null ? "—" : seat.femaleRegisteredVoters.toLocaleString()}</dd>
                </div>
                <div>
                  <dt>{text.extent}</dt>
                  <dd>{seat.extentOfConstituency || "—"}</dd>
                </div>
              </dl>
              {canUpdate ? (
                <div className="election-detail-actions">
                  <button type="button" className="button secondary" onClick={onEdit}>
                    {text.update}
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
