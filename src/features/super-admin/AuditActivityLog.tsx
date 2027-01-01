import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "../../shared/api/api";
import { useAuth } from "../../app/providers/AuthContext";
import { useShell } from "../../app/layout/shellContext";
import { Icon } from "../../shared/components/Icon";
import { fill, sharedText } from "../../shared/language/sharedLabels";
import { pageDir } from "../../shared/language/uiText";
import { auditText } from "./auditLabels";
import {
  actionFilterOptions,
  formatActionTitle,
  presentAuditEntry,
  type AuditEntry,
  type PresentedAudit,
} from "./auditPresentation";
import type { Language } from "../../shared/language/language";

const PAGE_SIZE = 50;

type ActorOption = { id: string; name: string; preserved?: boolean };
type PartyOption = { id: string; name: string };

export function AuditActivityLog({ notify }: { notify: (message: string) => void }) {
  const { user } = useAuth();
  const { language } = useShell();
  const text = auditText(language);
  const shared = sharedText(language);
  const superAdmin = user?.role === "SUPER_ADMIN";
  const [rows, setRows] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [action, setAction] = useState("");
  const [actor, setActor] = useState("");
  const [actorLabel, setActorLabel] = useState("");
  const [party, setParty] = useState("");
  const [parties, setParties] = useState<PartyOption[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [seenActions, setSeenActions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copiedId, setCopiedId] = useState("");
  const [openId, setOpenId] = useState("");

  useEffect(() => {
    if (!superAdmin) return;
    let cancelled = false;
    api
      .get("/audit-logs/parties")
      .then((data) => {
        if (!cancelled) setParties(Array.isArray(data?.parties) ? data.parties : []);
      })
      .catch(() => {
        if (!cancelled) setParties([]);
      });
    return () => {
      cancelled = true;
    };
  }, [superAdmin]);

  useEffect(() => {
    if (from && to && from > to) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    const params = new URLSearchParams();
    if (appliedQuery) params.set("q", appliedQuery);
    if (action) params.set("action", action);
    if (actor) params.set("actor", actor);
    if (superAdmin && party) params.set("party", party);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    params.set("page", String(page));
    params.set("take", String(PAGE_SIZE));
    setLoading(true);
    setError("");
    api
      .get(`/audit-logs?${params.toString()}`)
      .then((data) => {
        if (cancelled) return;
        const next = (Array.isArray(data?.rows) ? data.rows : []) as AuditEntry[];
        setRows(next);
        setTotal(Number(data?.total) || 0);
        setSeenActions((current) => mergeActions(current, next));
        setLoading(false);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        const message = err.message || text.loadFailed;
        setError(message);
        setLoading(false);
        notify(message);
      });
    return () => {
      cancelled = true;
    };
  }, [appliedQuery, action, actor, party, from, to, page, notify, superAdmin, text.loadFailed]);

  const actionOptions = useMemo(() => actionFilterOptions(seenActions, language), [seenActions, language]);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtersActive = Boolean(appliedQuery || action || actor || party || from || to);
  const dateOrderInvalid = Boolean(from && to && from > to);

  const commitSearch = (event?: FormEvent) => {
    event?.preventDefault();
    const next = query.trim();
    if (next === appliedQuery) return;
    setPage(1);
    setAppliedQuery(next);
  };

  const clearFilters = () => {
    setQuery("");
    setAppliedQuery("");
    setAction("");
    setActor("");
    setActorLabel("");
    setParty("");
    setFrom("");
    setTo("");
    setPage(1);
  };

  const copyRecord = async (rowKey: string, recordId: string) => {
    if (!recordId) return;
    try {
      await navigator.clipboard.writeText(recordId);
      setCopiedId(rowKey);
      notify(text.copied);
    } catch {
      notify(text.copyFailed);
    }
  };

  const exportSnapshot = async () => {
    if (dateOrderInvalid) {
      notify(text.dateOrder);
      return;
    }
    try {
      const params = new URLSearchParams({ format: "csv" });
      if (appliedQuery) params.set("q", appliedQuery);
      if (action) params.set("action", action);
      if (actor) params.set("actor", actor);
      if (superAdmin && party) params.set("party", party);
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const res = await api.file(`/audit-logs?${params.toString()}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "audit-logs.csv";
      link.click();
      URL.revokeObjectURL(url);
      notify(text.exportStarted);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : text.exportFailed);
    }
  };

  return (
    <section className="audit-log" aria-label={text.aria} dir={pageDir(language)}>
      <header className="audit-log-header">
        <div className="audit-log-heading">
          <div>
            <h1>{text.title}</h1>
            <p>{text.subtitle}</p>
          </div>
          <button type="button" className="button secondary audit-log-export" onClick={exportSnapshot}>
            <Icon name="download" size={16} />
            {text.export}
          </button>
        </div>
        {rows.some((row) => row.simulated) ? (
          <div className="ops-demo-banner" role="status">
            <Icon name="alert" size={16} />
            <strong>{text.simulated}</strong>
            <span>{text.simulatedBody}</span>
          </div>
        ) : null}
        <form className="audit-log-filters" onSubmit={commitSearch}>
          <label className="audit-log-field audit-log-search">
            {text.search}
            <span>
              <Icon name="search" size={16} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onBlur={() => commitSearch()}
                placeholder={text.searchPlaceholder}
              />
            </span>
          </label>
          <ActorFilter
            language={language}
            selectedId={actor}
            selectedLabel={actorLabel}
            party={superAdmin ? party : ""}
            onChange={(id, name) => {
              setPage(1);
              setActor(id);
              setActorLabel(name);
            }}
          />
          {superAdmin ? (
            <label className="audit-log-field">
              {text.party}
              <select
                value={party}
                onChange={(event) => {
                  setPage(1);
                  setParty(event.target.value);
                }}
              >
                <option value="">{text.allParties}</option>
                <option value="none">{text.systemNoParty}</option>
                {parties.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="audit-log-field">
            {text.action}
            <select
              value={action}
              onChange={(event) => {
                setPage(1);
                setAction(event.target.value);
              }}
            >
              <option value="">{text.allActions}</option>
              {actionOptions.map((code) => (
                <option key={code} value={code}>
                  {formatActionTitle(code, language)}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="audit-log-dates">
            <legend>{text.dateRange}</legend>
            <label>
              {text.from}
              <input
                type="date"
                value={from}
                onChange={(event) => {
                  setPage(1);
                  setFrom(event.target.value);
                }}
              />
            </label>
            <label>
              {text.to}
              <input
                type="date"
                value={to}
                onChange={(event) => {
                  setPage(1);
                  setTo(event.target.value);
                }}
              />
            </label>
          </fieldset>
          {filtersActive ? (
            <button type="button" className="audit-log-clear" onClick={clearFilters}>
              {text.clearFilters}
            </button>
          ) : null}
        </form>
        {dateOrderInvalid ? (
          <p className="audit-log-error" role="alert">
            {text.dateOrder}
          </p>
        ) : null}
      </header>

      {error ? (
        <p className="audit-log-error" role="alert">
          {error}
        </p>
      ) : null}
      {loading && rows.length > 0 ? <p className="audit-log-note">{text.updating}</p> : null}

      <div className="audit-log-table" role="table" aria-label={text.records}>
        <div className="audit-log-table-head" role="row">
          <span role="columnheader">{text.performedBy}</span>
          <span role="columnheader">{text.party}</span>
          <span role="columnheader">{text.activity}</span>
          <span role="columnheader">{text.affected}</span>
          <span role="columnheader">{text.when}</span>
          <span role="columnheader">
            <span className="audit-log-sr">{text.expand}</span>
          </span>
        </div>
        {rows.length === 0 ? (
          <div className="audit-log-empty" role="row">
            <strong>{loading ? text.loading : filtersActive ? text.noMatch : text.empty}</strong>
            {!loading && filtersActive ? <span>{text.noMatchBody}</span> : null}
          </div>
        ) : (
          rows.map((row, index) => {
            const view = presentAuditEntry(row, language);
            const rowKey = row.id || `${row.action}-${index}`;
            return (
              <AuditRow
                key={rowKey}
                language={language}
                view={view}
                open={openId === rowKey}
                copied={copiedId === rowKey}
                onToggle={() => setOpenId((current) => (current === rowKey ? "" : rowKey))}
                onCopy={() => copyRecord(rowKey, view.recordId)}
              />
            );
          })
        )}
      </div>

      <footer className="audit-log-pager">
        <span>
          {fill(text.showing, { shown: rows.length, total })}
        </span>
        <div>
          <button type="button" className="button secondary" disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))}>
            {shared.previous}
          </button>
          <span>
            {fill(shared.pageOfShort, { page, pages: pageCount })}
          </span>
          <button type="button" className="button secondary" disabled={page >= pageCount || loading} onClick={() => setPage((current) => current + 1)}>
            {shared.next}
          </button>
        </div>
      </footer>
    </section>
  );
}

function AuditRow({
  language,
  view,
  open,
  copied,
  onToggle,
  onCopy,
}: {
  language: Language;
  view: PresentedAudit;
  open: boolean;
  copied: boolean;
  onToggle: () => void;
  onCopy: () => void;
}) {
  const text = auditText(language);
  const roleLabel = view.roleAtEvent || (view.currentRole ? `${view.currentRole} · ${text.current}` : text.roleMissing);
  return (
    <div className={open ? "audit-log-block is-open" : "audit-log-block"} role="row">
      <div className="audit-log-cell" role="cell" data-label={text.performedBy}>
        <strong>{view.actorName}</strong>
        <span>{roleLabel}</span>
      </div>
      <div className="audit-log-cell" role="cell" data-label={text.party}>
        {view.party}
      </div>
      <div className="audit-log-cell" role="cell" data-label={text.activity}>
        {view.activity}
      </div>
      <div className="audit-log-cell" role="cell" data-label={text.affected}>
        {view.affected}
      </div>
      <div className="audit-log-cell" role="cell" data-label={text.when}>
        <time dateTime={view.storedTime || undefined} dir="ltr">{view.when}</time>
      </div>
      <div className="audit-log-cell audit-log-expand" role="cell">
        <button type="button" aria-expanded={open} onClick={onToggle}>
          {open ? text.hide : text.details}
        </button>
      </div>
      {open ? (
        <div className="audit-log-details">
          <dl>
            {view.fields.map((field) => (
              <div key={field.label}>
                <dt>{field.label}</dt>
                <dd>{field.value}</dd>
              </div>
            ))}
          </dl>
          {view.detailsJson || view.recordId ? (
            <details className="audit-log-advanced">
              <summary>{text.advanced}</summary>
              {view.recordId ? (
                <p>
                  <code dir="ltr">{view.recordId}</code>
                  <button type="button" onClick={onCopy}>
                    {copied ? text.copiedShort : text.copyId}
                  </button>
                </p>
              ) : null}
              {view.detailsJson ? <pre dir="ltr">{view.detailsJson}</pre> : <p>{text.noMetadata}</p>}
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ActorFilter({
  language,
  selectedId,
  selectedLabel,
  party,
  onChange,
}: {
  language: Language;
  selectedId: string;
  selectedLabel: string;
  party: string;
  onChange: (id: string, name: string) => void;
}) {
  const copy = auditText(language);
  const [typed, setTyped] = useState(selectedLabel);
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<ActorOption[]>([]);
  useEffect(() => {
    setTyped(selectedLabel);
  }, [selectedLabel]);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const handle = window.setTimeout(() => {
      const params = new URLSearchParams();
      const query = typed.trim();
      if (query && query !== selectedLabel) params.set("q", query);
      if (party) params.set("party", party);
      api
        .get(`/audit-logs/actors?${params.toString()}`)
        .then((data) => {
          if (!cancelled) setOptions(Array.isArray(data?.actors) ? data.actors : []);
        })
        .catch(() => {
          if (!cancelled) setOptions([]);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [open, typed, selectedLabel, party]);
  return (
    <label className="audit-log-field audit-log-actor">
      {copy.actor}
      <input
        value={typed}
        placeholder={copy.allActors}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          setTyped(event.target.value);
          setOpen(true);
          if (!event.target.value.trim()) onChange("", "");
        }}
        onBlur={() => {
          window.setTimeout(() => {
            setOpen(false);
            setTyped(selectedLabel);
          }, 150);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
      />
      {open ? (
        <div className="audit-log-actor-menu" role="listbox">
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onChange("", "");
              setTyped("");
              setOpen(false);
            }}
          >
            {copy.allActors}
          </button>
          {options.map((person) => (
            <button
              type="button"
              key={person.id}
              role="option"
              aria-selected={person.id === selectedId}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange(person.id, person.name);
                setTyped(person.name);
                setOpen(false);
              }}
            >
              {person.name}
              {person.preserved ? <small>{copy.preserved}</small> : null}
            </button>
          ))}
          {options.length === 0 ? <p>{copy.noActors}</p> : null}
        </div>
      ) : null}
    </label>
  );
}

function mergeActions(current: string[], rows: AuditEntry[]) {
  const codes = new Set(current);
  for (const row of rows) {
    if (row.action) codes.add(row.action);
  }
  return [...codes];
}
