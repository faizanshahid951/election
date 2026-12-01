import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, authStorage } from "./api";

type ElectionTypeOption = { id: string; name: string; active?: boolean };
type ElectionOption = { id: string; title: string; status: string; types?: ElectionTypeOption[] };
type ContestOption = {
  id: string;
  contestTitle: string;
  constituency: {
    id: string;
    code: string;
    name: string;
    electionType?: { id: string; name: string } | null;
    election?: { status: string };
  };
};

const AUTHORIZED = new Set(["SCHEDULED", "POLLING_ACTIVE"]);

function constituencyLabel(row: ContestOption, rows: ContestOption[]) {
  const seat = `${row.constituency.code} · ${row.constituency.name}`;
  const shared = rows.filter((item) => item.constituency.id === row.constituency.id).length > 1;
  const title = row.contestTitle?.trim();
  return shared && title ? `${seat} · ${title}` : seat;
}

export function AddCandidateForm({
  notify,
  variant = "page",
  onCreated,
}: {
  notify: (msg: string) => void;
  variant?: "page" | "drawer";
  onCreated?: () => void;
}) {
  const user = authStorage.getUser();
  const partyName = user?.organizationName || "Your party";
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [electionId, setElectionId] = useState("");
  const [electionTypeId, setElectionTypeId] = useState("");
  const [contestId, setContestId] = useState("");
  const [elections, setElections] = useState<ElectionOption[]>([]);
  const [contests, setContests] = useState<ContestOption[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [loadingContests, setLoadingContests] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [success, setSuccess] = useState<{ status: string; message: string } | null>(null);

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
    setElectionTypeId("");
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

  const electionTypes = useMemo(() => {
    const selected = elections.find((row) => row.id === electionId);
    return [...(selected?.types || [])].sort((left, right) => left.name.localeCompare(right.name));
  }, [electionId, elections]);

  const contestLabel = useMemo(() => {
    const rows = contests.filter((row) => row.constituency.electionType?.id === electionTypeId);
    return rows.map((row) => ({
      id: row.id,
      constituencyId: row.constituency.id,
      label: constituencyLabel(row, rows),
    }));
  }, [contests, electionTypeId]);

  function validate() {
    if (!fullName.trim()) return "Full name is required.";
    if (!email.trim()) return "Email is required.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "Enter a valid email address.";
    if (!electionId) return "Select an election.";
    if (!electionTypeId) return "Select an election type.";
    if (!contestId) return "Select a constituency.";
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
        electionTypeId,
        constituencyId: contestLabel.find((row) => row.id === contestId)?.constituencyId,
        contestId,
      });
      notify(res.message || "Candidate saved.");
      setFullName("");
      setEmail("");
      setPhone("");
      setContestId("");
      if (variant === "drawer") {
        onCreated?.();
        return;
      }
      setSuccess({
        status: res.candidate?.status || "",
        message: res.message || "Candidate saved.",
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not create candidate.";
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
        <span>Election type</span>
        <select
          required
          value={electionTypeId}
          onChange={(event) => {
            setElectionTypeId(event.target.value);
            setContestId("");
          }}
          disabled={!electionId || loadingContests}
        >
          <option value="">{!electionId ? "Select an election first" : "Select election type"}</option>
          {electionTypes.map((type) => (
            <option key={type.id} value={type.id}>{type.name}</option>
          ))}
        </select>
      </label>
      <label>
        <span>Constituency</span>
        <select
          required
          value={contestId}
          onChange={(e) => setContestId(e.target.value)}
          disabled={!electionId || !electionTypeId || loadingContests}
        >
          <option value="">
            {!electionId
              ? "Select an election first"
              : !electionTypeId
                ? "Select an election type first"
                : loadingContests
                  ? "Loading constituencies…"
                  : "Select constituency"}
          </option>
          {contestLabel.map((row) => (
            <option key={row.id} value={row.id}>
              {row.label}
            </option>
          ))}
        </select>
      </label>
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
      {success && variant === "page" ? (
        <p className="form-note" role="status">
          {success.message} Account setup:{" "}
          <strong>{success.status === "INVITED" ? "Pending setup" : success.status || "Saved"}</strong>.
        </p>
      ) : null}
      <div className="sa-modal-footer">
        <button className="button primary" type="submit" disabled={submitting || loadingOptions}>
          {submitting ? "Saving…" : "Add Candidate"}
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
    <section className="sa-portal ops-panel add-candidate-form">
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
        {fields}
      </form>
    </section>
  );
}
