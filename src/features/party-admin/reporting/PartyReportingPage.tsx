import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useShell } from "../../../app/layout/shellContext";
import { alignLiveSubscriptions, watchContests } from "../../../shared/live/liveResults";
import { readOverviewMemory } from "../../results/overviewMemory";
import { reportingCoverageLabel } from "../../results/reportingCoverage";
import { freshPartyDashboard, loadPartyDashboard, partyScopeKey } from "../partyDashboard";
import { resolvePartyOverviewElection } from "../partyElectionDefault";
import {
  partyReportingCoverage,
  partyReportingTiles,
  scopePartyReportingTiles,
  type ComparisonRow,
  type PartyReportingTile,
  type PartyRow,
} from "../partyHalqaData";

const TEXT = {
  EN: {
    back: "Back to overview",
    title: "Reporting overview",
    loading: "Loading reporting overview…",
    loadError: "Reporting could not be loaded.",
    stale: "Showing the last successful update.",
    noConstituencies: "This party has no constituencies yet.",
    noScope: "No constituencies are in this election, assembly, and province.",
    constituencies: "Constituencies",
    totalStations: "Total stations",
    stationsReported: "Stations reported",
    awaiting: "Pending",
    coverage: "Reporting coverage",
    filterHint: "These figures stay the totals for this scope. Click one to focus the chart. Click it again to show every constituency.",
    filterGroup: "Focus the chart",
    chartTitle: "By constituency",
    statusHeading: "Constituency completion",
    fullyReported: "Fully reported",
    stillOpen: "Still waiting",
    focusAll: "Every constituency in this scope. The least complete are at the top.",
    focusTotal: "{count} constituencies have stations. Station counts are highlighted, and the least complete are at the top.",
    focusTotalOne: "1 constituency has stations. Its station count is highlighted.",
    focusTotalEmpty: "No constituency has stations in this scope.",
    focusReported: "{count} constituencies have at least one reported station. The least complete are at the top.",
    focusReportedOne: "1 constituency has at least one reported station.",
    focusReportedEmpty: "No constituency has a reported station yet.",
    focusWaiting: "{count} constituencies still have a station waiting. The least complete are at the top.",
    focusWaitingOne: "1 constituency still has a station waiting.",
    focusWaitingEmpty: "No constituency still has a station waiting.",
    focusCoverage: "Every constituency, with the reporting percentage highlighted. The least complete are at the top.",
    focusFully: "{count} constituencies where every station has reported.",
    focusFullyOne: "1 constituency where every station has reported.",
    focusFullyEmpty: "No constituency is fully reported yet.",
    noStationOne: "1 constituency has no stations.",
    noStationMany: "{count} constituencies have no stations.",
    unknownOne: "1 constituency is missing a reported count or a station total. Each total only adds the numbers that are present.",
    unknownMany: "{count} constituencies are missing a reported count or a station total. Each total only adds the numbers that are present.",
    stations: "Stations",
  },
  UR: {
    back: "جائزے پر واپس",
    title: "رپورٹنگ کا جائزہ",
    loading: "رپورٹنگ کا جائزہ لوڈ ہو رہا ہے…",
    loadError: "رپورٹنگ لوڈ نہیں ہو سکی۔",
    stale: "آخری کامیاب اعداد دکھائے جا رہے ہیں۔",
    noConstituencies: "اس پارٹی کا ابھی کوئی حلقہ نہیں۔",
    noScope: "اس الیکشن، اسمبلی اور صوبے میں کوئی حلقہ نہیں۔",
    constituencies: "حلقے",
    totalStations: "کل اسٹیشن",
    stationsReported: "رپورٹ شدہ اسٹیشن",
    awaiting: "باقی رپورٹس",
    coverage: "رپورٹنگ کی شرح",
    filterHint: "یہ اعداد اس دائرے کے کل رہتے ہیں اور کلک سے نہیں بدلتے۔ کسی عدد پر کلک کریں تو نیچے کا چارٹ بدل جاتا ہے۔ دوبارہ کلک سے تمام حلقے واپس آ جاتے ہیں۔",
    filterGroup: "چارٹ پر توجہ",
    chartTitle: "حلقوں کے لحاظ سے",
    statusHeading: "حلقوں کی تکمیل",
    fullyReported: "مکمل رپورٹ شدہ",
    stillOpen: "ابھی باقی",
    focusAll: "اس دائرے کا ہر حلقہ۔ سب سے کم مکمل اوپر ہیں۔",
    focusTotal: "{count} حلقوں میں اسٹیشن ہیں۔ تعداد نمایاں ہے، اور سب سے کم مکمل اوپر ہیں۔",
    focusTotalOne: "1 حلقے میں اسٹیشن ہیں۔ اس کی تعداد نمایاں ہے۔",
    focusTotalEmpty: "اس دائرے کے کسی حلقے میں اسٹیشن نہیں۔",
    focusReported: "{count} حلقوں میں کم از کم ایک اسٹیشن رپورٹ ہو چکا ہے۔ سب سے کم مکمل اوپر ہیں۔",
    focusReportedOne: "1 حلقے میں کم از کم ایک اسٹیشن رپورٹ ہو چکا ہے۔",
    focusReportedEmpty: "ابھی کسی حلقے میں رپورٹ شدہ اسٹیشن نہیں۔",
    focusWaiting: "{count} حلقوں میں ابھی کوئی اسٹیشن باقی ہے۔ سب سے کم مکمل اوپر ہیں۔",
    focusWaitingOne: "1 حلقے میں ابھی کوئی اسٹیشن باقی ہے۔",
    focusWaitingEmpty: "کسی حلقے میں باقی اسٹیشن نہیں۔",
    focusCoverage: "ہر حلقہ، رپورٹنگ کا فیصد نمایاں ہے۔ سب سے کم مکمل اوپر ہیں۔",
    focusFully: "{count} حلقوں کا ہر اسٹیشن رپورٹ ہو چکا ہے۔",
    focusFullyOne: "1 حلقے کا ہر اسٹیشن رپورٹ ہو چکا ہے۔",
    focusFullyEmpty: "ابھی کوئی حلقہ مکمل رپورٹ نہیں ہوا۔",
    noStationOne: "1 حلقے میں کوئی اسٹیشن نہیں۔",
    noStationMany: "{count} حلقوں میں کوئی اسٹیشن نہیں۔",
    unknownOne: "1 حلقے میں رپورٹ شدہ تعداد یا کل اسٹیشن موجود نہیں۔ ہر کل صرف موجود اعداد کو جوڑتا ہے۔",
    unknownMany: "{count} حلقوں میں رپورٹ شدہ تعداد یا کل اسٹیشن موجود نہیں۔ ہر کل صرف موجود اعداد کو جوڑتا ہے۔",
    stations: "اسٹیشن",
  },
} as const;

