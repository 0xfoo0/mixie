// End-to-end check of gamutfilter.html in real headless Chrome: node gamutfilter/tests/browser-test.js
// Needs bench/node_modules/puppeteer-core (dev only) and the Chrome app. Separate from tools/browser-test.js. Screenshots go to /tmp/gamutfilter_shots.
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const { pathToFileURL } = require('url');
const root = path.join(__dirname, '..', '..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SHOTS = '/tmp/gamutfilter_shots', TMP = '/tmp/gamutfilter_files';
fs.mkdirSync(SHOTS, { recursive: true }); fs.mkdirSync(TMP, { recursive: true });

let passed = 0, failed = 0;
const ok = (c, m, x) => { if (c) passed++; else { failed++; console.log('  FAIL: ' + m + (x !== undefined ? ' -> ' + JSON.stringify(x) : '')); } };
const section = (n) => console.log('\n' + n);

// --- a tiny PNG writer for the test images (RGB, 8 bit) ---
const crcTable = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xFFFFFFFF; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function writePng(file, w, h, fn) {
  const raw = Buffer.alloc(h * (w * 3 + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = fn(x, y), o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]));
  return file;
}
// saturated rainbow-ish picture: most of it is outside what three paints can mix
const picture = (w, h) => (x, y) => {
  const hue = (x / w) * 360, s = 0.35 + 0.65 * (y / h), c = s, hp = hue / 60, xx = c * (1 - Math.abs((hp % 2) - 1)), m = 1 - c;
  const [r, g, b] = hp < 1 ? [c, xx, 0] : hp < 2 ? [xx, c, 0] : hp < 3 ? [0, c, xx] : hp < 4 ? [0, xx, c] : hp < 5 ? [xx, 0, c] : [c, 0, xx];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
};

