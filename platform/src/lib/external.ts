// Calls to external services. Each degrades gracefully when not configured.
import type { Env } from '../types.ts';

export async function verifyTurnstile(env: Env, token: string, ip: string): Promise<boolean> {
  // Without a secret the check is skipped only in local development; anywhere else it fails closed.
  if (!env.TURNSTILE_SECRET) return env.ENVIRONMENT === 'development';
  if (!token) return false;
  try {
    const body = new FormData();
    body.append('secret', env.TURNSTILE_SECRET);
    body.append('response', token);
    body.append('remoteip', ip);
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
    const j = (await r.json()) as { success?: boolean };
    return !!j.success;
  } catch {
    return false;
  }
}

export interface YouTubeCheck {
  status: 'ok' | 'unavailable' | 'restricted' | 'unknown';
  title?: string;
}

/**
 * YouTube oEmbed: 200 = public or unlisted; 401 = private OR embedding disabled (a human must check);
 * 400/404 = removed / not found. No API key required.
 */
export async function checkYouTube(canonicalUrl: string): Promise<YouTubeCheck> {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(canonicalUrl)}`, {
      headers: { 'User-Agent': 'LightTheMic-LinkCheck/1.0' },
    });
    if (r.ok) {
      const j = (await r.json()) as { title?: string };
      return { status: 'ok', title: String(j.title || '').slice(0, 200) };
    }
    if (r.status === 401 || r.status === 403) return { status: 'restricted' };
    if (r.status === 400 || r.status === 404) return { status: 'unavailable' };
    return { status: 'unknown' };
  } catch {
    return { status: 'unknown' };
  }
}

/** Ask Facebook to (re)scrape a URL so the first share shows the correct preview. */
export async function facebookRescrape(env: Env, url: string): Promise<boolean> {
  if (!env.FACEBOOK_APP_ID || !env.FACEBOOK_APP_SECRET) return false;
  try {
    const body = new URLSearchParams({ id: url, scrape: 'true', access_token: `${env.FACEBOOK_APP_ID}|${env.FACEBOOK_APP_SECRET}` });
    const r = await fetch('https://graph.facebook.com/v21.0/', { method: 'POST', body });
    return r.ok;
  } catch {
    return false;
  }
}

export interface Sniffed {
  bytes: Uint8Array;
  type: string;
  ext: string;
}

/** Validates an uploaded artist photo by size and magic bytes (never trusts the declared type). */
export async function sniffPhoto(v: unknown, required: boolean): Promise<Sniffed | { error: string } | null> {
  if (!v || typeof v === 'string' || typeof (v as Blob).arrayBuffer !== 'function') {
    return required ? { error: 'Please add a photo of yourself or your group.' } : null;
  }
  const file = v as Blob;
  if (file.size === 0) return required ? { error: 'Please add a photo of yourself or your group.' } : null;
  if (file.size > 4 * 1024 * 1024) return { error: 'That photo is too large. Please use a photo under 4 MB.' };
  if (file.size < 1500) return { error: 'That photo file looks damaged. Please try another photo.' };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { bytes, type: 'image/jpeg', ext: 'jpg' };
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { bytes, type: 'image/png', ext: 'png' };
  const ascii = (a: number, b: number) => String.fromCharCode(...bytes.slice(a, b));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { bytes, type: 'image/webp', ext: 'webp' };
  return { error: 'Please upload a JPG, PNG or WebP photo.' };
}
