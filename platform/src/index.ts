// Light The Mic competition platform: Cloudflare Worker entry point.
import type { App, Env, ExecCtx } from './types.ts';
import { runCron } from './cron.ts';
import { html, page } from './lib/html.ts';
import { effectiveEnvironment, htmlResponse, isLocalHost, nowFor, text } from './lib/http.ts';
import { adminRouter } from './routes/admin.ts';
import { eventPublicJson, preferencesApi, registerApi, statusPage, statusUpdateApi } from './routes/participant.ts';
import { artistPage, dataDeletionPage, finalistsPage, galleryPage, homePage, notFoundPage, ogMedia, photoMedia, privacyPage, registerPage, rulesPage } from './routes/public.ts';
import { castVote, emailStart, emailVerify, facebookCallback, facebookStart, voterLogout, voterMe } from './routes/vote.ts';

export async function handle(req: Request, rawEnv: Env, ctx: ExecCtx): Promise<Response> {
  const url = new URL(req.url);
  // Development shortcuts work only on a local host; everywhere else the Worker behaves as production.
  const env: Env = { ...rawEnv, ENVIRONMENT: effectiveEnvironment(rawEnv, url) };
  const app: App = { req, env, ctx, url, now: nowFor(req, env) };
  let segs: string[];
  try {
    segs = url.pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  } catch {
    return notFoundPage();
  }
  const [s0, s1, s2, s3, s4] = segs;

  if (s0 === 'static' && env.ASSETS) return env.ASSETS.fetch(req);
  if (s0 === 'robots.txt') return text('User-agent: *\nDisallow: /admin\nDisallow: /s/\nDisallow: /api/\n');
  if (s0 === 'health') return text('ok');
  if (s0 === 'admin') return adminRouter(app, segs.slice(1));

  if (s0 === 'api') {
    // /api/events/:id/...
    if (s1 === 'events' && s2) {
      if (!s3) return eventPublicJson(app, s2);
      if (s3 === 'public') return eventPublicJson(app, s2);
      if (s3 === 'register') return registerApi(app, s2);
      if (s3 === 'vote') return castVote(app, s2);
      if (s3 === 'voter') {
        if (s4 === 'me') return voterMe(app, s2);
        if (s4 === 'logout') return voterLogout(app, s2);
        if (s4 === 'email-start') return emailStart(app, s2);
        if (s4 === 'email-verify') return emailVerify(app, s2);
      }
    }
    // /api/s/:token/...
    if (s1 === 's' && s2) {
      if (s3 === 'update') return statusUpdateApi(app, s2);
      if (s3 === 'preferences') return preferencesApi(app, s2);
    }
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }

  if (s0 === 'auth' && s1 === 'facebook') {
    if (s2 === 'start') return facebookStart(app);
    if (s2 === 'callback') return facebookCallback(app);
  }
  if (s0 === 's' && s1) return statusPage(app, s1);
  if (s0 === 'media' && s1 === 'photo' && s2) return photoMedia(app, s2);
  if (s0 === 'og' && s1 && s2) return ogMedia(app, s1, s2);
  if (s0 === 'privacy') return privacyPage();
  if (s0 === 'data-deletion') return dataDeletionPage();
  if (!s0) return homePage(app);

  // /:eventId, /:eventId/register, /:eventId/rules, /:eventId/finalists, /:eventId/:artistSlug
  if (segs.length === 1) return galleryPage(app, s0);
  if (segs.length === 2) {
    if (s1 === 'register') return registerPage(app, s0);
    if (s1 === 'rules') return rulesPage(app, s0);
    if (s1 === 'finalists') return finalistsPage(app, s0);
    return artistPage(app, s0, s1);
  }
  return notFoundPage();
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecCtx): Promise<Response> {
    try {
      return await handle(req, env, ctx);
    } catch (err) {
      console.error('Unhandled error', err);
      return htmlResponse(
        page({ title: 'Something went wrong | Light The Mic', noindex: true }, html`<main class="wrap section"><h1>Something went wrong</h1><p>Please try again in a moment. If it keeps happening, message us on Facebook.</p></main>`),
        500,
      );
    }
  },
  async scheduled(event: { scheduledTime: number }, env: Env, ctx: ExecCtx): Promise<void> {
    let local = false;
    try {
      local = isLocalHost(new URL(env.PUBLIC_BASE_URL).hostname);
    } catch {
      local = false;
    }
    const effective: Env = { ...env, ENVIRONMENT: env.ENVIRONMENT === 'development' && local ? 'development' : 'production' };
    ctx.waitUntil(runCron(effective, event.scheduledTime));
  },
};
