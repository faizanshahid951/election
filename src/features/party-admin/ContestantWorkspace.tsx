import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../../shared/api/api";
import { ImportDrawer, ImportFileSection, importPreviewLabel } from "./ImportDrawer";
import { useShell } from "../../app/layout/AppShell";
import { defaultPartyElectionId } from "./partyElectionDefault";
import { EmptyState, SetupBadge, SetupPager } from "../../shared/components/ui";
import { ballotText } from "./ballotLabels";
import { fill } from "../../shared/language/sharedLabels";
import { pageDir } from "../../shared/language/uiText";
import type { Language } from "../../shared/language/language";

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

function typeLabel(affiliation: Affiliation, language: Language = "EN") {
  const text = ballotText(language);
  if (affiliation === "OWN_PARTY") return text.own;
  if (affiliation === "OPPOSING_PARTY") return text.other;
  return text.independent;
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

function statusLine(status: RosterReview["status"], ownName: string, language: Language = "EN") {
  const text = ballotText(language);
  if (status === "LOCKED") return text.locked;
  if (status === "PUBLISHED") return ownName ? fill(text.publishedOwn, { name: ownName }) : text.published;
  return text.draft;
}

function changeReason(status: RosterReview["status"] | "", rowLocked: boolean, language: Language = "EN") {
  const text = ballotText(language);
  if (status === "LOCKED" || rowLocked) return text.resultsRecorded;
  if (!status) return text.loadingList;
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

export function ContestantWorkspace({ mode }: { mode: Mode }) {
  const { notify, language } = useShell();
  const params = useParams();
  return <BallotList mode={mode} contestantId={params.contestantId} notify={notify} language={language} />;
}

function BallotList({
  mode,
  contestantId,
  notify,
  language,
}: {
  mode: Mode;
  contestantId?: string;
  notify: (message: string) => void;
  language: Language;
}) {
  const text = ballotText(language);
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
      setError(err instanceof Error ? err.message : text.loadFailed);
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
  const summary = review ? statusLine(review.status, ownName, language) : "";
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
    if (!contestId) throw new Error(text.chooseConstituencyFirst);
    if (rosterStatus === "LOCKED") throw new Error(text.locked);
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
          ? text.lockedAfterResults
          : live
            ? text.removedLive
            : text.removed,
      );
      setPendingRemove(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : text.removeFailed;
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
    ? { title: text.loadingBallot, body: text.loadingChoices }
    : elections.length === 0
      ? { title: text.noOpenElection, body: text.emptyNoElection }
      : !electionId
        ? { title: text.chooseElection, body: text.emptyChoose }
        : contests.length === 0
          ? { title: text.noOpenConstituency, body: text.emptyNoSeat }
          : { title: text.chooseConstituency, body: text.emptyChooseSeat };
  const addTitle = addPermitted ? undefined : !electionId ? text.chooseElectionPeriod : !contestId ? text.chooseConstituencyPeriod : listLocked ? text.resultsRecorded : text.loadingList;
  const importTitle = importPermitted
    ? undefined
    : !electionId
      ? text.chooseElectionPeriod
      : !contestId
        ? text.chooseConstituencyPeriod
        : listLocked
          ? text.resultsRecorded
          : rosterStatus === "PUBLISHED"
            ? text.alreadyPublished
            : text.loadingList;

  return (
    <section className="ballot-list" aria-labelledby="ballot-list-title" dir={pageDir(language)}>
      <header className="ballot-head">
        <div>
          <h1 id="ballot-list-title">{text.title}</h1>
          <p>{text.subtitle}</p>
        </div>
        <div className="ballot-actions">
          <button type="button" className="button primary" onClick={openAdd} disabled={!addPermitted} title={addTitle}>
            {text.add}
          </button>
          <button type="button" className="button secondary" onClick={openImport} disabled={!importPermitted} title={importTitle}>
            {text.import}
          </button>
        </div>
      </header>

      <div className="ballot-selects">
        <label>
          <span>{text.election}</span>
          <select
            aria-label={text.election}
            value={electionId}
            disabled={!electionsLoaded || elections.length === 0}
            onChange={(event) => setElection(event.target.value)}
          >
            <option value="">{electionsLoaded && elections.length === 0 ? text.noOpenElection : text.chooseElection}</option>
            {elections.map((row) => (
              <option key={row.id} value={row.id}>
                {electionLabel(row)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{text.constituency}</span>
          <select
            aria-label={text.constituency}
            value={contestId}
            disabled={!electionId || !contestsReady}
            onChange={(event) => setContest(event.target.value)}
          >
            <option value="">{electionId && contestsReady && contests.length === 0 ? text.noOpenConstituency : text.chooseConstituency}</option>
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
          {loading && !review ? <p className="ballot-quiet">{text.loading}</p> : null}
          {summary || (review && editable && review.total > 0) ? (
            <div className="ballot-status-row">
              {summary ? <p className="ballot-quiet">{summary}</p> : <span />}
              {review && editable && review.total > 0 ? (
                <button type="button" className="button primary" onClick={() => { setPendingRemove(null); setPublishOpen(true); }}>
                  {text.publish}
                </button>
              ) : null}
            </div>
          ) : null}

          {rows.length >= 8 ? (
            <input
              className="ballot-search"
              aria-label={text.search}
              placeholder={text.searchPlaceholder}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          ) : null}

          {!loading && pageRows.length === 0 ? (
            <p className="ballot-quiet">{rows.length ? text.noMatch : text.empty}</p>
          ) : null}

          {pageRows.length ? (
            <div className="ballot-table-wrap">
              <table className="ballot-table">
                <thead>
                  <tr>
                    <th>{text.order}</th>
                    <th>{text.name}</th>
                    <th>{text.party}</th>
                    <th>{text.type}</th>
                    <th>{text.actions}</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => {
                    const symbol = shownSymbol(row.symbol);
                    const reason = listLocked ? "" : changeReason(rosterStatus, row.locked, language);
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
                            {typeLabel(row.affiliation, language)}
                          </SetupBadge>
                        </td>
                        <td>
                          <div className="ballot-row-actions">
                            <span title={reason || undefined}>
                              <button type="button" className="button secondary small" disabled={blocked} onClick={() => openEdit(row)}>
                                {text.edit}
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
                                {text.remove}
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
          title={text.addTitle}
          closeLabel={text.closeAdd}
          rosterStatus={rosterStatus}
          known={Boolean(review) || Boolean(error) || !contestId}
          onClose={closeDrawer}
          language={language}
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
            language={language}
          />
        </RosterEditor>
      ) : null}
      {mode === "edit" && contestantId ? (
        <RosterEditor
          title={text.editTitle}
          closeLabel={text.closeEdit}
          rosterStatus={rosterStatus}
          known={Boolean(review) || Boolean(error)}
          onClose={closeDrawer}
          language={language}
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
            language={language}
          />
        </RosterEditor>
      ) : null}
      {mode === "import" ? (
        <RosterEditor
          title={text.importTitle}
          closeLabel={text.closeImport}
          rosterStatus={rosterStatus}
          known={Boolean(review) || Boolean(error) || !contestId}
          onClose={closeDrawer}
          language={language}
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
            language={language}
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
          language={language}
        />
      ) : null}
      {pendingRemove ? (
        <Drawer title={text.removeTitle} closeLabel={text.closeRemove} onClose={() => setPendingRemove(null)} language={language}>
          <div className="ballot-drawer-body">
            {rosterStatus === "PUBLISHED" ? (
              <p>{text.liveUpdate}</p>
            ) : (
              <p>{fill(text.removeConfirm, { name: pendingRemove.displayName })}</p>
            )}
            {removeError ? <p className="form-error">{removeError}</p> : null}
            <div className="ballot-drawer-actions">
              <button type="button" className="button secondary" onClick={() => setPendingRemove(null)} disabled={busy}>
                {text.cancel}
              </button>
              <button type="button" className="button primary" onClick={() => void confirmRemove()} disabled={busy}>
                {busy ? (rosterStatus === "PUBLISHED" ? text.updating : text.removing) : rosterStatus === "PUBLISHED" ? text.confirm : text.remove}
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
  language,
}: {
  title: string;
  closeLabel: string;
  rosterStatus: RosterReview["status"] | "";
  known: boolean;
  onClose: () => void;
  children: ReactNode;
  language: Language;
}) {
  const text = ballotText(language);
  if (!known) {
    return (
      <Drawer title={title} closeLabel={closeLabel} onClose={onClose} language={language}>
        <div className="ballot-drawer-body">
          <p>{text.loading}</p>
        </div>
      </Drawer>
    );
  }
  if (rosterStatus === "LOCKED") {
    return (
      <Drawer title={title} closeLabel={closeLabel} onClose={onClose} language={language}>
        <div className="ballot-drawer-body">
          <p>{text.locked}</p>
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
  language = "EN",
}: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
  language?: Language;
}) {
  const text = ballotText(language);
  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label={closeLabel} onClick={onClose} />
      <aside className="agent-drawer ballot-drawer" role="dialog" aria-modal="true" aria-labelledby="ballot-drawer-title" dir={pageDir(language)}>
        <header className="agent-drawer-head">
          <h2 id="ballot-drawer-title">{title}</h2>
          <button type="button" className="button secondary" onClick={onClose}>
            {text.close}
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
  language,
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
  language: Language;
}) {
  const text = ballotText(language);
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
  const reason = frozen ? text.resultsRecorded : "";
  const fieldsLocked = frozen || liveConfirm;

  function validationError() {
    if (frozen) return text.resultsRecorded;
    if (!editing && !contestId) return text.chooseBoth;
    if (!editing && affiliation === "OWN_PARTY") {
      if (ownAlreadyListed) return text.ownAlready;
      if (!candidateProfileId) return text.chooseAccount;
    }
    const own = ownOptions.find((row) => row.id === candidateProfileId);
    const name = !editing && affiliation === "OWN_PARTY" ? own?.user.fullName || "" : displayName.trim();
    if (!name) return text.nameRequired;
    if (affiliation === "OPPOSING_PARTY" && !partyName.trim()) return text.partyRequired;
    const ballot = ballotNumber.trim() ? Number(ballotNumber) : undefined;
    if (ballotNumber.trim() && (!Number.isInteger(ballot) || (ballot || 0) < 1)) return text.ballotNumber;
    if (editing && !ballot) return text.ballotNumber;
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
      if (result.status === "LOCKED") notify(text.lockedAfterResults);
      else if (live && editing) notify(text.updatedLive);
      else if (live) notify(affiliation === "OWN_PARTY" ? text.ownLive : text.addedLive);
      else if (editing) notify(text.updated);
      else notify(affiliation === "OWN_PARTY" ? text.ownAdded : text.added);
      await onSaved();
    } catch (err) {
      setLiveConfirm(false);
      setError(err instanceof Error ? err.message : text.saveFailed);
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
    <Drawer title={editing ? text.editTitle : text.addTitle} closeLabel={editing ? text.closeEdit : text.closeAdd} onClose={onClose} language={language}>
      <form className="agent-drawer-form ballot-form" onSubmit={submit} noValidate>
        {editing && !contestant ? <p>{text.loadingContestant}</p> : null}
        {!editing && !contestId ? <p>{text.chooseFirst}</p> : null}
        <label>
          <span>{text.type}</span>
          {editing ? (
            <input value={typeLabel(affiliation, language)} readOnly disabled />
          ) : (
            <select aria-label={text.type} value={affiliation} onChange={(event) => setAffiliation(event.target.value as Affiliation)} disabled={fieldsLocked}>
              <option value="OPPOSING_PARTY">{text.other}</option>
              <option value="INDEPENDENT">{text.independent}</option>
              <option value="OWN_PARTY">{text.own}</option>
            </select>
          )}
        </label>
        {!editing && affiliation === "OWN_PARTY" ? (
          ownAlreadyListed ? (
            <p>{text.ownAlready}</p>
          ) : (
            <label>
              <span>{text.candidateAccount}</span>
              <select
                aria-label={text.candidateAccount}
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
                <option value="">{text.chooseAssigned}</option>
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
            <span>{text.fullName}</span>
            <input aria-label={text.fullName} value={displayName} onChange={(event) => setDisplayName(event.target.value)} disabled={fieldsLocked} required />
          </label>
        ) : affiliation === "OWN_PARTY" && displayName ? (
          <label>
            <span>{text.fullName}</span>
            <input aria-label={text.fullName} value={displayName} readOnly disabled />
          </label>
        ) : null}
        {affiliation === "OPPOSING_PARTY" ? (
          <label>
            <span>{text.partyName}</span>
            <input aria-label={text.partyName} value={partyName} onChange={(event) => setPartyName(event.target.value)} disabled={fieldsLocked} required />
          </label>
        ) : null}
        <label>
          <span>{text.symbol}</span>
          <input aria-label={text.symbol} value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder={text.optional} disabled={fieldsLocked} />
        </label>
        <label>
          <span>{text.ballot}</span>
          <input
            aria-label={text.ballot}
            inputMode="numeric"
            value={ballotNumber}
            onChange={(event) => setBallotNumber(event.target.value)}
            placeholder={text.optional}
            disabled={fieldsLocked}
          />
          {editing ? null : <small>{text.nextNumber}</small>}
        </label>
        {!editing && affiliation !== "OWN_PARTY" ? (
          <p>{text.namesOnly}</p>
        ) : null}
        {!editing && affiliation === "OWN_PARTY" && !ownAlreadyListed && candidatesReady && ownOptions.length === 0 ? (
          <p>{text.noAccount}</p>
        ) : null}
        {reason ? <p className="form-error">{reason}</p> : null}
        {error ? <p className="form-error">{error}</p> : null}
        {liveConfirm ? (
          <>
            <p>{text.liveUpdate}</p>
            <div className="ballot-drawer-actions">
              <button type="button" className="button secondary" onClick={() => setLiveConfirm(false)} disabled={submitting}>
                {text.cancel}
              </button>
              <button type="button" className="button primary" onClick={() => void persist()} disabled={submitting}>
                {submitting ? text.updating : text.confirm}
              </button>
            </div>
          </>
        ) : (
          <div className="ballot-drawer-actions">
            <button className="button primary" type="submit" disabled={submitting || frozen || (!editing && !contestId) || (!editing && affiliation === "OWN_PARTY" && ownAlreadyListed)}>
              {submitting ? text.saving : editing ? text.save : text.addContestant}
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
  language,
}: {
  contestId: string;
  review: RosterReview;
  notify: (message: string) => void;
  onClose: () => void;
  onPublished: () => Promise<void> | void;
  language: Language;
}) {
  const text = ballotText(language);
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
      notify(data.status === "LOCKED" ? text.publishedLocked : text.publishedLive);
      await onPublished();
    } catch (err) {
      setError(err instanceof Error ? err.message : text.publishFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer title={text.publish} closeLabel={text.closePublish} onClose={onClose} language={language}>
      <div className="ballot-drawer-body">
        <p>{text.agentsAfter}</p>
        {review.issues.length ? (
          <ul className="ballot-issues">
            {review.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        ) : null}
        <label className="ballot-check">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
          {text.reviewed}
        </label>
        <details className="ballot-source">
          <summary>{text.sourceQuestion}</summary>
          <label>
            <span>{text.sourceField}</span>
            <select aria-label={text.source} value={sourceKind} onChange={(event) => setSourceKind(event.target.value as SourceKind)}>
              <option value="NONE">{text.notRecorded}</option>
              <option value="FORM_33">{text.form33}</option>
              <option value="OTHER">{text.anotherList}</option>
            </select>
          </label>
          {sourceKind !== "NONE" ? (
            <label>
              <span>{text.reference}</span>
              <input aria-label={text.sourceReference} value={sourceReference} onChange={(event) => setSourceReference(event.target.value)} />
            </label>
          ) : null}
          {sourceKind === "FORM_33" ? (
            <label className="ballot-check">
              <input type="checkbox" checked={completeness} onChange={(event) => setCompleteness(event.target.checked)} />
              {text.checkedList}
            </label>
          ) : null}
          <p>{text.noteOnly}</p>
        </details>
        {error ? <p className="form-error">{error}</p> : null}
        <div className="ballot-drawer-actions">
          <button type="button" className="button primary" disabled={blocked || busy} onClick={publish}>
            {busy ? text.publishing : text.publish}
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
  language,
}: {
  contestId: string;
  rosterStatus: RosterReview["status"] | "";
  notify: (message: string) => void;
  onCommit: (mutate: () => Promise<void>) => Promise<CommitResult>;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  language: Language;
}) {
  const text = ballotText(language);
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
      setError(text.chooseFile);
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
      setError(err instanceof Error ? err.message : text.readFailed);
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
      if (result.status === "LOCKED") notify(text.lockedAfterResults);
      else if (live) notify(imported.replayed ? text.alreadyConfirmedLive : fill(text.importedLive, { count: imported.created || 0 }));
      else notify(imported.replayed ? text.alreadyConfirmed : fill(text.imported, { count: imported.created || 0 }));
      setLiveConfirm(false);
      setPreview(null);
      setFile(null);
      await onSaved();
    } catch (err) {
      setLiveConfirm(false);
      setError(err instanceof Error ? err.message : text.confirmFailed);
    } finally {
      setBusy(false);
    }
  }

  const canUpload = Boolean(contestId) && rosterStatus !== "LOCKED";
  return (
    <ImportDrawer
      title={text.importTitle}
      titleId="ballot-import-title"
      closeLabel={text.closeImport}
      guidance={contestId ? text.importGuidance : text.chooseFirst}
      formId="ballot-import-form"
      busy={busy}
      canPreview={canUpload && Boolean(file)}
      previewLabel={importPreviewLabel(file, busy, language)}
      onClose={onClose}
      onSubmit={upload}
      fields={canUpload ? (
        <ImportFileSection
          onDownload={() => void downloadTemplate()}
          file={file}
          busy={busy}
          accept=".csv,.xls,.xlsx,.pdf,application/pdf"
          inputLabel={text.contestantFile}
          onFile={(next) => {
            setFile(next);
            setPreview(null);
            setLiveConfirm(false);
          }}
        />
      ) : rosterStatus === "LOCKED" ? (
        <p className="import-guidance">{text.locked}</p>
      ) : null}
    >
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {preview ? (
        <section className="import-preview">
          <p className="import-summary">
            {preview.valid ? fill(text.readyRows, { count: preview.rowCount }) : fill(text.errorRows, { count: preview.errorCount })}
            <button type="button" className="button secondary" onClick={() => {
              const row = Math.max(0, ...preview.rows.map((item) => item.row), ...added.map((item) => item.row)) + 1;
              const blank = { displayName: "", partyName: "", symbol: "", ballotNumber: "", constituencyCode: "" };
              setAdded((current) => [...current, { row, affiliation: null, errors: [], displayName: "", partyName: "", symbol: "", ballotNumber: null, constituencyCode: "" }]);
              setEdits((current) => ({ ...current, [row]: blank }));
            }}>{text.addRow}</button>
          </p>
          <div className="ballot-table-wrap">
            <table className="ballot-table">
              <thead>
                <tr>
                  <th>{text.row}</th>
                  <th>{text.name}</th>
                  <th>{text.party}</th>
                  <th>{text.order}</th>
                  <th>{text.check}</th>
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
                        <button type="button" className="button secondary" aria-label={fill(text.removeRow, { row: row.row })} onClick={() => {
                          if (added.some((item) => item.row === row.row)) setAdded((current) => current.filter((item) => item.row !== row.row));
                          else setRemoved((current) => [...current, row.row]);
                        }}>{text.remove}</button>
                      </td>
                      <td>
                        <div className="import-stack">
                          <input aria-label={fill(text.nameForRow, { row: row.row })} value={edit.displayName} onChange={(event) => change("displayName", event.target.value)} />
                          <input aria-label={fill(text.constituencyForRow, { row: row.row })} value={edit.constituencyCode} onChange={(event) => change("constituencyCode", event.target.value)} />
                        </div>
                      </td>
                      <td>
                        <div className="import-stack">
                          <input aria-label={fill(text.partyForRow, { row: row.row })} value={edit.partyName} onChange={(event) => change("partyName", event.target.value)} />
                          <input aria-label={fill(text.symbolForRow, { row: row.row })} value={edit.symbol} onChange={(event) => change("symbol", event.target.value)} />
                        </div>
                      </td>
                      <td><input aria-label={fill(text.serialForRow, { row: row.row })} value={edit.ballotNumber} onChange={(event) => change("ballotNumber", event.target.value)} /></td>
                      <td className={row.errors.length ? "import-check is-error" : "import-check"}>{row.errors.length ? row.errors.join(" ") : text.ready}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {liveConfirm ? (
            <div className="import-live">
              <p>{text.liveUpdate}</p>
              <div className="import-preview-actions">
                <button type="button" className="button secondary" onClick={() => setLiveConfirm(false)} disabled={busy}>
                  {text.cancel}
                </button>
                <button type="button" className="button primary" disabled={busy} onClick={() => void runImport()}>
                  {busy ? text.updating : text.confirm}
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
                {text.confirmImport}
              </button>
            </div>
          )}
        </section>
      ) : null}
      {history.length ? (
        <ul className="ballot-history import-history">
          {history.map((row) => (
            <li key={row.id}>
              {row.fileName} · {row.status === "CONFIRMED" ? text.confirmed : text.previewed} · {fill(text.rowsCount, { count: row.rowCount })}
            </li>
          ))}
        </ul>
      ) : null}
    </ImportDrawer>
  );
}
