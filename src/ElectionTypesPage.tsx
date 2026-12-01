import { useEffect, useState, type FormEvent } from "react";
import { api } from "./api";
import { EmptyState, SetupBadge } from "./ui";

type ElectionTypeRow = {
  id: string;
  name: string;
  active: boolean;
  electionCount: number;
  constituencyCount: number;
};

function inUse(row: ElectionTypeRow) {
  return row.electionCount > 0 || row.constituencyCount > 0;
}

export function ElectionTypesPage({ notify }: { notify: (message: string) => void }) {
  const [rows, setRows] = useState<ElectionTypeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<ElectionTypeRow | null>(null);
  const [pendingDelete, setPendingDelete] = useState("");
  const [busyId, setBusyId] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      setRows(await api.get("/election-types"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load election types.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const visible = rows.filter((row) => row.name.toLowerCase().includes(search.trim().toLowerCase()));

  async function setActive(row: ElectionTypeRow, active: boolean) {
    setBusyId(row.id);
    try {
      await api.patch(`/election-types/${row.id}`, { active });
      notify(active ? "Election type activated." : "Election type deactivated.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update this election type.");
    } finally {
      setBusyId("");
    }
  }

  async function remove(row: ElectionTypeRow) {
    setBusyId(row.id);
    try {
      await api.delete(`/election-types/${row.id}`);
      notify("Election type deleted.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this election type.");
    } finally {
      setBusyId("");
    }
  }

  return (
    <>
      <section className="party-election-board election-type-board" aria-labelledby="election-types-title">
        <div className="party-election-head">
          <h1 id="election-types-title">Election Types</h1>
          <button type="button" className="button primary" onClick={() => setCreating(true)}>
            New Election Type
          </button>
        </div>
        <div className="party-election-toolbar">
          <input
            aria-label="Search Election Types"
            placeholder="Search Election Types"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {error ? <p role="alert">{error}</p> : null}
        {loading ? <p role="status">Loading records…</p> : null}
        {!loading && visible.length === 0 ? (
          <EmptyState
            title={error ? "Could not load election types" : "No matching records"}
            body="Adjust the search or add a new election type."
          />
        ) : null}
        {visible.length ? (
          <>
            <div className="party-election-cols" aria-hidden="true">
              <span>Type Name</span>
              <span>Status</span>
              <span>Actions</span>
            </div>
            <ul className="party-election-list">
              {visible.map((row) => (
                <li key={row.id}>
                  <div>
                    <strong>{row.name}</strong>
                  </div>
                  <div className="party-election-status">
                    <SetupBadge tone={row.active ? "green" : "gray"}>{row.active ? "Active" : "Inactive"}</SetupBadge>
                  </div>
                  <div className="election-type-actions">
                    <button type="button" className="button secondary" disabled={busyId === row.id} onClick={() => setRenaming(row)}>
                      Rename
                    </button>
                    <button
                      type="button"
                      className="button secondary"
                      disabled={busyId === row.id}
                      onClick={() => void setActive(row, !row.active)}
                    >
                      {row.active ? "Deactivate" : "Activate"}
                    </button>
                    {inUse(row) ? null : pendingDelete === row.id ? (
                      <button type="button" className="button secondary" disabled={busyId === row.id} onClick={() => void remove(row)}>
                        Confirm delete
                      </button>
                    ) : (
                      <button type="button" className="button secondary" disabled={busyId === row.id} onClick={() => setPendingDelete(row.id)}>
                        Delete
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
      {creating ? (
        <TypeNameDrawer
          title="New election type"
          submitLabel="Save"
          onClose={() => setCreating(false)}
          onSubmit={async (name) => {
            await api.post("/election-types", { name });
            notify("Election type created.");
            setCreating(false);
            await load();
          }}
        />
      ) : null}
      {renaming ? (
        <TypeNameDrawer
          title="Rename election type"
          submitLabel="Save"
          initial={renaming.name}
          onClose={() => setRenaming(null)}
          onSubmit={async (name) => {
            await api.patch(`/election-types/${renaming.id}`, { name });
            notify("Election type renamed.");
            setRenaming(null);
            await load();
          }}
        />
      ) : null}
    </>
  );
}

function TypeNameDrawer({
  title,
  submitLabel,
  initial = "",
  onClose,
  onSubmit,
}: {
  title: string;
  submitLabel: string;
  initial?: string;
  onClose: () => void;
  onSubmit: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) {
      setError("Election type name is required.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onSubmit(name.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save this election type.");
      setBusy(false);
    }
  }

  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label="Close" onClick={onClose} disabled={busy} />
      <aside className="agent-drawer" role="dialog" aria-modal="true" aria-labelledby="election-type-drawer-title">
        <header className="agent-drawer-head">
          <h2 id="election-type-drawer-title">{title}</h2>
          <button type="button" className="button secondary" onClick={onClose} disabled={busy}>
            Close
          </button>
        </header>
        <form className="agent-drawer-form election-drawer-form" noValidate onSubmit={save}>
          <label htmlFor="election-type-name">
            Type Name
            <input
              id="election-type-name"
              value={name}
              required
              autoFocus
              maxLength={80}
              placeholder="Enter the election type name"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {error ? <p className="field-error" role="alert">{error}</p> : null}
          <div className="election-drawer-actions">
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? "Saving…" : submitLabel}
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
