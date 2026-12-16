import { parsePhoneNumberFromString } from 'libphonenumber-js';

export const AGENT_PHONE_REQUIRED = 'Phone number is required.';
export const AGENT_PHONE_INVALID =
  'Enter a valid phone number. Pakistan numbers can start with 0. Numbers outside Pakistan need a + country code.';

/** Format check only. This does not prove the number is owned or registered on WhatsApp. */
export function normalizeAgentPhone(input: string | null | undefined): string {
  const trimmed = (input ?? '').trim();
  if (!trimmed) throw new Error(AGENT_PHONE_REQUIRED);
  const pluses = trimmed.match(/\+/g)?.length ?? 0;
  if (/[A-Za-z]/.test(trimmed) || pluses > 1 || (pluses === 1 && !trimmed.startsWith('+')) || !/^[+\d][\d\s().+-]*$/.test(trimmed)) {
    throw new Error(AGENT_PHONE_INVALID);
  }
  const parsed = parsePhoneNumberFromString(trimmed, 'PK');
  if (!parsed?.isValid()) throw new Error(AGENT_PHONE_INVALID);
  return parsed.number;
}

export function agentPhoneError(input: string | null | undefined) {
  try {
    normalizeAgentPhone(input);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : AGENT_PHONE_INVALID;
  }
}

/** Email invitations keep the address and the normalized phone in the existing destination field. */
export function packInvitationDestination(email: string | null, phone: string) {
  return email ? `${email}\n${phone}` : phone;
}

export function readInvitationContact(value: string) {
  const [first, second] = value.split('\n');
  if (second) return { email: first.includes('@') ? first : null, phone: second };
  if (first.includes('@')) return { email: first, phone: null as string | null };
  return { email: null as string | null, phone: first || null };
}
