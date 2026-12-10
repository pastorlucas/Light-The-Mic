/* Promotional graphics generated in the browser with Canvas.
   Personal voting QR codes, Facebook posters, Stories, preview cards and recruitment materials.
   Every QR code is decoded (jsQR) and compared with its production URL before a file is offered. */
(function () {
  'use strict';
  var dataEl = document.getElementById('promo-data');
  var D = dataEl ? JSON.parse(dataEl.textContent) : null;
  var GOLD = '#f3bd42';
  var BLACK = '#080808';
  var WHITE = '#f8f7f3';
  var MUTED = '#c9c5bb';
  var DISPLAY = '"Anton", Impact, "Arial Narrow Bold", "Arial Black", sans-serif';
  var BODY = 'Arial, Helvetica, sans-serif';
  var bgImage = null;

  function fontsReady() {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    return Promise.all([document.fonts.load('100px "Anton"'), document.fonts.ready]).catch(function () {});
  }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('Image failed to load: ' + src)); };
      img.src = src;
    });
  }

  // ---------- QR ----------
  function qrMatrix(text) {
    if (typeof window.qrcode !== 'function') throw new Error('QR library is not installed (run "npm run vendor" in the platform folder).');
    var qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return { n: qr.getModuleCount(), dark: function (r, c) { return qr.isDark(r, c); } };
  }

  function drawQR(ctx, text, x, y, size) {
    var m = qrMatrix(text);
    var quiet = 4;
    var total = m.n + quiet * 2;
    var cell = Math.floor(size / total);
    var real = cell * total;
    var ox = x + Math.floor((size - real) / 2);
    var oy = y + Math.floor((size - real) / 2);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = '#000000';
    for (var r = 0; r < m.n; r++) {
      for (var c = 0; c < m.n; c++) {
        if (m.dark(r, c)) ctx.fillRect(ox + (c + quiet) * cell, oy + (r + quiet) * cell, cell, cell);
      }
    }
    return { x: x, y: y, size: size, text: text };
  }

  function verifyQR(ctx, box, scale) {
    if (typeof window.jsQR !== 'function') return { ok: false, reason: 'QR checker is not installed (run "npm run vendor").' };
    var s = scale || 1;
    var img = ctx.getImageData(Math.round(box.x * s), Math.round(box.y * s), Math.round(box.size * s), Math.round(box.size * s));
    var res = window.jsQR(img.data, img.width, img.height);
    if (res && res.data === box.text) return { ok: true };
    return { ok: false, reason: res ? 'QR decoded to an unexpected value: ' + res.data : 'QR code could not be decoded.' };
  }

  // ---------- Drawing helpers ----------
  function background(ctx, w, h) {
    ctx.fillStyle = BLACK;
    ctx.fillRect(0, 0, w, h);
    if (bgImage) {
      cover(ctx, bgImage, 0, 0, w, h);
      ctx.fillStyle = 'rgba(8,8,8,0.72)';
      ctx.fillRect(0, 0, w, h);
    }
    var g = ctx.createRadialGradient(w * 0.85, h * 0.1, 0, w * 0.85, h * 0.1, Math.max(w, h) * 0.7);
    g.addColorStop(0, 'rgba(243,189,66,0.28)');
    g.addColorStop(1, 'rgba(243,189,66,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 2;
    for (var i = -h; i < w; i += 70) {
      ctx.beginPath();
      ctx.moveTo(i, h);
      ctx.lineTo(i + h * 0.7, 0);
      ctx.stroke();
    }
    ctx.restore();
  }

  function cover(ctx, img, x, y, w, h) {
    var s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    var sw = w / s;
    var sh = h / s;
    var sx = (img.naturalWidth - sw) / 2;
    var sy = Math.max(0, (img.naturalHeight - sh) * 0.3);
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  }

  function fit(ctx, text, maxW, maxSize, minSize, family) {
    var size = maxSize;
    do {
      ctx.font = size + 'px ' + family;
      if (ctx.measureText(text).width <= maxW) break;
      size -= 2;
    } while (size > minSize);
    return size;
  }

  function textAt(ctx, text, x, y, opts) {
    ctx.save();
    ctx.fillStyle = opts.color || WHITE;
    ctx.textAlign = opts.align || 'left';
    ctx.textBaseline = 'alphabetic';
    if (opts.fit) fit(ctx, text, opts.fit, opts.size, opts.min || 20, opts.family || DISPLAY);
    else ctx.font = (opts.weight ? opts.weight + ' ' : '') + opts.size + 'px ' + (opts.family || DISPLAY);
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function wrap(ctx, text, x, y, maxW, lineH, font, color, align) {
    ctx.save();
    ctx.font = font;
    ctx.fillStyle = color || WHITE;
    ctx.textAlign = align || 'left';
    var words = String(text).split(/\s+/);
    var line = '';
    for (var i = 0; i < words.length; i++) {
      var test = line ? line + ' ' + words[i] : words[i];
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, y);
        line = words[i];
        y += lineH;
      } else line = test;
    }
    if (line) ctx.fillText(line, x, y);
    ctx.restore();
    return y + lineH;
  }

  function wordmark(ctx, x, y, size) {
    ctx.save();
    ctx.font = '900 ' + size + 'px ' + BODY;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = WHITE;
    var a = 'LIGHT ';
    ctx.fillText(a, x, y);
    ctx.fillStyle = GOLD;
    ctx.fillText('THE MIC', x + ctx.measureText(a).width, y);
    ctx.restore();
  }

  function fadeDown(ctx, x, y, w, h) {
    var g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, 'rgba(8,8,8,0)');
    g.addColorStop(1, 'rgba(8,8,8,1)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  }

  function fadeTop(ctx, w, h) {
    var g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(8,8,8,0.85)');
    g.addColorStop(1, 'rgba(8,8,8,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  function shortUrl(u) { return String(u).replace(/^https?:\/\//, '').replace(/\/$/, ''); }

  function canvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  // ---------- Artist templates ----------
  async function artistPhoto() {
    return loadImage(D.artist.photoUrl);
  }

  async function drawArtistPoster() {
    var w = 1080, h = 1350;
    var c = canvas(w, h), ctx = c.getContext('2d');
    var photo = await artistPhoto();
    background(ctx, w, h);
    cover(ctx, photo, 0, 0, w, 780);
    fadeTop(ctx, w, 200);
    fadeDown(ctx, 0, 480, w, 300);
    wordmark(ctx, 60, 90, 36);
    textAt(ctx, D.shortName.toUpperCase(), w - 60, 90, { size: 34, color: GOLD, align: 'right' });
    textAt(ctx, 'VOTE FOR', 60, 850, { size: 56, color: GOLD });
    textAt(ctx, D.artist.stageName.toUpperCase(), 60, 990, { size: 150, fit: 960, min: 60 });
    textAt(ctx, D.artist.category + ' · ' + D.eventName, 60, 1040, { size: 28, family: BODY, color: MUTED });
    var box = drawQR(ctx, D.artist.voteUrl, 770, 1060, 250);
    textAt(ctx, 'SCAN TO VOTE', 895, 1340, { size: 26, color: GOLD, align: 'center' });
    textAt(ctx, 'GRAND PRIZE', 60, 1110, { size: 34, color: GOLD });
    textAt(ctx, D.grandPrize, 60, 1220, { size: 120, fit: 660 });
    wrap(ctx, D.votingLine, 60, 1268, 660, 32, '700 26px ' + BODY, WHITE);
    wrap(ctx, shortUrl(D.artist.voteUrl), 60, 1318, 680, 28, '22px ' + BODY, MUTED);
    return { canvas: c, ctx: ctx, qr: [box] };
  }

  async function drawArtistStory() {
    var w = 1080, h = 1920;
    var c = canvas(w, h), ctx = c.getContext('2d');
    var photo = await artistPhoto();
    background(ctx, w, h);
    cover(ctx, photo, 0, 0, w, 1120);
    fadeTop(ctx, w, 260);
    fadeDown(ctx, 0, 780, w, 340);
    wordmark(ctx, 60, 130, 42);
    textAt(ctx, D.shortName.toUpperCase(), w - 60, 130, { size: 40, color: GOLD, align: 'right' });
    textAt(ctx, 'VOTE FOR', w / 2, 1190, { size: 64, color: GOLD, align: 'center' });
    textAt(ctx, D.artist.stageName.toUpperCase(), w / 2, 1330, { size: 160, fit: 980, min: 60, align: 'center' });
    var box = drawQR(ctx, D.artist.voteUrl, 360, 1390, 360);
    textAt(ctx, 'SCAN TO VOTE DAILY', w / 2, 1810, { size: 40, color: GOLD, align: 'center' });
    textAt(ctx, 'GRAND PRIZE ' + D.grandPrize, w / 2, 1868, { size: 44, align: 'center', fit: 980 });
    return { canvas: c, ctx: ctx, qr: [box] };
  }

  async function drawArtistOg() {
    var w = 1200, h = 630;
    var c = canvas(w, h), ctx = c.getContext('2d');
    var photo = await artistPhoto();
    background(ctx, w, h);
    cover(ctx, photo, 0, 0, 600, 630);
    var g = ctx.createLinearGradient(420, 0, 600, 0);
    g.addColorStop(0, 'rgba(8,8,8,0)');
    g.addColorStop(1, 'rgba(8,8,8,1)');
    ctx.fillStyle = g;
    ctx.fillRect(420, 0, 180, 630);
    wordmark(ctx, 640, 80, 30);
    textAt(ctx, 'VOTE FOR', 640, 190, { size: 46, color: GOLD });
    textAt(ctx, D.artist.stageName.toUpperCase(), 640, 300, { size: 104, fit: 520, min: 40 });
    wrap(ctx, D.eventName, 640, 352, 520, 32, '700 26px ' + BODY, MUTED);
    textAt(ctx, 'GRAND PRIZE', 640, 440, { size: 30, color: GOLD });
    textAt(ctx, D.grandPrize, 640, 530, { size: 92, fit: 520 });
    wrap(ctx, D.votingLine, 640, 584, 520, 26, '20px ' + BODY, WHITE);
    return { canvas: c, ctx: ctx, qr: [] };
  }

  async function drawArtistQR() {
    var size = 1200;
    var c = canvas(size, size + 140), ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    var box = drawQR(ctx, D.artist.voteUrl, 0, 0, size);
    ctx.fillStyle = '#000';
    ctx.textAlign = 'center';
    fit(ctx, 'Vote for ' + D.artist.stageName, size - 80, 56, 24, BODY);
    ctx.fillText('Vote for ' + D.artist.stageName, size / 2, size + 60);
    ctx.font = '30px ' + BODY;
    ctx.fillText(shortUrl(D.artist.voteUrl), size / 2, size + 110);
    return { canvas: c, ctx: ctx, qr: [box] };
  }

  // ---------- Recruitment templates ----------
  function recruitBody(ctx, w, opts) {
    var cx = opts.center ? w / 2 : 60;
    var al = opts.center ? 'center' : 'left';
    var maxW = w - 120;
    textAt(ctx, 'CALLING ALL', cx, opts.y[0], { size: opts.s[0], align: al });
    textAt(ctx, 'CHRISTIAN ARTISTS!', cx, opts.y[1], { size: opts.s[1], fit: maxW, color: GOLD, align: al });
    textAt(ctx, 'WIN', cx, opts.y[2], { size: opts.s[2], align: al });
    textAt(ctx, D.grandPrize, cx, opts.y[3], { size: opts.s[3], fit: maxW, color: GOLD, align: al });
    textAt(ctx, 'GRAND PRIZE!', cx, opts.y[4], { size: opts.s[4], align: al });
    textAt(ctx, D.totalPrizes + ' IN TOTAL CASH PRIZES!', cx, opts.y[5], { size: opts.s[5], fit: maxW, align: al });
    textAt(ctx, 'Your Talent. His Glory.', cx, opts.y[6], { size: opts.s[6], family: BODY, weight: 700, color: GOLD, align: al });
  }

  function recruitPost() {
    var w = 1080, h = 1350;
    var c = canvas(w, h), ctx = c.getContext('2d');
    background(ctx, w, h);
    wordmark(ctx, 60, 90, 36);
    textAt(ctx, D.shortName.toUpperCase(), w - 60, 90, { size: 34, color: GOLD, align: 'right' });
    recruitBody(ctx, w, { y: [250, 370, 500, 790, 890, 975, 1040], s: [90, 124, 84, 330, 96, 60, 40] });
    var box = drawQR(ctx, D.recruitmentUrl, 60, 1080, 230);
    textAt(ctx, D.registerLine.toUpperCase(), 320, 1130, { size: 40, fit: 700, color: GOLD });
    textAt(ctx, 'Scan to register · ' + shortUrl(D.recruitmentUrl), 320, 1172, { size: 24, family: BODY, fit: 700 });
    wrap(ctx, 'Live event: ' + D.dateLine, 320, 1220, 700, 30, '700 24px ' + BODY, WHITE);
    wrap(ctx, D.venue + ', ' + D.city, 320, 1285, 700, 30, '22px ' + BODY, MUTED);
    return { canvas: c, ctx: ctx, qr: [box] };
  }

  function recruitStory() {
    var w = 1080, h = 1920;
    var c = canvas(w, h), ctx = c.getContext('2d');
    background(ctx, w, h);
    wordmark(ctx, 60, 140, 44);
    textAt(ctx, D.shortName.toUpperCase(), w - 60, 140, { size: 42, color: GOLD, align: 'right' });
    recruitBody(ctx, w, { center: true, y: [380, 520, 700, 1010, 1120, 1210, 1290], s: [110, 140, 100, 360, 110, 64, 46] });
    var box = drawQR(ctx, D.recruitmentUrl, 390, 1350, 300);
    textAt(ctx, 'SCAN TO REGISTER', w / 2, 1720, { size: 48, color: GOLD, align: 'center' });
    textAt(ctx, D.registerLine, w / 2, 1780, { size: 34, family: BODY, weight: 700, align: 'center', fit: 960 });
    wrap(ctx, D.dateLine + ' · ' + D.venue, w / 2, 1835, 960, 34, '26px ' + BODY, MUTED, 'center');
    return { canvas: c, ctx: ctx, qr: [box] };
  }

  function recruitBanner() {
    var w = 1200, h = 630;
    var c = canvas(w, h), ctx = c.getContext('2d');
    background(ctx, w, h);
    wordmark(ctx, 60, 70, 30);
    textAt(ctx, 'CALLING ALL CHRISTIAN ARTISTS!', 60, 160, { size: 64, fit: 760, color: GOLD });
    textAt(ctx, 'WIN', 60, 250, { size: 60 });
    textAt(ctx, D.grandPrize, 60, 400, { size: 170, fit: 760, color: GOLD });
    textAt(ctx, 'GRAND PRIZE · ' + D.totalPrizes + ' TOTAL', 60, 470, { size: 50, fit: 760 });
    textAt(ctx, 'Your Talent. His Glory.', 60, 530, { size: 32, family: BODY, weight: 700, color: GOLD });
    textAt(ctx, D.registerLine + ' · ' + D.dateLine, 60, 585, { size: 22, family: BODY, fit: 760 });
    var box = drawQR(ctx, D.recruitmentUrl, 880, 150, 270);
    textAt(ctx, 'SCAN TO REGISTER', 1015, 460, { size: 30, color: GOLD, align: 'center' });
    return { canvas: c, ctx: ctx, qr: [box] };
  }

  function recruitFlyer() {
    var W = 2480, H = 3508, w = 1080, h = Math.round(H * (1080 / W));
    var scale = W / w;
    var c = canvas(W, H), ctx = c.getContext('2d');
    ctx.scale(scale, scale);
    background(ctx, w, h);
    wordmark(ctx, 60, 80, 34);
    textAt(ctx, D.shortName.toUpperCase(), w - 60, 80, { size: 32, color: GOLD, align: 'right' });
    recruitBody(ctx, w, { y: [200, 310, 420, 660, 750, 820, 880], s: [80, 112, 74, 270, 86, 54, 36] });
    var prizes = (D.prizes || []).map(function (p) { return p.label + ' ' + p.amount; }).join('   ·   ');
    if (prizes) textAt(ctx, prizes, 60, 935, { size: 26, family: BODY, weight: 700, fit: 960 });
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(60, 965, w - 120, 250);
    textAt(ctx, 'HOW TO JOIN', 90, 1015, { size: 40, color: GOLD });
    var lines = [
      'Christian artists aged ' + (D.ages || '16–35') + ': solo artists and groups welcome',
      'Register online and submit a public YouTube or Facebook performance video link',
      D.registerLine,
      D.votingLine + ': one verified vote per person per day',
      (D.finalistsLine || 'Five finalists perform live') + ' on ' + D.dateLine,
    ];
    var y = 1058;
    lines.forEach(function (l) { y = wrap(ctx, '•  ' + l, 90, y, w - 180, 30, '22px ' + BODY, WHITE); });
    var box = drawQR(ctx, D.recruitmentUrl, 60, 1250, 230);
    textAt(ctx, 'SCAN TO REGISTER', 320, 1300, { size: 40, color: GOLD });
    textAt(ctx, shortUrl(D.recruitmentUrl), 320, 1340, { size: 24, family: BODY, fit: 700 });
    wrap(ctx, D.venue + ', ' + D.city, 320, 1390, 700, 30, '700 22px ' + BODY, WHITE);
    wrap(ctx, 'Your Talent. His Glory.', 320, 1450, 700, 30, '22px ' + BODY, MUTED);
    return { canvas: c, ctx: ctx, qr: [box], scale: scale };
  }

  function recruitQR() {
    var size = 1200;
    var c = canvas(size, size + 140), ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    var box = drawQR(ctx, D.recruitmentUrl, 0, 0, size);
    ctx.fillStyle = '#000';
    ctx.textAlign = 'center';
    ctx.font = 'bold 52px ' + BODY;
    ctx.fillText('Register: ' + D.eventName, size / 2, size + 60);
    ctx.font = '30px ' + BODY;
    ctx.fillText(shortUrl(D.recruitmentUrl), size / 2, size + 110);
    return { canvas: c, ctx: ctx, qr: [box] };
  }

  var TEMPLATES = {
    qr: { fn: drawArtistQR, name: 'voting-qr', type: 'image/png' },
    poster: { fn: drawArtistPoster, name: 'facebook-poster', type: 'image/jpeg' },
    story: { fn: drawArtistStory, name: 'facebook-story', type: 'image/jpeg' },
    og: { fn: drawArtistOg, name: 'preview-card', type: 'image/jpeg' },
    'recruit-post': { fn: recruitPost, name: 'recruitment-post', type: 'image/jpeg' },
    'recruit-story': { fn: recruitStory, name: 'recruitment-story', type: 'image/jpeg' },
    'recruit-banner': { fn: recruitBanner, name: 'recruitment-banner', type: 'image/jpeg' },
    'recruit-flyer': { fn: recruitFlyer, name: 'recruitment-flyer-a4', type: 'image/jpeg' },
    'recruit-qr': { fn: recruitQR, name: 'recruitment-qr', type: 'image/png' },
  };

  async function render(kind) {
    var t = TEMPLATES[kind];
    if (!t || !D) throw new Error('Unknown template');
    await fontsReady();
    var out = await t.fn();
    for (var i = 0; i < out.qr.length; i++) {
      var v = verifyQR(out.ctx, out.qr[i], out.scale);
      if (!v.ok) throw new Error('QR verification failed: ' + v.reason + ' Nothing was downloaded.');
    }
    var blob = await new Promise(function (res) { out.canvas.toBlob(res, t.type, 0.92); });
    if (!blob) throw new Error('Could not create the image.');
    return { blob: blob, canvas: out.canvas, name: t.name, type: t.type, verified: out.qr.length > 0 };
  }

  function download(result) {
    var base = D.artist ? D.artist.slug + '-' : (D.shortName || 'ltm').toLowerCase().replace(/\W+/g, '-') + '-';
    var ext = result.type === 'image/png' ? '.png' : '.jpg';
    var url = URL.createObjectURL(result.blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = base + result.name + ext;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // In-app browsers often block downloads: also show the image so it can be long-pressed and saved.
    var holder = document.querySelector('[data-promo-output]');
    if (!holder) {
      holder = document.createElement('div');
      holder.setAttribute('data-promo-output', '');
      holder.className = 'promo-output';
      var st = document.querySelector('[data-promo-status]');
      (st && st.parentNode ? st.parentNode : document.body).appendChild(holder);
    }
    holder.innerHTML = '<p class="hint">If the download did not start, press and hold the image below and choose “Save image”.</p>';
    var img = document.createElement('img');
    img.src = url;
    img.alt = 'Generated graphic';
    holder.appendChild(img);
  }

  var LTMPromo = {
    render: render,
    ogBlob: async function () { return (await render('og')).blob; },
  };
  window.LTMPromo = LTMPromo;

  document.addEventListener('DOMContentLoaded', function () {
    var status = document.querySelector('[data-promo-status]');
    var bg = document.querySelector('[data-promo-bg]');
    if (bg) {
      bg.addEventListener('change', function () {
        var f = bg.files && bg.files[0];
        if (!f) { bgImage = null; return; }
        loadImage(URL.createObjectURL(f)).then(function (img) { bgImage = img; });
      });
    }
    document.querySelectorAll('[data-promo]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        btn.disabled = true;
        if (status) { status.dataset.state = ''; status.textContent = 'Generating…'; }
        try {
          var r = await render(btn.getAttribute('data-promo'));
          download(r);
          if (status) { status.dataset.state = 'success'; status.textContent = r.verified ? '✔ QR code verified against ' + (D.artist ? D.artist.voteUrl : D.recruitmentUrl) + '. Downloaded.' : 'Downloaded.'; }
        } catch (e) {
          if (status) { status.dataset.state = 'error'; status.textContent = e.message || String(e); }
        } finally {
          btn.disabled = false;
        }
      });
    });
  });
})();