type ReportFilter = "all" | "total" | "reported" | "waiting" | "coverage" | "fully";

function showCount(value: number | null) {
  return value === null ? "—" : String(value);
}

function share(part: number | null, total: number | null) {
  if (part === null || total === null || total <= 0) return 0;
  return Math.max(0, Math.min(100, (part / total) * 100));
}

function percentText(part: number | null, total: number | null, unavailable = "N/A") {
  return reportingCoverageLabel(part, total, unavailable);
}

function fill(template: string, count: number) {
  return template.replace("{count}", String(count));
}

function constituencyStatus(rows: PartyReportingTile[]) {
  let fullyReported = 0;
  let stillOpen = 0;
  let noStations = 0;
  let unknown = 0;
  for (const row of rows) {
    if (row.reportedStations === null || row.totalStations === null) {
      unknown += 1;
      continue;
    }
    if (row.totalStations <= 0) {
      noStations += 1;
      continue;
    }
    if (row.reportedStations >= row.totalStations) fullyReported += 1;
    else stillOpen += 1;
  }
  return { fullyReported, stillOpen, noStations, unknown };
}

function completionRatio(row: PartyReportingTile) {
  if (row.reportedStations === null || row.totalStations === null || row.totalStations <= 0) return null;
  return row.reportedStations / row.totalStations;
}

