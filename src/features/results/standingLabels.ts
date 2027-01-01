/** User-facing constituency standing. Backend comparison strings stay unchanged. */
export function standingDisplayLabel(status: string) {
  if (status.startsWith("Leading")) return "Ahead";
  if (status.startsWith("Trailing")) return "Behind";
  if (status.startsWith("Tied")) return "Equal";
  return status;
}
