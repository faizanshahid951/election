import { useRef, useState } from "react";
import { api } from "../../shared/api/api";
import { useShell } from "../../app/layout/shellContext";
import { fill, sharedText } from "../../shared/language/sharedLabels";
import { pageDir } from "../../shared/language/uiText";
import { bulkImportText } from "./bulkImportLabels";
import type { Language } from "../../shared/language/language";
import { useDialogFocus } from "../../shared/a11y/useDialogFocus";

const PARTY_PAGE_SIZE = 20;

const TEMPLATES: Record<string, string[]> = {
  "election-types": ["type_code", "type_name", "description"],
  "election-categories": ["category_code", "category_name", "description"],
  "assembly-bodies": ["assembly_code", "assembly_name", "description"],
  parties: ["source_reference", "full_name", "party_head", "short_name", "party_code"],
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
  const { notify, language } = useShell();
  const text = bulkImportText(language);
  const shared = sharedText(language);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const columns = module === "stations" ? ["election_code", ...TEMPLATES.stations] : TEMPLATES[module];
  const parties = module === "parties";
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus({ open, containerRef: dialogRef, onClose: close, canClose: !busy });

  function close() {
    setOpen(false);
    setFile(null);
    setPreview(null);
    setError("");
    setProgress(0);
    setQuery("");
    setPage(1);
    setIssuesOnly(false);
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
    setQuery("");
    setPage(1);
    setIssuesOnly(false);
    setBusy(true);
    setProgress(0);
    try {
      const form = new FormData();
      form.append("file", next);
      setPreview(await api.upload(`/imports/${module}/preview`, form, setProgress));
    } catch (err) {
      setError(err instanceof Error ? err.message : text.readFailed);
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
        values: { ...row.values, [column]: value, ...(module === "parties" ? { needs_review: "" } : {}) },
      } : row),
    }));
  }

  function addRow() {
    const nextCount = (preview?.rows.length || 0) + 1;
    setQuery("");
    setPage(Math.max(1, Math.ceil(nextCount / PARTY_PAGE_SIZE)));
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
        rows: preview.rows.map((row) => ({ ...row.values, ...Object.fromEntries(columns.map((column) => [column, row.values[column] || ""])) })),
        officialTotal: preview.officialTotal ?? null,
      });
      notify(fill(text.imported, { inserted: result.inserted, updated: result.updated }));
      onImported?.();
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : text.importFailed);
    } finally {
      setBusy(false);
    }
  }

  const heading = (column: string) => {
    if (module === "parties" && column === "short_name") return text.suggestedShortName;
    if (module === "parties" && column === "source_reference") return text.serial;
    return text.columns[column] || column.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  };

  const partyRows = preview?.rows ?? [];
  const partyQuery = query.trim().toLowerCase();
  const partyMatched = partyQuery
    ? partyRows.filter((row) => [row.values.source_reference, row.values.full_name, row.values.party_head, row.values.short_name, row.values.party_code, row.errors.join(" ")].join(" ").toLowerCase().includes(partyQuery))
    : partyRows;
  const partyFiltered = issuesOnly ? partyMatched.filter((row) => row.errors.length > 0 || (row.uncertain || []).some((field) => field !== "short_name")) : partyMatched;
  const partyPages = Math.max(1, Math.ceil(partyFiltered.length / PARTY_PAGE_SIZE));
  const partyPage = Math.min(page, partyPages);
  const partyVisible = partyFiltered.slice((partyPage - 1) * PARTY_PAGE_SIZE, partyPage * PARTY_PAGE_SIZE);
  const partyNew = partyRows.filter((row) => row.errors.length === 0 && row.action === "insert").length;
  const partyExisting = partyRows.filter((row) => row.errors.length === 0 && row.action === "skip").length;
  const partyErrors = partyRows.filter((row) => row.errors.length > 0).length;

  return (
    <>
      <button type="button" className="button secondary" onClick={() => setOpen(true)}>
        {text.importCsv}
      </button>
      {open && parties ? (
        <div className="sa-modal bulk-import-modal" role="dialog" aria-modal="true" aria-labelledby="bulk-import-title" dir={pageDir(language)}>
          <button type="button" className="sa-modal-scrim" aria-label={text.closeImport} onClick={close} />
          <div ref={dialogRef} className="sa-modal-card bulk-import-card is-parties">
            <header>
              <h2 id="bulk-import-title">{text.importParties}</h2>
              <button type="button" className="button secondary" onClick={close}>{shared.close}</button>
            </header>
            <div className="party-import-body">
              <div
                className="party-import-file"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  const next = event.dataTransfer.files?.[0];
                  if (next) void inspect(next);
                }}
              >
                <div>
                  <strong>{file ? file.name : text.noFile}</strong>
                  <span>{file ? fileSize(file.size) : text.partyFileHint}</span>
                </div>
                <label className="button secondary">
                  {file ? text.replaceFile : text.chooseFile}
                  <input
                    type="file"
                    accept=".csv,.xls,.xlsx,.pdf,text/csv,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={(event) => {
                      const next = event.target.files?.[0];
                      if (next) void inspect(next);
                    }}
                  />
                </label>
              </div>
              {busy ? <p className="bulk-import-status" role="status">{text.reading} {progress ? `${progress}%` : ""}</p> : null}
              {error ? <p className="bulk-error" role="alert">{error}</p> : null}
              {preview ? (
                <>
                  <div className="party-import-stats">
                    <article>
                      <span>{text.totalRecords}</span>
                      <strong>{partyRows.length}</strong>
                    </article>
                    <article className="is-ready">
                      <span>{text.newParties}</span>
                      <strong>{partyNew}</strong>
                    </article>
                    <article>
                      <span>{text.alreadyExist}</span>
                      <strong>{partyExisting}</strong>
                    </article>
                    <button
                      type="button"
                      className={partyErrors ? "is-error" : ""}
                      aria-pressed={issuesOnly}
                      title={partyErrors ? text.showIssues : text.noErrors}
                      onClick={() => {
                        setIssuesOnly((current) => !current);
                        setPage(1);
                      }}
                    >
                      <span>{text.validationErrors}</span>
                      <strong>{partyErrors}</strong>
                    </button>
                  </div>
                  <div className="party-import-toolbar">
                    <input
                      type="search"
                      value={query}
                      placeholder={text.searchPreview}
                      aria-label={text.searchPreviewAria}
                      onChange={(event) => {
                        setQuery(event.target.value);
                        setPage(1);
                      }}
                    />
                    <button type="button" className="button secondary" onClick={addRow}>{text.addRow}</button>
                  </div>
                  <div className="party-import-table-wrap">
                    <table className="party-import-table">
                      <colgroup>
                        <col className="party-import-serial" />
                        <col className="party-import-name" />
                        <col className="party-import-head" />
                        <col className="party-import-code" />
                        <col className="party-import-remove-col" />
                      </colgroup>
                      <thead>
                        <tr>
                          <th>{text.serialNumber}</th>
                          <th>{text.partyName}</th>
                          <th>{text.partyHead}</th>
                          <th>{text.partyCode}</th>
                          <th><span className="party-import-sr">{text.delete}</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {partyVisible.length ? partyVisible.map((row) => (
                          <tr key={row.line} className={row.errors.length ? "is-invalid" : ""}>
                            <PartyCell language={language} row={row} column="source_reference" heading={heading("source_reference")} onChange={changeCell} />
                            <PartyCell language={language} row={row} column="full_name" heading={text.partyName} onChange={changeCell} multiline />
                            <PartyCell language={language} row={row} column="party_head" heading={text.partyHead} onChange={changeCell} multiline />
                            <PartyCell language={language} row={row} column="party_code" heading={text.partyCode} onChange={changeCell} />
                            <td>
                              <button type="button" className="party-import-remove" aria-label={fill(text.removeRow, { line: row.line })} onClick={() => removeRow(row.line)}>
                                <TrashIcon />
                              </button>
                            </td>
                          </tr>
                        )) : (
                          <tr>
                            <td className="party-import-empty" colSpan={5}>{issuesOnly ? text.noReviewRows : text.noSearchRows}</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <div className="party-import-pager">
                    <span>
                      {partyFiltered.length
                        ? fill(text.rangeOf, { from: (partyPage - 1) * PARTY_PAGE_SIZE + 1, to: Math.min(partyPage * PARTY_PAGE_SIZE, partyFiltered.length), total: partyFiltered.length })
                        : text.zeroRows}
                    </span>
                    <div>
                      <button type="button" className="button secondary" disabled={partyPage <= 1} onClick={() => setPage(partyPage - 1)}>{shared.previous}</button>
                      <span>{fill(shared.pageOfShort, { page: partyPage, pages: partyPages })}</span>
                      <button type="button" className="button secondary" disabled={partyPage >= partyPages} onClick={() => setPage(partyPage + 1)}>{shared.next}</button>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
            <div className="party-import-footer">
              <button type="button" className="button secondary" onClick={download}>{text.downloadTemplate}</button>
              <button type="button" className="button primary" disabled={busy || partyErrors > 0 || partyNew === 0} onClick={() => void confirm()}>
                {fill(text.importPartyCount, { count: partyNew })}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {open && !parties ? (
        <div className="sa-modal bulk-import-modal" role="dialog" aria-modal="true" aria-labelledby="bulk-import-title" dir={pageDir(language)}>
          <button type="button" className="sa-modal-scrim" aria-label={text.closeImport} onClick={close} />
          <div ref={dialogRef} className="sa-modal-card bulk-import-card">
            <header>
              <h2 id="bulk-import-title">{text.importCsv}</h2>
              <button type="button" className="button secondary" onClick={close}>{shared.close}</button>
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
                <strong>{file ? file.name : text.dropFile}</strong>
                <span>{file ? text.replaceHint : text.templateHint}</span>
              </label>
              {busy ? <p className="bulk-import-status" role="status">{text.reading} {progress ? `${progress}%` : ""}</p> : null}
              {error ? <p className="bulk-error" role="alert">{error}</p> : null}
              {preview ? (
                <section className="bulk-preview-panel">
                  <div className="bulk-preview-summary">
                    <span>{fill(text.ready, { count: preview.rows.filter((row) => row.errors.length === 0).length })}</span>
                    <span className={preview.rows.some((row) => row.errors.length) ? "is-error" : ""}>
                      {fill(text.withErrors, { count: preview.rows.filter((row) => row.errors.length).length })}
                    </span>
                    <button type="button" className="button secondary" onClick={addRow}>{text.addRow}</button>
                  </div>
                  <div className="bulk-preview-wrap">
                    <table className="bulk-preview">
                      <thead>
                        <tr>
                          <th>{text.row}</th>
                          {columns.map((column) => <th key={column}>{heading(column)}</th>)}
                          <th>{text.result}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((row) => (
                          <tr key={row.line} className={row.errors.length ? "is-invalid" : ""}>
                            <td>
                              {row.line}
                              <button type="button" className="button secondary" aria-label={fill(text.removeRow, { line: row.line })} onClick={() => removeRow(row.line)}>{text.remove}</button>
                            </td>
                            {columns.map((column) => (
                              <td key={column} className={(row.uncertain || []).includes(column) ? "is-uncertain" : ""}>
                                <input
                                  aria-label={fill(text.fieldForRow, { heading: heading(column), line: row.line })}
                                  value={row.values[column] || ""}
                                  onChange={(event) => changeCell(row.line, column, event.target.value)}
                                />
                              </td>
                            ))}
                            <td>
                              <span className={row.errors.length ? "bulk-pill is-error" : "bulk-pill"}>
                                {row.errors.join(" ") || ((row.uncertain || []).length ? text.checkCells : row.action === "update" ? text.update : text.created)}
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
                <button type="button" className="button secondary" onClick={download}>{text.downloadTemplate}</button>
                <button type="button" className="button primary" disabled={!preview?.rows.length || busy} onClick={() => void confirm()}>
                  {fill(text.importRows, { count: preview?.rows.length || 0 })}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function partyCellMessages(row: PreviewRow, column: string) {
  const uncertain = (row.uncertain || []).includes(column);
  const matches = (error: string, field: string) => {
    const text = error.toLowerCase();
    if (field === "party_code") return text.includes("code");
    if (field === "party_head") return text.includes("party head") || text.includes("party_head");
    if (field === "source_reference") return text.includes("review this separately") || text.includes("source") || text.includes("serial");
    if (field === "full_name") return text.includes("name") || text.includes("full_name") || text.includes("review this separately") || text.includes("more than one");
    return false;
  };
  const errors = row.errors.filter((error) => matches(error, column));
  if (column !== "full_name") return { uncertain, errors };
  const unmapped = row.errors.filter((error) => !["party_code", "party_head", "source_reference", "full_name"].some((field) => matches(error, field)));
  return { uncertain, errors: [...errors, ...unmapped] };
}

function PartyCell({
  language,
  row,
  column,
  heading,
  onChange,
  multiline = false,
}: {
  language: Language;
  row: PreviewRow;
  column: string;
  heading: string;
  onChange: (line: number, column: string, value: string) => void;
  multiline?: boolean;
}) {
  const text = bulkImportText(language);
  const note = partyCellMessages(row, column);
  const classes = [note.errors.length ? "is-invalid" : "", note.uncertain ? "is-uncertain" : ""].filter(Boolean).join(" ");
  const field = multiline ? (
    <textarea
      aria-label={fill(text.fieldForRow, { heading, line: row.line })}
      aria-invalid={note.errors.length > 0}
      rows={1}
      value={row.values[column] || ""}
      ref={(element) => fitPartyField(element)}
      onChange={(event) => {
        fitPartyField(event.currentTarget);
        onChange(row.line, column, event.target.value);
      }}
    />
  ) : (
    <input
      aria-label={column === "source_reference" ? fill(text.serialForRow, { line: row.line }) : fill(text.fieldForRow, { heading, line: row.line })}
      aria-invalid={note.errors.length > 0}
      value={row.values[column] || ""}
      placeholder={column === "source_reference" ? String(row.line) : undefined}
      onChange={(event) => onChange(row.line, column, event.target.value)}
    />
  );
  return (
    <td className={classes}>
      {field}
      {note.errors.map((error) => <span key={error} className="party-import-note is-error">{error}</span>)}
      {note.uncertain ? <span className="party-import-note">{text.uncertain}</span> : null}
    </td>
  );
}

function fitPartyField(element: HTMLTextAreaElement | null) {
  if (!element) return;
  element.style.height = "0px";
  element.style.height = `${Math.min(element.scrollHeight, 58)}px`;
}

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function TrashIcon() {
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7h16" />
      <path d="M9 7V5h6v2" />
      <path d="M8 7l1 12h6l1-12" />
    </svg>
  );
}
