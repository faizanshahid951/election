import type { Language } from "../../shared/language/language";
import { sharedText } from "../../shared/language/sharedLabels";
import { displayHalqaStatusLabel } from "../results/halqaStatusLabels";

export const CANDIDATE_RESULTS = {
  EN: {
    title: "Election Results",
    partial: "Party-Reported Votes (Partial)",
    loading: "Loading…",
    loadFailed: "Results could not be loaded.",
    tryAgain: "Try again",
    ownVotes: "Own candidate reported votes",
    stationsReported: "Stations reported",
    countingCompleted: "Counting Completed",
    form45Uploaded: "Form-45 uploaded",
    election: "Election",
    allElections: "All elections",
    constituency: "Constituency",
    allHalqas: "All Halqas",
    search: "Search polling stations",
    searchPlaceholder: "Search station or agent",
    empty: "No polling stations",
    emptyBody: "Authorized polling stations for this contest will appear here.",
    pollingStation: "Polling Station",
    constituencyHalqa: "Constituency / Halqa",
    ownCandidateVotes: "Own Candidate Reported Votes",
    lastReportedBy: "Last Reported By",
    countingStatus: "Counting Status",
    lastUpdated: "Last Updated",
    viewDetails: "View Details",
    ownVotesShort: "Own votes",
    lastReportedByShort: "Last reported by",
    countingStatusShort: "Counting status",
    lastUpdatedShort: "Last updated",
    previous: "Previous",
    next: "Next",
    pageOf: "Page {page} of {pages}",
    back: "Back",
    yourVotes: "Your votes",
    noReport: "No report yet",
    counting: "Counting",
    agent: "Agent",
    reportedBy: "Reported by",
    form45: "Form-45",
    reported: "Reported",
    contestants: "Contestants",
    you: "You",
    reports: "Reports",
    viewForm45: "View Form-45",
    form45Evidence: "Form-45 evidence",
    close: "Close",
    stationMissing: "Station not available",
    stationMissingBody: "This polling station is not in your contest.",
    notAssigned: "This station is not in an assigned halqa.",
    form45OpenFailed: "Form-45 evidence could not be opened.",
    addition: "Addition",
    correction: "Correction",
    initial: "Initial report",
    independent: "Independent",
    party: "Party",
    contestant: "Contestant",
    inProgress: "In progress",
    notStarted: "Not started",
    notAttached: "Not attached",
    attached: "Attached",
    verified: "Verified",
    verificationPending: "Verification Pending",
    unassigned: "Unassigned",
  },
  UR: {
    title: "الیکشن نتائج",
    partial: "پارٹی رپورٹ شدہ ووٹ (جزوی)",
    loading: "لوڈ ہو رہا ہے…",
    loadFailed: "نتائج لوڈ نہیں ہو سکے۔",
    tryAgain: "دوبارہ کوشش کریں",
    ownVotes: "اپنے امیدوار کے رپورٹ شدہ ووٹ",
    stationsReported: "رپورٹ شدہ اسٹیشن",
    countingCompleted: "گنتی مکمل",
    form45Uploaded: "فارم 45 اپ لوڈ",
    election: "الیکشن",
    allElections: "تمام الیکشن",
    constituency: "حلقہ",
    allHalqas: "تمام حلقے",
    search: "پولنگ اسٹیشن تلاش کریں",
    searchPlaceholder: "اسٹیشن یا ایجنٹ تلاش کریں",
    empty: "کوئی پولنگ اسٹیشن نہیں",
    emptyBody: "اس مقابلے کے مجاز پولنگ اسٹیشن یہاں دکھائی دیں گے۔",
    pollingStation: "پولنگ اسٹیشن",
    constituencyHalqa: "حلقہ",
    ownCandidateVotes: "اپنے امیدوار کے رپورٹ شدہ ووٹ",
    lastReportedBy: "آخری رپورٹ کنندہ",
    countingStatus: "گنتی کی صورتحال",
    lastUpdated: "آخری تازہ کاری",
    viewDetails: "تفصیل دیکھیں",
    ownVotesShort: "اپنے ووٹ",
    lastReportedByShort: "آخری رپورٹ کنندہ",
    countingStatusShort: "گنتی کی صورتحال",
    lastUpdatedShort: "آخری تازہ کاری",
    previous: "پچھلا",
    next: "اگلا",
    pageOf: "صفحہ {page} از {pages}",
    back: "واپس",
    yourVotes: "آپ کے ووٹ",
    noReport: "ابھی کوئی رپورٹ نہیں",
    counting: "گنتی",
    agent: "ایجنٹ",
    reportedBy: "رپورٹ کنندہ",
    form45: "فارم 45",
    reported: "رپورٹ شدہ",
    contestants: "امیدوار",
    you: "آپ",
    reports: "رپورٹس",
    viewForm45: "فارم 45 دیکھیں",
    form45Evidence: "فارم 45 ثبوت",
    close: "بند کریں",
    stationMissing: "اسٹیشن دستیاب نہیں",
    stationMissingBody: "یہ پولنگ اسٹیشن آپ کے مقابلے میں نہیں۔",
    notAssigned: "یہ اسٹیشن کسی مقرر حلقے میں نہیں۔",
    form45OpenFailed: "فارم 45 ثبوت نہیں کھل سکا۔",
    addition: "اضافہ",
    correction: "تصحیح",
    initial: "ابتدائی رپورٹ",
    independent: "آزاد",
    party: "پارٹی",
    contestant: "امیدوار",
    inProgress: "جاری",
    notStarted: "شروع نہیں",
    notAttached: "منسلک نہیں",
    attached: "منسلک",
    verified: "تصدیق شدہ",
    verificationPending: "تصدیق باقی",
    unassigned: "غیر مقرر",
  },
} as const;

export function candidateResultsText(language: Language) {
  return CANDIDATE_RESULTS[language] || CANDIDATE_RESULTS.EN;
}

export function candidateCountingText(label: string | undefined, language: Language) {
  const text = candidateResultsText(language);
  if (label === "Counting Completed") return text.countingCompleted;
  if (label === "Counting In Progress") return text.inProgress;
  return text.notStarted;
}

export function candidateForm45Text(partyStatus: string | undefined, reviewStatus: string | undefined, language: Language) {
  const text = candidateResultsText(language);
  if (reviewStatus === "Verified") return text.verified;
  if (reviewStatus === "Verification Pending") return text.verificationPending;
  if (partyStatus === "Form-45 Attached" || reviewStatus === "Attached") return text.attached;
  return text.notAttached;
}

export function candidateEventLabel(kind: string | undefined, language: Language) {
  const text = candidateResultsText(language);
  if (kind === "INCREMENT") return text.addition;
  if (kind === "CORRECTION") return text.correction;
  if (kind === "INITIAL") return text.initial;
  if (!kind) return "—";
  return kind.replace(/_/g, " ");
}

export function candidateAffiliation(value: string | null | undefined, partyName: string | null | undefined, language: Language) {
  const text = candidateResultsText(language);
  if (value === "INDEPENDENT") return text.independent;
  return partyName || text.party;
}

export function candidateCountingBadge(label: string | undefined, language: Language) {
  return displayHalqaStatusLabel(label || "Not Started", language) || sharedText(language).countingNotStarted;
}
