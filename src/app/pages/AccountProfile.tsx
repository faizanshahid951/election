import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { AuthUser } from "../../shared/api/api";
import { api } from "../../shared/api/api";
import { useCandidateContest } from "../../features/candidate/candidateContest";
import { pageDir } from "../../shared/language/uiText";

type Language = "EN" | "UR";

const TEXT = {
  EN: {
    profile: "Profile",
    personal: "Personal information",
    access: "Organization and access",
    security: "Account security",
    fullName: "Full name",
    username: "Username",
    email: "Email address",
    phone: "Phone number",
    party: "Political party",
    role: "Assigned role",
    status: "Account status",
    constituencies: "Assigned constituencies",
    constituency: "Assigned constituency",
    station: "Assigned polling station",
    none: "—",
    noConstituency: "No constituency is assigned.",
    noStation: "No polling station is assigned.",
    loading: "Loading assignment…",
    changePassword: "Reset Password",
    lastLogin: "Last successful login",
    account: "Account",
    roles: {
      SUPER_ADMIN: "Super Admin",
      PARTY_ADMIN: "Party Admin",
      CANDIDATE: "Candidate",
      POLLING_AGENT: "Polling Agent",
    } as Record<string, string>,
    statuses: {
      ACTIVE: "Active",
      INVITED: "Pending setup",
      SUSPENDED: "Suspended",
      DEACTIVATED: "Deactivated",
      PENDING_APPROVAL: "Pending approval",
    } as Record<string, string>,
  },
  UR: {
    profile: "پروفائل",
    personal: "ذاتی معلومات",
    access: "تنظیم اور رسائی",
    security: "اکاؤنٹ سیکیورٹی",
    fullName: "پورا نام",
    username: "صارف نام",
    email: "ای میل",
    phone: "فون نمبر",
    party: "سیاسی جماعت",
    role: "کردار",
    status: "اکاؤنٹ کی حالت",
    constituencies: "مختص حلقے",
    constituency: "مختص حلقہ",
    station: "مختص پولنگ اسٹیشن",
    none: "—",
    noConstituency: "کوئی حلقہ مختص نہیں۔",
    noStation: "کوئی پولنگ اسٹیشن مختص نہیں۔",
    loading: "اسائنمنٹ لوڈ ہو رہی ہے…",
    changePassword: "پاس ورڈ ری سیٹ کریں",
    lastLogin: "آخری کامیاب لاگ اِن",
    account: "اکاؤنٹ",
    roles: {
      SUPER_ADMIN: "سپر ایڈمن",
      PARTY_ADMIN: "پارٹی ایڈمن",
      CANDIDATE: "امیدوار",
      POLLING_AGENT: "پولنگ ایجنٹ",
    } as Record<string, string>,
    statuses: {
      ACTIVE: "فعال",
      INVITED: "سیٹ اپ باقی",
      SUSPENDED: "معطل",
      DEACTIVATED: "غیر فعال",
      PENDING_APPROVAL: "منظوری باقی",
    } as Record<string, string>,
  },
};

type AgentAssignment = {
  pollingStation?: { name?: string | null; stationNumber?: string | null } | null;
  contest?: { constituency?: { code?: string | null; name?: string | null } | null } | null;
};

function displayName(user: AuthUser, fallback: string) {
  return user.fullName?.trim() || user.name?.trim() || user.email || fallback;
}

function initials(name: string | null | undefined) {
  const value = (name || "").trim();
  const parts = value.split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? `${parts[0][0]}${parts[parts.length - 1][0]}` : value.slice(0, 2);
  return letters.toUpperCase() || "EC";
}

function formatPkt(value: string, language: Language) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const formatted = new Intl.DateTimeFormat(language === "UR" ? "ur-PK" : "en-PK", {
    timeZone: "Asia/Karachi",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return `${formatted} PKT`;
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd dir={/[@+]|\d/.test(value) ? "ltr" : undefined}>{value}</dd>
    </div>
  );
}

