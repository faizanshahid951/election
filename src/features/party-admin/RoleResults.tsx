import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../shared/api/api";
import { useShell } from "../../app/layout/AppShell";
import { BulkImportButton } from "../imports/BulkImportDialog";
import { alignLiveSubscriptions, watchContests } from "../../shared/live/liveResults";
import { EmptyState } from "../../shared/components/ui";
import { PERFORMANCE_TILE } from "../results/performanceColors";
import { reportingCoverageLabel } from "../results/reportingCoverage";
import { standingDisplayLabel } from "../results/standingLabels";
import { stationSort } from "../results/stationTiles";
import type { ComparisonRow, PartyRow } from "./partyHalqaData";
import { readDashboardRows } from "./partyDashboardRows";
import { resolvePartyOverviewElection } from "./partyElectionDefault";

const TEXT = {
  EN: {
    title: "Results",
    importForm49: "Import Form-49",
    importedTitle: "Imported Form-49 results",
    importedNote: "Official imported figures. These stay separate from party-reported live results.",
    loading: "Loading authorized results…",
    retry: "Try again",
    election: "Election",
    assembly: "Assembly",
    province: "Province",
    standing: "Standing",
    search: "Constituency or candidate",
    allElections: "All elections",
    allAssemblies: "All assemblies",
    allProvinces: "All provinces",
    allStandings: "All standings",
    ahead: "Ahead",
    behind: "Behind",
    equal: "Equal",
    waiting: "Waiting",
    disputed: "Disputed",
    incomplete: "Incomplete",
    constituency: "Constituency",
    candidate: "Candidate",
    votes: "Party-reported votes",
    rank: "Rank",
    margin: "Vote margin",
    progress: "Reporting progress",
    details: "Details",
    viewDetails: "View Details",
    emptyTitle: "No matching results",
    emptyBody: "Party-reported constituency results will appear here.",
    previous: "Previous",
    next: "Next",
    page: "Page",
    of: "of",
    stations: "stations",
  },
  UR: {
    title: "نتائج",
    importForm49: "فارم-49 درآمد کریں",
    importedTitle: "درآمد شدہ فارم-49 نتائج",
    importedNote: "سرکاری درآمد شدہ اعداد۔ یہ پارٹی کی لائیو رپورٹ سے الگ رہتے ہیں۔",
    loading: "مجاز نتائج لوڈ ہو رہے ہیں…",
    retry: "دوبارہ کوشش کریں",
    election: "الیکشن",
    assembly: "اسمبلی",
    province: "صوبہ",
    standing: "صورتِ حال",
    search: "حلقہ یا امیدوار",
    allElections: "تمام الیکشن",
    allAssemblies: "تمام اسمبلیاں",
    allProvinces: "تمام صوبے",
    allStandings: "تمام صورتیں",
    ahead: "آگے",
    behind: "پیچھے",
    equal: "برابر",
    waiting: "انتظار",
    disputed: "متنازع",
    incomplete: "نامکمل",
    constituency: "حلقہ",
    candidate: "امیدوار",
    votes: "پارٹی کے رپورٹ شدہ ووٹ",
    rank: "درجہ",
    margin: "ووٹ کا فرق",
    progress: "رپورٹنگ پیش رفت",
    details: "تفصیل",
    viewDetails: "تفصیل دیکھیں",
    emptyTitle: "کوئی مماثل نتیجہ نہیں",
    emptyBody: "پارٹی کے رپورٹ شدہ حلقہ نتائج یہاں نظر آئیں گے۔",
    previous: "پچھلا",
    next: "اگلا",
    page: "صفحہ",
    of: "از",
    stations: "اسٹیشن",
  },
} as const;

type ContestRow = ComparisonRow & {
  election: string;
  electionId: string;
  constituency: string;
  ownVotes: number | null;
  highestOpponentVotes: number | null;
  reportingProgress: number | null;
  coverageLabel?: string;
  lastUpdated: string | null;
};

type ResultRow = {
  contestId: string;
  election: string;
  electionId: string;
  electionStatus: string;
  electionDate: string;
  electionTypeId: string;
  electionTypeName: string;
  province: string;
  constituencyCode: string;
  constituencyName: string;
  candidateName: string;
  votes: number | null;
  rank: string;
  margin: number | null;
  stationsReported: number;
  totalStations: number;
  reportingProgress: number | null;
  coverageLabel: string;
  status: string;
  tileStanding: string | null;
};

