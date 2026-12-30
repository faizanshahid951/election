import { useState, type FormEvent } from "react";
import { api } from "../../shared/api/api";

export type PartyEditTarget = {
  id: string;
  code: string;
  name: string;
  officialSymbol?: string | null;
};

export function AddPartyForm({
  notify,
  onCreated,
  party,
}: {
  notify: (msg: string) => void;
  onCreated?: () => void;
  party?: PartyEditTarget;
}) {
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

  function validate() {
    if (!code.trim()) return "Party code is required.";
    if (!name.trim()) return "Organization name is required.";
    if (editing) return "";
    if (!adminName.trim()) return "Admin full name is required.";
    if (!adminEmail.trim()) return "Admin email is required.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim())) return "Enter a valid admin email.";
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
      notify(res.message || "Party saved.");
      onCreated?.();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not create party.";
      setError(message);
      notify(message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="agent-drawer-form" onSubmit={onSubmit} noValidate>
      <label>
        <span>Party code</span>
        <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="PTI, PMLN, PPP" />
      </label>
      <label>
        <span>Organization name</span>
        <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Full party name" />
      </label>
      <label>
        <span>Official symbol (optional)</span>
        <input value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="Bat, Tiger, Arrow" />
      </label>
      {editing ? null : (
        <>
          <label>
            <span>Admin full name</span>
            <input required value={adminName} onChange={(e) => setAdminName(e.target.value)} autoComplete="name" />
          </label>
          <label>
            <span>Admin email</span>
            <input type="email" required value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} autoComplete="email" />
          </label>
          <label>
            <span>Admin phone (optional)</span>
            <input type="tel" value={adminPhone} onChange={(e) => setAdminPhone(e.target.value)} />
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
          {submitting ? "Saving…" : editing ? "Save party" : "Create party & admin"}
        </button>
      </div>
    </form>
  );
}
