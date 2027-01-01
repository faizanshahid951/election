import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams, useLocation } from "react-router-dom";
import { api, authStorage } from "../../shared/api/api";
import { useShell } from "../../app/layout/shellContext";
import { Icon } from "../../shared/components/Icon";
import { formatTileMargin, precisePercent, type HalqaStanding as Standing } from "./candidateOverviewMath";
import { reportingCoverageLabel } from "./reportingCoverage";
import { watchContests } from "../../shared/live/liveResults";
import { readHalqaScroll, writeHalqaScroll } from "./overviewMemory";
import { displayRank } from "../../shared/language/sharedLabels";
import { displayHalqaStatusLabel, presentHalqaLoadError } from "./halqaStatusLabels";
import { stationCandidatePlace, stationSort } from "./stationTiles";
import { FinalMark } from "./FinalMark";
import { PERFORMANCE_TILE } from "./performanceColors";
import { whatsappNumber } from "./whatsappPhone";

type Contestant = {
  contestantId: string;
  name: string;
  party: string;
  symbol?: string;
  votes: number | null;
  isOwn?: boolean;
};

type Station = {
  pollingStationId: string;
  stationNumber: string;
  name: string;
  registeredVoters: number | null;
  assignedAgent: string | null;
  assignedAgentPhone: string | null;
  contestants: Contestant[];
  countingStatus?: string;
  countingFinal?: boolean;
  countingStatusLabel: string;
  form45EvidenceStatus: string;
  verificationStatus: string | null;
  verificationStatusLabel: string | null;
  submittedAt: string | null;
  reviewSubmissionId: string | null;
  evidenceFiles: { id: string; submissionId: string; createdAt?: string | null }[];
  reportingStatus: string;
};

type Context = {
  code: string;
  name: string;
  election: string;
  assembly: string;
  province: string;
  candidateName: string;
  registeredVoters: number | null;
  provisional: boolean;
  standing: Standing;
};

const COLOR: Record<Standing, string> = {
  ahead: PERFORMANCE_TILE.ahead.color,
  behind: PERFORMANCE_TILE.behind.color,
  tied: PERFORMANCE_TILE.tied.color,
  waiting: PERFORMANCE_TILE.waiting.color,
  disputed: PERFORMANCE_TILE.disputed.color,
};

const INK: Record<Standing, string> = {
  ahead: PERFORMANCE_TILE.ahead.ink,
  behind: PERFORMANCE_TILE.behind.ink,
  tied: PERFORMANCE_TILE.tied.ink,
  waiting: PERFORMANCE_TILE.waiting.ink,
  disputed: PERFORMANCE_TILE.disputed.ink,
};

