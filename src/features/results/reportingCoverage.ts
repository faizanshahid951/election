/** Whole percentages, with one decimal only when the value is not whole.
 * Incomplete coverage never displays as 100%, and a positive count never displays as 0%.
 * A constituency with no polling stations has no coverage figure.
 */
export function reportingCoverageLabel(
  reported: number | null | undefined,
  total: number | null | undefined,
  unavailable = "N/A",
) {
  if (typeof reported !== "number" || typeof total !== "number") return unavailable;
  if (!Number.isFinite(reported) || !Number.isFinite(total) || total <= 0) return unavailable;
  if (reported <= 0) return "0%";
  if (reported >= total) return "100%";
  const tenths = Math.round(((reported * 100) / total) * 10);
  const capped = Math.min(999, Math.max(1, tenths));
  const whole = Math.trunc(capped / 10);
  const fraction = capped % 10;
  return fraction === 0 ? `${whole}%` : `${whole}.${fraction}%`;
}