function compareCode(left: string, right: string) {
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
}

function compareReportingRows(left: PartyReportingTile, right: PartyReportingTile) {
  const leftRatio = completionRatio(left);
  const rightRatio = completionRatio(right);
  if (leftRatio === null && rightRatio === null) return compareCode(left.code, right.code);
  if (leftRatio === null) return 1;
  if (rightRatio === null) return -1;
  if (leftRatio !== rightRatio) return leftRatio - rightRatio;
  return compareCode(left.code, right.code);
}

function isFullyReported(row: PartyReportingTile) {
  return row.reportedStations !== null && row.totalStations !== null && row.totalStations > 0 && row.reportedStations >= row.totalStations;
}

function isStillWaiting(row: PartyReportingTile) {
  return row.reportedStations !== null && row.totalStations !== null && row.totalStations > 0 && row.reportedStations < row.totalStations;
}

function matchesReportingFilter(row: PartyReportingTile, filter: ReportFilter) {
  if (filter === "total") return row.totalStations !== null && row.totalStations > 0;
  if (filter === "reported") return row.reportedStations !== null && row.reportedStations > 0;
  if (filter === "waiting") return isStillWaiting(row);
  if (filter === "fully") return isFullyReported(row);
  return true;
}

function chartFocus(filter: ReportFilter, count: number, text: (typeof TEXT)[keyof typeof TEXT]) {
  if (filter === "total") {
    if (count === 0) return text.focusTotalEmpty;
    return count === 1 ? text.focusTotalOne : fill(text.focusTotal, count);
  }
  if (filter === "reported") {
    if (count === 0) return text.focusReportedEmpty;
    return count === 1 ? text.focusReportedOne : fill(text.focusReported, count);
  }
  if (filter === "waiting") {
    if (count === 0) return text.focusWaitingEmpty;
    return count === 1 ? text.focusWaitingOne : fill(text.focusWaiting, count);
  }
  if (filter === "fully") {
    if (count === 0) return text.focusFullyEmpty;
    return count === 1 ? text.focusFullyOne : fill(text.focusFully, count);
  }
  if (filter === "coverage") return text.focusCoverage;
  return text.focusAll;
}

function rowPercent(row: PartyReportingTile, unavailable = "N/A") {
  return percentText(row.reportedStations, row.totalStations, unavailable);
}

