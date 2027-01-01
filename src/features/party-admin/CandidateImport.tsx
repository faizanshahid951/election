import { FormEvent, useEffect, useState } from "react";
import { api } from "../../shared/api/api";
import { ImportDrawer, ImportField, ImportFileSection, importPreviewLabel } from "./ImportDrawer";
import { useShell } from "../../app/layout/shellContext";
import { candidateText } from "./candidateLabels";
import { fill } from "../../shared/language/sharedLabels";

type ElectionOption = { id: string; title: string; code?: string | null; status: string };
type ContestOption = {
  id: string;
  contestTitle: string;
  constituency: { id: string; code: string; name: string };
};
type PreviewRow = {
  row: number;
  fullName: string;
  email: string;
  constituencyCode: string;
  partyName?: string;
  decision: "import" | "skip" | "error";
  detail: string;
  needsEmail: boolean;
  uncertain?: string[];
  symbol?: string;
};
type Preview = {
  id: string;
  valid: boolean;
  rowCount: number;
  errorCount: number;
  skippedCount: number;
  importCount: number;
  rows: PreviewRow[];
};
type Hold = {
  id: string;
  fullName: string;
  constituencyCodes: string[];
};

const OPEN = new Set(["SCHEDULED", "POLLING_ACTIVE"]);

