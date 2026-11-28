import * as crypto from 'crypto';

export const TEMP_PASSWORD_HOURS = 24;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@$%*';

export function generateTemporaryPassword(length = 24): string {
  const size = Math.max(20, length);
  const bytes = crypto.randomBytes(size);
  return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join('');
}

export function isStrongPassword(password: string): boolean {
  if (password.length < 12) return false;
  if (!/[A-Za-z]/.test(password)) return false;
  if (!/[0-9]/.test(password)) return false;
  return true;
}
