// Shared admin layout and helpers.
import type { App } from '../types.ts';
import type { Admin } from '../lib/auth.ts';
import { can, isSuperAdmin } from '../lib/auth.ts';
import type { EventRec } from '../lib/db.ts';
import { html, page, raw, type Raw } from '../lib/html.ts';
import { htmlResponse, isFormRequest } from '../lib/http.ts';
import { formatLocal, phaseAt } from '../lib/time.ts';

export interface AdminCtx extends App {
  admin: Admin;
}

export function adminPage(a: AdminCtx, e: EventRec | null, title: string, body: Raw, opts: { scripts?: string[]; flash?: string | null; error?: string | null } = {}): Response {
  const nav = e
    ? html`<nav class="admin-nav" aria-label="Admin">
  <a href="/admin/e/${e.id}">Applications</a>
  ${can(a.admin, e.id, 'votes') ? html`<a href="/admin/e/${e.id}/votes">Votes</a>` : ''}
  ${can(a.admin, e.id, 'finalize') ? html`<a href="/admin/e/${e.id}/results">Finalists</a>` : ''}
  ${can(a.admin, e.id, 'judge') ? html`<a href="/admin/e/${e.id}/judge">Judging</a>` : ''}
  ${can(a.admin, e.id, 'review') ? html`<a href="/admin/e/${e.id}/promo">Promo</a>` : ''}
  ${can(a.admin, e.id, 'settings') ? html`<a href="/admin/e/${e.id}/settings">Settings</a>` : ''}
  ${can(a.admin, e.id, 'export') ? html`<a href="/admin/e/${e.id}/export">Export</a>` : ''}
  ${can(a.admin, e.id, 'review') ? html`<a href="/admin/e/${e.id}/audit">Audit</a>` : ''}
  ${isSuperAdmin(a.admin) ? html`<a href="/admin/users">Users</a>` : ''}
  <a href="/admin">Events</a>
</nav>`
    : html`<nav class="admin-nav"><a href="/admin">Events</a>${isSuperAdmin(a.admin) ? html`<a href="/admin/users">Users</a>` : ''}</nav>`;
  const phase = e ? phaseAt(e.status, e.config, a.now) : null;
  const devBar =
    a.env.ENVIRONMENT === 'development'
      ? html`<div class="dev-bar">DEVELOPMENT · signed in as ${a.admin.email} · clock ${new Date(a.now).toISOString()} · <a href="/admin/dev">switch user / clock</a></div>`
      : '';
  const flash = opts.flash ? html`<div class="notice success" role="status">${opts.flash}</div>` : '';
  const err = opts.error ? html`<div class="notice error" role="alert">${opts.error}</div>` : '';
  return htmlResponse(
    page(
      {
        title: `${title} | LTM Admin`,
        noindex: true,
        tag: e ? `${e.short_name} admin${phase ? ` · ${phase}` : ''}` : 'Admin',
        homeHref: e ? `/admin/e/${e.id}` : '/admin',
        bodyClass: 'admin',
        scripts: ['/static/js/common.js', '/static/js/admin.js', ...(opts.scripts || [])],
      },
      html`${devBar}<div class="wrap admin-wrap">${nav}${flash}${err}<main>${body}</main></div>`,
    ),
  );
}

export function forbidden(a: AdminCtx, msg = 'You do not have permission for this page.'): Response {
  return htmlResponse(page({ title: 'Not authorised', noindex: true, bodyClass: 'admin' }, html`<main class="wrap section"><h1>Not authorised</h1><p>${msg}</p><p><a href="/admin">Back</a></p></main>`), 403);
}

export function flashFrom(app: App): { flash: string | null; error: string | null } {
  const f = app.url.searchParams.get('ok');
  const e = app.url.searchParams.get('err');
  return { flash: f ? f.slice(0, 300) : null, error: e ? e.slice(0, 500) : null };
}

export const back = (path: string, ok?: string, err?: string) => {
  const q = new URLSearchParams();
  if (ok) q.set('ok', ok);
  if (err) q.set('err', err);
  const qs = q.toString();
  return `${path}${qs ? (path.includes('?') ? '&' : '?') + qs : ''}`;
};

/** Reads an HTML form body. A missing or unreadable body yields an empty form (callers validate every field). */
export async function formAll(req: Request): Promise<FormData> {
  if (!isFormRequest(req)) return new FormData();
  try {
    return await req.formData();
  } catch {
    return new FormData();
  }
}

export async function formFields(req: Request): Promise<(k: string) => string> {
  const f = await formAll(req);
  return (k: string) => {
    const v = f.get(k);
    return typeof v === 'string' ? v.trim() : '';
  };
}

export function csv(rows: (string | number | null | undefined)[][]): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    // Neutralise spreadsheet formula injection.
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

export function csvResponse(name: string, body: string): Response {
  return new Response(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export function localTime(e: EventRec, isoStr: string | null): string {
  return isoStr ? formatLocal(isoStr, e.utc_offset_minutes, e.config.timezone_label) : '';
}

export { raw };
