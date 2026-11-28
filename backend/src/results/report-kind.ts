import { ResultReportKind } from '@prisma/client';

export const FULL_FORM45_LATEST = {
  isLatestAccepted: true as const,
  reportKind: ResultReportKind.FULL_FORM45,
};

export const PARTY_REPORTED_LATEST = {
  isLatestAccepted: true as const,
  reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
};

export const PARTY_REPORTED_LABEL = 'Party-Reported Votes (Partial)';