type Form49Row = {
  id: string;
  candidateName: string;
  validVotes: number;
  position: number | null;
  status: string;
  election: { title: string };
  constituency: { code: string; name: string };
  organization: { code: string };
};

type ResultsMemory = {
  search?: string;
  status?: string;
  election?: string;
  assembly?: string;
  province?: string;
};

const PAGE_SIZE = 12;
const MEMORY_KEY = "ec-party-results";

function readMemory(): ResultsMemory {
  try {
    return JSON.parse(sessionStorage.getItem(MEMORY_KEY) || "{}") as ResultsMemory;
  } catch {
    return {};
  }
}

function writeMemory(next: ResultsMemory) {
  sessionStorage.setItem(MEMORY_KEY, JSON.stringify(next));
}

function constituencyParts(value?: string) {
  const parts = (value || "").split("·").map((part) => part.trim()).filter(Boolean);
  return { code: parts[0] || "—", name: parts[1] || "" };
}

function standingLabel(status: string, tileStanding?: string | null) {
  if (tileStanding === "disputed" || status.toLowerCase().includes("disputed")) return "Disputed";
  if (tileStanding === "ahead") return "Ahead";
  if (tileStanding === "behind") return "Behind";
  if (tileStanding === "tied") return "Equal";
  if (tileStanding === "waiting" || status.startsWith("Pending")) return "Waiting";
  if (status.startsWith("Incomplete")) return "Incomplete";
  return standingDisplayLabel(status);
}

function standingTile(label: string) {
  if (label === "Ahead") return PERFORMANCE_TILE.ahead;
  if (label === "Behind") return PERFORMANCE_TILE.behind;
  if (label === "Equal") return PERFORMANCE_TILE.tied;
  if (label === "Disputed") return PERFORMANCE_TILE.disputed;
  return PERFORMANCE_TILE.waiting;
}

function StandingBadge({ label, language }: { label: string; language: "EN" | "UR" }) {
  const tile = standingTile(label);
  return (
    <span className="role-results-standing" style={{ background: tile.color, color: tile.ink }}>
      {standingText(label, language)}
    </span>
  );
}

function standingText(label: string, language: "EN" | "UR") {
  const text = TEXT[language];
  if (label === "Ahead") return text.ahead;
  if (label === "Behind") return text.behind;
  if (label === "Equal") return text.equal;
  if (label === "Waiting") return text.waiting;
  if (label === "Disputed") return text.disputed;
  if (label === "Incomplete") return text.incomplete;
  return label;
}

function signed(value: number | null) {
  if (value === null || value === undefined) return "—";
  const formatted = Math.abs(value).toLocaleString("en-US");
  if (value > 0) return `+${formatted}`;
  if (value < 0) return `−${formatted}`;
  return formatted;
}

function marginColor(label: string) {
  if (label === "Equal") return "var(--standing-card-equal-ink)";
  if (label === "Waiting" || label === "Incomplete") return "var(--standing-card-waiting-ink)";
  return standingTile(label).color;
}

function progressCount(reported: number, total: number, stations: string) {
  if (!total) return "N/A";
  return `${reported} / ${total} ${stations}`;
}

function progressRatio(reported: number, total: number) {
  if (!total) return 0;
  return Math.max(0, Math.min(1, reported / total));
}

function ProgressCell({ reported, total, stations }: { reported: number; total: number; stations: string }) {
  if (!total) return <span className="role-results-progress is-empty">N/A</span>;
  return (
    <div className="role-results-progress">
      <span className="role-results-progress-copy">
        <strong>{reportingCoverageLabel(reported, total)}</strong>
        <small>{progressCount(reported, total, stations)}</small>
      </span>
      <i className="role-results-progress-track" aria-hidden="true">
        <b style={{ width: `${progressRatio(reported, total) * 100}%` }} />
      </i>
    </div>
  );
}

function votesLabel(value: number | null) {
  return value === null || value === undefined ? "—" : value.toLocaleString("en-US");
}

