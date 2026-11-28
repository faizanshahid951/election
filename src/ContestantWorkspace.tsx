import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "./api";
import { useShell } from "./AppShell";
import { EmptyState } from "./ui";

type Mode = "list" | "create" | "edit" | "import";
type Affiliation = "OWN_PARTY" | "OPPOSING_PARTY" | "INDEPENDENT";
type ElectionOption = { id: string; title: string; type: string; status: string };
type ContestOption = {
  id: string;
  contestTitle: string;
  constituency: { id: string; code: string; name: string; assembly: string; election: { id: string; status: string; title: string } };
};
type Contestant = {
  id: string;
  contestId: string;
  electionId: string;
  constituencyId: string;
  displayName: string;
  affiliation: Affiliation;
  partyName: string;
  isIndependent: boolean;
  symbol: string | null;
  ballotNumber: number;
  candidateProfileId: string | null;
  status: string;
  locked: boolean;
};
type OwnCandidate = {
  id: string;
  user: { fullName: string; email: string; status: string };
  assignedContest: { id: string; constituency: { code: string; election: { title: string } } } | null;
};
type PreviewRow = {
  row: number;
  displayName: string;
  affiliation: Affiliation | null;
  partyName: string;
  symbol: string | null;
  ballotNumber: number | null;
  errors: string[];
};
type ImportPreview = { id: string; valid: boolean; rowCount: number; errorCount: number; rows: PreviewRow[] };
type ImportHistory = {
  id: string;
  fileName: string;
  status: string;
  valid: boolean;
  rowCount: number;
  errorCount: number;
  createdAt: string;
  confirmedAt: string | null;
};

const AUTHORIZED = new Set(["SCHEDULED", "POLLING_ACTIVE"]);
const PAGE_SIZE = 20;

function typeLabel(affiliation: Affiliation) {
  if (affiliation === "OWN_PARTY") return "Own";
  if (affiliation === "OPPOSING_PARTY") return "Opponent";
  return "Independent";
}

export function ContestantWorkspace({ mode }: { mode: Mode }) {
  const { notify } = useShell();
  const params = useParams();
  return (
    <ContestantScreens
      mode={mode}
      contestantId={params.contestantId}
      notify={notify}
    />
  );
}

