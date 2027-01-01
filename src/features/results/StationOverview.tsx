import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../shared/api/api";
import { alignLiveSubscriptions, watchContests } from "../../shared/live/liveResults";
import { useShell } from "../../app/layout/shellContext";
import { formatTileMargin } from "./candidateOverviewMath";
import { FinalMark } from "./FinalMark";
import { stationCandidatePlace, stationSort, type TileKind } from "./stationTiles";
import { STATION_PERFORMANCE_TILE } from "./performanceColors";

export type StationContest = {
  contestId: string;
  code: string;
  name: string;
};

type LoadedStation = {
  contestId: string;
  code: string;
  constituencyName: string;
  pollingStationId: string;
  stationNumber: string;
  stationName: string;
  rank: string;
  votes: number | null;
  margin: number | null;
  standing: TileKind;
  share: string | null;
  color: string;
  ink: string;
  countingFinal: boolean;
};

type RawStation = {
  pollingStationId: string;
  stationNumber?: string;
  stationName?: string;
  name?: string;
  verificationStatus?: string | null;
  countingFinal?: boolean;
  contestants?: { votes?: number | null; isOwn?: boolean }[];
};

const TILE_WIDTH = 64;
const TILE_HEIGHT = 58;
const GAP = 6;
const TILE_ROW = TILE_HEIGHT + GAP;
const HEAD = 22;
const VIEW = 420;
const OVERSCAN = 2;

const COLOR = STATION_PERFORMANCE_TILE;

const COPY = {
  EN: {
    title: "Polling stations",
    all: "All Halqas",
    search: "Search polling station",
    loading: "Loading polling stations…",
    empty: "No polling stations match.",
    unavailable: "Some polling stations could not be loaded.",
    votes: "Votes",
    margin: "Margin",
    share: "Vote share",
    rank: "Rank",
    countingFinal: "Counting Completed",
    station: "Station",
  },
  UR: {
    title: "پولنگ اسٹیشن",
    all: "تمام حلقے",
    search: "پولنگ اسٹیشن تلاش کریں",
    loading: "پولنگ اسٹیشن لوڈ ہو رہے ہیں…",
    empty: "کوئی پولنگ اسٹیشن نہیں ملا۔",
    unavailable: "کچھ پولنگ اسٹیشن لوڈ نہیں ہو سکے۔",
    votes: "ووٹ",
    margin: "فرق",
    share: "ووٹ شیئر",
    rank: "درجہ",
    countingFinal: "گنتی مکمل",
    station: "اسٹیشن",
  },
};

function paint(kind: TileKind) {
  if (kind === "leading") return COLOR.leading;
  if (kind === "trailing") return COLOR.trailing;
  if (kind === "tied") return COLOR.tied;
  if (kind === "disputed") return COLOR.disputed;
  return COLOR.waiting;
}

function stationName(row: RawStation, fallback = "Station") {
  return row.stationName || row.name || fallback;
}

function mergeStations(contest: StationContest, party: RawStation[], comparison: RawStation[], fallback = "Station"): LoadedStation[] {
  const partyById = new Map(party.map((row) => [row.pollingStationId, row]));
  const comparisonById = new Map(comparison.map((row) => [row.pollingStationId, row]));
  return [...new Set([...partyById.keys(), ...comparisonById.keys()])]
    .map((id) => {
      const reported = partyById.get(id);
      const compared = comparisonById.get(id);
      const source = reported?.contestants?.length ? reported : compared;
      const lines = (source?.contestants || []).map((row) => ({
        votes: row.votes ?? null,
        isOwn: Boolean(row.isOwn),
      }));
      const disputed = reported?.verificationStatus === "DISPUTED" || compared?.verificationStatus === "DISPUTED";
      const place = stationCandidatePlace(lines, disputed);
      const tone = paint(place.kind);
      const raw = reported || compared;
      return {
        contestId: contest.contestId,
        code: contest.code,
        constituencyName: contest.name,
        pollingStationId: id,
        stationNumber: raw?.stationNumber || "",
        stationName: raw ? stationName(raw, fallback) : fallback,
        rank: place.rank || "—",
        votes: place.votes,
        margin: place.margin,
        standing: place.kind,
        share: place.share,
        color: tone.color,
        ink: tone.ink,
        countingFinal: reported?.countingFinal === true,
      };
    })
    .sort((left, right) => stationSort(left.stationNumber, right.stationNumber));
}

async function loadContest(contest: StationContest, fallback = "Station") {
  const [comparisonResult, partyResult] = await Promise.allSettled([
    api.get(`/results/comparison/contests/${contest.contestId}/stations`),
    api.get(`/results/party-reported/contests/${contest.contestId}/stations`),
  ]);
  if (comparisonResult.status === "rejected" && partyResult.status === "rejected") {
    throw comparisonResult.reason;
  }
  const comparison = comparisonResult.status === "fulfilled" && Array.isArray(comparisonResult.value?.stations)
    ? comparisonResult.value.stations as RawStation[]
    : [];
  const party = partyResult.status === "fulfilled" && Array.isArray(partyResult.value?.stations)
    ? partyResult.value.stations as RawStation[]
    : [];
  return mergeStations(contest, party, comparison, fallback);
}

