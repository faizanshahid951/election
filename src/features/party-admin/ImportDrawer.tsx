import { FormEvent, ReactNode, useState } from "react";

export function importPreviewLabel(file: File | null, busy: boolean) {
  if (!busy) return "Preview Import";
  const name = file?.name.toLowerCase() || "";
  if (file?.type === "application/pdf" || name.endsWith(".pdf")) return "Extracting PDF…";
  return "Checking…";
}

export function ImportDrawer({
  title,
  titleId,
  closeLabel,
  guidance,
  formId,
  busy,
  canPreview,
  previewLabel,
  onClose,
  onSubmit,
  fields,
  children,
}: {
  title: string;
  titleId: string;
  closeLabel: string;
  guidance: string;
  formId: string;
  busy: boolean;
  canPreview: boolean;
  previewLabel: string;
  onClose: () => void;
  onSubmit: (event: FormEvent) => void;
  fields: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label={closeLabel} onClick={onClose} />
      <aside className="agent-drawer import-drawer" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="agent-drawer-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="button secondary" onClick={onClose}>Close</button>
        </header>
        <div className="import-drawer-body">
          <p className="import-guidance">{guidance}</p>
          <form id={formId} className="import-form" onSubmit={onSubmit}>
            {fields}
          </form>
          {children}
        </div>
        <footer className="import-drawer-foot">
          <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
          <button type="submit" form={formId} className="button primary" disabled={busy || !canPreview}>
            {previewLabel}
          </button>
        </footer>
      </aside>
    </div>
  );
}

export function ImportField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="import-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function ImportFileSection({
  onDownload,
  file,
  busy,
  accept,
  inputLabel,
  onFile,
}: {
  onDownload: () => void;
  file: File | null;
  busy: boolean;
  accept: string;
  inputLabel: string;
  onFile: (file: File | null) => void;
}) {
  const [over, setOver] = useState(false);
  const readingPdf = Boolean(busy && file && (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")));
  return (
    <section className="import-upload">
      <div className="import-upload-head">
        <h3>Upload file</h3>
        <button type="button" className="button secondary" onClick={onDownload}>Download template</button>
      </div>
      <label
        className={`import-drop${over ? " is-over" : ""}${file ? " has-file" : ""}`}
        onDragEnter={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          setOver(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          const next = event.dataTransfer.files?.[0];
          if (next) onFile(next);
        }}
      >
        <input
          aria-label={inputLabel}
          type="file"
          accept={accept}
          onChange={(event) => onFile(event.target.files?.[0] || null)}
        />
        <span className="import-drop-title">{file ? file.name : "Drop a file here"}</span>
        <span className="import-drop-hint">{file ? "Drop another file to replace it, or browse" : "or click to browse"}</span>
        <span className="import-drop-formats">PDF, XLS, XLSX, or CSV</span>
      </label>
      {busy ? (
        <p className="import-loading" role="status">
          <span className="import-spinner" aria-hidden="true" />
          {readingPdf ? "Extracting PDF…" : "Checking the file…"}
        </p>
      ) : null}
    </section>
  );
}