(async () => {
  const mod = await import(pathToFileURL(path.join(root, 'bench', 'node_modules', 'puppeteer-core', 'lib', 'puppeteer', 'puppeteer-core.js')).href);
  const puppeteer = mod.default || mod;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--allow-file-access-from-files'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1100, height: 900 });
  const errors = [], requests = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('request', (r) => requests.push(r.url()));
  const url = 'file://' + path.join(root, 'gamutfilter.html');
  await page.goto(url);
  const $ = (s) => page.$(s);
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const box = (sel) => ev((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top + scrollY, bottom: r.bottom + scrollY, left: r.left, width: r.width, height: r.height, hidden: r.width === 0 && r.height === 0 }; }, sel);
  const visible = (sel) => ev((s) => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; }, sel);
  const select = (sel, val) => ev((s, v) => { const e = document.querySelector(s); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, sel, val);
  const upload = async (file) => { const h = await $('#file'); await h.uploadFile(file); };
  const click = async () => { await ev(() => document.getElementById('applyBtn').click()); };
  const waitDone = async (t = 90000) => { await page.waitForFunction(() => !PM.gf.ui.state.busy, { timeout: t }); };
  const msg = () => ev(() => { const m = document.getElementById('message'); return m.hidden ? '' : m.textContent; });

  section('page structure');
  {
    ok(await ev(() => typeof PM.gf.ui.init === 'function'), 'filter scripts loaded');
    ok(errors.length === 0, 'no console errors on load', errors);
    const allowed = /^file:\/\/.*\/(gamutfilter\.html|gamutfilter\/[a-z]+\.(js|css)|js\/(spectra|color|mix|palette)\.js|presets\.js)$/;
    const bad = requests.filter((u) => !/^(data|blob):/.test(u) && !allowed.test(u) && !/favicon/.test(u));
    ok(bad.length === 0, 'only the allowed files are requested (and none of picker.js / game.js / solver.js)', bad);
    ok(!requests.some((u) => /\/js\/(picker|game|solver)\.js$/.test(u)), 'the mixing tool\'s UI scripts are not loaded');
    const sels = await ev(() => Array.from(document.querySelectorAll('#slots select')).map((s) => Array.from(s.options).map((o) => o.textContent)));
    ok(sels.length === 3, 'three colour menus', sels.length);
    ok(sels.every((o) => o.length === 6 && !o.some((n) => /white|black/i.test(n))), 'each lists the six colours, no white or black', sels[0]);
    const hexed = await ev(() => Array.from(document.querySelectorAll('#slots select')[0].options).map((o) => [o.value, o.textContent]));
    ok(hexed.every(([id, text]) => /^.+ \(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(text) && text.startsWith(id)) && hexed.some((o) => o[1] === 'Lemon Yellow Hue (255, 245, 115)') && hexed.some((o) => o[1] === 'Ultramarine (25, 0, 89)'), 'each menu entry shows the name and the colour as (R, G, B), e.g. Lemon Yellow Hue (255, 245, 115)', hexed.map((o) => o[1]));
    const fit = await ev(() => { const col = document.getElementById('colors').getBoundingClientRect(); return Array.from(document.querySelectorAll('#slots select')).every((s) => s.getBoundingClientRect().right <= col.right + 0.5); });
    ok(fit, 'the longer entries do not push the menus out of their column');
    const vals = await ev(() => Array.from(document.querySelectorAll('#slots select')).map((s) => s.value));
    ok(vals.join('|') === 'Cadmium Red Pale Hue|Hansa Yellow|Ultramarine', 'defaults', vals);
    const sw = await ev(() => Array.from(document.querySelectorAll('.swatch')).map((e) => getComputedStyle(e).backgroundColor));
    ok(sw.join('|') === 'rgb(200, 38, 19)|rgb(252, 211, 0)|rgb(25, 0, 89)|rgb(41, 36, 33)', 'swatches show the three colours and, in the black row, the black paint', sw);
    ok(!(await ev(() => /Primary \d/.test(document.getElementById('colors').textContent))) && (await ev(() => document.querySelectorAll('#slots .slot-name').length)) === 0, 'there is no "Primary 1/2/3" text above the colour menus');
    ok(await ev(() => document.getElementById('blackSel').value === 'include' && !document.getElementById('blackBright').disabled), 'black paint is included by default (menu on "Include black paint", slider enabled)');
    ok(!(await ev(() => /white/i.test(document.getElementById('colors').textContent + document.getElementById('controls').textContent))), 'white is not mentioned in the inputs');
    ok(await ev(() => document.getElementById('file').type === 'file' && !document.getElementById('file').multiple), 'one file input');
    const [s, bl, fi, bt] = await Promise.all(['#slots', '#blackRow', '#pickBtn', '#applyBtn'].map(box));
    ok(s.bottom <= fi.top + 1 && fi.left + fi.width <= bt.left + 1 && Math.abs((fi.top + fi.bottom) / 2 - (bt.top + bt.bottom) / 2) < 25, 'order: colours, then the "Pick image" button with the Apply button to its right, level with it', [s.top, fi, bt]);
    const slotBoxes = await ev(() => Array.from(document.querySelectorAll('#slots .slot')).map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.bottom]; }));
    ok(slotBoxes.length === 3 && slotBoxes.every((b, i) => i === 0 || (Math.abs(b[0] - slotBoxes[0][0]) < 1 && b[1] >= slotBoxes[i - 1][2] - 1)), 'the three colour menus are stacked, one under the other', slotBoxes);
    ok((await ev(() => document.getElementById('applyBtn').textContent)) === 'Apply Gamut Filter', 'button label');
    // no captions above the brightness menu and the image picker; "Pick image" is a light orange button of the Apply button's size; the file name is small, under it
    ok(!(await ev(() => !!document.querySelector('#controls label[for]'))) && (await ev(() => document.getElementById('toneSel').getAttribute('aria-label'))) === 'Brightness', 'no "Brightness" or "Image" caption (the menu keeps an accessible name)');
    const pk0 = await ev(() => { const b = document.getElementById('pickBtn'), a = document.getElementById('applyBtn'), f = document.getElementById('file'), cs = getComputedStyle(b), rb = b.getBoundingClientRect(), ra = a.getBoundingClientRect(), rf = f.getBoundingClientRect(); return { text: b.textContent, bg: cs.backgroundColor.match(/\d+/g).map(Number), apply: getComputedStyle(a).backgroundColor.match(/\d+/g).map(Number), w: [rb.width, ra.width], h: [rb.height, ra.height], fileHidden: rf.width <= 1 && rf.height <= 1, name: document.getElementById('fileName').textContent }; });
    ok(pk0.text === 'Pick image' && pk0.fileHidden, 'the image button says "Pick image"; the native file input is hidden', pk0);
    ok(Math.abs(pk0.w[0] - pk0.w[1]) < 1 && Math.abs(pk0.h[0] - pk0.h[1]) < 1, 'and is exactly the size of the Apply button', pk0);
    ok(pk0.bg[0] > 230 && pk0.bg[1] > 170 && pk0.bg[1] < 215 && pk0.bg[2] > 100 && pk0.bg[2] < 170 && pk0.bg[0] > pk0.bg[1] && pk0.bg[1] > pk0.bg[2], 'in a light orange', pk0.bg);
    ok(pk0.name === '', 'no file name before an image is picked');
    const opened = await ev(() => { let n = 0; const f = document.getElementById('file'); f.addEventListener('click', (e) => { n++; e.preventDefault(); }, { once: true }); document.getElementById('pickBtn').click(); return n; });
    ok(opened === 1, 'the button opens the file chooser');
    ok(!(await visible('#results')), 'no images before the first click');
    ok(await visible('#wheelFig'), 'the colour wheel is visible from the start');
    const w0 = await ev(() => { const c = document.getElementById('wheelCanvas'), x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let drawn = 0; for (let i = 3; i < x.length; i += 4) if (x[i] > 0) drawn++; return { w: c.width, h: c.height, drawn, pts: PM.gf.ui.state.wheel.points.map((p) => p.name) }; });
    ok(w0.w > 300 && w0.drawn > 50000 && w0.pts.join() === 'Cadmium Red Pale Hue,Hansa Yellow,Ultramarine', 'it is drawn for the default colours before any click', w0);
    const wb = await box('#wheelFig'), ib = await box('#colors'), pkb = await box('#pickerCol'), cb = await box('#controls');
    ok(ib.left + ib.width <= pkb.left + 1 && pkb.left + pkb.width <= wb.left + 1 && Math.abs(wb.top - ib.top) < 40 && Math.abs(pkb.top - ib.top) < 40, 'three columns, level: the paints, the colour picker, the colour wheel (in that order, left to right)', [ib, pkb, wb]);
    ok(cb.top >= ib.top + ib.height - 1 && cb.top - (ib.top + ib.height) < 40 && Math.abs(cb.left - ib.left) < 1 && cb.left + cb.width >= pkb.left + pkb.width - 1, 'and the controls (black paint, brightness, image, button) follow the paints closely: under them, less than 40 px apart, as wide as the paints and the picker together', [cb, ib, pkb, wb]);
    ok(await ev(() => getComputedStyle(document.getElementById('wheelFig')).borderLeftWidth === '1px'), 'a thin vertical line separates the picker from the wheel');
    ok(!(await visible('#progress')) && !(await visible('#message')), 'no progress or message at the start');
  }

  section('errors');
  {
    await click();
    ok(/Choose an image/.test(await msg()) && !(await visible('#results')), 'no file: message, no results', await msg());
    const txt = path.join(TMP, 'not-an-image.png'); fs.writeFileSync(txt, 'this is not a png');
    await upload(txt); await click(); await waitDone();
    ok(/could not be read as an image/.test(await msg()) && !(await visible('#results')), 'a file that is not an image: message', await msg());
    ok(await ev(() => !document.getElementById('applyBtn').disabled), 'the button works again after an error');
    const tiny = writePng(path.join(TMP, 'tiny.png'), 40, 30, picture(40, 30));
    await upload(tiny);
    await select('#slots select:nth-of-type(1)', 'Hansa Yellow');
    await ev(() => { const s = document.querySelectorAll('#slots select'); s[0].value = 'Hansa Yellow'; s[0].dispatchEvent(new Event('change')); });
    await click();
    ok(/different/.test(await msg()) && !(await visible('#results')), 'the same colour twice: message', await msg());
    await ev(() => { const s = document.querySelectorAll('#slots select'); s[0].value = 'Cadmium Red Pale Hue'; s[0].dispatchEvent(new Event('change')); });
    await ev(() => { PM.gf.config.maxSourcePixels = 100; });
    await click(); await waitDone();
    ok(/too large/.test(await msg()), 'an image over the size guard is refused', await msg());
    await ev(() => { PM.gf.config.maxSourcePixels = 100000000; });
    ok(errors.length === 0, 'errors are shown on the page, none thrown', errors);
  }

  section('apply: a small image, the full flow');
  const small = writePng(path.join(TMP, 'small.png'), 300, 200, picture(300, 200));
  await upload(small);
  {
    const fn = await ev(() => { const n = document.getElementById('fileName'), r = n.getBoundingClientRect(), b = document.getElementById('pickBtn').getBoundingClientRect(); return { text: n.textContent, size: parseFloat(getComputedStyle(n).fontSize), below: r.top >= b.bottom - 1, left: Math.abs(r.left - b.left) < 2 }; });
    ok(fn.text === 'small.png' && fn.size <= 13 && fn.below && fn.left, 'after picking, the file name is shown in small type under the "Pick image" button', fn);
  }
  await ev(() => { window.__prog = []; const p = document.getElementById('progress'); new MutationObserver(() => window.__prog.push(p.hidden ? 'hidden' : 'shown')).observe(p, { attributes: true }); });
  const t0 = Date.now();
  await click();
  ok(await ev(() => document.getElementById('applyBtn').disabled), 'the button is disabled while working');
  await waitDone();
  const firstMs = Date.now() - t0;
  ok((await msg()) === '' && (await visible('#results')), 'results are shown', await msg());
  ok((await ev(() => window.__prog)).includes('shown') && !(await visible('#progress')), 'a progress bar was shown and is gone again');
  {
    const ids = await ev(() => Array.from(document.querySelectorAll('main figure')).map((f) => f.id));
    ok(ids.join() === 'wheelFig,origFig,outFig', 'three figures in document order: colour wheel, original, output', ids);
    const [bw, bo, bu, bi] = await Promise.all(['#wheelFig', '#origFig', '#outFig', '#controls'].map(box));
    ok(Math.max(bw.bottom, bi.bottom) <= bo.top + 1 && Math.max(bw.bottom, bi.bottom) <= bu.top + 1, 'original and output are below the wheel and the controls');
    ok(Math.abs(bo.top - bu.top) < 2 && bo.left + bo.width <= bu.left + 1, 'original (left) and output (right) are side by side', [bo, bu]);
    const heads = await ev(() => Array.from(document.querySelectorAll('main h2')).map((h) => h.textContent));
    ok(heads.join() === 'Original,Output', 'headings: the wheel has none', heads);
    const sz = await ev(() => ['origCanvas', 'outCanvas'].map((i) => [document.getElementById(i).width, document.getElementById(i).height]));
    ok(sz[0].join() === '300,200' && sz[1].join() === '300,200', 'a small image is not resized: both panels 300 x 200', sz);
    ok(/300 x 200 pixels/.test(await ev(() => document.getElementById('origInfo').textContent)) && !/reduced/.test(await ev(() => document.getElementById('origInfo').textContent)), 'caption says the size, no "reduced"');
    // original panel = the decoded file; output panel = the filter's output
    const same = await ev(() => {
      const st = PM.gf.ui.state, o = document.getElementById('origCanvas').getContext('2d').getImageData(0, 0, 300, 200).data, f = document.getElementById('outCanvas').getContext('2d').getImageData(0, 0, 300, 200).data;
      let a = true, b = true;
      for (let i = 0; i < o.length; i++) { if (o[i] !== st.image.data[i]) a = false; if (f[i] !== st.output.data[i]) b = false; }
      return [a, b];
    });
    ok(same[0] && same[1], 'the canvases hold exactly the downsampled input and the filter output');
    const px = await ev(() => { const d = PM.gf.ui.state.image.data; return [d[0], d[1], d[2]]; });
    const expected = picture(300, 200)(0, 0);
    ok(px.join() === expected.join(), 'the original panel shows the file\'s pixels (first pixel)', [px, expected]);
    // containment in the page: every output colour is one of the table's colours
    const contained = await ev(() => {
      const st = PM.gf.ui.state, t = st.gamut.table, set = new Set();
      for (let id = 0; id < t.size; id++) if (t.occ[id]) set.add(t.repRgb[3 * id] * 65536 + t.repRgb[3 * id + 1] * 256 + t.repRgb[3 * id + 2]);
      const d = st.output.data; let bad = 0, distinct = new Set();
      for (let i = 0; i < d.length; i += 4) { const k = d[i] * 65536 + d[i + 1] * 256 + d[i + 2]; distinct.add(k); if (!set.has(k)) bad++; }
      return { bad, distinct: distinct.size, n: st.gamut.mixer.n, occupied: t.occupied };
    });
    ok(contained.bad === 0 && contained.distinct > 20 && contained.n === 5, 'every output colour is in the gamut table (5 paints)', contained);
    const stats = await ev(() => document.getElementById('stats').textContent);
    ok(/Average error [0-9.]+, largest [0-9.]+/.test(stats) && /% of the pixels/.test(stats), 'stats line', stats);
    // download
    const dl = await ev(async () => {
      const a = document.getElementById('download');
      for (let i = 0; i < 50 && !a.href; i++) await new Promise((r) => setTimeout(r, 50));
      const blob = await (await fetch(a.href)).blob(), bmp = await createImageBitmap(blob), head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
      return { href: a.href.slice(0, 5), type: blob.type, w: bmp.width, h: bmp.height, sig: Array.from(head).join(), name: a.getAttribute('download') };
    });
    ok(dl.href === 'blob:' && dl.type === 'image/png' && dl.w === 300 && dl.h === 200 && dl.sig === '137,80,78,71,13,10,26,10' && dl.name === 'gamut-filtered.png', 'Download PNG holds a PNG of the output size', dl);
    await page.screenshot({ path: SHOTS + '/small.png', fullPage: true });
  }

  section('colour wheel');
  {
    const w = await ev(() => {
      const st = PM.gf.ui.state, L = st.wheel.canvasInfo, cv = document.getElementById('wheelCanvas'), ctx = cv.getContext('2d'), hsb = PM.gf.wheel.defaultSpace();
      const R = L.size / 2, cx = L.padX + R, cy = L.padY + R, pix = (x, y) => Array.from(ctx.getImageData(Math.round(x * L.dpr), Math.round(y * L.dpr), 1, 1).data);
      const pts = st.wheel.points, region = st.wheel.region;
      const cen = [(pts[0].x + pts[1].x + pts[2].x) / 3, (pts[0].y + pts[1].y + pts[2].y) / 3];
      // a point of the disc outside the triangle, away from the primaries: try 72 directions at radius 0.85
      let outsideXY = null;
      for (let a = 0; a < 360 && !outsideXY; a += 5) { const x = 0.85 * Math.sin((a * Math.PI) / 180), y = 0.85 * Math.cos((a * Math.PI) / 180); if (!region.inside(x, y) && pts.every((p) => Math.hypot(p.x - x, p.y - y) > 0.3)) outsideXY = [x, y]; }
      const at = (xy) => pix(cx + xy[0] * R, cy - xy[1] * R), full = (xy) => hsb.fromXY(xy[0], xy[1]).map(Math.round);
      return {
        dims: [cv.width, cv.height, L.width, L.height, L.dpr], pts: pts.map((p) => ({ name: p.name, hex: p.hex, x: p.x, y: p.y })),
        dots: pts.map((p) => pix(cx + p.x * R, cy - p.y * R)), inside: at(cen), insideFull: full(cen), outside: outsideXY && at(outsideXY), outsideFull: outsideXY && full(outsideXY),
        corner: pix(L.padX + 2, L.padY + 2), degenerate: region.degenerate, applied: st.applied, info: document.getElementById('wheelInfo').textContent,
        far: pix(L.width - 3, L.height / 2),
      };
    });
    ok(w.pts.map((p) => p.name).join() === 'Cadmium Red Pale Hue,Hansa Yellow,Ultramarine' && !w.degenerate, 'the wheel marks the three applied primaries', w.pts.map((p) => p.name));
    const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    ok(w.dots.every((d, i) => hexRgb(w.pts[i].hex).every((v, k) => Math.abs(v - d[k]) <= 2)), 'each primary\'s dot is filled with its own colour', [w.dots, w.pts.map((p) => p.hex)]);
    ok(w.inside.slice(0, 3).every((v, k) => Math.abs(v - w.insideFull[k]) <= 2), 'inside the triangle the wheel is at full strength', [w.inside, w.insideFull]);
    ok(w.outside && w.outside.slice(0, 3).every((v, k) => Math.abs(v - Math.round(w.outsideFull[k] * 0.35 + 255 * 0.65)) <= 2), 'outside the triangle it is dimmed 65% toward white', [w.outside, w.outsideFull]);
    ok(w.corner[3] === 0 && w.far[3] === 0, 'outside the disc the canvas is transparent');
    const oth = await ev(() => {
      const st = PM.gf.ui.state, L = st.wheel.canvasInfo, ctx = document.getElementById('wheelCanvas').getContext('2d');
      return { names: st.wheel.others.map((q) => q.name), hexes: st.wheel.others.map((q) => q.hex), dots: L.otherPositions.map((p) => Array.from(ctx.getImageData(Math.round(p[0] * L.dpr), Math.round(p[1] * L.dpr), 1, 1).data)), edges: L.positions.length, labels: L.labels.map((l) => [l.name, l.hidden]) };
    });
    ok(oth.names.join() === 'Alizarin Crimson Hue,Lemon Yellow Hue,Cerulean Blue Hue', 'the three colours that are not selected are on the wheel too', oth.names);
    ok(oth.dots.every((d, i) => hexRgb(oth.hexes[i]).every((v, k) => Math.abs(v - d[k]) <= 2)), 'each in its own colour', [oth.dots, oth.hexes]);
    ok(oth.edges === 3, 'and the triangle still joins only the three selected colours (three corners)');
    ok(oth.labels.length === 6 && oth.labels.every((l) => !l[1]), 'all six names are shown (none had to be hidden)', oth.labels);
    ok(w.dims[2] > w.dims[3] && w.dims[0] === w.dims[2] * w.dims[4], 'the canvas leaves room beside the wheel for the names', w.dims);
    ok(w.info === '' && !(await visible('#wheelInfo')), 'the wheel has no caption', w.info);
    // the triangle edge: sample along each edge midpoint, the three lines are dark
    const edges = await ev(() => {
      const st = PM.gf.ui.state, L = st.wheel.canvasInfo, ctx = document.getElementById('wheelCanvas').getContext('2d'), p = L.positions;
      return [[0, 1], [1, 2], [2, 0]].map(([a, b]) => { const x = (p[a][0] + p[b][0]) / 2, y = (p[a][1] + p[b][1]) / 2, d = ctx.getImageData(Math.round(x * L.dpr) - 2, Math.round(y * L.dpr) - 2, 5, 5).data; let best = [255, 255, 255, 0]; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < best[0] + best[1] + best[2] || !best[3]) best = [d[i], d[i + 1], d[i + 2], d[i + 3]]; return best; });
    });
    ok(edges.every((e) => e[0] < 90 && e[1] < 90 && e[2] < 90 && e[3] > 200), 'three dark lines join the primaries (the darkest pixel near each edge midpoint)', edges);
    await page.screenshot({ path: SHOTS + '/wheel.png', fullPage: true });
  }

  section('the inputs do not move while working, the wheel has no title');
  {
    ok(!(await ev(() => !!document.querySelector('#wheelFig h2, #wheelFig figcaption:not([hidden])'))), 'no title and no description on the wheel');
    const idle = await box('#controls'), wheelIdle = await box('#wheelFig'), colsIdle = await box('#colors'), btIdle = await box('#applyBtn');
    // freeze the work half way with a long status text and a full progress bar, and look at the layout
    await ev(() => { const p = document.getElementById('progress'); p.hidden = false; p.value = 0.5; document.getElementById('status').textContent = 'Preparing the paints... 50% and then some very long text that could easily make a row wider than the column it lives in'; });
    const busy = await box('#controls'), wheelBusy = await box('#wheelFig'), pr = await box('#progress'), bt = await box('#applyBtn'), colsBusy = await box('#colors');
    ok(Math.abs(busy.width - idle.width) < 1 && Math.abs(wheelBusy.left - wheelIdle.left) < 1 && Math.abs(colsBusy.width - colsIdle.width) < 1 && Math.abs(wheelBusy.top - wheelIdle.top) < 1, 'the controls keep their width and the paints, picker and wheel stay put while the progress bar shows', [idle.width, busy.width, wheelIdle.left, wheelBusy.left]);
    ok(pr.top >= bt.bottom - 1 && pr.left >= busy.left - 1 && pr.left + pr.width <= busy.left + busy.width + 1 && pr.width > 150 && Math.abs(bt.top - btIdle.top) < 1, 'the progress bar sits under the button row, inside the controls, and the button does not move', [pr, bt, busy]);
    await ev(() => { document.getElementById('progress').hidden = true; document.getElementById('status').textContent = ''; });
  }

  section('results describe the applied selection; cache');
  {
    const snap = () => ev(() => ({ wheel: document.getElementById('wheelCanvas').toDataURL(), stats: document.getElementById('stats').textContent, out: document.getElementById('outCanvas').toDataURL(), applied: JSON.stringify(PM.gf.ui.state.applied) }));
    await ev(() => { window.__draws = 0; const d = PM.gf.wheel.draw; PM.gf.wheel.draw = function () { window.__draws++; return d.apply(this, arguments); }; });
    const before = await snap();
    await ev(() => { const s = document.querySelectorAll('#slots select'); s[2].value = 'Cerulean Blue Hue'; s[2].dispatchEvent(new Event('change')); { const b = document.getElementById('blackSel'); b.value = 'none'; b.dispatchEvent(new Event('change')); } });
    const after = await snap();
    ok(before.wheel !== after.wheel && (await ev(() => window.__draws)) === 1, 'a menu change redraws the wheel at once (one redraw), without Apply');
    ok(before.stats === after.stats && before.out === after.out && before.applied === after.applied && (await visible('#results')), 'while the images and stats keep describing the applied selection');
    const live = await ev(() => { const st = PM.gf.ui.state, L = st.wheel.canvasInfo, ctx = document.getElementById('wheelCanvas').getContext('2d'), p = L.positions[2], d = ctx.getImageData(Math.round(p[0] * L.dpr), Math.round(p[1] * L.dpr), 1, 1).data; return { names: st.wheel.points.map((q) => q.name), dot: [d[0], d[1], d[2]] }; });
    ok(live.names[2] === 'Cerulean Blue Hue' && live.dot.join() === '0,171,231', 'the third dot is now the cerulean, in its own colour', live);
    const swap = await ev(() => PM.gf.ui.state.wheel.others.map((q) => q.name));
    ok(swap.length === 3 && swap.indexOf('Ultramarine') >= 0 && swap.indexOf('Cerulean Blue Hue') < 0, 'the colour that was swapped out is now shown unselected, the new one is not', swap);
    // apply the new selection: four paints, a rebuild
    const t1 = Date.now(); await click(); await waitDone(); const rebuildMs = Date.now() - t1;
    const r = await ev(() => ({ n: PM.gf.ui.state.gamut.mixer.n, cached: PM.gf.ui.state.gamut.cached, applied: PM.gf.ui.state.applied, wheel: document.getElementById('wheelCanvas').toDataURL(), names: PM.gf.ui.state.wheel.points.map((p) => p.name) }));
    ok(r.n === 4 && r.cached === false && r.names[2] === 'Cerulean Blue Hue' && (await ev(() => window.__draws)) === 1, 'a changed selection rebuilds (four paints without black); Apply does not redraw the wheel, it already showed the selection', [r.n, r.cached, r.names[2]]);
    ok(JSON.stringify(r.applied.black) === 'false', 'the black box is part of the applied selection');
    // same selection again: cached, much faster
    const t2 = Date.now(); await click(); await waitDone(); const cachedMs = Date.now() - t2;
    ok(await ev(() => PM.gf.ui.state.gamut.cached === true), 'the same paints again: the cached table is used');
    ok(cachedMs < rebuildMs * 0.6, 'and it is faster (' + cachedMs + ' ms vs ' + rebuildMs + ' ms)', [cachedMs, rebuildMs]);
    // black back on, original selection: five paints (cached from the first run, as the cache keeps three tables)
    await ev(() => { const s = document.querySelectorAll('#slots select'); s[2].value = 'Ultramarine'; s[2].dispatchEvent(new Event('change')); const b = document.getElementById('blackSel'); b.value = 'include'; b.dispatchEvent(new Event('change')); });
    await click(); await waitDone();
    ok(await ev(() => PM.gf.ui.state.gamut.mixer.n === 5 && PM.gf.ui.state.gamut.cached === true), 'switching back finds the first table still cached');
    ok(errors.length === 0, 'no errors so far', errors);
  }

  section('live wheel: duplicates and speed');
  {
    await ev(() => { const s = document.querySelectorAll('#slots select'); s[1].value = 'Cadmium Red Pale Hue'; s[1].dispatchEvent(new Event('change')); });
    ok((await visible('#wheelInfo')) && /cover no area/.test(await ev(() => document.getElementById('wheelInfo').textContent)), 'the same colour twice: the wheel says the triangle covers no area, immediately');
    ok(await ev(() => { const n = PM.gf.ui.state.wheel.others.length; return n === 4; }), 'with two menus on the same colour four colours are unselected', await ev(() => PM.gf.ui.state.wheel.others.length));
    await ev(() => { const s = document.querySelectorAll('#slots select'); s[1].value = 'Hansa Yellow'; s[1].dispatchEvent(new Event('change')); });
    ok(!(await visible('#wheelInfo')), 'and the warning goes away when the colours differ again');
    const ms = await ev(() => { const s = document.querySelectorAll('#slots select'), names = Array.from(s[0].options).map((o) => o.value), t0 = performance.now(); for (let i = 0; i < 30; i++) { s[0].value = names[i % names.length]; s[0].dispatchEvent(new Event('change')); } const t = (performance.now() - t0) / 30; s[0].value = 'Cadmium Red Pale Hue'; s[0].dispatchEvent(new Event('change')); return t; });
    ok(ms < 40, 'a redraw takes a few milliseconds (average ' + ms.toFixed(1) + ' ms over 30 menu changes)', ms);
  }

  section('brightness menu');
  {
    const opts = await ev(() => Array.from(document.querySelectorAll('#toneSel option')).map((o) => [o.value, o.textContent]));
    ok(opts.map((o) => o[0]).join() === 'stretch,chromatic' && opts.map((o) => o[1]).join('|') === "Kubelka–Munk mixing LUT|linear mixing & chromatic match", 'the menu offers the Kubelka–Munk table entry and the linear-mixing chromatic entry, one choice', opts);
    ok(await ev(() => document.getElementById('toneSel').value === 'stretch' && document.getElementById('toneSel').tagName === 'SELECT'), 'a drop-down, defaulting to the Kubelka–Munk entry');
    const [sel, col, lab] = await Promise.all(['#toneSel', '#controls', '#blackRow'].map(box));
    ok(sel.left + sel.width <= col.left + col.width + 1 && sel.left >= lab.left + lab.width - 1 && sel.top < lab.bottom && sel.bottom > lab.top && sel.bottom <= (await box('#pickBtn')).top, 'it sits right of the black paint row (level with it), above the image row', [sel, lab, col]);
    ok(await ev(() => { const o = PM.gf.ui.state.options; return o.match === 'clip' && !('tone' in o); }), 'the applied options record the plain match (there is no brightness-mode option any more)');
    ok(/Brightness/.test(await ev(() => document.getElementById('stats').textContent)), 'the stats line says what the brightness fit did');
    // a grey ramp through a light trio without black: the shadows collapse unless the fit is on
    const ramp = writePng(path.join(TMP, 'ramp.png'), 256, 8, (x) => [x, x, x]);
    await upload(ramp);
    await ev(() => { const s = document.querySelectorAll('#slots select'); ['Alizarin Crimson Hue', 'Lemon Yellow Hue', 'Cerulean Blue Hue'].forEach((v, i) => { s[i].value = v; s[i].dispatchEvent(new Event('change')); }); const b = document.getElementById('blackSel'); b.value = 'none'; b.dispatchEvent(new Event('change')); });
    await click(); await waitDone();
    const r = await ev(async () => {
      const st = PM.gf.ui.state;
      const stat = (d) => { const m = {}; let best = 0; for (let i = 0; i < 256; i++) { const k = Array.from(d.slice(4 * i, 4 * i + 3)).join(); m[k] = (m[k] || 0) + 1; best = Math.max(best, m[k]); } return { plateau: best / 256, dark: new Set(Array.from({ length: 26 }, (_, i) => Array.from(d.slice(4 * i, 4 * i + 3)).join())).size }; };
      const plain = await PM.gf.engine.filter(st.gamut, st.image, { curve: PM.gf.tone.identityCurve() });
      return { fit: stat(st.output.data), plain: stat(plain.data), text: document.getElementById('stats').textContent, fitData: Array.from(st.output.data), plainData: Array.from(plain.data), identity: st.output.tone.identity };
    });
    ok(r.plain.plateau > 0.25 && r.fit.plateau < 0.07, 'a third of the ramp collapses to one colour without the fit, far less with it', [r.plain.plateau, r.fit.plateau]);
    ok(r.plain.dark <= 2 && r.fit.dark >= 4, 'the darkest tenth of the ramp keeps several colours with the fit', [r.plain.dark, r.fit.dark]);
    ok(r.fitData.join() !== r.plainData.join() && !r.identity && /Brightness fitted/.test(r.text), 'the page output is the fitted one (it differs from the plain nearest-colour filter) and says so', r.text);
    ok(/differ visibly from the original/.test(r.text) && !/cannot mix/.test(r.text), 'the stats are worded against the original, no claim about mixability', r.text);
    await ev(() => { const s = document.querySelectorAll('#slots select'); ['Cadmium Red Pale Hue', 'Hansa Yellow', 'Ultramarine'].forEach((v, i) => { s[i].value = v; s[i].dispatchEvent(new Event('change')); }); const b = document.getElementById('blackSel'); b.value = 'include'; b.dispatchEvent(new Event('change')); });
    ok(errors.length === 0, 'no errors', errors);
  }

  section('chromatic matching (in the same menu): linear mixing, no gamut table');
  {
    const pick = (v) => ev((m) => { const t = document.getElementById('toneSel'); t.value = m; t.dispatchEvent(new Event('change')); return t.value; }, v);
    const setStrength = (x) => ev((v) => { const e = document.getElementById('strengthRange'); e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); return document.getElementById('strengthVal').textContent; }, x);
    const sl = () => ev(() => { const r = document.getElementById('strengthRange'), o = document.getElementById('chromaOpts'), row = document.getElementById('strengthRow'); return { value: r.value, step: r.step, min: r.min, max: r.max, label: document.getElementById('strengthVal').textContent, disabled: r.disabled, dim: row.classList.contains('disabled'), opacity: Number(getComputedStyle(row).opacity), optsHidden: o.hidden, optsShown: o.getClientRects().length > 0, clusters: document.getElementById('clusterCount').value, fitBox: !!document.getElementById('fitBrightness'), title: row.title }; });
    const colW = (await box('#controls')).width, selBox0 = await box('#toneSel');
    const s0 = await sl();
    ok(s0.disabled && s0.dim && s0.opacity < 0.6 && s0.optsHidden && !s0.optsShown && s0.value === '53' && s0.label === '5.3', 'while the full-range entry is chosen the strength slider (0-10, 5.3) is dimmed and disabled and the other settings are hidden', s0);
    ok(!s0.fitBox, 'there is no "fit brightness" option');
    const selBoxBefore = await box('#toneSel'), rowBefore = await box('#strengthRow'), pickBefore = await box('#pickBtn');
    ok(rowBefore.top >= selBoxBefore.bottom - 1 && rowBefore.left >= selBoxBefore.left - 1 && rowBefore.left + rowBefore.width <= selBoxBefore.left + selBoxBefore.width + 1 && rowBefore.bottom <= pickBefore.top + 1, 'the slider sits under the menu, inside its width, above the image row', [selBoxBefore, rowBefore]);
    await pick('chromatic');
    const s1 = await sl();
    ok(!s1.disabled && !s1.dim && s1.value === '53' && s1.label === '5.3' && s1.step === '1' && s1.min === '0' && s1.max === '100' && !s1.optsHidden && s1.optsShown && s1.clusters === '4', 'choosing it: the slider reads 0-10 (5.3), and the settings appear: 4 clusters and the hue cap', s1);
    ok(/chromatic differences/.test(s1.title), 'the slider\'s tooltip describes this entry', s1.title);
    ok((await setStrength(30)) === '3.0' && (await setStrength(53)) === '5.3', 'moving the slider shows tenths');
    // apply: weak blue sky, yellow and red discs, default presets
    await upload(path.join(TMP, 'sky-discs.png'));
    await ev(() => { const s = document.querySelectorAll('#slots select'); ['Cadmium Red Pale Hue', 'Hansa Yellow', 'Ultramarine'].forEach((v, i) => { s[i].value = v; s[i].dispatchEvent(new Event('change')); }); const b = document.getElementById('blackSel'); b.value = 'include'; b.dispatchEvent(new Event('change')); });
    await click(); await waitDone();
    const r = await ev(() => {
      const st = PM.gf.ui.state, d = st.output.data, C = PM.color;
      const rgb = (c) => C.hexToRgb(c.hex);
      return PM.gf.sources.get('presets').resolve(PM.gf.ui.selection()).then((res) => {
        const pts = res.primaries.concat([res.white], res.black ? [res.black] : []).map((c) => PM.gf.chroma.toOpponent(...rgb(c))), proj = PM.gf.chroma.projector(pts);
        let worst = 0;
        for (let i = 0; i < d.length; i += 4) { const p = proj(...PM.gf.chroma.toOpponent(d[i], d[i + 1], d[i + 2])), back = [p[0] + 1.375 * p[1] + 0.5 * p[2], p[0] - 0.625 * p[1] + 0.5 * p[2], p[0] - 0.125 * p[1] - 1.5 * p[2]]; worst = Math.max(worst, Math.abs(back[0] - d[i]), Math.abs(back[1] - d[i + 1]), Math.abs(back[2] - d[i + 2])); }
        return { options: st.options, gamut: st.gamut, mode: st.output.match.mode, clusters: st.output.match.params.clusters, text: document.getElementById('stats').textContent, worst, data: Array.from(d), w: st.output.width };
      });
    });
    ok(r.options.match === 'chromatic' && r.options.strength === 5.3 && r.options.clusters === 4 && r.options.hueCap === 45 && r.mode === 'chromatic' && r.gamut === null, 'the applied options record the settings; no gamut table was built', r.options);
    ok(/Chromatic matching: \d colour clusters at strength 5.3/.test(r.text) && r.clusters <= 4 && !/Brightness/.test(r.text), 'the stats line says what was done (the test picture has only three distinct colours, so three clusters are used)', r.text);
    ok(r.worst <= 1.5, 'every output colour is within 1.5 levels of the hull of the paints, white and black (worst ' + r.worst.toFixed(2) + ')', r.worst);
    ok(r.w === 200 && (await visible('#outCanvas')), 'the result is shown');
    const [colW1, selBox1] = [(await box('#controls')).width, await box('#toneSel')];
    ok(Math.abs(colW1 - colW) < 1 && Math.abs(selBox1.width - selBox0.width) < 1 && Math.abs(selBox1.left - selBox0.left) < 1, 'the extra settings do not change the width of the controls or the menu', [colW, colW1]);
    // strength 0: each pixel to the nearest mixture only
    await setStrength(0); await click(); await waitDone();
    const z = await ev(() => ({ identity: PM.gf.ui.state.output.match.identity, text: document.getElementById('stats').textContent, strength: PM.gf.ui.state.options.strength, data: Array.from(PM.gf.ui.state.output.data) }));
    ok(z.strength === 0 && z.identity && /strength 0/.test(z.text) && z.data.join() !== r.data.join(), 'strength 0 is the plain nearest mixture and differs from 5.3', z.text);
    // the other settings are passed on
    await setStrength(30);
    await ev(() => { const c = document.getElementById('clusterCount'); c.value = '8'; c.dispatchEvent(new Event('input', { bubbles: true })); });
    await click(); await waitDone();
    const y = await ev(() => ({ o: PM.gf.ui.state.options, text: document.getElementById('stats').textContent }));
    ok(y.o.strength === 3 && y.o.clusters === 8 && /colour clusters at strength 3/.test(y.text) && /capped at 45 degrees/.test(y.text), 'cluster count, hue cap and strength are passed on and named', y);
    await ev(() => { document.getElementById('clusterCount').value = '999'; });
    await click(); await waitDone();
    ok((await ev(() => PM.gf.ui.state.options.clusters)) === 64, 'a cluster count of 999 becomes 64');
    // back to the full-range entry: slider disabled, settings hidden, the plain match runs again
    await pick('stretch');
    const s3 = await sl();
    ok(s3.disabled && s3.optsHidden, 'the full-range entry disables the slider and hides the extra settings');
    await click(); await waitDone();
    ok(await ev(() => PM.gf.ui.state.options.match === 'clip' && PM.gf.ui.state.gamut !== null && !PM.gf.ui.state.output.match && !/Chromatic/.test(document.getElementById('stats').textContent)), 'it runs the plain closest-colour match again (a gamut table, no chromatic sentence)');
    await ev(() => { document.getElementById('clusterCount').value = '4'; const s = document.querySelectorAll('#slots select'); ['Cadmium Red Pale Hue', 'Hansa Yellow', 'Ultramarine'].forEach((v, i) => { s[i].value = v; s[i].dispatchEvent(new Event('change')); }); });
    ok(errors.length === 0, 'no errors', errors);
  }

  section('chromatic mode: the hue-cap setting, and live updates');
  {
    const pick = (v) => ev((m) => { const t = document.getElementById('toneSel'); t.value = m; t.dispatchEvent(new Event('change')); return t.value; }, v);
    const set = (id, v, evName) => ev((i, x, e) => { const el = document.getElementById(i); if (el.type === 'checkbox') el.checked = !!x; else el.value = String(x); el.dispatchEvent(new Event(e || 'input', { bubbles: true })); }, id, v, evName);
    const slot = (i, name) => ev((k, n) => { const e = document.querySelectorAll('#slots select')[k]; e.value = n; e.dispatchEvent(new Event('change')); }, i, name);
    const settle = () => page.waitForFunction(() => !PM.gf.ui.state.busy && !PM.gf.ui.state.livePending, { timeout: 30000 });
    const snap = () => ev(() => { const st = PM.gf.ui.state; return { data: Array.from(st.output.data).join(), options: st.options, applied: st.applied, mode: st.output.match && st.output.match.mode, text: document.getElementById('stats').textContent, msg: document.getElementById('message').hidden ? '' : document.getElementById('message').textContent }; });
    // a picture with many colours (a saturated hue / saturation sweep) and a dark strip, so that every setting has something to act on
    const rich = writePng(path.join(TMP, 'rich.png'), 120, 80, (x, y) => (y >= 70 ? [10 + x / 2, 12 + x / 3, 14 + x / 4] : picture(120, 70)(x, y)));
    await upload(rich);
    await ev(() => { document.getElementById('clusterCount').value = '4'; });
    await click(); await waitDone(); // a first Apply, in the table entry (the section starts there)
    // the two new settings
    const vis = (id) => ev((i) => document.getElementById(i).getClientRects().length > 0, id);
    ok(!(await vis('hueCap')) && !(await vis('clusterCount')), 'the cluster and hue-cap settings are hidden while the other entry is chosen');
    await pick('chromatic');
    ok((await vis('clusterCount')) && (await vis('hueCap')) && (await ev(() => document.getElementById('clusterCount').value + '/' + document.getElementById('hueCap').value)) === '4/45', 'chromatic entry: they appear, 4 clusters and a hue cap of 45 degrees');
    ok(await ev(() => { const c = document.getElementById('clusterCount').getBoundingClientRect(), h = document.getElementById('hueCap').getBoundingClientRect(); return Math.abs((c.top + c.bottom) / 2 - (h.top + h.bottom) / 2) < 4 && h.left > c.right; }), 'the hue cap sits to the right of the cluster count, on the same line');
    ok(await ev(() => !document.getElementById('protectHues') && !document.getElementById('lightnessWeight')), 'there are no "protect hues" or lightness settings any more');
    await settle(); // choosing the entry with a picture already applied computes it at once
    // the earlier section ended with a plain (table) Apply: a picture is applied, so choosing chromatic computed it without a click
    let a = await snap();
    ok(a.mode === 'chromatic' && a.options.match === 'chromatic' && a.options.hueCap === 45 && /capped at 45 degrees/.test(a.text), 'switching to the chromatic entry computed and drew it with no click on Apply; the settings are recorded and named', a.options);
    // changes of colour, black and settings are computed and drawn at once
    const hist = [a.data];
    const changed = async (what, fn) => { await fn(); await settle(); const b = await snap(); ok(b.data !== hist[hist.length - 1] && b.mode === 'chromatic', what + ': the output is recomputed and redrawn without Apply'); hist.push(b.data); return b; };
    let b = await changed('a primary is changed in its menu', () => slot(0, 'Cerulean Blue Hue'));
    ok(b.applied.primaries[0] === 'Cerulean Blue Hue', 'and the applied selection records it', b.applied.primaries);
    b = await changed('the black paint is switched off', () => ev(() => { const x = document.getElementById('blackSel'); x.value = 'none'; x.dispatchEvent(new Event('change')); }));
    ok(b.applied.black === false, 'and the selection says no black');
    b = await changed('the strength slider moves', () => set('strengthRange', 20));
    ok(b.options.strength === 2, 'strength recorded (2.0)', b.options);
    b = await changed('the cluster count changes', () => set('clusterCount', 9));
    ok(b.options.clusters === 9, 'clusters recorded');
    b = await changed('the hue cap changes', () => set('hueCap', 20));
    ok(b.options.hueCap === 20 && /capped at 20 degrees/.test(b.text), 'hue cap recorded and named');
    // typing a number into an R G B field of a primary works the same way
    b = await changed('an R G B field is typed into', () => ev(() => { const e = document.querySelectorAll('#slots .slot')[1].querySelector('.rgb-r'); e.focus(); e.select(); }).then(() => page.keyboard.type('90')).then(() => page.keyboard.press('Tab')));
    ok(/^\(\d+, \d+, \d+\)$/.test(await ev(() => document.querySelectorAll('#slots .slot select')[1].selectedIndex === -1 ? document.querySelectorAll('#slots .slot .custom-text')[1].textContent : '')), 'the colour became a custom one');
    // results stay on screen, Apply stays usable, the download link follows
    ok(await ev(() => !document.getElementById('results').hidden && !document.getElementById('applyBtn').disabled && document.getElementById('progress').hidden), 'the results stay visible, Apply stays enabled, no progress bar for a live update');
    await page.waitForFunction(() => document.getElementById('download').hasAttribute('href'), { timeout: 5000 });
    ok(await ev(() => document.getElementById('download').hasAttribute('href')), 'the PNG link is refreshed after a pause');
    // changes that arrive together are coalesced: five changes in one tick compute once or twice, and the last one wins
    await ev(() => { window.__calls = 0; const f = (window.__origFilterChroma = PM.gf.engine.filterChroma); PM.gf.engine.filterChroma = function () { window.__calls++; return f.apply(this, arguments); }; });
    await ev(() => { for (const v of [11, 12, 13, 14, 15]) { const e = document.getElementById('clusterCount'); e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); } });
    await settle();
    const co = await ev(() => ({ calls: window.__calls, clusters: PM.gf.ui.state.options.clusters }));
    ok(co.calls <= 2 && co.clusters === 15, 'five quick changes: ' + co.calls + ' computation(s), and the last value (15) is what is shown', co);
    // an invalid selection is reported and the previous picture stays; fixing it clears the message
    const before = await snap();
    await slot(1, await ev(() => document.querySelectorAll('#slots select')[0].value)); // the same colour twice
    await settle();
    const dup = await snap();
    ok(/different colours|chosen twice/i.test(dup.msg) && dup.data === before.data, 'a colour chosen twice: the message is shown, the previous output stays', dup.msg);
    await slot(1, 'Alizarin Crimson Hue'); await settle();
    const fixed = await snap();
    ok(fixed.msg === '' && fixed.data !== before.data && fixed.mode === 'chromatic', 'choosing a different colour clears the message and updates the picture', fixed.msg);
    await ev(() => { PM.gf.engine.filterChroma = window.__origFilterChroma; }); // take the call counter off again
    // the table entry is NOT live: its gamut table takes seconds, so it waits for Apply
    await pick('stretch'); await settle();
    const kBefore = await snap();
    await slot(2, 'Ultramarine'); await new Promise((r) => setTimeout(r, 400));
    const kAfter = await snap();
    ok(kAfter.data === kBefore.data && !(await ev(() => PM.gf.ui.state.livePending)), 'the table entry does not recompute by itself when a colour changes');
    // a fresh page: nothing is computed before the first Apply, and Apply without a picture still says so
    const p2 = await browser.newPage(); await p2.setViewport({ width: 1100, height: 900 });
    await p2.goto(url);
    await p2.evaluate(() => { const t = document.getElementById('toneSel'); t.value = 'chromatic'; t.dispatchEvent(new Event('change')); const s = document.querySelectorAll('#slots select')[0]; s.value = 'Cerulean Blue Hue'; s.dispatchEvent(new Event('change')); const r = document.getElementById('strengthRange'); r.value = '30'; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await new Promise((r) => setTimeout(r, 300));
    const fresh = await p2.evaluate(() => ({ out: !!PM.gf.ui.state.output, pending: PM.gf.ui.state.livePending, msg: document.getElementById('message').hidden ? '' : document.getElementById('message').textContent, results: document.getElementById('results').hidden }));
    ok(!fresh.out && !fresh.pending && fresh.msg === '' && fresh.results, 'before the first Apply a change computes nothing and shows no message', fresh);
    await p2.evaluate(() => document.getElementById('applyBtn').click());
    ok((await p2.evaluate(() => document.getElementById('message').textContent)) === 'Choose an image file first.', 'Apply without a picture still shows "Choose an image file first."');
    await p2.close();
    // put the page back for the following sections
    await ev(() => { const s = document.querySelectorAll('#slots select'); ['Cadmium Red Pale Hue', 'Hansa Yellow', 'Ultramarine'].forEach((v, i) => { s[i].value = v; s[i].dispatchEvent(new Event('change')); }); const b2 = document.getElementById('blackSel'); b2.value = 'include'; b2.dispatchEvent(new Event('change')); document.getElementById('clusterCount').value = '4'; document.getElementById('hueCap').value = '45'; document.getElementById('strengthRange').value = '53'; });
    await ev(() => { document.querySelectorAll('#slots .slot')[0].querySelector('select').dispatchEvent(new FocusEvent('focusin', { bubbles: true })); }); // the first primary is the active one again
    ok(errors.length === 0, 'no errors', errors);
  }

  section('R G B fields, colour picker and menus: three ways to set a primary, linked');
  {
    const row = (k) => ev((i) => { const sl = document.querySelectorAll('#slots .slot')[i], sel = sl.querySelector('select'), ov = sl.querySelector('.custom-text'); return { rgb: ['r', 'g', 'b'].map((c) => sl.querySelector('.rgb-' + c).value), idx: sel.selectedIndex, value: sel.value, n: sel.options.length, overlay: ov.hidden ? null : ov.textContent, swatch: getComputedStyle(sl.querySelector('.swatch')).backgroundColor, pick: PM.gf.ui.selection().primaries[i], active: sl.classList.contains('active') }; }, k);
    const pk = () => ev(() => { const sv = document.querySelector('.pk-sv'), h = document.querySelector('.pk-sv-h'), hh = document.querySelector('.pk-hue-h'), hue = document.querySelector('.pk-hue'), a = sv.getBoundingClientRect(), b = hue.getBoundingClientRect(); return { s: parseFloat(h.style.left), v: 100 - parseFloat(h.style.top), h: (parseFloat(hh.style.top) / 100) * 360, sv: { l: a.left, t: a.top, w: a.width, ht: a.height }, hue: { l: b.left, t: b.top, w: b.width, ht: b.height } }; });
    const hsbOf = (rgb) => ev((r) => PM.color.rgbToHsb(r), rgb);
    const rgbOfHsb = (hsb) => ev((x) => PM.color.hsbToRgb(x).map(Math.round), hsb);
    const near2 = (a, b, t) => Math.abs(a - b) <= t;
    const field = (k, ch) => `#slots .slot:nth-child(${k + 1}) .rgb-${ch}`;
    // (a triple click does not select the text of a number field in Chrome, so the text is selected by script after the real click)
    const typeInto = async (k, ch, text) => { await page.click(field(k, ch)); await page.$eval(field(k, ch), (el) => el.select()); await page.keyboard.type(text); };

    // the fields
    const f0 = await Promise.all([0, 1, 2].map(row));
    ok(f0.map((r) => r.rgb.join(',')).join('|') === '200,38,19|252,211,0|25,0,89' && f0.every((r) => r.overlay === null && r.idx >= 0), 'each primary shows its R, G, B (0-255) beside its menu', f0.map((r) => r.rgb));
    const attrs = await ev(() => Array.from(document.querySelectorAll('#slots .rgb input')).map((i) => [i.type, i.min, i.max, i.step]));
    ok(attrs.length === 9 && attrs.every((a) => a.join() === 'number,0,255,1'), 'three integer fields per primary, 0 to 255', attrs[0]);
    ok((await ev(() => document.querySelectorAll('#slots .bright').length)) === 0 && (await ev(() => !!document.getElementById('blackBright'))), 'the primaries have no brightness slider any more; the black paint keeps its own');
    // the active primary and the picker
    ok(f0[0].active && !f0[1].active && !f0[2].active && (await ev(() => document.querySelectorAll('#slots .slot.active').length)) === 1, 'the first primary starts as the active one (outlined)');
    let p0 = await pk(), h0 = await hsbOf([200, 38, 19]);
    ok(near2(p0.s, h0[1], 0.6) && near2(p0.v, h0[2], 0.6) && near2(p0.h, h0[0], 1), 'the picker shows the active primary\'s colour: its square at saturation / brightness, its strip at the hue', [p0, h0]);
    ok(p0.sv.w === 200 && p0.sv.ht === 200 && p0.hue.ht === 200 && p0.hue.l > p0.sv.l + p0.sv.w && p0.hue.w < 40, 'a square with the hue strip on its right (Photoshop style)', [p0.sv, p0.hue]);
    // pressing another row makes it the one the picker edits
    await page.click('#slots .slot:nth-child(3) .swatch');
    p0 = await pk(); h0 = await hsbOf([25, 0, 89]);
    ok((await row(2)).active && !(await row(0)).active && near2(p0.s, h0[1], 0.6) && near2(p0.v, h0[2], 0.6) && near2(p0.h, h0[0], 1), 'pressing the third row outlines it and the picker now shows its colour', [p0, h0]);
    // a menu change on a row that is not active does not move the picker
    await page.select('#slots .slot:nth-child(2) select', 'Lemon Yellow Hue');
    const pAfter = await pk(), r1 = await row(1);
    ok(r1.rgb.join() === '255,245,115' && r1.swatch === 'rgb(255, 245, 115)' && near2(pAfter.h, p0.h, 0.01) && (await row(2)).active, 'choosing a preset in another row fills its fields and swatch, and leaves the picker alone', [r1, pAfter]);
    await page.select('#slots .slot:nth-child(2) select', 'Hansa Yellow');

    // typing numbers (row 2 becomes the active one by the press)
    await ev(() => { window.__d = 0; const d = PM.gf.wheel.draw; PM.gf.wheel.draw = function () { window.__d++; return d.apply(this, arguments); }; });
    await typeInto(1, 'g', '77');
    let r = await row(1);
    ok(r.rgb.join() === '252,77,0' && r.idx === -1 && r.overlay === '(252, 77, 0)' && r.swatch === 'rgb(252, 77, 0)' && typeof r.pick === 'object' && r.pick.hex === '#FC4D00' && r.n === 6 && r.active, 'typing 77 in G: the colour is custom: the menu shows (252, 77, 0) with nothing selected (still six entries), the swatch follows, the row is active', r);
    ok((await ev(() => window.__d)) >= 1 && (await ev(() => PM.gf.ui.state.wheel.canvasInfo.labels.map((l) => l.name).indexOf('Custom (252, 77, 0)'))) >= 0, 'the wheel is redrawn and names the new colour');
    let pp = await pk(), hh = await hsbOf([252, 77, 0]);
    ok(near2(pp.s, hh[1], 0.6) && near2(pp.v, hh[2], 0.6) && near2(pp.h, hh[0], 1), 'and the picker moved to it', [pp, hh]);
    await typeInto(1, 'g', '1'); const t1 = (await row(1)).rgb.join();
    await typeInto(1, 'g', '128'); const t3 = await row(1);
    ok(t1 === '252,1,0' && t3.rgb.join() === '252,128,0' && t3.pick.hex === '#FC8000', 'a number is taken as it is typed (1, then 128)', [t1, t3.rgb]);
    await typeInto(1, 'b', '300');
    let rc = await row(1);
    ok(rc.rgb[2] === '255' && rc.pick.hex === '#FC80FF', 'a number above 255 becomes 255', rc.rgb);
    await typeInto(1, 'b', '-5');
    rc = await row(1);
    ok(rc.rgb[2] === '0' && rc.pick.hex === '#FC8000', 'a negative number becomes 0', rc.rgb);
    await typeInto(1, 'r', '12.7');
    rc = await row(1);
    ok(Number.isInteger(Number(rc.rgb[0])) && rc.rgb[0] === '12', 'only whole numbers count (12.7 is taken as 12)', rc.rgb);
    await page.click(field(1, 'r')); await page.$eval(field(1, 'r'), (el) => el.select()); await page.keyboard.press('Backspace');
    const emptyNow = await row(1);
    ok(emptyNow.rgb[0] === '' && emptyNow.pick.hex === '#0C8000', 'an emptied field changes nothing while it is empty', emptyNow);
    await page.keyboard.press('Tab');
    ok((await row(1)).rgb[0] === '12', 'and gets the colour\'s number back when it is left');

    // the picker: square, strip, keys; the colour is custom, fields and menu follow
    await typeInto(1, 'r', '252'); await typeInto(1, 'g', '77'); await typeInto(1, 'b', '0');
    let g = await pk();
    await page.mouse.click(g.sv.l + g.sv.w * 0.25, g.sv.t + g.sv.ht * 0.4);
    pp = await pk(); r = await row(1);
    const want1 = await rgbOfHsb([pp.h, 25, 60]);
    ok(near2(pp.s, 25, 0.6) && near2(pp.v, 60, 0.6) && r.rgb.join() === want1.join() && r.idx === -1 && r.overlay === '(' + want1.join(', ') + ')' && r.swatch === 'rgb(' + want1.join(', ') + ')', 'a click in the square sets saturation 25 / brightness 60 of the current hue: the fields, the menu text and the swatch follow', [pp, r, want1]);
    await page.mouse.click(g.hue.l + g.hue.w / 2, g.hue.t + g.hue.ht * 0.5);
    pp = await pk(); r = await row(1);
    const want2 = await rgbOfHsb([180, 25, 60]);
    ok(near2(pp.h, 180, 1) && near2(pp.s, 25, 0.6) && r.rgb.join() === want2.join(), 'a click half way down the hue strip gives hue 180 with the same saturation and brightness', [pp, r, want2]);
    await page.mouse.move(g.sv.l + g.sv.w * 0.6, g.sv.t + g.sv.ht * 0.5); await page.mouse.down(); await page.mouse.move(g.sv.l + g.sv.w * 0.5, g.sv.t + g.sv.ht * 1.4, { steps: 5 }); await page.mouse.up();
    pp = await pk(); r = await row(1);
    ok(r.rgb.join() === '0,0,0' && near2(pp.v, 0, 0.01) && near2(pp.h, 180, 1), 'dragging below the square gives black, and the hue handle stays where it was', [pp, r.rgb]);
    await page.mouse.click(g.sv.l + g.sv.w * 0.5, g.sv.t + g.sv.ht * 0.5);
    r = await row(1); const want3 = await rgbOfHsb([180, 50, 50]);
    ok(r.rgb.join() === want3.join(), 'and coming back up gives the colour of that hue again, not a grey', [r.rgb, want3]);
    await page.focus('.pk-sv'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
    ok(near2((await pk()).s, 52, 0.6), 'arrow keys on the square change the saturation by 1 each', (await pk()).s);
    await page.focus('.pk-hue'); await page.keyboard.press('ArrowDown');
    ok(near2((await pk()).h, 181, 0.6), 'and on the strip the hue', (await pk()).h);

    // a menu choice on the active row moves the picker and drops the custom colour; the same entry it came from works too
    await page.select('#slots .slot:nth-child(2) select', 'Hansa Yellow');
    r = await row(1); pp = await pk(); const hHansa = await hsbOf([252, 211, 0]);
    ok(r.overlay === null && r.value === 'Hansa Yellow' && r.rgb.join() === '252,211,0' && typeof r.pick === 'string' && near2(pp.h, hHansa[0], 1) && near2(pp.s, hHansa[1], 0.6), 'choosing a preset (the one the row started on) works: the fields and the picker show it again', [r, pp]);

    // the colour wheel: its colouring is fixed, and its selected dots can be dragged anywhere
    const wheelState = () => ev(() => { const st = PM.gf.ui.state.wheel, c = document.getElementById('wheelCanvas'), rc = c.getBoundingClientRect(), L = st.canvasInfo; return { left: rc.left, top: rc.top, scale: rc.width / L.width, pos: L.positions, opos: L.otherPositions, cx: L.cx, cy: L.cy, R: L.R, pts: st.points.map((q) => [q.x, q.y]), dpr: L.dpr }; });
    const client = (ws, x, y) => [ws.left + (ws.cx + x * ws.R) * ws.scale, ws.top + (ws.cy - y * ws.R) * ws.scale]; // a point of the unit disc -> page coordinates
    const clientOfDot = (ws, i) => [ws.left + ws.pos[i][0] * ws.scale, ws.top + ws.pos[i][1] * ws.scale];
    const probe = []; for (let k = 0; k < 7; k++) for (const r of [0.45, 0.85]) probe.push([r * Math.sin(k * 0.9 + (r > 0.5 ? 0.4 : 0)), r * Math.cos(k * 0.9 + (r > 0.5 ? 0.4 : 0))]); // 14 places of the disc
    // the pixel at each probe place, or null where the (moving) triangle lights it or draws its edge: the dimming follows the triangle, the colouring under it must not change
    const discPixels = (ws) => ev(([pts, cx, cy, R, dpr]) => { const ctx = document.getElementById('wheelCanvas').getContext('2d'), st = PM.gf.ui.state.wheel, reg = st.region, P3 = st.points, segDist = (a, b, x, y) => { const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(a.x + t * dx - x, a.y + t * dy - y); }, nearEdge = (x, y) => [0, 1, 2].some((k) => segDist(P3[k], P3[(k + 1) % 3], x, y) < 0.07); return pts.map(([x, y]) => (reg.inside(x, y) || nearEdge(x, y) ? null : Array.from(ctx.getImageData(Math.round((cx + x * R) * dpr), Math.round((cy - y * R) * dpr), 1, 1).data).join())); }, [probe, ws.cx, ws.cy, ws.R, ws.dpr]);
    // names and lines move with the dots and may cover a probe place; the colouring is the same if nearly all places that can be compared are
    const sameDisc = (a, b) => { const both = a.map((v, i) => [v, b[i]]).filter(([x, y]) => x !== null && y !== null); return a.length === b.length && both.length >= 5 && both.filter(([x, y]) => x !== y).length <= 2; };

    await page.click('#slots .slot:nth-child(3) .swatch');
    let ws = await wheelState();
    const disc3 = await discPixels(ws);
    await page.click('#slots .slot:nth-child(2) .swatch');
    const ws2 = await wheelState(), disc2 = await discPixels(ws2);
    ok(sameDisc(disc2, disc3), 'the colouring of the disc does not depend on which primary is active', [disc2, disc3]);

    // hover and press: a selected dot is grabbable, nothing else is
    let dx = clientOfDot(ws2, 2);
    await page.mouse.move(dx[0] + 3, dx[1] + 2);
    const cur1 = await ev(() => document.getElementById('wheelCanvas').style.cursor + '|' + getComputedStyle(document.getElementById('wheelCanvas')).touchAction);
    const od = [ws2.left + ws2.opos[2][0] * ws2.scale, ws2.top + ws2.opos[2][1] * ws2.scale]; // an unselected colour's dot
    await page.mouse.move(od[0], od[1]);
    const cur2 = await ev(() => document.getElementById('wheelCanvas').style.cursor);
    ok(cur1 === 'grab|auto' && cur2 === '', 'over a selected dot the cursor is a hand; over an unselected dot or empty wheel it is not', [cur1, cur2]);
    const touchPrevented = (x, y) => ev(([cx0, cy0]) => { const c = document.getElementById('wheelCanvas'), t = new Touch({ identifier: 7, target: c, clientX: cx0, clientY: cy0 }), e = new TouchEvent('touchstart', { touches: [t], targetTouches: [t], changedTouches: [t], cancelable: true, bubbles: true }); c.dispatchEvent(e); return e.defaultPrevented; }, [x, y]);
    const onDot = clientOfDot(ws2, 2), offDot = client(ws2, -0.6, 0.3);
    ok((await touchPrevented(onDot[0] + 5, onDot[1])) === true && (await touchPrevented(offDot[0], offDot[1])) === false && (await touchPrevented(ws2.left + 4, ws2.top + 4)) === false, 'a finger landing on a dot does not scroll the page; one landing anywhere else on the canvas (empty disc, the margins) does, so scrolling past the wheel cannot pick a colour', [await touchPrevented(onDot[0] + 5, onDot[1]), await touchPrevented(offDot[0], offDot[1])]);
    const before = await Promise.all([0, 1, 2].map(row));
    await page.mouse.move(od[0], od[1]); await page.mouse.down(); await page.mouse.move(od[0] - 40, od[1] - 40, { steps: 4 }); await page.mouse.up();
    const [ex, ey] = client(ws2, 0.1, -0.7);
    await page.mouse.move(ex, ey); await page.mouse.down(); await page.mouse.move(ex + 20, ey + 10, { steps: 4 }); await page.mouse.up(); // empty wheel (no dot near)
    const same = await Promise.all([0, 1, 2].map(row));
    ok(same.every((x, i) => JSON.stringify(x.pick) === JSON.stringify(before[i].pick)), 'pressing an unselected dot or empty wheel changes nothing', same.map((x) => x.pick));

    // drag a dot (the third, not the active row now) to a place; the colour is the one the disc shows there and the dot sits under the pointer
    const discAt = (x, y) => ev(([a, b]) => PM.gf.wheel.defaultSpace().fromXY(a, b).map(Math.round), [x, y]);
    const dragTo = async (i, x, y, steps = 6) => { const d0 = clientOfDot(await wheelState(), i), [gx, gy] = client(ws2, x, y); await page.mouse.move(d0[0], d0[1]); await page.mouse.down(); await page.mouse.move(gx, gy, { steps }); await page.mouse.up(); return [gx, gy]; };
    const dotNow = async (i) => clientOfDot(await wheelState(), i);
    let [gx, gy] = await dragTo(2, -0.35, -0.5);
    r = await row(2);
    let dd = await dotNow(2), shown = await discAt(-0.35, -0.5);
    ok(r.active && !(await row(1)).active && r.idx === -1 && typeof r.pick === 'object' && r.overlay === '(' + r.rgb.join(', ') + ')', 'dragging the (inactive) third dot makes it the active row and its colour a custom one: the menu shows (r, g, b) with nothing selected, the fields follow', r);
    ok(r.rgb.every((v, k) => Math.abs(Number(v) - shown[k]) <= 1), 'its colour is the one the wheel shows at that place', [r.rgb, shown]);
    ok(Math.hypot(dd[0] - gx, dd[1] - gy) < 3, 'and the dot is under the pointer (within 3 px)', [dd[0] - gx, dd[1] - gy]);
    let pp2 = await pk(), hh2 = await hsbOf(r.rgb.map(Number));
    ok(near2(pp2.h, hh2[0], 1) && near2(pp2.s, hh2[1], 0.6) && near2(pp2.v, hh2[2], 0.6), 'and the colour picker moved to the new colour', [pp2, hh2]);
    const discAfter = await discPixels(await wheelState());
    ok(sameDisc(discAfter, disc3), 'the colouring of the disc did not change while dragging (where the triangle does not light it)', [disc3, discAfter]);
    // anywhere: the middle (a neutral grey), the rim, a bright place and a dark one (the dot goes there although a dark colour could not have that chroma)
    const spots = [[0.001, 0.001, 'the middle'], [0.97, 0.2, 'the right rim'], [-0.2, 0.93, 'near the top rim'], [0.05, -0.97, 'the bottom rim']];
    for (const [x, y, name] of spots) {
      const [px2, py2] = await dragTo(2, x, y, 8);
      const rr3 = await row(2), d2 = await dotNow(2), sh = await discAt(x, y);
      ok(rr3.rgb.every((v, k) => Math.abs(Number(v) - sh[k]) <= 1) && Math.hypot(d2[0] - px2, d2[1] - py2) < 3, 'dragging to ' + name + ': the colour is the wheel\'s there and the dot is under the pointer', [rr3.rgb, sh, d2[0] - px2, d2[1] - py2]);
    }
    await dragTo(2, 0.001, 0.001, 4);
    const grey = await row(2);
    ok(grey.rgb.every((v) => Math.abs(Number(v) - Number(grey.rgb[0])) <= 3), 'the middle of the wheel is a neutral grey', grey.rgb);
    // far outside the rim: clamped to the rim
    ws = await wheelState();
    const [fx, fy] = client(ws, 1.7, 0.3), d3 = await dotNow(2);
    await page.mouse.move(d3[0], d3[1]); await page.mouse.down(); await page.mouse.move(fx, fy, { steps: 5 }); await page.mouse.up();
    ws = await wheelState();
    const edge = Math.hypot(ws.pts[2][0], ws.pts[2][1]), dirOk = near2(Math.atan2(ws.pts[2][0], ws.pts[2][1]), Math.atan2(1.7, 0.3), 0.02);
    ok(edge > 0.995 && edge <= 1.0001 && dirOk, 'dragging beyond the rim puts the dot on the rim, in the direction of the pointer', [edge, ws.pts[2]]);
    // the picker sets the brightness afterwards, the wheel's colouring stays
    const g2 = await pk();
    await page.mouse.click(g2.sv.l + g2.sv.w * 0.8, g2.sv.t + g2.sv.ht * 0.15);
    ok(sameDisc(await discPixels(await wheelState()), disc3), 'changing the brightness in the colour picker does not change the wheel\'s colouring');
    // a finger: touch events reach farther (22 px) than a mouse (12 px)
    ws = await wheelState(); const d0 = clientOfDot(ws, 0);
    const far17 = [d0[0] + 17, d0[1]];
    const grabbed = (pointerType) => ev(([x, y, t]) => { const c = document.getElementById('wheelCanvas'); c.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, pointerId: 41, pointerType: t, button: 0, bubbles: true, cancelable: true })); const g = c.style.cursor; c.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y, pointerId: 41, pointerType: t, bubbles: true })); return g; }, [far17[0], far17[1], pointerType]);
    const gm = await grabbed('mouse'), gt = await grabbed('touch');
    ok(gm !== 'grabbing' && gt === 'grabbing', 'a press 17 px from a dot misses it with a mouse (reach 12) and takes it with a finger (reach 22)', [gm, gt]);
    const ring = await ev(() => { const st = PM.gf.ui.state.wheel, L = st.canvasInfo, p = L.positions[0], ctx = document.getElementById('wheelCanvas').getContext('2d'), d = ctx.getImageData(Math.round((p[0] + 13) * L.dpr) - 3, Math.round(p[1] * L.dpr) - 3, 7, 7).data; let best = [255, 255, 255]; for (let i = 0; i < d.length; i += 4) if (d[i + 2] - d[i] > best[2] - best[0]) best = [d[i], d[i + 1], d[i + 2]]; return best; }); // the bluest pixel next to where the ring should be
    ok(ring[2] > 140 && ring[0] < 90, 'the wheel rings the primary that is being edited (a blue circle round the first dot, which the finger just took)', ring);
    await page.select('#slots .slot:nth-child(1) select', 'Cadmium Red Pale Hue');
    await page.select('#slots .slot:nth-child(3) select', 'Ultramarine');

    // duplicates typed in, and Apply with a typed colour
    await upload(small);
    await typeInto(2, 'r', '252'); await typeInto(2, 'g', '211'); await typeInto(2, 'b', '0');
    await click();
    ok(/different/.test(await msg()), 'a colour typed to equal another primary is reported when applying', await msg());
    await typeInto(2, 'r', '90'); await typeInto(2, 'g', '120'); await typeInto(2, 'b', '30');
    await click(); await waitDone();
    const done = await ev(() => { const st = PM.gf.ui.state, p = st.gamut.paints[2]; return { custom: p.custom, name: p.name, scatter: p.scatter, hex: p.hex, applied: st.applied.primaries[2] }; });
    ok((await msg()) === '' && (await visible('#results')) && done.custom === true && done.name === 'Custom (90, 120, 30)' && done.hex === '#5A781E' && done.scatter > 0.003 && done.scatter < 3 && done.applied.hex === '#5A781E', 'Apply with a colour typed as R G B builds a custom paint of exactly that colour', done);
    for (let i = 0; i < 3; i++) await page.select('#slots .slot:nth-child(' + (i + 1) + ') select', ['Cadmium Red Pale Hue', 'Hansa Yellow', 'Ultramarine'][i]);
    ok(errors.length === 0, 'no errors', errors);
  }

  section('the black paint row');
  {
    const row = () => ev(() => { const r = document.getElementById('blackRow'), sw = document.getElementById('blackSwatch'), sel = document.getElementById('blackSel'), br = document.getElementById('blackBright'), ov = r.querySelector('.custom-text'); return { opts: Array.from(sel.options).map((o) => [o.value, o.textContent]), value: sel.value, idx: sel.selectedIndex, overlay: ov.hidden ? null : ov.textContent, swatch: getComputedStyle(sw).backgroundColor, opacity: Number(getComputedStyle(sw).opacity), disabled: br.disabled, bright: Number(br.value), max: Number(br.max), title: br.title, black: PM.gf.ui.selection().black }; });
    const setBlackSlider = (v) => ev((val) => { const br = document.getElementById('blackBright'); br.value = String(val); br.dispatchEvent(new Event('input', { bubbles: true })); }, v);
    const lightOf = (hex) => ev((h) => PM.gf.wheel.defaultSpace().valueOf(PM.color.hexToRgb(h)), hex);
    const hexOfRgbText = (t) => { const n = t.match(/\d+/g).map(Number); return '#' + n.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase(); };
    const r0 = await row(), lBlack = await lightOf('#292421');
    ok(r0.opts.map((o) => o[1]).join('|') === 'Include black paint|No black paint' && r0.value === 'include' && r0.overlay === null && r0.black === true, 'the black row has a menu with "Include black paint" and "No black paint", starting on the first', r0);
    ok(r0.swatch === 'rgb(41, 36, 33)' && r0.opacity === 1, 'a leading box shows the black paint\'s colour');
    ok(!r0.disabled && r0.max === 500 && Math.abs(r0.bright - Math.round(lBlack * 1000)) <= 1, 'the slider is on and shows how dark the black is (the black\'s own lightness, ' + (lBlack).toFixed(2) + ')', r0);
    // same shape as the primaries: swatch, menu, slider in one row; sliders line up
    const lay = await ev(() => { const g = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, width: r.width, top: r.top, bottom: r.bottom }; }, p = document.querySelectorAll('#slots .slot')[2], b = document.getElementById('blackRow').querySelector('.slot'); return { pSw: g(p.querySelector('.swatch')), bSw: g(b.querySelector('.swatch')), pSel: g(p.querySelector('select')), bSel: g(b.querySelector('select')), pBr: g(p.querySelector('.rgb')), bBr: g(b.querySelector('.bright')), pBottom: g(p).bottom, bTop: g(b).top }; });
    ok(Math.abs(lay.pSw.left - lay.bSw.left) < 1 && Math.abs(lay.pSw.width - lay.bSw.width) < 1 && Math.abs(lay.pSel.left - lay.bSel.left) < 1 && Math.abs((lay.pSel.left + lay.pSel.width) - (lay.bBr.left + lay.bBr.width)) < 1 && lay.bTop >= lay.pBottom, 'the black row lines up with the primaries above it: same swatch and menu columns, its slider ends where their menus end', lay);

    // moving the slider: a black of another darkness
    await setBlackSlider(0);
    const dark = await row(), lDark = await lightOf(hexOfRgbText(dark.swatch));
    ok(dark.idx === -1 && /^Black paint \(\d+, \d+, \d+\)$/.test(dark.overlay) && typeof dark.black === 'object' && dark.value === '', 'moving the slider makes it a custom black: the menu shows "Black paint (r, g, b)" with nothing selected', dark);
    ok(lDark < 0.02 && dark.swatch === 'rgb(' + dark.overlay.match(/\d+/g).join(', ') + ')', 'at the left end it is true black, and the box shows it', [lDark, dark.swatch]);
    await setBlackSlider(400);
    const grey = await row(), lGrey = await lightOf(hexOfRgbText(grey.swatch));
    ok(Math.abs(lGrey - 0.4) < 0.01 && grey.title === 'Lightness 0.40', 'at 400 it is a dark grey of lightness 0.40', [lGrey, grey.title]);
    await setBlackSlider(Math.round(lBlack * 1000));
    const back = await row(), eb = await ev(([h, k]) => { const a = PM.color.rgbToOklab(PM.color.hexToRgb(h)), b = PM.color.rgbToOklab(k.match(/\d+/g).map(Number)); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }, ['#292421', back.swatch]);
    ok(eb < 0.012, 'sliding back to the original value gives (nearly) the original black again', eb);
    // either menu entry replaces the custom black
    await page.select('#blackSel', 'include');
    const inc = await row();
    ok(inc.overlay === null && inc.value === 'include' && inc.black === true && inc.swatch === 'rgb(41, 36, 33)' && Math.abs(inc.bright - Math.round(lBlack * 1000)) <= 1, 'choosing "Include black paint" again (while custom) gives the preset black back', inc);

    // "No black paint": the slider is greyed out, the box faded
    await page.select('#blackSel', 'none');
    const none = await row();
    ok(none.black === false && none.disabled === true && none.opacity < 0.6 && /No black/.test(none.title), '"No black paint": the slider is disabled (greyed out), the colour box faded, the selection says no black', none);
    const dis = await ev(() => { const br = document.getElementById('blackBright'); br.value = '100'; br.dispatchEvent(new Event('input', { bubbles: true })); return document.getElementById('blackSel').value; });
    ok(dis === 'none' && (await row()).black === false, 'and it cannot be used');
    const sbx = await ev(() => { const r = document.getElementById('blackBright').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.click(sbx.x, sbx.y);
    ok((await row()).value === 'none', 'a click on the disabled slider changes nothing');
    await page.select('#blackSel', 'include');
    const on2 = await row();
    ok(!on2.disabled && on2.opacity === 1 && on2.black === true, 'back to "Include black paint": the slider works again');

    // Apply: a darker black than the preset reaches darker colours; no black gives four paints
    await upload(small);
    await click(); await waitDone();
    const withPreset = await ev(() => ({ n: PM.gf.ui.state.gamut.mixer.n, darkest: PM.gf.ui.state.gamut.profile.darkest, names: PM.gf.ui.state.gamut.paints.map((p) => p.name) }));
    await setBlackSlider(0);
    await click(); await waitDone();
    const withDark = await ev(() => { const st = PM.gf.ui.state, p = st.gamut.paints[4]; return { n: st.gamut.mixer.n, darkest: st.gamut.profile.darkest, name: p.name, role: p.role, custom: p.custom, scatter: p.scatter, applied: st.applied.black }; });
    ok((await msg()) === '' && withDark.n === 5 && withDark.role === 'black' && /^Black \(\d+, \d+, \d+\)$/.test(withDark.name) && withDark.custom === true && withDark.scatter > 0.001 && withDark.scatter < 3 && typeof withDark.applied === 'object', 'Apply with an adjusted black: a fifth paint with the role black, its own spectrum and scatter', withDark);
    ok(withDark.darkest < withPreset.darkest - 0.02, 'and the darkest colour the paints can mix is darker (' + withPreset.darkest.toFixed(3) + ' -> ' + withDark.darkest.toFixed(3) + ')', [withPreset.darkest, withDark.darkest]);
    await page.select('#blackSel', 'none');
    await click(); await waitDone();
    ok((await ev(() => PM.gf.ui.state.gamut.mixer.n)) === 4 && (await ev(() => PM.gf.ui.state.applied.black)) === false, '"No black paint": four paints are mixed');
    await page.select('#blackSel', 'include');
    ok(errors.length === 0, 'no errors', errors);
  }

  section('downsampling in the page');
  {
    const wide = writePng(path.join(TMP, 'wide.png'), 4000, 1000, picture(4000, 1000));
    await upload(wide); await click(); await waitDone(120000);
    const r = await ev(() => ({ o: [origCanvas.width, origCanvas.height], f: [outCanvas.width, outCanvas.height], cap: origInfo.textContent, st: PM.gf.ui.state.image }));
    ok(r.o.join() === '2000,500' && r.f.join() === '2000,500', 'a 4000 x 1000 picture is reduced to 2000 x 500 in both panels', r);
    ok(/reduced from 4000 x 1000/.test(r.cap), 'the caption says it was reduced', r.cap);
    ok(r.st.sourceWidth === 4000 && r.st.width === 2000, 'the stored input is the reduced image');
    const dl = await ev(async () => { const a = document.getElementById('download'); for (let i = 0; i < 100 && !a.href; i++) await new Promise((x) => setTimeout(x, 50)); const b = await createImageBitmap(await (await fetch(a.href)).blob()); return [b.width, b.height]; });
    ok(dl.join() === '2000,500', 'the PNG has the reduced size', dl);
    const cell = await ev(() => { // the downsampled pixels are the true area means: compare with the source file through an <img>
      const st = PM.gf.ui.state; return [st.image.data[0], st.image.data[1], st.image.data[2], st.image.data[3]]; });
    ok(cell[3] === 255, 'opaque after reduction');
    const tall = writePng(path.join(TMP, 'tall.png'), 800, 3000, picture(800, 3000));
    await upload(tall); await click(); await waitDone(120000);
    const t = await ev(() => [origCanvas.width, origCanvas.height, outCanvas.width, outCanvas.height]);
    ok(t.join() === '533,2000,533,2000', 'a tall 800 x 3000 picture becomes 533 x 2000', t);
    const exact = writePng(path.join(TMP, 'exact.png'), 2000, 2000, picture(2000, 2000));
    await upload(exact); await click(); await waitDone(120000);
    const e = await ev(() => [origCanvas.width, origCanvas.height, PM.gf.ui.state.image.scaled]);
    ok(e.join() === '2000,2000,false', '2000 x 2000 is left alone', e);
    await page.screenshot({ path: SHOTS + '/big.png', fullPage: false });
  }

  section('layout on a phone');
  {
    await page.setViewport({ width: 375, height: 800, isMobile: true, hasTouch: true });
    ok((await visible('#wheelFig')) && !(await visible('#results')) && (await box('#wheelFig')).top >= (await box('#pickerCol')).bottom - 1, 'on a phone the wheel is there from the start, under the picker');
    await upload(small); await click(); await waitDone(); // (changing the viewport type reloads the page, so apply again)
    ok((await visible('#results')) && (await visible('#wheelFig')), 'results shown on the phone layout');
    const m = await ev(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, wheel: document.getElementById('wheelCanvas').getBoundingClientRect().width, out: document.getElementById('outCanvas').getBoundingClientRect().width }));
    const st = await Promise.all(['#origFig', '#outFig'].map(box));
    ok(st[1].top > st[0].bottom - 1, 'on a phone the original and the output stack', st);
    const [pw, pc, pk, ct] = await Promise.all(['#wheelFig', '#colors', '#pickerCol', '#controls'].map(box));
    ok(pc.bottom - 1 <= pk.top && pk.bottom - 1 <= pw.top && pw.bottom - 1 <= ct.top && pw.left < 30, 'on a phone the paints, the picker, the wheel and then the image controls stack in that order', [pc, pk, pw, ct]);
    const pkBox = await ev(() => { const r = document.querySelector('.pk').getBoundingClientRect(); return { left: r.left, right: innerWidth - r.right }; });
    ok(Math.abs(pkBox.left - pkBox.right) <= 2 && pkBox.left > 20, 'on a phone the colour picker is centred, with free space on both sides to scroll by', pkBox);
    ok(m.sw <= m.iw + 1, 'no sideways scrolling at 375 px', m);
    ok(m.out > 100 && m.wheel > 100 && m.out <= m.iw && m.wheel <= m.iw, 'images and wheel fit the width', m);
    await page.screenshot({ path: SHOTS + '/phone.png', fullPage: true });
    await page.setViewport({ width: 1100, height: 900 });
  }

  ok(errors.length === 0, 'no console errors during the whole run', errors);
  await browser.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
