// Tiny auto-escaping HTML templating. Every interpolated value is escaped unless wrapped in raw().

export class Raw {
  s: string;
  constructor(s: string) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}

export const raw = (s: string): Raw => new Raw(s);

export function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function render(v: unknown): string {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
}

export function html(strings: TemplateStringsArray, ...values: unknown[]): Raw {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += render(values[i]) + strings[i + 1];
  return new Raw(out);
}

/** JSON for embedding inside <script type="application/json">. */
export function jsonScript(id: string, data: unknown): Raw {
  const s = JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
  return raw(`<script type="application/json" id="${esc(id)}">${s}</script>`);
}

export interface PageOptions {
  title: string;
  description?: string;
  canonical?: string;
  og?: { title: string; description: string; image?: string; imageWidth?: number; imageHeight?: number; url: string; type?: string };
  fbAppId?: string;
  tag?: string;          // masthead tag, e.g. "CDO 2027"
  homeHref?: string;
  scripts?: string[];
  bodyClass?: string;
  noindex?: boolean;
  head?: Raw;
}

export function page(o: PageOptions, body: Raw): string {
  const og = o.og;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="#080808">
<title>${esc(o.title)}</title>
${o.description ? `<meta name="description" content="${esc(o.description)}">` : ''}
${o.noindex ? '<meta name="robots" content="noindex, nofollow">' : ''}
${o.canonical ? `<link rel="canonical" href="${esc(o.canonical)}">` : ''}
${og ? `<meta property="og:type" content="${esc(og.type || 'website')}">
<meta property="og:site_name" content="Light The Mic">
<meta property="og:title" content="${esc(og.title)}">
<meta property="og:description" content="${esc(og.description)}">
<meta property="og:url" content="${esc(og.url)}">
${og.image ? `<meta property="og:image" content="${esc(og.image)}">
<meta property="og:image:secure_url" content="${esc(og.image)}">
${og.imageWidth ? `<meta property="og:image:width" content="${og.imageWidth}">` : ''}
${og.imageHeight ? `<meta property="og:image:height" content="${og.imageHeight}">` : ''}
<meta name="twitter:card" content="summary_large_image">` : ''}` : ''}
${o.fbAppId ? `<meta property="fb:app_id" content="${esc(o.fbAppId)}">` : ''}
<link rel="stylesheet" href="/static/css/ltm.css">
${o.head ? o.head.s : ''}
</head>
<body class="${esc(o.bodyClass || '')}">
<header class="masthead"><div class="wrap masthead-inner">
<a class="wordmark" href="${esc(o.homeHref || '/')}" aria-label="Light The Mic home">LIGHT <span>THE MIC</span></a>
${o.tag ? `<span class="masthead-tag">${esc(o.tag)}</span>` : ''}
</div></header>
${body.s}
<footer><div class="wrap footer-inner"><strong>LIGHT THE MIC</strong><span>Your Talent. His Glory.</span><a href="/privacy">Privacy</a></div></footer>
${(o.scripts || []).map((s) => `<script src="${esc(s)}" defer></script>`).join('\n')}
</body>
</html>`;
}

// Only symbols that cannot be mistaken for another country's money. Any other currency shows its code: "KES 50,000".
const CURRENCY_SYMBOLS: Record<string, string> = {
  PHP: '₱', USD: 'US$', EUR: '€', GBP: '£', AUD: 'A$', CAD: 'CA$', NZD: 'NZ$', SGD: 'S$', HKD: 'HK$', INR: '₹', NGN: '₦', KRW: '₩',
};

/** The currency is always required, so no event can show another country's money by accident. */
export function money(amount: number, currency: string): string {
  return `${CURRENCY_SYMBOLS[currency] ?? (currency ? `${currency} ` : '')}${Math.round(amount).toLocaleString('en-US')}`;
}

/** Plain text with simple structure: "# " headings, "- " list items, other lines as paragraphs. Everything is escaped. */
export function simpleText(text: string): Raw {
  const out: Raw[] = [];
  let items: Raw[] = [];
  const endList = () => {
    if (items.length) out.push(html`<ul>${items}</ul>`);
    items = [];
  };
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith('- ')) {
      items.push(html`<li>${line.slice(2)}</li>`);
      continue;
    }
    endList();
    out.push(line.startsWith('# ') ? html`<h2>${line.slice(2)}</h2>` : html`<p>${line}</p>`);
  }
  endList();
  return html`${out}`;
}
