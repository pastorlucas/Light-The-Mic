// In-process test harness: runs the real Worker against Node's built-in SQLite (as D1)
// and an in-memory R2, with no npm dependencies and no network.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import worker from '../src/index.ts';
import type { D1Database, D1PreparedStatement, D1Result, Env, R2Bucket } from '../src/types.ts';

const ROOT = join(import.meta.dirname, '..');

function norm(params: unknown[]): (string | number | null)[] {
  return params.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : (v as string | number | null)));
}

function plain<T>(row: unknown): T {
  return row ? ({ ...(row as object) } as T) : (row as T);
}

export function makeD1(db: DatabaseSync): D1Database {
  // Synchronous executor per statement, so batch() can run a whole transaction without yielding,
  // exactly like D1, where a batch is one atomic transaction that concurrent requests cannot interleave with.
  const runners = new WeakMap<D1PreparedStatement, () => D1Result>();
  const make = (sql: string, params: unknown[] = []): D1PreparedStatement => {
    const runSync = (): D1Result => {
      const st = db.prepare(sql);
      if (/\breturning\b/i.test(sql)) {
        const rows = st.all(...norm(params)) as unknown[];
        return { results: rows.map((r) => plain<Record<string, unknown>>(r)), success: true, meta: { changes: rows.length } };
      }
      const r = st.run(...norm(params));
      return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    };
    const stmt: D1PreparedStatement = {
      bind: (...vals: unknown[]) => make(sql, vals),
      first: async <T>(col?: string) => {
        const row = db.prepare(sql).get(...norm(params)) as Record<string, unknown> | undefined;
        if (!row) return null;
        return (col ? row[col] : plain<T>(row)) as T;
      },
      all: async <T>() => ({ results: (db.prepare(sql).all(...norm(params)) as unknown[]).map((r) => plain<T>(r)), success: true, meta: {} }) as D1Result<T>,
      run: async () => runSync(),
    };
    runners.set(stmt, runSync);
    return stmt;
  };
  return {
    prepare: (sql: string) => make(sql),
    batch: async (stmts: D1PreparedStatement[]) => {
      db.exec('BEGIN');
      try {
        const out = stmts.map((s) => runners.get(s)!());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

export function makeR2(): R2Bucket & { store: Map<string, { bytes: Uint8Array<ArrayBuffer>; type?: string }> } {
  const store = new Map<string, { bytes: Uint8Array<ArrayBuffer>; type?: string }>();
  return {
    store,
    put: async (key, value, opts) => {
      // Copy into a fresh ArrayBuffer so later changes by the caller cannot alter the stored object.
      const bytes = Uint8Array.from(value instanceof Uint8Array ? value : new Uint8Array(value));
      store.set(key, { bytes, type: opts?.httpMetadata?.contentType });
    },
    get: async (key) => {
      const o = store.get(key);
      if (!o) return null;
      return {
        body: new Blob([o.bytes]).stream(),
        httpMetadata: { contentType: o.type },
        arrayBuffer: async () => o.bytes.slice().buffer,
      };
    },
    delete: async (key) => {
      store.delete(key);
    },
  };
}

/** Stub for outbound HTTP: YouTube oEmbed succeeds for known ids, everything else fails fast. */
export function stubNetwork(): void {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith('https://www.youtube.com/oembed')) {
      if (url.includes('NOTFOUND000')) return new Response('Not Found', { status: 404 });
      return new Response(JSON.stringify({ title: 'Test performance' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`Network disabled in tests: ${url}`);
  }) as typeof fetch;
}

export const TIMES = {
  registration: '2026-12-20T02:00:00.000Z',
  reviewWindow: '2027-01-11T06:00:00.000Z',
  afterCorrections: '2027-01-11T09:00:00.000Z',
  voting1: '2027-01-12T02:00:00.000Z',
  voting2: '2027-01-13T02:00:00.000Z',
  voting3: '2027-01-14T02:00:00.000Z',
  afterVoting: '2027-01-22T11:00:00.000Z',
};

export interface Harness {
  env: Env;
  sqlite: DatabaseSync;
  r2: ReturnType<typeof makeR2>;
  request(path: string, init?: RequestOpts): Promise<Response>;
}

export type RequestOpts = RequestInit & {
  now?: string;
  admin?: string;
  cookies?: Record<string, string>;
  /** Simulated client IP (CF-Connecting-IP). */
  ip?: string;
  /** Base URL the request is addressed to (default http://localhost:8787). */
  base?: string;
};

/** devSeed: false leaves the database as production setup creates it (event in draft, no dev admins). */
export function setup(envOverrides: Partial<Env> = {}, { devSeed = true } = {}): Harness {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  // Apply every migration in order, as `wrangler d1 migrations apply` does.
  for (const file of readdirSync(join(ROOT, 'migrations')).filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(join(ROOT, 'migrations', file), 'utf8'));
  }
  sqlite.exec(readFileSync(join(ROOT, 'scripts', 'seed-cdo-2027.sql'), 'utf8'));
  if (devSeed) sqlite.exec(readFileSync(join(ROOT, 'scripts', 'seed-dev-admins.sql'), 'utf8'));
  const r2 = makeR2();
  const env: Env = {
    DB: makeD1(sqlite),
    MEDIA: r2,
    ENVIRONMENT: 'development',
    PUBLIC_BASE_URL: 'http://localhost:8787',
    SITE_URL: 'https://lightthemic.com',
    DEFAULT_EVENT_ID: 'cdo-2027',
    EMAIL_FROM: 'Light The Mic <noreply@lightthemic.com>',
    HASH_SALT: 'test-salt',
    STATUS_SECRET: 'test-status-secret',
    DEV_ADMIN_EMAIL: '',
    ...envOverrides,
  };
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) };
  return {
    env,
    sqlite,
    r2,
    async request(path, init = {}) {
      const headers = new Headers(init.headers || {});
      if (init.now) headers.set('X-Dev-Now', init.now);
      if (init.admin) headers.set('X-Dev-Admin', init.admin);
      if (init.cookies && Object.keys(init.cookies).length) {
        headers.set('Cookie', Object.entries(init.cookies).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; '));
      }
      const base = init.base || 'http://localhost:8787';
      // Browsers send Origin on POST; keep any Origin a test sets explicitly (e.g. to simulate a cross-site attack).
      if (init.method && init.method !== 'GET' && !headers.has('Origin')) headers.set('Origin', base);
      if (init.ip) headers.set('CF-Connecting-IP', init.ip);
      const { now: _n, admin: _a, cookies: _c, ip: _i, base: _b, ...rest } = init;
      const req = new Request(`${base}${path}`, { ...rest, headers, redirect: 'manual' });
      const res = await worker.fetch(req, env, ctx);
      await Promise.all(pending.splice(0));
      return res;
    },
  };
}

/**
 * Human-readable form of a redirect: path, raw query and the decoded ?ok= / ?err= messages.
 * (The server builds messages with URLSearchParams, which encodes spaces as "+", so
 * decodeURIComponent alone would not recover the text.)
 */
export function loc(res: Response): string {
  const l = res.headers.get('Location') || '';
  if (!l) return '';
  const u = new URL(l, 'http://localhost');
  return [u.pathname, u.search, ...u.searchParams.values()].join(' ');
}

let ipCounter = 0;
/** A fresh simulated client IP, so tests of other features are not caught by per-IP rate limits. */
export function freshIp(): string {
  ipCounter++;
  return `198.51.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`;
}

/** Collects Set-Cookie values into a jar. */
export function absorbCookies(res: Response, jar: Record<string, string>): void {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const c of list) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    const name = pair.slice(0, i);
    const value = decodeURIComponent(pair.slice(i + 1));
    if (/Max-Age=0/i.test(c) || value === '') delete jar[name];
    else jar[name] = value;
  }
}