const TEXT = {
  EN: {
    backOverview: "Back to Overview",
    backCandidates: "Back to Candidates",
    backConstituency: "Back to Constituency",
    provisional: "Provisional result",
    finalResult: "Final result",
    notCertified: "Reported results. Not officially certified.",
    leadingMargin: "Leading Margin",
    trailingBy: "Trailing By",
    tiedBy: "Equal",
    marginWaiting: "Margin",
    noOpponent: "No opponent reported yet",
    shareRoll: "Share of Registered Voters",
    ahead: "Your candidate is ahead.",
    behind: "Your candidate is behind.",
    tied: "Your candidate is equal.",
    waiting: "Results are still coming in.",
    disputed: "This result is disputed.",
    registered: "Registered Voters",
    reported: "Reported Votes",
    yourVotes: "Your Candidate Votes",
    totalStations: "Total Polling Stations",
    received: "Results Received",
    pending: "Results Pending",
    progress: "Reporting Progress",
    receivedOf: "stations reported",
    of: "of",
    stillPending: "still pending",
    candidates: "Candidate Results",
    stationCandidates: "Candidate Results at this station",
    totalReported: "Total reported votes",
    noContestants: "No contestant votes yet.",
    stations: "All Polling Stations",
    search: "Search station number or name",
    showAll: "Show all",
    aheadFilter: "Ahead",
    behindFilter: "Behind",
    equalFilter: "Equal",
    waitingFilter: "Waiting",
    disputedFilter: "Disputed",
    countingFinal: "Counting Completed",
    noMatch: "No polling stations match.",
    loading: "Loading this halqa…",
    missing: "This halqa could not be opened.",
    agent: "Assigned Polling Agent",
    phoneMissing: "Not provided",
    unassigned: "No agent assigned",
    counting: "Counting and Reporting Status",
    countingState: "Status",
    lastSubmission: "Last Submission Time",
    resultStatus: "Result Status",
    evidence: "Form-45 Evidence",
    noPhoto: "No Form-45 photo is attached.",
    viewPhoto: "View photo",
    closePhoto: "Close photo",
    form45Photo: "Form-45 photo",
    verification: "Verification Status",
    verify: "Verify Result",
    dispute: "Dispute Result",
    reason: "Reason for dispute",
    verifyWaiting: "Verify and dispute open after counting is complete and a Form-45 photo is attached.",
    partyOnly: "Party Admin actions",
    yourCandidate: "Your candidate",
    you: "You",
    chatWhatsApp: "Chat on WhatsApp",
    station: "Station",
    halqa: "Halqa",
    contestant: "Contestant",
  },
  UR: {
    backOverview: "جائزے پر واپس",
    backCandidates: "امیدواروں پر واپس",
    backConstituency: "حلقے پر واپس",
    provisional: "عارضی نتیجہ",
    finalResult: "حتمی نتیجہ",
    notCertified: "رپورٹ شدہ نتائج۔ سرکاری تصدیق نہیں۔",
    leadingMargin: "برتری",
    trailingBy: "پیچھے",
    tiedBy: "برابر",
    marginWaiting: "فرق",
    noOpponent: "ابھی مخالف کا نتیجہ نہیں",
    shareRoll: "رجسٹرڈ ووٹرز کا حصہ",
    ahead: "آپ کا امیدوار آگے ہے۔",
    behind: "آپ کا امیدوار پیچھے ہے۔",
    tied: "آپ کا امیدوار برابر ہے۔",
    waiting: "نتائج ابھی آ رہے ہیں۔",
    disputed: "یہ نتیجہ متنازع ہے۔",
    registered: "رجسٹرڈ ووٹر",
    reported: "رپورٹ شدہ ووٹ",
    yourVotes: "آپ کے امیدوار کے ووٹ",
    totalStations: "کل پولنگ اسٹیشن",
    received: "نتائج موصول",
    pending: "نتائج باقی",
    progress: "رپورٹنگ",
    receivedOf: "اسٹیشن رپورٹ ہوئے",
    of: "میں سے",
    stillPending: "ابھی باقی",
    candidates: "امیدواروں کے نتائج",
    stationCandidates: "اس اسٹیشن کے نتائج",
    totalReported: "کل رپورٹ شدہ ووٹ",
    noContestants: "ابھی ووٹ نہیں۔",
    stations: "تمام پولنگ اسٹیشن",
    search: "اسٹیشن نمبر یا نام",
    showAll: "سب دکھائیں",
    aheadFilter: "آگے",
    behindFilter: "پیچھے",
    equalFilter: "برابر",
    waitingFilter: "انتظار",
    disputedFilter: "متنازع",
    countingFinal: "گنتی مکمل",
    noMatch: "کوئی اسٹیشن نہیں ملا۔",
    loading: "حلقہ لوڈ ہو رہا ہے…",
    missing: "یہ حلقہ نہیں کھل سکا۔",
    agent: "مقرر پولنگ ایجنٹ",
    phoneMissing: "فراہم نہیں",
    unassigned: "ایجنٹ مقرر نہیں",
    counting: "گنتی اور رپورٹ",
    countingState: "حالت",
    lastSubmission: "آخری جمع",
    resultStatus: "نتیجے کی حالت",
    evidence: "فارم 45",
    noPhoto: "فارم 45 کی تصویر نہیں۔",
    viewPhoto: "تصویر دیکھیں",
    closePhoto: "تصویر بند کریں",
    form45Photo: "فارم 45 تصویر",
    verification: "تصدیق",
    verify: "تصدیق کریں",
    dispute: "تنازع کریں",
    reason: "تنازع کی وجہ",
    verifyWaiting: "تصدیق گنتی مکمل ہونے اور فارم 45 کے بعد کھلتی ہے۔",
    partyOnly: "پارٹی ایڈمن",
    yourCandidate: "آپ کا امیدوار",
    you: "آپ",
    chatWhatsApp: "واٹس ایپ پر بات کریں",
    station: "اسٹیشن",
    halqa: "حلقہ",
    contestant: "امیدوار",
  },
} as const;

function count(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US");
}

function shareOfRoll(votes: number | null, registered: number | null) {
  if (votes === null || registered === null || registered <= 0) return "—";
  return precisePercent(votes, registered);
}

function voteShare(votes: number | null, total: number | null) {
  if (votes === null || total === null || total <= 0) return "—";
  return precisePercent(votes, total);
}

