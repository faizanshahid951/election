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

type PreviewRow = {
  line: number;
  values: Record<string, string>;
  errors: string[];
  uncertain?: string[];
  action: string;
};

type Preview = {
  total: number;
  valid: number;
  invalid: number;
  officialTotal?: number | null;
  rows: PreviewRow[];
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
  const columns = module === "stations" ? ["election_code", ...TEMPLATES.stations] : TEMPLATES[module];

  function close() {
    setOpen(false);
    setFile(null);
    setPreview(null);
    setError("");
    setProgress(0);
  }

  function download() {
    const blob = new Blob([`${columns.join(",")}\n`], { type: "text/csv" });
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

  function changeCell(line: number, column: string, value: string) {
    setPreview((current) => current && ({
      ...current,
      rows: current.rows.map((row) => row.line === line ? {
        ...row,
        errors: [],
        uncertain: (row.uncertain || []).filter((field) => field !== column),
        values: { ...row.values, [column]: value },
      } : row),
    }));
  }

  function addRow() {
    setPreview((current) => {
      if (!current) return current;
      const line = current.rows.reduce((max, row) => Math.max(max, row.line), 1) + 1;
      const values = Object.fromEntries(columns.map((column) => [column, ""]));
      return { ...current, total: current.total + 1, rows: [...current.rows, { line, values, errors: [], uncertain: [], action: "insert" }] };
    });
  }

  function removeRow(line: number) {
    setPreview((current) => current && ({
      ...current,
      total: Math.max(0, current.total - 1),
      rows: current.rows.filter((row) => row.line !== line),
    }));
  }

  async function confirm() {
    if (!preview?.rows.length) return;
    setBusy(true);
    setProgress(0);
    setError("");
    try {
      const result = await api.post(`/imports/${module}/confirm`, {
        rows: preview.rows.map((row) => Object.fromEntries(columns.map((column) => [column, row.values[column] || ""]))),
        officialTotal: preview.officialTotal ?? null,
      });
      notify(`${result.inserted} inserted, ${result.updated} updated.`);
      onImported?.();
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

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
                  accept=".csv,.xls,.xlsx,.pdf,text/csv,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={(event) => {
                    const next = event.target.files?.[0];
                    if (next) void inspect(next);
                  }}
                />
                <strong>{file ? file.name : "Drop a .csv, .xls, .xlsx, or .pdf file here"}</strong>
                <span>{file ? "Choose another file to replace this one." : "Templates use the column headings. Official ECP files are read from their headings."}</span>
              </label>
              {busy ? <p className="bulk-import-status" role="status">Reading the file… {progress ? `${progress}%` : ""}</p> : null}
              {error ? <p className="bulk-error" role="alert">{error}</p> : null}
              {preview ? (
                <section className="bulk-preview-panel">
                  <div className="bulk-preview-summary">
                    <span>{preview.rows.filter((row) => row.errors.length === 0).length} ready</span>
                    <span className={preview.rows.some((row) => row.errors.length) ? "is-error" : ""}>
                      {preview.rows.filter((row) => row.errors.length).length} with errors
                    </span>
                    <button type="button" className="button secondary" onClick={addRow}>Add row</button>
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
                            <td>
                              {row.line}
                              <button type="button" className="button secondary" aria-label={`Remove row ${row.line}`} onClick={() => removeRow(row.line)}>Remove</button>
                            </td>
                            {columns.map((column) => (
                              <td key={column} className={(row.uncertain || []).includes(column) ? "is-uncertain" : ""}>
                                <input
                                  aria-label={`${heading(column)} for row ${row.line}`}
                                  value={row.values[column] || ""}
                                  onChange={(event) => changeCell(row.line, column, event.target.value)}
                                />
                              </td>
                            ))}
                            <td>
                              <span className={row.errors.length ? "bulk-pill is-error" : "bulk-pill"}>
                                {row.errors.join(" ") || ((row.uncertain || []).length ? "Check the highlighted cells" : row.action === "update" ? "Update" : "New")}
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
                <button type="button" className="button primary" disabled={!preview?.rows.length || busy} onClick={() => void confirm()}>
                  Import {preview?.rows.length || 0} rows
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
