import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, authStorage } from "../../shared/api/api";
import { compareStationNumbers } from "../registry/stationFilters";
import { clearAgentDraft, loadAgentDraft, saveAgentDraft } from "./agentDraft";
import { useAuth } from "../../app/providers/AuthContext";
import { Icon } from "../../shared/components/Icon";
import { useShell } from "../../app/layout/shellContext";
import { pageDir } from "../../shared/language/uiText";
import type { Language } from "../../shared/language/language";
import {
  agentAffiliationText,
  agentCountingLabel,
  agentForm45Label,
  agentHumanStatus,
  agentSubmitText,
  agentVoteText,
  fill,
} from "./agentSubmitLabels";
import { useDialogFocus } from "../../shared/a11y/useDialogFocus";

type ContestCandidate = {
  id: string;
  candidateName: string;
  partyName: string;
  candidateProfileId?: string | null;
  candidateProfile?: { id: string; organizationId: string | null } | null;
};

type Assignment = {
  id: string;
  contestId: string;
  pollingStationId: string;
  assignedByUser?: { id: string; fullName: string; role: string; candidateProfile?: { id: string } | null };
  pollingStation: {
    id: string;
    name: string;
    stationNumber: string;
    area?: string | null;
  };
  contest: {
    id: string;
    contestTitle: string;
    candidates: ContestCandidate[];
    constituency: {
      code: string;
      name: string;
      electionType?: { name: string } | null;
      election: { title: string; status: string; typeSelections?: { electionType: { name: string } }[] };
    };
  };
};

type EvidenceFile = {
  id: string;
  mimeType?: string;
  fileSize?: number;
  evidenceType?: string;
  createdAt?: string;
};

type PartySubmission = {
  id: string;
  reportKind?: string;
  isLatestAccepted?: boolean;
  voteEventKind?: string;
  incrementAmount?: number | null;
  previousTotal?: number | null;
  version?: number;
  contestId: string;
  pollingStationId: string;
  numericalStatus?: string;
  verificationStatus?: string;
  evidenceStatus?: string;
  submissionTime?: string;
  validBallots?: number;
  voteEntries?: { contestCandidateId: string; votesReceived: number; contestCandidate?: ContestCandidate }[];
  evidenceFiles?: EvidenceFile[];
  submittingUser?: { id: string; fullName: string };
  pollingStation?: { id?: string };
  contest?: { id?: string };
};

type Step = "form" | "review";

type CountingContestant = {
  id: string;
  ballotNumber?: number | null;
  displayName: string;
  affiliation?: string | null;
  partyName?: string | null;
  symbol?: string | null;
  cumulativeVotes: number | null;
  reported?: boolean;
};

type CountingStatusResponse = {
  countingStatus: "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED";
  countingStatusLabel: string;
  election: string;
  constituency: string;
  pollingStationNumber: string;
  pollingStationName: string;
  registeredVoters?: number;
  assignedCandidate: string;
  contestId: string;
  stationId: string;
  assignmentId: string;
  cumulativeVotes: number | null;
  totalReportedVotes?: number;
  ownContestantId?: string | null;
  contestants?: CountingContestant[];
  noVotesReported: boolean;
  currentResultId: string | null;
  currentVersion: number | null;
  lastSubmissionAt: string | null;
  form45EvidenceStatus: "Form-45 Attached" | "Form-45 Pending";
  countStatus?: "Counting In Progress" | "Final Submitted";
  evidenceReviewStatus?: string;
  evidenceUploadedAt?: string | null;
  evidenceFiles?: { id: string; submissionId: string; createdAt?: string | null }[];
  mismatch?: boolean;
  completedAt: string | null;
  canAddVotes: boolean;
  canComplete: boolean;
  canCorrect: boolean;
  finalStationResultAccepted?: boolean;
  finalStationResultId?: string | null;
  finalValidVotes?: number | null;
};

type CorrectStep = "idle" | "form" | "confirm";

function partyCandidate(assignment: Assignment, organizationId?: string | null): ContestCandidate | null {
  const candidates = assignment.contest?.candidates || [];
  const assignedProfileId = assignment.assignedByUser?.candidateProfile?.id;
  if (assignedProfileId) {
    const match = candidates.find((row) => row.candidateProfileId === assignedProfileId || row.candidateProfile?.id === assignedProfileId);
    if (match) return match;
  }
  if (organizationId) {
    const matches = candidates.filter((row) => row.candidateProfile?.organizationId === organizationId);
    if (matches.length === 1) return matches[0];
  }
  return null;
}

function submissionStationId(row: PartySubmission & { pollingStation?: { id?: string } }) {
  return row.pollingStationId || row.pollingStation?.id || "";
}

function submissionContestId(row: PartySubmission & { contest?: { id?: string } }) {
  return row.contestId || row.contest?.id || "";
}

function isPartyReport(row: PartySubmission) {
  return row.reportKind === "PARTY_REPORTED_CANDIDATE_VOTES";
}

function isLatestPartyReport(row: PartySubmission) {
  return isPartyReport(row) && row.isLatestAccepted !== false;
}

function voteCount(row?: PartySubmission | null) {
  if (!row) return 0;
  if (row.voteEntries?.length) return row.voteEntries.reduce((total, entry) => total + Number(entry.votesReceived || 0), 0);
  return Number(row.validBallots ?? 0);
}

function addedAmount(row: PartySubmission) {
  if (row.voteEventKind === "INCREMENT") return Number(row.incrementAmount ?? 0);
  return voteCount(row);
}

function affiliationText(row: { affiliation?: string | null; partyName?: string | null }, language: Language = "EN") {
  return agentAffiliationText(row, language);
}

function voteText(value: number | null | undefined, language: Language = "EN") {
  return agentVoteText(value, language);
}

function percentText(votes: number | null, share: string | null | undefined, total: number) {
  if (share) return share.endsWith("%") ? share : `${share}%`;
  if (votes === null || total <= 0) return "—";
  const tenths = Math.round((votes * 1000) / total);
  const whole = Math.trunc(tenths / 10);
  const fraction = Math.abs(tenths % 10);
  return fraction === 0 ? `${whole}%` : `${whole}.${fraction}%`;
}

function stationVoteCap(reported: number, registered: number | null | undefined, language: Language = "EN") {
  if (typeof registered !== "number" || reported <= registered) return "";
  return fill(agentSubmitText(language).voteCap, { reported, registered });
}

function collectAdditions(rows: CountingContestant[], raw: Record<string, string>, language: Language = "EN") {
  const text = agentSubmitText(language);
  const changes: { row: CountingContestant; added: number; updated: number }[] = [];
  for (const row of rows) {
    const value = (raw[row.id] ?? "").trim();
    if (!value) continue;
    if (!/^\d+$/.test(value)) {
      return { ok: false as const, message: fill(text.wholeNumber, { name: row.displayName }) };
    }
    const added = Number(value);
    const base = row.cumulativeVotes ?? 0;
    changes.push({ row, added, updated: base + added });
  }
  if (!changes.some((change) => change.added > 0 || change.row.cumulativeVotes === null)) {
    return {
      ok: false as const,
      message: text.needVotes,
    };
  }
  return { ok: true as const, changes };
}

function projectedVoteTotal(rows: CountingContestant[], changes: { row: CountingContestant; updated: number }[]) {
  return rows.reduce((total, row) => {
    const change = changes.find((item) => item.row.id === row.id);
    return total + (change ? change.updated : row.cumulativeVotes ?? 0);
  }, 0);
}

