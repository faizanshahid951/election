/** Plain-language labels for stored audit action codes. Display only. */

import type { Language } from "../../shared/language/language";
import { ACTION_TITLES_UR, ACTIVITY_SENTENCES_UR, ROLE_LABELS_UR, auditText } from "./auditLabels";

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: "Super Admin",
  PARTY_ADMIN: "Party Admin",
  CANDIDATE: "Candidate",
  POLLING_AGENT: "Polling Agent",
};

export const ACTION_TITLES: Record<string, string> = {
  CANDIDATE_WELCOME_EMAIL: "Welcome email sent",
  CANDIDATE_ACCOUNT_CREATED: "Candidate account created",
  CANDIDATE_ASSIGNED_TO_CONTEST: "Candidate assigned to a constituency",
  PARTY_REPORTED_CONTESTANT_ADDITIONS: "Vote counts added",

  CANDIDATE_IMPORT_PREVIEWED: "Candidate import checked",
  CANDIDATE_IMPORT_CONFIRMED: "Candidate import confirmed",
  CANDIDATE_IMPORT_HELD: "Candidate waiting for email",
  CANDIDATE_REQUEST_APPROVED: "Candidate request approved",
  CANDIDATE_REQUEST_REJECTED: "Candidate request rejected",
  CANDIDATE_INVITED: "Candidate invited",
  CANDIDATE_STATUS_UPDATED: "Candidate status updated",
  CANDIDATE_CONTEST_UNASSIGNED: "Candidate removed from a constituency",
  CANDIDATE_UPDATED: "Candidate details updated",
  CANDIDATE_CREDENTIALS_ROTATED: "Candidate setup link resent",
  CANDIDATE_ACTIVATED: "Candidate account activated",
  CANDIDATE_ASSIGNMENT_UPDATED: "Candidate assignment updated",

  POLLING_AGENT_ACCOUNT_CREATED: "Polling agent account created",
  POLLING_AGENT_ASSIGNED: "Polling agent assigned",
  POLLING_AGENT_CREDENTIALS_ROTATED: "Polling agent setup link resent",
  POLLING_AGENT_WELCOME_EMAIL: "Polling agent welcome email sent",
  POLLING_AGENT_INVITED: "Polling agent invited",
  POLLING_AGENT_ACTIVATED: "Polling agent account activated",
  AGENT_ASSIGNED: "Polling agent assigned",
  AGENT_REASSIGNED: "Polling agent moved",
  AGENT_UNASSIGNED: "Polling agent unassigned",
  AGENT_REQUEST_APPROVED: "Agent request approved",
  AGENT_REQUEST_REJECTED: "Agent request rejected",

  PARTY_ADMIN_INVITED: "Party admin invited",
  PARTY_ADMIN_WELCOME_EMAIL: "Party admin welcome email sent",
  PARTY_ADMIN_CREDENTIALS_ROTATED: "Party admin setup link resent",
  PARTY_ADMIN_ACTIVATED: "Party admin account activated",
  PARTY_ADMIN_REQUEST_APPROVED: "Party admin request approved",
  PARTY_ADMIN_REQUEST_REJECTED: "Party admin request rejected",
  ORGANIZATION_AND_PARTY_ADMIN_CREATED: "Political party and admin created",
  ORGANIZATION_UPDATED: "Political party updated",
  ORGANIZATION_DELETED: "Political party deleted",
  ORGANIZATION_STATUS_UPDATED: "Political party status updated",

  PARTY_REPORTED_CANDIDATE_VOTES_ACCEPTED: "Vote count accepted",
  PARTY_REPORTED_CANDIDATE_VOTES_INCREMENT: "Vote count updated",
  PARTY_REPORTED_CANDIDATE_VOTES_CORRECTED: "Vote count corrected",
  EVIDENCE_ATTACHED: "Form 45 photo uploaded",
  FORM45_FIGURES_RECORDED: "Form 45 figures recorded",
  COUNTING_COMPLETED: "Counting Completed",
  RESULT_PROVISIONAL_ACCEPTED: "Provisional result accepted",
  STATION_COMPLETE_RESULT_ACCEPTED: "Station result accepted",
  PROVISIONAL_CONTESTANT_COUNT_CORRECTED: "Contestant count corrected",
  FINAL_RESULT_CORRECTED: "Final result corrected",
  RESULT_VERIFIED: "Result verified",
  RESULT_DISPUTED: "Result disputed",
  RESULT_VERIFICATION_RESET: "Result review reset",

  CONTESTANT_CREATED: "Contestant added",
  CONTESTANT_UPDATED: "Contestant updated",
  CONTESTANT_REMOVED: "Contestant removed",
  CONTESTANT_IMPORT_PREVIEWED: "Contestant import checked",
  CONTESTANT_IMPORT_CONFIRMED: "Contestant import confirmed",
  CONTESTANT_ROSTER_PUBLISHED: "Contestant roster published",
  CONTESTANT_ROSTER_REOPENED: "Contestant roster returned to draft",
  CONTESTANT_ROSTER_LOCKED: "Contestant roster locked",
  CONTESTANT_CORRECTION_REQUESTED: "Contestant correction requested",

  STATION_CREATED: "Polling station created",
  STATION_UPDATED: "Polling station updated",
  STATION_ASSOCIATED: "Polling station linked",
  IMPORT_PREVIEW: "Station import checked",
  IMPORT_CONFIRMED: "Station import confirmed",
  IMPORT_COMMITTED: "Station import saved",

  ELECTION_CREATED: "Election created",
  ELECTION_UPDATED: "Election updated",
  ELECTION_REOPENED: "Election reopened",
  ELECTION_DRAFT: "Election saved as draft",
  ELECTION_SCHEDULED: "Election scheduled",
  ELECTION_POLLING_ACTIVE: "Polling started",
  ELECTION_POLLING_CONCLUDED: "Polling concluded",
  ELECTION_ARCHIVED: "Election archived",
  ELECTION_TYPE_CREATED: "Election type created",
  ELECTION_TYPE_RENAMED: "Election type renamed",
  ELECTION_TYPE_ACTIVATED: "Election type turned on",
  ELECTION_TYPE_DEACTIVATED: "Election type turned off",
  ELECTION_TYPE_DELETED: "Election type deleted",
  ELECTION_CATEGORY_CREATED: "Election category created",
  ELECTION_CATEGORY_UPDATED: "Election category updated",
  ASSEMBLY_BODY_CREATED: "Assembly created",
  ASSEMBLY_BODY_UPDATED: "Assembly updated",
  CONSTITUENCY_CREATED: "Constituency created",
  CONSTITUENCY_UPDATED: "Constituency updated",
  CONTEST_CREATED: "Contest created",
  CONTEST_ASSIGNMENT_HISTORY: "Contest assignment recorded",

  ACCOUNT_ACTIVATED: "Account activated",
  ACCOUNT_SETUP_COMPLETED: "Account setup completed",
  TEMPORARY_PASSWORD_REPLACED: "Temporary password replaced",
  TEMPORARY_PASSWORD_CHALLENGE_STARTED: "Temporary password sign-in started",
  PASSWORD_RESET_REQUESTED: "Password reset requested",
  PASSWORD_RESET_COMPLETED: "Password reset completed",
  REPORT_EXPORTED: "Report exported",
  SIGNED_IN: "Signed in",
  SIGN_IN_FAILED: "Sign-in failed",
  SIGNED_OUT: "Signed out",
  AUDIT_LOG_EXPORTED: "Audit log exported",
};

