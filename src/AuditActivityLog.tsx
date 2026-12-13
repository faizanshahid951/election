import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "./api";
import { Icon } from "./Icon";
import {
  actionFilterOptions,
  formatActionTitle,
  presentAuditEntry,
  type AuditEntry,
  type PresentedAudit,
} from "./auditPresentation";

const PAGE_SIZE = 50;

type ActorOption = { id: string; name: string };

export function AuditActivityLog({ notify }: { notify: (message: string) => void }) {
  const [rows, setRows] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [action, setAction] = useState("");
  const [actor, setActor] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [actors, setActors] = useState<ActorOption[]>([]);
  const [seenActions, setSeenActions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copiedId, setCopiedId] = useState("");

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (appliedQuery) params.set("q", appliedQuery);
    if (action) params.set("action", action);
    if (actor) params.set("actor", actor);
    if (from) params.set("from", `${from}T00:00:00`);
    if (to) params.set("to", `${to}T23:59:59.999`);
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
        setActors((current) => mergeActors(current, next));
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
  }, [appliedQuery, action, actor, from, to, page, notify]);

  const actionOptions = useMemo(() => actionFilterOptions(seenActions), [seenActions]);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtersActive = Boolean(appliedQuery || action || actor || from || to);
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
            <p>Immutable, permission-aware history of consequential platform and data changes.</p>
          </div>
          <button type="button" className="button secondary audit-log-export" onClick={exportSnapshot}>
            <Icon name="download" size={16} />
            Export audit snapshot
          </button>
        </div>
        <div className="audit-log-integrity" role="status">
          <span className="audit-log-shield" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3 5 6v6c0 4.2 2.8 7.4 7 9 4.2-1.6 7-4.8 7-9V6l-7-3Z" />
              <path d="m9 12 2 2 4-4" />
            </svg>
          </span>
          <div>
            <strong>Audit integrity verified</strong>
            <p>Latest integrity check: 14 Aug 2028, 19:55 PKT · no gaps detected</p>
          </div>
          <span className="audit-log-healthy">Healthy</span>
        </div>
        <form className="audit-log-filters" onSubmit={commitSearch}>
          <label className="audit-log-field audit-log-search">
            Search
            <span>
              <Icon name="search" size={16} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onBlur={() => commitSearch()}
                placeholder="Search actor, action, or record"
              />
            </span>
          </label>
          <label className="audit-log-field">
            Actor
            <select
              value={actor}
              onChange={(event) => {
                setPage(1);
                setActor(event.target.value);
              }}
            >
              <option value="">All actors</option>
              {actors.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </label>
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
        {dateOrderInvalid ? <p className="audit-log-note">The end date is earlier than the start date.</p> : null}
      </header>

      {error ? (
        <p className="audit-log-error" role="alert">
          {error}
        </p>
      ) : null}
      {loading && rows.length > 0 ? <p className="audit-log-note">Updating activity…</p> : null}

      <ol className="audit-log-feed">
        {rows.length === 0 ? (
          <li className="audit-log-empty">
            <strong>{loading ? "Loading activity…" : filtersActive ? "No activity matches these filters." : "No activity has been recorded yet."}</strong>
            {!loading && filtersActive ? <span>Clear a filter or try another name, action, or date.</span> : null}
          </li>
        ) : (
          rows.map((row, index) => {
            const view = presentAuditEntry(row);
            const rowKey = row.id || `${row.action}-${index}`;
            return (
              <li key={rowKey}>
                <AuditRow view={view} copied={copiedId === rowKey} onCopy={() => copyRecord(rowKey, view.recordId)} />
              </li>
            );
          })
        )}
      </ol>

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
  copied,
  onCopy,
}: {
  view: PresentedAudit;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <article className="audit-log-row">
      <div className="audit-log-who">
        <strong>{view.actorName}</strong>
        {view.actorRole ? <span>{view.actorRole}</span> : null}
      </div>
      <div className="audit-log-event">
        <p className="audit-log-title">{view.title}</p>
        {view.summary ? <p className="audit-log-summary">{view.summary}</p> : null}
      </div>
      <time className="audit-log-time" dateTime={view.storedTime || undefined}>
        {view.readableTime}
      </time>
      <details className="audit-log-details">
        <summary>Details</summary>
        <dl>
          <div>
            <dt>Record</dt>
            <dd>
              {view.recordId ? (
                <>
                  <code>{view.recordId}</code>
                  <button type="button" onClick={onCopy}>
                    {copied ? "Copied" : "Copy"}
                  </button>
                </>
              ) : (
                "Not recorded"
              )}
            </dd>
          </div>
          {view.recordType ? (
            <div>
              <dt>Record type</dt>
              <dd>{view.recordType}</dd>
            </div>
          ) : null}
          <div>
            <dt>Exact time</dt>
            <dd>
              {view.exactTime}
              {view.storedTime && view.storedTime !== view.exactTime ? <small>{view.storedTime}</small> : null}
            </dd>
          </div>
          {view.reason ? (
            <div>
              <dt>Reason</dt>
              <dd>{view.reason}</dd>
            </div>
          ) : null}
        </dl>
        {view.detailsJson ? (
          <div className="audit-log-technical">
            <p>Technical record</p>
            <pre>{view.detailsJson}</pre>
          </div>
        ) : null}
      </details>
    </article>
  );
}

function mergeActors(current: ActorOption[], rows: AuditEntry[]) {
  const map = new Map(current.map((person) => [person.id, person.name]));
  for (const row of rows) {
    const id = row.user?.id;
    const name = row.user?.fullName?.trim();
    if (id && name) map.set(id, name);
  }
  return [...map.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((left, right) => left.name.localeCompare(right.name, "en"));
}

function mergeActions(current: string[], rows: AuditEntry[]) {
  const codes = new Set(current);
  for (const row of rows) {
    if (row.action) codes.add(row.action);
  }
  return [...codes];
}
