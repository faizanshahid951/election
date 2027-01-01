import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, authStorage } from "../../shared/api/api";
import { compareStationNumbers } from "../registry/stationFilters";
import { clearAgentDraft, loadAgentDraft, saveAgentDraft } from "./agentDraft";
import { useAuth } from "../../app/providers/AuthContext";
import { Icon } from "../../shared/components/Icon";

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

const COUNTING_COMPLETE_WARNING =
  "Confirm that you have finished reporting newly counted votes for this polling station. After confirmation, normal vote additions will be locked. You may still upload Form-45 evidence and request an authorized correction.";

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

function affiliationText(row: { affiliation?: string | null; partyName?: string | null }) {
  if (row.affiliation === "OWN_PARTY") return row.partyName || "Your party";
  if (row.affiliation === "INDEPENDENT") return "Independent";
  return row.partyName || "Opposing party";
}

function voteText(value: number | null | undefined) {
  return value === null || value === undefined ? "Not reported" : String(value);
}

function percentText(votes: number | null, share: string | null | undefined, total: number) {
  if (share) return share.endsWith("%") ? share : `${share}%`;
  if (votes === null || total <= 0) return "—";
  const tenths = Math.round((votes * 1000) / total);
  const whole = Math.trunc(tenths / 10);
  const fraction = Math.abs(tenths % 10);
  return fraction === 0 ? `${whole}%` : `${whole}.${fraction}%`;
}

function stationVoteCap(reported: number, registered: number | null | undefined) {
  if (typeof registered !== "number" || reported <= registered) return "";
  return `Reported votes (${reported}) cannot exceed this polling station's registered voters (${registered}).`;
}

