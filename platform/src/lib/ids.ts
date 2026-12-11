export function formatRegNumber(prefix: string, seq: number): string {
  return `${prefix}-${String(seq).padStart(4, '0')}`;
}

export const RESERVED_SLUGS = new Set([
  'register', 'finalists', 'vote', 'admin', 'api', 's', 'media', 'og', 'static', 'privacy', 'rules', 'auth', 'artists',
]);

/** Event ids share the top level of the site with these pages. */
export const RESERVED_EVENT_IDS = new Set([...RESERVED_SLUGS, 'health', 'data-deletion']);

export function slugify(input: string): string {
  const s = String(input || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  if (!s) return 'artist';
  return RESERVED_SLUGS.has(s) ? `${s}-artist` : s;
}

/** Given a base slug and the set of slugs already taken, return a unique one. */
export function uniqueSlugFrom(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let i = 2; i < 10000; i++) {
    const c = `${base}-${i}`;
    if (!taken.has(c)) return c;
  }
  return `${base}-${Date.now()}`;
}
