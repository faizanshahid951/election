export type PartyElectionChoice = {
  id: string;
  status?: string | null;
  date?: string | null;
};

function calendarDay(value: string | null | undefined) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const stamp = Date.UTC(year, month - 1, day);
  const parsed = new Date(stamp);
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return stamp;
}

function todayStamp(now: Date) {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

function dayDistance(row: PartyElectionChoice, today: number) {
  const day = calendarDay(row.date);
  if (day === null) return Number.POSITIVE_INFINITY;
  return Math.abs(day - today);
}

function nearestPoll(rows: PartyElectionChoice[], today: number) {
  let best = rows[0];
  let bestDistance = dayDistance(rows[0], today);
  for (const row of rows.slice(1)) {
    const distance = dayDistance(row, today);
    if (distance < bestDistance) {
      best = row;
      bestDistance = distance;
    }
  }
  return best;
}

function nearestScheduled(rows: PartyElectionChoice[], today: number) {
  let upcoming: PartyElectionChoice | null = null;
  let upcomingDay = Number.POSITIVE_INFINITY;
  let recent: PartyElectionChoice | null = null;
  let recentDay = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    const day = calendarDay(row.date);
    if (day === null) continue;
    if (day >= today && day < upcomingDay) {
      upcoming = row;
      upcomingDay = day;
    } else if (day < today && day > recentDay) {
      recent = row;
      recentDay = day;
    }
  }
  return upcoming || recent || rows[0];
}

export function defaultPartyElectionId(elections: PartyElectionChoice[], now = new Date()) {
  if (elections.length === 0) return "all";
  const today = todayStamp(now);
  const polling = elections.filter((row) => row.status === "POLLING_ACTIVE");
  if (polling.length > 0) return nearestPoll(polling, today).id;
  const scheduled = elections.filter((row) => row.status === "SCHEDULED");
  if (scheduled.length > 0) return nearestScheduled(scheduled, today).id;
  return elections[0].id;
}

export function resolvePartyOverviewElection(
  savedElectionId: string | null | undefined,
  elections: PartyElectionChoice[],
  now = new Date(),
) {
  if (savedElectionId === "all") return "all";
  if (savedElectionId && elections.some((row) => row.id === savedElectionId)) return savedElectionId;
  return defaultPartyElectionId(elections, now);
}