function collectAdditions(rows: CountingContestant[], raw: Record<string, string>) {
  const changes: { row: CountingContestant; added: number; updated: number }[] = [];
  for (const row of rows) {
    const value = (raw[row.id] ?? "").trim();
    if (!value) continue;
    if (!/^\d+$/.test(value)) {
      return { ok: false as const, message: `Enter a whole number for ${row.displayName}, or leave the field blank.` };
    }
    const added = Number(value);
    const base = row.cumulativeVotes ?? 0;
    changes.push({ row, added, updated: base + added });
  }
  if (!changes.some((change) => change.added > 0 || change.row.cumulativeVotes === null)) {
    return {
      ok: false as const,
      message: "Enter new votes for at least one contestant. A blank field is skipped, and zero does not reset a recorded total.",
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

function humanStatus(row?: PartySubmission | null) {
  if (!row) return "Not reported";
  const status = row.numericalStatus || "";
  if (status === "PROVISIONAL_ACCEPTED") return "Provisional";
  if (status === "SUPERSEDED") return "Superseded";
  return status.replace(/_/g, " ") || "Provisional";
}

function formatTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const PHOTO_MAX_BYTES = 8 * 1024 * 1024;

function validatePhoto(file: File): string {
  if (!PHOTO_TYPES.has(file.type)) return "Form-45 evidence must be a JPEG, PNG, or WebP image.";
  if (file.size > PHOTO_MAX_BYTES) return "Form-45 evidence must be 8 MB or smaller.";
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

function FinalContestantTable({ review }: { review: FinalReview }) {
  return (
    <>
      <div className="agent-history-table-wrap">
        <table className="addition-review">
          <thead>
            <tr>
              <th>Ballot</th>
              <th>Candidate</th>
              <th>Affiliation</th>
              <th>Votes</th>
              <th>Share</th>
            </tr>
          </thead>
          <tbody>
            {review.contestants.map((row) => (
              <tr key={row.id}>
                <td>{row.ballotNumber ?? "—"}</td>
                <td>{row.displayName}</td>
                <td>
                  {row.affiliation === "INDEPENDENT" ? "Independent" : row.partyName || row.affiliation || "—"}
                  {row.symbol ? ` · ${row.symbol}` : ""}
                </td>
                <td>{voteText(row.votes)}</td>
                <td>{row.voteShare ? `${row.voteShare}%` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="agent-preview-line">
        Total valid candidate votes: <strong>{review.totalValidCandidateVotes}</strong>
      </p>
      {review.comparison.complete ? (
        <p className="agent-card-copy">
          {review.comparison.standingLabel}. {review.comparison.comparisonScope}. Vote difference {review.comparison.voteDifference}. Highest other total {review.comparison.highestOpponentVotes ?? "—"}. Vote-share difference {review.comparison.voteShareDifference ?? "unavailable"} percentage points.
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

function parseCumulativeVotes(raw: string): { ok: true; value: number } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, message: "Enter the corrected cumulative vote total." };
  if (!/^\d+$/.test(trimmed)) return { ok: false, message: "Votes must be a non-negative whole number." };
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < 0) return { ok: false, message: "Votes must be a non-negative whole number." };
  if (value > 100_000_000) return { ok: false, message: "That vote count is too large to submit." };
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

function historySentence(row: PartySubmission) {
  if (row.voteEventKind === "CORRECTION") return "Corrected a recorded total";
  if (row.voteEventKind === "INITIAL") return `Recorded the first votes (+${addedAmount(row)})`;
  return `Added ${addedAmount(row)} new votes`;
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
      setCountingError(err instanceof Error ? err.message : "Could not load counting status.");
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
          setError("The displayed data needs refreshing.");
          return false;
        }
      }
      setError("");
      return true;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not load your assignment.";
      if (background && deskReadyRef.current) {
        setError(`The displayed data needs refreshing. ${message}`);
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
  const parsedAdditions = collectAdditions(contestantRows, additions);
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
      ? "This election is still a draft."
      : electionStatus === "POLLING_CONCLUDED" || electionStatus === "ARCHIVED"
        ? "This election is closed."
        : !electionOpen
          ? "This election is not open for results."
          : !votesLocked && contestantRows.length === 0 && rosterState === "unpublished"
            ? "Your party has not published the contestant list yet."
            : !votesLocked && contestantRows.length === 0 && countingError
              ? countingError
              : !votesLocked && contestantRows.length === 0 && rosterState === "published"
                ? "The contestant list is not available for this station yet."
                : "";
  const waitingForList =
    Boolean(assignment) && electionOpen && !votesLocked && contestantRows.length === 0 && !blockReason && rosterState === "unknown";
  const canEnterVotes = Boolean(assignment) && electionOpen && !votesLocked && contestantRows.length > 0 && !blockReason;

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
    const issue = validatePhoto(file);
    if (issue) {
      setPendingPhoto(null);
      setPhotoError(issue);
      return;
    }
    setPendingPhoto(file);
  }

  async function uploadPhoto(submissionId: string, file: File) {
    const issue = validatePhoto(file);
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
      setPhotoMessage(saved.message || "Form-45 photo attached. Vote counts were not changed.");
      if (assignmentId) await refreshCounting(assignmentId);
      return true;
    } catch (err: unknown) {
      setPhotoError(err instanceof Error ? err.message : "Photo upload failed.");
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
      setPhotoError(err instanceof Error ? err.message : "Could not open the photo.");
    }
  }

  function onReview() {
    if (!canEnterVotes || submitting || error) return;
    const parsed = collectAdditions(contestantRows, additions);
    if (!parsed.ok) {
      setFieldError(parsed.message);
      return;
    }
    const projected = projectedVoteTotal(contestantRows, parsed.changes);
    const capMessage = stationVoteCap(projected, counting?.registeredVoters);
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
    const parsed = collectAdditions(contestantRows, additions);
    if (!parsed.ok) {
      setFieldError(parsed.message);
      setStep("form");
      return;
    }
    const projected = projectedVoteTotal(contestantRows, parsed.changes);
    const capMessage = stationVoteCap(projected, counting?.registeredVoters);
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
      setCompleteMessage(saved.message || "Provisional votes added.");
      if (user) clearAgentDraft(user.id);
      await load(true);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Submission failed.";
      setSubmitError(message);
      if (message.includes("latest cumulative")) setStep("form");
      await load(true);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function openCompleteDialog() {
    if (!assignment || error) return;
    setCompleteError("");
    setCompleteMessage("");
    setCompleting(true);
    try {
      const review = (await api.get(`/agents/results/final-review?assignmentId=${encodeURIComponent(assignment.id)}`)) as FinalReview;
      setFinalReview(review);
      setCompleteOpen(true);
    } catch (err: unknown) {
      setCompleteError(err instanceof Error ? err.message : "Could not load the final review.");
    } finally {
      setCompleting(false);
    }
  }

  async function onConfirmCountingComplete() {
    if (!assignment || !finalReview || finalReview.alreadyAccepted || error) return;
    if (!finalReview.provisionalResultId || finalReview.provisionalVersion == null) {
      setCompleteError("Accepted result version is missing. Refresh and try again.");
      return;
    }
    const capMessage = stationVoteCap(finalReview.totalValidCandidateVotes, counting?.registeredVoters);
    if (capMessage) {
      setCompleteError(capMessage);
      return;
    }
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
      setCompleteMessage(result.message || "Final station result accepted. New vote additions are now locked.");
      if (user) clearAgentDraft(user.id);
      const finalId = result.submissionId || result.id;
      if (pendingPhoto && finalId) await uploadPhoto(finalId, pendingPhoto);
      await load(true);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not confirm the final result.";
      if (message.includes("latest cumulative total") || message.includes("changed")) {
        try {
          const review = (await api.get(`/agents/results/final-review?assignmentId=${encodeURIComponent(assignment.id)}`)) as FinalReview;
          setFinalReview(review);
          setCompleteError("The totals changed. Review the updated counts, then confirm again.");
        } catch {
          setCompleteError(message);
        }
      } else {
        setCompleteError(message);
      }
      await refreshCounting(assignment.id);
    } finally {
      setCompleting(false);
    }
  }

  async function onCorrectConfirm() {
    if (!assignment || !counting?.canCorrect || counting.currentVersion == null || error) return;
    const parsed = parseCumulativeVotes(correctedVotes);
    if (!parsed.ok) {
      setCorrectFieldError(parsed.message);
      setCorrectStep("form");
      return;
    }
    const reason = correctReason.trim();
    if (reason.length < 3) {
      setCorrectFieldError("Enter a reason of at least 3 characters.");
      setCorrectStep("form");
      return;
    }
    const projected = correctionRows.reduce(
      (total, row) => total + (row.id === correctContestantId ? parsed.value : row.cumulativeVotes ?? 0),
      0,
    );
    const capMessage = stationVoteCap(projected, counting.registeredVoters);
    if (capMessage) {
      setCorrectFieldError(capMessage);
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
          ? "Result corrected. The contestant total was replaced. Verification returned to Pending Review, and counting stays completed."
          : "Provisional count corrected. The earlier submission remains in the history.",
      );
      await load(true);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Correction failed.";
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
        <h2 id="form45-title">Form-45</h2>
        <span className={`agent-status ${form45Status.tone}`}>{form45Status.label}</span>
      </div>
      {evidenceFiles.length ? (
        <ul className="agent-evidence-list">
          {evidenceFiles.map((file) => (
            <li key={file.id}>
              <button type="button" className="button secondary" onClick={() => void openPhoto(file.submissionId, file.id)}>
                View Attached Evidence · {formatTime(file.createdAt)}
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
          <img src={photoPreview} alt="Selected Form-45 preview" />
        ) : uploadedPreview ? (
          <img src={uploadedPreview} alt="Uploaded Form-45 preview" />
        ) : (
          <Icon name="camera" size={28} />
        )}
        <span>{form45Status.label === "Not attached" ? "Choose photo" : "Replace photo"}</span>
      </button>
      <p className="agent-help">JPEG, PNG, or WebP, up to 8 MB.</p>
      {pendingPhoto ? (
        <div className="agent-preview">
          <p>
            Selected: <strong>{pendingPhoto.name}</strong>
          </p>
          <div className="agent-inline-actions">
            <button type="button" className="button secondary" onClick={clearPendingPhoto} disabled={uploadingPhoto}>
              Remove selection
            </button>
            {uploadTargetId ? (
              <button
                type="button"
                className="button primary"
                disabled={uploadingPhoto}
                onClick={() => void uploadPhoto(uploadTargetId, pendingPhoto)}
              >
                {uploadingPhoto ? "Uploading…" : form45Status.label === "Not attached" ? "Upload Form-45" : "Replace photo"}
              </button>
            ) : (
              <p className="agent-help">This photo is attached when the final station result is accepted. It is not sent with new vote counts.</p>
            )}
          </div>
        </div>
      ) : null}
      {uploadingPhoto || uploadProgress !== null ? (
        <div className="agent-progress">
          <div className="agent-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadProgress || 0} aria-label="Form-45 upload progress">
            <span style={{ width: `${uploadProgress || 0}%` }} />
          </div>
          <p>{uploadingPhoto ? `Uploading… ${uploadProgress || 0}%` : uploadProgress === 100 ? "Upload complete" : null}</p>
        </div>
      ) : null}
      {photoError ? (
        <p className="agent-error" role="alert">
          {photoError} Try the upload again.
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
    <section className="agent-correction" aria-label="Correct Result">
      {correctMessage ? (
        <p className="agent-ok" role="status">
          {correctMessage}
        </p>
      ) : null}
      {correctStep === "confirm" ? (
        <>
          <dl className="agent-preview-facts">
            <div>
              <dt>Polling station</dt>
              <dd>
                {counting.pollingStationNumber} · {counting.pollingStationName}
              </dd>
            </div>
            <div>
              <dt>Contestant</dt>
              <dd>{correctionRows.find((row) => row.id === correctContestantId)?.displayName}</dd>
            </div>
            <div>
              <dt>Current vote count</dt>
              <dd>{voteText(correctionRows.find((row) => row.id === correctContestantId)?.cumulativeVotes)}</dd>
            </div>
            <div>
              <dt>Corrected total</dt>
              <dd>{correctedVotes}</dd>
            </div>
            <div>
              <dt>Difference</dt>
              <dd>{Number(correctedVotes) - (correctionRows.find((row) => row.id === correctContestantId)?.cumulativeVotes ?? 0)}</dd>
            </div>
            <div>
              <dt>Reason</dt>
              <dd>{correctReason}</dd>
            </div>
          </dl>
          {correctError ? <p className="agent-error" role="alert">{correctError}</p> : null}
          <div className="agent-actions">
            <button type="button" className="button secondary" onClick={() => setCorrectStep("form")} disabled={correcting}>Back</button>
            <button type="button" className="button primary" onClick={() => void onCorrectConfirm()} disabled={correcting || Boolean(error)}>
              {correcting ? "Saving correction…" : "Save Correction"}
            </button>
          </div>
        </>
      ) : correctStep === "form" ? (
        <>
          <label className="agent-station-select">
            <span>Contestant</span>
            <select value={correctContestantId} onChange={(event) => setCorrectContestantId(event.target.value)}>
              <option value="">Select a contestant</option>
              {correctionRows
                .filter((row) => row.cumulativeVotes !== null)
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.ballotNumber ?? "—"}. {row.displayName} · {voteText(row.cumulativeVotes)}
                  </option>
                ))}
            </select>
          </label>
          {correctContestantId ? (
            <p className="agent-card-copy">
              Current vote count: <strong>{voteText(correctionRows.find((row) => row.id === correctContestantId)?.cumulativeVotes)}</strong>
            </p>
          ) : null}
          <label className="agent-vote-field agent-vote-field-sm">
            <span>Corrected total</span>
            <input
              inputMode="numeric"
              pattern="[0-9]*"
              value={correctedVotes}
              onChange={(event) => {
                setCorrectedVotes(event.target.value.replace(/[^\d]/g, ""));
                setCorrectFieldError("");
              }}
              aria-invalid={Boolean(correctFieldError)}
            />
          </label>
          <label className="agent-station-select">
            <span>Reason for correction</span>
            <textarea
              rows={3}
              value={correctReason}
              onChange={(event) => {
                setCorrectReason(event.target.value);
                setCorrectFieldError("");
              }}
            />
          </label>
          {correctFieldError ? <p className="agent-error" role="alert">{correctFieldError}</p> : null}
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
              }}
            >
              Cancel
            </button>
            <button type="button" className="button primary" onClick={() => void onCorrectConfirm()} disabled={correcting || Boolean(error)}>
              {correcting ? "Saving correction…" : "Save Correction"}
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
          {counting.finalStationResultAccepted ? "Correct Result" : "Correct Count"}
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
    <div className="agent-desk">
      <header className="agent-report-head">
        <div>
          <h1 id="agent-vote-title">{stationNumber ? `Station ${stationNumber}` : "Your station"}</h1>
          {stationName ? <p className="agent-station-name">{stationName}</p> : null}
          {metaLine ? <p className="agent-meta-line">{metaLine}</p> : null}
        </div>
      </header>

      {loading ? (
        <div className="agent-card" role="status">
          <p>Loading your assignment…</p>
        </div>
      ) : error && !assignments.length ? (
        <div className="agent-card" role="alert">
          <p>{error}</p>
          <button type="button" className="button primary" onClick={() => void load()}>
            Retry
          </button>
        </div>
      ) : !assignments.length ? (
        <div className="agent-card" role="status">
          <p>No authorized polling station is assigned to your account.</p>
        </div>
      ) : (
        <>
          {error ? (
            <div className="agent-card" role="alert">
              <p>{error}</p>
              <button type="button" className="button primary" onClick={() => void load(true)}>
                Retry
              </button>
            </div>
          ) : null}
          <div className="agent-pills" role="status">
            <span className={`agent-pill${reportedAny ? " is-ok" : ""}`}>
              <span>Votes</span>
              <strong>{reportedAny ? totalReported : "Not reported"}</strong>
            </span>
            {typeof counting?.registeredVoters === "number" ? (
              <span className="agent-pill">
                <span>Registered voters</span>
                <strong>{counting.registeredVoters}</strong>
              </span>
            ) : null}
            <span className={`agent-pill${form45Status.tone ? ` ${form45Status.tone}` : ""}${form45Status.label === "Attached" ? " is-ok" : ""}`}>
              <span>Form-45</span>
              <strong>{form45Status.label}</strong>
            </span>
          </div>
          {assignments.length > 1 ? (
            <label className="agent-station-select">
              <span>Authorized polling station</span>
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
                <h2 id="vote-reporting-title">{canEnterVotes ? "Add new votes" : votesLocked ? "Final Station Results" : "Votes"}</h2>
                {counting && !blockReason ? (
                  <span className={`agent-status ${countingStatusTone(counting.countingStatus)}`}>{counting.countingStatusLabel}</span>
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
              {waitingForList ? <p className="agent-help">Checking the contestant list…</p> : null}
              {blockReason ? (
                blockReason === countingError ? (
                  <>
                    <p className="agent-error" role="alert">
                      {countingError}
                    </p>
                    <button type="button" className="button secondary" onClick={() => void refreshCounting(assignmentId)}>
                      Try again
                    </button>
                  </>
                ) : (
                  <p className="agent-block">{blockReason}</p>
                )
              ) : null}
              {votesLocked && !blockReason ? (
                <>
                  <p className="agent-final-note">New vote additions stay locked.</p>
                  {finalResultRows.length ? (
                    <ul className="final-results">
                      {finalResultRows.map((row) => {
                        const own = row.affiliation === "OWN_PARTY" || row.id === counting?.ownContestantId;
                        const detail = [affiliationText(row), row.symbol].filter(Boolean).join(" · ");
                        return (
                          <li key={row.id} className={own ? "is-own" : undefined}>
                            <div className="final-result-name">
                              <strong>{row.displayName}</strong>
                              {detail ? <small>{detail}</small> : null}
                            </div>
                            <div className="final-result-votes">
                              <strong>{voteText(row.votes)}</strong>
                              <span>{percentText(row.votes, row.share, finalResultTotal)}</span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                  <p className="final-results-total"><span>Total reported votes</span><strong>{finalResultRows.length ? finalResultTotal : "—"}</strong></p>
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
                  <p className="agent-help">Add only the new votes. Leave a name blank to skip it. Zero does not change the total.</p>
                  <ol className="addition-list">
                    {contestantRows.map((row) => {
                      const raw = additions[row.id] ?? "";
                      const added = /^\d+$/.test(raw) ? Number(raw) : null;
                      const updated = added === null ? voteText(row.cumulativeVotes) : (row.cumulativeVotes ?? 0) + added;
                      return (
                        <li key={row.id} className={row.id === counting?.ownContestantId ? "is-own" : undefined}>
                          <div className="addition-name">
                            <strong>
                              {row.ballotNumber ?? "—"}. {row.displayName}
                            </strong>
                            <small>
                              {affiliationText(row)}
                              {row.symbol ? ` · ${row.symbol}` : ""}
                              {" · "}Previous {voteText(row.cumulativeVotes)}
                              {added !== null ? ` · After this entry ${updated}` : ""}
                            </small>
                          </div>
                          <label>
                            <span className="agent-sr">New votes</span>
                            <input
                              inputMode="numeric"
                              autoComplete="off"
                              aria-label={`New votes for ${row.displayName}`}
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
                    Review & Add Votes
                  </button>
                </form>
              ) : null}
            </section>
            {counting?.canComplete || counting?.countingStatus === "COMPLETED" ? (
              <section className="agent-card agent-finalize" aria-labelledby="complete-counting-title">
                <h2 id="complete-counting-title">Complete Counting</h2>
                <p className="agent-card-copy">
                  {counting.countingStatus === "COMPLETED"
                    ? "Counting is complete. Additions stay locked."
                    : `Current status: ${counting.countingStatusLabel}. Marking counting complete locks ordinary vote additions. It does not upload Form-45 or certify the result.`}
                </p>
                {counting.canComplete ? (
                  <button
                    type="button"
                    className="button secondary agent-finalize-btn"
                    onClick={openCompleteDialog}
                    disabled={step === "review" || submitting || completing || Boolean(error)}
                  >
                    Mark Counting Complete
                  </button>
                ) : null}
              </section>
            ) : null}
            {stationHistory.length ? (
            <section className="agent-card agent-history">
              <h2>Earlier submissions</h2>
              <ul className="agent-history-list">
                {stationHistory.map((row) => (
                  <li key={row.id}>
                    <strong>{historySentence(row)}</strong>
                    <span>
                      {formatTime(row.submissionTime)} · {humanStatus(row)}
                    </span>
                    {row.voteEntries && row.voteEntries.length > 1 ? (
                      <ul className="addition-history">
                        {row.voteEntries.map((entry) => (
                          <li key={entry.contestCandidateId}>
                            {entry.contestCandidate?.candidateName || "Contestant"}: {entry.votesReceived}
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
              <button type="button" className="agent-review-scrim" aria-label="Back to vote entry" onClick={() => { if (!submitting) setStep("form"); }} />
              <div className="agent-review-dialog">
                <h2 id="review-votes-title">Review new votes</h2>
                <p>Check the new votes and the updated totals before confirming.</p>
                <ul className="agent-review-cards">
                  {parsedAdditions.changes.map((change) => (
                    <li key={change.row.id}>
                      <strong>{change.row.ballotNumber ?? "—"}. {change.row.displayName}</strong>
                      <small>{affiliationText(change.row)}{change.row.symbol ? ` · ${change.row.symbol}` : ""}</small>
                      <span>Previous <b>{voteText(change.row.cumulativeVotes)}</b></span>
                      <span>New Votes <b>+{change.added}</b></span>
                      <span>Updated Total <b>{change.updated}</b></span>
                    </li>
                  ))}
                </ul>
                <p className="agent-review-total">Updated Total Reported Votes: <strong>{reviewTotal}</strong></p>
                {submitError ? <p className="agent-error" role="alert">{submitError}</p> : null}
                <div className="agent-review-actions">
                  <button type="button" className="button secondary" onClick={() => setStep("form")} disabled={submitting}>
                    Back
                  </button>
                  <button type="button" className="button primary" onClick={() => void onConfirm()} disabled={submitting || Boolean(error)}>
                    {submitting ? "Adding votes…" : "Confirm & Add Votes"}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {completeOpen && finalReview ? (
            <div className="agent-complete-modal-layer" role="dialog" aria-modal="true" aria-labelledby="agent-complete-title">
              <button type="button" className="agent-complete-modal-scrim" aria-label="Close dialog" onClick={() => setCompleteOpen(false)} />
              <div className="agent-complete-modal is-wide">
                <h2 id="agent-complete-title">Review final station result</h2>
                <p className="agent-complete-warning">{COUNTING_COMPLETE_WARNING} These are the latest accepted totals. You do not re-enter them.</p>
                <dl className="agent-preview-facts">
                  <div>
                    <dt>Election</dt>
                    <dd>{finalReview.election}</dd>
                  </div>
                  <div>
                    <dt>Constituency</dt>
                    <dd>{finalReview.constituency}</dd>
                  </div>
                  <div>
                    <dt>Polling station</dt>
                    <dd>
                      {finalReview.pollingStationNumber} · {finalReview.pollingStationName}
                    </dd>
                  </div>
                  <div>
                    <dt>Agent</dt>
                    <dd>{finalReview.agentName || "Polling Agent"}</dd>
                  </div>
                  <div>
                    <dt>Published roster version</dt>
                    <dd>{finalReview.rosterVersion ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>Form-45 evidence</dt>
                    <dd>{finalReview.evidenceStatus || "Form-45 Pending"}</dd>
                  </div>
                </dl>
                {finalReview.missingContestants?.length ? (
                  <p className="agent-error" role="alert">
                    These contestants are still unreported. Enter a count or an explicit zero before confirming: {finalReview.missingContestants.join(", ")}.
                  </p>
                ) : null}
                <FinalContestantTable review={finalReview} />
                {completeError ? (
                  <p className="agent-error" role="alert">
                    {completeError}
                  </p>
                ) : null}
                <div className="agent-actions">
                  <button type="button" className="button secondary" onClick={() => setCompleteOpen(false)} disabled={completing}>
                    Cancel
                  </button>
                  <button type="button" className="button primary" onClick={() => void onConfirmCountingComplete()} disabled={completing || Boolean(error) || finalReview.alreadyAccepted || finalReview.readyToFinalize === false}>
                    {completing ? "Confirming…" : "Confirm Final Result"}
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
