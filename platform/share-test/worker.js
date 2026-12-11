// Temporary test: does Meta's preview crawler accept artists.lightthemic.com?
// Separate from the competition platform: no database, storage, secrets, forms, cookies or personal data.
// Delete this Worker after the test (see DEPLOYMENT.md, "Sharing address test").
const BASE = 'https://artists.lightthemic.com';

// Draws a plain 1200 x 630 PNG (black with a gold band). No photo, so no real person appears in the test.
function crc32(bytes) {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

async function testImage() {
  const width = 1200;
  const height = 630;
  const rowBytes = 1 + width / 8; // a filter byte, then 1 bit per pixel
  const pixels = new Uint8Array(rowBytes * height);
  for (let y = 250; y < 380; y++) pixels.fill(0xff, y * rowBytes + 1, (y + 1) * rowBytes);
  const compressed = await new Response(new Blob([pixels]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, width);
  new DataView(header.buffer).setUint32(4, height);
  header[8] = 1; // bit depth
  header[9] = 3; // palette colour
  return new Blob([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('PLTE', new Uint8Array([8, 8, 8, 245, 184, 0])),
    chunk('IDAT', new Uint8Array(compressed)),
    chunk('IEND', new Uint8Array(0)),
  ]).arrayBuffer();
}

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Sample Artist | Light The Mic</title>
<meta name="description" content="Test page for Light The Mic link previews.">
<link rel="canonical" href="${BASE}/test/sample-artist">
<meta property="og:type" content="profile">
<meta property="og:site_name" content="Light The Mic">
<meta property="og:title" content="Sample Artist | Light The Mic">
<meta property="og:description" content="This is a test of Light The Mic link previews. Not a real artist.">
<meta property="og:url" content="${BASE}/test/sample-artist">
<meta property="og:image" content="${BASE}/test/sample-artist.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
</head>
<body style="font-family:sans-serif;background:#080808;color:#fff;padding:2rem">
<h1>Sample Artist</h1>
<p>This is a test of Light The Mic link previews. It is not a real artist page, and there is nothing to vote for here.</p>
<p><a style="color:#fff" href="https://lightthemic.com/">Go to Light The Mic</a></p>
</body>
</html>`;

// The same headers as the platform's public pages, so the test is representative.
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

export default {
  async fetch(req) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: SECURITY });
    const { pathname } = new URL(req.url);
    if (pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY } });
    if (pathname === '/test/sample-artist') {
      return new Response(PAGE, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=60',
          'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'",
          ...SECURITY,
        },
      });
    }
    if (pathname === '/test/sample-artist.png') {
      return new Response(await testImage(), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600', ...SECURITY } });
    }
    return new Response('Not found', { status: 404, headers: SECURITY });
  },
};
