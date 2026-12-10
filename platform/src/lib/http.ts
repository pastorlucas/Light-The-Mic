import type { Env } from '../types.ts';
import { hmacHex } from './crypto.ts';

export const CSP = [
  "default-src 'self'",
  "script-src 'self' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://i.ytimg.com",
  "font-src 'self'",
  "media-src 'self'",
  "frame-src https://www.youtube-nocookie.com https://www.facebook.com https://challenges.cloudflare.com",
  "connect-src 'self'",
  "form-action 'self' https://www.facebook.com",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
].join('; ');

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

export function htmlResponse(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': CSP,
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      ...headers,
    },
  });
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers },
  });
}

export function redirect(location: string, status = 303, headers: Record<string, string> = {}): Response {
  return new Response(null, { status, headers: { Location: location, 'Cache-Control': 'no-store', ...headers } });
}

export function text(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS, ...headers } });
}

export function getCookie(req: Request, name: string): string | null {
  const h = req.headers.get('Cookie') || '';
  for (const part of h.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) {
      try {
        return decodeURIComponent(part.slice(i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function cookie(
  env: Env,
  name: string,
  value: string,
  opts: { maxAge?: number; httpOnly?: boolean; path?: string } = {},
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${opts.path || '/'}`, 'SameSite=Lax'];
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${opts.maxAge}`);
  if (opts.httpOnly !== false) parts.push('HttpOnly');
  if (env.ENVIRONMENT !== 'development') parts.push('Secure');
  return parts.join('; ');
}

export function clientIp(req: Request): string {
  return (
    req.headers.get('CF-Connecting-IP') ||
    (req.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    '0.0.0.0'
  );
}

export async function ipHash(env: Env, req: Request): Promise<string> {
  return (await hmacHex(env.HASH_SALT, `ip:${clientIp(req)}`)).slice(0, 32);
}

/** CSRF defence: state-changing requests must come from our own origin. */
export function sameOrigin(req: Request): boolean {
  const host = new URL(req.url).host;
  const origin = req.headers.get('Origin');
  if (origin && origin !== 'null') {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  const site = req.headers.get('Sec-Fetch-Site');
  if (site) return site === 'same-origin' || site === 'none';
  const referer = req.headers.get('Referer');
  if (referer) {
    try {
      return new URL(referer).host === host;
    } catch {
      return false;
    }
  }
  return origin !== 'null';
}

/** True only for loopback / private-network hosts (wrangler dev, a phone on the same Wi-Fi). */
export function isLocalHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '127.0.0.1') return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/**
 * Development features (sign-in switcher, X-Dev-Admin, test clock, on-screen vote codes, Turnstile bypass)
 * run only when ENVIRONMENT is "development" AND the request is addressed to a local host.
 * Any other combination is treated as production, so a mis-configured deploy fails closed.
 */
export function effectiveEnvironment(env: Env, url: URL): 'development' | 'production' {
  return env.ENVIRONMENT === 'development' && isLocalHost(url.hostname) ? 'development' : 'production';
}

/** Supported request body types for HTML form posts. */
export function isFormRequest(req: Request): boolean {
  const ct = (req.headers.get('Content-Type') || '').toLowerCase();
  return ct.startsWith('multipart/form-data') || ct.startsWith('application/x-www-form-urlencoded');
}

/** Current time. In development a test clock can be set with the X-Dev-Now header or ltm_dev_now cookie. */
export function nowFor(req: Request, env: Env): number {
  if (env.ENVIRONMENT === 'development') {
    const v = req.headers.get('X-Dev-Now') || getCookie(req, 'ltm_dev_now');
    if (v) {
      const t = Date.parse(v);
      if (!Number.isNaN(t)) return t;
    }
  }
  return Date.now();
}

/** Cloudflare request metadata (absent outside Cloudflare). */
export function cfInfo(req: Request): { asn: number | null; country: string | null } {
  const cf = (req as unknown as { cf?: { asn?: number; country?: string } }).cf;
  return { asn: typeof cf?.asn === 'number' ? cf.asn : null, country: cf?.country || null };
}

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

export function corsFor(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  const allowed = [env.SITE_URL, 'https://www.lightthemic.com', 'http://localhost:4000', 'http://127.0.0.1:5500'];
  return allowed.includes(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
}
