import type { AuthUser } from "./api";

export type Role = AuthUser["role"];

export const ROLE_HOME: Record<Role, string> = {
  SUPER_ADMIN: "/super-admin/dashboard",
  PARTY_ADMIN: "/party-admin/dashboard",
  CANDIDATE: "/candidate/dashboard",
  POLLING_AGENT: "/agent/submit-votes",
};

export type IconName =
  | "activity"
  | "alert"
  | "arrow"
  | "building"
  | "calendar"
  | "camera"
  | "candidates"
  | "check"
  | "chevron"
  | "clipboard"
  | "clock"
  | "close"
  | "download"
  | "elections"
  | "filter"
  | "help"
  | "home"
  | "map"
  | "menu"
  | "more"
  | "notification"
  | "people"
  | "reports"
  | "search"
  | "settings"
  | "stations"
  | "trend"
  | "upload"
  | "verification";

export type NavItem = {
  section?: string;
  label: string;
  icon: IconName;
  to: string;
  end?: boolean;
};

export const NAV_BY_ROLE: Record<Role, NavItem[]> = {
  SUPER_ADMIN: [
    { section: "Workspace", label: "Overview", icon: "home", to: "/super-admin/dashboard", end: true },
    { label: "Parties", icon: "building", to: "/super-admin/parties" },
    { label: "Party Admins", icon: "people", to: "/super-admin/party-admins" },
    { label: "Elections", icon: "elections", to: "/super-admin/elections" },
    { label: "Constituencies", icon: "map", to: "/super-admin/constituencies" },
    { label: "Polling Stations", icon: "stations", to: "/super-admin/stations" },
    { label: "Candidates", icon: "candidates", to: "/super-admin/candidates" },
    { section: "Operations", label: "Results", icon: "activity", to: "/super-admin/results" },
    { label: "Reports", icon: "reports", to: "/super-admin/reports" },
    { section: "Administration", label: "Activity Log", icon: "clipboard", to: "/super-admin/activity-log" },
    { label: "Settings", icon: "settings", to: "/super-admin/settings" },
    { label: "Profile", icon: "people", to: "/super-admin/profile" },
  ],
  PARTY_ADMIN: [
    { section: "Workspace", label: "Overview", icon: "home", to: "/party-admin/dashboard", end: true },
    { label: "Elections", icon: "elections", to: "/party-admin/elections" },
    { label: "Constituencies", icon: "map", to: "/party-admin/constituencies" },
    { label: "Candidates", icon: "candidates", to: "/party-admin/candidates" },
    { label: "Election Contestants", icon: "clipboard", to: "/party-admin/contestants" },
    { label: "Agents", icon: "people", to: "/party-admin/agents" },
    { label: "Polling Stations", icon: "stations", to: "/party-admin/stations" },
    { label: "Teams & Appointments", icon: "people", to: "/party-admin/teams" },
    { section: "Operations", label: "Results", icon: "activity", to: "/party-admin/results" },
    { label: "Verification", icon: "verification", to: "/party-admin/verification" },
    { label: "Reports", icon: "reports", to: "/party-admin/reports" },
    { section: "Administration", label: "Activity Log", icon: "clipboard", to: "/party-admin/activity-log" },
    { label: "Settings", icon: "settings", to: "/party-admin/settings" },
    { label: "Profile", icon: "people", to: "/party-admin/profile" },
  ],
  CANDIDATE: [
    { label: "Overview", icon: "home", to: "/candidate/dashboard", end: true },
    { label: "Polling Stations", icon: "stations", to: "/candidate/stations" },
    { label: "Polling Agents", icon: "people", to: "/candidate/agents" },
    { label: "Election Results", icon: "activity", to: "/candidate/results" },
    { label: "Activity History", icon: "clipboard", to: "/candidate/activity-log" },
  ],
  POLLING_AGENT: [],
};

const ROLE_PREFIX: Record<Role, string> = {
  SUPER_ADMIN: "/super-admin",
  PARTY_ADMIN: "/party-admin",
  CANDIDATE: "/candidate",
  POLLING_AGENT: "/agent",
};

export function rolePrefix(role: Role): string {
  return ROLE_PREFIX[role];
}

export function profilePath(role: Role): string {
  return `${ROLE_PREFIX[role]}/profile`;
}

export function safeNext(next: string | null | undefined, role: Role): string {
  const home = ROLE_HOME[role];
  if (!next || !next.startsWith("/") || next.startsWith("//")) return home;
  const prefix = ROLE_PREFIX[role];
  if (!(next === prefix || next.startsWith(prefix + "/"))) return home;
  if (role === "POLLING_AGENT") {
    if (next === "/agent/submit-votes" || next.startsWith("/agent/submit-votes/")) return next;
    if (next === "/agent/profile" || next.startsWith("/agent/profile/")) return next;
    if (next === "/agent/activity-log" || next.startsWith("/agent/activity-log/")) return next;
    return home;
  }
  return next;
}

export function reportsPath(role: Role): string {
  if (role === "POLLING_AGENT") return ROLE_HOME[role];
  return `${ROLE_PREFIX[role]}/reports`;
}

export function activityPath(role: Role): string {
  return `${ROLE_PREFIX[role]}/activity-log`;
}

export function breadcrumbLabel(pathname: string): { to: string; label: string }[] {
  const crumbs: { to: string; label: string }[] = [{ to: "/", label: "Home" }];
  const parts = pathname.split("/").filter(Boolean);
  let acc = "";
  for (const part of parts) {
    acc += `/${part}`;
    const known = Object.values(NAV_BY_ROLE)
      .flat()
      .find((item) => item.to === acc);
    const extra: Record<string, string> = {
      "/party-admin/candidates/create": "Add Candidate",
      "/candidate/agents/create": "Add Agent",
      "/super-admin/stations": "Polling Stations",
      "/candidate/profile": "Profile",
      "/super-admin/parties/create": "Add party",
      "/agent/submit-votes": "Submit votes",
    };
    crumbs.push({
      to: acc,
      label: extra[acc] || known?.label || part.replace(/-/g, " "),
    });
  }
  return crumbs;
}
