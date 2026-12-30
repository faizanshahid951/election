import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, authStorage } from "../../shared/api/api";
import { agentPhoneError } from "./phoneNumber";
import { compareStationNumbers } from "../registry/stationFilters";
import { useCandidateContest } from "../candidate/candidateContest";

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
  const partyName = user?.organizationName || "Your party";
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
      setError("Your account is not assigned to a contest, so you cannot add agents.");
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
        if (live) setError(err.message || "Could not load polling stations.");
      })
      .finally(() => {
        if (live) setLoadingStations(false);
      });
    return () => {
      live = false;
    };
  }, [contestId, selection?.ready]);

  function validate() {
    if (!fullName.trim()) return "Full name is required.";
    if (!email.trim()) return "Email is required.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "Enter a valid email address.";
    const phoneProblem = agentPhoneError(phone);
    if (phoneProblem) return phoneProblem;
    if (!pollingStationId) return "Select a polling station.";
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
        message: res.message || "Agent saved.",
      });
      notify(res.message || "Agent saved.");
      setFullName("");
      setEmail("");
      setPhone("");
      onCreated?.();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not create agent.";
      setError(message);
      notify(message);
    } finally {
      setSubmitting(false);
    }
  }

  const fields = (
    <>
      <label>
        <span>Full name</span>
        <input required value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" />
      </label>
      <label>
        <span>Email</span>
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </label>
      <label>
        <span>Phone</span>
        <input type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" placeholder="03XX XXXXXXX" inputMode="tel" />
        <small className="agent-phone-hint">Pakistan (+92). International numbers start with + and a country code.</small>
      </label>
      <label>
        <span>Constituency / Halqa</span>
        <select
          required
          aria-label="Constituency"
          value={contestId}
          onChange={(event) => setContestId(event.target.value)}
          disabled={!selection?.contests.length}
        >
          <option value="">{selection?.ready ? "Select halqa" : "Loading halqas…"}</option>
          {(selection?.contests || []).map((row) => (
            <option key={row.id} value={row.id}>
              {[row.constituency.code, row.constituency.name, row.constituency.electionType?.name].filter(Boolean).join(" · ")}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Polling station</span>
        <select
          required
          value={pollingStationId}
          onChange={(e) => setPollingStationId(e.target.value)}
          disabled={loadingStations || !stations.length}
        >
          <option value="">{loadingStations ? "Loading stations…" : "Select station"}</option>
          {stations.map((row) => (
            <option key={row.id} value={row.id}>
              {row.stationNumber} · {row.name}
            </option>
          ))}
        </select>
      </label>
      {fieldError ? <p className="form-note" role="alert">{fieldError}</p> : null}
      {error ? <p className="form-note" role="alert">{error}</p> : null}
      {success && variant === "page" ? (
        <p className="form-note" role="status">
          {success.message} Username: <strong>{success.username || "—"}</strong>. Account setup:{" "}
          <strong>{success.status === "INVITED" ? "Pending setup" : success.status}</strong>. A one-time setup link
          was emailed to the agent and is not displayed.
        </p>
      ) : null}
      <div className="sa-modal-footer">
        <button className="button primary" type="submit" disabled={submitting || loadingStations || !contestId}>
          {submitting ? "Saving…" : "Add Agent"}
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
    <section className="sa-portal ops-panel add-agent-form">
      <div className="sa-portal-head">
        <div>
          <h2>Add Agent</h2>
          <p>{[partyName, contestTitle].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="sa-head-actions">
          <Link className="button secondary" to="/candidate/agents">
            Back to directory
          </Link>
        </div>
      </div>
      <form className="form-grid" onSubmit={onSubmit} noValidate>
        {fields}
      </form>
    </section>
  );
}
