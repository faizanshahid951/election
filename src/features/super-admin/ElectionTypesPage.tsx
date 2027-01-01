import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../shared/api/api";
import { EmptyState } from "../../shared/components/ui";
import { useShell } from "../../app/layout/AppShell";
import { sharedText } from "../../shared/language/sharedLabels";
import { pageDir } from "../../shared/language/uiText";
import { catalogText } from "./catalogLabels";

type CategoryRow = { id: string; code: string; name: string; description?: string | null; electionCount: number };
type AssemblyRow = { id: string; code: string; name: string; description?: string | null; electionCount: number; constituencyCount: number };
type CatalogKind = "category" | "assembly";
type Draft = { kind: CatalogKind; row: CategoryRow | AssemblyRow | null };

function inUse(row: CategoryRow | AssemblyRow) {
  const constituencies = "constituencyCount" in row ? row.constituencyCount : 0;
  return row.electionCount > 0 || constituencies > 0;
}

export function ElectionTypesPage({ notify }: { notify: (message: string) => void }) {
  const { language } = useShell();
  const text = catalogText(language);
  const shared = sharedText(language);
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
      setError(err instanceof Error ? err.message : text.loadFailed);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <section className="party-election-board election-type-board" aria-labelledby="election-types-title" dir={pageDir(language)}>
      <div className="party-election-head">
        <h1 id="election-types-title">{text.title}</h1>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {loading ? <p role="status">{shared.loadingRecords}</p> : null}

      <div className="catalog-section-head">
        <h2>{text.categories}</h2>
        <button type="button" className="button primary" onClick={() => setDraft({ kind: "category", row: null })}>
          {text.addCategory}
        </button>
      </div>
      {!loading && !categories.length ? <EmptyState title={text.noCategories} body={text.noCategoriesBody} /> : null}
      {categories.length ? (
        <CatalogTable
          rows={categories}
          onEdit={(row) => setDraft({ kind: "category", row })}
        />
      ) : null}

      <div className="catalog-section-head">
        <h2>{text.assemblies}</h2>
        <button type="button" className="button primary" onClick={() => setDraft({ kind: "assembly", row: null })}>
          {text.addAssembly}
        </button>
      </div>
      {!loading && !assemblies.length ? <EmptyState title={text.noAssemblies} body={text.noAssembliesBody} /> : null}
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
  const { language } = useShell();
  const text = catalogText(language);
  const shared = sharedText(language);
  return (
    <div className="setup-table-wrap">
      <table className="setup-table">
        <thead>
          <tr>
            <th>{text.code}</th>
            <th>{text.name}</th>
            <th>{text.description}</th>
            <th>{text.actions}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td data-label={text.code} dir="ltr">{row.code}</td>
              <td data-label={text.name}>{row.name}</td>
              <td data-label={text.description}>{row.description || "—"}</td>
              <td data-label={text.actions}>
                <button type="button" className="button secondary" onClick={() => onEdit(row)}>
                  {shared.edit}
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
  const { language } = useShell();
  const text = catalogText(language);
  const shared = sharedText(language);
  const copy = text[draft.kind];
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
      setError(copy.requiredName);
      return;
    }
    if (!code.trim()) {
      setError(copy.requiredCode);
      return;
    }
    setBusy(true);
    setError("");
    const body = { name: name.trim(), code: code.trim(), description: description.trim() };
    const path = draft.kind === "category" ? "/election-categories" : "/assembly-bodies";
    try {
      if (draft.row) await api.patch(`${path}/${draft.row.id}`, body);
      else await api.post(path, body);
      await onSaved(draft.row ? copy.updated : copy.saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : text.saveFailed);
      setBusy(false);
    }
  }

  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label={shared.close} onClick={onClose} disabled={busy} />
      <aside className="agent-drawer catalog-drawer" role="dialog" aria-modal="true" aria-labelledby={titleId} dir={pageDir(language)}>
        <header className="agent-drawer-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="button secondary" onClick={onClose} disabled={busy}>
            {shared.close}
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
              dir="ltr"
              onChange={(event) => setCode(event.target.value.toUpperCase())}
            />
          </label>
          {locked ? <p className="form-note">{copy.linked}</p> : null}
          <label htmlFor="catalog-description">
            <span>{text.description}</span>
            <textarea
              id="catalog-description"
              value={description}
              maxLength={500}
              placeholder={text.optional}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          {error ? <p className="field-error" role="alert">{error}</p> : null}
          <div className="election-drawer-actions">
            <button type="button" className="button secondary" onClick={onClose} disabled={busy}>
              {shared.cancel}
            </button>
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? shared.saving : copy.save}
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