export function AccountProfile({ user, language }: { user: AuthUser; language: Language }) {
  const text = TEXT[language] || TEXT.EN;
  const role = text.roles[user.role] || user.role;
  const status = text.statuses[user.status] || user.status;
  const partyName = user.organizationName || text.none;
  const name = displayName(user, text.account);
  const party = user.organizationCode && user.organizationName
    ? `${user.organizationCode} · ${user.organizationName}`
    : partyName;
  const lastLogin = user.lastLoginAt ? formatPkt(user.lastLoginAt, language) : null;
  const [assignment, setAssignment] = useState<AgentAssignment | null>(null);
  const [assignmentReady, setAssignmentReady] = useState(user.role !== "POLLING_AGENT");

  useEffect(() => {
    if (user.role !== "POLLING_AGENT") return;
    let live = true;
    api
      .get("/agents/my-station")
      .then((row: AgentAssignment) => {
        if (live) setAssignment(row);
      })
      .catch(() => {
        if (live) setAssignment(null);
      })
      .finally(() => {
        if (live) setAssignmentReady(true);
      });
    return () => {
      live = false;
    };
  }, [user.role]);

  const station = assignment?.pollingStation;
  const constituency = assignment?.contest?.constituency;
  const stationLabel = station
    ? [station.stationNumber, station.name].filter(Boolean).join(" · ")
    : text.noStation;
  const constituencyLabel = constituency
    ? [constituency.code, constituency.name].filter(Boolean).join(" · ")
    : text.noConstituency;

  return (
    <section className="profile-sheet" aria-labelledby="profile-title" dir={pageDir(language)}>
      <header className="profile-sheet-head">
        <span className="profile-sheet-avatar" aria-hidden="true">{initials(name)}</span>
        <div>
          <h1 id="profile-title">{name}</h1>
          <p>{role}</p>
          <span className={user.status === "ACTIVE" ? undefined : "is-muted"}>{status}</span>
        </div>
      </header>

      <section aria-labelledby="profile-personal">
        <h2 id="profile-personal">{text.personal}</h2>
        <dl className="profile-fields">
          <Field label={text.fullName} value={name || text.none} />
          <Field label={text.username} value={user.username || text.none} />
          <Field label={text.email} value={user.email || text.none} />
          <Field label={text.phone} value={user.phone || text.none} />
        </dl>
      </section>

      <section aria-labelledby="profile-access">
        <h2 id="profile-access">{text.access}</h2>
        <dl className="profile-fields">
          {user.role !== "SUPER_ADMIN" ? <Field label={text.party} value={user.role === "PARTY_ADMIN" ? party : partyName} /> : null}
          <Field label={text.role} value={role} />
          <Field label={text.status} value={status} />
          {user.role === "POLLING_AGENT" ? (
            <>
              <Field label={text.constituency} value={assignmentReady ? constituencyLabel : text.loading} />
              <Field label={text.station} value={assignmentReady ? stationLabel : text.loading} />
            </>
          ) : null}
        </dl>
        {user.role === "CANDIDATE" ? <CandidateConstituencies language={language} /> : null}
      </section>

      <section aria-labelledby="profile-security">
        <h2 id="profile-security">{text.security}</h2>
        <div className="profile-security">
          {/* Voluntary authenticated password change is deferred until the backend can verify the current password. */}
          <Link className="profile-password" to="/forgot-password">{text.changePassword}</Link>
          {lastLogin ? (
            <p>
              <span>{text.lastLogin}</span>
              <strong>{lastLogin}</strong>
            </p>
          ) : null}
        </div>
      </section>
    </section>
  );
}

function CandidateConstituencies({ language }: { language: Language }) {
  const text = TEXT[language];
  const selection = useCandidateContest();
  const contests = selection?.contests || [];
  return (
    <div className="profile-assignments">
      <h3>{text.constituencies}</h3>
      {!selection?.ready ? (
        <p>{text.loading}</p>
      ) : contests.length === 0 ? (
        <p>{text.noConstituency}</p>
      ) : (
        <ul>
          {contests.map((row) => (
            <li key={row.id}>{[row.constituency.code, row.constituency.name].filter(Boolean).join(" · ")}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
