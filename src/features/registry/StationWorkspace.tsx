import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { watchContests } from "../../shared/live/liveResults";
import { Link } from "react-router-dom";
import { AddStationForm } from "./AddStationForm";
import { api, authStorage } from "../../shared/api/api";
import { readNamedRecordArray, readRecordArray, UNEXPECTED_LIST_RESPONSE } from "../../shared/api/readArrayResponse";
import { compareStationNumbers, filterStations, stationReportingProgress } from "./stationFilters";
import type { StationContestOption } from "./stationFormOptions";
import { numericStationFields as numeric, stationCapacityProblemFor, stationEditData } from "./stationEditForm";
import { EmptyState, SetupPager } from "../../shared/components/ui";
import { BulkImportButton } from "../imports/BulkImportDialog";
import { useShell } from "../../app/layout/shellContext";
import { useCandidateContest } from "../candidate/candidateContest";
import { stationText } from "./stationLabels";
import { fill, provinceLabel, sharedText } from "../../shared/language/sharedLabels";
import { pageDir } from "../../shared/language/uiText";
import type { Language } from "../../shared/language/language";
import { useDialogFocus } from "../../shared/a11y/useDialogFocus";
type Context = StationContestOption & { contestTitle: string };
type Agent = { id: string; fullName: string; email: string };
type Link = { id: string; userId: string; user: Agent };
type Station = {
  id: string;
  stationNumber: string;
  name: string;
  province: string;
  district: string;
  area: string;
  fullAddress: string;
  tehsil: string | null;
  latitude: number | null;
  longitude: number | null;
  registeredVoters: number;
  maleVoters?: number;
  femaleVoters?: number;
  genderType?: string | null;
  assignments: Link[];
};
type Preview = {
  id: string;
  valid: boolean;
  rows: { number: number; data: Partial<Station> & { agentEmail?: string; agentPhone?: string }; errors: string[] }[];
};
type History = {
  id: string;
  filename: string;
  action: string;
  rowCount: number;
  createdAt: string;
  errors: { number: number; errors: string[] }[];
};
function stationFields(language: Language) {
  const text = stationText(language);
  return {
    stationNumber: text.stationNumber,
    name: text.stationName,
    province: text.province,
    district: text.district,
    tehsil: text.tehsil,
    area: text.area,
    fullAddress: text.fullAddress,
    latitude: text.latitude,
    longitude: text.longitude,
    registeredVoters: text.registeredVoters,
  };
}
function useStationLanguage(): Language {
  const { language } = useShell();
  return language;
}
const optional = ["tehsil", ...numeric];

function readContestList(payload: unknown): Context[] {
  const rows = readRecordArray<Context>(payload);
  if (rows.some((row) => typeof row.id !== "string" || !row.constituency?.election?.id || !row.constituency.id)) {
    throw new Error(UNEXPECTED_LIST_RESPONSE);
  }
  return rows;
}

function readStationRows(payload: unknown): Station[] {
  const rows = readNamedRecordArray<Station>(payload, "stations");
  if (rows.some((row) => typeof row.id !== "string" || !Array.isArray(row.assignments))) {
    throw new Error(UNEXPECTED_LIST_RESPONSE);
  }
  return rows;
}

function readAgentRows(payload: unknown): Agent[] {
  const rows = readNamedRecordArray<Agent>(payload, "agents");
  if (rows.some((row) => typeof row.id !== "string")) {
    throw new Error(UNEXPECTED_LIST_RESPONSE);
  }
  return rows;
}

