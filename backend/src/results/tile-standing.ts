export type TileStanding = 'ahead' | 'behind' | 'tied' | 'waiting' | 'disputed';

export type TileStation = {
  verificationStatus?: string | null;
  entries: { contestantId: string; votes: number }[];
};

export function collectContestantTotals(stations: TileStation[]) {
  const totals = new Map<string, number>();
  let disputed = false;
  for (const station of stations) {
    if (station.verificationStatus === 'DISPUTED') disputed = true;
    const seen = new Set<string>();
    for (const entry of station.entries) {
      if (!entry.contestantId || seen.has(entry.contestantId) || !Number.isFinite(entry.votes)) continue;
      seen.add(entry.contestantId);
      totals.set(entry.contestantId, (totals.get(entry.contestantId) || 0) + entry.votes);
    }
  }
  return { totals, disputed };
}

export function voteSummary(ownContestantId: string, stations: TileStation[], names: Record<string, string> = {}) {
  const { totals } = collectContestantTotals(stations);
  const ownVotes = totals.has(ownContestantId) ? (totals.get(ownContestantId) as number) : null;
  let strongestOpponentId: string | null = null;
  let strongestOpponentVotes: number | null = null;
  for (const [contestantId, votes] of totals) {
    if (contestantId === ownContestantId) continue;
    if (strongestOpponentVotes === null || votes > strongestOpponentVotes) {
      strongestOpponentVotes = votes;
      strongestOpponentId = contestantId;
    }
  }
  const totalVotes = totals.size ? [...totals.values()].reduce((sum, votes) => sum + votes, 0) : null;
  return {
    ownVotes,
    strongestOpponentVotes,
    strongestOpponentName: strongestOpponentId ? names[strongestOpponentId] || null : null,
    margin: ownVotes !== null && strongestOpponentVotes !== null ? ownVotes - strongestOpponentVotes : null,
    totalVotes,
  };
}

export function constituencyTile(ownContestantId: string, stations: TileStation[]) {
  const { totals, disputed } = collectContestantTotals(stations);
  if (!totals.has(ownContestantId)) {
    return { standing: disputed ? 'disputed' as TileStanding : 'waiting' as TileStanding, percentage: null as string | null, rank: null as string | null };
  }
  const ownVotes = totals.get(ownContestantId) as number;
  const totalVotes = [...totals.values()].reduce((sum, votes) => sum + votes, 0);
  if (totalVotes <= 0) {
    return { standing: disputed ? 'disputed' as TileStanding : 'waiting' as TileStanding, percentage: null, rank: null };
  }
  let highestOther: number | null = null;
  let higher = 0;
  let tiedRank = false;
  for (const [contestantId, votes] of totals) {
    if (contestantId === ownContestantId) continue;
    highestOther = highestOther === null ? votes : Math.max(highestOther, votes);
    if (votes > ownVotes) higher += 1;
    else if (votes === ownVotes) tiedRank = true;
  }
  const standing: TileStanding = disputed
    ? 'disputed'
    : highestOther === null || ownVotes > highestOther
      ? 'ahead'
      : ownVotes < highestOther
        ? 'behind'
        : 'tied';
  const place = higher + 1;
  return { standing, percentage: formatShare(ownVotes, totalVotes), rank: `${tiedRank ? '=' : ''}${ordinal(place)}` };
}

function ordinal(rank: number) {
  const hundred = rank % 100;
  const ten = rank % 10;
  const suffix = hundred >= 11 && hundred <= 13 ? 'th' : ten === 1 ? 'st' : ten === 2 ? 'nd' : ten === 3 ? 'rd' : 'th';
  return `${rank}${suffix}`;
}

function formatShare(ownVotes: number, totalVotes: number) {
  const tenths = Math.round((ownVotes * 1000) / totalVotes);
  const whole = Math.trunc(tenths / 10);
  const fraction = Math.abs(tenths % 10);
  return fraction === 0 ? String(whole) : `${whole}.${fraction}`;
}
