import * as crypto from 'crypto';
import { isStrongPassword } from './password-policy';

export const TEMP_PASSWORD_HOURS = 24;
export { isStrongPassword };

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@$%*';

export function generateTemporaryPassword(length = 24): string {
  const size = Math.max(20, length);
  const bytes = crypto.randomBytes(size);
  return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join('');
}
