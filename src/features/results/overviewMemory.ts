export type OverviewMemory = {
  electionId?: string;
  electionTitle?: string;
  typeId?: string;
  province?: string;
  candidateId?: string;
  query?: string;
  standing?: string;
  selectedContestId?: string;
  scroll?: number;
  tileScroll?: number;
};

function key(scope: string) {
  return `ec-overview:${scope}`;
}

export function readOverviewMemory(scope: string): OverviewMemory {
  try {
    const raw = sessionStorage.getItem(key(scope));
    return raw ? JSON.parse(raw) as OverviewMemory : {};
  } catch {
    return {};
  }
}

export function writeOverviewMemory(scope: string, patch: OverviewMemory) {
  const next = { ...readOverviewMemory(scope), ...patch };
  sessionStorage.setItem(key(scope), JSON.stringify(next));
}

export function readHalqaScroll(contestId: string) {
  const value = Number(sessionStorage.getItem(`ec-halqa-scroll:${contestId}`));
  return Number.isFinite(value) ? value : 0;
}

export function writeHalqaScroll(contestId: string, scroll: number) {
  sessionStorage.setItem(`ec-halqa-scroll:${contestId}`, String(scroll));
}