export function PartyReportingPage() {
  const { language } = useShell();
  const text = TEXT[language];
  const [params] = useSearchParams();
  const [partyRows, setPartyRows] = useState<PartyRow[] | null>(() => freshPartyDashboard()?.party ?? null);
  const [comparisonRows, setComparisonRows] = useState<ComparisonRow[] | null>(() => freshPartyDashboard()?.comparison ?? null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<ReportFilter>("all");
  const [chartAnnouncement, setChartAnnouncement] = useState("");
  const announcedFilter = useRef<ReportFilter | null>(null);
  const memory = readOverviewMemory("party");
  const requestedElection = params.get("election") ?? memory.electionId ?? "";
  const requestedAssembly = params.get("assembly") ?? memory.typeId ?? "all";
  const requestedProvince = params.get("province") ?? memory.province ?? "all";
  const partyRef = useRef(partyRows);
  const comparisonRef = useRef(comparisonRows);
  partyRef.current = partyRows;
  comparisonRef.current = comparisonRows;
  const contestKey = useMemo(() => {
    const ids = new Set<string>();
    for (const row of partyRows || []) ids.add(row.contestId);
    for (const row of comparisonRows || []) ids.add(row.contestId);
    return [...ids].sort().join(",");
  }, [partyRows, comparisonRows]);

  useEffect(() => {
    let cancelled = false;
    let epoch = 0;
    const scope = partyScopeKey();
    const load = (fresh = false) => {
      const token = ++epoch;
      const cached = fresh ? undefined : freshPartyDashboard(scope);
      return (cached ? Promise.resolve(cached) : loadPartyDashboard(scope, true))
        .then((payload) => {
          if (cancelled || token !== epoch || partyScopeKey() !== scope) return;
          setComparisonRows(payload.comparison);
          setPartyRows(payload.party);
          setError("");
        })
        .catch((err: unknown) => {
          if (cancelled || token !== epoch || partyScopeKey() !== scope) return;
          setError(err instanceof Error ? err.message : text.loadError);
        });
    };
    void load(false);
    const stopWatch = watchContests(() => {
      const ids = new Set<string>();
      for (const row of partyRef.current || []) ids.add(row.contestId);
      for (const row of comparisonRef.current || []) ids.add(row.contestId);
      return [...ids];
    }, () => load(true));
    return () => {
      cancelled = true;
      stopWatch();
    };
  }, [text.loadError]);

  useEffect(() => {
    alignLiveSubscriptions();
  }, [contestKey]);

  const tiles = useMemo(
    () => partyReportingTiles(partyRows || [], comparisonRows || []),
    [partyRows, comparisonRows],
  );
  const electionOptions = useMemo(() => {
    const map = new Map<string, { id: string; title: string; status: string; date: string }>();
    for (const row of tiles) {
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
  }, [tiles]);
  const electionActive = resolvePartyOverviewElection(requestedElection, electionOptions);
  const scoped = useMemo(
    () => scopePartyReportingTiles(tiles, {
      electionId: electionActive,
      typeId: requestedAssembly,
      province: requestedProvince,
    }),
    [tiles, electionActive, requestedAssembly, requestedProvince],
  );
  const coverage = partyReportingCoverage(scoped.rows);
  const status = constituencyStatus(scoped.rows);
  const sorted = useMemo(
    () => [...scoped.rows].sort(compareReportingRows),
    [scoped.rows],
  );
  const visible = useMemo(
    () => sorted.filter((row) => matchesReportingFilter(row, filter)),
    [sorted, filter],
  );
  const loaded = partyRows !== null || comparisonRows !== null;
  const percentLabel = reportingCoverageLabel(coverage.reportedStations, coverage.totalStations, language === "UR" ? "دستیاب نہیں" : "N/A");
  const chartClass = [
    "party-report-chart",
    filter === "total" ? "is-focus-counts" : "",
    filter === "coverage" ? "is-focus-percent" : "",
  ].filter(Boolean).join(" ");

  function selectFilter(next: ReportFilter) {
    setFilter((current) => (current === next ? "all" : next));
  }

  useEffect(() => {
    if (announcedFilter.current === null) {
      announcedFilter.current = filter;
      return;
    }
    if (announcedFilter.current === filter) return;
    announcedFilter.current = filter;
    setChartAnnouncement(chartFocus(filter, visible.length, text));
  }, [filter, text, visible.length]);

  return (
    <div className="party-command party-report-page" dir={language === "UR" ? "rtl" : "ltr"}>
      <header className="party-report-head">
        <Link className="party-report-back" to="/party-admin/dashboard">{text.back}</Link>
        <h1>{text.title}</h1>
      </header>

      {!loaded && !error ? <p className="party-report-status" role="status">{text.loading}</p> : null}
      {!loaded && error ? <p className="party-report-status is-alert" role="alert">{error}</p> : null}
      {loaded && error ? <p className="party-report-status" role="status">{text.stale} {error}</p> : null}

      {loaded && scoped.rows.length === 0 ? (
        <section className="party-report-empty">
          <p>{tiles.length === 0 ? text.noConstituencies : text.noScope}</p>
        </section>
      ) : null}

      {loaded && scoped.rows.length > 0 ? (
        <>
          <section className="party-report-strip">
            <div className="party-report-kpis" role="group" aria-label={text.filterGroup}>
              <button type="button" aria-pressed={filter === "all"} onClick={() => selectFilter("all")}>
                <span>{text.constituencies}</span>
                <strong>{scoped.rows.length}</strong>
              </button>
              <button type="button" aria-pressed={filter === "total"} onClick={() => selectFilter("total")}>
                <span>{text.totalStations}</span>
                <strong>{showCount(coverage.totalStations)}</strong>
              </button>
              <button type="button" aria-pressed={filter === "reported"} onClick={() => selectFilter("reported")}>
                <span>{text.stationsReported}</span>
                <strong>{showCount(coverage.reportedStations)}</strong>
              </button>
              <button type="button" aria-pressed={filter === "waiting"} onClick={() => selectFilter("waiting")}>
                <span>{text.awaiting}</span>
                <strong>{showCount(coverage.awaitingStations)}</strong>
              </button>
              <button type="button" aria-pressed={filter === "coverage"} onClick={() => selectFilter("coverage")}>
                <span>{text.coverage}</span>
                <strong dir="ltr">{percentLabel}</strong>
              </button>
            </div>
            <p className="party-report-hint">{text.filterHint}</p>
          </section>

          <section className="party-report-chart-card" aria-labelledby="party-report-chart-title">
            <header className="party-report-chart-head">
              <div>
                <h2 id="party-report-chart-title">{text.chartTitle}</h2>
                <p>{chartFocus(filter, visible.length, text)}</p>
                <p className="sr-only" aria-live="polite">{chartAnnouncement}</p>
              </div>
              <div className="party-report-completion" role="group" aria-label={text.statusHeading}>
                <button type="button" aria-pressed={filter === "fully"} onClick={() => selectFilter("fully")}>
                  <strong>{status.fullyReported}</strong>
                  <span>{text.fullyReported}</span>
                </button>
                <span className="party-report-dot" aria-hidden="true">·</span>
                <button type="button" aria-pressed={filter === "waiting"} onClick={() => selectFilter("waiting")}>
                  <strong>{status.stillOpen}</strong>
                  <span>{text.stillOpen}</span>
                </button>
              </div>
            </header>
            {visible.length > 0 ? (
              <ul className={chartClass}>
                {visible.map((row) => {
                  const fraction = `${showCount(row.reportedStations)} / ${showCount(row.totalStations)}`;
                  const percent = rowPercent(row, language === "UR" ? "دستیاب نہیں" : "N/A");
                  const reportedShare = share(row.reportedStations, row.totalStations);
                  const caption = row.candidateName.trim() || row.halqaName.trim();
                  const ariaLabel = [row.code, percent, `${fraction} ${text.stations}`, caption].filter(Boolean).join(", ");
                  return (
                    <li key={row.contestId}>
                      <Link
                        className={isFullyReported(row) ? "party-report-row is-complete" : "party-report-row"}
                        to={`/party-admin/dashboard/contests/${row.contestId}`}
                        aria-label={ariaLabel}
                      >
                        <span className="party-report-top">
                          <strong className="party-report-code" dir="ltr">{row.code}</strong>
                          <span className="party-report-nums">
                            <b className="party-report-percent" dir="ltr">{percent}</b>
                            <b className="party-report-fraction" dir="ltr">{fraction}</b>
                          </span>
                        </span>
                        <span className="party-report-bar" aria-hidden="true">
                          {reportedShare > 0 ? <span style={{ width: `${reportedShare}%` }} /> : null}
                        </span>
                        {caption ? <small className="party-report-meta" title={caption}>{caption}</small> : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {status.noStations > 0 ? (
              <p className="party-report-aside">{status.noStations === 1 ? text.noStationOne : fill(text.noStationMany, status.noStations)}</p>
            ) : null}
            {status.unknown > 0 ? (
              <p className="party-report-aside">{status.unknown === 1 ? text.unknownOne : fill(text.unknownMany, status.unknown)}</p>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}
