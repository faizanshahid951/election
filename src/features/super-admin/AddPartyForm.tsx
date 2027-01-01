import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../shared/api/api";
import { useShell } from "../../app/layout/shellContext";
import { sharedText } from "../../shared/language/sharedLabels";
import { partyText } from "./partyLabels";

export type PartyEditTarget = {
  id: string;
  code: string;
  name: string;
  officialSymbol?: string | null;
};

export function AddPartyForm({
  notify,
  onCreated,
  onBusyChange,
  party,
}: {
  notify: (msg: string) => void;
  onCreated?: () => void;
  onBusyChange?: (busy: boolean) => void;
  party?: PartyEditTarget;
}) {
  const { language } = useShell();
  const text = partyText(language);
  const shared = sharedText(language);
  const editing = Boolean(party);
  const [code, setCode] = useState(party?.code || "");
  const [name, setName] = useState(party?.name || "");
  const [symbol, setSymbol] = useState(party?.officialSymbol || "");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPhone, setAdminPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState("");

  useEffect(() => {
    onBusyChange?.(submitting);
  }, [onBusyChange, submitting]);

  function validate() {
    if (!code.trim()) return text.codeRequired;
    if (!name.trim()) return text.nameRequired;
    if (editing) return "";
    if (!adminName.trim()) return text.adminNameRequired;
    if (!adminEmail.trim()) return text.adminEmailRequired;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim())) return text.adminEmailInvalid;
    return "";
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problem = validate();
    setFieldError(problem);
    setError("");
    if (problem) return;
    try {
      setSubmitting(true);
      const body = {
        code: code.trim(),
        name: name.trim(),
        officialSymbol: symbol.trim() || undefined,
      };
      const res = editing && party
        ? await api.patch(`/admin/parties/${party.id}`, body)
        : await api.post("/admin/parties", {
            ...body,
            adminFullName: adminName.trim(),
            adminEmail: adminEmail.trim().toLowerCase(),
            adminPhone: adminPhone.trim() || undefined,
          });
      notify(res.message || text.partySaved);
      onCreated?.();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : text.createFailed;
      setError(message);
      notify(message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="agent-drawer-form" onSubmit={onSubmit} noValidate>
      <label>
        <span>{text.partyCode}</span>
        <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder={text.codePlaceholder} dir="ltr" />
      </label>
      <label>
        <span>{text.organizationName}</span>
        <input required value={name} onChange={(e) => setName(e.target.value)} placeholder={text.namePlaceholder} />
      </label>
      <label>
        <span>{text.officialSymbol}</span>
        <input value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder={text.symbolPlaceholder} />
      </label>
      {editing ? null : (
        <>
          <label>
            <span>{text.adminFullName}</span>
            <input required value={adminName} onChange={(e) => setAdminName(e.target.value)} autoComplete="name" />
          </label>
          <label>
            <span>{text.adminEmail}</span>
            <input type="email" required value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} autoComplete="email" dir="ltr" />
          </label>
          <label>
            <span>{text.adminPhone}</span>
            <input type="tel" value={adminPhone} onChange={(e) => setAdminPhone(e.target.value)} dir="ltr" />
          </label>
        </>
      )}
      {fieldError ? (
        <p className="form-note" role="alert">
          {fieldError}
        </p>
      ) : null}
      {error ? (
        <p className="form-note" role="alert">
          {error}
        </p>
      ) : null}
      <div className="sa-modal-footer">
        <button className="button primary" type="submit" disabled={submitting}>
          {submitting ? shared.saving : editing ? text.saveParty : text.createPartyAdmin}
        </button>
      </div>
    </form>
  );
}
