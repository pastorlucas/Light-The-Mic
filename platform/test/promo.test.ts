// Recruitment graphics: the real browser scripts (promo.js, promo-recruit.js) with the data of the real admin page, on a
// stand-in canvas that records the words. It proves which words, sizes and QR codes are used, not how the result looks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { crc32 } from 'node:zlib';
import { quiet, setup, stubNetwork, TIMES, type Harness } from './harness.ts';

stubNetwork();
const restore = quiet();
const PUBLIC = join(import.meta.dirname, '..', 'public');
const script = (name: string) => readFileSync(join(PUBLIC, 'static', 'js', name), 'utf8');
const FORMATS = { 'recruit-post': [1080, 1350], 'recruit-story': [1080, 1920], 'recruit-banner': [1200, 630], 'recruit-flyer': [2480, 3508] } as const;

interface Word { text: string; x: number; y: number; size: number; width: number; canvas: FakeCanvas }
interface FakeCanvas { width: number; height: number; words: Word[]; unit: number }
interface Rendered { blob: Blob; canvas: FakeCanvas; fileName: string; verified: boolean }
interface Promo {
  data: Record<string, unknown> & { recruitmentUrl: string; brand: Record<string, string> };
  render(kind: string): Promise<Rendered>;
  package(progress?: (n: number, of: number) => void): Promise<{ blob: Blob; fileName: string }>;
}

async function promoData(h: Harness): Promise<string> {
  const res = await h.request('/admin/e/cdo-2027/promo', { admin: 'admin@example.org', now: TIMES.registration });
  assert.equal(res.status, 200);
  const page = await res.text();
  for (const s of ['data-promo-all', 'data-promo-bg', 'data-promo-image', '/static/js/promo-recruit.js']) assert.ok(page.includes(s), s);
  return /<script type="application\/json" id="promo-data">(.*?)<\/script>/s.exec(page)![1];
}

const library = (path: string) => readFileSync(join(import.meta.dirname, '..', 'node_modules', path), 'utf8');

/**
 * Loads the page's scripts. `decode` is what the QR checker reads; by default exactly what was drawn.
 * With 'real', the real QR libraries are used and black and white rectangles are painted pixel by pixel as a browser
 * does, including the half-covered pixels at edges, so the real checker reads a real picture.
 */
function load(json: string, decode: ((drawn: string) => string) | 'real' = (s) => s) {
  let drawn = '';
  const qrTexts: string[] = [];
  const images: string[] = [];
  function makeCanvas() {
    const c = { width: 0, height: 0, words: [] as Word[], unit: 1 };
    const state = { font: '10px x' };
    const size = () => Number(/([\d.]+)px/.exec(state.font)![1]);
    const gradient = { addColorStop() {} };
    const ctx: Record<string, unknown> = {
      scale: (s: number, t: number) => { if (s === t) c.unit = s; },
      measureText: (t: string) => ({ width: t.length * size() * 0.45, actualBoundingBoxAscent: size() * 0.86 }),
      fillText: (text: string, x: number, y: number) => c.words.push({ text, x, y, size: size(), width: text.length * size() * 0.45, canvas: c }),
      createLinearGradient: () => gradient,
      createRadialGradient: () => gradient,
      getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: [], width, height }),
    };
    if (decode === 'real') paintForReal(c, ctx);
    for (const m of ['save', 'restore', 'fillRect', 'setTransform', 'strokeRect', 'strokeText', 'drawImage', 'translate', 'beginPath', 'moveTo', 'lineTo', 'arc', 'fill', 'stroke']) ctx[m] ??= () => {};
    Object.defineProperty(ctx, 'font', { get: () => state.font, set: (v: string) => { state.font = v; } });
    return Object.assign(c, { getContext: () => ctx, toBlob: (done: (b: Blob) => void, type: string) => done(new Blob([`${type} ${c.width}x${c.height}`], { type })) });
  }
  const window: Record<string, unknown> = {
    document: {
      getElementById: () => ({ textContent: json }),
      createElement: makeCanvas,
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    Image: class {
      naturalWidth = 1600;
      naturalHeight = 900;
      onload = () => {};
      set src(v: string) { images.push(v); setTimeout(() => this.onload(), 0); }
    },
    qrcode: () => ({ addData: (t: string) => { drawn = t; qrTexts.push(t); }, make() {}, getModuleCount: () => 29, isDark: () => false }),
    jsQR: () => ({ data: decode === 'real' ? '' : decode(drawn) }),
    Blob, TextEncoder, Uint8Array, setTimeout,
  };
  window.window = window.self = window;
  if (decode === 'real') for (const s of ['qrcode-generator/dist/qrcode.js', 'jsqr/dist/jsQR.js']) runInNewContext(library(s), window);
  for (const s of ['promo.js', 'promo-recruit.js']) runInNewContext(script(s), window);
  return { promo: window.LTMPromo as Promo, qrTexts, images };
}