function ordinal(place: number, tied: boolean, language: "EN" | "UR") {
  if (language === "UR") return `${tied ? "=" : ""}${place}`;
  const hundred = place % 100;
  const ten = place % 10;
  const suffix = hundred >= 11 && hundred <= 13 ? "th" : ten === 1 ? "st" : ten === 2 ? "nd" : ten === 3 ? "rd" : "th";
  return `${tied ? "=" : ""}${place}${suffix}`;
}

function ranked(rows: Contestant[]) {
  return [...rows].sort((left, right) => {
    if (left.votes === null && right.votes === null) return left.name.localeCompare(right.name);
    if (left.votes === null) return 1;
    if (right.votes === null) return -1;
    return right.votes - left.votes || left.name.localeCompare(right.name);
  });
}

function placeOf(row: Contestant, rows: Contestant[], language: "EN" | "UR") {
  if (row.votes === null) return "—";
  const higher = rows.filter((item) => item.votes !== null && item.votes > (row.votes as number)).length;
  const tied = rows.filter((item) => item.votes === row.votes).length > 1;
  return ordinal(higher + 1, tied, language);
}

function marginOf(rows: Contestant[]) {
  const own = rows.find((row) => row.isOwn);
  const ownVotes = own?.votes ?? null;
  const opponents = rows.filter((row) => !row.isOwn && row.votes !== null);
  const highest = opponents.length ? Math.max(...opponents.map((row) => row.votes as number)) : null;
  if (ownVotes === null || highest === null) return { ownVotes, margin: null as number | null, missingOpponent: ownVotes !== null && highest === null };
  return { ownVotes, margin: ownVotes - highest, missingOpponent: false };
}

function standingOf(rows: Contestant[], disputed: boolean): Standing {
  const place = stationCandidatePlace(
    rows.map((row) => ({ votes: row.votes, isOwn: row.isOwn })),
    disputed,
  );
  if (place.kind === "leading") return "ahead";
  if (place.kind === "trailing") return "behind";
  if (place.kind === "tied") return "tied";
  if (place.kind === "disputed") return "disputed";
  return "waiting";
}

function aggregate(stations: Station[]) {
  const totals = new Map<string, Contestant>();
  for (const station of stations) {
    if (station.reportingStatus !== "reported" && !(station.contestants || []).some((row) => row.votes !== null)) continue;
    const seen = new Set<string>();
    for (const entry of station.contestants || []) {
      if (!entry.contestantId || seen.has(entry.contestantId) || entry.votes === null) continue;
      seen.add(entry.contestantId);
      const current = totals.get(entry.contestantId);
      if (!current) totals.set(entry.contestantId, { ...entry, votes: entry.votes });
      else current.votes = (current.votes || 0) + entry.votes;
    }
  }
  return ranked([...totals.values()]);
}

function asStation(row: Record<string, unknown>, fallbacks: { station: string; contestant: string }): Station {
  const contestants = Array.isArray(row.contestants) ? row.contestants as Contestant[] : [];
  const files = Array.isArray(row.evidenceFiles) ? row.evidenceFiles as Station["evidenceFiles"] : [];
  return {
    pollingStationId: String(row.pollingStationId || ""),
    stationNumber: String(row.stationNumber || ""),
    name: String(row.name || row.stationName || fallbacks.station),
    registeredVoters: typeof row.registeredVoters === "number" ? row.registeredVoters : null,
    assignedAgent: (row.assignedAgent as string | null) || (row.agentName as string | null) || null,
    assignedAgentPhone: typeof row.assignedAgentPhone === "string" && row.assignedAgentPhone.trim() ? row.assignedAgentPhone.trim() : null,
    contestants: contestants.map((item) => ({
      contestantId: item.contestantId,
      name: item.name || (item as { displayName?: string }).displayName || fallbacks.contestant,
      party: item.party || (item as { partyName?: string }).partyName || "",
      symbol: item.symbol || "",
      votes: item.votes ?? null,
      isOwn: Boolean(item.isOwn),
    })),
    countingStatus: typeof row.countingStatus === "string" ? row.countingStatus : "",
    countingFinal: row.countingFinal === true,
    countingStatusLabel: String(row.countingStatusLabel || "—"),
    form45EvidenceStatus: String(row.form45EvidenceStatus || "—"),
    verificationStatus: (row.verificationStatus as string | null) ?? null,
    verificationStatusLabel: (row.verificationStatusLabel as string | null) ?? null,
    submittedAt: (row.submittedAt as string | null) ?? null,
    reviewSubmissionId: (row.reviewSubmissionId as string | null) ?? null,
    evidenceFiles: files,
    reportingStatus: String(row.reportingStatus || (contestants.some((item) => item.votes !== null) ? "reported" : "pending")),
  };
}

