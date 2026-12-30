import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "../../shared/api/api";
import { useAuth } from "../../app/providers/AuthContext";
import { Icon } from "../../shared/components/Icon";
import {
  actionFilterOptions,
  formatActionTitle,
  presentAuditEntry,
  type AuditEntry,
  type PresentedAudit,
} from "./auditPresentation";

const PAGE_SIZE = 50;

type ActorOption = { id: string; name: string; preserved?: boolean };
type PartyOption = { id: string; name: string };

export function AuditActivityLog({ notify }: { notify: (message: string) => void }) {
  const { user } = useAuth();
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
        const message = err.message || "Activity could not be loaded.";
        setError(message);
        setLoading(false);
        notify(message);
      });
    return () => {
      cancelled = true;
    };
  }, [appliedQuery, action, actor, party, from, to, page, notify, superAdmin]);

  const actionOptions = useMemo(() => actionFilterOptions(seenActions), [seenActions]);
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
      notify("Record id copied");
    } catch {
      notify("Could not copy the record id");
    }
  };

  const exportSnapshot = async () => {
    if (dateOrderInvalid) {
      notify("The end date is earlier than the start date.");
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
      notify("Audit CSV download started");
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Audit export failed");
    }
  };

  return (
    <section className="audit-log" aria-label="Activity and audit log">
      <header className="audit-log-header">
        <div className="audit-log-heading">
          <div>
            <h1>Activity and audit log</h1>
            <p>Track important system activities and record changes.</p>
          </div>
          <button type="button" className="button secondary audit-log-export" onClick={exportSnapshot}>
            <Icon name="download" size={16} />
            Export audit snapshot
          </button>
        </div>
        {rows.some((row) => row.simulated) ? (
          <div className="ops-demo-banner" role="status">
            <Icon name="alert" size={16} />
            <strong>Simulated election records</strong>
            <span>Some activity on this page comes from simulated elections. Other records are unchanged.</span>
          </div>
        ) : null}
        <form className="audit-log-filters" onSubmit={commitSearch}>
          <label className="audit-log-field audit-log-search">
            Search
            <span>
              <Icon name="search" size={16} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onBlur={() => commitSearch()}
                placeholder="Search actor, party, election, or station"
              />
            </span>
          </label>
          <ActorFilter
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
              Political party
              <select
                value={party}
                onChange={(event) => {
                  setPage(1);
                  setParty(event.target.value);
                }}
              >
                <option value="">All parties</option>
                <option value="none">System activities without a political party</option>
                {parties.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="audit-log-field">
            Action
            <select
              value={action}
              onChange={(event) => {
                setPage(1);
                setAction(event.target.value);
              }}
            >
              <option value="">All actions</option>
              {actionOptions.map((code) => (
                <option key={code} value={code}>
                  {formatActionTitle(code)}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="audit-log-dates">
            <legend>Date range</legend>
            <label>
              From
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
              To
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
              Clear filters
            </button>
          ) : null}
        </form>
        {dateOrderInvalid ? (
          <p className="audit-log-error" role="alert">
            The end date is earlier than the start date.
          </p>
        ) : null}
      </header>

      {error ? (
        <p className="audit-log-error" role="alert">
          {error}
        </p>
      ) : null}
      {loading && rows.length > 0 ? <p className="audit-log-note">Updating activity…</p> : null}

      <div className="audit-log-table" role="table" aria-label="Activity records">
        <div className="audit-log-table-head" role="row">
          <span role="columnheader">Performed by</span>
          <span role="columnheader">Political party</span>
          <span role="columnheader">Activity</span>
          <span role="columnheader">Affected record</span>
          <span role="columnheader">Date and time</span>
          <span role="columnheader">
            <span className="audit-log-sr">Expand details</span>
          </span>
        </div>
        {rows.length === 0 ? (
          <div className="audit-log-empty" role="row">
            <strong>{loading ? "Loading activity…" : filtersActive ? "No activity matches these filters." : "No activity has been recorded yet."}</strong>
            {!loading && filtersActive ? <span>Clear a filter or try another name, action, or date.</span> : null}
          </div>
        ) : (
          rows.map((row, index) => {
            const view = presentAuditEntry(row);
            const rowKey = row.id || `${row.action}-${index}`;
            return (
              <AuditRow
                key={rowKey}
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
          Showing {rows.length} of {total}
        </span>
        <div>
          <button type="button" className="button secondary" disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))}>
            Previous
          </button>
          <span>
            Page {page} of {pageCount}
          </span>
          <button type="button" className="button secondary" disabled={page >= pageCount || loading} onClick={() => setPage((current) => current + 1)}>
            Next
          </button>
        </div>
      </footer>
    </section>
  );
}

function AuditRow({
  view,
  open,
  copied,
  onToggle,
  onCopy,
}: {
  view: PresentedAudit;
  open: boolean;
  copied: boolean;
  onToggle: () => void;
  onCopy: () => void;
}) {
  const roleLabel = view.roleAtEvent || (view.currentRole ? `${view.currentRole} · current` : "Role not recorded");
  return (
    <div className={open ? "audit-log-block is-open" : "audit-log-block"} role="row">
      <div className="audit-log-cell" role="cell" data-label="Performed by">
        <strong>{view.actorName}</strong>
        <span>{roleLabel}</span>
      </div>
      <div className="audit-log-cell" role="cell" data-label="Political party">
        {view.party}
      </div>
      <div className="audit-log-cell" role="cell" data-label="Activity">
        {view.activity}
      </div>
      <div className="audit-log-cell" role="cell" data-label="Affected record">
        {view.affected}
      </div>
      <div className="audit-log-cell" role="cell" data-label="Date and time">
        <time dateTime={view.storedTime || undefined}>{view.when}</time>
      </div>
      <div className="audit-log-cell audit-log-expand" role="cell">
        <button type="button" aria-expanded={open} onClick={onToggle}>
          {open ? "Hide" : "Details"}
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
              <summary>Advanced details</summary>
              {view.recordId ? (
                <p>
                  <code>{view.recordId}</code>
                  <button type="button" onClick={onCopy}>
                    {copied ? "Copied" : "Copy record id"}
                  </button>
                </p>
              ) : null}
              {view.detailsJson ? <pre>{view.detailsJson}</pre> : <p>No technical metadata was stored.</p>}
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ActorFilter({
  selectedId,
  selectedLabel,
  party,
  onChange,
}: {
  selectedId: string;
  selectedLabel: string;
  party: string;
  onChange: (id: string, name: string) => void;
}) {
  const [text, setText] = useState(selectedLabel);
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<ActorOption[]>([]);
  useEffect(() => {
    setText(selectedLabel);
  }, [selectedLabel]);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const handle = window.setTimeout(() => {
      const params = new URLSearchParams();
      const typed = text.trim();
      if (typed && typed !== selectedLabel) params.set("q", typed);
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
  }, [open, text, selectedLabel, party]);
  return (
    <label className="audit-log-field audit-log-actor">
      Actor
      <input
        value={text}
        placeholder="All actors"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
          if (!event.target.value.trim()) onChange("", "");
        }}
        onBlur={() => {
          window.setTimeout(() => {
            setOpen(false);
            setText(selectedLabel);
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
              setText("");
              setOpen(false);
            }}
          >
            All actors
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
                setText(person.name);
                setOpen(false);
              }}
            >
              {person.name}
              {person.preserved ? <small>Preserved identity</small> : null}
            </button>
          ))}
          {options.length === 0 ? <p>No matching actors</p> : null}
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