/** Gives a stand-in canvas real black and white rectangles (all a QR code consists of). Other colours are ignored. */
function paintForReal(c: { width: number; height: number; unit: number }, ctx: Record<string, unknown>) {
  let scale = 1;
  const saved: number[] = [];
  let pixels: Float32Array | null = null;
  ctx.scale = (s: number, t: number) => { if (s === t) { scale *= s; c.unit = s; } };
  ctx.setTransform = (a: number) => { scale = a; };
  ctx.save = () => { saved.push(scale); };
  ctx.restore = () => { scale = saved.pop() ?? 1; };
  ctx.fillRect = (x: number, y: number, w: number, h: number) => {
    const color = ({ '#fff': 255, '#ffffff': 255, '#000': 0, '#000000': 0 } as Record<string, number>)[String(ctx.fillStyle)];
    if (color === undefined) return;
    pixels ??= new Float32Array(c.width * c.height);
    const [x0, y0, x1, y1] = [x, y, x + w, y + h].map((v) => v * scale);
    for (let py = Math.max(0, Math.floor(y0)); py < Math.min(c.height, Math.ceil(y1)); py++) {
      for (let px = Math.max(0, Math.floor(x0)); px < Math.min(c.width, Math.ceil(x1)); px++) {
        const covered = (Math.min(x1, px + 1) - Math.max(x0, px)) * (Math.min(y1, py + 1) - Math.max(y0, py));
        const i = py * c.width + px;
        pixels[i] += (color - pixels[i]) * covered;
      }
    }
  };
  ctx.getImageData = (x: number, y: number, width: number, height: number) => {
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let i = 0; i < width * height; i++) data.fill(pixels![(y + Math.floor(i / width)) * c.width + x + (i % width)], i * 4, i * 4 + 3);
    return { data, width, height };
  };
}

/** The same event record with every public detail replaced: the graphics must follow. */
function otherEvent(): Harness {
  const h = setup();
  h.sqlite.exec(`UPDATE events SET name = 'Light The Mic Nairobi 2028', short_name = 'Nairobi 2028', city = 'Nairobi', country = 'Kenya', venue = 'Uhuru Hall', timezone = 'Africa/Nairobi',
    starts_at = '2028-08-26T14:00:00.000Z', config = json_set(config, '$.registration_closes', '2028-07-31T20:00:00.000Z', '$.voting_opens', '2028-08-02T06:00:00.000Z', '$.voting_closes', '2028-08-20T18:00:00.000Z',
    '$.timezone_label', 'EAT', '$.min_age', 13, '$.max_age', 25, '$.group_max_members', 6, '$.promo_headline', 'Kenyan psalmists!', '$.promo_tagline', 'Sing to the Lord.', '$.recruitment_url', '') WHERE id = 'cdo-2027';
    DELETE FROM prizes WHERE event_id = 'cdo-2027';
    INSERT INTO prizes (event_id, rank, label, amount, currency) VALUES ('cdo-2027', 1, 'Winner', 100000, 'KES'), ('cdo-2027', 2, 'Runner-up', 40000, 'KES');`);
  return h;
}

