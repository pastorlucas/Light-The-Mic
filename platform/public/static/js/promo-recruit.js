/* Recruitment graphics for any event: Facebook post, Story, website banner, A4 flyer, QR code and a ZIP of them all.
   Every word about the event comes from its settings (LTMPromo.data); nothing about one event belongs in this file.
   promo.js, loaded first, draws the QR codes and refuses to hand out a graphic whose QR code does not decode correctly. */
(function () {
  'use strict';
  var P = window.LTMPromo;
  if (!P || !P.data || !P.data.brand) return;
  var D = P.data;
  var K = P.kit;

  var DISPLAY = '"Anton", Impact, "Arial Narrow Bold", "Arial Black", sans-serif';
  var BODY = 'Arial, Helvetica, sans-serif';
  var WHITE = '#fffaf0';
  var GOLD = '#ffcf4a';
  var AMBER = '#ffab45';
  var DARK = '10,3,2'; // deep black with a little burgundy, like the edges of the logo

  // Where things are in the official artwork, as fractions of its size. Uploaded backgrounds are simply centred.
  var STAGE = { x: 0.359, y: 0, w: 0.592 };       // performer, audience and the whole cross
  var STAGE_TALL = { x: 0.4067, y: 0, w: 0.5473 };
  var FULL = { x: 0, y: 0.02, w: 1 };
  var LOGO = { x: 0.156, y: 0.0625, w: 0.6875, h: 0.896 }; // the logo without most of its empty outer margin

  // ---------- Images ----------
  var loaded = {};
  var uploaded = null;

  function asset(src) {
    if (!loaded[src]) {
      loaded[src] = K.loadImage(src);
      loaded[src].catch(function () { delete loaded[src]; }); // a later attempt may succeed
    }
    return loaded[src];
  }

  /** The same "random" numbers every time, so a preview and its download are identical. */
  function random(seed) {
    return function () {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
  }

  /** A canvas of W pixels whose drawing units are w by h. */
  function sheet(W, H, w) {
    var c = K.canvas(W, H);
    var ctx = c.getContext('2d');
    var unit = W / w;
    ctx.scale(unit, unit);
    ctx.unit = unit;
    ctx.imageSmoothingQuality = 'high';
    return { canvas: c, ctx: ctx, w: w, h: H / unit, unit: unit };
  }

  // ---------- Text ----------
  function setFont(ctx, size, body) { ctx.font = (body ? '700 ' : '') + size + 'px ' + (body ? BODY : DISPLAY); }

  function capHeight(ctx, size) { return ctx.measureText('H').actualBoundingBoxAscent || size * 0.8; }

  // The headline font has no peso sign, so it is built from the font's own P and two bars.
  var PESO = 1.2; // width of the sign compared with a P
  function pieces(text) { return String(text).split(/(₱)/).filter(Boolean); }

  function widthOf(ctx, text) {
    return pieces(text).reduce(function (w, part) {
      return w + (part === '₱' ? ctx.measureText('P').width * PESO : ctx.measureText(part).width);
    }, 0);
  }

  /** Draws text from its left edge with the current font. */
  function letters(ctx, text, x, y, size, outline) {
    var put = outline ? 'strokeText' : 'fillText';
    var rect = outline ? 'strokeRect' : 'fillRect';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    pieces(text).forEach(function (part) {
      if (part !== '₱') {
        ctx[put](part, x, y);
        x += ctx.measureText(part).width;
        return;
      }
      var p = ctx.measureText('P').width;
      var cap = capHeight(ctx, size);
      ctx[put]('P', x + (p * (PESO - 1)) / 2, y);
      ctx[rect](x, y - cap * 0.83, p * PESO, cap * 0.065);
      ctx[rect](x, y - cap * 0.66, p * PESO, cap * 0.065);
      x += p * PESO;
    });
  }

  /** The largest size, up to `size`, at which the text fits in `max`. Leaves the font set. */
  function fit(ctx, text, size, max, body) {
    setFont(ctx, size, body);
    var w = widthOf(ctx, text);
    if (max && w > max) {
      size = Math.max(8, Math.floor((size * max) / w * 10) / 10);
      setFont(ctx, size, body);
    }
    return size;
  }

  var startOf = function (x, width, align) { return align === 'center' ? x - width / 2 : align === 'right' ? x - width : x; };

  /** One line of plain text with a dark edge, so it stays readable on the photo. o: size, max, color, align, body */
  function print(ctx, text, x, y, o) {
    if (!text) return;
    ctx.save();
    var size = fit(ctx, text, o.size, o.max, o.body);
    var left = startOf(x, widthOf(ctx, text), o.align);
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * 0.14;
    ctx.strokeStyle = 'rgba(' + DARK + ',0.8)';
    letters(ctx, text, left, y, size, true);
    ctx.fillStyle = o.color || WHITE;
    letters(ctx, text, left, y, size, false);
    ctx.restore();
  }

  /** White words followed by gold words on one line. */
  function duo(ctx, first, second, x, y, o) {
    var gap = first && second ? ' ' : '';
    var all = first + gap + second;
    if (!all) return;
    ctx.save();
    var size = fit(ctx, all, o.size, o.max);
    var left = startOf(x, widthOf(ctx, all), o.align);
    var shift = widthOf(ctx, first + gap);
    ctx.restore();
    print(ctx, first, left, y, { size: size });
    print(ctx, second, left + shift, y, { size: size, color: GOLD });
  }

  /** Large metallic gold text with a fiery glow, depth and a worn surface like the logo's lettering. */
  function metal(ctx, text, x, y, o) {
    if (!text) return;
    var unit = ctx.unit;
    ctx.save();
    var size = fit(ctx, text, o.size, o.max);
    var width = widthOf(ctx, text);
    var cap = capHeight(ctx, size);
    var left = startOf(x, width, o.align);
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * 0.07;
    ctx.strokeStyle = '#1a0402';
    ctx.shadowColor = 'rgba(255,84,10,0.9)';
    ctx.shadowBlur = size * 0.17 * unit;
    letters(ctx, text, left, y, size, true);
    ctx.shadowColor = 'rgba(0,0,0,0)';
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#7d1c07';
    for (var d = 3; d > 0; d--) letters(ctx, text, left, y + size * 0.008 * d, size, false);
    ctx.restore();

    var pad = size * 0.22; // room for commas
    var t = K.canvas(Math.ceil((width + pad * 2) * unit), Math.ceil((cap + pad * 2) * unit));
    var g = t.getContext('2d');
    g.scale(unit, unit);
    setFont(g, size);
    var shine = g.createLinearGradient(0, pad, 0, pad + cap);
    [[0, '#fff4bf'], [0.26, '#ffd752'], [0.48, '#f3aa22'], [0.52, '#b9660f'], [0.62, '#ffcd43'], [0.85, '#e58216'], [1, '#b2360c']].forEach(function (s) { shine.addColorStop(s[0], s[1]); });
    g.fillStyle = shine;
    letters(g, text, pad, pad + cap, size, false);
    g.globalCompositeOperation = 'source-atop'; // from here on, only the letters are painted
    var rnd = random(7);
    var specks = size < 60 ? 0 : Math.min(2600, Math.round((width * cap) / 60));
    for (var i = 0; i < specks; i++) {
      var depth = Math.pow(rnd(), 0.6); // more wear towards the foot of the letters
      var r = size * (0.002 + rnd() * 0.007);
      g.fillStyle = rnd() < 0.7 ? 'rgba(70,16,0,' + (0.12 + rnd() * 0.4).toFixed(2) + ')' : 'rgba(255,246,200,' + (0.1 + rnd() * 0.35).toFixed(2) + ')';
      g.fillRect(pad + rnd() * width, pad + depth * cap, r * (1 + rnd() * 2), r);
    }
    g.fillStyle = 'rgba(255,255,255,0.13)';
    for (var b = 0; b < 4; b++) {
      var bx = pad + width * (0.08 + b * 0.27);
      g.beginPath();
      g.moveTo(bx + cap * 0.35, pad);
      g.lineTo(bx + cap * 0.5, pad);
      g.lineTo(bx + cap * 0.15, pad + cap);
      g.lineTo(bx, pad + cap);
      g.fill();
    }
    ctx.drawImage(t, left - pad, y - cap - pad, t.width / unit, t.height / unit);
  }

  // ---------- Scene ----------
  function fade(ctx, x0, y0, x1, y1, from, to, box) {
    var g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, 'rgba(' + DARK + ',' + from + ')');
    g.addColorStop(1, 'rgba(' + DARK + ',' + to + ')');
    ctx.fillStyle = g;
    ctx.fillRect(box[0], box[1], box[2], box[3]);
  }

  /** A soft dark (or coloured) oval behind words. The rest of the photo keeps its brightness. */
  function oval(ctx, cx, cy, rx, ry, rgb, alpha) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    var g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, 'rgba(' + rgb + ',' + alpha + ')');
    g.addColorStop(0.55, 'rgba(' + rgb + ',' + (alpha * 0.8).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(' + rgb + ',0)');
    ctx.fillStyle = g;
    ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
    ctx.restore();
  }

  /** The photo in the area `at`, melting into black, burgundy and embers where the area ends. */
  async function scene(s, at, crop) {
    var ctx = s.ctx;
    var own = uploaded;
    var img = own || (await asset(D.brand.background));
    var W = img.naturalWidth;
    var H = img.naturalHeight;
    var sw = own ? W : W * crop.w;
    var sh = (sw * at.h) / at.w;
    if (sh > H) { sw *= H / sh; sh = H; }
    var sx = own ? (W - sw) / 2 : W * crop.x + (W * crop.w - sw) / 2;
    var sy = own ? (H - sh) * 0.35 : Math.min(H * crop.y, H - sh);
    ctx.fillStyle = 'rgb(' + DARK + ')';
    ctx.fillRect(0, 0, s.w, s.h);
    ctx.drawImage(img, sx, sy, sw, sh, at.x, at.y, at.w, at.h);
    if (at.y > 0) fade(ctx, 0, at.y, 0, at.y + at.h * 0.09, 1, 0, [0, at.y - 1, s.w, at.h * 0.09 + 1]);
    var end = at.y + at.h;
    if (end < s.h) {
      fade(ctx, 0, end - at.h * 0.26, 0, end, 0, 1, [0, end - at.h * 0.26, s.w, at.h * 0.26 + 1]);
      oval(ctx, s.w * 0.2, s.h * 1.02, s.w * 0.75, s.h * 0.26, '150,30,6', 0.5);
      oval(ctx, s.w * 0.95, s.h * 0.98, s.w * 0.6, s.h * 0.24, '104,8,30', 0.55);
      var rnd = random(21);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (var i = 0; i < 90; i++) {
        ctx.fillStyle = 'rgba(255,' + Math.round(90 + rnd() * 110) + ',30,' + (0.15 + rnd() * 0.6).toFixed(2) + ')';
        ctx.beginPath();
        ctx.arc(rnd() * s.w, end - at.h * 0.2 + rnd() * (s.h - end + at.h * 0.2), 0.6 + rnd() * 1.9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /** The original logo on its own dark background. Only the outer edge is softened, so it sits in the scene. */
  async function logo(ctx, x, y, w) {
    var img = await asset(D.brand.logo);
    var cw = img.naturalWidth * LOGO.w;
    var ch = img.naturalHeight * LOGO.h;
    var c = K.canvas(Math.round(cw), Math.round(ch));
    var g = c.getContext('2d');
    g.drawImage(img, img.naturalWidth * LOGO.x, img.naturalHeight * LOGO.y, cw, ch, 0, 0, c.width, c.height);
    g.globalCompositeOperation = 'destination-in';
    [[c.width, 0, 0.16], [0, c.height, 0.09]].forEach(function (to) {
      var m = g.createLinearGradient(0, 0, to[0], to[1]);
      // An S-shaped fade: no visible line where it starts or ends.
      [[0, 0], [0.25, 0.1], [0.5, 0.5], [0.75, 0.9], [1, 1]].forEach(function (p) {
        m.addColorStop(p[0] * to[2], 'rgba(0,0,0,' + p[1] + ')');
        m.addColorStop(1 - p[0] * to[2], 'rgba(0,0,0,' + p[1] + ')');
      });
      g.fillStyle = m;
      g.fillRect(0, 0, c.width, c.height);
    });
    ctx.drawImage(c, x, y, w, (w * ch) / cw);
  }

  function qr(ctx, x, y, size) {
    var b = size * 0.03;
    var g = ctx.createLinearGradient(x, y, x + size, y + size);
    g.addColorStop(0, '#ffe68a');
    g.addColorStop(0.5, '#c97412');
    g.addColorStop(1, '#ffd24d');
    ctx.fillStyle = g;
    ctx.fillRect(x - b, y - b, size + b * 2, size + b * 2);
    return K.drawQR(ctx, D.recruitmentUrl, x, y, size);
  }

  // ---------- Words, all from the event's settings ----------
  var upper = function (s) { return String(s || '').toUpperCase(); };
  var place = [D.venue, D.city].filter(Boolean).join(', ');
  var address = K.shortUrl(D.recruitmentUrl);
  var total = D.prizes.length > 1 ? '• ' + upper(D.totalPrizes + ' in total cash prizes') : '';
  var otherPrizes = D.prizes.slice(1).map(function (p) { return upper(p.label) + ' ' + p.amount; }).join('   •   ');

  // ---------- Formats: each one has its own composition ----------
  async function post() {
    var s = sheet(1080, 1350, 1080), ctx = s.ctx, mid = 540;
    await scene(s, { x: 0, y: 70, w: 1080, h: 1026 }, STAGE);
    oval(ctx, mid, 870, 720, 300, DARK, 0.78);
    await logo(ctx, -8, -22, 272);
    print(ctx, upper(D.eventName), 1040, 50, { size: 30, max: 720, align: 'right' });
    duo(ctx, upper(D.intro), upper(D.headline), mid, 684, { size: 88, max: 980, align: 'center' });
    metal(ctx, D.grandPrize, mid, 952, { size: 285, max: 980, align: 'center' });
    duo(ctx, upper(D.grandLabel), total, mid, 1038, { size: 58, max: 980, align: 'center' });
    print(ctx, D.tagline, mid, 1086, { size: 38, max: 900, color: AMBER, align: 'center' });
    var box = qr(ctx, 60, 1114, 200);
    print(ctx, upper(D.registerLine), 296, 1156, { size: 50, max: 730, color: GOLD });
    print(ctx, D.dateLine, 296, 1202, { size: 34, max: 730 });
    print(ctx, place, 296, 1236, { size: 25, max: 730, body: true });
    print(ctx, D.eligibilityLine, 296, 1270, { size: 25, max: 730, body: true });
    duo(ctx, 'SCAN OR VISIT', address, 296, 1314, { size: 31, max: 730 });
    return { canvas: s.canvas, ctx: ctx, qr: [box] };
  }

  // Facebook covers the top and bottom of a Story with its own buttons: nothing important goes there.
  async function story() {
    var s = sheet(1080, 1920, 1080), ctx = s.ctx, mid = 540;
    await scene(s, { x: 0, y: 230, w: 1080, h: 1110 }, STAGE_TALL);
    oval(ctx, mid, 1090, 760, 370, DARK, 0.78);
    await logo(ctx, 0, 84, 326);
    print(ctx, upper(D.eventName), 1030, 215, { size: 34, max: 720, align: 'right' });
    print(ctx, upper(D.intro), mid, 852, { size: 70, max: 900, align: 'center' });
    print(ctx, upper(D.headline), mid, 980, { size: 128, max: 980, color: GOLD, align: 'center' });
    metal(ctx, D.grandPrize, mid, 1268, { size: 290, max: 980, align: 'center' });
    duo(ctx, upper(D.grandLabel), total, mid, 1358, { size: 58, max: 980, align: 'center' });
    print(ctx, D.tagline, mid, 1414, { size: 44, max: 900, color: AMBER, align: 'center' });
    var box = qr(ctx, 60, 1452, 232);
    print(ctx, upper(D.registerLine), 330, 1498, { size: 54, max: 700, color: GOLD });
    print(ctx, D.dateLine, 330, 1544, { size: 36, max: 700 });
    print(ctx, D.venue, 330, 1580, { size: 28, max: 700, body: true });
    print(ctx, D.city, 330, 1612, { size: 28, max: 700, body: true });
    print(ctx, D.eligibilityLine, 330, 1646, { size: 28, max: 700, body: true });
    duo(ctx, 'SCAN OR VISIT', address, 330, 1688, { size: 33, max: 700 });
    return { canvas: s.canvas, ctx: ctx, qr: [box] };
  }

  async function banner() {
    var s = sheet(1200, 630, 1200), ctx = s.ctx;
    await scene(s, { x: 0, y: 0, w: 1200, h: 630 }, FULL);
    fade(ctx, 0, 0, 660, 0, 0.82, 0, [0, 0, 660, 630]);
    oval(ctx, 250, 500, 420, 240, DARK, 0.6);
    await logo(ctx, -8, -14, 180);
    print(ctx, upper(D.eventName), 168, 36, { size: 22, max: 400 });
    print(ctx, upper(D.intro), 168, 88, { size: 46, max: 360 });
    print(ctx, upper(D.headline), 168, 152, { size: 64, max: 360, color: GOLD });
    metal(ctx, D.grandPrize, 36, 362, { size: 175, max: 560 });
    duo(ctx, upper(D.grandLabel), total, 36, 415, { size: 36, max: 560 });
    print(ctx, D.tagline, 36, 447, { size: 26, max: 560, color: AMBER });
    print(ctx, upper(D.registerLine), 36, 490, { size: 36, max: 560, color: GOLD });
    print(ctx, D.dateLine, 36, 518, { size: 25, max: 560 });
    print(ctx, place, 36, 544, { size: 18, max: 560, body: true });
    print(ctx, D.eligibilityLine, 36, 570, { size: 18, max: 560, body: true });
    print(ctx, address, 36, 606, { size: 26, max: 560, color: GOLD });
    var box = qr(ctx, 984, 392, 182);
    print(ctx, 'SCAN TO REGISTER', 1075, 612, { size: 25, align: 'center' });
    return { canvas: s.canvas, ctx: ctx, qr: [box] };
  }

  // A4 at 300 dpi: 2480 by 3508 pixels.
  async function flyer() {
    var s = sheet(2480, 3508, 1080), ctx = s.ctx, mid = 540;
    await scene(s, { x: 0, y: 90, w: 1080, h: 1026 }, STAGE);
    oval(ctx, mid, 900, 720, 310, DARK, 0.78);
    await logo(ctx, 2, -6, 285);
    print(ctx, upper(D.eventName), 1032, 68, { size: 32, max: 720, align: 'right' });
    duo(ctx, upper(D.intro), upper(D.headline), mid, 722, { size: 88, max: 980, align: 'center' });
    metal(ctx, D.grandPrize, mid, 988, { size: 285, max: 980, align: 'center' });
    duo(ctx, upper(D.grandLabel), total, mid, 1074, { size: 58, max: 980, align: 'center' });
    print(ctx, otherPrizes, mid, 1114, { size: 30, max: 960, align: 'center' });
    print(ctx, D.tagline, mid, 1158, { size: 38, max: 900, color: AMBER, align: 'center' });
    var box = qr(ctx, 60, 1192, 262);
    print(ctx, upper(D.registerLine), 360, 1234, { size: 52, max: 662, color: GOLD });
    print(ctx, D.dateLine, 360, 1278, { size: 35, max: 662 });
    print(ctx, D.venue, 360, 1312, { size: 25, max: 662, body: true });
    print(ctx, D.city, 360, 1342, { size: 25, max: 662, body: true });
    print(ctx, D.eligibilityLine, 360, 1374, { size: 25, max: 662, body: true });
    print(ctx, 'Enter with a link to your public YouTube or Facebook performance video', 360, 1404, { size: 21, max: 662, body: true });
    print(ctx, D.finalistsLine + ' at the event', 360, 1432, { size: 21, max: 662, body: true });
    print(ctx, D.votingLine, 360, 1460, { size: 21, max: 662, body: true });
    duo(ctx, 'REGISTER AT', address, mid, 1506, { size: 34, max: 960, align: 'center' });
    return { canvas: s.canvas, ctx: ctx, qr: [box], scale: s.unit };
  }

  // Plain black on white on purpose: this one is for people who design their own materials.
  function qrOnly() {
    var size = 1200;
    var c = K.canvas(size, size + 140), ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    var box = K.drawQR(ctx, D.recruitmentUrl, 0, 0, size);
    ctx.fillStyle = '#000';
    ['Register: ' + D.eventName, address].forEach(function (line, i) {
      var px = fit(ctx, line, i ? 34 : 52, size - 80, true);
      letters(ctx, line, (size - widthOf(ctx, line)) / 2, size + (i ? 112 : 60), px, false);
    });
    return { canvas: c, ctx: ctx, qr: [box] };
  }

  var KINDS = ['recruit-post', 'recruit-story', 'recruit-banner', 'recruit-flyer', 'recruit-qr'];
  P.templates['recruit-post'] = { fn: post, name: 'facebook-post', type: 'image/jpeg' };
  P.templates['recruit-story'] = { fn: story, name: 'facebook-story', type: 'image/jpeg' };
  P.templates['recruit-banner'] = { fn: banner, name: 'website-banner', type: 'image/jpeg' };
  P.templates['recruit-flyer'] = { fn: flyer, name: 'flyer-a4', type: 'image/jpeg' };
  P.templates['recruit-qr'] = { fn: qrOnly, name: 'registration-qr', type: 'image/png' };

  // ---------- ZIP (stored without compression: images are already compressed) ----------
  function crc32(bytes) {
    var crc = -1;
    for (var i = 0; i < bytes.length; i++) {
      crc ^= bytes[i];
      for (var k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ -1) >>> 0;
  }

  /** [[value, bytes], ...] as little-endian numbers. */
  function numbers(list) {
    var out = [];
    list.forEach(function (n) { for (var i = 0; i < n[1]; i++) out.push(Math.floor(n[0] / Math.pow(256, i)) % 256); });
    return new Uint8Array(out);
  }

  function zip(files, when) {
    var time = [when.getHours() * 2048 + when.getMinutes() * 32 + Math.floor(when.getSeconds() / 2), 2];
    var date = [(when.getFullYear() - 1980) * 512 + (when.getMonth() + 1) * 32 + when.getDate(), 2];
    var parts = [], index = [], offset = 0, indexSize = 0;
    files.forEach(function (f) {
      var name = new TextEncoder().encode(f.name);
      var size = [f.bytes.length, 4];
      // version, UTF-8 names, stored, time, date, checksum, sizes, name length, no extra field
      var common = [[20, 2], [2048, 2], [0, 2], time, date, [crc32(f.bytes), 4], size, size, [name.length, 2], [0, 2]];
      parts.push(numbers([[0x04034b50, 4]].concat(common)), name, f.bytes);
      index.push(numbers([[0x02014b50, 4], [20, 2]].concat(common, [[0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]])), name);
      offset += 30 + name.length + f.bytes.length;
      indexSize += 46 + name.length;
    });
    var end = numbers([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [indexSize, 4], [offset, 4], [0, 2]]);
    return new Blob(parts.concat(index, [end]), { type: 'application/zip' });
  }

  /** Every format in one ZIP file. If any graphic or QR check fails, there is no file at all. */
  P.package = async function (progress) {
    var files = [];
    for (var i = 0; i < KINDS.length; i++) {
      if (progress) progress(i + 1, KINDS.length);
      var r = await P.render(KINDS[i]);
      files.push({ name: r.fileName, bytes: new Uint8Array(await r.blob.arrayBuffer()) });
    }
    return { blob: zip(files, new Date()), fileName: P.fileName('promotional-materials.zip') };
  };

  // ---------- Promo page ----------
  document.addEventListener('DOMContentLoaded', function () {
    var root = document.querySelector('[data-promo-studio]');
    if (!root) return;
    var find = function (name) { return root.querySelector('[data-promo-' + name + ']'); };
    var status = find('status'), image = find('image'), one = find('download'), all = find('all'), input = find('bg'), reset = find('bg-reset');
    var views = root.querySelectorAll('[data-promo-view]');
    var current = KINDS[0], latest = null, turn = 0, shownUrl = '';

    function say(text, state) { status.dataset.state = state || ''; status.textContent = text; }

    async function show(kind) {
      var mine = ++turn; // only the newest request may change the page
      current = kind;
      latest = null;
      one.disabled = true;
      views.forEach(function (b) {
        var on = b.getAttribute('data-promo-view') === kind;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      });
      say('Creating the preview…');
      try {
        var r = await P.render(kind);
        if (mine !== turn) return;
        latest = r;
        if (shownUrl) URL.revokeObjectURL(shownUrl);
        shownUrl = URL.createObjectURL(r.blob);
        image.src = shownUrl;
        image.hidden = false;
        one.disabled = false;
        say('✔ QR code checked: it opens ' + D.recruitmentUrl, 'success');
      } catch (e) {
        if (mine !== turn) return;
        image.hidden = true;
        say(e.message || String(e), 'error');
      }
    }

    views.forEach(function (b) { b.addEventListener('click', function () { show(b.getAttribute('data-promo-view')); }); });

    one.addEventListener('click', function () {
      if (latest) P.save(latest.blob, latest.fileName);
    });

    all.addEventListener('click', async function () {
      all.disabled = true;
      input.disabled = reset.disabled = true; // one background for the whole package
      try {
        var z = await P.package(function (n, of) { say('Creating ' + n + ' of ' + of + '…'); });
        P.save(z.blob, z.fileName);
        say('✔ All materials created and every QR code checked. Downloaded ' + z.fileName + '.', 'success');
      } catch (e) {
        say('Nothing was downloaded. ' + (e.message || String(e)), 'error');
      } finally {
        all.disabled = input.disabled = false;
        reset.disabled = !uploaded;
      }
    });

    input.addEventListener('change', async function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var url = URL.createObjectURL(file);
      try {
        uploaded = await K.loadImage(url);
        reset.disabled = false;
        show(current);
      } catch (e) {
        input.value = '';
        say('That file could not be opened as an image. Please choose a JPG, PNG or WebP file.', 'error');
      } finally {
        URL.revokeObjectURL(url);
      }
    });

    reset.addEventListener('click', function () {
      uploaded = null;
      input.value = '';
      reset.disabled = true;
      show(current);
    });

    show(current);
  });
})();