type Block =
  | { kind: "head"; key: string; label: string; top: number; height: number }
  | { kind: "tiles"; key: string; tiles: LoadedStation[]; top: number; height: number };

export type StationReportFilter = "reported" | "awaiting" | "all";

/** A station is reported when the loaded tile has a numeric own vote.
 *  votes === null, or an unreported/waiting standing with no votes, is awaiting. */
export function stationIsReported(station: { votes: number | null; standing: string }) {
  const numericVote = station.votes !== null && Number.isFinite(station.votes);
  const unreportedWithoutVotes =
    (station.standing === "unreported" || station.standing === "waiting") && !numericVote;
  if (station.votes === null || unreportedWithoutVotes) return false;
  return numericVote;
}

export function stationMatchesReportFilter(
  station: { votes: number | null; standing: string },
  filter: StationReportFilter,
) {
  if (filter === "all") return true;
  const reported = stationIsReported(station);
  return filter === "reported" ? reported : !reported;
}

export function StationOverview({
  contests,
  onOpen,
  reportFilter = "all",
}: {
  contests: StationContest[];
  onOpen: (contestId: string, stationId: string) => void;
  reportFilter?: StationReportFilter;
}) {
  const { language } = useShell();
  const text = COPY[language];
  const textRef = useRef(text);
  textRef.current = text;
  const cache = useRef(new Map<string, LoadedStation[]>());
  const contestEpoch = useRef(new Map<string, number>());
  const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [contestId, setContestId] = useState("");
  const [query, setQuery] = useState("");
  const [width, setWidth] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [tip, setTip] = useState<{ station: LoadedStation; x: number; y: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contestKey = contests.map((row) => row.contestId).join("|");
  const contestsRef = useRef(contests);
  contestsRef.current = contests;
  const activeContest = contests.some((row) => row.contestId === contestId) ? contestId : "";

  useEffect(() => {
    const missing = contestsRef.current.filter((row) => !cache.current.has(row.contestId));
    if (!missing.length) {
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    const queue = [...missing];
    let active = 0;
    setLoading(true);
    const pump = () => {
      if (cancelled) return;
      while (active < 3 && queue.length) {
        const contest = queue.shift();
        if (!contest) break;
        active += 1;
        const token = (contestEpoch.current.get(contest.contestId) || 0) + 1;
        contestEpoch.current.set(contest.contestId, token);
        loadContest(contest, textRef.current.station)
          .then((stations) => {
            if (cancelled || contestEpoch.current.get(contest.contestId) !== token) return;
            cache.current.set(contest.contestId, stations);
            setTick((value) => value + 1);
          })
          .catch(() => {
            if (cancelled || contestEpoch.current.get(contest.contestId) !== token) return;
            cache.current.set(contest.contestId, []);
            setError(textRef.current.unavailable);
            setTick((value) => value + 1);
          })
          .finally(() => {
            active -= 1;
            if (cancelled) return;
            if (!queue.length && active === 0) setLoading(false);
            else pump();
          });
      }
    };
    pump();
    return () => {
      cancelled = true;
    };
  }, [contestKey]);

  useEffect(() => {
    let cancelled = false;
    const refresh = (contestIds?: string[]) => {
      const wanted = new Set(contestIds || []);
      const list = contestsRef.current.filter((row) => !wanted.size || wanted.has(row.contestId));
      if (!list.length) return undefined;
      return Promise.all(list.map(async (contest) => {
        const token = (contestEpoch.current.get(contest.contestId) || 0) + 1;
        contestEpoch.current.set(contest.contestId, token);
        try {
          const stations = await loadContest(contest, textRef.current.station);
          if (cancelled || contestEpoch.current.get(contest.contestId) !== token) return;
          cache.current.set(contest.contestId, stations);
        } catch {
          if (!cancelled && contestEpoch.current.get(contest.contestId) === token) setError(textRef.current.unavailable);
        }
      })).then(() => {
        if (!cancelled) setTick((value) => value + 1);
      });
    };
    const stop = watchContests(() => contestsRef.current.map((row) => row.contestId), refresh);
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  useEffect(() => {
    alignLiveSubscriptions();
  }, [contestKey]);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return undefined;
    const measure = () => setWidth(node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setScrollTop(0);
    setTip(null);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [reportFilter]);

  const needle = query.trim().toLowerCase();
  const groups = useMemo(() => {
    const chosen = activeContest ? contests.filter((row) => row.contestId === activeContest) : contests;
    return chosen
      .map((contest) => ({
        ...contest,
        rows: (cache.current.get(contest.contestId) || []).filter((row) => {
          if (!stationMatchesReportFilter(row, reportFilter)) return false;
          if (!needle) return true;
          return `${row.stationNumber} ${row.stationName}`.toLowerCase().includes(needle);
        }),
        ready: cache.current.has(contest.contestId),
      }))
      .filter((group) => group.ready && group.rows.length > 0);
  }, [activeContest, contests, needle, reportFilter, tick]);

  const columns = Math.max(1, Math.floor((Math.max(width, TILE_WIDTH) + GAP) / (TILE_WIDTH + GAP)));
  const blocks = useMemo(() => {
    const rows: Block[] = [];
    let top = 0;
    for (const group of groups) {
      rows.push({ kind: "head", key: `${group.contestId}-head`, label: `${group.code}${group.name ? ` · ${group.name}` : ""}`, top, height: HEAD });
      top += HEAD;
      for (let index = 0; index < group.rows.length; index += columns) {
        rows.push({
          kind: "tiles",
          key: `${group.contestId}-${index}`,
          tiles: group.rows.slice(index, index + columns),
          top,
          height: TILE_ROW,
        });
        top += TILE_ROW;
      }
    }
    return { rows, height: top };
  }, [columns, groups]);

  const firstVisible = blocks.rows.findIndex((row) => row.top + row.height >= scrollTop);
  const start = firstVisible === -1 ? blocks.rows.length : Math.max(0, firstVisible - OVERSCAN);
  const endIndex = blocks.rows.findIndex((row) => row.top > scrollTop + VIEW);
  const end = endIndex === -1 ? blocks.rows.length : Math.min(blocks.rows.length, endIndex + OVERSCAN);
  const visible = blocks.rows.slice(start < 0 ? 0 : start, end);

  function showTip(station: LoadedStation, target: HTMLElement) {
    const rect = target.getBoundingClientRect();
    setTip({ station, x: rect.left + rect.width / 2, y: rect.top });
  }

  return (
    <section className="station-overview" aria-label={text.title}>
      <header>
        <h2>{text.title}</h2>
        <div className="station-overview-tools">
          <select
            aria-label={text.all}
            value={activeContest}
            onChange={(event) => {
              setContestId(event.target.value);
              setScrollTop(0);
              if (scrollRef.current) scrollRef.current.scrollTop = 0;
            }}
          >
            <option value="">{text.all}</option>
            {contests.map((row) => (
              <option key={row.contestId} value={row.contestId}>
                {row.code}{row.name ? ` · ${row.name}` : ""}
              </option>
            ))}
          </select>
          <input
            value={query}
            placeholder={text.search}
            aria-label={text.search}
            onChange={(event) => {
              setQuery(event.target.value);
              setScrollTop(0);
              if (scrollRef.current) scrollRef.current.scrollTop = 0;
            }}
          />
        </div>
      </header>
      {error ? <p className="station-overview-note" role="status">{error}</p> : null}
      {loading && groups.length === 0 ? <p className="station-overview-note" role="status">{text.loading}</p> : null}
      {!loading && groups.length === 0 ? <p className="station-overview-note">{text.empty}</p> : null}
      <div
        className="station-overview-scroll"
        ref={scrollRef}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        <div className="station-overview-canvas" style={{ height: blocks.height }}>
          {visible.map((row) => row.kind === "head" ? (
            <h3 key={row.key} className="station-overview-head" style={{ top: row.top }}>{row.label}</h3>
          ) : (
            <div key={row.key} className="station-overview-row" style={{ top: row.top }}>
              {row.tiles.map((station) => (
                <button
                  key={station.pollingStationId}
                  type="button"
                  className={`station-mini${(station.rank || "").length > 4 ? " is-compact" : ""}${station.countingFinal ? " is-final" : ""}`}
                  style={{ background: station.color, color: station.ink }}
                  aria-label={`${station.code}, ${station.stationNumber}, ${station.rank}, ${formatTileMargin(station.margin, station.standing)}${station.countingFinal ? `, ${text.countingFinal}` : ""}`}
                  onMouseEnter={(event) => showTip(station, event.currentTarget)}
                  onMouseLeave={() => setTip(null)}
                  onFocus={(event) => showTip(station, event.currentTarget)}
                  onBlur={() => setTip(null)}
                  onClick={() => onOpen(station.contestId, station.pollingStationId)}
                >
                  <span>{station.stationNumber || "—"}</span>
                  <strong>{station.rank}</strong>
                  <small>{formatTileMargin(station.margin, station.standing)}</small>
                  {station.countingFinal ? <FinalMark /> : null}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
      {tip ? (
        <div className="station-tip" style={{ left: tip.x, top: tip.y }} role="tooltip">
          <strong>{tip.station.code} · {tip.station.stationNumber}</strong>
          <span>{tip.station.stationName}</span>
          <span>{text.rank}: {tip.station.rank}</span>
          <span>{text.margin}: {formatTileMargin(tip.station.margin, tip.station.standing)}</span>
          <span>{text.votes}: {tip.station.votes === null ? "—" : tip.station.votes.toLocaleString("en-US")}</span>
          <span>{text.share}: {tip.station.share || "—"}</span>
          {tip.station.countingFinal ? <span>{text.countingFinal}</span> : null}
        </div>
      ) : null}
    </section>
  );
}