const said = (r: Rendered) => r.canvas.words.map((w) => w.text).join('').toUpperCase();

test('graphics: every format shows the event’s own details, and the grand prize is the largest text', async () => {
  const cases: [Harness, string[], string][] = [
    [setup(), ['25,000', '35,000 IN TOTAL CASH PRIZES', 'GRAND PRIZE', 'REGISTER BY JAN 11, 12 NOON PHT', 'FRIDAY, JANUARY 29, 2027, 6:00 PM PHT', 'MISAMIS ORIENTAL GENERAL COMPREHENSIVE HIGH SCHOOL', 'CAGAYAN DE ORO', 'AGES 16–35', 'SOLO ARTISTS AND GROUPS OF UP TO 10', 'CALLING ALL', 'CHRISTIAN ARTISTS!', 'YOUR TALENT. HIS GLORY.'], '25,000'],
    [otherEvent(), ['KES 100,000', 'KES 140,000 IN TOTAL CASH PRIZES', 'WINNER', 'REGISTER BY JUL 31, 11:00 PM EAT', 'SATURDAY, AUGUST 26, 2028, 5:00 PM EAT', 'UHURU HALL', 'NAIROBI', 'AGES 13–25', 'GROUPS OF UP TO 6', 'KENYAN PSALMISTS!', 'SING TO THE LORD.'], 'KES 100,000'],
  ];
  for (const [h, expected, prize] of cases) {
    const { promo, qrTexts, images } = load(await promoData(h));
    for (const [kind, [width, height]] of Object.entries(FORMATS)) {
      const r = await promo.render(kind);
      assert.deepEqual([r.canvas.width, r.canvas.height, r.verified], [width, height, true], kind);
      const all = said(r);
      for (const s of expected) assert.ok(all.includes(s), `${kind}: ${s}`);
      assert.ok(all.includes(promo.data.recruitmentUrl.replace(/^https?:\/\//, '').replace(/\/$/, '').toUpperCase()), `${kind}: address`);
      const words = r.canvas.words;
      const largest = words.reduce((a, b) => (b.size > a.size ? b : a));
      assert.ok(prize.includes(largest.text) || largest.text === 'P', `${kind}: the largest text is ${largest.text}`);
      for (const w of words) {
        assert.ok(w.x >= 0 && w.x + w.width <= width / r.canvas.unit + 1 && w.y - w.size * 0.86 >= 0 && w.y <= height / r.canvas.unit, `${kind}: "${w.text}" is inside the graphic`);
      }
    }
    assert.ok(qrTexts.length >= 4 && qrTexts.every((t) => t === promo.data.recruitmentUrl), 'every QR code is the real registration address');
    assert.equal([...new Set(images)].sort().join(), '/static/promo/default-background.png,/static/promo/logo.webp');
  }
  const other = load(await promoData(otherEvent()));
  for (const kind of Object.keys(FORMATS)) assert.doesNotMatch(said(await other.promo.render(kind)), /CDO 2027|CAGAYAN|MISAMIS|PHT|25,000|JANUARY/);
});

test('graphics: very long names, places and prizes still fit', async () => {
  const h = setup();
  h.sqlite.exec(`UPDATE events SET name = 'Light The Mic International Youth Worship Competition 2027', venue = 'The Very Long Name of the National Convention and Performing Arts Centre, Main Auditorium', city = 'San Fernando de la Buena Vista' WHERE id = 'cdo-2027';
    UPDATE prizes SET amount = 125000000, label = 'Grand Champion of the Year' WHERE event_id = 'cdo-2027' AND rank = 1`);
  const { promo } = load(await promoData(h));
  for (const [kind, [width]] of Object.entries(FORMATS)) {
    for (const w of (await promo.render(kind)).canvas.words) assert.ok(w.x >= 0 && w.x + w.width <= width / w.canvas.unit + 1, `${kind}: ${w.text}`);
  }
});

test('graphics: the generator contains no event details, and the official artwork is a reasonable size', () => {
  for (const f of ['promo.js', 'promo-recruit.js']) assert.doesNotMatch(script(f), /CDO|Cagayan|Misamis|Philippin|PHT|PHP|25,000|35,000|2027|January/i, f);
  assert.ok(statSync(join(PUBLIC, 'static', 'promo', 'logo.webp')).size > 10_000);
  assert.ok(statSync(join(PUBLIC, 'static', 'promo', 'default-background.png')).size < 10_000_000);
});

test('graphics: a QR code that does not decode to the registration address stops the download and the whole package', async () => {
  const { promo } = load(await promoData(setup()), () => 'https://example.com/wrong');
  for (const kind of [...Object.keys(FORMATS), 'recruit-qr']) await assert.rejects(promo.render(kind), /QR verification failed/, kind);
  await assert.rejects(promo.package(), /QR verification failed/);
});

test('graphics: the real QR checker reads the real QR code in every format, for short and long addresses', async () => {
  for (const address of ['https://lightthemic.com/CDO/artists/', 'https://vote.lightthemic.com/light-the-mic-nairobi-2028/register']) {
    const h = setup();
    h.sqlite.prepare("UPDATE events SET config = json_set(config, '$.recruitment_url', ?) WHERE id = 'cdo-2027'").run(address);
    const { promo } = load(await promoData(h), 'real');
    for (const kind of [...Object.keys(FORMATS), 'recruit-qr']) assert.equal((await promo.render(kind)).verified, true, `${kind} ${address}`);
  }
});

test('graphics: Generate All Materials makes one valid ZIP with all five files', async () => {
  const { promo } = load(await promoData(setup()));
  const steps: string[] = [];
  const z = await promo.package((n, of) => steps.push(`${n}/${of}`));
  assert.equal(z.fileName, 'cdo-2027-promotional-materials.zip');
  assert.equal(steps.join(), '1/5,2/5,3/5,4/5,5/5');
  const b = Buffer.from(await z.blob.arrayBuffer());
  const end = b.length - 22;
  assert.equal(b.readUInt32LE(end), 0x06054b50);
  assert.equal(b.readUInt16LE(end + 10), 5);
  let at = b.readUInt32LE(end + 16);
  assert.equal(at + b.readUInt32LE(end + 12), end);
  const files: Record<string, string> = {};
  for (let i = 0; i < 5; i++) {
    assert.equal(b.readUInt32LE(at), 0x02014b50);
    const size = b.readUInt32LE(at + 24), nameLength = b.readUInt16LE(at + 28), local = b.readUInt32LE(at + 42);
    const name = b.toString('utf8', at + 46, at + 46 + nameLength);
    assert.equal(b.readUInt32LE(local), 0x04034b50);
    assert.equal(b.toString('utf8', local + 30, local + 30 + nameLength), name);
    const content = b.subarray(local + 30 + nameLength, local + 30 + nameLength + size);
    assert.equal(crc32(content), b.readUInt32LE(at + 16), name);
    files[name] = content.toString('utf8');
    at += 46 + nameLength;
  }
  assert.deepEqual(files, {
    'cdo-2027-facebook-post.jpg': 'image/jpeg 1080x1350',
    'cdo-2027-facebook-story.jpg': 'image/jpeg 1080x1920',
    'cdo-2027-website-banner.jpg': 'image/jpeg 1200x630',
    'cdo-2027-flyer-a4.jpg': 'image/jpeg 2480x3508',
    'cdo-2027-registration-qr.png': 'image/png 1200x1340',
  });
  restore();
});
