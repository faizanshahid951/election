export type BoardState = "ahead" | "behind" | "tied" | "waiting" | "disputed";

export type BoardContestant = {
  contestantId: string;
  name: string;
  votes: number | null;
  isOwn?: boolean;
};

export type BoardStation = {
  verificationStatus?: string | null;
  votes?: number | null;
  contestants?: BoardContestant[];
};

export type ConstituencyBoard = {
  state: BoardState;
  rank: string;
  share: string;
  ownVotes: number | null;
  totalVotes: number | null;
  strongestName: string | null;
  strongestVotes: number | null;
  margin: number | null;
};

export function ordinal(place: number) {
  const hundred = place % 100;
  const ten = place % 10;
  const suffix = hundred >= 11 && hundred <= 13 ? "th" : ten === 1 ? "st" : ten === 2 ? "nd" : ten === 3 ? "rd" : "th";
  return `${place}${suffix}`;
}

export function shareText(own: number, total: number) {
  if (total <= 0) return "—";
  const tenths = Math.round((own * 1000) / total);
  const whole = Math.trunc(tenths / 10);
  const fraction = Math.abs(tenths % 10);
  return `${fraction === 0 ? whole : `${whole}.${fraction}`}%`;
}

export function rankText(own: number, others: number[]) {
  const higher = others.filter((votes) => votes > own).length;
  const tied = others.some((votes) => votes === own);
  return `${tied ? "=" : ""}${ordinal(higher + 1)}`;
}

export function stationBoard(station: BoardStation) {
  const disputed = station.verificationStatus === "DISPUTED";
  const contestants = station.contestants || [];
  const ownEntry = contestants.find((row) => row.isOwn);
  const ownVotes = ownEntry ? ownEntry.votes : station.votes ?? null;
  const others = contestants.filter((row) => !row.isOwn && row.votes !== null).map((row) => row.votes as number);
  const known = (ownVotes === null ? [] : [ownVotes]).concat(others);
  const total = known.reduce((sum, votes) => sum + votes, 0);
  if (ownVotes === null || total <= 0) {
    return { state: (disputed ? "disputed" : "waiting") as BoardState, rank: "—", share: "—", votes: ownVotes };
  }
  const maxOther = others.length ? Math.max(...others) : null;
  const state: BoardState = disputed
    ? "disputed"
    : maxOther === null || ownVotes > maxOther
      ? "ahead"
      : ownVotes < maxOther
        ? "behind"
        : "tied";
  return { state, rank: rankText(ownVotes, others), share: shareText(ownVotes, total), votes: ownVotes };
}

export function constituencyBoard(stations: BoardStation[]): ConstituencyBoard {
  const disputed = stations.some((station) => station.verificationStatus === "DISPUTED");
  const totals = new Map<string, { votes: number; name: string; isOwn: boolean }>();
  for (const station of stations) {
    const seen = new Set<string>();
    const contestants = station.contestants || [];
    if (contestants.length === 0 && station.votes !== null && station.votes !== undefined) {
      const current = totals.get("own");
      totals.set("own", { votes: (current?.votes || 0) + station.votes, name: current?.name || "You", isOwn: true });
      continue;
    }
    for (const row of contestants) {
      if (!row.contestantId || row.votes === null || seen.has(row.contestantId)) continue;
      seen.add(row.contestantId);
      const current = totals.get(row.contestantId);
      totals.set(row.contestantId, {
        votes: (current?.votes || 0) + row.votes,
        name: row.name || current?.name || "Contestant",
        isOwn: Boolean(row.isOwn || current?.isOwn),
      });
    }
  }
  const rows = [...totals.values()];
  const own = rows.find((row) => row.isOwn) || null;
  const others = rows.filter((row) => !row.isOwn);
  const totalVotes = rows.length ? rows.reduce((sum, row) => sum + row.votes, 0) : null;
  const strongest = others.reduce<{ name: string; votes: number } | null>((best, row) => {
    if (!best || row.votes > best.votes) return { name: row.name, votes: row.votes };
    return best;
  }, null);
  if (!own || totalVotes === null || totalVotes <= 0) {
    return {
      state: disputed ? "disputed" : "waiting",
      rank: "—",
      share: "—",
      ownVotes: own?.votes ?? null,
      totalVotes,
      strongestName: strongest?.name || null,
      strongestVotes: strongest?.votes ?? null,
      margin: null,
    };
  }
  const maxOther = strongest?.votes ?? null;
  const compared: BoardState = maxOther === null || own.votes > maxOther ? "ahead" : own.votes < maxOther ? "behind" : "tied";
  const state: BoardState = disputed ? "disputed" : compared;
  return {
    state,
    rank: rankText(own.votes, others.map((row) => row.votes)),
    share: shareText(own.votes, totalVotes),
    ownVotes: own.votes,
    totalVotes,
    strongestName: strongest?.name || null,
    strongestVotes: strongest?.votes ?? null,
    margin: strongest ? own.votes - strongest.votes : null,
  };
}
