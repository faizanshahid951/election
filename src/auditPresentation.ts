/** Plain-language labels for stored audit action codes. Display only. */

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
  COUNTING_COMPLETED: "Counting completed",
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
};

const MAIL_KEYS = new Set([
  "event",
  "provider",
  "delivered",
  "redirected",
  "messageId",
  "error",
  "channel",
  "template",
  "subject",
  "from",
]);

const RECIPIENT_KEYS = new Set([
  "candidateName",
  "fullName",
  "recipientName",
  "intendedTo",
  "deliveredTo",
  "to",
  "recipient",
  "email",
  "name",
]);

const SECRET_KEY = /password|secret|token|hash|setupurl|challengesid|authorization|cookie/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type AuditEntry = {
  id?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  metadata?: unknown;
  createdAt?: string;
  timestamp?: string;
  detail?: string | null;
  constituency?: string | null;
  pollingStation?: string | null;
  user?: { id?: string; fullName?: string | null; role?: string | null } | null;
  actorName?: string | null;
};

export type PresentedAudit = {
  actorName: string;
  actorRole: string;
  title: string;
  summary: string | null;
  reason: string | null;
  recordId: string;
  recordType: string;
  readableTime: string;
  exactTime: string;
  storedTime: string;
  detailsJson: string | null;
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

export function formatActionTitle(action?: string | null) {
  const code = action?.trim() || "";
  if (!code) return "Activity recorded";
  const known = ACTION_TITLES[code];
  if (known) return known;
  if (code.includes(" ") && !code.includes("_") && code !== code.toUpperCase()) {
    return code.charAt(0).toUpperCase() + code.slice(1);
  }
  return sentenceFromCode(code);
}

export function formatRole(role?: string | null) {
  if (!role) return "";
  const known = ROLE_LABELS[role];
  if (known) return known;
  if (role.includes(" ") && role !== role.toUpperCase()) return role;
  return sentenceFromCode(role);
}

export function actionFilterOptions(observed: Iterable<string> = []) {
  const codes = new Set<string>(Object.keys(ACTION_TITLES));
  for (const code of observed) {
    if (code && code.trim()) codes.add(code.trim());
  }
  return [...codes].sort((left, right) => formatActionTitle(left).localeCompare(formatActionTitle(right), "en"));
}

export function formatAuditTime(value?: string | null) {
  const date = parseDate(value);
  if (!date) return value?.trim() || "Time unavailable";
  return clockLabel(date, false);
}

export function formatExactTime(value?: string | null) {
  const date = parseDate(value);
  if (!date) return value?.trim() || "Time unavailable";
  return clockLabel(date, true);
}

export function presentAuditEntry(row: AuditEntry): PresentedAudit {
  const meta = asMeta(row.metadata);
  const action = row.action?.trim() || "";
  const when = row.createdAt || row.timestamp || "";
  const parsed = parseDate(when);
  const reason = clip(firstString(meta, ["reason"]), 500);
  return {
    actorName: cleanLabel(row.user?.fullName) || cleanLabel(row.actorName) || "System",
    actorRole: formatRole(row.user?.role) || (row.user ? "" : "Automated"),
    title: titleFor(action, meta),
    summary: summarize(action, meta, row),
    reason,
    recordId: typeof row.entityId === "string" ? row.entityId : "",
    recordType: formatRecordType(row.entityType),
    readableTime: formatAuditTime(when),
    exactTime: formatExactTime(when),
    storedTime: parsed ? parsed.toISOString() : when,
    detailsJson: detailsJson(row.metadata, meta),
  };
}

function titleFor(action: string, meta: Record<string, unknown> | null) {
  const base = formatActionTitle(action);
  if (!meta) return base;
  const personal = /WELCOME_EMAIL$/.test(action) || meta.event === "mail";
  if (!personal) return base;
  const who = recipientPhrase(meta);
  return who ? `${base} to ${who}` : base;
}

function summarize(action: string, meta: Record<string, unknown> | null, row: AuditEntry) {
  if (meta && isMailOnly(action, meta)) {
    return meta.delivered === false ? "Email could not be sent" : "Email sent";
  }
  const status = firstString(meta, ["status"]);
  const previous = firstString(meta, ["previousStatus"]);
  const next = firstString(meta, ["newStatus"]);
  const username = firstString(meta, ["username"]);
  const candidate = firstString(meta, ["candidateName"]);
  const votes = meta ? votesPhrase(meta) : null;
  const parts: string[] = [];
  if (previous && next) parts.push(`${sentenceFromCode(previous)} → ${sentenceFromCode(next)}`);
  else if (next && !isUuid(next)) parts.push(`Status: ${sentenceFromCode(next)}`);
  else if (status && !isUuid(status)) parts.push(`Status: ${sentenceFromCode(status)}`);
  else if (previous && !isUuid(previous)) parts.push(`Previous status: ${sentenceFromCode(previous)}`);
  if (username && !isUuid(username)) parts.push(`Username: ${username}`);
  if (candidate && !isUuid(candidate) && !candidate.includes("@")) parts.push(`Candidate: ${candidate}`);
  if (votes) parts.push(votes);
  const contest = place(row.constituency) || place(firstString(meta, ["constituencyCode", "constituencyName", "contestName"]));
  if (contest) parts.push(`Constituency: ${contest}`);
  const station = place(row.pollingStation) || (meta ? stationPhrase(meta) : null);
  if (station) parts.push(`Polling station: ${station}`);
  const filename = firstString(meta, ["filename"]);
  if (filename && filename.length <= 80) parts.push(`File: ${filename}`);
  const types = stringList(meta?.types);
  if (types.length) parts.push(`Types: ${types.join(", ")}`);
  const label = firstString(meta, ["name", "title"]);
  if (label && !isUuid(label) && !label.includes("@") && label.length <= 80 && !parts.some((part) => part.includes(label))) {
    parts.push(label);
  }
  const reason = firstString(meta, ["reason"]);
  const chosen = parts.slice(0, reason ? 3 : 4);
  if (reason) chosen.push(`Reason: ${clip(reason, 180)}`);
  const built = chosen.join(" · ");
  const detail = usableDetail(row.detail);
  const strong = Boolean((username && !isUuid(username)) || (candidate && !candidate.includes("@")) || votes || (status && !isUuid(status)) || (next && !isUuid(next)));
  if (!built) return detail;
  if (!strong && detail && detail.length > built.length) return detail;
  return built;
}

function isMailOnly(action: string, meta: Record<string, unknown>) {
  const keys = Object.keys(meta);
  if (!keys.length) return false;
  const looksLikeMail =
    meta.event === "mail" ||
    /WELCOME_EMAIL$/.test(action) ||
    action === "PASSWORD_RESET_REQUESTED" ||
    typeof meta.provider === "string" ||
    typeof meta.messageId === "string";
  if (!looksLikeMail) return false;
  const onlyKnownMailShape = keys.every((key) => MAIL_KEYS.has(key) || RECIPIENT_KEYS.has(key));
  if (onlyKnownMailShape) return true;
  return !hasHumanFields(meta);
}

function hasHumanFields(meta: Record<string, unknown>) {
  if (
    firstString(meta, [
      "status",
      "newStatus",
      "previousStatus",
      "username",
      "candidateName",
      "reason",
      "filename",
      "constituencyCode",
      "constituencyName",
      "contestName",
      "stationName",
    ])
  ) {
    return true;
  }
  if (meta.stationNumber != null && String(meta.stationNumber).trim()) return true;
  if (firstNumber(meta, ["totalAdded", "votesAdded", "ownAdded", "incrementAmount", "votesReceived"]) != null) return true;
  return stringList(meta.types).length > 0;
}

function recipientPhrase(meta: Record<string, unknown>) {
  const nested = nestedRecipient(meta.to);
  const email =
    [firstString(meta, ["intendedTo", "deliveredTo", "recipient", "email"]), nested.email].find((value) => value && value.includes("@")) ||
    null;
  const name =
    [firstString(meta, ["candidateName", "recipientName", "fullName", "name"]), nested.name].find(
      (value) => value && !value.includes("@") && !isUuid(value) && value.length <= 80,
    ) || null;
  if (name && email && name !== email) return `${name} (${email})`;
  return name || email;
}

function nestedRecipient(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { name: null as string | null, email: null as string | null };
  const record = value as Record<string, unknown>;
  return {
    name: typeof record.name === "string" ? record.name.trim() : null,
    email: typeof record.email === "string" ? record.email.trim() : null,
  };
}

function votesPhrase(meta: Record<string, unknown>) {
  const votes = firstNumber(meta, ["totalAdded", "votesAdded", "ownAdded", "incrementAmount", "votesReceived"]);
  const previous = firstNumber(meta, ["previousTotal", "ownPrevious"]);
  const now = firstNumber(meta, ["cumulativeTotal", "ownResulting"]);
  const bits: string[] = [];
  if (votes != null) bits.push(votes === 1 ? "1 vote added" : `${formatCount(votes)} votes added`);
  if (previous != null && now != null) bits.push(`previous ${formatCount(previous)}, now ${formatCount(now)}`);
  return bits.length ? bits.join(", ") : null;
}

function stationPhrase(meta: Record<string, unknown>) {
  const name = firstString(meta, ["stationName"]);
  const number = meta.stationNumber;
  const numberLabel = typeof number === "number" || (typeof number === "string" && number.trim()) ? String(number).trim() : "";
  if (numberLabel && name && !isUuid(name)) return `${numberLabel} · ${name}`;
  if (name && !isUuid(name)) return name;
  if (numberLabel && !isUuid(numberLabel)) return `Station ${numberLabel}`;
  return null;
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

function detailsJson(raw: unknown, meta: Record<string, unknown> | null) {
  if (raw == null) return null;
  if (meta && Object.keys(meta).length === 0) return null;
  try {
    const text = JSON.stringify(redact(raw), null, 2);
    return text && text !== "{}" && text !== "[]" ? text : null;
  } catch {
    return null;
  }
}

function redact(value: unknown): unknown {
  if (typeof value === "string") return value.replace(/([?&](?:token|secret|password|code)=)[^&\s]+/gi, "$1hidden");
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SECRET_KEY.test(key) ? "Hidden" : redact(inner);
    }
    return out;
  }
  return value;
}

