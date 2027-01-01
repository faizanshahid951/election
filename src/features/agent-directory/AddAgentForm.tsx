import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, authStorage } from "../../shared/api/api";
import { agentPhoneError } from "./phoneNumber";
import { compareStationNumbers } from "../registry/stationFilters";
import { useCandidateContest } from "../candidate/candidateContest";
import { useShell } from "../../app/layout/AppShell";
import { pageDir } from "../../shared/language/uiText";
import { agentDirectoryText, agentPhoneMessage } from "./agentDirectoryLabels";

type StationOption = { id: string; stationNumber: string; name: string };

export function AddAgentForm({
  notify,
  variant = "page",
  onCreated,
}: {
  notify: (msg: string) => void;
  variant?: "page" | "drawer";
  onCreated?: () => void;
}) {
  const user = authStorage.getUser();
  const selection = useCandidateContest();
  const { language } = useShell();
  const text = agentDirectoryText(language);
  const partyName = user?.organizationName || text.yourParty;
  const [contestId, setContestId] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [pollingStationId, setPollingStationId] = useState("");
  const [stations, setStations] = useState<StationOption[]>([]);
  const [contestTitle, setContestTitle] = useState("");
  const [loadingStations, setLoadingStations] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [success, setSuccess] = useState<{ username: string; status: string; message: string } | null>(null);

  useEffect(() => {
    if (!selection?.ready) return;
    setContestId((current) => current || selection.contestId || selection.contests[0]?.id || "");
  }, [selection?.ready, selection?.contestId, selection?.contests]);

  useEffect(() => {
    if (selection && !selection.ready) return;
    if (!contestId) {
      setLoadingStations(false);
      setError("");
      return;
    }
    let live = true;
    setError("");
    setPollingStationId("");
    setStations([]);
    setLoadingStations(true);
    api
      .get(`/polling/contests/${encodeURIComponent(contestId)}`)
      .then((res) => {
        if (!live) return;
        setContestTitle(res.contest?.contestTitle || "");
        setStations(((res.stations || []) as StationOption[]).slice().sort((left, right) => compareStationNumbers(left.stationNumber, right.stationNumber)));
      })
      .catch((err: Error) => {
        if (live) setError(err.message || text.stationsFailed);
      })
      .finally(() => {
        if (live) setLoadingStations(false);
      });
    return () => {
      live = false;
    };
  }, [contestId, selection?.ready]);

  function validate() {
    if (!fullName.trim()) return text.nameRequired;
    if (!email.trim()) return text.emailRequired;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return text.emailInvalid;
    const phoneProblem = agentPhoneError(phone);
    if (phoneProblem) return agentPhoneMessage(phoneProblem, language);
    if (!pollingStationId) return text.selectStation;
    return "";
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problem = validate();
    setFieldError(problem);
    setError("");
    setSuccess(null);
    if (problem) return;
    try {
      setSubmitting(true);
      const res = await api.post("/agents", {
        fullName: fullName.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        pollingStationId,
        contestId,
      });
      setSuccess({
        username: res.agent?.username || "",
        status: res.agent?.status || "",
        message: res.message || text.agentSaved,
      });
      notify(res.message || text.agentSaved);
      setFullName("");
      setEmail("");
      setPhone("");
      onCreated?.();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : text.createFailed;
      setError(message);
      notify(message);
    } finally {
      setSubmitting(false);
    }
  }

  const fields = (
    <>
      <label>
        <span>{text.fullName}</span>
        <input required value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" />
      </label>
      <label>
        <span>{text.email}</span>
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" dir="ltr" />
      </label>
      <label>
        <span>{text.phone}</span>
        <input type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" placeholder="03XX XXXXXXX" inputMode="tel" dir="ltr" />
        <small className="agent-phone-hint">{text.phoneHint}</small>
      </label>
      <label>
        <span>{text.constituencyHalqa}</span>
        <select
          required
          aria-label={text.constituency}
          value={contestId}
          onChange={(event) => setContestId(event.target.value)}
          disabled={!selection?.contests.length}
        >
          <option value="">{selection?.ready ? text.selectHalqa : text.loadingHalqas}</option>
          {(selection?.contests || []).map((row) => (
            <option key={row.id} value={row.id}>
              {[row.constituency.code, row.constituency.name, row.constituency.electionType?.name].filter(Boolean).join(" · ")}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>{text.pollingStation}</span>
        <select
          required
          value={pollingStationId}
          onChange={(e) => setPollingStationId(e.target.value)}
          disabled={loadingStations || !stations.length}
        >
          <option value="">{loadingStations ? text.loadingStations : text.selectStationOption}</option>
          {stations.map((row) => (
            <option key={row.id} value={row.id}>
              {row.stationNumber} · {row.name}
            </option>
          ))}
        </select>
      </label>
      {fieldError ? <p className="form-note" role="alert">{fieldError}</p> : null}
      {error || (!contestId && selection?.ready) ? <p className="form-note" role="alert">{error || text.noContest}</p> : null}
      {success && variant === "page" ? (
        <p className="form-note" role="status">
          {success.message} {text.username}: <strong dir="ltr">{success.username || "—"}</strong>. {text.accountSetup}:{" "}
          <strong>{success.status === "INVITED" ? text.pendingSetup : success.status}</strong>. {text.setupEmailed}
        </p>
      ) : null}
      <div className="sa-modal-footer">
        <button className="button primary" type="submit" disabled={submitting || loadingStations || !contestId}>
          {submitting ? text.saving : text.add}
        </button>
      </div>
    </>
  );

  if (variant === "drawer") {
    return (
      <form className="agent-drawer-form" onSubmit={onSubmit} noValidate>
        {fields}
      </form>
    );
  }

  return (
    <section className="sa-portal ops-panel add-agent-form" dir={pageDir(language)}>
      <div className="sa-portal-head">
        <div>
          <h2>{text.add}</h2>
          <p>{[partyName, contestTitle].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="sa-head-actions">
          <Link className="button secondary" to="/candidate/agents">
            {text.backToDirectory}
          </Link>
        </div>
      </div>
      <form className="form-grid" onSubmit={onSubmit} noValidate>
        {fields}
      </form>
    </section>
  );
}