function humanStatus(row?: PartySubmission | null, language: Language = "EN") {
  if (!row) return agentSubmitText(language).notReported;
  return agentHumanStatus(row.numericalStatus, language);
}

function formatTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const PHOTO_MAX_BYTES = 8 * 1024 * 1024;

function validatePhoto(file: File, language: Language = "EN"): string {
  const text = agentSubmitText(language);
  if (!PHOTO_TYPES.has(file.type)) return text.photoType;
  if (file.size > PHOTO_MAX_BYTES) return text.photoSize;
  return "";
}

function incrementIdempotencyKey(assignmentId: string) {
  const storageKey = `ec_party_vote_inc_key_${assignmentId}`;
  const existing = sessionStorage.getItem(storageKey);
  if (existing) return existing;
  const next = crypto.randomUUID();
  sessionStorage.setItem(storageKey, next);
  return next;
}

function rotateIncrementIdempotencyKey(assignmentId: string) {
  const next = crypto.randomUUID();
  sessionStorage.setItem(`ec_party_vote_inc_key_${assignmentId}`, next);
  return next;
}

function finalIdempotencyKey(assignmentId: string) {
  const storageKey = `ec_final_snapshot_${assignmentId}`;
  const existing = sessionStorage.getItem(storageKey);
  if (existing) return existing;
  const next = crypto.randomUUID();
  sessionStorage.setItem(storageKey, next);
  return next;
}

function rotateFinalIdempotencyKey(assignmentId: string) {
  const next = crypto.randomUUID();
  sessionStorage.setItem(`ec_final_snapshot_${assignmentId}`, next);
  return next;
}