export function StationWorkspace({
  stationMode,
  selectedStationId,
}: {
  stationMode?: string;
  selectedStationId?: string;
}) {
  const user = authStorage.getUser();
  const isCandidate = user?.role === "CANDIDATE";
  const language = useStationLanguage();
  const text = stationText(language);
  const candidateContest = useCandidateContest();
  const [contexts, setContexts] = useState<Context[]>([]),
    [id, select] = useState(""),
    [error, setError] = useState(""),
    [resolvedWorkspace, setResolvedWorkspace] = useState<{ contestId: string; data: unknown } | null>(null);
  useEffect(() => {
    if (isCandidate) return undefined;
    let live = true;
    api
      .get("/polling/contests")
      .then((payload) => {
        if (!live) return;
        const rows = readContestList(payload);
        setContexts(rows);
        const assigned = user?.candidateProfile?.assignedContestId;
        select((assigned && rows.some((row) => row.id === assigned) ? assigned : rows[0]?.id) || "");
        if (!rows.length) setError(text.noContests);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [isCandidate, user?.candidateProfile?.assignedContestId]);
  useEffect(() => {
    if (!isCandidate || !candidateContest?.ready) return;
    if (candidateContest.error) {
      setContexts([]);
      setError(candidateContest.error);
      return;
    }
    try {
      const rows = readContestList(candidateContest.contests);
      setContexts(rows);
      setError(rows.length ? "" : text.noContests);
    } catch (err) {
      setContexts([]);
      setError(err instanceof Error ? err.message : text.loadFailed);
    }
  }, [candidateContest?.contests, candidateContest?.error, candidateContest?.ready, isCandidate, text.loadFailed, text.noContests]);
  useEffect(() => {
    if (!isCandidate || !selectedStationId || !contexts.length) return undefined;
    let live = true;
    setResolvedWorkspace(null);
    void (async () => {
      for (const contest of contexts) {
        const data = await api.get(`/polling/contests/${contest.id}`);
        if (!live) return;
        if (readStationRows(data).some((row) => row.id === selectedStationId)) {
          setResolvedWorkspace({ contestId: contest.id, data });
          select(contest.id);
          return;
        }
      }
      if (live) select("");
    })().catch(() => {
      if (live) select("");
    });
    return () => {
      live = false;
    };
  }, [contexts, isCandidate, selectedStationId]);
  const active = contexts.find((c) => c.id === id);
  const setup = user?.role === "SUPER_ADMIN";
  const electionChoices = [...new Map(contexts.map((row) => {
    const names = (row.constituency.election.typeSelections || [])
      .map((selection) => selection.electionType.name)
      .filter((name) => !["general election", "by-election", "by-election (zimni intikhab)", "local government election"].includes(name.trim().toLowerCase()))
      .join(", ");
    return [row.constituency.election.id, names ? `${row.constituency.election.title} · ${names}` : row.constituency.election.title];
  })).entries()];
  const seatChoices = contexts.filter((row) => row.constituency.election.id === active?.constituency.election.id);
  const uniqueSeats = [...new Map(seatChoices.map((row) => [row.constituency.id, row])).values()];
  const contestChoices = contexts.filter((row) => row.constituency.id === active?.constituency.id);
  const activeElectionLabel =
    electionChoices.find(([electionId]) => electionId === active?.constituency.election.id)?.[1] || text.election;
  const activeSeatLabel = active
    ? `${active.constituency.code} · ${active.constituency.name}${active.constituency.electionType?.name ? ` · ${active.constituency.electionType.name}` : ""}`
    : text.constituency;
  if (isCandidate) {
    return (
      <div className="station-workspace candidate-stations" dir={pageDir(language)}>
        {!selectedStationId ? (
          <div className="ops-page-title">
            <div>
              <h1>{text.title}</h1>
            </div>
          </div>
        ) : null}
        {error ? <p role="status">{error}</p> : null}
        {candidateContest?.error ? (
          <button
            type="button"
            className="button secondary"
            onClick={() => candidateContest.retry()}
            disabled={!candidateContest.ready}
          >
            {sharedText(language).tryAgain}
          </button>
        ) : null}
        {!candidateContest?.ready ? (
          <p role="status">{text.loading}</p>
        ) : selectedStationId ? (
          id && active ? (
            <StationPanel
              key={id}
              context={active}
              contests={contexts}
              onSelect={select}
              stationMode={stationMode}
              selectedStationId={selectedStationId}
              initialWorkspace={resolvedWorkspace?.contestId === id ? resolvedWorkspace.data : undefined}
            />
          ) : (
            <p role="status">{contexts.length ? text.loading : error || text.notAssigned}</p>
          )
        ) : (
          <CandidateStationBoard contexts={contexts} />
        )}
      </div>
    );
  }
  return (
    <div className={`station-workspace ${isCandidate ? "candidate-stations" : ""}${user?.role === "PARTY_ADMIN" || user?.role === "SUPER_ADMIN" ? " party-stations" : ""}`} dir={pageDir(language)}>
      {!setup && !(isCandidate && selectedStationId) ? <div className="ops-page-title">
        <div>
          <h1>{text.title}</h1>
          {user?.role === "PARTY_ADMIN" ? (
            <p>{text.partySubtitle}</p>
          ) : null}
        </div>
      </div> : null}
      {!setup && !isCandidate && user?.role !== "PARTY_ADMIN" ? (
      <div className="ops-context-bar">
        <label>
          {text.electionConstituencyContest}{" "}
          <select value={id} onChange={(e) => select(e.target.value)}>
            {contexts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.constituency.election.title} · {c.constituency.code}{c.constituency.electionType?.name ? ` · ${c.constituency.electionType.name}` : ""} · {c.contestTitle}
              </option>
            ))}
          </select>
        </label>
      </div>
      ) : null}
      {error && <p role="status">{error}</p>}
      {id && (
        <StationPanel
          key={id}
          context={contexts.find((c) => c.id === id)!}
          contests={contexts}
          onSelect={select}
          stationMode={stationMode}
          selectedStationId={selectedStationId}
          toolbar={setup || user?.role === "PARTY_ADMIN" ? (
        <>
          <select
            aria-label={text.election}
            title={activeElectionLabel}
            value={active?.constituency.election.id || ""}
            onChange={(event) => {
              const match = contexts.find((row) => row.constituency.election.id === event.target.value);
              if (match) select(match.id);
            }}
          >
            {electionChoices.map(([electionId, title]) => (
              <option key={electionId} value={electionId} title={title}>{title}</option>
            ))}
          </select>
          <select
            aria-label={text.constituency}
            title={activeSeatLabel}
            value={active?.constituency.id || ""}
            onChange={(event) => {
              const match = contexts.find(
                (row) => row.constituency.id === event.target.value && row.constituency.election.id === active?.constituency.election.id,
              );
              if (match) select(match.id);
            }}
          >
            {uniqueSeats.map((row) => {
              const label = `${row.constituency.code} · ${row.constituency.name}${row.constituency.electionType?.name ? ` · ${row.constituency.electionType.name}` : ""}`;
              return (
                <option key={row.constituency.id} value={row.constituency.id} title={label}>
                  {label}
                </option>
              );
            })}
          </select>
          {contestChoices.length > 1 ? (
            <select aria-label={text.contest} title={text.contest} value={id} onChange={(event) => select(event.target.value)}>
              {contestChoices.map((row, index) => (
                <option key={row.id} value={row.id}>{fill(text.contestN, { n: index + 1 })}</option>
              ))}
            </select>
          ) : null}
        </>
      ) : null} />
      )}
    </div>
  );
}
type CandidateStationRow = Station & {
  contestId: string;
  electionId: string;
  electionTitle: string;
  halqa: string;
  reportingStatus: "reported" | "pending";
  votes: number | null;
  photoStatus: string;
};

function StationSummary({
  stations,
  variant = "default",
  coverage = "all",
  onCoverage,
}: {
  stations: { assignments: { id: string }[] }[];
  variant?: "default" | "party" | "candidate";
  coverage?: "all" | "assigned" | "unassigned";
  onCoverage?: (value: "all" | "assigned" | "unassigned") => void;
}) {
  const language = useStationLanguage();
  const text = stationText(language);
  const total = stations.length;
  const assignedStations = stations.filter((row) => row.assignments.length > 0).length;
  const unassignedStations = stations.filter((row) => row.assignments.length === 0).length;
  const activeAssignments = stations.reduce((count, row) => count + row.assignments.length, 0);
  const cards = [
    { value: total, label: text.total, filter: "all" },
    { value: assignedStations, label: text.assigned, filter: "assigned" }, // Assigned Stations
    { value: unassignedStations, label: text.unassigned, filter: "unassigned" },
    { value: activeAssignments, label: text.active, filter: "assigned" },
  ] as const;
  const summaryClass =
    variant === "party" ? "party-station-stats" : variant === "candidate" ? "candidate-station-stats" : "station-summary";
  return (
    <div className={summaryClass}>
      {cards.map(({ value, label, filter }) => {
        const attention = (variant === "party" || variant === "candidate") && label === text.unassigned && value > 0;
        const selected = Boolean(onCoverage) && coverage === filter && label !== text.active;
        const className = [attention ? "is-attention" : "", selected ? "is-selected" : ""].filter(Boolean).join(" ") || undefined;
        if (!onCoverage) {
          return (
            <article key={label} className={className}>
              <span>{label}</span>
              <strong>{value}</strong>
            </article>
          );
        }
        return (
          <button
            key={label}
            type="button"
            className={className}
            aria-pressed={selected}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onCoverage(coverage === filter && filter !== "all" ? "all" : filter);
            }}
          >
            <span>{label}</span>
            <strong>{value}</strong>
          </button>
        );
      })}
    </div>
  );
}

