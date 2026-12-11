// Administrator identity (Cloudflare Access) and event-scoped permissions.
import type { D1Database, Env } from '../types.ts';
import { base64urlDecode } from './crypto.ts';
import { getCookie } from './http.ts';

// ---------- Cloudflare Access JWT verification ----------

interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

let keyCache: { team: string; at: number; keys: Map<string, CryptoKey> } | null = null;

async function accessKeys(team: string, force = false): Promise<Map<string, CryptoKey>> {
  if (!force && keyCache && keyCache.team === team && Date.now() - keyCache.at < 3600_000) return keyCache.keys;
  const r = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error(`Access certs fetch failed: ${r.status}`);
  const body = (await r.json()) as { keys: Jwk[] };
  const keys = new Map<string, CryptoKey>();
  for (const k of body.keys || []) {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: k.kty, n: k.n, e: k.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    keys.set(k.kid, key);
  }
  keyCache = { team, at: Date.now(), keys };
  return keys;
}

export async function verifyAccessJwt(token: string, team: string, aud: string): Promise<string | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const dec = new TextDecoder();
    const header = JSON.parse(dec.decode(base64urlDecode(parts[0]))) as { kid?: string; alg?: string };
    const payload = JSON.parse(dec.decode(base64urlDecode(parts[1]))) as {
      aud?: string | string[];
      exp?: number;
      nbf?: number;
      iss?: string;
      email?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;
    let keys = await accessKeys(team);
    let key = keys.get(header.kid);
    if (!key) {
      keys = await accessKeys(team, true);
      key = keys.get(header.kid);
    }
    if (!key) return null;
    const ok = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      base64urlDecode(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    if (!ok) return null;
    const now = Math.floor(Date.now() / 1000);
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(aud)) return null;
    if (!payload.exp || payload.exp < now) return null;
    if (payload.nbf && payload.nbf > now + 60) return null;
    if (payload.iss !== `https://${team}`) return null;
    return payload.email ? payload.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Returns the signed-in administrator's email, or null. */
export async function adminEmail(req: Request, env: Env): Promise<string | null> {
  if (env.ENVIRONMENT === 'development') {
    const dev = getCookie(req, 'ltm_dev_admin') || req.headers.get('X-Dev-Admin') || env.DEV_ADMIN_EMAIL || '';
    return dev ? dev.toLowerCase() : null;
  }
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  const token = req.headers.get('Cf-Access-Jwt-Assertion') || getCookie(req, 'CF_Authorization');
  if (!token) return null;
  return verifyAccessJwt(token, env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD);
}

// ---------- Roles ----------

export type Role = 'super_admin' | 'event_admin' | 'coordinator' | 'judge';
export type Permission = 'view' | 'review' | 'settings' | 'users' | 'judge' | 'finalize' | 'export' | 'votes';

export interface Admin {
  email: string;
  name: string;
  roles: { event_id: string; role: Role; notify_new: number }[];
}

export async function loadAdmin(db: D1Database, email: string | null): Promise<Admin | null> {
  if (!email) return null;
  const user = await db.prepare('SELECT email, name FROM admin_users WHERE email = ? AND active = 1').bind(email).first<{ email: string; name: string }>();
  if (!user) return null;
  const roles = await db
    .prepare('SELECT event_id, role, notify_new FROM role_assignments WHERE email = ?')
    .bind(email)
    .all<{ event_id: string; role: Role; notify_new: number }>();
  return { email: user.email, name: user.name, roles: roles.results };
}

export function rolesFor(admin: Admin, eventId: string): Set<Role> {
  return new Set(admin.roles.filter((r) => r.event_id === eventId || r.event_id === '*').map((r) => r.role));
}

const PERMS: Record<Role, Permission[]> = {
  super_admin: ['view', 'review', 'settings', 'users', 'judge', 'finalize', 'export', 'votes'],
  event_admin: ['view', 'review', 'settings', 'finalize', 'export', 'votes'],
  // Applications, guardian consent, communication and promo materials. No settings, opening, votes, results or export.
  coordinator: ['view', 'review'],
  judge: ['view', 'judge'],
};

export function can(admin: Admin | null, eventId: string, perm: Permission): boolean {
  if (!admin) return false;
  for (const role of rolesFor(admin, eventId)) if (PERMS[role].includes(perm)) return true;
  return false;
}

export const isSuperAdmin = (admin: Admin | null) => !!admin && admin.roles.some((r) => r.role === 'super_admin' && r.event_id === '*');

/** Email addresses of administrators who asked to be notified about new applications for an event. */
export async function notifyList(db: D1Database, eventId: string): Promise<string[]> {
  const r = await db
    .prepare(
      `SELECT DISTINCT ra.email FROM role_assignments ra JOIN admin_users u ON u.email = ra.email
       WHERE u.active = 1 AND ra.notify_new = 1 AND ra.role IN ('super_admin','event_admin','coordinator') AND (ra.event_id = ? OR ra.event_id = '*')`,
    )
    .bind(eventId)
    .all<{ email: string }>();
  return r.results.map((x) => x.email);
}