function firstString(meta: Record<string, unknown> | null, keys: string[]) {
  if (!meta) return null;
  for (const key of keys) {
    const value = meta[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function firstNumber(meta: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = meta[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  }
  return null;
}

function stringList(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0 && !isUuid(item) && item.length <= 40).slice(0, 6);
}

function usableDetail(detail?: string | null) {
  if (!detail) return null;
  const text = detail.trim();
  if (!text || text === "—" || text.startsWith("{") || text.startsWith("[")) return null;
  if (isUuid(text)) return null;
  return text;
}

function place(value?: string | null) {
  const text = value?.trim() || "";
  if (!text || text === "—" || isUuid(text)) return null;
  return text;
}

function cleanLabel(value?: string | null) {
  const text = value?.trim() || "";
  if (!text || isUuid(text)) return "";
  return text;
}

function clip(value: string | null, max: number) {
  if (!value) return null;
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function formatCount(value: number) {
  return new Intl.NumberFormat("en").format(value);
}

function formatRecordType(entityType?: string | null) {
  if (!entityType) return "";
  return sentenceFromCode(entityType);
}

function isUuid(value: string) {
  return UUID_RE.test(value.trim());
}

function parseDate(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function clockLabel(date: Date, withSeconds: boolean) {
  const day = date.getDate();
  const month = MONTHS[date.getMonth()];
  const year = date.getFullYear();
  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const suffix = hours >= 12 ? "pm" : "am";
  hours = hours % 12 || 12;
  const clock = withSeconds ? `${hours}:${minutes}:${String(date.getSeconds()).padStart(2, "0")}` : `${hours}:${minutes}`;
  return `${day} ${month} ${year}, ${clock} ${suffix}`;
}