function halqaLabel(row: Context) {
  const typeName = row.constituency.electionType?.name;
  return [row.constituency.code, row.constituency.name, typeName].filter(Boolean).join(" · ");
}

function CandidateStationBoard({ contexts }: { contexts: Context[] }) {
  const language = useStationLanguage();
  const text = stationText(language);
  const [rows, setRows] = useState<CandidateStationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [electionId, setElectionId] = useState("all");
  const [contestId, setContestId] = useState("all");
  const [query, setQuery] = useState("");
  const [reporting, setReporting] = useState<"all" | "reported" | "pending">("all");
  const [coverage, setCoverage] = useState<"all" | "assigned" | "unassigned">("all");
  const [page, setPage] = useState(1);
  const contestKey = contexts.map((row) => row.id).join(",");

  useEffect(() => {
    let live = true;
    let epoch = 0;
    const load = (silent = false) => {
      const token = ++epoch;
      if (!contexts.length) {
        setRows([]);
        setLoading(false);
        return undefined;
      }
      if (!silent) setLoading(true);
      return Promise.all(
        contexts.map(async (contest) => {
          const [roster, reported] = await Promise.all([
            api.get(`/polling/contests/${contest.id}`),
            api.get(`/results/party-reported/contests/${contest.id}/stations`).catch(() => ({ stations: [] })),
          ]);
          const reports = new Map(
            readNamedRecordArray<{ pollingStationId: string; votes?: number | null; reportingStatus?: string; form45EvidenceStatus?: string; photoStatus?: string }>(
              reported,
              "stations",
            ).map((row) => [row.pollingStationId, row]),
          );
          return readStationRows(roster).map((station) => {
            const report = reports.get(station.id);
            return {
              ...station,
              contestId: contest.id,
              electionId: contest.constituency.election.id,
              electionTitle: contest.constituency.election.title,
              halqa: halqaLabel(contest),
              reportingStatus: report?.reportingStatus === "reported" ? ("reported" as const) : ("pending" as const),
              votes: report && report.votes !== undefined ? report.votes : null,
              photoStatus: report?.form45EvidenceStatus || report?.photoStatus || "Photo Pending",
            };
          });
        }),
      )
        .then((groups) => {
          if (!live || token !== epoch) return;
          setRows(groups.flat());
          setError("");
        })
        .catch((err: unknown) => {
          if (!live || token !== epoch || silent) return;
          setError(err instanceof Error ? err.message : text.loadFailed);
        })
        .finally(() => {
          if (live && token === epoch) setLoading(false);
        });
    };
    void load();
    const stop = watchContests(() => contexts.map((row) => row.id), () => load(true));
    return () => {
      live = false;
      stop();
    };
  }, [contestKey, contexts]);

  const elections = [...new Map(contexts.map((row) => [row.constituency.election.id, row.constituency.election.title])).entries()];
  const halqas = contexts.filter((row) => electionId === "all" || row.constituency.election.id === electionId);
  const scoped = rows.filter((row) => {
    if (electionId !== "all" && row.electionId !== electionId) return false;
    if (contestId !== "all" && row.contestId !== contestId) return false;
    return true;
  });
  const filtered = filterStations(scoped, query, reporting, coverage).sort((left, right) => compareStationNumbers(left.stationNumber, right.stationNumber));
  const pageSize = 20;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <div className="candidate-station-page">
      <StationSummary
        stations={scoped}
        variant="candidate"
        coverage={coverage}
        onCoverage={(value) => {
          setCoverage(value);
          setPage(1);
        }}
      />
      <section className="candidate-station-panel">
      <div className="candidate-station-filters">
        <select
          aria-label={text.election}
          value={electionId}
          onChange={(event) => {
            setElectionId(event.target.value);
            setContestId("all");
            setPage(1);
          }}
        >
          <option value="all">{text.allElections}</option>
          {elections.map(([id, title]) => (
            <option key={id} value={id}>{title}</option>
          ))}
        </select>
        <select
          aria-label={text.constituency}
          value={halqas.some((row) => row.id === contestId) ? contestId : "all"}
          onChange={(event) => {
            setContestId(event.target.value);
            setPage(1);
          }}
        >
          <option value="all">{text.allHalqas}</option>
          {halqas.map((row) => (
            <option key={row.id} value={row.id}>{halqaLabel(row)}</option>
          ))}
        </select>
        <input
          aria-label={text.search}
          placeholder={text.searchPlaceholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(1);
          }}
        />
        <select aria-label={text.reporting} value={reporting} onChange={(event) => { setReporting(event.target.value as typeof reporting); setPage(1); }}>
          <option value="all">{text.allStations}</option>
          <option value="reported">{text.reported}</option>
          <option value="pending">{text.pending}</option>
        </select>
        <select aria-label={text.coverage} value={coverage} onChange={(event) => { setCoverage(event.target.value as typeof coverage); setPage(1); }}>
          <option value="all">{text.allAgents}</option>
          <option value="assigned">{text.assignedFilter}</option>
          <option value="unassigned">{text.unassignedFilter}</option>
        </select>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {loading ? <p role="status">{text.loading}</p> : null}
      {!loading && !error && !filtered.length ? <EmptyState title={text.noMatch} body={text.adjust} /> : null}
      {visible.length ? (
        <ul className="candidate-station-rows">
          {visible.map((row) => {
            const agentLabel = row.assignments.length ? row.assignments.map((agent) => agent.user.fullName).join(", ") : text.unassignedLabel;
            const reported = row.reportingStatus === "reported";
            const votes = reported && row.votes !== null ? row.votes : "—";
            const evidence = evidenceText(row.photoStatus, language);
            return (
              <li key={`${row.contestId}:${row.id}`} className="candidate-station-row">
                <div className="candidate-station-identity">
                  <span className="candidate-station-badge" title={row.stationNumber} dir="ltr">{row.stationNumber}</span>
                  <div className="candidate-station-copy">
                    <span className="candidate-station-name" title={row.name}>{row.name}</span>
                    <span className="candidate-station-halqa" title={row.halqa}>{row.halqa}</span>
                  </div>
                </div>
                <span
                  className={row.assignments.length ? "candidate-station-agent" : "candidate-station-agent is-empty"}
                  title={agentLabel}
                  data-label={text.agent}
                >
                  {agentLabel}
                </span>
                <span className={votes === "—" ? "candidate-station-votes is-empty" : "candidate-station-votes"} title={text.reportedVotes} data-label={text.reportedVotes} dir="ltr">
                  {votes}
                </span>
                <span className="candidate-station-status" data-label={text.reporting}>
                  <span className={reported ? "candidate-station-pill is-reported" : "candidate-station-pill"}>
                    {reported ? text.reported : text.pending}
                  </span>
                </span>
                <span className="candidate-station-evidence" title={evidence} data-label={text.form45}>{evidence}</span>
                <Link className="button secondary small candidate-station-link" to={`/candidate/stations/${row.id}`}>{text.open}</Link>
              </li>
            );
          })}
        </ul>
      ) : null}
      {!loading && filtered.length ? <SetupPager page={currentPage} pages={pages} total={filtered.length} onPage={setPage} /> : null}
    </section>
    </div>
  );
}