function FinalContestantTable({ review, language }: { review: FinalReview; language: Language }) {
  const text = agentSubmitText(language);
  return (
    <>
      <div className="agent-history-table-wrap">
        <table className="addition-review">
          <thead>
            <tr>
              <th>{text.ballot}</th>
              <th>{text.candidate}</th>
              <th>{text.affiliation}</th>
              <th>{text.votesCol}</th>
              <th>{text.share}</th>
            </tr>
          </thead>
          <tbody>
            {review.contestants.map((row) => (
              <tr key={row.id}>
                <td dir="ltr">{row.ballotNumber ?? "—"}</td>
                <td>{row.displayName}</td>
                <td>
                  {row.affiliation === "INDEPENDENT" ? text.independent : row.partyName || row.affiliation || "—"}
                  {row.symbol ? ` · ${row.symbol}` : ""}
                </td>
                <td dir="ltr">{voteText(row.votes, language)}</td>
                <td dir="ltr">{row.voteShare ? `${row.voteShare}%` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="agent-preview-line">
        {text.totalValid} <strong dir="ltr">{review.totalValidCandidateVotes}</strong>
      </p>
      {review.comparison.complete ? (
        <p className="agent-card-copy">
          {fill(text.comparisonLine, {
            standing: review.comparison.standingLabel || "",
            scope: review.comparison.comparisonScope,
            diff: review.comparison.voteDifference ?? "—",
            other: review.comparison.highestOpponentVotes ?? "—",
            share: review.comparison.voteShareDifference ?? text.unavailable,
          })}
        </p>
      ) : null}
    </>
  );
}

function correctionIdempotencyKey(assignmentId: string) {
  const storageKey = `ec_party_vote_corr_key_${assignmentId}`;
  const existing = sessionStorage.getItem(storageKey);
  if (existing) return existing;
  const next = crypto.randomUUID();
  sessionStorage.setItem(storageKey, next);
  return next;
}

function rotateCorrectionIdempotencyKey(assignmentId: string) {
  const next = crypto.randomUUID();
  sessionStorage.setItem(`ec_party_vote_corr_key_${assignmentId}`, next);
  return next;
}

function parseCumulativeVotes(raw: string, language: Language = "EN"): { ok: true; value: number } | { ok: false; message: string } {
  const text = agentSubmitText(language);
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, message: text.correctedTotal };
  if (!/^\d+$/.test(trimmed)) return { ok: false, message: text.nonNegative };
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < 0) return { ok: false, message: text.nonNegative };
  if (value > 100_000_000) return { ok: false, message: text.tooLarge };
  return { ok: true, value };
}

function countingStatusTone(status?: CountingStatusResponse["countingStatus"]) {
  if (status === "COMPLETED") return "is-ok";
  if (status === "IN_PROGRESS") return "is-progress";
  return "";
}

function form45Presentation(counting?: CountingStatusResponse | null) {
  const attached = counting?.form45EvidenceStatus === "Form-45 Attached" || Boolean(counting?.evidenceFiles?.length);
  const review = counting?.evidenceReviewStatus || "";
  if (review === "Verified") return { label: "Verified", tone: "is-ok" };
  if (review === "Verification Pending") return { label: "Verification Pending", tone: "is-progress" };
  if (attached || review === "Attached") return { label: "Attached", tone: "is-ok" };
  return { label: "Not attached", tone: "" };
}

function historySentence(row: PartySubmission, language: Language = "EN") {
  const text = agentSubmitText(language);
  if (row.voteEventKind === "CORRECTION") return text.correctedHistory;
  if (row.voteEventKind === "INITIAL") return fill(text.firstVotes, { n: addedAmount(row) });
  return fill(text.addedVotes, { n: addedAmount(row) });
}

function reportMeta(election: string, stationName: string, constituencyName: string, constituencyCode: string, candidate: string, electionType = "") {
  const station = stationName.trim().toLowerCase();
  const name = constituencyName.trim();
  const code = constituencyCode.trim();
  const typeName = electionType.trim();
  const bits: string[] = [];
  if (election.trim()) bits.push(election.trim());
  const nameRepeatsStation = Boolean(name) && name.toLowerCase() === station;
  const seat = name && !nameRepeatsStation ? (code && code !== name ? `${name} (${code})` : name) : code && code.toLowerCase() !== station ? code : "";
  if (seat || typeName) bits.push([seat, typeName].filter(Boolean).join(" · "));
  if (candidate.trim()) bits.push(candidate.trim());
  return bits.join(" · ");
}

type FinalReview = {
  alreadyAccepted: boolean;
  submissionId: string | null;
  provisionalResultId: string | null;
  provisionalVersion: number | null;
  agentName?: string;
  rosterVersion?: number | null;
  evidenceStatus?: string;
  readyToFinalize?: boolean;
  missingContestants?: string[];
  election: string;
  constituency: string;
  pollingStationNumber: string;
  pollingStationName: string;
  source: "accepted-final" | "cumulative-additions";
  totalValidCandidateVotes: number;
  comparison: {
    complete: boolean;
    comparisonScope: string;
    standingLabel: string | null;
    voteDifference: number | null;
    voteShareDifference: string | null;
    highestOpponentVotes: number | null;
  };
  contestants: {
    id: string;
    ballotNumber?: number | null;
    displayName: string;
    affiliation?: string | null;
    partyName?: string | null;
    symbol?: string | null;
    votes: number | null;
    voteShare: string | null;
  }[];
};

export function AgentSubmitVotesPage() {
  const { user } = useAuth();
  const { language } = useShell();
  const text = agentSubmitText(language);
  const languageRef = useRef(language);
  languageRef.current = language;
  const profile = user || authStorage.getUser();
  const restored = useRef(user ? loadAgentDraft(user.id) : null).current;
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<PartySubmission[]>([]);
  const [assignmentId, setAssignmentId] = useState(restored?.assignmentId || "");
  const [additions, setAdditions] = useState<Record<string, string>>(restored?.additions || {});
  const [step, setStep] = useState<Step>("form");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [accepted, setAccepted] = useState<PartySubmission | null>(null);
  const [pendingPhoto, setPendingPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState("");
  const [uploadedPreview, setUploadedPreview] = useState("");
  const [attachedNow, setAttachedNow] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [photoMessage, setPhotoMessage] = useState("");
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [counting, setCounting] = useState<CountingStatusResponse | null>(null);
  const [countingError, setCountingError] = useState("");
  const [completeOpen, setCompleteOpen] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [completeError, setCompleteError] = useState("");
  const [completeMessage, setCompleteMessage] = useState("");
  const [finalReview, setFinalReview] = useState<FinalReview | null>(null);
  const [acceptedReview, setAcceptedReview] = useState<FinalReview | null>(null);
  const [correctStep, setCorrectStep] = useState<CorrectStep>("idle");
  const [correctContestantId, setCorrectContestantId] = useState(restored?.correctContestantId || "");
  const [correctedVotes, setCorrectedVotes] = useState(restored?.correctedVotes || "");
  const [correctReason, setCorrectReason] = useState(restored?.correctReason || "");
  const [correctFieldError, setCorrectFieldError] = useState("");
  const [correctInvalid, setCorrectInvalid] = useState<"" | "votes" | "reason">("");
  const correctedVotesRef = useRef<HTMLInputElement>(null);
  const correctReasonRef = useRef<HTMLTextAreaElement>(null);
  const [correctError, setCorrectError] = useState("");
  const [correctMessage, setCorrectMessage] = useState("");
  const [correcting, setCorrecting] = useState(false);
  const draftDirty = Boolean(
    Object.values(additions).some((value) => value.trim()) ||
    correctedVotes ||
    correctReason,
  );
  useEffect(() => {
    if (!user) return;
    saveAgentDraft({
      userId: user.id,
      assignmentId,
      additions,
      correctedVotes,
      correctReason,
      correctContestantId,
    });
  }, [
    user,
    assignmentId,
    additions,
    correctedVotes,
    correctReason,
    correctContestantId,
  ]);
  useEffect(() => {
    if (!draftDirty) return;
    const onLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [draftDirty]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const assignmentIdRef = useRef(assignmentId);
  assignmentIdRef.current = assignmentId;
  const deskReadyRef = useRef(false);
  const submittingRef = useRef(false);
  const completingRef = useRef(false);
  const reviewDialogRef = useRef<HTMLDivElement>(null);
  const completeDialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus({
    open: step === "review",
    containerRef: reviewDialogRef,
    onClose: () => setStep("form"),
    canClose: !submitting,
  });
  useDialogFocus({
    open: completeOpen,
    containerRef: completeDialogRef,
    onClose: () => setCompleteOpen(false),
    canClose: !completing,
  });

  const refreshCounting = useCallback(async (targetAssignmentId: string, keepExisting = false) => {
    if (!targetAssignmentId) {
      setCounting(null);
      return null;
    }
    setCountingError("");
    try {
      const status = (await api.get(
        `/agents/results/counting-status?assignmentId=${encodeURIComponent(targetAssignmentId)}`,
      )) as CountingStatusResponse;
      setCounting(status);
      return status;
    } catch (err: unknown) {
      if (!keepExisting) setCounting(null);
      setCountingError(err instanceof Error ? err.message : agentSubmitText(languageRef.current).countingFailed);
      return null;
    }
  }, []);

  const load = useCallback(async (background = false) => {
    if (!background) {
      setLoading(true);
      setError("");
    }
    try {
      const [rows, history] = await Promise.all([
        api.get("/agents/results/assignments") as Promise<Assignment[]>,
        api.get("/agents/results/my-submissions") as Promise<PartySubmission[]>,
      ]);
      setAssignments(rows);
      setSubmissions(Array.isArray(history) ? history : []);
      const currentId = assignmentIdRef.current;
      const resolvedId = currentId && rows.some((row) => row.id === currentId) ? currentId : rows[0]?.id || "";
      setAssignmentId(resolvedId);
      deskReadyRef.current = rows.length > 0;
      if (resolvedId) {
        const status = await refreshCounting(resolvedId, background);
        if (background && !status) {
          setError(agentSubmitText(languageRef.current).refreshNeeded);
          return false;
        }
      }
      setError("");
      return true;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : agentSubmitText(languageRef.current).loadFailed;
      if (background && deskReadyRef.current) {
        setError(`${agentSubmitText(languageRef.current).refreshNeeded} ${message}`);
      } else {
        setError(message);
      }
      return false;
    } finally {
      if (!background) setLoading(false);
    }
  }, [refreshCounting]);

  useEffect(() => {
    void load();
  }, [load]);

  const assignment = useMemo(
    () => assignments.find((row) => row.id === assignmentId) || null,
    [assignments, assignmentId],
  );
  const [rosterState, setRosterState] = useState<"unknown" | "published" | "unpublished">("unknown");
  useEffect(() => {
    const contestId = assignment?.contestId;
    if (!contestId) {
      setRosterState("unknown");
      return;
    }
    let live = true;
    setRosterState("unknown");
    api
      .get(`/agents/results/published-roster?contestId=${encodeURIComponent(contestId)}`)
      .then(() => {
        if (live) setRosterState("published");
      })
      .catch(() => {
        if (live) setRosterState("unpublished");
      });
    return () => {
      live = false;
    };
  }, [assignment?.contestId]);
  const candidate = assignment ? partyCandidate(assignment, profile?.organizationId) : null;
  const stationHistory = useMemo(() => {
    if (!assignment) return [];
    return submissions
      .filter(
        (row) =>
          isPartyReport(row) &&
          submissionContestId(row) === assignment.contestId &&
          submissionStationId(row) === assignment.pollingStationId,
      )
      .sort((a, b) => {
        const left = a.submissionTime ? new Date(a.submissionTime).getTime() : 0;
        const right = b.submissionTime ? new Date(b.submissionTime).getTime() : 0;
        return right - left;
      });
  }, [assignment, submissions]);

  const existing = useMemo(() => {
    if (!assignment) return null;
    const fromServer = stationHistory.find((row) => isLatestPartyReport(row));
    if (fromServer) return fromServer;
    if (
      accepted &&
      isLatestPartyReport(accepted) &&
      submissionContestId(accepted) === assignment.contestId &&
      submissionStationId(accepted) === assignment.pollingStationId
    ) {
      return accepted;
    }
    return null;
  }, [accepted, assignment, stationHistory]);

  const contestantRows = counting?.contestants || [];
  const correctionRows =
    counting?.finalStationResultAccepted && acceptedReview?.contestants?.length
      ? acceptedReview.contestants.map((row) => ({
          id: row.id,
          ballotNumber: row.ballotNumber,
          displayName: row.displayName,
          affiliation: row.affiliation,
          partyName: row.partyName,
          symbol: row.symbol,
          cumulativeVotes: row.votes,
          share: row.voteShare,
        }))
      : contestantRows.map((row) => ({ ...row, share: null as string | null }));
  const finalResultRows = correctionRows.map((row) => ({
    id: row.id,
    displayName: row.displayName,
    affiliation: row.affiliation,
    partyName: row.partyName,
    symbol: row.symbol,
    votes: row.cumulativeVotes,
    share: "share" in row ? row.share : null,
  }));
  const finalResultTotal = finalResultRows.reduce((total, row) => total + (row.votes ?? 0), 0);
  const votesLocked = counting ? !counting.canAddVotes : false;
  const countingComplete = counting?.countingStatus === "COMPLETED";
  const totalReported =
    countingComplete && counting?.finalStationResultAccepted && finalResultRows.length
      ? finalResultTotal
      : counting
        ? counting.totalReportedVotes ?? contestantRows.reduce((total, row) => total + (row.cumulativeVotes ?? 0), 0)
        : voteCount(existing);
  const reportedAny = contestantRows.some((row) => row.cumulativeVotes !== null) || Boolean(existing) || (countingComplete && finalResultRows.some((row) => row.votes !== null));
  const previousTotal = counting?.cumulativeVotes ?? 0;
  const parsedAdditions = collectAdditions(contestantRows, additions, language);
  const reviewTotal = parsedAdditions.ok ? projectedVoteTotal(contestantRows, parsedAdditions.changes) : totalReported;
  const evidenceFiles = counting?.evidenceFiles?.length
    ? counting.evidenceFiles
    : stationHistory.flatMap((row) => (row.evidenceFiles || []).map((file) => ({ ...file, submissionId: row.id })));
  const latestEvidence = evidenceFiles[evidenceFiles.length - 1];
  const serverForm45 = form45Presentation(counting);
  const form45Status = attachedNow && serverForm45.label === "Not attached" ? { label: "Attached", tone: "is-ok" } : serverForm45;
  const uploadTargetId = counting?.finalStationResultId || null;
  const electionStatus = assignment?.contest.constituency.election.status;
  const electionOpen = electionStatus === "SCHEDULED" || electionStatus === "POLLING_ACTIVE";
  const blockReason = !assignment
    ? ""
    : electionStatus === "DRAFT"
      ? text.draftElection
      : electionStatus === "POLLING_CONCLUDED" || electionStatus === "ARCHIVED"
        ? text.closedElection
        : !electionOpen
          ? text.notOpen
          : !votesLocked && contestantRows.length === 0 && rosterState === "unpublished"
            ? text.unpublished
            : !votesLocked && contestantRows.length === 0 && countingError
              ? countingError
              : !votesLocked && contestantRows.length === 0 && rosterState === "published"
                ? text.listUnavailable
                : "";
  const waitingForList =
    Boolean(assignment) && electionOpen && !votesLocked && contestantRows.length === 0 && !blockReason && rosterState === "unknown";
  const canEnterVotes = Boolean(assignment) && electionOpen && !votesLocked && contestantRows.length > 0 && !blockReason;

  useEffect(() => {
    setFieldError((current) => {
      if (!current) return current;
      const parsed = collectAdditions(contestantRows, additions, language);
      if (!parsed.ok) return parsed.message;
      return stationVoteCap(projectedVoteTotal(contestantRows, parsed.changes), counting?.registeredVoters, language);
    });
    if (!correctFieldError) return;
    const parsed = parseCumulativeVotes(correctedVotes, language);
    if (!parsed.ok) {
      setCorrectInvalid("votes");
      setCorrectFieldError(parsed.message);
      return;
    }
    if (correctReason.trim().length < 3) {
      setCorrectInvalid("reason");
      setCorrectFieldError(agentSubmitText(language).reasonShort);
      return;
    }
    setCorrectFieldError(correctFieldError);
  }, [language]);

  useEffect(() => {
    if (correctStep !== "form" || !correctInvalid) return;
    const node = correctInvalid === "votes" ? correctedVotesRef.current : correctReasonRef.current;
    node?.focus();
  }, [correctInvalid, correctStep, correctFieldError]);

  useEffect(() => {
    if (!latestEvidence?.id || !latestEvidence.submissionId || pendingPhoto) return;
    let live = true;
    api
      .file(`/agents/results/${latestEvidence.submissionId}/evidence/${latestEvidence.id}`)
      .then(async (response) => {
        if (!response.ok) return;
        const blob = await response.blob();
        if (!live) return;
        const url = URL.createObjectURL(blob);
        setUploadedPreview((current) => {
          if (current.startsWith("blob:")) URL.revokeObjectURL(current);
          return url;
        });
        setAttachedNow(true);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [latestEvidence?.id, latestEvidence?.submissionId, pendingPhoto]);

  useEffect(() => {
    if (!pendingPhoto) {
      setPhotoPreview("");
      return;
    }
    const url = URL.createObjectURL(pendingPhoto);
    setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingPhoto]);

  useEffect(() => {
    if (!assignmentId || !counting?.finalStationResultAccepted) return;
    let live = true;
    api
      .get(`/agents/results/final-review?assignmentId=${encodeURIComponent(assignmentId)}`)
      .then((review: FinalReview) => {
        if (live) setAcceptedReview(review);
      })
      .catch(() => {
        if (live) setAcceptedReview(null);
      });
    return () => {
      live = false;
    };
  }, [assignmentId, counting?.finalStationResultAccepted, counting?.finalStationResultId]);

  function onStationChange(nextId: string) {
    setAssignmentId(nextId);
    setAdditions({});
    setFieldError("");
    setSubmitError("");
    setPendingPhoto(null);
    setUploadedPreview("");
    setAttachedNow(false);
    setPhotoError("");
    setPhotoMessage("");
    setUploadProgress(null);
    setStep("form");
    setCompleteOpen(false);
    setFinalReview(null);
    setAcceptedReview(null);
    setCompleteError("");
    setCompleteMessage("");
    setCorrectStep("idle");
    setCorrectedVotes("");
    setCorrectReason("");
    setCorrectFieldError("");
    setCorrectInvalid("");
    setCorrectError("");
    setCorrectMessage("");
    void refreshCounting(nextId);
  }

  function onPickPhoto(file: File | null) {
    setPhotoError("");
    setPhotoMessage("");
    if (!file) {
      setPendingPhoto(null);
      return;
    }
    const issue = validatePhoto(file, language);
    if (issue) {
      setPendingPhoto(null);
      setPhotoError(issue);
      return;
    }
    setPendingPhoto(file);
  }

  async function uploadPhoto(submissionId: string, file: File) {
    const issue = validatePhoto(file, language);
    if (issue) {
      setPhotoError(issue);
      return false;
    }
    setUploadingPhoto(true);
    setPhotoError("");
    setPhotoMessage("");
    setUploadProgress(0);
    try {
      const form = new FormData();
      form.append("file", file);
      const saved = await api.upload(`/agents/results/${submissionId}/evidence`, form, (percent) => {
        setUploadProgress(percent);
      });
      const updated = (await api.get(`/agents/results/${submissionId}`)) as PartySubmission;
      setAccepted((current) => (current && current.id === submissionId ? updated : current));
      setSubmissions((rows) => [updated, ...rows.filter((row) => row.id !== updated.id)]);
      setUploadedPreview((current) => {
        if (current.startsWith("blob:")) URL.revokeObjectURL(current);
        return URL.createObjectURL(file);
      });
      setAttachedNow(true);
      setPendingPhoto(null);
      setUploadProgress(100);
      setPhotoMessage(saved.message || text.photoAttached);
      if (assignmentId) await refreshCounting(assignmentId);
      return true;
    } catch (err: unknown) {
      setPhotoError(err instanceof Error ? err.message : text.uploadFailed);
      return false;
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function openPhoto(submissionId: string, evidenceId: string) {
    try {
      const res = await api.file(`/agents/results/${submissionId}/evidence/${evidenceId}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err: unknown) {
      setPhotoError(err instanceof Error ? err.message : text.openFailed);
    }
  }

  function onReview() {
    if (!canEnterVotes || submitting || error) return;
    const parsed = collectAdditions(contestantRows, additions, language);
    if (!parsed.ok) {
      setFieldError(parsed.message);
      return;
    }
    const projected = projectedVoteTotal(contestantRows, parsed.changes);
    const capMessage = stationVoteCap(projected, counting?.registeredVoters, language);
    if (capMessage) {
      setFieldError(capMessage);
      return;
    }
    setFieldError("");
    setSubmitError("");
    setStep("review");
  }

  async function onConfirm() {
    if (!assignment || !canEnterVotes || submittingRef.current || error) return;
    const parsed = collectAdditions(contestantRows, additions, language);
    if (!parsed.ok) {
      setFieldError(parsed.message);
      setStep("form");
      return;
    }
    const projected = projectedVoteTotal(contestantRows, parsed.changes);
    const capMessage = stationVoteCap(projected, counting?.registeredVoters, language);
    if (capMessage) {
      setSubmitError(capMessage);
      setStep("form");
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError("");
    try {
      const saved = (await api.post("/agents/results/candidate-votes/additions", {
        assignmentId: assignment.id,
        additions: parsed.changes.map((change) => ({ contestantId: change.row.id, votesAdded: change.added })),
        expectedVersion: counting?.currentVersion ?? undefined,
        idempotencyKey: incrementIdempotencyKey(assignment.id),
      })) as PartySubmission & { message?: string };
      setAccepted(saved);
      setSubmissions((rows) => [saved, ...rows.filter((row) => row.id !== saved.id)]);
      rotateIncrementIdempotencyKey(assignment.id);
      setAdditions({});
      setSubmitError("");
      setFieldError("");
      setStep("form");
      setCompleteMessage(saved.message || text.votesAdded);
      if (user) clearAgentDraft(user.id);
      await load(true);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : text.submitFailed;
      setSubmitError(message);
      if (message.includes("latest cumulative")) setStep("form");
      await load(true);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function openCompleteDialog() {
    if (!assignment || error || completing || completeOpen) return;
    setCompleteError("");
    setCompleteMessage("");
    setCompleting(true);
    try {
      const review = (await api.get(`/agents/results/final-review?assignmentId=${encodeURIComponent(assignment.id)}`)) as FinalReview;
      setFinalReview(review);
      setCompleteOpen(true);
    } catch (err: unknown) {
      setCompleteError(err instanceof Error ? err.message : text.reviewFailed);
    } finally {
      setCompleting(false);
    }
  }

  async function onConfirmCountingComplete() {
    if (!assignment || !finalReview || finalReview.alreadyAccepted || error || completingRef.current) return;
    if (!finalReview.provisionalResultId || finalReview.provisionalVersion == null) {
      setCompleteError(text.versionMissing);
      return;
    }
    const capMessage = stationVoteCap(finalReview.totalValidCandidateVotes, counting?.registeredVoters, language);
    if (capMessage) {
      setCompleteError(capMessage);
      return;
    }
    completingRef.current = true;
    setCompleting(true);
    setCompleteError("");
    setCompleteMessage("");
    try {
      const result = (await api.post("/agents/results/final-review", {
        assignmentId: assignment.id,
        expectedResultId: finalReview.provisionalResultId,
        expectedVersion: finalReview.provisionalVersion,
        idempotencyKey: finalIdempotencyKey(assignment.id),
      })) as FinalReview & { id?: string; replayed?: boolean; message?: string };
      rotateFinalIdempotencyKey(assignment.id);
      setAcceptedReview(result);
      setCompleteOpen(false);
      setCompleteMessage(result.message || text.finalAccepted);
      if (user) clearAgentDraft(user.id);
      const finalId = result.submissionId || result.id;
      if (pendingPhoto && finalId) await uploadPhoto(finalId, pendingPhoto);
      await load(true);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : text.confirmFailed;
      if (message.includes("latest cumulative total") || message.includes("changed")) {
        try {
          const review = (await api.get(`/agents/results/final-review?assignmentId=${encodeURIComponent(assignment.id)}`)) as FinalReview;
          setFinalReview(review);
          setCompleteError(text.totalsChanged);
        } catch {
          setCompleteError(message);
        }
      } else {
        setCompleteError(message);
      }
      await refreshCounting(assignment.id);
    } finally {
      completingRef.current = false;
      setCompleting(false);
    }
  }

  async function onCorrectConfirm() {
    if (!assignment || !counting?.canCorrect || counting.currentVersion == null || error) return;
    const parsed = parseCumulativeVotes(correctedVotes, language);
    if (!parsed.ok) {
      setCorrectFieldError(parsed.message);
      setCorrectInvalid("votes");
      setCorrectStep("form");
      return;
    }
    const reason = correctReason.trim();
    if (reason.length < 3) {
      setCorrectFieldError(text.reasonShort);
      setCorrectInvalid("reason");
      setCorrectStep("form");
      return;
    }
    const projected = correctionRows.reduce(
      (total, row) => total + (row.id === correctContestantId ? parsed.value : row.cumulativeVotes ?? 0),
      0,
    );
    const capMessage = stationVoteCap(projected, counting.registeredVoters, language);
    if (capMessage) {
      setCorrectFieldError(capMessage);
      setCorrectInvalid("votes");
      setCorrectStep("form");
      return;
    }
    setCorrecting(true);
    setCorrectError("");
    setCorrectMessage("");
    try {
      const finalLocked = Boolean(counting.finalStationResultAccepted);
      const saved = finalLocked
        ? await api.post("/agents/results/final-corrections", {
            assignmentId: assignment.id,
            contestantId: correctContestantId,
            correctedVotes: parsed.value,
            reason,
            idempotencyKey: correctionIdempotencyKey(assignment.id),
          })
        : ((await api.post("/agents/results/candidate-votes/correct-contestant", {
            assignmentId: assignment.id,
            contestantId: correctContestantId,
            expectedVersion: counting.currentVersion,
            correctedVotes: parsed.value,
            reason,
            idempotencyKey: correctionIdempotencyKey(assignment.id),
          })) as PartySubmission);
      rotateCorrectionIdempotencyKey(assignment.id);
      if (!finalLocked && saved && "id" in saved) {
        setAccepted(saved);
        setSubmissions((rows) => [saved, ...rows.filter((row) => row.id !== saved.id)]);
      }
      if (finalLocked) {
        const review = (await api.get(`/agents/results/final-review?assignmentId=${encodeURIComponent(assignment.id)}`)) as FinalReview;
        setAcceptedReview(review);
      }
      setCorrectStep("idle");
      setCorrectContestantId("");
      setCorrectedVotes("");
      setCorrectReason("");
      if (user) clearAgentDraft(user.id);
      setCorrectMessage(
        finalLocked
          ? text.resultCorrected
          : text.provisionalCorrected,
      );
      await load(true);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : text.correctionFailed;
      setCorrectError(message);
      await load(true);
    } finally {
      setCorrecting(false);
    }
  }

  function clearPendingPhoto() {
    setPendingPhoto(null);
    setPhotoError("");
    setPhotoMessage("");
    setUploadProgress(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  const evidenceCard = (
    <section className="agent-card agent-capture" aria-labelledby="form45-title">
      <div className="agent-card-head">
        <h2 id="form45-title">{text.form45}</h2>
        <span className={`agent-status ${form45Status.tone}`}>{agentForm45Label(form45Status.label, language)}</span>
      </div>
      {evidenceFiles.length ? (
        <ul className="agent-evidence-list">
          {evidenceFiles.map((file) => (
            <li key={file.id}>
              <button type="button" className="button secondary" onClick={() => void openPhoto(file.submissionId, file.id)}>
                {fill(text.viewEvidence, { time: formatTime(file.createdAt) })}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <input
        ref={fileInputRef}
        id="form45-file"
        className="agent-file-input"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => onPickPhoto(event.target.files?.[0] || null)}
        disabled={uploadingPhoto}
      />
      <button
        type="button"
        className="agent-capture-zone"
        disabled={uploadingPhoto}
        onClick={() => fileInputRef.current?.click()}
      >
        {pendingPhoto && photoPreview ? (
          <img src={photoPreview} alt={text.selectedPreview} />
        ) : uploadedPreview ? (
          <img src={uploadedPreview} alt={text.uploadedPreview} />
        ) : (
          <Icon name="camera" size={28} />
        )}
        <span>{form45Status.label === "Not attached" ? text.choosePhoto : text.replacePhoto}</span>
      </button>
      <p className="agent-help">{text.photoHint}</p>
      {pendingPhoto ? (
        <div className="agent-preview">
          <p>
            {text.selected} <strong dir="ltr">{pendingPhoto.name}</strong>
          </p>
          <div className="agent-inline-actions">
            <button type="button" className="button secondary" onClick={clearPendingPhoto} disabled={uploadingPhoto}>
              {text.removeSelection}
            </button>
            {uploadTargetId ? (
              <button
                type="button"
                className="button primary"
                disabled={uploadingPhoto}
                onClick={() => void uploadPhoto(uploadTargetId, pendingPhoto)}
              >
                {uploadingPhoto ? text.uploading : form45Status.label === "Not attached" ? text.uploadForm45 : text.replacePhoto}
              </button>
            ) : (
              <p className="agent-help">{text.photoLater}</p>
            )}
          </div>
        </div>
      ) : null}
      {uploadingPhoto || uploadProgress !== null ? (
        <div className="agent-progress">
          <div className="agent-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadProgress || 0} aria-label={text.uploadProgress}>
            <span style={{ width: `${uploadProgress || 0}%` }} />
          </div>
          <p>{uploadingPhoto ? `${text.uploading} ${uploadProgress || 0}%` : uploadProgress === 100 ? text.uploadComplete : null}</p>
        </div>
      ) : null}
      {photoError ? (
        <p className="agent-error" role="alert">
          {photoError} {text.tryUploadAgain}
        </p>
      ) : null}
      {photoMessage ? (
        <p className="agent-ok" role="status">
          {photoMessage}
        </p>
      ) : null}
    </section>
  );

  const electionTitle = counting?.election || assignment?.contest.constituency.election.title || "";
  const electionType = assignment?.contest.constituency.electionType?.name
    || (assignment?.contest.constituency.election.typeSelections || [])
      .map((selection) => selection.electionType.name)
      .filter((name) => !["general election", "by-election", "by-election (zimni intikhab)", "local government election"].includes(name.trim().toLowerCase()))
      .join(", ")
    || "";
  const stationNumber = counting?.pollingStationNumber || assignment?.pollingStation.stationNumber || "";
  const stationName = counting?.pollingStationName || assignment?.pollingStation.name || "";
  const assignedCandidate = counting?.assignedCandidate || candidate?.candidateName || "";
  const correctionPanel = counting?.canCorrect ? (
    <section className="agent-correction" aria-label={text.correctResult}>
      {correctMessage ? (
        <p className="agent-ok" role="status">
          {correctMessage}
        </p>
      ) : null}
      {correctStep === "confirm" ? (
        <>
          <dl className="agent-preview-facts">
            <div>
              <dt>{text.pollingStation}</dt>
              <dd>
                <span dir="ltr">{counting.pollingStationNumber}</span> · {counting.pollingStationName}
              </dd>
            </div>
            <div>
              <dt>{text.contestant}</dt>
              <dd>{correctionRows.find((row) => row.id === correctContestantId)?.displayName}</dd>
            </div>
            <div>
              <dt>{text.currentCount}</dt>
              <dd dir="ltr">{voteText(correctionRows.find((row) => row.id === correctContestantId)?.cumulativeVotes, language)}</dd>
            </div>
            <div>
              <dt>{text.correctedTotalLabel}</dt>
              <dd dir="ltr">{correctedVotes}</dd>
            </div>
            <div>
              <dt>{text.difference}</dt>
              <dd dir="ltr">{Number(correctedVotes) - (correctionRows.find((row) => row.id === correctContestantId)?.cumulativeVotes ?? 0)}</dd>
            </div>
            <div>
              <dt>{text.reason}</dt>
              <dd>{correctReason}</dd>
            </div>
          </dl>
          {correctError ? <p className="agent-error" role="alert">{correctError}</p> : null}
          <div className="agent-actions">
            <button type="button" className="button secondary" onClick={() => setCorrectStep("form")} disabled={correcting}>{text.back}</button>
            <button type="button" className="button primary" onClick={() => void onCorrectConfirm()} disabled={correcting || Boolean(error)}>
              {correcting ? text.savingCorrection : text.saveCorrection}
            </button>
          </div>
        </>
      ) : correctStep === "form" ? (
        <>
          <label className="agent-station-select">
            <span>{text.contestant}</span>
            <select value={correctContestantId} onChange={(event) => setCorrectContestantId(event.target.value)}>
              <option value="">{text.selectContestant}</option>
              {correctionRows
                .filter((row) => row.cumulativeVotes !== null)
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.ballotNumber ?? "—"}. {row.displayName} · {voteText(row.cumulativeVotes, language)}
                  </option>
                ))}
            </select>
          </label>
          {correctContestantId ? (
            <p className="agent-card-copy">
              {text.currentCountLine} <strong dir="ltr">{voteText(correctionRows.find((row) => row.id === correctContestantId)?.cumulativeVotes, language)}</strong>
            </p>
          ) : null}
          <label className="agent-vote-field agent-vote-field-sm">
            <span>{text.correctedTotalLabel}</span>
            <input
              ref={correctedVotesRef}
              id="corrected-votes"
              inputMode="numeric"
              pattern="[0-9]*"
              dir="ltr"
              value={correctedVotes}
              onChange={(event) => {
                setCorrectedVotes(event.target.value.replace(/[^\d]/g, ""));
                setCorrectFieldError("");
                setCorrectInvalid("");
              }}
              aria-invalid={correctInvalid === "votes"}
              aria-describedby={correctInvalid === "votes" ? "correct-votes-error" : undefined}
            />
            {correctInvalid === "votes" && correctFieldError ? <p id="correct-votes-error" className="agent-error" role="alert">{correctFieldError}</p> : null}
          </label>
          <label className="agent-station-select">
            <span>{text.reasonForCorrection}</span>
            <textarea
              ref={correctReasonRef}
              id="correct-reason"
              rows={3}
              value={correctReason}
              onChange={(event) => {
                setCorrectReason(event.target.value);
                setCorrectFieldError("");
                setCorrectInvalid("");
              }}
              aria-invalid={correctInvalid === "reason"}
              aria-describedby={correctInvalid === "reason" ? "correct-reason-error" : undefined}
            />
          </label>
          {correctInvalid === "reason" && correctFieldError ? <p id="correct-reason-error" className="agent-error" role="alert">{correctFieldError}</p> : null}
          {correctError ? <p className="agent-error" role="alert">{correctError}</p> : null}
          <div className="agent-inline-actions">
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setCorrectStep("idle");
                setCorrectedVotes("");
                setCorrectReason("");
                setCorrectFieldError("");
                setCorrectInvalid("");
              }}
            >
              {text.cancel}
            </button>
            <button type="button" className="button primary" onClick={() => void onCorrectConfirm()} disabled={correcting || Boolean(error)}>
              {correcting ? text.savingCorrection : text.saveCorrection}
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          className="button secondary agent-primary-btn"
          onClick={() => {
            setCorrectStep("form");
            setCorrectContestantId("");
            setCorrectedVotes("");
            setCorrectError("");
          }}
          disabled={step === "review" || submitting || Boolean(error)}
        >
          {counting.finalStationResultAccepted ? text.correctResult : text.correctCount}
        </button>
      )}
    </section>
  ) : null;

  const metaLine = reportMeta(
    electionTitle,
    stationName,
    assignment?.contest.constituency.name || "",
    assignment?.contest.constituency.code || "",
    assignedCandidate,
    electionType,
  );

  return (
    <div className="agent-desk" dir={pageDir(language)}>
      <header className="agent-report-head">
        <div>
          <h1 id="agent-vote-title">{stationNumber ? <>{language === "UR" ? "اسٹیشن " : "Station "}<span dir="ltr">{stationNumber}</span></> : text.yourStation}</h1>
          {stationName ? <p className="agent-station-name">{stationName}</p> : null}
          {metaLine ? <p className="agent-meta-line" dir="ltr">{metaLine}</p> : null}
        </div>
      </header>

      {loading ? (
        <div className="agent-card" role="status">
          <p>{text.loading}</p>
        </div>
      ) : error && !assignments.length ? (
        <div className="agent-card" role="alert">
          <p>{error}</p>
          <button type="button" className="button primary" onClick={() => void load()}>
            {text.retry}
          </button>
        </div>
      ) : !assignments.length ? (
        <div className="agent-card" role="status">
          <p>{text.noAssignment}</p>
        </div>
      ) : (
        <>
          {error ? (
            <div className="agent-card" role="alert">
              <p>{error}</p>
              <button type="button" className="button primary" onClick={() => void load(true)}>
                {text.retry}
              </button>
            </div>
          ) : null}
          <div className="agent-pills" role="status">
            <span className={`agent-pill${reportedAny ? " is-ok" : ""}`}>
              <span>{text.votes}</span>
              <strong dir="ltr">{reportedAny ? totalReported : text.notReported}</strong>
            </span>
            {typeof counting?.registeredVoters === "number" ? (
              <span className="agent-pill">
                <span>{text.registeredVoters}</span>
                <strong dir="ltr">{counting.registeredVoters}</strong>
              </span>
            ) : null}
            <span className={`agent-pill${form45Status.tone ? ` ${form45Status.tone}` : ""}${form45Status.label === "Attached" ? " is-ok" : ""}`}>
              <span>{text.form45}</span>
              <strong>{agentForm45Label(form45Status.label, language)}</strong>
            </span>
          </div>
          {assignments.length > 1 ? (
            <label className="agent-station-select">
              <span>{text.authorizedStation}</span>
              <select value={assignmentId} onChange={(event) => onStationChange(event.target.value)} disabled={step === "review"}>
                {[...assignments].sort((left, right) => compareStationNumbers(left.pollingStation.stationNumber, right.pollingStation.stationNumber)).map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.pollingStation.stationNumber} · {row.pollingStation.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="agent-desk-grid">
            <div className="agent-desk-main">
            <section className={`agent-card agent-card-primary${votesLocked ? " agent-card-final" : ""}${blockReason && blockReason !== countingError ? " agent-state-card" : ""}`} aria-labelledby="vote-reporting-title">
              <div className="agent-card-head">
                <h2 id="vote-reporting-title">{canEnterVotes ? text.addNewVotes : votesLocked ? text.finalResults : text.votes}</h2>
                {counting && !blockReason ? (
                  <span className={`agent-status ${countingStatusTone(counting.countingStatus)}`}>{agentCountingLabel(counting.countingStatusLabel, language)}</span>
                ) : null}
              </div>
              {completeMessage ? (
                <p className="agent-ok" role="status">
                  {completeMessage}
                </p>
              ) : null}
              {completeError && !completeOpen ? (
                <p className="agent-error" role="alert">
                  {completeError}
                </p>
              ) : null}
              {waitingForList ? <p className="agent-help">{text.checkingList}</p> : null}
              {blockReason ? (
                blockReason === countingError ? (
                  <>
                    <p className="agent-error" role="alert">
                      {countingError}
                    </p>
                    <button type="button" className="button secondary" onClick={() => void refreshCounting(assignmentId)}>
                      {text.tryAgain}
                    </button>
                  </>
                ) : (
                  <p className="agent-block">{blockReason}</p>
                )
              ) : null}
              {votesLocked && !blockReason ? (
                <>
                  <p className="agent-final-note">{text.lockedNote}</p>
                  {finalResultRows.length ? (
                    <ul className="final-results">
                      {finalResultRows.map((row) => {
                        const own = row.affiliation === "OWN_PARTY" || row.id === counting?.ownContestantId;
                        const detail = [affiliationText(row, language), row.symbol].filter(Boolean).join(" · ");
                        return (
                          <li key={row.id} className={own ? "is-own" : undefined}>
                            <div className="final-result-name">
                              <strong>{row.displayName}</strong>
                              {detail ? <small>{detail}</small> : null}
                            </div>
                            <div className="final-result-votes">
                              <strong dir="ltr">{voteText(row.votes, language)}</strong>
                              <span dir="ltr">{percentText(row.votes, row.share, finalResultTotal)}</span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                  <p className="final-results-total"><span>{text.totalReported}</span><strong dir="ltr">{finalResultRows.length ? finalResultTotal : "—"}</strong></p>
                  {correctionPanel}
                </>
              ) : null}
              {canEnterVotes ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    onReview();
                  }}
                  noValidate
                >
                  <p className="agent-help">{text.addHelp}</p>
                  <ol className="addition-list">
                    {contestantRows.map((row) => {
                      const raw = additions[row.id] ?? "";
                      const added = /^\d+$/.test(raw) ? Number(raw) : null;
                      const updated = added === null ? voteText(row.cumulativeVotes, language) : (row.cumulativeVotes ?? 0) + added;
                      return (
                        <li key={row.id} className={row.id === counting?.ownContestantId ? "is-own" : undefined}>
                          <div className="addition-name">
                            <strong>
                              {row.ballotNumber ?? "—"}. {row.displayName}
                            </strong>
                            <small>
                              {affiliationText(row, language)}
                              {row.symbol ? ` · ${row.symbol}` : ""}
                              {" · "}{fill(text.previous, { value: voteText(row.cumulativeVotes, language) })}
                              {added !== null ? ` · ${fill(text.afterEntry, { value: updated })}` : ""}
                            </small>
                          </div>
                          <label>
                            <span className="agent-sr">{text.newVotes}</span>
                            <input
                              inputMode="numeric"
                              autoComplete="off"
                              dir="ltr"
                              aria-label={fill(text.newVotesFor, { name: row.displayName })}
                              aria-invalid={Boolean(fieldError)}
                              aria-describedby={fieldError ? "new-votes-error" : undefined}
                              value={raw}
                              disabled={submitting || Boolean(error)}
                              onChange={(event) => {
                                setAdditions((current) => ({ ...current, [row.id]: event.target.value.replace(/\D/g, "") }));
                                setFieldError("");
                              }}
                            />
                          </label>
                        </li>
                      );
                    })}
                  </ol>
                  {fieldError ? (
                    <p id="new-votes-error" className="agent-error" role="alert">
                      {fieldError}
                    </p>
                  ) : null}
                  {submitError ? (
                    <p className="agent-error" role="alert">
                      {submitError}
                    </p>
                  ) : null}
                  <button type="submit" className="button primary agent-primary-btn" disabled={submitting || Boolean(error)}>
                    {text.reviewAdd}
                  </button>
                </form>
              ) : null}
            </section>
            {counting?.canComplete || counting?.countingStatus === "COMPLETED" ? (
              <section className="agent-card agent-finalize" aria-labelledby="complete-counting-title">
                <h2 id="complete-counting-title">{text.completeCounting}</h2>
                <p className="agent-card-copy">
                  {counting.countingStatus === "COMPLETED"
                    ? text.countingCompleteLocked
                    : fill(text.countingStatusCopy, { status: agentCountingLabel(counting.countingStatusLabel, language) })}
                </p>
                {counting.canComplete ? (
                  <button
                    type="button"
                    className="button secondary agent-finalize-btn"
                    onClick={openCompleteDialog}
                    disabled={step === "review" || submitting || Boolean(error)}
                  >
                    {text.markComplete}
                  </button>
                ) : null}
              </section>
            ) : null}
            {stationHistory.length ? (
            <section className="agent-card agent-history">
              <h2>{text.earlier}</h2>
              <ul className="agent-history-list">
                {stationHistory.map((row) => (
                  <li key={row.id}>
                    <strong>{historySentence(row, language)}</strong>
                    <span>
                      {formatTime(row.submissionTime)} · {humanStatus(row, language)}
                    </span>
                    {row.voteEntries && row.voteEntries.length > 1 ? (
                      <ul className="addition-history">
                        {row.voteEntries.map((entry) => (
                          <li key={entry.contestCandidateId}>
                            {entry.contestCandidate?.candidateName || text.contestant}: <span dir="ltr">{entry.votesReceived}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                ))}
              </ul>
              {!votesLocked ? correctionPanel : null}
            </section>
            ) : null}
          </div>
          <div className="agent-desk-side">
            {evidenceCard}
          </div>
        </div>

          {step === "review" && canEnterVotes && parsedAdditions.ok ? (
            <div className="agent-review-layer" role="dialog" aria-modal="true" aria-labelledby="review-votes-title">
              <button type="button" className="agent-review-scrim" aria-label={text.backToEntry} onClick={() => { if (!submitting) setStep("form"); }} />
              <div ref={reviewDialogRef} className="agent-review-dialog">
                <h2 id="review-votes-title">{text.reviewNew}</h2>
                <p>{text.reviewHelp}</p>
                <ul className="agent-review-cards">
                  {parsedAdditions.changes.map((change) => (
                    <li key={change.row.id}>
                      <strong>{change.row.ballotNumber ?? "—"}. {change.row.displayName}</strong>
                      <small>{affiliationText(change.row, language)}{change.row.symbol ? ` · ${change.row.symbol}` : ""}</small>
                      <span>{text.previousLabel} <b dir="ltr">{voteText(change.row.cumulativeVotes, language)}</b></span>
                      <span>{text.newVotesLabel} <b dir="ltr">+{change.added}</b></span>
                      <span>{text.updatedTotal} <b dir="ltr">{change.updated}</b></span>
                    </li>
                  ))}
                </ul>
                <p className="agent-review-total">{text.updatedReported} <strong dir="ltr">{reviewTotal}</strong></p>
                {submitError ? <p className="agent-error" role="alert">{submitError}</p> : null}
                <div className="agent-review-actions">
                  <button type="button" className="button secondary" onClick={() => setStep("form")} disabled={submitting}>
                    {text.back}
                  </button>
                  <button type="button" className="button primary" onClick={() => void onConfirm()} disabled={submitting || Boolean(error)}>
                    {submitting ? text.adding : text.confirmAdd}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {completeOpen && finalReview ? (
            <div className="agent-complete-modal-layer" role="dialog" aria-modal="true" aria-labelledby="agent-complete-title">
              <button type="button" className="agent-complete-modal-scrim" aria-label={text.closeDialog} onClick={() => { if (!completing) setCompleteOpen(false); }} />
              <div ref={completeDialogRef} className="agent-complete-modal is-wide">
                <h2 id="agent-complete-title">{text.reviewFinal}</h2>
                <p className="agent-complete-warning">{text.completeWarning} {text.latestTotals}</p>
                <dl className="agent-preview-facts">
                  <div>
                    <dt>{text.election}</dt>
                    <dd>{finalReview.election}</dd>
                  </div>
                  <div>
                    <dt>{text.constituency}</dt>
                    <dd dir="ltr">{finalReview.constituency}</dd>
                  </div>
                  <div>
                    <dt>{text.pollingStation}</dt>
                    <dd>
                      <span dir="ltr">{finalReview.pollingStationNumber}</span> · {finalReview.pollingStationName}
                    </dd>
                  </div>
                  <div>
                    <dt>{text.agent}</dt>
                    <dd>{finalReview.agentName || text.pollingAgent}</dd>
                  </div>
                  <div>
                    <dt>{text.rosterVersion}</dt>
                    <dd dir="ltr">{finalReview.rosterVersion ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>{text.form45Evidence}</dt>
                    <dd>{agentForm45Label(finalReview.evidenceStatus || "Form-45 Pending", language)}</dd>
                  </div>
                </dl>
                {finalReview.missingContestants?.length ? (
                  <p className="agent-error" role="alert">
                    {fill(text.missingContestants, { names: finalReview.missingContestants.join(", ") })}
                  </p>
                ) : null}
                <FinalContestantTable review={finalReview} language={language} />
                {completeError ? (
                  <p className="agent-error" role="alert">
                    {completeError}
                  </p>
                ) : null}
                <div className="agent-actions">
                  <button type="button" className="button secondary" onClick={() => setCompleteOpen(false)} disabled={completing}>
                    {text.cancel}
                  </button>
                  <button type="button" className="button primary" onClick={() => void onConfirmCountingComplete()} disabled={completing || Boolean(error) || finalReview.alreadyAccepted || finalReview.readyToFinalize === false}>
                    {completing ? text.confirming : text.confirmFinal}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
