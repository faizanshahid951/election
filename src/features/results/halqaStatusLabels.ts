import type { Language } from "../../shared/language/language";
import { sharedText } from "../../shared/language/sharedLabels";

/** User-facing Halqa Detail status labels. Backend status strings stay unchanged. */
export function displayHalqaStatusLabel(value: string | null | undefined, language: Language = "EN") {
  const raw = value?.trim() || "";
  if (!raw || raw === "—") return raw || "—";
  const text = sharedText(language);
  if (raw === "Counting Completed" || raw === "COMPLETED") return text.countingCompleted;
  if (raw === "Counting In Progress" || raw === "IN_PROGRESS") return text.countingInProgress;
  if (raw === "Not Started" || raw === "NOT_STARTED") return text.countingNotStarted;
  if (raw === "Form-45 Attached") return text.form45Attached;
  if (raw === "Form-45 Pending") return text.form45Pending;
  if (raw === "Pending" || raw === "PENDING") return text.pending;
  if (raw === "Pending Review") return text.pendingReview;
  if (raw === "Verified" || raw === "VERIFIED") return text.verified;
  if (raw === "Disputed" || raw === "DISPUTED") return text.disputed;
  return raw;
}

export function presentHalqaLoadError(message: string, language: Language, missing: string) {
  const shared = sharedText(language);
  if (/unauthorized|unauthenticated|401/i.test(message)) return shared.sessionRequired;
  if (/forbidden|403|not authorized/i.test(message)) return shared.recordAccessDenied;
  if (/not found|404/i.test(message)) return shared.recordNotFound;
  return message || missing;
}
