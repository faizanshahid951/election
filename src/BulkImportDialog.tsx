import { useState } from "react";
import { api } from "./api";
import { useShell } from "./AppShell";

const TEMPLATES: Record<string, string[]> = {
  "election-types": ["type_code", "type_name", "description"],
  "election-categories": ["category_code", "category_name", "description"],
  "assembly-bodies": ["assembly_code", "assembly_name", "description"],
  parties: ["party_code", "short_name", "full_name", "election_symbol", "party_head"],
  elections: ["election_code", "title", "election_category", "assembly_code", "election_date", "year", "status"],
  constituencies: ["election_code", "constituency_code", "constituency_name", "assembly_code", "province", "district", "male_registered_voters", "female_registered_voters", "registered_voters", "extent_of_constituency"],
  stations: ["constituency_code", "station_no", "station_name", "gender_type", "male_voters", "female_voters", "total_assigned_voters"],
  results: ["election_code", "constituency_code", "candidate_name", "party_code", "valid_votes", "position", "status"],
};

type Preview = {
  total: number;
  valid: number;
  invalid: number;
  rows: { line: number; values: Record<string, string>; errors: string[]; action: string }[];
};

export function BulkImportButton({
  module,
  onImported,
}: {
  module: keyof typeof TEMPLATES;
  onImported?: () => void;
}) {
  const { notify } = useShell();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");

  function close() {
    setOpen(false);
    setFile(null);
    setPreview(null);
    setError("");
    setProgress(0);
  }

  function download() {
    const blob = new Blob([`${TEMPLATES[module].join(",")}\n`], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${module}-template.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function inspect(next: File) {
    setFile(next);
    setPreview(null);
    setError("");
    setBusy(true);
    setProgress(0);
    try {
      const form = new FormData();
      form.append("file", next);
      setPreview(await api.upload(`/imports/${module}/preview`, form, setProgress));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The file could not be read.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!file) return;
    setBusy(true);
    setProgress(0);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const result = await api.upload(`/imports/${module}`, form, setProgress);
      notify(`${result.inserted} inserted, ${result.updated} updated, ${result.failed} failed.`);
      onImported?.();
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  const columns = preview?.rows[0] ? Object.keys(preview.rows[0].values) : TEMPLATES[module];
  const heading = (column: string) => column.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

  return (
    <>
      <button type="button" className="button secondary" onClick={() => setOpen(true)}>
        Import CSV / Excel
      </button>
      {open ? (
        <div className="sa-modal bulk-import-modal" role="dialog" aria-modal="true" aria-labelledby="bulk-import-title">
          <button type="button" className="sa-modal-scrim" aria-label="Close import" onClick={close} />
          <div className="sa-modal-card bulk-import-card">
            <header>
              <h2 id="bulk-import-title">Import CSV / Excel</h2>
              <button type="button" className="button secondary" onClick={close}>Close</button>
            </header>
            <div className="bulk-import-body">
              <label className={`bulk-drop ${file ? "has-file" : ""}`}>
                <input
                  type="file"
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={(event) => {
                    const next = event.target.files?.[0];
                    if (next) void inspect(next);
                  }}
                />
                <strong>{file ? file.name : "Drop a .csv or .xlsx file here"}</strong>
                <span>{file ? "Choose another file to replace this one." : "The first row must use the template headers."}</span>
              </label>
              {busy ? <p className="bulk-import-status" role="status">Reading the file… {progress ? `${progress}%` : ""}</p> : null}
              {error ? <p className="bulk-error" role="alert">{error}</p> : null}
              {preview ? (
                <section className="bulk-preview-panel">
                  <div className="bulk-preview-summary">
                    <span>{preview.valid} ready</span>
                    <span className={preview.invalid ? "is-error" : ""}>{preview.invalid} with errors</span>
                    {preview.total > preview.rows.length ? <span>Showing the first {preview.rows.length}</span> : null}
                  </div>
                  <div className="bulk-preview-wrap">
                    <table className="bulk-preview">
                      <thead>
                        <tr>
                          <th>Row</th>
                          {columns.map((column) => <th key={column}>{heading(column)}</th>)}
                          <th>Result</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((row) => (
                          <tr key={row.line} className={row.errors.length ? "is-invalid" : ""}>
                            <td>{row.line}</td>
                            {columns.map((column) => <td key={column}>{row.values[column] || "—"}</td>)}
                            <td>
                              <span className={row.errors.length ? "bulk-pill is-error" : "bulk-pill"}>
                                {row.errors.join(" ") || (row.action === "update" ? "Update" : "New")}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ) : null}
              <div className="bulk-import-footer">
                <button type="button" className="button secondary" onClick={download}>Download Sample Template</button>
                <button type="button" className="button primary" disabled={!preview?.valid || busy} onClick={() => void confirm()}>
                  Import {preview?.valid || 0} rows
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