function AgentPhone({ phone, missing, chatLabel }: { phone: string | null; missing: string; chatLabel: string }) {
  const numbers = (phone || "").split(",").map((value) => value.trim()).filter(Boolean);
  if (numbers.length === 0) {
    return <span className="halqa-agent-phone is-missing">{missing}</span>;
  }
  return (
    <span className="halqa-agent-phones">
      {numbers.map((number) => {
        const chat = whatsappNumber(number);
        if (!chat) {
          return (
            <span key={number} className="halqa-agent-phone">
              {number}
            </span>
          );
        }
        return (
          <span key={number} className="halqa-agent-contact">
            <a className="halqa-agent-phone" href={`tel:+${chat}`}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M7 3h3l1.5 4-2 1.5a12 12 0 0 0 6 6L17 13l4 1.5V18a2 2 0 0 1-2 2A15 15 0 0 1 4 5a2 2 0 0 1 2-2Z" />
              </svg>
              <span>{number}</span>
            </a>
            <a
              className="halqa-agent-whatsapp"
              href={`https://wa.me/${chat}`}
              target="_blank"
              rel="noopener noreferrer"
              title={chatLabel}
              aria-label={chatLabel}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12.04 2C6.58 2 2.15 6.4 2.15 11.83c0 1.74.46 3.44 1.34 4.94L2 22l5.39-1.41a10.1 10.1 0 0 0 4.65 1.14h.01c5.46 0 9.89-4.4 9.89-9.83C21.94 6.4 17.5 2 12.04 2zm5.76 13.89c-.24.68-1.4 1.3-1.94 1.38-.5.08-1.12.11-1.81-.11-.42-.14-.95-.31-1.64-.6-2.88-1.24-4.76-4.14-4.9-4.33-.14-.19-1.16-1.54-1.16-2.94s.73-2.08 1-2.37c.24-.26.64-.38 1.02-.38.12 0 .23 0 .33.01.3.01.45.03.65.5.24.58.82 2 .89 2.15.07.14.12.32.02.51-.1.19-.14.31-.28.48-.14.16-.29.36-.42.49-.14.13-.28.28-.12.54.16.26.72 1.19 1.55 1.93 1.06.95 1.96 1.24 2.24 1.38.28.14.44.12.6-.07.16-.19.7-.81.88-1.09.19-.28.37-.23.62-.14.26.1 1.62.76 1.9.9.28.14.46.21.53.32.07.12.07.68-.17 1.36z" />
              </svg>
            </a>
          </span>
        );
      })}
    </span>
  );
}

