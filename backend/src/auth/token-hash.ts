import { createHash, randomBytes } from 'crypto';

export function hashSecret(raw: string) {
  return createHash('sha256').update(raw).digest('hex');
}

export function newSetupSecret() {
  return randomBytes(32).toString('base64url');
}
