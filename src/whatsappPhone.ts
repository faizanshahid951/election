/** Digits for https://wa.me/, or null when the number cannot open a chat. */
export function whatsappNumber(value: string | null | undefined) {
  const trimmed = (value || "").trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith("+");
  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("00")) digits = digits.slice(2);
  else if (!hasPlus && /^03\d{9}$/.test(digits)) digits = `92${digits.slice(1)}`;
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  return digits;
}
