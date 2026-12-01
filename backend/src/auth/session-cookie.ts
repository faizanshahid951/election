import { ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import type { Request, Response } from 'express';

export const REFRESH_COOKIE = 'ec_refresh';
export const CSRF_COOKIE = 'ec_csrf';
export const CSRF_HEADER = 'x-csrf-token';

export function refreshCookiePath() {
  return process.env.COOKIE_PATH || '/api/auth';
}

function secureCookie() {
  return process.env.NODE_ENV === 'production';
}

function serializeCookie(
  name: string,
  value: string,
  options: { httpOnly: boolean; path: string; maxAgeMs: number },
) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path}`,
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeMs / 1000))}`,
  ];
  if (options.httpOnly) parts.push('HttpOnly');
  if (secureCookie()) parts.push('Secure');
  if (options.maxAgeMs <= 0) parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  return parts.join('; ');
}

export function readCookie(header: string | undefined, name: string) {
  if (!header) return null;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    if (key !== name) continue;
    return decodeURIComponent(part.slice(separator + 1).trim());
  }
  return null;
}

export function assertCsrf(req: Request) {
  const cookie = readCookie(req.headers.cookie, CSRF_COOKIE);
  const header = req.header(CSRF_HEADER);
  if (!cookie || !header) throw new ForbiddenException('Refresh could not be confirmed.');
  const left = Buffer.from(cookie);
  const right = Buffer.from(header);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) {
    throw new ForbiddenException('Refresh could not be confirmed.');
  }
}

export function setSessionCookies(res: Response, refreshToken: string, csrfToken: string, maxAgeMs: number) {
  res.append('Set-Cookie', serializeCookie(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    path: refreshCookiePath(),
    maxAgeMs,
  }));
  res.append('Set-Cookie', serializeCookie(CSRF_COOKIE, csrfToken, {
    httpOnly: false,
    path: '/',
    maxAgeMs,
  }));
}

export function clearSessionCookies(res: Response) {
  res.append('Set-Cookie', serializeCookie(REFRESH_COOKIE, '', {
    httpOnly: true,
    path: refreshCookiePath(),
    maxAgeMs: 0,
  }));
  res.append('Set-Cookie', serializeCookie(CSRF_COOKIE, '', {
    httpOnly: false,
    path: '/',
    maxAgeMs: 0,
  }));
}

export function newCsrfToken() {
  return crypto.randomBytes(32).toString('hex');
}
