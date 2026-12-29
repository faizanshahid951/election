/** Tile fills read the shared standing variables in src/index.css. */
export const PERFORMANCE_TILE = {
  ahead: { color: "var(--standing-ahead)", ink: "var(--standing-ahead-ink)" },
  behind: { color: "var(--standing-behind)", ink: "var(--standing-behind-ink)" },
  tied: { color: "var(--standing-equal)", ink: "var(--standing-equal-ink)" },
  waiting: { color: "var(--standing-waiting)", ink: "var(--standing-waiting-ink)" },
  disputed: { color: "var(--standing-disputed)", ink: "var(--standing-disputed-ink)" },
} as const;

export const STATION_PERFORMANCE_TILE = {
  leading: PERFORMANCE_TILE.ahead,
  trailing: PERFORMANCE_TILE.behind,
  tied: PERFORMANCE_TILE.tied,
  waiting: PERFORMANCE_TILE.waiting,
  disputed: PERFORMANCE_TILE.disputed,
} as const;
