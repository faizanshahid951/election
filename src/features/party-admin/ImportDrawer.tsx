import { FormEvent, ReactNode, useRef, useState } from "react";
import { useShell } from "../../app/layout/shellContext";
import { importText } from "./importLabels";
import type { Language } from "../../shared/language/language";
import { useDialogFocus } from "../../shared/a11y/useDialogFocus";

export function importPreviewLabel(file: File | null, busy: boolean, language: Language = "EN") {
  const text = importText(language);
  if (!busy) return text.preview;
  const name = file?.name.toLowerCase() || "";
  if (file?.type === "application/pdf" || name.endsWith(".pdf")) return text.extracting;
  return text.checking;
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
  const { language } = useShell();
  const text = importText(language);
  const dialogRef = useRef<HTMLElement>(null);
  useDialogFocus({ containerRef: dialogRef, onClose, canClose: !busy });
  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label={closeLabel} onClick={onClose} />
      <aside ref={dialogRef} className="agent-drawer import-drawer" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="agent-drawer-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="button secondary" onClick={onClose}>{text.close}</button>
        </header>
        <div className="import-drawer-body">
          <p className="import-guidance">{guidance}</p>
          <form id={formId} className="import-form" onSubmit={onSubmit}>
            {fields}
          </form>
          {children}
        </div>
        <footer className="import-drawer-foot">
          <button type="button" className="button secondary" onClick={onClose}>{text.cancel}</button>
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
  const { language } = useShell();
  const text = importText(language);
  const [over, setOver] = useState(false);
  const readingPdf = Boolean(busy && file && (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")));
  return (
    <section className="import-upload">
      <div className="import-upload-head">
        <h3>{text.upload}</h3>
        <button type="button" className="button secondary" onClick={onDownload}>{text.download}</button>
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
        <span className="import-drop-title">{file ? file.name : text.drop}</span>
        <span className="import-drop-hint">{file ? text.replace : text.browse}</span>
        <span className="import-drop-formats">{text.formats}</span>
      </label>
      {busy ? (
        <p className="import-loading" role="status">
          <span className="import-spinner" aria-hidden="true" />
          {readingPdf ? text.extracting : text.checkingFile}
        </p>
      ) : null}
    </section>
  );
}
