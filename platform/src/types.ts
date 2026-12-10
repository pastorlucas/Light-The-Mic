// Minimal structural types for the Cloudflare bindings we use.
// Declared locally so the code runs unchanged under Node (type stripping) for tests.

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta: { changes?: number; last_row_id?: number };
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}

export interface R2ObjectBody {
  body: ReadableStream | null;
  httpMetadata?: { contentType?: string };
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface R2Bucket {
  put(key: string, value: ArrayBuffer | Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<R2ObjectBody | null>;
  delete(key: string): Promise<void>;
}

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  ENVIRONMENT: string;            // 'development' | 'production'
  PUBLIC_BASE_URL: string;        // e.g. https://vote.lightthemic.com
  SITE_URL: string;               // e.g. https://lightthemic.com
  DEFAULT_EVENT_ID: string;       // e.g. cdo-2027
  EMAIL_FROM: string;
  HASH_SALT: string;              // secret
  STATUS_SECRET: string;          // secret (derives private status links)
  ACCESS_TEAM_DOMAIN?: string;    // e.g. lightthemic.cloudflareaccess.com
  ACCESS_AUD?: string;            // Access application AUD tag
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;      // secret
  RESEND_API_KEY?: string;        // secret
  FACEBOOK_APP_ID?: string;
  FACEBOOK_APP_SECRET?: string;   // secret
  DEV_ADMIN_EMAIL?: string;       // development only
}

export interface ExecCtx {
  waitUntil(promise: Promise<unknown>): void;
}

export interface App {
  req: Request;
  env: Env;
  ctx: ExecCtx;
  url: URL;
  now: number;
}