const SECRET_KEY = /password|secret|token|hash|setupurl|challengesid|authorization|cookie/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_RECORDED = "Not recorded";
const PKT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Karachi",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

const ACTIVITY_SENTENCES: Record<string, string> = {
  CANDIDATE_ASSIGNED_TO_CONTEST: "Candidate assigned to constituency.",
  CONTESTANT_ROSTER_PUBLISHED: "Ballot list published.",
  PARTY_REPORTED_CANDIDATE_VOTES_ACCEPTED: "Votes submitted.",
  PARTY_REPORTED_CANDIDATE_VOTES_INCREMENT: "Votes submitted.",
  PARTY_REPORTED_CONTESTANT_ADDITIONS: "Votes submitted.",
  STATION_COMPLETE_RESULT_ACCEPTED: "Votes submitted.",
  COUNTING_COMPLETED: "Counting Completed.",
  ELECTION_DRAFT: "Election status changed.",
  ELECTION_SCHEDULED: "Election status changed.",
  ELECTION_POLLING_ACTIVE: "Election status changed.",
  ELECTION_POLLING_CONCLUDED: "Election status changed.",
  ELECTION_ARCHIVED: "Election status changed.",
  ELECTION_REOPENED: "Election status changed.",
  PARTY_ADMIN_REQUEST_APPROVED: "Party Admin approved.",
  SIGNED_IN: "Signed in.",
  SIGN_IN_FAILED: "Sign-in failed.",
  SIGNED_OUT: "Signed out.",
  AUDIT_LOG_EXPORTED: "Audit log exported.",
};

export type AuditEntry = {
  id?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  metadata?: unknown;
  createdAt?: string;
  timestamp?: string;
  constituency?: string | null;
  pollingStation?: string | null;
  partyName?: string | null;
  electionTitle?: string | null;
  previousStation?: string | null;
  nextStation?: string | null;
  agentName?: string | null;
  affectedName?: string | null;
  previousValue?: string | null;
  newValue?: string | null;
  roleAtEvent?: string | null;
  activity?: string | null;
  user?: { id?: string; fullName?: string | null; role?: string | null } | null;
  actorName?: string | null;
  simulated?: boolean;
};

