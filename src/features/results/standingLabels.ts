import type { Language } from "../../shared/language/language";
import { sharedText } from "../../shared/language/sharedLabels";

/** User-facing constituency standing. Backend comparison strings stay unchanged. */
export function standingDisplayLabel(status: string, language: Language = "EN") {
  const text = sharedText(language);
  if (status.startsWith("Leading")) return text.ahead;
  if (status.startsWith("Trailing")) return text.behind;
  if (status.startsWith("Tied")) return text.equal;
  if (status === "Pending") return text.pending;
  if (status === "Incomplete") return text.incomplete;
  return status;
}
