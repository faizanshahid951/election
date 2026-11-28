import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, authStorage } from "./api";

type StationOption = { id: string; stationNumber: string; name: string };

export function AddAgentForm({ notify }: { notify: (msg: string) => void }) {
  const user = authStorage.getUser();
  const partyName = user?.organizationName || "Your party";
  const contestId = user?.candidateProfile?.assignedContestId || "";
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
    if (!contestId) {
      setLoadingStations(false);
      setError("Your account is not assigned to a contest, so you cannot add agents.");
      return;
    }
    let live = true;
    setLoadingStations(true);
    api
      .get(`/polling/contests/${encodeURIComponent(contestId)}`)
      .then((res) => {
        if (!live) return;
        setContestTitle(res.contest?.contestTitle || "");
        setStations((res.stations || []) as StationOption[]);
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
  }, [contestId]);

  function validate() {
    if (!fullName.trim()) return "Full name is required.";
    if (!email.trim()) return "Email is required.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "Enter a valid email address.";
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
        phone: phone.trim() || undefined,
        pollingStationId,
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
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not create agent.";
      setError(message);
      notify(message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="sa-portal ops-panel">
      <div className="sa-portal-head">
        <div>
          <h2>Add Agent</h2>
          <p>
            Create a polling agent for {partyName}. Party and constituency come from your signed-in account. A welcome
            email with a one-time temporary password is sent — credentials are not shown here.
          </p>
        </div>
        <div className="sa-head-actions">
          <Link className="button secondary" to="/candidate/agents">
            Back to directory
          </Link>
        </div>
      </div>
      <form className="form-grid" style={{ padding: "1rem 1.25rem 1.5rem" }} onSubmit={onSubmit} noValidate>
        <label>
          <span>Full name</span>
          <input required value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" />
        </label>
        <label>
          <span>Email</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </label>
        <label>
          <span>Phone (optional)</span>
          <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
        </label>
        <label>
          <span>Constituency / contest</span>
          <input value={contestTitle || contestId || "Not assigned"} disabled readOnly />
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
        {fieldError ? <p role="alert">{fieldError}</p> : null}
        {error ? <p role="alert">{error}</p> : null}
        {success ? (
          <p role="status">
            {success.message} Username: <strong>{success.username || "—"}</strong>. Account setup:{" "}
            <strong>{success.status === "INVITED" ? "Pending setup" : success.status}</strong>. The temporary password
            was emailed to the agent and is not displayed.
          </p>
        ) : null}
        <div className="sa-modal-footer">
          <button className="button primary" type="submit" disabled={submitting || loadingStations || !contestId}>
            {submitting ? "Saving…" : "Add Agent"}
          </button>
        </div>
      </form>
    </section>
  );
}