export type AuditDetailField = { label: string; value: string };

export type PresentedAudit = {
  actorName: string;
  currentRole: string | null;
  roleAtEvent: string | null;
  activity: string;
  party: string;
  affected: string;
  when: string;
  storedTime: string;
  fields: AuditDetailField[];
  detailsJson: string | null;
  recordId: string;
};

export function sentenceFromCode(code: string) {
  const words = code
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!words) return code;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function formatActionTitle(action?: string | null, language: Language = "EN") {
  const copy = auditText(language);
  const code = action?.trim() || "";
  if (!code) return copy.activityRecorded;
  const known = language === "UR" ? ACTION_TITLES_UR[code] || ACTION_TITLES[code] : ACTION_TITLES[code];
  if (known) return known;
  if (code.includes(" ") && !code.includes("_") && code !== code.toUpperCase()) {
    return code.charAt(0).toUpperCase() + code.slice(1);
  }
  return sentenceFromCode(code);
}

export function formatRole(role?: string | null, language: Language = "EN") {
  if (!role) return "";
  const known = language === "UR" ? ROLE_LABELS_UR[role] || ROLE_LABELS[role] : ROLE_LABELS[role];
  if (known) return known;
  if (role.includes(" ") && role !== role.toUpperCase()) return role;
  return sentenceFromCode(role);
}

export function actionFilterOptions(observed: Iterable<string> = [], language: Language = "EN") {
  const codes = new Set<string>(Object.keys(ACTION_TITLES));
  for (const code of observed) {
    if (code && code.trim()) codes.add(code.trim());
  }
  const locale = language === "UR" ? "ur" : "en";
  return [...codes].sort((left, right) => formatActionTitle(left, language).localeCompare(formatActionTitle(right, language), locale));
}

export function formatAuditTime(value?: string | null, language: Language = "EN") {
  const date = parseDate(value);
  if (!date) return value?.trim() || auditText(language).timeUnavailable;
  return clockLabel(date);
}

export function presentAuditEntry(row: AuditEntry, language: Language = "EN"): PresentedAudit {
  const copy = auditText(language);
  const missing = language === "UR" ? copy.notRecorded : NOT_RECORDED;
  const action = row.action?.trim() || "";
  const when = row.createdAt || row.timestamp || "";
  const parsed = parseDate(when);
  const currentRole = formatRole(row.user?.role, language) || null;
  const roleAtEvent = formatRole(row.roleAtEvent, language) || null;
  const party = text(row.partyName);
  const election = text(row.electionTitle);
  const constituency = text(row.constituency);
  const station = text(row.pollingStation);
  const affected = text(row.affectedName);
  const previous = text(row.previousValue);
  const next = text(row.newValue);
  const actor = cleanLabel(row.user?.fullName) || cleanLabel(row.actorName) || copy.system;
  const fields: AuditDetailField[] = [
    { label: copy.actor, value: actor },
    { label: copy.currentRole, value: currentRole || missing },
    { label: copy.roleAtTime, value: roleAtEvent || missing },
    { label: copy.party, value: party || missing },
  ];
  if (election || electionRelated(action)) fields.push({ label: copy.election, value: election || missing });
  if (constituency || constituencyRelated(action)) fields.push({ label: copy.constituency, value: constituency || missing });
  if (station || stationRelated(action)) fields.push({ label: copy.station, value: station || missing });
  fields.push({ label: copy.affected, value: affected || missing });
  if (previous || next || changeRelated(action)) {
    fields.push({ label: copy.previousValue, value: previous || missing });
    fields.push({ label: copy.newValue, value: next || missing });
  }
  fields.push({ label: copy.when, value: formatAuditTime(when, language) });
  return {
    actorName: actor,
    currentRole,
    roleAtEvent,
    activity: row.activity?.trim() || activityText(row, language),
    party: party || missing,
    affected: affected || missing,
    when: formatAuditTime(when, language),
    storedTime: parsed ? parsed.toISOString() : when,
    fields,
    detailsJson: detailsJson(row.metadata, language),
    recordId: typeof row.entityId === "string" ? row.entityId : "",
  };
}