function ContestantScreens({
  mode,
  contestantId,
  notify,
}: {
  mode: Mode;
  contestantId?: string;
  notify: (message: string) => void;
}) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const electionId = params.get("electionId") || "";
  const contestId = params.get("contestId") || "";
  const [elections, setElections] = useState<ElectionOption[]>([]);
  const [contests, setContests] = useState<ContestOption[]>([]);
  const query = params.toString();
  const scoped = query ? `?${query}` : "";
  const [rows, setRows] = useState<Contestant[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [affiliation, setAffiliation] = useState("");
  const [independentOnly, setIndependentOnly] = useState("");
  const [page, setPage] = useState(1);
  const [pendingRemove, setPendingRemove] = useState<Contestant | null>(null);

  useEffect(() => {
    api
      .get("/elections?limit=100")
      .then((res) => setElections(((res.items || []) as ElectionOption[]).filter((row) => AUTHORIZED.has(row.status))))
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    if (!electionId) {
      setContests([]);
      return;
    }
    api
      .get(`/contests?electionId=${encodeURIComponent(electionId)}&limit=100`)
      .then((res) => {
        const items = ((res.items || []) as ContestOption[]).filter((row) => AUTHORIZED.has(row.constituency.election.status));
        setContests(items);
      })
      .catch((err: Error) => setError(err.message));
  }, [electionId]);

  async function loadRoster(nextContestId = contestId) {
    if (!nextContestId) {
      setRows([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await api.get(`/party/contestants?contestId=${encodeURIComponent(nextContestId)}`);
      setRows(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load contestants.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (mode === "list") loadRoster();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contestId, mode]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (affiliation && row.affiliation !== affiliation) return false;
      if (independentOnly === "only" && !row.isIndependent) return false;
      if (independentOnly === "exclude" && row.isIndependent) return false;
      if (!q) return true;
      return [row.displayName, row.partyName, row.symbol, String(row.ballotNumber)].join(" ").toLowerCase().includes(q);
    });
  }, [rows, search, affiliation, independentOnly]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const selectedContest = contests.find((row) => row.id === contestId);

  async function remove(row: Contestant) {
    try {
      await api.delete(`/party/contestants/${row.id}`);
      notify("Draft contestant removed.");
      setPendingRemove(null);
      await loadRoster();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not remove contestant.");
    }
  }

  return (
    <section className="sa-portal ops-panel contestant-workspace">
      <div className="sa-portal-head">
        <div>
          <h2>Election contestants</h2>
          <p>Manage your party roster, opposing contestants, and independents for one constituency.</p>
        </div>
        {mode === "list" ? (
          <div className="sa-head-actions">
            <Link className="button secondary" to={`/party-admin/contestants/import${scoped}`}>
              Import Contestants
            </Link>
            <Link className="button primary" to={`/party-admin/contestants/new${scoped}`}>
              Add Contestant
            </Link>
          </div>
        ) : (
          <Link className="button secondary" to={`/party-admin/contestants${scoped}`}>
            Back to directory
          </Link>
        )}
      </div>

      {mode !== "edit" ? (
        <ContestSelectors
          elections={elections}
          contests={contests}
          electionId={electionId}
          contestId={contestId}
          onElection={(value) => {
            const next = new URLSearchParams(params);
            if (value) next.set("electionId", value);
            else next.delete("electionId");
            next.delete("contestId");
            setParams(next, { replace: true });
            setPage(1);
          }}
          onContest={(value) => {
            const next = new URLSearchParams(params);
            if (value) next.set("contestId", value);
            else next.delete("contestId");
            setParams(next, { replace: true });
            setPage(1);
          }}
        />
      ) : null}

      {error ? <p className="form-error">{error}</p> : null}
      {mode === "list" && contestId ? <RosterPublishPanel contestId={contestId} rows={rows} notify={notify} onChanged={() => loadRoster()} /> : null}

      {mode === "create" ? (
        <ContestantForm
          contests={contests}
          contestId={contestId}
          notify={notify}
          onSaved={() => navigate(`/party-admin/contestants${scoped}`)}
        />
      ) : null}
      {mode === "edit" && contestantId ? (
        <ContestantForm contestantId={contestantId} notify={notify} onSaved={() => navigate(`/party-admin/contestants${scoped}`)} />
      ) : null}
      {mode === "import" ? <ContestantImport contestId={contestId} notify={notify} /> : null}

      {mode === "list" ? (
        <>
          <div className="ops-panel-head">
            <h2>{selectedContest ? `${selectedContest.constituency.code} roster` : "Roster"}</h2>
            <div className="ops-search">
              <input
                aria-label="Search contestants"
                placeholder="Search name, party, or symbol"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
              />
            </div>
          </div>
          <div className="ops-context-bar">
            <select aria-label="Affiliation filter" value={affiliation} onChange={(event) => { setAffiliation(event.target.value); setPage(1); }}>
              <option value="">All affiliations</option>
              <option value="OWN_PARTY">Own party</option>
              <option value="OPPOSING_PARTY">Opposing party</option>
              <option value="INDEPENDENT">Independent</option>
            </select>
            <select aria-label="Independent filter" value={independentOnly} onChange={(event) => { setIndependentOnly(event.target.value); setPage(1); }}>
              <option value="">Party and independent</option>
              <option value="only">Independent only</option>
              <option value="exclude">Hide independents</option>
            </select>
            <button type="button" className="button secondary" onClick={() => loadRoster()} disabled={loading || !contestId}>
              {loading ? "Refreshing…" : "Refresh"}
            </button>
          </div>

          {!contestId ? (
            <EmptyState title="Select a constituency" body="Choose an authorized election and halqa to view that roster." />
          ) : loading ? (
            <p className="route-loading">Loading contestants…</p>
          ) : pageRows.length === 0 ? (
            <EmptyState title="No contestants" body="Add a contestant or import a CSV or XLSX file for this constituency." />
          ) : (
            <>
              <div className="ops-table-wrap contestant-table-wrap">
                <table className="ops-table sa-table">
                  <thead>
                    <tr>
                      <th>Ballot / Form-45 Order</th>
                      <th>Contestant Name</th>
                      <th>Political Affiliation</th>
                      <th>Election Symbol</th>
                      <th>Type</th>
                      <th>Roster Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((row) => (
                      <tr key={row.id} className={row.isIndependent ? "is-independent" : undefined}>
                        <td>{row.ballotNumber}</td>
                        <td>{row.displayName}</td>
                        <td>{row.partyName}</td>
                        <td>{row.symbol || "—"}</td>
                        <td>
                          <span className={`ops-badge ${row.isIndependent ? "amber" : row.affiliation === "OWN_PARTY" ? "green" : "gray"}`}>
                            {typeLabel(row.affiliation)}
                          </span>
                        </td>
                        <td>{row.locked ? "Referenced by results" : row.status === "ACTIVE" ? "Active" : row.status}</td>
                        <td>
                          <Link className="button secondary" to={`/party-admin/contestants/${row.id}`}>
                            Edit
                          </Link>
                          <button type="button" className="button secondary" disabled={row.locked} onClick={() => setPendingRemove(row)}>
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="contestant-cards">
                {pageRows.map((row) => (
                  <article key={row.id} className={`contestant-card ${row.isIndependent ? "is-independent" : ""}`}>
                    <strong>{row.displayName}</strong>
                    <p>Order {row.ballotNumber} · {row.partyName} · {row.symbol || "No symbol yet"}</p>
                    <p>{typeLabel(row.affiliation)} · {row.locked ? "Referenced by results" : "Active"}</p>
                    <div className="sa-head-actions">
                      <Link className="button secondary" to={`/party-admin/contestants/${row.id}`}>Edit</Link>
                      <button type="button" className="button secondary" disabled={row.locked} onClick={() => setPendingRemove(row)}>Remove</button>
                    </div>
                  </article>
                ))}
              </div>
              <div className="ops-table-footer">
                <span>
                  {filtered.length} contestant{filtered.length === 1 ? "" : "s"} · page {page} of {totalPages}
                </span>
                <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
                <button type="button" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Next</button>
              </div>
            </>
          )}

          {pendingRemove ? (
            <div className="contestant-confirm">
              <strong>Remove {pendingRemove.displayName}?</strong>
              <p>This deletes an unreferenced draft from your roster. Result records stay unchanged.</p>
              <div className="sa-head-actions">
                <button type="button" className="button secondary" onClick={() => setPendingRemove(null)}>Cancel</button>
                <button type="button" className="button primary" onClick={() => remove(pendingRemove)}>Confirm remove</button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function ContestSelectors({
  elections,
  contests,
  electionId,
  contestId,
  onElection,
  onContest,
}: {
  elections: ElectionOption[];
  contests: ContestOption[];
  electionId: string;
  contestId: string;
  onElection: (value: string) => void;
  onContest: (value: string) => void;
}) {
  return (
    <div className="ops-context-bar">
      <label>
        Election
        <select aria-label="Election" value={electionId} onChange={(event) => onElection(event.target.value)}>
          <option value="">Select an authorized election</option>
          {elections.map((row) => (
            <option key={row.id} value={row.id}>
              {row.title} · {row.type === "NATIONAL_ASSEMBLY" ? "National Assembly" : row.type === "PROVINCIAL_ASSEMBLY" ? "Provincial Assembly" : row.type}
            </option>
          ))}
        </select>
      </label>
      <label>
        Constituency / Halqa
        <select aria-label="Constituency" value={contestId} onChange={(event) => onContest(event.target.value)} disabled={!electionId}>
          <option value="">Select a halqa</option>
          {contests.map((row) => {
            const shared = contests.filter((item) => item.constituency.id === row.constituency.id).length > 1;
            return (
              <option key={row.id} value={row.id}>
                {row.constituency.code} · {row.constituency.name}
                {shared ? ` · ${row.contestTitle}` : ""}
              </option>
            );
          })}
        </select>
      </label>
    </div>
  );
}

function ContestantForm({
  contestId,
  contests = [],
  contestantId,
  notify,
  onSaved,
}: {
  contestId?: string;
  contests?: ContestOption[];
  contestantId?: string;
  notify: (message: string) => void;
  onSaved: () => void;
}) {
  const [loading, setLoading] = useState(Boolean(contestantId));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [locked, setLocked] = useState(false);
  const [affiliation, setAffiliation] = useState<Affiliation>("OPPOSING_PARTY");
  const [displayName, setDisplayName] = useState("");
  const [partyName, setPartyName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [ballotNumber, setBallotNumber] = useState("");
  const [candidateProfileId, setCandidateProfileId] = useState("");
  const [candidates, setCandidates] = useState<OwnCandidate[]>([]);
  const [selectedContest, setSelectedContest] = useState(contestId || "");

  useEffect(() => {
    setSelectedContest(contestId || "");
  }, [contestId]);

  useEffect(() => {
    api
      .get("/party/candidates")
      .then((rows) => setCandidates(Array.isArray(rows) ? rows : []))
      .catch(() => setCandidates([]));
  }, []);

  useEffect(() => {
    if (!contestantId) return;
    setLoading(true);
    api
      .get(`/party/contestants/${contestantId}`)
      .then((row: Contestant) => {
        setDisplayName(row.displayName);
        setAffiliation(row.affiliation);
        setPartyName(row.partyName);
        setSymbol(row.symbol || "");
        setBallotNumber(String(row.ballotNumber));
        setCandidateProfileId(row.candidateProfileId || "");
        setSelectedContest(row.contestId);
        setLocked(row.locked);
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [contestantId]);

  const ownOptions = candidates.filter((row) => row.assignedContest?.id === selectedContest);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setFieldError("");
    if (!displayName.trim()) {
      setFieldError("Full name is required.");
      return;
    }
    if (!contestantId && !selectedContest) {
      setFieldError("Select an election and constituency.");
      return;
    }
    if (!contestantId && affiliation === "OWN_PARTY" && !candidateProfileId) {
      setFieldError("Select an existing candidate account for this constituency.");
      return;
    }
    if (affiliation === "OPPOSING_PARTY" && !partyName.trim()) {
      setFieldError("Political party name is required for an opposing contestant.");
      return;
    }
    if (contestantId && !confirmed) {
      setFieldError("Confirm the edit before saving.");
      return;
    }
    const ballot = ballotNumber.trim() ? Number(ballotNumber) : undefined;
    if (ballotNumber.trim() && (!Number.isInteger(ballot) || (ballot || 0) < 1)) {
      setFieldError("Ballot order must be a positive whole number.");
      return;
    }
    setSubmitting(true);
    try {
      if (contestantId) {
        await api.patch(`/party/contestants/${contestantId}`, {
          displayName: displayName.trim(),
          ...(affiliation === "OPPOSING_PARTY" ? { partyName: partyName.trim() } : {}),
          symbol: symbol.trim(),
          ...(ballot ? { ballotNumber: ballot } : {}),
        });
        notify("Contestant updated.");
      } else {
        const own = ownOptions.find((row) => row.id === candidateProfileId);
        await api.post("/party/contestants", {
          contestId: selectedContest,
          displayName: affiliation === "OWN_PARTY" ? own?.user.fullName || displayName.trim() : displayName.trim(),
          affiliation,
          ...(affiliation === "OPPOSING_PARTY" ? { partyName: partyName.trim() } : {}),
          ...(symbol.trim() ? { symbol: symbol.trim() } : {}),
          ...(ballot ? { ballotNumber: ballot } : {}),
          ...(affiliation === "OWN_PARTY" ? { candidateProfileId } : {}),
        });
        notify(affiliation === "OWN_PARTY" ? "Existing candidate added to the roster." : "Roster entry created. No login account was created.");
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save contestant.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <p>Loading contestant…</p>;

  return (
    <form className="form-grid contestant-form" onSubmit={submit}>
      {!contestantId ? (
        <label className="full">
          <span>Constituency / Halqa</span>
          <select aria-label="Form constituency" value={selectedContest} onChange={(event) => setSelectedContest(event.target.value)} required>
            <option value="">Select a halqa</option>
            {contests.map((row) => (
              <option key={row.id} value={row.id}>
                {row.constituency.code} · {row.constituency.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label>
        <span>Affiliation type</span>
        <select
          aria-label="Affiliation type"
          value={affiliation}
          disabled={Boolean(contestantId)}
          onChange={(event) => setAffiliation(event.target.value as Affiliation)}
        >
          <option value="OWN_PARTY">Own Party Candidate</option>
          <option value="OPPOSING_PARTY">Opposing Party Candidate</option>
          <option value="INDEPENDENT">Independent</option>
        </select>
      </label>
      {affiliation === "OWN_PARTY" && !contestantId ? (
        <label>
          <span>Existing candidate account</span>
          <select aria-label="Existing candidate" value={candidateProfileId} onChange={(event) => {
            const id = event.target.value;
            setCandidateProfileId(id);
            const match = ownOptions.find((row) => row.id === id);
            if (match) setDisplayName(match.user.fullName);
          }} required>
            <option value="">Select an assigned candidate</option>
            {ownOptions.map((row) => (
              <option key={row.id} value={row.id}>{row.user.fullName}</option>
            ))}
          </select>
        </label>
      ) : null}
      <label>
        <span>Full name</span>
        <input aria-label="Full name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} required disabled={locked} />
      </label>
      {affiliation === "OPPOSING_PARTY" ? (
        <label>
          <span>Political party name</span>
          <input aria-label="Political party name" value={partyName} onChange={(event) => setPartyName(event.target.value)} required disabled={locked} />
        </label>
      ) : (
        <label>
          <span>Political affiliation</span>
          <input value={affiliation === "INDEPENDENT" ? "Independent" : partyName || "Your party"} disabled readOnly />
        </label>
      )}
      <label>
        <span>Election symbol</span>
        <input aria-label="Election symbol" value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder="Optional until verified" disabled={locked} />
      </label>
      <label>
        <span>Ballot / Form-45 order</span>
        <input aria-label="Ballot order" inputMode="numeric" value={ballotNumber} onChange={(event) => setBallotNumber(event.target.value)} placeholder="Assigned if left blank" disabled={locked} />
      </label>
      {affiliation === "INDEPENDENT" ? <p className="contestant-note">Independent contestants are separate roster records. This does not create a login.</p> : null}
      {affiliation !== "OWN_PARTY" && !contestantId ? <p className="contestant-note">Opposing and independent contestants are roster entries only. No username or password is created.</p> : null}
      {locked ? <p className="form-error">This contestant is referenced by result records and cannot be changed.</p> : null}
      {contestantId && !locked ? (
        <label className="full contestant-check">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
          I confirm these roster changes.
        </label>
      ) : null}
      {fieldError ? <p className="form-error">{fieldError}</p> : null}
      {error ? <p className="form-error">{error}</p> : null}
      <div className="sa-head-actions">
        <button className="button primary" type="submit" disabled={submitting || locked}>
          {submitting ? "Saving…" : contestantId ? "Save contestant" : "Add contestant"}
        </button>
      </div>
    </form>
  );
}

type RosterReview = {
  status: "DRAFT" | "PUBLISHED" | "LOCKED";
  version: number;
  electionTitle: string;
  constituencyCode: string;
  constituencyName: string;
  total: number;
  ownCandidate: { displayName: string } | null;
  opposing: { id: string; displayName: string; partyName: string }[];
  independents: { id: string; displayName: string }[];
  issues: string[];
  officiallyVerified: boolean;
  publisher: string | null;
  publishedAt: string | null;
};

function RosterPublishPanel({
  contestId,
  rows,
  notify,
  onChanged,
}: {
  contestId: string;
  rows: Contestant[];
  notify: (message: string) => void;
  onChanged: () => void;
}) {
  const [review, setReview] = useState<RosterReview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [sourceKind, setSourceKind] = useState<"NONE" | "FORM_33" | "OTHER">("NONE");
  const [sourceReference, setSourceReference] = useState("");
  const [completeness, setCompleteness] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function loadReview() {
    setBusy(true);
    setError("");
    try {
      const data = await api.get(`/party/contestants/roster?contestId=${encodeURIComponent(contestId)}`);
      setReview(data);
      setConfirmed(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not review the roster.");
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    setBusy(true);
    setError("");
    try {
      const data = await api.post("/party/contestants/roster/publish", {
        contestId,
        confirmed,
        sourceKind,
        sourceReference,
        completenessAcknowledged: completeness,
      });
      setReview(data);
      notify(data.status === "LOCKED" ? "Roster published and locked because results already reference it." : "Contestant list published.");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not publish the roster.");
    } finally {
      setBusy(false);
    }
  }

  async function revise() {
    setBusy(true);
    setError("");
    try {
      await api.post("/party/contestants/roster/revise", { contestId });
      setReview(null);
      notify("Roster returned to draft.");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not return the roster to draft.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="contestant-confirm" aria-labelledby="roster-publish-title">
      <strong id="roster-publish-title">Review roster</strong>
      <p>
        {rows.length} contestant{rows.length === 1 ? "" : "s"} loaded.
        {review ? ` Status: ${review.status}. Version ${review.version}.` : " The list is not published until you review and confirm it."}
      </p>
      {!review ? (
        <button type="button" className="button primary" onClick={loadReview} disabled={busy || !rows.length}>
          {busy ? "Reviewing…" : "Review Roster"}
        </button>
      ) : (
        <>
          <dl className="contestant-review">
            <div><dt>Election</dt><dd>{review.electionTitle}</dd></div>
            <div><dt>Constituency</dt><dd>{review.constituencyCode} · {review.constituencyName}</dd></div>
            <div><dt>Total contestants</dt><dd>{review.total}</dd></div>
            <div><dt>Own candidate</dt><dd>{review.ownCandidate?.displayName || "Not linked"}</dd></div>
            <div><dt>Opposing contestants</dt><dd>{review.opposing.length ? review.opposing.map((row) => `${row.displayName} (${row.partyName})`).join(", ") : "None"}</dd></div>
            <div><dt>Independent contestants</dt><dd>{review.independents.length ? review.independents.map((row) => row.displayName).join(", ") : "None"}</dd></div>
            <div><dt>Official verification</dt><dd>{review.officiallyVerified ? "Verified" : "Not officially verified"}</dd></div>
          </dl>
          {review.issues.length ? (
            <ul className="form-error">
              {review.issues.map((issue) => <li key={issue}>{issue}</li>)}
            </ul>
          ) : review.status === "DRAFT" ? (
            <>
              <label>
                Authoritative list source
                <select aria-label="Roster source" value={sourceKind} onChange={(event) => setSourceKind(event.target.value as "NONE" | "FORM_33" | "OTHER")}>
                  <option value="NONE">No external list recorded</option>
                  <option value="FORM_33">ECP Form-33</option>
                  <option value="OTHER">Other authoritative list</option>
                </select>
              </label>
              {sourceKind !== "NONE" ? (
                <label>
                  Source reference
                  <input aria-label="Source reference" value={sourceReference} onChange={(event) => setSourceReference(event.target.value)} />
                </label>
              ) : null}
              {sourceKind === "FORM_33" ? (
                <label className="contestant-check">
                  <input type="checkbox" checked={completeness} onChange={(event) => setCompleteness(event.target.checked)} />
                  I checked this roster against the Form-33 list. This does not mark it officially verified.
                </label>
              ) : null}
              <label className="contestant-check">
                <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
                I have reviewed this contestant list and want to publish it.
              </label>
              <button type="button" className="button primary" disabled={!confirmed || busy} onClick={publish}>
                {busy ? "Publishing…" : "Publish Contestant List"}
              </button>
            </>
          ) : (
            <p>
              Published by {review.publisher || "Party Admin"}{review.publishedAt ? ` at ${new Date(review.publishedAt).toLocaleString()}` : ""}.
              {review.status === "LOCKED" ? " Accepted results reference this roster, so identity and order stay fixed." : ""}
            </p>
          )}
          {review.status === "PUBLISHED" ? (
            <button type="button" className="button secondary" onClick={revise} disabled={busy}>Return to draft</button>
          ) : null}
        </>
      )}
      {error ? <p className="form-error">{error}</p> : null}
    </section>
  );
}

function ContestantImport({ contestId, notify }: { contestId: string; notify: (message: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [history, setHistory] = useState<ImportHistory[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!contestId) {
      setHistory([]);
      return;
    }
    api
      .get(`/party/contestants/imports?contestId=${encodeURIComponent(contestId)}`)
      .then((rows) => setHistory(Array.isArray(rows) ? rows : []))
      .catch(() => setHistory([]));
  }, [contestId, preview]);

  async function downloadTemplate() {
    const response = await api.file("/party/contestants/import-template");
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = "contestants.xlsx";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!contestId || !file) {
      setError("Select a constituency and a CSV or XLSX file.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("contestId", contestId);
      form.set("file", file);
      const result = await api.upload("/party/contestants/import-preview", form);
      setPreview(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not validate the file.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmImport() {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.post(`/party/contestants/imports/${preview.id}/confirm`, {}, {
        "Idempotency-Key": preview.id,
      });
      notify(result.replayed ? "This import was already confirmed." : `Imported ${result.created} contestants.`);
      setPreview(null);
      setFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not confirm the import.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="contestant-import">
      <form className="form-grid" onSubmit={upload}>
        <div className="sa-head-actions">
          <button type="button" className="button secondary" onClick={downloadTemplate}>Download XLSX template</button>
        </div>
        <label className="full">
          <span>CSV or XLSX</span>
          <input
            aria-label="Contestant file"
            type="file"
            accept=".csv,.xlsx"
            onChange={(event) => {
              setFile(event.target.files?.[0] || null);
              setPreview(null);
            }}
          />
        </label>
        <button className="button primary" type="submit" disabled={busy || !contestId}>
          {busy ? "Validating…" : "Validate and preview"}
        </button>
      </form>
      {error ? <p className="form-error">{error}</p> : null}
      {preview ? (
        <>
          <p>{preview.valid ? `${preview.rowCount} rows are ready to import.` : `${preview.errorCount} rows need correction.`}</p>
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Name</th>
                  <th>Affiliation</th>
                  <th>Order</th>
                  <th>Validation</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={row.row}>
                    <td>{row.row}</td>
                    <td>{row.displayName}</td>
                    <td>{row.partyName || "—"}</td>
                    <td>{row.ballotNumber ?? "—"}</td>
                    <td>{row.errors.length ? row.errors.join(" ") : "Ready"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="button primary" disabled={!preview.valid || busy} onClick={confirmImport}>
            Confirm import
          </button>
        </>
      ) : null}
      <h3>Import history</h3>
      {history.length === 0 ? <p>No imports recorded for this constituency.</p> : (
        <ul className="contestant-history">
          {history.map((row) => (
            <li key={row.id}>
              {row.fileName} · {row.status === "CONFIRMED" ? "Confirmed" : "Previewed"} · {row.rowCount} rows · {row.errorCount} errors · {new Date(row.createdAt).toLocaleString()}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
