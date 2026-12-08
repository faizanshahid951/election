import { useEffect, useState, type FormEvent } from "react";
import { api } from "./api";
import { EmptyState } from "./ui";

type CategoryRow = { id: string; code: string; name: string; description?: string | null; electionCount: number };
type AssemblyRow = { id: string; code: string; name: string; description?: string | null; electionCount: number; constituencyCount: number };

export function ElectionTypesPage({ notify }: { notify: (message: string) => void }) {
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [assemblies, setAssemblies] = useState<AssemblyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [categoryRows, assemblyRows] = await Promise.all([
        api.get("/election-categories"),
        api.get("/assembly-bodies"),
      ]);
      setCategories(categoryRows);
      setAssemblies(assemblyRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load categories and assemblies.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <section className="party-election-board election-type-board" aria-labelledby="election-types-title">
      <div className="party-election-head">
        <h1 id="election-types-title">Categories and assemblies</h1>
        <button type="button" className="button primary" onClick={() => setCreating(true)}>
          New Election Type
        </button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {loading ? <p role="status">Loading records…</p> : null}
      <h2>Election categories</h2>
      {!loading && !categories.length ? <EmptyState title="No categories" body="The category list could not be loaded." /> : null}
      {categories.length ? (
        <div className="setup-table-wrap">
          <table className="setup-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Description</th>
                <th>Elections</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((row) => (
                <tr key={row.id}>
                  <td>{row.code}</td>
                  <td>{row.name}</td>
                  <td>{row.description || "—"}</td>
                  <td>{row.electionCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <h2>Assembly and body types</h2>
      {!loading && !assemblies.length ? <EmptyState title="No assemblies" body="The assembly list could not be loaded." /> : null}
      {assemblies.length ? (
        <div className="setup-table-wrap">
          <table className="setup-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Description</th>
                <th>Elections</th>
                <th>Constituencies</th>
              </tr>
            </thead>
            <tbody>
              {assemblies.map((row) => (
                <tr key={row.id}>
                  <td>{row.code}</td>
                  <td>{row.name}</td>
                  <td>{row.description || "—"}</td>
                  <td>{row.electionCount}</td>
                  <td>{row.constituencyCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="form-note">These lists are fixed.</p>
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
    </section>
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
