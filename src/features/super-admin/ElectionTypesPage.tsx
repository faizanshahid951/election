import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../shared/api/api";
import { EmptyState } from "../../shared/components/ui";

type CategoryRow = { id: string; code: string; name: string; description?: string | null; electionCount: number };
type AssemblyRow = { id: string; code: string; name: string; description?: string | null; electionCount: number; constituencyCount: number };
type CatalogKind = "category" | "assembly";
type Draft = { kind: CatalogKind; row: CategoryRow | AssemblyRow | null };

const COPY = {
  category: {
    add: "Add Category",
    createTitle: "New Election Category",
    editTitle: "Edit Election Category",
    name: "Category Name",
    code: "Category Code",
    save: "Save Category",
    namePlaceholder: "General Election",
    codePlaceholder: "GE",
    linked: "This code is linked to an election and cannot be changed.",
  },
  assembly: {
    add: "Add Assembly",
    createTitle: "New Assembly Type",
    editTitle: "Edit Assembly Type",
    name: "Assembly Name",
    code: "Assembly Code",
    save: "Save Assembly",
    namePlaceholder: "National Assembly",
    codePlaceholder: "NA",
    linked: "This code is linked to an election or constituency and cannot be changed.",
  },
} as const;

function inUse(row: CategoryRow | AssemblyRow) {
  const constituencies = "constituencyCount" in row ? row.constituencyCount : 0;
  return row.electionCount > 0 || constituencies > 0;
}

export function ElectionTypesPage({ notify }: { notify: (message: string) => void }) {
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [assemblies, setAssemblies] = useState<AssemblyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);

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
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {loading ? <p role="status">Loading records…</p> : null}

      <div className="catalog-section-head">
        <h2>Election categories</h2>
        <button type="button" className="button primary" onClick={() => setDraft({ kind: "category", row: null })}>
          Add Category
        </button>
      </div>
      {!loading && !categories.length ? <EmptyState title="No categories" body="Add an election category to use it on elections." /> : null}
      {categories.length ? (
        <CatalogTable
          rows={categories}
          onEdit={(row) => setDraft({ kind: "category", row })}
        />
      ) : null}

      <div className="catalog-section-head">
        <h2>Assembly types</h2>
        <button type="button" className="button primary" onClick={() => setDraft({ kind: "assembly", row: null })}>
          Add Assembly
        </button>
      </div>
      {!loading && !assemblies.length ? <EmptyState title="No assemblies" body="Add an assembly type to use it on elections and constituencies." /> : null}
      {assemblies.length ? (
        <CatalogTable
          rows={assemblies}
          onEdit={(row) => setDraft({ kind: "assembly", row })}
        />
      ) : null}

      {draft ? (
        <CatalogDrawer
          draft={draft}
          onClose={() => setDraft(null)}
          onSaved={async (message) => {
            notify(message);
            setDraft(null);
            await load();
          }}
        />
      ) : null}
    </section>
  );
}

function CatalogTable({
  rows,
  onEdit,
}: {
  rows: Array<CategoryRow | AssemblyRow>;
  onEdit: (row: CategoryRow | AssemblyRow) => void;
}) {
  return (
    <div className="setup-table-wrap">
      <table className="setup-table">
        <thead>
          <tr>
            <th>Code</th>
            <th>Name</th>
            <th>Description</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td data-label="Code">{row.code}</td>
              <td data-label="Name">{row.name}</td>
              <td data-label="Description">{row.description || "—"}</td>
              <td data-label="Actions">
                <button type="button" className="button secondary" onClick={() => onEdit(row)}>
                  Edit
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CatalogDrawer({
  draft,
  onClose,
  onSaved,
}: {
  draft: Draft;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const copy = COPY[draft.kind];
  const locked = Boolean(draft.row && inUse(draft.row));
  const [name, setName] = useState(draft.row?.name || "");
  const [code, setCode] = useState(draft.row?.code || "");
  const [description, setDescription] = useState(draft.row?.description || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const title = draft.row ? copy.editTitle : copy.createTitle;
  const titleId = "catalog-drawer-title";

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
      setError(`${copy.name} is required.`);
      return;
    }
    if (!code.trim()) {
      setError(`${copy.code} is required.`);
      return;
    }
    setBusy(true);
    setError("");
    const body = { name: name.trim(), code: code.trim(), description: description.trim() };
    const path = draft.kind === "category" ? "/election-categories" : "/assembly-bodies";
    try {
      if (draft.row) await api.patch(`${path}/${draft.row.id}`, body);
      else await api.post(path, body);
      await onSaved(draft.row ? `${copy.name.replace(" Name", "")} updated.` : `${copy.name.replace(" Name", "")} saved.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save this record.");
      setBusy(false);
    }
  }

  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label="Close" onClick={onClose} disabled={busy} />
      <aside className="agent-drawer catalog-drawer" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="agent-drawer-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="button secondary" onClick={onClose} disabled={busy}>
            Close
          </button>
        </header>
        <form className="agent-drawer-form election-drawer-form" noValidate onSubmit={save}>
          <label htmlFor="catalog-name">
            <span>{copy.name}</span>
            <input
              id="catalog-name"
              value={name}
              autoFocus
              maxLength={120}
              placeholder={copy.namePlaceholder}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label htmlFor="catalog-code">
            <span>{copy.code}</span>
            <input
              id="catalog-code"
              value={code}
              maxLength={16}
              placeholder={copy.codePlaceholder}
              disabled={locked}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
            />
          </label>
          {locked ? <p className="form-note">{copy.linked}</p> : null}
          <label htmlFor="catalog-description">
            <span>Description</span>
            <textarea
              id="catalog-description"
              value={description}
              maxLength={500}
              placeholder="Optional"
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          {error ? <p className="field-error" role="alert">{error}</p> : null}
          <div className="election-drawer-actions">
            <button type="button" className="button secondary" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? "Saving…" : copy.save}
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
