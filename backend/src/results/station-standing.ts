export type StationStandingCode = 'LEADING' | 'TRAILING' | 'TIED';

export type StationLine = {
  contestantId: string;
  votes: number;
  displayName?: string | null;
  affiliation?: string | null;
};

const SCOPE =
  'This comparison is only for this polling station. It is not a prediction of the constituency result.';

function roundedHundredths(numerator: number, denominator: number) {
  return Math.floor((numerator * 10000 + Math.floor(denominator / 2)) / denominator);
}

function displayFromHundredths(hundredths: number) {
  const sign = hundredths < 0 ? '-' : '';
  const absolute = Math.abs(hundredths);
  const whole = Math.floor(absolute / 100);
  const fraction = String(absolute % 100).padStart(2, '0');
  return `${sign}${whole}.${fraction}`;
}

export function displayPercent(votes: number, total: number) {
  if (total === 0) return null;
  return displayFromHundredths(roundedHundredths(votes, total));
}

export function stationComparison(input: {
  lines: StationLine[];
  ownContestantId: string | null;
  rosterIds: string[];
}) {
  const totalValidCandidateVotes = input.lines.reduce((sum, line) => sum + line.votes, 0);
  const shares = input.lines.map((line) => ({
    contestantId: line.contestantId,
    displayName: line.displayName || null,
    affiliation: line.affiliation || null,
    votes: line.votes,
    voteShare: displayPercent(line.votes, totalValidCandidateVotes),
  }));
  const rosterIds = new Set(input.rosterIds);
  const lineIds = input.lines.map((line) => line.contestantId);
  const completeRoster =
    rosterIds.size === lineIds.length &&
    lineIds.every((id) => rosterIds.has(id)) &&
    new Set(lineIds).size === lineIds.length;
  const own = input.ownContestantId ? input.lines.find((line) => line.contestantId === input.ownContestantId) : undefined;
  const opponents = input.lines.filter((line) => line.contestantId !== input.ownContestantId);
  if (!completeRoster || !own || !opponents.length || !Number.isSafeInteger(totalValidCandidateVotes)) {
    return {
      complete: false,
      comparisonScope: SCOPE,
      totalValidCandidateVotes,
      shares,
      standing: null,
      standingLabel: null,
      voteDifference: null,
      voteShareDifference: null,
      highestOpponentVotes: null,
      tiedForHighestOpponentIds: [],
    };
  }
  const highestOpponentVotes = opponents.reduce((highest, line) => Math.max(highest, line.votes), 0);
  const tiedForHighestOpponentIds = opponents
    .filter((line) => line.votes === highestOpponentVotes)
    .map((line) => line.contestantId);
  const voteDifference = own.votes - highestOpponentVotes;
  const standing: StationStandingCode = voteDifference > 0 ? 'LEADING' : voteDifference < 0 ? 'TRAILING' : 'TIED';
  const standingLabel =
    standing === 'LEADING'
      ? 'Leading at This Station'
      : standing === 'TRAILING'
        ? 'Trailing at This Station'
        : 'Tied at This Station';
  return {
    complete: true,
    comparisonScope: SCOPE,
    totalValidCandidateVotes,
    ownContestantId: own.contestantId,
    ownVotes: own.votes,
    highestOpponentVotes,
    tiedForHighestOpponentIds,
    voteDifference,
    voteShareDifference: displayPercent(voteDifference, totalValidCandidateVotes),
    standing,
    standingLabel,
    shares,
  };
}

export function evidenceReviewLabel(row: {
  evidenceStatus?: string | null;
  evidenceFiles?: { id: string }[] | null;
  verificationStatus?: string | null;
  form45ValidVotes?: number | null;
  stationDiscrepancy?: boolean | null;
} | null) {
  if (!row) return 'Pending';
  if (row.stationDiscrepancy || row.verificationStatus === 'DISPUTED') return 'Reconciliation Required';
  if (row.verificationStatus === 'VERIFIED') return 'Verified';
  const attached = row.evidenceStatus === 'EVIDENCE_ATTACHED' || Boolean(row.evidenceFiles?.length);
  if (!attached) return 'Pending';
  if (row.form45ValidVotes !== null && row.form45ValidVotes !== undefined) return 'Verification Pending';
  return 'Attached';
}

export function form45Discrepancy(input: {
  candidateTotal: number;
  form45ValidVotes?: number | null;
  form45ExcludedVotes?: number | null;
  form45VotesPolled?: number | null;
}) {
  const notes: string[] = [];
  const valid = input.form45ValidVotes;
  const excluded = input.form45ExcludedVotes;
  const polled = input.form45VotesPolled;
  const entered = [valid, excluded, polled].some((value) => value !== undefined && value !== null);
  if (!entered) return { flagged: false, notes };
  if (valid !== undefined && valid !== null && valid !== input.candidateTotal) {
    notes.push('Form-45 valid votes do not match the sum of contestant votes.');
  }
  if (polled !== undefined && polled !== null && valid !== undefined && valid !== null && excluded !== undefined && excluded !== null) {
    if (polled !== valid + excluded) notes.push('Form-45 votes polled do not equal valid votes plus excluded votes.');
  } else if (polled !== undefined && polled !== null && valid !== undefined && valid !== null && polled < valid) {
    notes.push('Form-45 votes polled are lower than the entered valid votes.');
  } else if (polled !== undefined && polled !== null && excluded !== undefined && excluded !== null && valid === undefined) {
    if (polled < excluded || polled - excluded !== input.candidateTotal) {
      notes.push('Form-45 votes polled and excluded votes do not reconcile with the contestant total.');
    }
  }
  return { flagged: notes.length > 0, notes };
}
