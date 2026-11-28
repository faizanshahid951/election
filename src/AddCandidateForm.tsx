import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, authStorage } from "./api";

type ElectionOption = { id: string; title: string; status: string };
type ContestOption = {
  id: string;
  contestTitle: string;
  constituency: { id: string; code: string; name: string; election?: { status: string } };
};

const AUTHORIZED = new Set(["SCHEDULED", "POLLING_ACTIVE"]);

export function AddCandidateForm({ notify }: { notify: (msg: string) => void }) {
  const user = authStorage.getUser();
  const partyName = user?.organizationName || "Your party";
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [electionId, setElectionId] = useState("");
  const [contestId, setContestId] = useState("");
  const [elections, setElections] = useState<ElectionOption[]>([]);
  const [contests, setContests] = useState<ContestOption[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [loadingContests, setLoadingContests] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [success, setSuccess] = useState<{ username: string; status: string; message: string } | null>(null);

  useEffect(() => {
    let live = true;
    setLoadingOptions(true);
    api
      .get("/elections?limit=100")
      .then((res) => {
        if (!live) return;
        const items = (res.items || []) as ElectionOption[];
        setElections(items.filter((row) => AUTHORIZED.has(row.status)));
      })
      .catch((err: Error) => {
        if (live) setError(err.message || "Could not load elections.");
      })
      .finally(() => {
        if (live) setLoadingOptions(false);
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    setContestId("");
    setContests([]);
    if (!electionId) return;
    let live = true;
    setLoadingContests(true);
    api
      .get(`/contests?electionId=${encodeURIComponent(electionId)}&limit=100`)
      .then((res) => {
        if (!live) return;
        setContests((res.items || []) as ContestOption[]);
      })
      .catch((err: Error) => {
        if (live) setError(err.message || "Could not load constituencies.");
      })
      .finally(() => {
        if (live) setLoadingContests(false);
      });
    return () => {
      live = false;
    };
  }, [electionId]);

  const contestLabel = useMemo(() => {
    const grouped = new Map<string, ContestOption[]>();
    for (const row of contests) {
      const list = grouped.get(row.constituency.id) || [];
      list.push(row);
      grouped.set(row.constituency.id, list);
    }
    return [...grouped.values()].flatMap((rows) =>
      rows.length === 1
        ? [{ id: rows[0].id, constituencyId: rows[0].constituency.id, label: `${rows[0].constituency.code} · ${rows[0].constituency.name}` }]
        : rows.map((row) => ({
            id: row.id,
            constituencyId: row.constituency.id,
            label: `${row.constituency.code} · ${row.constituency.name} · ${row.contestTitle}`,
          })),
    );
  }, [contests]);

  function validate() {
    if (!fullName.trim()) return "Full name is required.";
    if (!email.trim()) return "Email is required.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "Enter a valid email address.";
    if (!electionId) return "Select an election.";
    if (!contestId) return "Select a constituency/contest.";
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
      const res = await api.post("/party/candidates", {
        fullName: fullName.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim() || undefined,
        electionId,
        constituencyId: contestLabel.find((row) => row.id === contestId)?.constituencyId,
        contestId,
      });
      setSuccess({
        username: res.candidate?.username || "",
        status: res.candidate?.status || "",
        message: res.message || "Candidate saved.",
      });
      notify(res.message || "Candidate saved.");
      setFullName("");
      setEmail("");
      setPhone("");
      setContestId("");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not create candidate.";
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
          <h2>Add Candidate</h2>
          <p>
            Create a candidate for {partyName}. Party is taken from your signed-in account. A welcome email with a
            one-time temporary password is sent to the candidate — credentials are not shown here.
          </p>
        </div>
        <div className="sa-head-actions">
          <Link className="button secondary" to="/party-admin/candidates">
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
          <span>Election</span>
          <select required value={electionId} onChange={(e) => setElectionId(e.target.value)} disabled={loadingOptions}>
            <option value="">{loadingOptions ? "Loading elections…" : "Select election"}</option>
            {elections.map((row) => (
              <option key={row.id} value={row.id}>
                {row.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Constituency</span>
          <select
            required
            value={contestId}
            onChange={(e) => setContestId(e.target.value)}
            disabled={!electionId || loadingContests}
          >
            <option value="">
              {!electionId ? "Select an election first" : loadingContests ? "Loading constituencies…" : "Select constituency"}
            </option>
            {contestLabel.map((row) => (
              <option key={row.id} value={row.id}>
                {row.label}
              </option>
            ))}
          </select>
        </label>
        {fieldError ? <p role="alert">{fieldError}</p> : null}
        {error ? <p role="alert">{error}</p> : null}
        {success ? (
          <p role="status">
            {success.message} Username: <strong>{success.username || "—"}</strong>. Account setup:{" "}
            <strong>{success.status === "INVITED" ? "Pending setup" : success.status}</strong>. The temporary
            password was emailed to the candidate and is not displayed.
          </p>
        ) : null}
        <div className="sa-modal-footer">
          <button className="button primary" type="submit" disabled={submitting || loadingOptions}>
            {submitting ? "Saving…" : "Add Candidate"}
          </button>
        </div>
      </form>
    </section>
  );
}