export function fakeJpeg(size = 4000): Blob {
  const b = new Uint8Array(size);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  for (let i = 4; i < size; i++) b[i] = i % 251;
  return new Blob([b], { type: 'image/jpeg' });
}

export interface RegOverrides {
  [k: string]: string | undefined;
}

export function regForm(o: RegOverrides = {}, members: unknown[] = [], photo: Blob | null = fakeJpeg()): FormData {
  const base: Record<string, string> = {
    stageName: 'Test Artist',
    isGroup: '0',
    category: 'Vocal Solo',
    videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
    bio: 'I sing worship songs at my church every Sunday and love Jesus.',
    contactName: 'Juan Dela Cruz',
    dob: '2000-05-10',
    city: 'Cagayan de Oro',
    country: 'Philippines',
    church: '',
    facebookContact: 'facebook.com/juan.delacruz',
    mobile: '0917 123 4567',
    email: '',
    rulesAccepted: 'on',
    copyrightConfirmed: 'on',
    publishConsent: 'on',
  };
  const fd = new FormData();
  for (const [k, v] of Object.entries({ ...base, ...o })) if (v !== undefined) fd.append(k, v);
  fd.append('members', JSON.stringify(members));
  if (photo) fd.append('photo', photo, 'photo.jpg');
  return fd;
}

export function quiet(): () => void {
  const log = console.log;
  console.log = () => {};
  return () => {
    console.log = log;
  };
}