function activityText(row: AuditEntry, language: Language = "EN") {
  const action = row.action?.trim() || "";
  if (action === "AGENT_REASSIGNED") {
    const agent = text(row.agentName);
    const from = text(row.previousStation) || text(row.previousValue);
    const to = text(row.nextStation) || text(row.newValue);
    if (language === "UR") {
      if (agent && from && to) return `${agent} کو ${from} سے ${to} منتقل کیا گیا۔`;
      if (agent && to) return `${agent} کو ${to} پر منتقل کیا گیا۔`;
      if (agent && from) return `${agent} کو ${from} سے منتقل کیا گیا۔`;
      if (from && to) return `پولنگ ایجنٹ کو ${from} سے ${to} منتقل کیا گیا۔`;
      if (to) return `پولنگ ایجنٹ کو ${to} پر منتقل کیا گیا۔`;
      if (from) return `پولنگ ایجنٹ کو ${from} سے منتقل کیا گیا۔`;
      return "پولنگ ایجنٹ منتقل کیا گیا۔";
    }
    if (agent && from && to) return `${agent} was reassigned from ${from} to ${to}.`;
    if (agent && to) return `${agent} was reassigned to ${to}.`;
    if (agent && from) return `${agent} was reassigned from ${from}.`;
    if (from && to) return `Polling agent reassigned from ${from} to ${to}.`;
    if (to) return `Polling agent reassigned to ${to}.`;
    if (from) return `Polling agent reassigned from ${from}.`;
    return "Polling agent reassigned.";
  }
  const known = language === "UR" ? ACTIVITY_SENTENCES_UR[action] || ACTIVITY_SENTENCES[action] : ACTIVITY_SENTENCES[action];
  if (known) return known;
  const title = formatActionTitle(action, language);
  return title.endsWith(".") || title.endsWith("۔") ? title : `${title}${language === "UR" ? "۔" : "."}`;
}

function electionRelated(action: string) {
  if (/^(ELECTION_TYPE_|ELECTION_CATEGORY_|ASSEMBLY_)/.test(action)) return false;
  return /^(ELECTION_|CONSTITUENCY_|CONTEST_|STATION_|AGENT_|POLLING_AGENT_|CANDIDATE_ASSIGNED|CANDIDATE_CONTEST|CANDIDATE_ASSIGNMENT|CONTESTANT_|PARTY_REPORTED_|RESULT_|COUNTING_|EVIDENCE_|FORM45_|PROVISIONAL_|FINAL_|IMPORT_)/.test(action);
}

function constituencyRelated(action: string) {
  return /^(CONSTITUENCY_|CONTEST_|STATION_|AGENT_|POLLING_AGENT_ASSIGNED|CANDIDATE_ASSIGNED|CANDIDATE_CONTEST|CANDIDATE_ASSIGNMENT|CONTESTANT_|PARTY_REPORTED_|RESULT_|COUNTING_|EVIDENCE_|FORM45_|PROVISIONAL_|FINAL_|IMPORT_|AGENT_)/.test(action);
}

function stationRelated(action: string) {
  return /^(STATION_|AGENT_|POLLING_AGENT_ASSIGNED|PARTY_REPORTED_|RESULT_|COUNTING_|EVIDENCE_|FORM45_|PROVISIONAL_|FINAL_|IMPORT_)/.test(action);
}

function changeRelated(action: string) {
  return /REASSIGN|UNASSIGN|_UPDATED|_CORRECTED|_RENAMED|INCREMENT|_ACCEPTED|STATUS_|ELECTION_SCHEDULED|ELECTION_POLLING_|ELECTION_ARCHIVED|ELECTION_DRAFT|ELECTION_REOPENED/.test(action);
}

function detailsJson(raw: unknown, language: Language = "EN") {
  const meta = asMeta(raw);
  if (raw == null) return null;
  if (meta && Object.keys(meta).length === 0) return null;
  try {
    const textValue = JSON.stringify(redact(raw, language), null, 2);
    return textValue && textValue !== "{}" && textValue !== "[]" ? textValue : null;
  } catch {
    return null;
  }
}

function asMeta(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
    try {
      return asMeta(JSON.parse(trimmed));
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function redact(value: unknown, language: Language = "EN"): unknown {
  if (typeof value === "string") return value.replace(/([?&](?:token|secret|password|code)=)[^&\s]+/gi, "$1hidden");
  if (Array.isArray(value)) return value.map((item) => redact(item, language));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SECRET_KEY.test(key) ? auditText(language).hidden : redact(inner, language);
    }
    return out;
  }
  return value;
}

function text(value?: string | null) {
  const cleaned = cleanLabel(value);
  return cleaned || null;
}

function cleanLabel(value?: string | null) {
  const label = value?.trim() || "";
  if (!label || UUID_RE.test(label)) return "";
  return label;
}

function parseDate(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function clockLabel(date: Date) {
  const parts = PKT.formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value || "";
  const hour = read("hour").replace(/\D/g, "").padStart(2, "0");
  const minute = read("minute").replace(/\D/g, "").padStart(2, "0");
  const period = read("dayPeriod").replace(/\./g, "").toUpperCase();
  return `${read("day")} ${read("month")} ${read("year")}, ${hour}:${minute} ${period} PKT`;
}