function PartyStationList<T extends {
  id: string;
  stationNumber: string;
  name: string;
  district: string;
  assignments: { user: { fullName: string } }[];
}>({
  stations,
  halqa,
  selectedId,
  onOpen,
}: {
  stations: T[];
  halqa: string;
  selectedId: string;
  onOpen: (station: T) => void;
}) {
  const language = useStationLanguage();
  const text = stationText(language);
  return (
    <div className="party-station-list" role="table" aria-label={text.list}>
      <div className="party-station-list-head" role="row">
        <span role="columnheader">{text.stationNumberName}</span>
        <span role="columnheader">{text.identity}</span>
        <span role="columnheader">{text.district}</span>
        <span role="columnheader">{text.assignedAgents}</span>
        <span role="columnheader">{text.actions}</span>
      </div>
      <div className="party-station-list-body" role="rowgroup">
        {stations.map((row) => {
          const agents = row.assignments.map((assignment) => assignment.user.fullName).join(", ") || text.unassignedLabel;
          return (
            <div
              key={row.id}
              role="row"
              className={selectedId === row.id ? "is-open" : undefined}
              onClick={() => onOpen(row)}
            >
              <span role="cell" className="party-station-identity">
                <span className="party-station-badge" title={row.stationNumber} dir="ltr">{row.stationNumber}</span>
                <span className="party-station-name" title={row.name}>{row.name}</span>
              </span>
              <span role="cell" className="party-station-muted" title={halqa} data-label={text.identity}>{halqa}</span>
              <span role="cell" className="party-station-muted" title={row.district || undefined} data-label={text.district}>{row.district}</span>
              <span
                role="cell"
                className={row.assignments.length ? "party-station-agent" : "party-station-agent is-empty"}
                title={agents}
                data-label={text.assignedAgents}
              >
                {agents}
              </span>
              <span role="cell" className="party-station-actions">
                <button
                  type="button"
                  className="button secondary small party-station-view"
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpen(row);
                  }}
                >
                  {text.viewDetails}
                </button>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function evidenceText(value: string | undefined, language: Language = "EN") {
  const text = stationText(language);
  if (!value || value === "Photo Pending" || value === "Form-45 Pending" || value === "Pending") return text.notAttached;
  if (value === "Photo Uploaded" || value === "Form-45 Attached" || value === "Attached" || value === "Form-45 Uploaded") return text.attached;
  return value.replace(/^Form-45\s+/i, "").replace(/^Photo\s+/i, "");
}

function StationPanel({
  context,
  contests,
  onSelect,
  stationMode,
  selectedStationId,
  toolbar,
  initialWorkspace,
}: {
  context: Context;
  contests: Context[];
  onSelect: (id: string) => void;
  stationMode?: string;
  selectedStationId?: string;
  toolbar?: ReactNode;
  initialWorkspace?: unknown;
}) {
  const language = useStationLanguage();
  const text = stationText(language);
  const fields = stationFields(language);
  const role = authStorage.getUser()?.role,
    isCandidate = role === "CANDIDATE",
    base = "/polling/contests/" + context.id;
  const writable = role !== "POLLING_AGENT" && context.constituency.election.status !== "ARCHIVED",
    stationLocked =
      context.constituency.election.status === "ARCHIVED" ||
      context.constituency.election.status === "POLLING_CONCLUDED",
    canImportStations = writable && role === "SUPER_ADMIN",
    canManageStations = role === "SUPER_ADMIN" && !stationLocked,
    canAssign = writable && role === "CANDIDATE";
  const partyView = role === "PARTY_ADMIN";
  const [stations, setStations] = useState<Station[]>([]),
    [agents, setAgents] = useState<Agent[]>([]),
    [version, reload] = useState(0);
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [mode, setMode] = useState(""),
    [station, setStation] = useState<Station | null>(null),
    [link, setLink] = useState<Link | null>(null);
  const [query, setQuery] = useState(""),
    [page, setPage] = useState(1),
    [coverage, setCoverage] = useState("all"),
    [reporting, setReporting] = useState<"all" | "reported" | "pending">("all"),
    [reports, setReports] = useState<
      Record<
        string,
        {
          votes: number | null;
          reportingStatus: "reported" | "pending";
          photoStatus: string;
          submissionStatus: string;
        }
      >
    >({}),
    [preview, setPreview] = useState<Preview | null>(null);
  const [history, setHistory] = useState<History[]>([]),
    [tokens, setTokens] = useState<{ email: string; token: string }[]>([]);
  useEffect(() => {
    let live = true;
    setLoading(true);
    if (initialWorkspace !== undefined && version === 0) {
      try {
        setStations(readStationRows(initialWorkspace));
        setAgents(readAgentRows(initialWorkspace));
        setError("");
      } catch (e) {
        setError(e instanceof Error ? e.message : text.loadFailed);
      } finally {
        setLoading(false);
      }
      return () => {
        live = false;
      };
    }
    api
      .get(base)
      .then((data) => {
        if (live) {
          setStations(readStationRows(data));
          setAgents(readAgentRows(data));
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [base, version, initialWorkspace]);
  useEffect(() => {
    if (!isCandidate) return;
    let live = true;
    api
      .get("/results/party-reported/candidate")
      .then((data) => {
        if (!live) return;
        const next: typeof reports = {};
        for (const row of Array.isArray(data?.stations) ? data.stations : []) {
          next[row.pollingStationId] = {
            votes: row.votes,
            reportingStatus: row.reportingStatus === "reported" ? "reported" : "pending",
            photoStatus: row.photoStatus || "Photo Pending",
            submissionStatus: row.submissionStatus || (row.reportingStatus === "reported" ? "Accepted" : "Pending"),
          };
        }
        setReports(next);
      })
      .catch(() => {
        if (live) setReports({});
      });
    return () => {
      live = false;
    };
  }, [isCandidate, version, context.id]);
  useEffect(() => {
    if (!stations.length && !stationMode && !selectedStationId) return;
    const row = selectedStationId ? stations.find((s) => s.id === selectedStationId) || null : null;
    if (role === "SUPER_ADMIN" && stationMode === "import") open("import");
    else if (role === "SUPER_ADMIN" && stationMode === "station") open("station", row);
    else if (row && role !== "CANDIDATE") open(role === "SUPER_ADMIN" ? "station" : "details", row);
  }, [stations, stationMode, selectedStationId, role]);
  function open(next: string, row: Station | null = null, assignment: Link | null = null) {
    setMode(next);
    setStation(row);
    setLink(assignment);
    setPreview(null);
    setError("");
    setMessage("");
    setTokens([]);
  }
  const superStationDrawer = role === "SUPER_ADMIN" && (mode === "station" || (mode === "details" && !!station));
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function saved(text: string) {
    open("");
    setMessage(text);
    reload((v) => v + 1);
  }
  async function createStation(contestId: string, data: Record<string, string | number>) {
    await run(async () => {
      await api.post(`/polling/contests/${contestId}/stations`, data);
      if (contestId !== context.id) onSelect(contestId);
      else saved(text.saved);
    });
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = new FormData(e.currentTarget);
    await run(async () => {
      if (mode === "station") {
        const data = stationEditData(input);
        const problem = stationCapacityProblemFor(data, station, stations, context, language);
        if (problem) throw new Error(problem);
        if (station) {
          await api.patch(base + "/stations/" + station.id, data);
          saved(text.saved);
        }
      } else if (mode === "assign") {
        const data = Object.fromEntries(input);
        if (link) await api.patch(base + "/assignments/" + link.id, data);
        else await api.post(base + "/assignments", data);
        saved(text.assignmentSaved);
      } else {
        const form = new FormData();
        form.set("file", input.get("file")!);
        setPreview(null);
        setPreview(
          await (await api.file(base + "/imports", { method: "POST", body: form })).json(),
        );
      }
    });
  }
  const assigned = stations.filter((s) => s.assignments.length).length;
  const listed = useMemo(
    () =>
      stations.map((s) => {
        const report = reports[s.id];
        return {
          ...s,
          reportingStatus: report?.reportingStatus || ("pending" as const),
          votes: report ? report.votes : null,
          photoStatus: report?.photoStatus || "Photo Pending",
          submissionStatus: report?.submissionStatus || "Pending",
        };
      }),
    [stations, reports],
  );
  const setup = role === "SUPER_ADMIN";
  const filtered = (isCandidate
    ? filterStations(listed, query, reporting, coverage as "all" | "assigned" | "unassigned")
    : listed.filter((s) => {
        const hasAgent = s.assignments.length > 0;
        const matchesCoverage = coverage === "assigned" ? hasAgent : coverage === "unassigned" ? !hasAgent : true;
        const matchesQuery = [s.stationNumber, s.name, s.district, s.area].join(" ").toLowerCase().includes(query.toLowerCase());
        return matchesCoverage && matchesQuery;
      })
  ).sort((left, right) => compareStationNumbers(left.stationNumber, right.stationNumber));
  const progress = stationReportingProgress(listed);
  const halqa = `${context.constituency.code} · ${context.constituency.name}`;
  const pageSize = 20;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const visible = setup || partyView ? filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize) : filtered;
  const selectedStation = isCandidate && selectedStationId ? listed.find((row) => row.id === selectedStationId) || null : null;
  const content = (
    <>
      {setup ? (
        <div className="setup-heading">
          <div>
            <h1>{text.title}</h1>
            <p>{text.setupSubtitle}</p>
          </div>
          {canManageStations ? (
            <div className="setup-actions">
              <BulkImportButton module="stations" onImported={() => reload((value) => value + 1)} />
              <button className="button primary" onClick={() => open("station")}>{text.add}</button>
            </div>
          ) : null}
        </div>
      ) : null}
      {(setup || partyView) && !error ? (
        <StationSummary
          stations={stations}
          variant="party"
          coverage={coverage as "all" | "assigned" | "unassigned"}
          onCoverage={(value) => {
            setCoverage(value);
            setPage(1);
          }}
        />
      ) : null}
      {!setup && !partyView ? (
      <div className="ops-stat-grid four">
        {(
          [
            [stations.length, text.stations],
            [assigned, text.assignedStations],
            [stations.length - assigned, text.unassignedStations],
            [stations.reduce((n, s) => n + s.assignments.length, 0), text.activeAssignments],
          ] as const
        ).map(([n, label]) => (
          <div key={label} className="ops-stat">
            <strong>{n}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>
      ) : null}
      <section className={isCandidate ? (selectedStationId ? "candidate-station-open" : "candidate-station-board") : partyView || setup ? "party-station-board" : "ops-panel"}>
        {setup || partyView ? (
          <div className="station-setup-toolbar party-station-toolbar">
            {toolbar}
            <input
              aria-label={text.searchPlaceholder}
              placeholder={text.searchPlaceholder}
              title={text.searchPlaceholder}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
            <select
              aria-label={text.coverage}
              value={coverage}
              onChange={(e) => {
                setCoverage(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">{text.allAssignment}</option>
              <option value="assigned">{text.assignedFilter}</option>
              <option value="unassigned">{text.unassignedFilter}</option>
            </select>
          </div>
        ) : null}
        {!setup && !partyView && !isCandidate ? <div className="ops-panel-head">
          <h2>{text.list}</h2>
          <div className="ops-title-actions">
            {(canImportStations || canManageStations) && !setup && (
              <>
                {canImportStations ? (
                  <>
                    <button className="button secondary" onClick={() => open("import")}>
                      {text.import}
                    </button>
                    <button
                      className="button secondary"
                      onClick={() =>
                        run(async () => {
                          open("history");
                          setHistory(await api.get(base + "/imports"));
                        })
                      }
                    >
                      {text.history}
                    </button>
                  </>
                ) : null}
                {canManageStations ? (
                  <button className="button primary" onClick={() => open("station")}>
                    {text.addStation}
                  </button>
                ) : null}
              </>
            )}
            {canAssign && (
              <button className="button secondary" onClick={() => open("assign")}>
                {text.assign}
              </button>
            )}
          </div>
        </div> : null}
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
        {tokens.map((t) => (
          <p key={t.token}>
            {t.email} · {text.invitePrivate} <code dir="ltr">{t.token}</code>
          </p>
        ))}
        {mode && !superStationDrawer && (
          <div className={mode === "details" && partyView ? "ops-panel party-station-detail" : "ops-panel"}>
            <div className="ops-panel-head">
              <h3>
                {mode === "details" && partyView && station ? (
                  <span className="party-station-detail-title">
                    <span className="party-station-badge">{station.stationNumber}</span>
                    <span>{station.name}</span>
                  </span>
                ) : (
                  {
                    station: station ? text.editStation : text.addStation,
                    assign: link ? text.reassign : text.assign,
                    import: text.import,
                    history: text.history,
                    details: station?.name,
                  }[mode]
                )}
              </h3>
              <button className="button secondary" onClick={() => open("")}>
                {text.close}
              </button>
            </div>
            {mode === "history" &&
              (!history.length ? (
                <p>{text.noImports}</p>
              ) : (
                history.map((h) => (
                  <article key={h.id + h.action}>
                    <strong>{h.filename}</strong> · {h.action} · {h.rowCount} {text.rowsWord} ·{" "}
                    {new Date(h.createdAt).toLocaleString()}
                    {h.errors.map((r) => (
                      <p key={r.number}>
                        {fill(text.rowN, { n: r.number })}: {r.errors.join(" ")}
                      </p>
                    ))}
                  </article>
                ))
              ))}
            {mode === "details" && station && partyView ? (
              <div className="party-station-detail-body">
                <div className="party-station-detail-highlights">
                  <div>
                    <span>{text.constituencyHalqa}</span>
                    <strong>{halqa}</strong>
                  </div>
                  <div>
                    <span>{text.assignedAgents}</span>
                    <strong className={station.assignments.length ? "" : "is-empty"}>
                      {station.assignments.length
                        ? station.assignments.map((assignment) => assignment.user.fullName).join(", ")
                        : text.unassignedLabel}
                    </strong>
                  </div>
                </div>
                <dl className="party-station-facts">
                  {(
                    [
                      ["stationNumber", text.stationNumber],
                      ["registeredVoters", text.registeredVoters],
                      ["province", text.provincePlain],
                      ["district", text.district],
                      ["area", text.area],
                      ["tehsil", text.tehsil],
                      ["fullAddress", text.fullAddress],
                    ] as const
                  ).map(([key, label]) => {
                    const raw = station[key];
                    const value = raw === null || raw === undefined || String(raw).trim() === "" ? "—" : key === "registeredVoters" ? Number(raw).toLocaleString("en-US") : String(raw);
                    return (
                      <div key={key} className={key === "fullAddress" ? "is-wide" : ""}>
                        <dt>{label}</dt>
                        <dd className={value === "—" ? "is-empty" : ""} dir={key === "stationNumber" || key === "registeredVoters" ? "ltr" : undefined}>{key === "province" ? provinceLabel(language, String(raw || "")) || value : value}</dd>
                      </div>
                    );
                  })}
                  {String(station.latitude || "").trim() || String(station.longitude || "").trim() ? (
                    <>
                      <div>
                        <dt>{text.latitude}</dt>
                        <dd className={station.latitude ? "" : "is-empty"}>{station.latitude || "—"}</dd>
                      </div>
                      <div>
                        <dt>{text.longitude}</dt>
                        <dd className={station.longitude ? "" : "is-empty"}>{station.longitude || "—"}</dd>
                      </div>
                    </>
                  ) : null}
                </dl>
              </div>
            ) : null}
            {mode === "details" && station && !partyView && (
              <>
                <dl>
                  {setup ? (
                    <div>
                      <dt>{text.constituencyHalqa}</dt>
                      <dd>{halqa}</dd>
                    </div>
                  ) : null}
                  {Object.entries(fields).map(([key, label]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>{String(station[key as keyof typeof fields] ?? "—")}</dd>
                    </div>
                  ))}
                  {isCandidate ? (
                    <>
                      <div>
                        <dt>{text.constituencyHalqa}</dt>
                        <dd>{halqa}</dd>
                      </div>
                      <div>
                        <dt>{text.assignedPollingAgent}</dt>
                        <dd>
                          {station.assignments.length
                            ? station.assignments.map((a) => a.user.fullName).join(", ")
                            : text.unassignedLabel}
                        </dd>
                      </div>
                      <div>
                        <dt>{text.reportedCandidateVotes}</dt>{/* Reported Candidate Votes */}
                        <dd>
                          {reports[station.id]?.reportingStatus === "reported" && reports[station.id].votes !== null
                            ? reports[station.id].votes
                            : text.pendingSubmission}
                        </dd>
                      </div>
                      <div>
                        <dt>{text.form45Evidence}</dt>
                        <dd>{evidenceText(reports[station.id]?.photoStatus, language)}</dd>
                      </div>
                    </>
                  ) : null}
                </dl>
                {role === "SUPER_ADMIN" && writable && (
                  <button className="button secondary" onClick={() => open("station", station)}>
                    {text.editReference}
                  </button>
                )}
              </>
            )}
            {["station", "assign", "import"].includes(mode) && (
              <form
                key={mode + (station?.id || "") + (link?.id || "")}
                onSubmit={save}
                className="ops-context-bar"
              >
                {mode === "station" &&
                  Object.entries(fields).map(([key, label]) => (
                    <label key={key}>
                      {label}
                      <input
                        required={!optional.includes(key)}
                        defaultValue={station?.[key as keyof typeof fields] ?? ""}
                        name={key}
                        type={numeric.includes(key) ? "number" : "text"}
                        step={key === "latitude" || key === "longitude" ? "any" : undefined}
                      />
                    </label>
                  ))}
                {mode === "assign" && (
                  <>
                    <label>
                      {text.station}
                      <select required name="stationId" defaultValue={station?.id || ""}>
                        <option value="">{text.selectStation}</option>
                        {[...stations].sort((left, right) => compareStationNumbers(left.stationNumber, right.stationNumber)).map((s) => (
                          <option value={s.id} key={s.id}>
                            {s.stationNumber} · {s.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {text.activatedAgent}
                      <select required name="userId" defaultValue={link?.userId || ""}>
                        <option value="">{text.selectAgent}</option>
                        {agents.map((a) => (
                          <option value={a.id} key={a.id}>
                            {a.fullName} · {a.email}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                {mode === "import" && (
                  <>
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() =>
                        run(async () => {
                          const url = URL.createObjectURL(
                            await (await api.file("/polling/template.xlsx")).blob(),
                          );
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = "stations.xlsx";
                          a.click();
                          setTimeout(() => URL.revokeObjectURL(url), 5000);
                        })
                      }
                    >
                      {text.downloadXlsx}
                    </button>
                    <label>
                      {text.xlsxHint}
                      <input
                        required
                        type="file"
                        name="file"
                        accept=".xlsx,.csv"
                        onChange={() => setPreview(null)}
                      />
                    </label>
                  </>
                )}
                <button disabled={busy} className="button primary">
                  {mode === "import" ? text.preview : text.save}
                </button>
              </form>
            )}
            {preview && (
              <>
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>{text.row}</th>
                      <th>{text.station}</th>
                      <th>{text.agentEmail}</th>
                      <th>{text.phone}</th>
                      <th>{text.validation}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((r) => (
                      <tr key={r.number}>
                        <td>{r.number}</td>
                        <td>
                          {r.data.stationNumber} · {r.data.name}
                        </td>
                        <td>{r.data.agentEmail || "—"}</td>
                        <td>{r.data.agentPhone || "—"}</td>
                        <td>{r.errors.join(" ") || text.ready}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button
                  disabled={busy || !preview.valid}
                  className="button primary"
                  onClick={() =>
                    run(async () => {
                      const r = await api.post(base + "/imports/" + preview.id + "/confirm");
                      saved(fill(text.imported, { count: r.count }));
                      setTokens(r.invitations);
                    })
                  }
                >
                  {text.confirmImport}
                </button>
              </>
            )}
          </div>
        )}
        {isCandidate && selectedStationId ? (
          !selectedStation ? (
            <p role="status">{loading ? text.loading : text.notContest}</p>
          ) : (
            <article className="station-sheet" aria-labelledby="candidate-station-title">
              <header className="station-sheet-head">
                <div>
                  <h1 id="candidate-station-title">{selectedStation.stationNumber}</h1>
                  <p>{selectedStation.name}</p>
                </div>
                <Link className="button secondary" to="/candidate/stations">{text.back}</Link>
              </header>
              <div className="station-sheet-status">
                {selectedStation.reportingStatus === "reported" && selectedStation.votes !== null ? (
                  <div className="station-sheet-votes">
                    <strong>{selectedStation.votes}</strong>
                    <span>{text.yourVotes}</span>
                  </div>
                ) : (
                  <p className="station-sheet-empty">{text.noReport}</p>
                )}
                <ul className="station-sheet-meta">
                  <li>
                    <span>{text.agent}</span>
                    <b>{selectedStation.assignments.length ? selectedStation.assignments.map((a) => a.user.fullName).join(", ") : text.unassignedLabel}</b>
                  </li>
                  <li>
                    <span>{text.status}</span>
                    <b>{selectedStation.reportingStatus === "reported" ? text.reported : text.pending}</b>
                  </li>
                  <li>
                    <span>{text.form45}</span>
                    <b>{evidenceText(selectedStation.photoStatus, language)}</b>
                  </li>
                  <li>
                    <span>{text.registeredVoters}</span>
                    <b>{selectedStation.registeredVoters.toLocaleString()}</b>
                  </li>
                  {selectedStation.fullAddress || selectedStation.district ? (
                    <li>
                      <span>{text.address}</span>
                      <b>{selectedStation.fullAddress || selectedStation.district}</b>
                    </li>
                  ) : null}
                </ul>
              </div>
            </article>
          )
        ) : null}
        {!setup && !partyView && !(isCandidate && selectedStationId) ? (
        <div className={isCandidate ? "candidate-station-toolbar" : "ops-panel-head"}>
          {isCandidate ? (
            <p className="candidate-station-summary">
              {progress.total} {progress.total === 1 ? text.stationWord : text.stationsWord} · {progress.reported} {text.reportedWord} · {progress.pending} {text.pendingWord}
            </p>
          ) : null}
          <div className="ops-search">
            <input
              aria-label={text.search}
              placeholder={text.searchNameNumber}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {isCandidate ? (
            <select aria-label={text.reporting} value={reporting} onChange={(e) => setReporting(e.target.value as typeof reporting)}>
              <option value="all">{text.allStations}</option>
              <option value="reported">{text.reported}</option>
              <option value="pending">{text.pending}</option>
            </select>
          ) : null}
          <select
            aria-label={text.coverage}
            value={coverage}
            onChange={(e) => setCoverage(e.target.value)}
          >
            <option value="all">{isCandidate ? text.allAgents : text.allAssignment}</option>
            <option value="assigned">{text.assignedFilter}</option>
            <option value="unassigned">{text.unassignedFilter}</option>
          </select>
        </div>
        ) : null}
        {isCandidate && selectedStationId ? null : loading ? (
          <p role="status">{text.loading}</p>
        ) : !filtered.length ? (
          error ? null : setup || partyView ? <EmptyState title={text.noMatch} body={setup ? text.adjustAdd : text.adjust} /> : <p>{text.noMatch}.</p>
        ) : isCandidate ? (
          <ul className="candidate-station-list">
            {visible.map((s) => (
              <li key={s.id}>
                <div>
                  <strong>{s.stationNumber}</strong>
                  <span>{s.name}</span>
                </div>
                <div>
                  <span>{text.agent}</span>
                  <b>{s.assignments.length ? s.assignments.map((a) => a.user.fullName).join(", ") : text.unassignedLabel}</b>
                </div>
                <div>
                  <span>{text.votes}</span>
                  <b>{s.reportingStatus === "reported" && s.votes !== null ? s.votes : "—"}</b>
                </div>
                <div>
                  <span>{text.status}</span>
                  <b>{s.reportingStatus === "reported" ? text.reported : text.pending}</b>
                </div>
                <div>
                  <span>{text.form45}</span>
                  <b>{evidenceText(s.photoStatus, language)}</b>
                </div>
                <Link className="button secondary" to={`/candidate/stations/${s.id}`}>{text.open}</Link>
              </li>
            ))}
          </ul>
        ) : partyView || setup ? (
          <>
            {coverage !== "all" ? (
              <p className="party-station-filter-note">
                {fill(text.showingStations, { count: filtered.length, coverage: coverage === "assigned" ? text.assignedFilter : text.unassignedFilter, stations: filtered.length === 1 ? text.stationWord : text.stationsWord })}
              </p>
            ) : null}
            <PartyStationList
              key={coverage}
              stations={visible}
              halqa={halqa}
              selectedId={mode === "details" && station ? station.id : ""}
              onOpen={(row) => open("details", row)}
            />
          </>
        ) : (
          <div className={setup ? "setup-table-wrap" : "ops-table-wrap sa-table-wrap"}>
            <table className={setup ? "setup-table" : "ops-table"}>
              <thead>
                <tr>
                  {setup ? (
                    <>
                      <th>{text.stationNumberCol}</th>
                      <th>{text.stationNameCol}</th>
                      <th>{text.constituencyHalqa}</th>
                      <th>{text.district}</th>
                      <th>{text.registeredVotersCol}</th>
                      <th>{text.actions}</th>
                    </>
                  ) : (
                    <>
                      <th>{text.station}</th>
                      <th>{text.district}</th>
                      <th>{text.activeAgents}</th>
                      <th>{text.actions}</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {visible.map((s) => (
                  <tr key={s.id}>
                    {setup ? (
                      <>
                        <td>{s.stationNumber}</td>
                        <td><span className="setup-clip" title={s.name}>{s.name}</span></td>
                        <td><span className="setup-clip" title={halqa}>{halqa}</span></td>
                        <td>{s.district}</td>
                        <td>{s.registeredVoters.toLocaleString()}</td>
                        <td>
                          <button className="button secondary small" onClick={() => open("details", s)}>{text.viewDetails}</button>
                        </td>
                      </>
                    ) : (
                      <>
                    <td>
                      <strong>
                        {s.stationNumber} · {s.name}
                      </strong>
                    </td>
                    <td>{s.district}</td>
                    <td>
                      {!s.assignments.length
                        ? text.unassignedLabel
                        : s.assignments.map((a) => (
                            <div key={a.id}>
                              {a.user.fullName}
                            </div>
                          ))}
                    </td>
                    <td>
                      <button className="button secondary" onClick={() => open("details", s)}>
                        {text.details}
                      </button>
                      {canAssign && (
                        <button className="button secondary" onClick={() => open("assign", s)}>
                          {text.assignShort}
                        </button>
                      )}
                    </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(setup || partyView) && !error ? <SetupPager page={currentPage} pages={pages} total={filtered.length} onPage={setPage} /> : null}
      </section>
      {superStationDrawer ? (
        <SuperStationDrawer
          mode={mode}
          station={station}
          contests={contests}
          preset={context}
          halqa={halqa}
          busy={busy}
          error={error}
          canEdit={canManageStations}
          onClose={() => open("")}
          onEdit={() => open("station", station)}
          onCreate={createStation}
          onSubmit={save}
        />
      ) : null}
    </>
  );
  return setup ? <div className="station-setup">{content}</div> : content;
}

const stationMainFields = ["stationNumber", "name", "fullAddress", "province", "district"] as const;
const stationLowerFields = ["tehsil", "area", "latitude", "longitude", "registeredVoters"] as const;
const stationOptionalFields = new Set(["tehsil", "area", "latitude", "longitude", "registeredVoters"]);

function pollingStationType(station: Station, language: Language = "EN") {
  const text = stationText(language);
  const source = (station.genderType || station.area || "").trim().toLowerCase();
  if (source === "male") return text.male;
  if (source === "female") return text.female;
  if (source === "combined") return text.combined;
  return "—";
}

function stationArea(station: Station) {
  const area = station.area.trim();
  if (!area || ["male", "female", "combined"].includes(area.toLowerCase())) return "";
  return area;
}

function stationFieldValue(station: Station, key: string) {
  const value = station[key as keyof Station];
  if (value === null || value === undefined || value === "") return "—";
  return String(value);
}

function StationField({ name, label, station }: { name: string; label: string; station: Station | null }) {
  return (
    <label>
      <span>{label}</span>
      <input
        name={name}
        required={!stationOptionalFields.has(name)}
        defaultValue={stationFieldValue(station || ({} as Station), name) === "—" ? "" : stationFieldValue(station || ({} as Station), name)}
        type={numeric.includes(name) ? "number" : "text"}
        step={name === "latitude" || name === "longitude" ? "any" : undefined}
      />
    </label>
  );
}

function SuperStationDrawer({
  mode,
  station,
  contests,
  preset,
  halqa,
  busy,
  error,
  canEdit,
  onClose,
  onEdit,
  onCreate,
  onSubmit,
}: {
  mode: string;
  station: Station | null;
  contests: Context[];
  preset: Context;
  halqa: string;
  busy: boolean;
  error: string;
  canEdit: boolean;
  onClose: () => void;
  onEdit: () => void;
  onCreate: (contestId: string, data: Record<string, string | number>) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const language = useStationLanguage();
  const text = stationText(language);
  const fields = stationFields(language);
  const details = mode === "details" && station;
  const title = details ? `${station.stationNumber} · ${station.name}` : station ? text.edit : text.add;
  const dialogRef = useRef<HTMLElement>(null);
  useDialogFocus({ containerRef: dialogRef, onClose, canClose: !busy });
  return (
    <div className="agent-drawer-layer">
      <button type="button" className="agent-drawer-scrim" aria-label={text.close} onClick={() => { if (!busy) onClose(); }} />
      <aside ref={dialogRef} className="agent-drawer sa-station-drawer" role="dialog" aria-modal="true" aria-labelledby="sa-station-drawer-title" dir={pageDir(language)}>
        <header className="agent-drawer-head">
          <h2 id="sa-station-drawer-title">{title}</h2>
          <button type="button" className="button secondary" onClick={onClose} disabled={busy}>
            {text.close}
          </button>
        </header>
        {details ? (
          <div className="sa-station-detail">
            <dl>
              {stationMainFields.slice(2).map((key) => (
                <div key={key}>
                  <dt>{fields[key]}</dt>
                  <dd>{stationFieldValue(station, key)}</dd>
                </div>
              ))}
              {stationLowerFields.map((key) => key === "area" ? (
                <div key="genderType">
                  <dt>{text.stationType}</dt>
                  <dd>{pollingStationType(station, language)}</dd>
                </div>
              ) : key === "registeredVoters" ? (
                <Fragment key="voters">
                  <div>
                    <dt>{text.maleVoters}</dt>
                    <dd>{(station.maleVoters ?? 0).toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>{text.femaleVoters}</dt>
                    <dd>{(station.femaleVoters ?? 0).toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>{text.totalVoters}</dt>
                    <dd>{station.registeredVoters.toLocaleString()}</dd>
                  </div>
                </Fragment>
              ) : (
                <div key={key}>
                  <dt>{fields[key]}</dt>
                  <dd>{stationFieldValue(station, key)}</dd>
                </div>
              ))}
              {stationArea(station) ? (
                <div>
                  <dt>{text.area}</dt>
                  <dd>{stationArea(station)}</dd>
                </div>
              ) : null}
              <div>
                <dt>{text.constituencyHalqa}</dt>
                <dd>{halqa}</dd>
              </div>
            </dl>
            {error ? <p role="alert">{error}</p> : null}
            {canEdit ? (
              <button type="button" className="button secondary" onClick={onEdit}>
                {text.editReference}
              </button>
            ) : null}
          </div>
        ) : station ? (
          <form className="agent-drawer-form sa-station-form" onSubmit={onSubmit} key={station.id}>
            {stationMainFields.map((key) => (
              <StationField key={key} name={key} label={fields[key]} station={station} />
            ))}
            <div className="sa-station-optional">
              {stationLowerFields.map((key) => (
                <StationField key={key} name={key} label={fields[key]} station={station} />
              ))}
            </div>
            {error ? <p role="alert">{error}</p> : null}
            <button disabled={busy || !canEdit} className="button primary">
              {text.save}
            </button>
          </form>
        ) : (
          <AddStationForm contests={contests} preset={preset} busy={busy} error={error} onSubmit={onCreate} />
        )}
      </aside>
    </div>
  );
}