function mergeRows(comparison: ContestRow[], party: PartyRow[]): ResultRow[] {
  const partyById = new Map(party.map((row) => [row.contestId, row]));
  return comparison
    .map((row) => {
      const extra = partyById.get(row.contestId);
      const parsed = constituencyParts(row.constituency);
      return {
        contestId: row.contestId,
        election: row.election,
        electionId: row.electionId,
        electionStatus: extra?.electionStatus || row.electionStatus || "",
        electionDate: extra?.electionDate || row.electionDate || "",
        electionTypeId: extra?.electionTypeId || row.electionTypeId || extra?.electionTypeName || row.electionTypeName || "unknown",
        electionTypeName: extra?.electionTypeName || row.electionTypeName || "",
        province: extra?.province || "",
        constituencyCode: extra?.constituencyCode || parsed.code,
        constituencyName: extra?.constituencyName || parsed.name,
        candidateName: extra?.candidateName || row.ownCandidate || "—",
        votes: extra?.reportedVotes ?? extra?.ownVotes ?? row.ownVotes ?? null,
        rank: extra?.tileRank || "—",
        margin: extra?.margin ?? row.voteDifference ?? null,
        stationsReported: extra?.stationsReported ?? row.stationsReported ?? 0,
        totalStations: extra?.totalStations ?? row.totalStations ?? 0,
        reportingProgress: row.reportingProgress ?? extra?.stationsReported ?? null,
        coverageLabel: row.coverageLabel || "Registered Stations Reporting",
        status: row.status || "Pending",
        tileStanding: extra?.tileStanding || null,
      };
    })
    .sort((left, right) => stationSort(left.constituencyCode, right.constituencyCode));
}