export function CandidateImport({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const { language } = useShell();
  const text = candidateText(language);
  const [elections, setElections] = useState<ElectionOption[]>([]);
  const [contests, setContests] = useState<ContestOption[]>([]);
  const [electionId, setElectionId] = useState("");
  const [constituencyId, setConstituencyId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [emails, setEmails] = useState<Record<number, string>>({});
  const [edits, setEdits] = useState<Record<number, { fullName: string; partyName: string; symbol: string; constituencyCode: string }>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [removed, setRemoved] = useState<number[]>([]);
  const [added, setAdded] = useState<PreviewRow[]>([]);
  const [holds, setHolds] = useState<Hold[]>([]);
  const [holdEmails, setHoldEmails] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.get("/elections?limit=100").then((res) => {
      setElections(((res.items || []) as ElectionOption[]).filter((row) => OPEN.has(row.status)));
    }).catch(() => setElections([]));
    api.get("/party/candidates/import-holds").then((rows) => setHolds(Array.isArray(rows) ? rows : [])).catch(() => setHolds([]));
  }, []);

  useEffect(() => {
    setConstituencyId("");
    setContests([]);
    if (!electionId) return;
    let live = true;
    const load = async () => {
      const items: ContestOption[] = [];
      let page = 1;
      let total = 0;
      do {
        const res = await api.get(`/contests?electionId=${encodeURIComponent(electionId)}&limit=100&page=${page}`);
        const batch = (res.items || []) as ContestOption[];
        total = Number(res.total) || batch.length;
        items.push(...batch);
        page += 1;
        if (!batch.length) break;
      } while (items.length < total && page < 20);
      if (live) setContests(items);
    };
    load().catch(() => {
      if (live) setContests([]);
    });
    return () => {
      live = false;
    };
  }, [electionId]);

  async function downloadTemplate() {
    const response = await api.file("/party/candidates/import-template");
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = "candidates.xlsx";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file) {
      setError(text.chooseFile);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("file", file);
      if (electionId) form.set("electionId", electionId);
      if (constituencyId) form.set("constituencyId", constituencyId);
      const next = (await api.upload("/party/candidates/import-preview", form)) as Preview;
      setPreview(next);
      setRemoved([]);
      setAdded([]);
      setTouched({});
      setEmails(Object.fromEntries(next.rows.filter((row) => row.email).map((row) => [row.row, row.email])));
      setEdits(Object.fromEntries(next.rows.map((row) => [row.row, {
        fullName: row.fullName,
        partyName: row.partyName || "",
        symbol: row.symbol || "",
        constituencyCode: row.constituencyCode,
      }])));
    } catch (err) {
      setError(err instanceof Error ? err.message : text.readFailed);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      const filled = preview.rows
        .filter((row) => row.needsEmail && emails[row.row]?.trim())
        .map((row) => ({ row: row.row, email: emails[row.row].trim() }));
      const result = await api.post(`/party/candidates/imports/${preview.id}/confirm`, {
        emails: filled,
        rows: [
          ...removed.map((row) => ({ row, remove: true })),
          ...preview.rows.filter((row) => !removed.includes(row.row)).flatMap((row) => {
            const edit = edits[row.row];
            if (!edit) return [];
            const fields = ["fullName", "partyName", "symbol", "constituencyCode"] as const;
            return fields.some((field) => touched[`${row.row}:${field}`]) ? [{ row: row.row, ...edit }] : [];
          }),
          ...added.map((row) => ({ row: row.row, ...(edits[row.row] || { fullName: "", partyName: "", symbol: "", constituencyCode: "" }) })),
        ],
      }, { "Idempotency-Key": preview.id });
      setPreview(null);
      setFile(null);
      const pending = await api.get("/party/candidates/import-holds");
      setHolds(Array.isArray(pending) ? pending : []);
      onImported();
      setError("");
      if (!result.replayed) {
        setError("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : text.confirmFailed);
    } finally {
      setBusy(false);
    }
  }

  async function invite(hold: Hold) {
    const email = holdEmails[hold.id]?.trim();
    if (!email) {
      setError(fill(text.emailRequiredFor, { name: hold.fullName }));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.post(`/party/candidates/import-holds/${hold.id}/invite`, { email });
      setHolds((current) => current.filter((row) => row.id !== hold.id));
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : text.inviteFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ImportDrawer
      title={text.importTitle}
      titleId="candidate-import-title"
      closeLabel={text.closeImport}
      guidance={text.importGuidance}
      formId="candidate-import-form"
      busy={busy}
      canPreview={Boolean(file)}
      previewLabel={importPreviewLabel(file, busy, language)}
      onClose={onClose}
      onSubmit={upload}
      fields={
        <>
      <ImportField label={text.election}>
        <select aria-label={text.election} value={electionId} onChange={(event) => setElectionId(event.target.value)}>
          <option value="">{text.chooseElection}</option>
          {elections.map((row) => (
            <option key={row.id} value={row.id}>{row.code ? `${row.code} · ${row.title}` : row.title}</option>
          ))}
        </select>
      </ImportField>
      <ImportField label={text.constituency}>
        <select aria-label={text.constituency} value={constituencyId} onChange={(event) => setConstituencyId(event.target.value)}>
          <option value="">{text.chooseConstituency}</option>
          {contests.map((row) => (
            <option key={row.constituency.id} value={row.constituency.id}>{row.constituency.code} · {row.constituency.name}</option>
          ))}
        </select>
      </ImportField>
      <ImportFileSection
        onDownload={() => void downloadTemplate()}
        file={file}
        busy={busy}
        accept=".csv,.xls,.xlsx,.pdf,application/pdf"
        inputLabel={text.candidateFile}
        onFile={(next) => {
          setFile(next);
          setPreview(null);
        }}
      />
        </>
      }
    >
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {preview ? (
        <section className="import-preview">
          <p className="import-summary">
            {fill(text.readySkipped, { ready: preview.importCount, skipped: preview.skippedCount, errors: preview.errorCount })}
            <button type="button" className="button secondary" onClick={() => {
              const row = Math.max(0, ...preview.rows.map((item) => item.row), ...added.map((item) => item.row)) + 1;
              const blank = { fullName: "", partyName: "", symbol: "", constituencyCode: "" };
              setAdded((current) => [...current, { row, email: "", decision: "import", detail: text.added, needsEmail: false, ...blank }]);
              setEdits((current) => ({ ...current, [row]: blank }));
            }}>{text.addRow}</button>
          </p>
          <div className="ballot-table-wrap">
            <table className="ballot-table">
              <thead>
                <tr>
                  <th>{text.row}</th>
                  <th>{text.name}</th>
                  <th>{text.constituency}</th>
                  <th>{text.email}</th>
                  <th>{text.result}</th>
                </tr>
              </thead>
              <tbody>
                {[...preview.rows.filter((row) => !removed.includes(row.row)), ...added].map((row) => {
                  const edit = edits[row.row] || {
                    fullName: row.fullName,
                    partyName: row.partyName || "",
                    symbol: row.symbol || "",
                    constituencyCode: row.constituencyCode || "",
                  };
                  const change = (field: keyof typeof edit, value: string) => {
                    setTouched((current) => ({ ...current, [`${row.row}:${field}`]: true }));
                    setEdits((current) => ({ ...current, [row.row]: { ...edit, [field]: value } }));
                  };
                  return (
                    <tr key={row.row}>
                      <td>
                        {row.row}
                        <button type="button" className="button secondary" aria-label={fill(text.removeRow, { row: row.row })} onClick={() => {
                          if (added.some((item) => item.row === row.row)) setAdded((current) => current.filter((item) => item.row !== row.row));
                          else setRemoved((current) => [...current, row.row]);
                        }}>{text.remove}</button>
                      </td>
                      <td>
                        <div className="import-stack">
                          <input aria-label={fill(text.nameForRow, { row: row.row })} value={edit.fullName} onChange={(event) => change("fullName", event.target.value)} />
                          <input aria-label={fill(text.partyForRow, { row: row.row })} value={edit.partyName} onChange={(event) => change("partyName", event.target.value)} />
                        </div>
                      </td>
                      <td>
                        <div className="import-stack">
                          <input aria-label={fill(text.constituencyForRow, { row: row.row })} value={edit.constituencyCode} onChange={(event) => change("constituencyCode", event.target.value)} />
                          <input aria-label={fill(text.symbolForRow, { row: row.row })} value={edit.symbol} onChange={(event) => change("symbol", event.target.value)} />
                        </div>
                      </td>
                      <td>
                        {row.needsEmail ? (
                          <input
                            aria-label={fill(text.emailFor, { name: row.fullName })}
                            value={emails[row.row] || ""}
                            onChange={(event) => setEmails((current) => ({ ...current, [row.row]: event.target.value }))}
                          />
                        ) : row.email || "—"}
                      </td>
                      <td className={row.decision === "error" ? "import-check is-error" : "import-check"}>
                        {row.decision === "skip" ? fill(text.skipped, { detail: row.detail }) : row.detail}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="import-preview-actions">
            <button type="button" className="button primary" disabled={busy || [...preview.rows.filter((row) => !removed.includes(row.row)), ...added].some((row) => row.decision !== "skip" && ((row.uncertain || []).some((field) => !touched[`${row.row}:${field}`]) || (row.decision === "error" && !/unclear/i.test(row.detail))))} onClick={() => void confirm()}>
              {text.confirmImport}
            </button>
          </div>
        </section>
      ) : null}
      {holds.length ? (
        <section className="import-holds">
          <h3>{text.pendingSetupTitle}</h3>
          <ul>
            {holds.map((hold) => (
              <li key={hold.id}>
                <span>{hold.fullName} · {hold.constituencyCodes.join(", ") || text.constituencySaved}</span>
                <input
                  aria-label={fill(text.emailFor, { name: hold.fullName })}
                  value={holdEmails[hold.id] || ""}
                  onChange={(event) => setHoldEmails((current) => ({ ...current, [hold.id]: event.target.value }))}
                />
                <button type="button" className="button secondary" disabled={busy} onClick={() => void invite(hold)}>
                  {text.sendInvitation}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </ImportDrawer>
  );
}