export function HalqaDetailPage({ portal }: { portal: "party" | "candidate" }) {
  const { contestId = "", stationId = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const backTo = (location.state as { backTo?: string } | null)?.backTo || "";
  const [params, setParams] = useSearchParams();
  const { language } = useShell();
  const text = TEXT[language];
  const languageRef = useRef(language);
  const textRef = useRef(text);
  languageRef.current = language;
  textRef.current = text;
  const home = portal === "party" ? "/party-admin/dashboard" : "/candidate/dashboard";
  const contestPath = `${home}/contests/${contestId}`;
  const [context, setContext] = useState<Context | null>(null);
  const [stations, setStations] = useState<Station[] | null>(null);
  const [error, setError] = useState("");
  const [photoUrl, setPhotoUrl] = useState("");
  const [photoId, setPhotoId] = useState("");
  const [reason, setReason] = useState("");
  const [reviewError, setReviewError] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const filter = params.get("standing") || "";
  const query = params.get("q") || "";
  const canReview = portal === "party" && authStorage.getUser()?.role === "PARTY_ADMIN";

  useEffect(() => {
    if (stationId) return undefined;
    const saved = readHalqaScroll(contestId);
    if (!saved) return undefined;
    const frame = window.requestAnimationFrame(() => window.scrollTo(0, saved));
    return () => window.cancelAnimationFrame(frame);
  }, [contestId, stationId]);

  useEffect(() => {
    if (!contestId) return undefined;
    let live = true;
    let epoch = 0;
    const load = async () => {
      const token = ++epoch;
      try {
        const listPath = portal === "party" ? "/results/party-reported/party" : "/results/party-reported/candidate/overview";
        const [listResult, stationResult] = await Promise.all([
          api.get(listPath),
          api.get(`/results/party-reported/contests/${contestId}/stations`),
        ]);
        if (!live || token !== epoch) return;
        const rows = Array.isArray(listResult?.rows) ? listResult.rows : [];
        const row = rows.find((item: { contestId?: string }) => item.contestId === contestId) || {};
        const loaded = (Array.isArray(stationResult?.stations) ? stationResult.stations : []).map((item: Record<string, unknown>) => asStation(item, { station: textRef.current.station, contestant: textRef.current.contestant }));
        const roll = typeof row.registeredVoters === "number"
          ? row.registeredVoters
          : loaded.reduce((total: number | null, item: Station) => item.registeredVoters === null ? total : (total || 0) + item.registeredVoters, null);
        setContext({
          code: row.constituencyCode || String(row.halqa || "").split("·")[0]?.trim() || textRef.current.halqa,
          name: row.constituencyName || String(row.halqa || "").split("·")[1]?.trim() || "",
          election: row.election || "",
          assembly: row.electionTypeName || "",
          province: row.province || "",
          candidateName: row.candidateName || listResult?.candidateName || "",
          registeredVoters: roll,
          provisional: row.tileProvisional !== false,
          standing: (stationResult?.tile?.standing || row.tileStanding || "waiting") as Standing,
        });
        setStations(loaded);
        setError("");
      } catch (err) {
        if (!live || token !== epoch) return;
        const message = err instanceof Error ? err.message : textRef.current.missing;
        setError(presentHalqaLoadError(message, languageRef.current, textRef.current.missing));
      }
    };
    void load();
    const stop = watchContests([contestId], () => load());
    return () => {
      live = false;
      stop();
    };
  }, [contestId, portal]);

  useEffect(() => () => {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
  }, [photoUrl]);

  const selected = stations?.find((row) => row.pollingStationId === stationId) || null;
  const constituencyRows = useMemo(() => aggregate(stations || []), [stations]);
  const stationRows = useMemo(() => ranked(selected?.contestants || []), [selected]);
  const activeRows = stationId ? stationRows : constituencyRows;
  const activeMargin = marginOf(activeRows);
  const stationStanding = standingOf(stationRows, selected?.verificationStatus === "DISPUTED");
  const constituencyStanding = context?.standing || "waiting";
  const standing = stationId ? stationStanding : constituencyStanding;
  const registered = stationId ? selected?.registeredVoters ?? null : context?.registeredVoters ?? null;
  const reportedVotes = activeRows.some((row) => row.votes !== null) ? activeRows.reduce((total, row) => total + (row.votes || 0), 0) : null;
  const totalStations = stations?.length || 0;
  const received = (stations || []).filter((row) => row.reportingStatus === "reported" || row.contestants.some((item) => item.votes !== null)).length;
  const pending = Math.max(0, totalStations - received);
  const progress = totalStations > 0 ? (received * 100) / totalStations : 0;
  const own = activeRows.find((row) => row.isOwn);
  const ownRank = own ? placeOf(own, activeRows, language) : "—";
  const marginLabel = activeMargin.margin === null ? text.marginWaiting : activeMargin.margin > 0 ? text.leadingMargin : activeMargin.margin < 0 ? text.trailingBy : text.tiedBy;
  const marginValue = activeMargin.margin === null ? "—" : count(Math.abs(activeMargin.margin));

  const tiles = useMemo(() => {
    return (stations || [])
      .map((station) => {
        const place = stationCandidatePlace(
          station.contestants.map((row) => ({ votes: row.votes, isOwn: row.isOwn })),
          station.verificationStatus === "DISPUTED",
        );
        const kind: Standing = place.kind === "leading" ? "ahead" : place.kind === "trailing" ? "behind" : place.kind === "tied" ? "tied" : place.kind === "disputed" ? "disputed" : "waiting";
        const rank = place.rank || "—";
        return { station, kind, rank: portal === "party" ? displayRank(rank, language) : rank, margin: place.margin };
      })
      .sort((left, right) => stationSort(left.station.stationNumber, right.station.stationNumber));
  }, [language, portal, stations]);
  const counts = {
    ahead: tiles.filter((row) => row.kind === "ahead").length,
    behind: tiles.filter((row) => row.kind === "behind").length,
    tied: tiles.filter((row) => row.kind === "tied").length,
    waiting: tiles.filter((row) => row.kind === "waiting").length,
    disputed: tiles.filter((row) => row.kind === "disputed").length,
  };
  const needle = query.trim().toLowerCase();
  const visibleTiles = tiles.filter((row) => {
    if (!needle) return true;
    return `${row.station.stationNumber} ${row.station.name}`.toLowerCase().includes(needle);
  });

  function setFilter(next: string) {
    const updated = new URLSearchParams(params);
    if (next) updated.set("standing", next);
    else updated.delete("standing");
    setParams(updated, { replace: true });
  }

  function openStation(id: string) {
    writeHalqaScroll(contestId, window.scrollY);
    navigate(`${contestPath}/stations/${id}${params.toString() ? `?${params.toString()}` : ""}`, { state: location.state });
  }

  async function viewPhoto(file: { id: string; submissionId: string }) {
    setReviewError("");
    try {
      const response = await api.file(`/agents/results/${file.submissionId}/evidence/${file.id}`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      setPhotoUrl((current) => {
        if (current) URL.revokeObjectURL(current);
        return url;
      });
      setPhotoId(file.id);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : text.noPhoto);
    }
  }

  async function review(status: "VERIFIED" | "DISPUTED") {
    if (!selected?.reviewSubmissionId || !canReview) return;
    setReviewing(true);
    setReviewError("");
    try {
      await api.post(`/agents/results/${selected.reviewSubmissionId}/review`, {
        status,
        reason: status === "DISPUTED" ? reason.trim() : undefined,
      });
      const payload = await api.get(`/results/party-reported/contests/${contestId}/stations`);
      setStations((Array.isArray(payload?.stations) ? payload.stations : []).map((item: Record<string, unknown>) => asStation(item, { station: text.station, contestant: text.contestant })));
      if (status === "DISPUTED") setReason("");
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : text.verifyWaiting);
    } finally {
      setReviewing(false);
    }
  }

  const files = selected?.evidenceFiles || [];
  const canVerify = Boolean(canReview && selected?.countingStatus === "COMPLETED" && files.length > 0 && selected.reviewSubmissionId);
  const meta = [context?.assembly, context?.election, context?.province].filter(Boolean).join(" · ");
  const candidateResults = (
    <section className="halqa-page-results" aria-label={stationId ? text.stationCandidates : text.candidates}>
      <header>
        <h2>{stationId ? text.stationCandidates : text.candidates}</h2>
        <span>{text.totalReported}: {count(reportedVotes)}</span>
      </header>
      {activeRows.length === 0 ? <p>{text.noContestants}</p> : null}
      {activeRows.map((row) => {
        const share = voteShare(row.votes, reportedVotes);
        const width = row.votes !== null && reportedVotes ? Math.min(100, Math.round((row.votes / reportedVotes) * 100)) : 0;
        return (
          <article key={row.contestantId} className={row.isOwn ? "is-own" : ""}>
            <b dir="ltr">{placeOf(row, activeRows, language)}</b>
            <div>
              <strong>
                <i aria-hidden="true">{(row.symbol || row.party || row.name || "?").slice(0, 1)}</i>
                {row.name}
                {row.isOwn ? <em>{portal === "party" ? text.yourCandidate : text.you}</em> : null}
              </strong>
              <small>{[row.party, row.symbol].filter(Boolean).join(" · ") || "—"}</small>
            </div>
            <p>
              <strong dir="ltr">{count(row.votes)}</strong>
              <small dir="ltr">{share}</small>
            </p>
            <span className="halqa-page-meter" aria-hidden="true">
              <u style={{ width: `${width}%` }} />
            </span>
          </article>
        );
      })}
    </section>
  );

  return (
    <section className="halqa-page" dir={language === "UR" ? "rtl" : "ltr"}>
      <header className="halqa-page-head">
        <div>
          {stationId ? <span className="halqa-page-kicker" dir="ltr">{selected?.stationNumber || text.station}</span> : null}
          <h1>{stationId ? selected?.name || text.loading : [context?.code, context?.name].filter(Boolean).join(" ")}</h1>
          <p>{stationId ? [context?.code, context?.name, meta].filter(Boolean).join(" · ") : meta}</p>
        </div>
        <button
          type="button"
          className="halqa-page-back"
          onClick={() => navigate(
            stationId ? `${contestPath}${params.toString() ? `?${params.toString()}` : ""}` : (backTo || home),
            stationId ? { state: location.state } : undefined,
          )}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 6 9 12l6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {stationId ? text.backConstituency : backTo ? text.backCandidates : text.backOverview}
        </button>
      </header>

      {error ? <p className="halqa-page-note" role="alert">{error}</p> : null}
      {!error && !stations ? <p className="halqa-page-note">{text.loading}</p> : null}
      {!error && stations && stationId && !selected ? <p className="halqa-page-note" role="alert">{text.missing}</p> : null}

      {stations && context && (!stationId || selected) ? (
        <>
          <article className={`halqa-page-banner is-${standing}`}>
            <div className="halqa-page-identity">
              <span className="halqa-page-rank" dir="ltr">{ownRank}</span>
              <div>
                <h2>{context.candidateName || "—"}</h2>
                <p className="halqa-page-status">{text[standing]}</p>
                {context.provisional ? <em>{text.provisional}</em> : null}
              </div>
            </div>
            <div className="halqa-page-margin">
              <span>{marginLabel}</span>
              <strong dir="ltr">{marginValue === "—" ? "—" : `${activeMargin.margin !== null && activeMargin.margin > 0 ? "+" : ""}${marginValue}`}</strong>
              <small>{activeMargin.margin !== null ? text.notCertified : text.noOpponent}</small>
            </div>
            <div className="halqa-page-share">
              <span>{text.shareRoll}</span>
              <strong dir="ltr">{shareOfRoll(activeMargin.ownVotes, registered)}</strong>
            </div>
          </article>

          <div className={`halqa-page-stats ${stationId ? "is-station" : ""}`}>
            <article><Icon name="people" size={16} /><span>{text.registered}</span><strong>{count(registered)}</strong></article>
            <article><Icon name="reports" size={16} /><span>{text.reported}</span><strong>{count(reportedVotes)}</strong></article>
            <article className="is-own"><Icon name="candidates" size={16} /><span>{text.yourVotes}</span><strong>{count(activeMargin.ownVotes)}</strong></article>
            {stationId ? null : (
              <>
                <article><Icon name="stations" size={16} /><span>{text.totalStations}</span><strong>{count(totalStations)}</strong></article>
                <article><Icon name="check" size={16} /><span>{text.received}</span><strong>{count(received)}</strong></article>
                <article><Icon name="clock" size={16} /><span>{text.pending}</span><strong>{count(pending)}</strong></article>
              </>
            )}
          </div>

          {stationId ? null : (
            <section className="halqa-page-progress" aria-label={text.progress}>
              <header>
                <h2>{text.progress}</h2>
                <strong dir="ltr">{reportingCoverageLabel(received, totalStations, language === "UR" ? "دستیاب نہیں" : "N/A")}</strong>
                <p>
                  <span className="is-reported">
                    {language === "UR"
                      ? `${count(totalStations)} ${text.of} ${count(received)} ${text.receivedOf}`
                      : `${count(received)} ${text.of} ${count(totalStations)} ${text.receivedOf}`}
                  </span>
                  <span className="is-pending">{count(pending)} {text.stillPending}</span>
                </p>
              </header>
              <i aria-hidden="true"><em style={{ width: `${Math.min(100, progress)}%` }} /></i>
            </section>
          )}

          {stationId ? (
            candidateResults
          ) : (
            <div className="halqa-page-split">
              <section className="halqa-page-stations" aria-label={text.stations}>
                <header>
                  <div className="halqa-station-title">
                    <h2>{text.stations} ({tiles.length})</h2>
                    {filter ? (
                      <button type="button" className="halqa-station-show-all" onClick={() => setFilter("")}>{text.showAll}</button>
                    ) : null}
                  </div>
                  <section className="party-command-standings is-compact" aria-label={text.stations}>
                    {([
                      ["ahead", "↑", text.aheadFilter, counts.ahead],
                      ["behind", "↓", text.behindFilter, counts.behind],
                      ["tied", "=", text.equalFilter, counts.tied],
                      ["waiting", "○", text.waitingFilter, counts.waiting],
                      ["disputed", "!", text.disputedFilter, counts.disputed],
                    ] as const).map(([id, mark, label, value]) => (
                      <button
                        key={id}
                        type="button"
                        className={`is-${id}`}
                        aria-pressed={filter === id}
                        onClick={() => setFilter(filter === id ? "" : id)}
                      >
                        <span>{mark} {label}</span>
                        <strong>{value}</strong>
                      </button>
                    ))}
                  </section>
                  <input
                    value={query}
                    placeholder={text.search}
                    aria-label={text.search}
                    onChange={(event) => {
                      const updated = new URLSearchParams(params);
                      if (event.target.value) updated.set("q", event.target.value);
                      else updated.delete("q");
                      setParams(updated, { replace: true });
                    }}
                  />
                </header>
                {visibleTiles.length === 0 ? <p>{text.noMatch}</p> : null}
                <div className="halqa-page-grid">
                  {visibleTiles.map((row) => (
                    <button
                      key={row.station.pollingStationId}
                      type="button"
                      className={`station-mini${row.rank.length > 4 ? " is-compact" : ""}${row.station.countingFinal ? " is-final" : ""}${filter && row.kind !== filter ? " is-dimmed" : ""}`}
                      style={{ background: COLOR[row.kind], color: INK[row.kind] }}
                      aria-label={`${row.station.stationNumber} ${row.station.name}, ${row.rank}, ${formatTileMargin(row.margin, row.kind)}${row.station.countingFinal ? `, ${text.countingFinal}` : ""}`}
                      onClick={() => openStation(row.station.pollingStationId)}
                    >
                      <span dir="ltr">{row.station.stationNumber || "—"}</span>
                      <strong dir="ltr">{row.rank}</strong>
                      <small dir="ltr">{formatTileMargin(row.margin, row.kind)}</small>
                      {row.station.countingFinal ? <FinalMark /> : null}
                    </button>
                  ))}
                </div>
              </section>
              {candidateResults}
            </div>
          )}

          {stationId && selected ? (
            <section className="halqa-page-lower">
              <div>
                <article>
                  <h2>{text.agent}</h2>
                  {selected.assignedAgent && selected.assignedAgent !== "—" ? (
                    <div className="halqa-agent-row">
                      <strong>{selected.assignedAgent}</strong>
                      <AgentPhone phone={selected.assignedAgentPhone} missing={text.phoneMissing} chatLabel={text.chatWhatsApp} />
                    </div>
                  ) : (
                    <strong>{text.unassigned}</strong>
                  )}
                </article>
                <article>
                  <h2>{text.counting}</h2>
                  <p><span>{text.countingState}</span><strong>{displayHalqaStatusLabel(selected.countingStatusLabel, language) || "—"}</strong></p>
                  <p><span>{text.lastSubmission}</span><strong dir="ltr">{selected.submittedAt ? new Date(selected.submittedAt).toLocaleString(language === "UR" ? "ur-PK" : "en-PK") : "—"}</strong></p>
                  <p><span>{text.resultStatus}</span><strong>{selected.countingFinal ? text.finalResult : selected.reportingStatus === "reported" ? text.provisional : text.waiting}</strong></p>
                </article>
              </div>
              <article>
                <h2>{text.evidence}</h2>
                <p className="halqa-page-value">{displayHalqaStatusLabel(selected.form45EvidenceStatus, language) || "—"}</p>
                {files.length === 0 ? <p className="halqa-page-quiet">{text.noPhoto}</p> : null}
                <div className="halqa-page-photos">
                  {files.map((file, index) => (
                    <button key={file.id} type="button" className={photoId === file.id ? "is-open" : ""} onClick={() => void viewPhoto(file)}>
                      {text.viewPhoto}{files.length > 1 ? ` ${index + 1}` : ""}
                    </button>
                  ))}
                </div>
                {photoUrl ? (
                  <div className="halqa-page-photo-view">
                    <img src={photoUrl} alt={text.form45Photo} />
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => {
                        setPhotoUrl("");
                        setPhotoId("");
                      }}
                    >
                      {text.closePhoto}
                    </button>
                  </div>
                ) : null}
                <h3>{text.verification}</h3>
                <p className="halqa-page-value">{displayHalqaStatusLabel(selected.verificationStatusLabel || selected.verificationStatus, language) || "—"}</p>
                {reviewError ? <p className="halqa-page-quiet" role="alert">{reviewError}</p> : null}
                {canReview ? (
                  canVerify ? (
                    <div className="halqa-page-review">
                      <label>
                        {text.reason}
                        <textarea value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} />
                      </label>
                      <div>
                        <button type="button" className="button secondary" disabled={reviewing || selected.verificationStatus === "DISPUTED" || reason.trim().length < 3} onClick={() => void review("DISPUTED")}>{text.dispute}</button>
                        <button type="button" className="button primary" disabled={reviewing || selected.verificationStatus === "VERIFIED"} onClick={() => void review("VERIFIED")}>{text.verify}</button>
                      </div>
                    </div>
                  ) : <p className="halqa-page-quiet">{text.verifyWaiting}</p>
                ) : null}
              </article>
            </section>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