export function RoleResults() {
  const { language } = useShell();
  const text = TEXT[language];
  const memory = readMemory();
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState(memory.search || "");
  const [status, setStatus] = useState(memory.status || "all");
  const [election, setElection] = useState(memory.election || "");
  const [assembly, setAssembly] = useState(memory.assembly || "all");
  const [province, setProvince] = useState(memory.province || "all");
  const [page, setPage] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [form49, setForm49] = useState<Form49Row[]>([]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const epoch = useRef(0);
  const contestKey = rows.map((row) => row.contestId).join(",");

  useEffect(() => {
    writeMemory({ search, status, election, assembly, province });
  }, [search, status, election, assembly, province]);

  useEffect(() => {
    let live = true;
    const token = ++epoch.current;
    const load = async () => {
      setLoading(true);
      try {
        const [comparison, party, imported] = await Promise.all([
          api.get("/results/comparison/constituencies"),
          api.get("/results/party-reported/party").catch(() => ({ rows: [] })),
          api.get("/imports/results"),
        ]);
        if (!live || token !== epoch.current) return;
        const partyRows = party && typeof party === "object" && Array.isArray((party as { rows?: unknown }).rows)
          ? readDashboardRows<PartyRow>(party)
          : [];
        setRows(mergeRows(readDashboardRows<ContestRow>(comparison), partyRows));
        setForm49(Array.isArray(imported) ? imported : []);
        setError("");
      } catch (err) {
        if (!live || token !== epoch.current) return;
        setError(err instanceof Error ? err.message : "Results could not be loaded.");
      } finally {
        if (live && token === epoch.current) setLoading(false);
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, [reloadKey]);

  useEffect(() => {
    return watchContests(() => rowsRef.current.map((row) => row.contestId), () => {
      const token = ++epoch.current;
      return Promise.all([
        api.get("/results/comparison/constituencies"),
        api.get("/results/party-reported/party").catch(() => ({ rows: [] })),
      ]).then(([comparison, party]) => {
        if (token !== epoch.current) return;
        const partyRows = party && typeof party === "object" && Array.isArray((party as { rows?: unknown }).rows)
          ? readDashboardRows<PartyRow>(party)
          : [];
        setRows(mergeRows(readDashboardRows<ContestRow>(comparison), partyRows));
      }).catch(() => undefined);
    });
  }, []);

  useEffect(() => {
    alignLiveSubscriptions();
  }, [contestKey]);

  useEffect(() => {
    setPage(0);
  }, [search, status, election, assembly, province]);

  const elections = useMemo(() => {
    const map = new Map<string, { id: string; title: string; status: string; date: string }>();
    for (const row of rows) {
      if (!row.electionId) continue;
      const current = map.get(row.electionId);
      if (!current) {
        map.set(row.electionId, { id: row.electionId, title: row.election, status: row.electionStatus, date: row.electionDate });
        continue;
      }
      if (!current.status && row.electionStatus) current.status = row.electionStatus;
      if (!current.date && row.electionDate) current.date = row.electionDate;
    }
    return [...map.values()].sort((left, right) => left.title.localeCompare(right.title));
  }, [rows]);
  const electionActive = loading ? (election || "all") : resolvePartyOverviewElection(election, elections);
  useEffect(() => {
    if (loading) return;
    const chosen = resolvePartyOverviewElection(election, elections);
    if (chosen !== election) setElection(chosen);
  }, [election, elections, loading]);
  const assemblies = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) {
      if (electionActive !== "all" && row.electionId !== electionActive) continue;
      if (row.electionTypeId) map.set(row.electionTypeId, row.electionTypeName || "Assembly");
    }
    return [...map.entries()].sort((left, right) => left[1].localeCompare(right[1]));
  }, [rows, electionActive]);
  const provinces = useMemo(() => {
    const names = new Set<string>();
    for (const row of rows) {
      if (electionActive !== "all" && row.electionId !== electionActive) continue;
      if (assembly !== "all" && row.electionTypeId !== assembly) continue;
      if (row.province) names.add(row.province);
    }
    return [...names].sort((left, right) => left.localeCompare(right));
  }, [rows, electionActive, assembly]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (electionActive !== "all" && row.electionId !== electionActive) return false;
      if (assembly !== "all" && row.electionTypeId !== assembly) return false;
      if (province !== "all" && row.province !== province) return false;
      if (status !== "all" && standingLabel(row.status, row.tileStanding) !== status) return false;
      if (!query) return true;
      return `${row.constituencyCode} ${row.constituencyName} ${row.candidateName} ${row.election}`.toLowerCase().includes(query);
    });
  }, [rows, search, status, electionActive, assembly, province]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  return (
    <section className="role-results" dir={language === "UR" ? "rtl" : "ltr"}>
      <header className="role-results-head">
        <h1>{text.title}</h1>
        <BulkImportButton
          module="results"
          buttonLabel={text.importForm49}
          title={text.importForm49}
          onImported={() => setReloadKey((current) => current + 1)}
        />
      </header>
      {form49.length ? (
        <div className="role-results-form49">
          <h2>{text.importedTitle}</h2>
          <p>{text.importedNote}</p>
          <div className="sa-table-wrap">
            <table className="sa-table">
              <thead>
                <tr>
                  <th>Election</th>
                  <th>Constituency</th>
                  <th>Candidate</th>
                  <th>Party</th>
                  <th>Valid votes</th>
                  <th>Position</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {form49.map((row) => (
                  <tr key={row.id}>
                    <td>{row.election.title}</td>
                    <td>{row.constituency.code} · {row.constituency.name}</td>
                    <td>{row.candidateName}</td>
                    <td>{row.organization.code}</td>
                    <td>{row.validVotes.toLocaleString("en-US")}</td>
                    <td>{row.position ?? "—"}</td>
                    <td>{row.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      {loading ? <p className="role-results-status" role="status">{text.loading}</p> : null}
      {error ? (
        <div className="role-results-status is-error" role="alert">
          <p>{error}</p>
          <button type="button" className="button secondary" onClick={() => setReloadKey((current) => current + 1)}>{text.retry}</button>
        </div>
      ) : null}
      {!loading && !error ? (
        <>
          <div className="role-results-filters">
            <label>
              <span>{text.election}</span>
              <select aria-label={text.election} value={electionActive} onChange={(event) => setElection(event.target.value)}>
                <option value="all">{text.allElections}</option>
                {elections.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}
              </select>
            </label>
            <label>
              <span>{text.assembly}</span>
              <select aria-label={text.assembly} value={assembly} onChange={(event) => setAssembly(event.target.value)}>
                <option value="all">{text.allAssemblies}</option>
                {assemblies.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <label>
              <span>{text.province}</span>
              <select aria-label={text.province} value={province} onChange={(event) => setProvince(event.target.value)}>
                <option value="all">{text.allProvinces}</option>
                {provinces.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
            <label>
              <span>{text.standing}</span>
              <select aria-label={text.standing} value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="all">{text.allStandings}</option>
                <option value="Ahead">{text.ahead}</option>
                <option value="Behind">{text.behind}</option>
                <option value="Equal">{text.equal}</option>
                <option value="Waiting">{text.waiting}</option>
                <option value="Disputed">{text.disputed}</option>
                <option value="Incomplete">{text.incomplete}</option>
              </select>
            </label>
            <label className="role-results-search">
              <span>{text.search}</span>
              <input aria-label={text.search} placeholder={text.search} value={search} onChange={(event) => setSearch(event.target.value)} />
            </label>
          </div>
          {!visible.length ? <EmptyState title={text.emptyTitle} body={text.emptyBody} /> : (
            <>
              <div className="sa-table-wrap role-results-table">
                <table className="sa-table">
                  <colgroup>
                    <col className="role-results-col-constituency" />
                    <col className="role-results-col-candidate" />
                    <col className="role-results-col-votes" />
                    <col className="role-results-col-rank" />
                    <col className="role-results-col-margin" />
                    <col className="role-results-col-progress" />
                    <col className="role-results-col-standing" />
                    <col className="role-results-col-details" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>{text.constituency}</th>
                      <th>{text.candidate}</th>
                      <th className="is-numeric role-results-votes">{text.votes}</th>
                      <th>{text.rank}</th>
                      <th className="is-numeric">{text.margin}</th>
                      <th>{text.progress}</th>
                      <th>{text.standing}</th>
                      <th>{text.details}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((row) => {
                      const standing = standingLabel(row.status, row.tileStanding);
                      return (
                      <tr key={row.contestId}>
                        <td>
                          <strong>{row.constituencyCode}</strong>
                          {row.constituencyName ? <small className="role-results-coverage">{row.constituencyName}</small> : null}
                        </td>
                        <td className="role-results-candidate">{row.candidateName}</td>
                        <td className="is-numeric role-results-votes">{votesLabel(row.votes)}</td>
                        <td>{row.rank}</td>
                        <td className="is-numeric role-results-margin" style={{ color: marginColor(standing) }}>{signed(row.margin)}</td>
                        <td>
                          <ProgressCell reported={row.stationsReported} total={row.totalStations} stations={text.stations} />
                        </td>
                        <td><StandingBadge label={standing} language={language} /></td>
                        <td>
                          <Link className="role-results-detail" to={`/party-admin/dashboard/contests/${row.contestId}`}>{text.viewDetails}</Link>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="role-results-cards">
                {visible.map((row) => {
                  const standing = standingLabel(row.status, row.tileStanding);
                  return (
                  <article key={row.contestId} className="role-results-card">
                    <header>
                      <strong>{row.constituencyCode}</strong>
                      <StandingBadge label={standing} language={language} />
                    </header>
                    <p className="role-results-candidate">{row.candidateName}</p>
                    {row.constituencyName ? <small>{row.constituencyName}</small> : null}
                    <dl>
                      <div><dt>{text.votes}</dt><dd>{votesLabel(row.votes)}</dd></div>
                      <div><dt>{text.rank}</dt><dd>{row.rank}</dd></div>
                      <div><dt>{text.margin}</dt><dd className="role-results-margin" style={{ color: marginColor(standing) }}>{signed(row.margin)}</dd></div>
                      <div><dt>{text.progress}</dt><dd><ProgressCell reported={row.stationsReported} total={row.totalStations} stations={text.stations} /></dd></div>
                    </dl>
                    <Link className="role-results-detail" to={`/party-admin/dashboard/contests/${row.contestId}`}>{text.viewDetails}</Link>
                  </article>
                  );
                })}
              </div>
            </>
          )}
          <div className="role-results-pager">
            <button type="button" className="button secondary" disabled={page === 0} onClick={() => setPage((current) => current - 1)}>{text.previous}</button>
            <span>{text.page} {page + 1} {text.of} {pages}</span>
            <button type="button" className="button secondary" disabled={page + 1 >= pages} onClick={() => setPage((current) => current + 1)}>{text.next}</button>
          </div>
        </>
      ) : null}
    </section>
  );
}
