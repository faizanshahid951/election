import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../../shared/api/api";
import { ImportDrawer, ImportFileSection, importPreviewLabel } from "./ImportDrawer";
import { useShell } from "../../app/layout/AppShell";
import { defaultPartyElectionId } from "./partyElectionDefault";
import { EmptyState, SetupBadge, SetupPager } from "../../shared/components/ui";

type Mode = "list" | "create" | "edit" | "import";
type Affiliation = "OWN_PARTY" | "OPPOSING_PARTY" | "INDEPENDENT";
type SourceKind = "NONE" | "FORM_33" | "OTHER";
type ElectionOption = { id: string; title: string; status: string; date?: string | null; types?: { id: string; name: string }[] };
type ContestOption = {
  id: string;
  contestTitle: string;
  constituency: {
    id: string;
    code: string;
    name: string;
    electionType?: { id: string; name: string } | null;
    election: { id: string; status: string; title: string };
  };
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
  uncertain?: string[];
  constituencyCode?: string;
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
type RosterReview = {
  status: "DRAFT" | "PUBLISHED" | "LOCKED";
  version: number;
  total: number;
  ownCandidate: { displayName: string } | null;
  issues: string[];
  sourceKind: SourceKind;
  sourceReference: string | null;
};
type CommitResult = { live: boolean; status: string };

const AUTHORIZED = new Set(["SCHEDULED", "POLLING_ACTIVE"]);
const PAGE_SIZE = 20;

function typeLabel(affiliation: Affiliation) {
  if (affiliation === "OWN_PARTY") return "Your candidate";
  if (affiliation === "OPPOSING_PARTY") return "Other party";
  return "Independent";
}

function electionLabel(row: ElectionOption) {
  const names = row.types?.map((type) => type.name).filter(Boolean).join(", ");
  return names ? `${row.title} · ${names}` : row.title;
}

function contestLabel(row: ContestOption, contests: ContestOption[]) {
  const shared = contests.filter((item) => item.constituency.id === row.constituency.id).length > 1;
  const electionType = row.constituency.electionType?.name || "";
  return `${row.constituency.code} · ${row.constituency.name}${electionType ? ` · ${electionType}` : ""}${shared ? ` · ${row.contestTitle}` : ""}`;
}

function shownSymbol(symbol: string | null | undefined) {
  const value = symbol?.trim() || "";
  if (!value || value === "?" || value === "-" || value === "—" || value === "–") return "";
  return value;
}

function statusLine(status: RosterReview["status"], ownName: string) {
  if (status === "LOCKED") return "Results are in · this list cannot be changed.";
  if (status === "PUBLISHED") return ownName ? `Published · ${ownName}` : "Published";
  return "Not published yet · agents cannot enter votes.";
}

function changeReason(status: RosterReview["status"] | "", rowLocked: boolean) {
  if (status === "LOCKED" || rowLocked) return "Results are already recorded.";
  if (!status) return "Loading this list.";
  return "";
}

function withQuery(path: string, params: URLSearchParams) {
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

function republishBody(contestId: string, source: RosterReview | null) {
  const sourceKind = source?.sourceKind || "NONE";
  return {
    contestId,
    confirmed: true,
    sourceKind,
    sourceReference: sourceKind === "NONE" ? "" : source?.sourceReference?.trim() || "",
    completenessAcknowledged: sourceKind === "FORM_33",
  };
}

const LIVE_UPDATE = "Update the list agents are using?";

export function ContestantWorkspace({ mode }: { mode: Mode }) {
  const { notify } = useShell();
  const params = useParams();
  return <BallotList mode={mode} contestantId={params.contestantId} notify={notify} />;
}

function BallotList({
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
  const [electionsLoaded, setElectionsLoaded] = useState(false);
  const [contests, setContests] = useState<ContestOption[]>([]);
  const [contestsLoadedFor, setContestsLoadedFor] = useState("");
  const [rows, setRows] = useState<Contestant[]>([]);
  const [review, setReview] = useState<RosterReview | null>(null);
  const [editing, setEditing] = useState<Contestant | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pendingRemove, setPendingRemove] = useState<Contestant | null>(null);
  const [removeError, setRemoveError] = useState("");
  const [publishOpen, setPublishOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const listPath = withQuery("/party-admin/contestants", params);
  const rosterStatus = review?.status || "";
  const editable = rosterStatus === "DRAFT";

  const load = useCallback(async (nextContestId = contestId) => {
    if (!nextContestId) {
      setRows([]);
      setReview(null);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [list, roster] = await Promise.all([
        api.get(`/party/contestants?contestId=${encodeURIComponent(nextContestId)}`),
        api.get(`/party/contestants/roster?contestId=${encodeURIComponent(nextContestId)}`),
      ]);
      setRows(Array.isArray(list) ? list : []);
      setReview(roster);
      return true;
    } catch (err) {
      setRows([]);
      setReview(null);
      setError(err instanceof Error ? err.message : "Could not load this list.");
      return false;
    } finally {
      setLoading(false);
    }
  }, [contestId]);

  useEffect(() => {
    api
      .get("/elections?limit=100")
      .then((res) => setElections(((res.items || []) as ElectionOption[]).filter((row) => AUTHORIZED.has(row.status))))
      .catch((err: Error) => setError(err.message))
      .finally(() => setElectionsLoaded(true));
  }, []);

  useEffect(() => {
    if (!electionId) {
      setContests([]);
      setContestsLoadedFor("");
      return;
    }
    let live = true;
    setContestsLoadedFor("");
    api
      .get(`/contests?electionId=${encodeURIComponent(electionId)}&limit=100`)
      .then((res) => {
        if (!live) return;
        setContests(((res.items || []) as ContestOption[]).filter((row) => AUTHORIZED.has(row.constituency.election.status)));
        setContestsLoadedFor(electionId);
      })
      .catch((err: Error) => {
        if (!live) return;
        setContests([]);
        setContestsLoadedFor(electionId);
        setError(err.message);
      });
    return () => {
      live = false;
    };
  }, [electionId]);

  const defaultElectionId =
    electionsLoaded && !electionId && elections.length > 0 ? defaultPartyElectionId(elections) : "";

  useEffect(() => {
    if (!defaultElectionId || defaultElectionId === "all") return;
    setParams((prev) => {
      if (prev.get("electionId")) return prev;
      const next = new URLSearchParams(prev);
      next.set("electionId", defaultElectionId);
      return next;
    }, { replace: true });
  }, [defaultElectionId, setParams]);

  useEffect(() => {
    if (!electionId || contestsLoadedFor !== electionId || contests.length !== 1) return;
    const onlyId = contests[0].id;
    if (contestId === onlyId) return;
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("contestId", onlyId);
      return next;
    }, { replace: true });
  }, [electionId, contestsLoadedFor, contests, contestId, setParams]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (mode !== "edit" || !contestantId) return;
    let live = true;
    api
      .get(`/party/contestants/${contestantId}`)
      .then((row: Contestant) => {
        if (!live) return;
        setEditing(row);
        if (!contestId || !electionId) {
          const next = new URLSearchParams(params);
          next.set("electionId", row.electionId);
          next.set("contestId", row.contestId);
          setParams(next, { replace: true });
        }
      })
      .catch((err: Error) => {
        if (live) setError(err.message);
      });
    return () => {
      live = false;
    };
    // Hydrate the list behind an edit link once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, contestantId]);

  useEffect(() => {
    if (!contestantId) return;
    const match = rows.find((row) => row.id === contestantId);
    if (match) setEditing(match);
  }, [rows, contestantId]);

  useEffect(() => {
    if (mode !== "list") setPublishOpen(false);
  }, [mode]);

  const closeDrawer = useCallback(() => {
    setPendingRemove(null);
    navigate(listPath);
  }, [listPath, navigate]);

  useEffect(() => {
    const open = mode !== "list" || publishOpen || Boolean(pendingRemove);
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (pendingRemove) setPendingRemove(null);
      else if (publishOpen) setPublishOpen(false);
      else closeDrawer();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeDrawer, mode, pendingRemove, publishOpen]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => [row.displayName, row.partyName, row.symbol, String(row.ballotNumber)].join(" ").toLowerCase().includes(q));
  }, [rows, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const ownName = review?.ownCandidate?.displayName || rows.find((row) => row.affiliation === "OWN_PARTY")?.displayName || "";
  const summary = review ? statusLine(review.status, ownName) : "";
  const contestsReady = Boolean(electionId) && contestsLoadedFor === electionId;
  const choicePending =
    !electionsLoaded ||
    (Boolean(defaultElectionId) && defaultElectionId !== "all") ||
    (Boolean(electionId) && !contestsReady) ||
    (contestsReady && contests.length === 1 && contestId !== contests[0]?.id);

  function setElection(value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set("electionId", value);
    else next.delete("electionId");
    next.delete("contestId");
    setParams(next, { replace: true });
    setPage(1);
    setSearch("");
  }

  function setContest(value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set("contestId", value);
    else next.delete("contestId");
    setParams(next, { replace: true });
    setPage(1);
    setSearch("");
  }

  async function commitRosterChange(mutate: () => Promise<void>): Promise<CommitResult> {
    if (!contestId) throw new Error("Choose a constituency first.");
    if (rosterStatus === "LOCKED") throw new Error("Results are in · this list cannot be changed.");
    const live = rosterStatus === "PUBLISHED";
    if (live) await api.post("/party/contestants/roster/revise", { contestId });
    let status = live ? "PUBLISHED" : rosterStatus || "DRAFT";
    try {
      await mutate();
      if (live) {
        const published = await api.post("/party/contestants/roster/publish", republishBody(contestId, review));
        status = typeof published?.status === "string" ? published.status : "PUBLISHED";
      }
    } catch (err) {
      await load();
      throw err;
    }
    await load();
    return { live, status };
  }

  async function confirmRemove() {
    const person = pendingRemove;
    if (!person) return;
    const live = rosterStatus === "PUBLISHED";
    setBusy(true);
    setRemoveError("");
    try {
      const result = await commitRosterChange(async () => {
        await api.delete(`/party/contestants/${person.id}`);
      });
      notify(
        result.status === "LOCKED"
          ? "List updated. Results are already recorded, so it is locked."
          : live
            ? "Removed from this list. Agents are using this list."
            : "Removed from this list. Their login was not deleted.",
      );
      setPendingRemove(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not remove this person.";
      setRemoveError(message);
      notify(message);
    } finally {
      setBusy(false);
    }
  }

  function openAdd() {
    setPendingRemove(null);
    setPublishOpen(false);
    navigate(withQuery("/party-admin/contestants/new", params));
  }

  function openImport() {
    setPendingRemove(null);
    setPublishOpen(false);
    navigate(withQuery("/party-admin/contestants/import", params));
  }

  function openEdit(row: Contestant) {
    setPendingRemove(null);
    setPublishOpen(false);
    navigate(withQuery(`/party-admin/contestants/${row.id}`, params));
  }

  const listLocked = rosterStatus === "LOCKED";
  const reviewReady = Boolean(contestId && review);
  const addPermitted = reviewReady && !listLocked;
  const importPermitted = reviewReady && editable && !listLocked;
  const emptyCopy = !electionsLoaded || choicePending
    ? { title: "Loading the ballot list", body: "Election and constituency choices are loading." }
    : elections.length === 0
      ? { title: "No open election", body: "There is no election open for a ballot list." }
      : !electionId
        ? { title: "Choose an election", body: "Select an election and a constituency to see this list." }
        : contests.length === 0
          ? { title: "No open constituency", body: "No constituency is open for this election." }
          : { title: "Choose a constituency", body: "Select a constituency to see the contestants on this list." };
  const addTitle = addPermitted ? undefined : !electionId ? "Choose an election." : !contestId ? "Choose a constituency." : listLocked ? "Results are already recorded." : "Loading this list.";
  const importTitle = importPermitted
    ? undefined
    : !electionId
      ? "Choose an election."
      : !contestId
        ? "Choose a constituency."
        : listLocked
          ? "Results are already recorded."
          : rosterStatus === "PUBLISHED"
            ? "This list is already published."
            : "Loading this list.";

  return (
    <section className="ballot-list" aria-labelledby="ballot-list-title">
      <header className="ballot-head">
        <div>
          <h1 id="ballot-list-title">Ballot list</h1>
          <p>Contestants for the selected constituency.</p>
        </div>
        <div className="ballot-actions">
          <button type="button" className="button primary" onClick={openAdd} disabled={!addPermitted} title={addTitle}>
            Add Contestant
          </button>
          <button type="button" className="button secondary" onClick={openImport} disabled={!importPermitted} title={importTitle}>
            Import PDF / Excel / CSV
          </button>
        </div>
      </header>

      <div className="ballot-selects">
        <label>
          <span>Election</span>
          <select
            aria-label="Election"
            value={electionId}
            disabled={!electionsLoaded || elections.length === 0}
            onChange={(event) => setElection(event.target.value)}
          >
            <option value="">{electionsLoaded && elections.length === 0 ? "No open election" : "Choose an election"}</option>
            {elections.map((row) => (
              <option key={row.id} value={row.id}>
                {electionLabel(row)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Constituency</span>
          <select
            aria-label="Constituency"
            value={contestId}
            disabled={!electionId || !contestsReady}
            onChange={(event) => setContest(event.target.value)}
          >
            <option value="">{electionId && contestsReady && contests.length === 0 ? "No open constituency" : "Choose a constituency"}</option>
            {contests.map((row) => (
              <option key={row.id} value={row.id}>
                {contestLabel(row, contests)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error ? <p className="form-error">{error}</p> : null}

      {!contestId ? (
        <EmptyState title={emptyCopy.title} body={emptyCopy.body} />
      ) : (
        <>
          {loading && !review ? <p className="ballot-quiet">Loading this list…</p> : null}
          {summary || (review && editable && review.total > 0) ? (
            <div className="ballot-status-row">
              {summary ? <p className="ballot-quiet">{summary}</p> : <span />}
              {review && editable && review.total > 0 ? (
                <button type="button" className="button primary" onClick={() => { setPendingRemove(null); setPublishOpen(true); }}>
                  Publish list
                </button>
              ) : null}
            </div>
          ) : null}

          {rows.length >= 8 ? (
            <input
              className="ballot-search"
              aria-label="Search this list"
              placeholder="Search name or party"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          ) : null}

          {!loading && pageRows.length === 0 ? (
            <p className="ballot-quiet">{rows.length ? "No one matches that search." : "No one is on this list yet."}</p>
          ) : null}

          {pageRows.length ? (
            <div className="ballot-table-wrap">
              <table className="ballot-table">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Name</th>
                    <th>Party</th>
                    <th>Type</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => {
                    const symbol = shownSymbol(row.symbol);
                    const reason = listLocked ? "" : changeReason(rosterStatus, row.locked);
                    const blocked = listLocked || Boolean(reason);
                    return (
                      <tr key={row.id}>
                        <td className="ballot-order">{row.ballotNumber}</td>
                        <td>{row.displayName}</td>
                        <td>
                          <span className="ballot-party">
                            {row.partyName}
                            {symbol ? <span className="ballot-symbol">{symbol}</span> : null}
                          </span>
                        </td>
                        <td>
                          <SetupBadge tone={row.affiliation === "OWN_PARTY" ? "green" : row.isIndependent ? "amber" : "gray"}>
                            {typeLabel(row.affiliation)}
                          </SetupBadge>
                        </td>
                        <td>
                          <div className="ballot-row-actions">
                            <span title={reason || undefined}>
                              <button type="button" className="button secondary small" disabled={blocked} onClick={() => openEdit(row)}>
                                Edit
                              </button>
                            </span>
                            <span title={reason || undefined}>
                              <button
                                type="button"
                                className="button secondary small"
                                disabled={blocked}
                                onClick={() => {
                                  setRemoveError("");
                                  setPendingRemove(row);
                                }}
                              >
                                Remove
                              </button>
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
          {filtered.length > PAGE_SIZE ? <SetupPager page={page} pages={totalPages} total={filtered.length} onPage={setPage} /> : null}
        </>
      )}

      {mode === "create" ? (
        <RosterEditor
          title="Add contestant"
          closeLabel="Close add contestant"
          rosterStatus={rosterStatus}
          known={Boolean(review) || Boolean(error) || !contestId}
          onClose={closeDrawer}
        >
          <ContestantForm
            key={contestId || "new"}
            contestId={contestId}
            rows={rows}
            rosterStatus={rosterStatus}
            notify={notify}
            onCommit={commitRosterChange}
            onClose={closeDrawer}
            onSaved={async () => {
              await load();
              closeDrawer();
            }}
          />
        </RosterEditor>
      ) : null}
      {mode === "edit" && contestantId ? (
        <RosterEditor
          title="Edit contestant"
          closeLabel="Close edit"
          rosterStatus={rosterStatus}
          known={Boolean(review) || Boolean(error)}
          onClose={closeDrawer}
        >
          <ContestantForm
            key={contestantId}
            contestant={editing}
            contestantId={contestantId}
            rosterStatus={rosterStatus}
            notify={notify}
            onCommit={commitRosterChange}
            onClose={closeDrawer}
            onSaved={async () => {
              await load();
              closeDrawer();
            }}
          />
        </RosterEditor>
      ) : null}
      {mode === "import" ? (
        <RosterEditor
          title="Import Ballot List"
          closeLabel="Close import"
          rosterStatus={rosterStatus}
          known={Boolean(review) || Boolean(error) || !contestId}
          onClose={closeDrawer}
        >
          <ContestantImport
            contestId={contestId}
            rosterStatus={rosterStatus}
            notify={notify}
            onCommit={commitRosterChange}
            onClose={closeDrawer}
            onSaved={async () => {
              await load();
            }}
          />
        </RosterEditor>
      ) : null}
      {publishOpen && contestId && review ? (
        <PublishDrawer
          contestId={contestId}
          review={review}
          notify={notify}
          onClose={() => setPublishOpen(false)}
          onPublished={async () => {
            setPublishOpen(false);
            await load();
          }}
        />
      ) : null}
      {pendingRemove ? (
        <Drawer title="Remove from this list" closeLabel="Close remove" onClose={() => setPendingRemove(null)}>
          <div className="ballot-drawer-body">
            {rosterStatus === "PUBLISHED" ? (
              <p>{LIVE_UPDATE}</p>
            ) : (
              <p>Remove {pendingRemove.displayName} from this list? This does not delete their login.</p>
            )}
            {removeError ? <p className="form-error">{removeError}</p> : null}
            <div className="ballot-drawer-actions">
              <button type="button" className="button secondary" onClick={() => setPendingRemove(null)} disabled={busy}>
                Cancel
              </button>
              <button type="button" className="button primary" onClick={() => void confirmRemove()} disabled={busy}>
                {busy ? (rosterStatus === "PUBLISHED" ? "Updating…" : "Removing…") : rosterStatus === "PUBLISHED" ? "Confirm" : "Remove"}
              </button>
            </div>
          </div>
        </Drawer>
      ) : null}
    </section>
  );
}

function RosterEditor({
  title,
  closeLabel,
  rosterStatus,
  known,
  onClose,
  children,
}: {
  title: string;
  closeLabel: string;
  rosterStatus: RosterReview["status"] | "";
  known: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!known) {
    return (
      <Drawer title={title} closeLabel={closeLabel} onClose={onClose}>
        <div className="ballot-drawer-body">
          <p>Loading this list…</p>
        </div>
      </Drawer>
    );
  }
  if (rosterStatus === "LOCKED") {
    return (
      <Drawer title={title} closeLabel={closeLabel} onClose={onClose}>
        <div className="ballot-drawer-body">
          <p>Results are in · this list cannot be changed.</p>
        </div>
      </Drawer>
    );
  }
  return children;
}

function Drawer({
  title,
  closeLabel,
  onClose,
  children,
}: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label={closeLabel} onClick={onClose} />
      <aside className="agent-drawer ballot-drawer" role="dialog" aria-modal="true" aria-labelledby="ballot-drawer-title">
        <header className="agent-drawer-head">
          <h2 id="ballot-drawer-title">{title}</h2>
          <button type="button" className="button secondary" onClick={onClose}>
            Close
          </button>
        </header>
        {children}
      </aside>
    </div>
  );
}

function ContestantForm({
  contestId,
  contestantId,
  contestant,
  rows = [],
  rosterStatus = "DRAFT",
  notify,
  onCommit,
  onClose,
  onSaved,
}: {
  contestId?: string;
  contestantId?: string;
  contestant?: Contestant | null;
  rows?: Contestant[];
  rosterStatus?: RosterReview["status"] | "";
  notify: (message: string) => void;
  onCommit: (mutate: () => Promise<void>) => Promise<CommitResult>;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const editing = Boolean(contestantId);
  const [submitting, setSubmitting] = useState(false);
  const [liveConfirm, setLiveConfirm] = useState(false);
  const [error, setError] = useState("");
  const [affiliation, setAffiliation] = useState<Affiliation>(contestant?.affiliation || "OPPOSING_PARTY");
  const [displayName, setDisplayName] = useState(contestant?.displayName || "");
  const [partyName, setPartyName] = useState(contestant?.affiliation === "OPPOSING_PARTY" ? contestant.partyName : "");
  const [symbol, setSymbol] = useState(contestant?.symbol || "");
  const [ballotNumber, setBallotNumber] = useState(contestant ? String(contestant.ballotNumber) : "");
  const [candidateProfileId, setCandidateProfileId] = useState(contestant?.candidateProfileId || "");
  const [candidates, setCandidates] = useState<OwnCandidate[]>([]);
  const [candidatesReady, setCandidatesReady] = useState(false);

  useEffect(() => {
    if (!contestant) return;
    setAffiliation(contestant.affiliation);
    setDisplayName(contestant.displayName);
    setPartyName(contestant.affiliation === "OPPOSING_PARTY" ? contestant.partyName : "");
    setSymbol(contestant.symbol || "");
    setBallotNumber(String(contestant.ballotNumber));
    setCandidateProfileId(contestant.candidateProfileId || "");
  }, [contestant]);

  useEffect(() => {
    if (editing) return;
    api
      .get("/party/candidates")
      .then((data) => setCandidates(Array.isArray(data) ? data : []))
      .catch(() => setCandidates([]))
      .finally(() => setCandidatesReady(true));
  }, [editing]);

  const ownAlreadyListed = rows.some((row) => row.affiliation === "OWN_PARTY");
  const ownOptions = candidates.filter((row) => row.assignedContest?.id === contestId && !rows.some((item) => item.candidateProfileId === row.id));
  const frozen = rosterStatus === "LOCKED" || Boolean(contestant?.locked);
  const reason = frozen ? "Results are already recorded." : "";
  const fieldsLocked = frozen || liveConfirm;

  function validationError() {
    if (frozen) return "Results are already recorded.";
    if (!editing && !contestId) return "Choose an election and a constituency.";
    if (!editing && affiliation === "OWN_PARTY") {
      if (ownAlreadyListed) return "Your candidate is already on this list.";
      if (!candidateProfileId) return "Choose the candidate account assigned to this constituency.";
    }
    const own = ownOptions.find((row) => row.id === candidateProfileId);
    const name = !editing && affiliation === "OWN_PARTY" ? own?.user.fullName || "" : displayName.trim();
    if (!name) return "Full name is required.";
    if (affiliation === "OPPOSING_PARTY" && !partyName.trim()) return "Party name is required.";
    const ballot = ballotNumber.trim() ? Number(ballotNumber) : undefined;
    if (ballotNumber.trim() && (!Number.isInteger(ballot) || (ballot || 0) < 1)) return "Ballot number must be a positive whole number.";
    if (editing && !ballot) return "Ballot number must be a positive whole number.";
    return "";
  }

  async function persist() {
    const problem = validationError();
    if (problem) {
      setLiveConfirm(false);
      setError(problem);
      return;
    }
    const own = ownOptions.find((row) => row.id === candidateProfileId);
    const name = !editing && affiliation === "OWN_PARTY" ? own?.user.fullName || "" : displayName.trim();
    const ballot = ballotNumber.trim() ? Number(ballotNumber) : undefined;
    const live = rosterStatus === "PUBLISHED";
    setSubmitting(true);
    setError("");
    try {
      const result = await onCommit(async () => {
        if (editing && contestantId) {
          await api.patch(`/party/contestants/${contestantId}`, {
            displayName: name,
            ...(affiliation === "OPPOSING_PARTY" ? { partyName: partyName.trim() } : {}),
            symbol: symbol.trim(),
            ballotNumber: ballot,
          });
          return;
        }
        await api.post("/party/contestants", {
          contestId,
          displayName: name,
          affiliation,
          ...(affiliation === "OPPOSING_PARTY" ? { partyName: partyName.trim() } : {}),
          ...(symbol.trim() ? { symbol: symbol.trim() } : {}),
          ...(ballot ? { ballotNumber: ballot } : {}),
          ...(affiliation === "OWN_PARTY" ? { candidateProfileId } : {}),
        });
      });
      if (result.status === "LOCKED") notify("List updated. Results are already recorded, so it is locked.");
      else if (live && editing) notify("List updated. Agents are using this list.");
      else if (live) notify(affiliation === "OWN_PARTY" ? "Your candidate is on the list. Agents are using this list." : "Added to the list. Agents are using this list.");
      else if (editing) notify("Contestant updated.");
      else notify(affiliation === "OWN_PARTY" ? "Your candidate is on the list." : "Added to the list. No login was created.");
      await onSaved();
    } catch (err) {
      setLiveConfirm(false);
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setSubmitting(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = validationError();
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    if (rosterStatus === "PUBLISHED") {
      setLiveConfirm(true);
      return;
    }
    await persist();
  }

  return (
    <Drawer title={editing ? "Edit contestant" : "Add contestant"} closeLabel={editing ? "Close edit" : "Close add contestant"} onClose={onClose}>
      <form className="agent-drawer-form ballot-form" onSubmit={submit} noValidate>
        {editing && !contestant ? <p>Loading contestant…</p> : null}
        {!editing && !contestId ? <p>Choose an election and a constituency first.</p> : null}
        <label>
          <span>Type</span>
          {editing ? (
            <input value={typeLabel(affiliation)} readOnly disabled />
          ) : (
            <select aria-label="Type" value={affiliation} onChange={(event) => setAffiliation(event.target.value as Affiliation)} disabled={fieldsLocked}>
              <option value="OPPOSING_PARTY">Other party</option>
              <option value="INDEPENDENT">Independent</option>
              <option value="OWN_PARTY">Your candidate</option>
            </select>
          )}
        </label>
        {!editing && affiliation === "OWN_PARTY" ? (
          ownAlreadyListed ? (
            <p>Your candidate is already on this list.</p>
          ) : (
            <label>
              <span>Candidate account</span>
              <select
                aria-label="Candidate account"
                value={candidateProfileId}
                onChange={(event) => {
                  const id = event.target.value;
                  setCandidateProfileId(id);
                  const match = ownOptions.find((row) => row.id === id);
                  setDisplayName(match?.user.fullName || "");
                }}
                required
                disabled={fieldsLocked}
              >
                <option value="">Choose the assigned candidate</option>
                {ownOptions.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.user.fullName}
                  </option>
                ))}
              </select>
            </label>
          )
        ) : null}
        {editing || affiliation !== "OWN_PARTY" ? (
          <label>
            <span>Full name</span>
            <input aria-label="Full name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} disabled={fieldsLocked} required />
          </label>
        ) : affiliation === "OWN_PARTY" && displayName ? (
          <label>
            <span>Full name</span>
            <input aria-label="Full name" value={displayName} readOnly disabled />
          </label>
        ) : null}
        {affiliation === "OPPOSING_PARTY" ? (
          <label>
            <span>Party name</span>
            <input aria-label="Party name" value={partyName} onChange={(event) => setPartyName(event.target.value)} disabled={fieldsLocked} required />
          </label>
        ) : null}
        <label>
          <span>Symbol</span>
          <input aria-label="Symbol" value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder="Optional" disabled={fieldsLocked} />
        </label>
        <label>
          <span>Ballot number</span>
          <input
            aria-label="Ballot number"
            inputMode="numeric"
            value={ballotNumber}
            onChange={(event) => setBallotNumber(event.target.value)}
            placeholder="Optional"
            disabled={fieldsLocked}
          />
          {editing ? null : <small>Left blank, the next number is used.</small>}
        </label>
        {!editing && affiliation !== "OWN_PARTY" ? (
          <p>Other parties and independents are names only. They do not get a login.</p>
        ) : null}
        {!editing && affiliation === "OWN_PARTY" && !ownAlreadyListed && candidatesReady && ownOptions.length === 0 ? (
          <p>No candidate account is assigned to this constituency.</p>
        ) : null}
        {reason ? <p className="form-error">{reason}</p> : null}
        {error ? <p className="form-error">{error}</p> : null}
        {liveConfirm ? (
          <>
            <p>{LIVE_UPDATE}</p>
            <div className="ballot-drawer-actions">
              <button type="button" className="button secondary" onClick={() => setLiveConfirm(false)} disabled={submitting}>
                Cancel
              </button>
              <button type="button" className="button primary" onClick={() => void persist()} disabled={submitting}>
                {submitting ? "Updating…" : "Confirm"}
              </button>
            </div>
          </>
        ) : (
          <div className="ballot-drawer-actions">
            <button className="button primary" type="submit" disabled={submitting || frozen || (!editing && !contestId) || (!editing && affiliation === "OWN_PARTY" && ownAlreadyListed)}>
              {submitting ? "Saving…" : editing ? "Save" : "Add contestant"}
            </button>
          </div>
        )}
      </form>
    </Drawer>
  );
}

function PublishDrawer({
  contestId,
  review,
  notify,
  onClose,
  onPublished,
}: {
  contestId: string;
  review: RosterReview;
  notify: (message: string) => void;
  onClose: () => void;
  onPublished: () => Promise<void> | void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [sourceKind, setSourceKind] = useState<SourceKind>("NONE");
  const [sourceReference, setSourceReference] = useState("");
  const [completeness, setCompleteness] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const needsReference = sourceKind !== "NONE" && !sourceReference.trim();
  const needsCheck = sourceKind === "FORM_33" && !completeness;
  const blocked = review.issues.length > 0 || !confirmed || needsReference || needsCheck;

  async function publish() {
    setBusy(true);
    setError("");
    try {
      const data = await api.post("/party/contestants/roster/publish", {
        contestId,
        confirmed,
        sourceKind,
        sourceReference: sourceKind === "NONE" ? "" : sourceReference.trim(),
        completenessAcknowledged: sourceKind === "FORM_33" ? completeness : false,
      });
      notify(data.status === "LOCKED" ? "List published. Results are already recorded, so it is locked." : "List published. Agents can enter votes.");
      await onPublished();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not publish this list.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer title="Publish list" closeLabel="Close publish" onClose={onClose}>
      <div className="ballot-drawer-body">
        <p>Agents can enter votes after you publish.</p>
        {review.issues.length ? (
          <ul className="ballot-issues">
            {review.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        ) : null}
        <label className="ballot-check">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
          I have reviewed this list.
        </label>
        <details className="ballot-source">
          <summary>Where did these names come from?</summary>
          <label>
            <span>Source</span>
            <select aria-label="Where these names came from" value={sourceKind} onChange={(event) => setSourceKind(event.target.value as SourceKind)}>
              <option value="NONE">Not recorded</option>
              <option value="FORM_33">ECP Form-33</option>
              <option value="OTHER">Another list</option>
            </select>
          </label>
          {sourceKind !== "NONE" ? (
            <label>
              <span>Reference</span>
              <input aria-label="Source reference" value={sourceReference} onChange={(event) => setSourceReference(event.target.value)} />
            </label>
          ) : null}
          {sourceKind === "FORM_33" ? (
            <label className="ballot-check">
              <input type="checkbox" checked={completeness} onChange={(event) => setCompleteness(event.target.checked)} />
              I checked these names against that list.
            </label>
          ) : null}
          <p>This is only a note. It does not officially verify the list.</p>
        </details>
        {error ? <p className="form-error">{error}</p> : null}
        <div className="ballot-drawer-actions">
          <button type="button" className="button primary" disabled={blocked || busy} onClick={publish}>
            {busy ? "Publishing…" : "Publish list"}
          </button>
        </div>
      </div>
    </Drawer>
  );
}

function ContestantImport({
  contestId,
  rosterStatus,
  notify,
  onCommit,
  onClose,
  onSaved,
}: {
  contestId: string;
  rosterStatus: RosterReview["status"] | "";
  notify: (message: string) => void;
  onCommit: (mutate: () => Promise<void>) => Promise<CommitResult>;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [history, setHistory] = useState<ImportHistory[]>([]);
  const [busy, setBusy] = useState(false);
  const [liveConfirm, setLiveConfirm] = useState(false);
  const [error, setError] = useState("");
  const [edits, setEdits] = useState<Record<number, { displayName: string; partyName: string; symbol: string; ballotNumber: string; constituencyCode: string }>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [removed, setRemoved] = useState<number[]>([]);
  const [added, setAdded] = useState<PreviewRow[]>([]);

  useEffect(() => {
    if (!contestId) {
      setHistory([]);
      return;
    }
    api
      .get(`/party/contestants/imports?contestId=${encodeURIComponent(contestId)}`)
      .then((data) => setHistory(Array.isArray(data) ? data : []))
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
      setError("Choose a constituency and a PDF, Excel, or CSV file.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("contestId", contestId);
      form.set("file", file);
      const next = await api.upload("/party/contestants/import-preview", form);
      setPreview(next);
      setRemoved([]);
      setAdded([]);
      setTouched({});
      setEdits(Object.fromEntries((next.rows || []).map((row: PreviewRow) => [row.row, {
        displayName: row.displayName || "",
        partyName: row.partyName || "",
        symbol: row.symbol || "",
        ballotNumber: row.ballotNumber == null ? "" : String(row.ballotNumber),
        constituencyCode: row.constituencyCode || "",
      }])));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read that file.");
    } finally {
      setBusy(false);
    }
  }

  function askImport() {
    if (!preview) return;
    setError("");
    if (rosterStatus === "PUBLISHED") {
      setLiveConfirm(true);
      return;
    }
    void runImport();
  }

  async function runImport() {
    if (!preview) return;
    const live = rosterStatus === "PUBLISHED";
    setBusy(true);
    setError("");
    try {
      let imported: { replayed?: boolean; created?: number } = {};
      const result = await onCommit(async () => {
        imported = await api.post(`/party/contestants/imports/${preview.id}/confirm`, {
          rows: [
            ...removed.map((row) => ({ row, remove: true })),
            ...preview.rows.filter((row) => !removed.includes(row.row)).flatMap((row) => {
              const edit = edits[row.row];
              if (!edit) return [];
              const fields = ["displayName", "partyName", "symbol", "ballotNumber", "constituencyCode"] as const;
              const changed = fields.some((field) => touched[`${row.row}:${field}`]);
              return changed ? [{ row: row.row, ...edit }] : [];
            }),
            ...added.map((row) => ({ row: row.row, ...(edits[row.row] || { displayName: "", partyName: "", symbol: "", ballotNumber: "", constituencyCode: "" }) })),
          ],
        }, { "Idempotency-Key": preview.id });
      });
      if (result.status === "LOCKED") notify("List updated. Results are already recorded, so it is locked.");
      else if (live) notify(imported.replayed ? "This import was already confirmed. Agents are using this list." : `Imported ${imported.created} contestants. Agents are using this list.`);
      else notify(imported.replayed ? "This import was already confirmed." : `Imported ${imported.created} contestants.`);
      setLiveConfirm(false);
      setPreview(null);
      setFile(null);
      await onSaved();
    } catch (err) {
      setLiveConfirm(false);
      setError(err instanceof Error ? err.message : "Could not confirm the import.");
    } finally {
      setBusy(false);
    }
  }

  const canUpload = Boolean(contestId) && rosterStatus !== "LOCKED";
  return (
    <ImportDrawer
      title="Import Ballot List"
      titleId="ballot-import-title"
      closeLabel="Close import"
      guidance={contestId ? "Correct unclear values before you confirm. This does not publish the list." : "Choose an election and a constituency first."}
      formId="ballot-import-form"
      busy={busy}
      canPreview={canUpload && Boolean(file)}
      previewLabel={importPreviewLabel(file, busy)}
      onClose={onClose}
      onSubmit={upload}
      fields={canUpload ? (
        <ImportFileSection
          onDownload={() => void downloadTemplate()}
          file={file}
          busy={busy}
          accept=".csv,.xls,.xlsx,.pdf,application/pdf"
          inputLabel="Contestant file"
          onFile={(next) => {
            setFile(next);
            setPreview(null);
            setLiveConfirm(false);
          }}
        />
      ) : rosterStatus === "LOCKED" ? (
        <p className="import-guidance">Results are in · this list cannot be changed.</p>
      ) : null}
    >
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {preview ? (
        <section className="import-preview">
          <p className="import-summary">
            {preview.valid ? `${preview.rowCount} rows are ready.` : `${preview.errorCount} rows need a correction.`}
            <button type="button" className="button secondary" onClick={() => {
              const row = Math.max(0, ...preview.rows.map((item) => item.row), ...added.map((item) => item.row)) + 1;
              const blank = { displayName: "", partyName: "", symbol: "", ballotNumber: "", constituencyCode: "" };
              setAdded((current) => [...current, { row, affiliation: null, errors: [], displayName: "", partyName: "", symbol: "", ballotNumber: null, constituencyCode: "" }]);
              setEdits((current) => ({ ...current, [row]: blank }));
            }}>Add row</button>
          </p>
          <div className="ballot-table-wrap">
            <table className="ballot-table">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Name</th>
                  <th>Party</th>
                  <th>Order</th>
                  <th>Check</th>
                </tr>
              </thead>
              <tbody>
                {[...preview.rows.filter((row) => !removed.includes(row.row)), ...added].map((row) => {
                  const edit = edits[row.row] || {
                    displayName: row.displayName,
                    partyName: row.partyName || "",
                    symbol: row.symbol || "",
                    ballotNumber: row.ballotNumber == null ? "" : String(row.ballotNumber),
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
                        <button type="button" className="button secondary" aria-label={`Remove row ${row.row}`} onClick={() => {
                          if (added.some((item) => item.row === row.row)) setAdded((current) => current.filter((item) => item.row !== row.row));
                          else setRemoved((current) => [...current, row.row]);
                        }}>Remove</button>
                      </td>
                      <td>
                        <div className="import-stack">
                          <input aria-label={`Name for row ${row.row}`} value={edit.displayName} onChange={(event) => change("displayName", event.target.value)} />
                          <input aria-label={`Constituency for row ${row.row}`} value={edit.constituencyCode} onChange={(event) => change("constituencyCode", event.target.value)} />
                        </div>
                      </td>
                      <td>
                        <div className="import-stack">
                          <input aria-label={`Party for row ${row.row}`} value={edit.partyName} onChange={(event) => change("partyName", event.target.value)} />
                          <input aria-label={`Symbol for row ${row.row}`} value={edit.symbol} onChange={(event) => change("symbol", event.target.value)} />
                        </div>
                      </td>
                      <td><input aria-label={`Serial for row ${row.row}`} value={edit.ballotNumber} onChange={(event) => change("ballotNumber", event.target.value)} /></td>
                      <td className={row.errors.length ? "import-check is-error" : "import-check"}>{row.errors.length ? row.errors.join(" ") : "Ready"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {liveConfirm ? (
            <div className="import-live">
              <p>{LIVE_UPDATE}</p>
              <div className="import-preview-actions">
                <button type="button" className="button secondary" onClick={() => setLiveConfirm(false)} disabled={busy}>
                  Cancel
                </button>
                <button type="button" className="button primary" disabled={busy} onClick={() => void runImport()}>
                  {busy ? "Updating…" : "Confirm"}
                </button>
              </div>
            </div>
          ) : (
            <div className="import-preview-actions">
              <button type="button" className="button primary" disabled={busy || [...preview.rows.filter((row) => !removed.includes(row.row)), ...added].some((row) => {
                const hard = row.errors.some((item) => !/unclear/i.test(item) && !/not the selected constituency/i.test(item));
                const needsTouch = (row.uncertain || []).some((field) => !touched[`${row.row}:${field}`]) || (row.errors.some((item) => /not the selected constituency/i.test(item)) && !touched[`${row.row}:constituencyCode`]);
                return hard || needsTouch;
              })} onClick={askImport}>
                Confirm import
              </button>
            </div>
          )}
        </section>
      ) : null}
      {history.length ? (
        <ul className="ballot-history import-history">
          {history.map((row) => (
            <li key={row.id}>
              {row.fileName} · {row.status === "CONFIRMED" ? "Confirmed" : "Previewed"} · {row.rowCount} rows
            </li>
          ))}
        </ul>
      ) : null}
    </ImportDrawer>
  );
}
