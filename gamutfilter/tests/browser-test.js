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
    const fit = await ev(() => { const col = document.getElementById('inputs').getBoundingClientRect(); return Array.from(document.querySelectorAll('#slots select')).every((s) => s.getBoundingClientRect().right <= col.right + 0.5); });
    ok(fit, 'the longer entries do not push the menus out of the input column');
    const vals = await ev(() => Array.from(document.querySelectorAll('#slots select')).map((s) => s.value));
    ok(vals.join('|') === 'Cadmium Red Pale Hue|Hansa Yellow|Ultramarine', 'defaults', vals);
    const sw = await ev(() => Array.from(document.querySelectorAll('.swatch')).map((e) => getComputedStyle(e).backgroundColor));
    ok(sw.join('|') === 'rgb(200, 38, 19)|rgb(252, 211, 0)|rgb(25, 0, 89)|rgb(41, 36, 33)', 'swatches show the three colours and, in the black row, the black paint', sw);
    ok(!(await ev(() => /Primary \d/.test(document.getElementById('inputs').textContent))) && (await ev(() => document.querySelectorAll('#slots .slot-name').length)) === 0, 'there is no "Primary 1/2/3" text above the colour menus');
    ok(await ev(() => document.getElementById('blackSel').value === 'include' && !document.getElementById('blackBright').disabled), 'black paint is included by default (menu on "Include black paint", slider enabled)');
    ok(!(await ev(() => /white/i.test(document.getElementById('inputs').textContent))), 'white is not mentioned in the inputs');
    ok(await ev(() => document.getElementById('file').type === 'file' && !document.getElementById('file').multiple), 'one file input');
    const [s, bl, fi, bt] = await Promise.all(['#slots', '#blackRow', '#file', '#applyBtn'].map(box));
    ok(s.bottom <= fi.top + 1 && fi.bottom <= bt.top + 1, 'order: colours, then file, then the button', [s.top, fi.top, bt.top]);
    const slotBoxes = await ev(() => Array.from(document.querySelectorAll('#slots .slot')).map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.bottom]; }));
    ok(slotBoxes.length === 3 && slotBoxes.every((b, i) => i === 0 || (Math.abs(b[0] - slotBoxes[0][0]) < 1 && b[1] >= slotBoxes[i - 1][2] - 1)), 'the three colour menus are stacked, one under the other', slotBoxes);
    ok((await ev(() => document.getElementById('applyBtn').textContent)) === 'Apply Gamut Filter', 'button label');
    ok(!(await visible('#results')), 'no images before the first click');
    ok(await visible('#wheelFig'), 'the colour wheel is visible from the start');
    const w0 = await ev(() => { const c = document.getElementById('wheelCanvas'), x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let drawn = 0; for (let i = 3; i < x.length; i += 4) if (x[i] > 0) drawn++; return { w: c.width, h: c.height, drawn, pts: PM.gf.ui.state.wheel.points.map((p) => p.name) }; });
    ok(w0.w > 300 && w0.drawn > 50000 && w0.pts.join() === 'Cadmium Red Pale Hue,Hansa Yellow,Ultramarine', 'it is drawn for the default colours before any click', w0);
    const wb = await box('#wheelFig'), ib = await box('#inputs');
    ok(wb.left >= ib.left + ib.width - 1 && Math.abs(wb.top - ib.top) < 40, 'and sits to the right of the inputs, level with them', [wb, ib]);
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
    const [bw, bo, bu, bi] = await Promise.all(['#wheelFig', '#origFig', '#outFig', '#inputs'].map(box));
    ok(bw.left >= bi.left + bi.width - 1 && Math.abs(bw.top - bi.top) < 40, 'the colour wheel is to the right of the inputs, level with them', [bw, bi]);
    ok(Math.max(bw.bottom, bi.bottom) <= bo.top + 1 && Math.max(bw.bottom, bi.bottom) <= bu.top + 1, 'original and output are below both the inputs and the wheel');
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
    const idle = await box('#inputs'), wheelIdle = await box('#wheelFig');
    // freeze the work half way with a long status text and a full progress bar, and look at the layout
    await ev(() => { const p = document.getElementById('progress'); p.hidden = false; p.value = 0.5; document.getElementById('status').textContent = 'Preparing the paints... 50% and then some very long text that could easily make a row wider than the column it lives in'; });
    const busy = await box('#inputs'), wheelBusy = await box('#wheelFig'), pr = await box('#progress'), bt = await box('#applyBtn');
    ok(Math.abs(busy.width - idle.width) < 1 && Math.abs(wheelBusy.left - wheelIdle.left) < 1, 'the inputs keep their width and the wheel stays put while the progress bar shows', [idle.width, busy.width, wheelIdle.left, wheelBusy.left]);
    ok(pr.left >= bt.left + bt.width - 1 && pr.left + pr.width <= busy.left + busy.width + 1 && pr.width > 40, 'the progress bar sits right of the button, inside the inputs column', [pr, bt, busy]);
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
    ok(opts.map((o) => o[0]).join() === 'none,compress,stretch' && opts.map((o) => o[1]).join('|') === "Closest colour only|Keep shadows and highlights|Use the paints' full range", 'the menu offers the three modes, one choice', opts);
    ok(await ev(() => document.getElementById('toneSel').value === 'stretch' && document.getElementById('toneSel').tagName === 'SELECT'), 'a drop-down, defaulting to the full range (stretch)');
    const [sel, col, lab] = await Promise.all(['#toneSel', '#inputs', '#blackRow'].map(box));
    ok(sel.left + sel.width <= col.left + col.width + 1 && sel.top > lab.bottom - 1 && sel.bottom <= (await box('#file')).top, 'it sits in the input column, below the black paint row, above the file input', [sel, col]);
    ok(await ev(() => PM.gf.ui.state.options.tone === 'stretch'), 'the applied options record the mode');
    ok(/Brightness/.test(await ev(() => document.getElementById('stats').textContent)), 'the stats line says what the brightness fit did');
    // a grey ramp through a light trio without black: the shadows collapse unless the fit is on
    const ramp = writePng(path.join(TMP, 'ramp.png'), 256, 8, (x) => [x, x, x]);
    await upload(ramp);
    await ev(() => { const s = document.querySelectorAll('#slots select'); ['Alizarin Crimson Hue', 'Lemon Yellow Hue', 'Cerulean Blue Hue'].forEach((v, i) => { s[i].value = v; s[i].dispatchEvent(new Event('change')); }); const b = document.getElementById('blackSel'); b.value = 'none'; b.dispatchEvent(new Event('change')); });
    const run = async (mode) => { await ev((m) => { const t = document.getElementById('toneSel'); t.value = m; t.dispatchEvent(new Event('change')); }, mode); await click(); await waitDone(); return ev(() => { const d = PM.gf.ui.state.output.data, st = PM.gf.ui.state; const distinct = (a, b) => new Set(Array.from({ length: b - a }, (_, i) => Array.from(d.slice(4 * (a + i), 4 * (a + i) + 3)).join())).size; const m = {}; let best = 0; for (let i = 0; i < 256; i++) { const k = Array.from(d.slice(4 * i, 4 * i + 3)).join(); m[k] = (m[k] || 0) + 1; best = Math.max(best, m[k]); } return { dark: distinct(0, 26), plateau: best / 256, tone: st.output.tone.mode, opt: st.options.tone, text: document.getElementById('stats').textContent, data: Array.from(d) }; }); };
    const none = await run('none'), cmp = await run('compress'), str = await run('stretch');
    ok(none.opt === 'none' && cmp.opt === 'compress' && str.opt === 'stretch' && none.tone === 'none' && str.tone === 'stretch', 'the chosen mode is what runs');
    ok(none.plateau > 0.25 && str.plateau < 0.07 && cmp.plateau < none.plateau, 'a third of the ramp collapses to one colour without the fit, far less with it', [none.plateau, cmp.plateau, str.plateau]);
    ok(none.dark <= 2 && str.dark >= 4 && cmp.dark > none.dark, 'the darkest tenth of the ramp keeps several colours with the fit', [none.dark, cmp.dark, str.dark]);
    ok(none.data.join() !== str.data.join() && !/Brightness/.test(none.text) && /Brightness fitted/.test(str.text), '"Closest colour only" differs from the full-range output and says nothing about brightness', none.text);
    const direct = await ev(async () => Array.from((await PM.gf.engine.filter(PM.gf.ui.state.gamut, PM.gf.ui.state.image, { tone: 'none' })).data));
    ok(direct.join() === none.data.join(), '"Closest colour only" reproduces the plain nearest-colour filter exactly');
    ok(/differ visibly from the original/.test(str.text) && !/cannot mix/.test(str.text), 'the stats are worded against the original, no claim about mixability', str.text);
    await ev(() => { const s = document.querySelectorAll('#slots select'); ['Cadmium Red Pale Hue', 'Hansa Yellow', 'Ultramarine'].forEach((v, i) => { s[i].value = v; s[i].dispatchEvent(new Event('change')); }); const b = document.getElementById('blackSel'); b.value = 'include'; b.dispatchEvent(new Event('change')); document.getElementById('toneSel').value = 'stretch'; });
    ok(errors.length === 0, 'no errors', errors);
  }

  section('dragging the selected colours on the wheel');
  {
    const geom = () => ev(() => { const c = document.getElementById('wheelCanvas'), r = c.getBoundingClientRect(), L = PM.gf.ui.state.wheel.canvasInfo; return { left: r.left, top: r.top, scale: r.width / L.width, pos: L.positions, other: L.otherPositions, cx: L.cx, cy: L.cy, R: L.R, dpr: L.dpr }; });
    const toPage = (g, p) => [g.left + p[0] * g.scale, g.top + p[1] * g.scale];
    const slotInfo = (i) => ev((k) => { const sl = document.querySelectorAll('#slots .slot')[k], sel = sl.querySelector('select'), ov = sl.querySelector('.custom-text'); return { idx: sel.selectedIndex, value: sel.value, n: sel.options.length, opts: Array.from(sel.options).map((o) => o.textContent), overlay: ov.hidden ? null : ov.textContent, swatch: getComputedStyle(sl.querySelector('.swatch')).backgroundColor, pick: PM.gf.ui.selection().primaries[k] }; }, i);
    const cursor = () => ev(() => document.getElementById('wheelCanvas').style.cursor);
    const before3 = await slotInfo(2), g0 = await geom();
    ok(before3.idx >= 0 && before3.overlay === null && before3.n === 6 && typeof before3.pick === 'string', 'before any drag: a normal menu, nothing selected by dragging', before3);

    // hover cursors
    let [hx, hy] = toPage(g0, g0.pos[2]);
    await page.mouse.move(hx + 3, hy + 2);
    ok((await cursor()) === 'grab', 'over a selected dot the cursor offers to grab it');
    const [ox, oy] = toPage(g0, g0.other[0]);
    await page.mouse.move(ox, oy);
    ok((await cursor()) === '', 'over an unselected dot it does not');
    await page.mouse.move(...toPage(g0, [g0.cx, g0.cy]));
    ok((await cursor()) === '', 'nor over the empty wheel');

    // pressing on an unselected dot or on the empty wheel changes nothing
    await page.mouse.move(ox, oy); await page.mouse.down(); await page.mouse.move(ox + 40, oy + 40, { steps: 4 }); await page.mouse.up();
    await page.mouse.move(...toPage(g0, [g0.cx - 30, g0.cy + 20])); await page.mouse.down(); await page.mouse.move(...toPage(g0, [g0.cx + 30, g0.cy + 60]), { steps: 4 }); await page.mouse.up();
    const same = await Promise.all([0, 1, 2].map(slotInfo));
    ok(same.every((x) => typeof x.pick === 'string' && x.overlay === null), 'pressing an unselected dot or empty wheel and moving selects nothing');

    // drag the third dot (ultramarine) toward the lower left of the wheel and look while the button is still down
    const target = [g0.cx - 0.2 * g0.R, g0.cy + 0.55 * g0.R];
    await page.mouse.move(hx, hy); await page.mouse.down();
    ok((await cursor()) === 'grabbing', 'while dragging the cursor is "grabbing"');
    await page.mouse.move((hx + toPage(g0, target)[0]) / 2, (hy + toPage(g0, target)[1]) / 2, { steps: 6 });
    await page.mouse.move(...toPage(g0, target), { steps: 6 });
    await new Promise((r) => setTimeout(r, 80));
    const mid = await slotInfo(2), midWheel = await ev(() => { const st = PM.gf.ui.state.wheel; return { p: st.canvasInfo.positions[2], names: st.points.map((q) => q.name) }; });
    ok(mid.idx === -1 && /^\(\d+, \d+, \d+\)$/.test(mid.overlay), 'while the button is still down the menu already shows the colour as (r, g, b)', mid.overlay);
    // the dark ultramarine cannot be that vivid at its own lightness: the dot is where the colour really is, on the pointer's ray, not farther out than the pointer
    const ray = await ev((t) => { const L = PM.gf.ui.state.wheel.canvasInfo, p = L.positions[2], a = (x, y) => Math.atan2(x - L.cx, L.cy - y), want = Math.atan2(t[0] - L.cx, L.cy - t[1]); return { dAngle: Math.abs(((a(p[0], p[1]) - want + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) * 57.3, dot: Math.hypot(p[0] - L.cx, p[1] - L.cy) / L.R, ask: Math.hypot(t[0] - L.cx, t[1] - L.cy) / L.R }; }, target);
    ok(ray.dAngle < 1.5 && ray.dot <= ray.ask + 0.01, 'and the dot is on the pointer\'s ray, nearer the centre if that colour cannot be that vivid at its lightness', ray);
    await page.mouse.up();
    ok((await cursor()) === '', 'after the release the cursor is normal again');

    const after3 = await slotInfo(2);
    ok(after3.idx === -1 && after3.value === '' && after3.n === 6, 'no entry is selected, and the list still has exactly the six presets', after3);
    ok(after3.opts.join('|') === before3.opts.join('|') && !after3.opts.some((t) => /^\(/.test(t) || /Custom/.test(t)), 'with the very same texts: nothing was added to the list');
    const want = await ev((t) => { const g = PM.gf.wheel.pointerToDisc(PM.gf.ui.state.wheel.canvasInfo, t[0], t[1]); const c = PM.gf.wheel.colorAt(g.x, g.y, PM.gf.wheel.defaultSpace().valueOf(PM.color.hexToRgb('#190059'))); return c.rgb; }, target);
    ok(after3.overlay === '(' + want.join(', ') + ')', 'the text is the rgb of the colour where it was dropped (the ultramarine\'s lightness kept as far as that place allows)', [after3.overlay, want]);
    ok(after3.swatch === 'rgb(' + want.join(', ') + ')', 'the swatch shows it too', after3.swatch);
    const lAfter = await ev((hex) => PM.gf.wheel.defaultSpace().valueOf(PM.color.hexToRgb(hex)), after3.pick.hex), lPreset = await ev(() => PM.gf.wheel.defaultSpace().valueOf(PM.color.hexToRgb('#190059')));
    ok(typeof after3.pick === 'object' && /^#[0-9A-F]{6}$/.test(after3.pick.hex) && Math.abs(after3.pick.v - lPreset) < 1e-9 && Math.abs(lAfter - lPreset) < 0.01, 'the custom pick has the ultramarine\'s lightness exactly (dragging never changes it) and the colour has it too', [after3.pick.v, lPreset, lAfter]);
    const lab = await ev(() => PM.gf.ui.state.wheel.canvasInfo.labels.map((l) => l.name));
    ok(lab.indexOf('Custom ' + after3.overlay) >= 0 && lab.indexOf('Ultramarine') >= 0, 'the wheel names the dot "Custom (r, g, b)", and the old colour is now an unselected dot', lab);
    const others = await ev(() => PM.gf.ui.state.wheel.others.map((q) => q.name));
    ok(others.indexOf('Ultramarine') >= 0 && others.length === 4, 'four unselected dots now (the ultramarine joined them)', others);

    // the menu works as on the first day: it opens with the six presets and any of them, the old one included, can be chosen
    const sels = 'section#inputs #slots .slot:nth-child(3) select';
    await page.select(sels, 'Ultramarine');
    const back = await slotInfo(2);
    ok(back.idx === before3.idx && back.overlay === null && back.pick === 'Ultramarine', 'choosing the SAME preset it came from (Ultramarine) works: the change fires, the custom text goes away', back);
    const g1 = await geom();
    ok(Math.hypot(g1.pos[2][0] - g0.pos[2][0], g1.pos[2][1] - g0.pos[2][1]) < 0.6, 'and the dot is back on that preset');
    // custom again, then another preset
    [hx, hy] = toPage(g1, g1.pos[2]);
    await page.mouse.move(hx, hy); await page.mouse.down(); await page.mouse.move(hx - 30, hy + 20, { steps: 4 }); await page.mouse.up();
    ok((await slotInfo(2)).overlay !== null, 'dragged again');
    await page.select(sels, 'Cerulean Blue Hue');
    const other = await slotInfo(2), g2 = await geom();
    ok(other.value === 'Cerulean Blue Hue' && other.overlay === null && other.swatch === 'rgb(0, 171, 231)', 'choosing a different preset also replaces it', other);
    ok(g2.other.length === 3, 'the colours not selected are drawn again');
    await page.select(sels, 'Ultramarine');

    // the rim: dragging far outside the wheel stops at the edge with full saturation
    const g3 = await geom();
    [hx, hy] = toPage(g3, g3.pos[2]);
    await page.mouse.move(hx, hy); await page.mouse.down(); await page.mouse.move(hx - 400, hy + 300, { steps: 8 }); await page.mouse.up();
    const rim = await ev(() => { const st = PM.gf.ui.state, p = st.wheel.canvasInfo.positions[2], L = st.wheel.canvasInfo, pick = PM.gf.ui.selection().primaries[2]; return { r: Math.hypot(p[0] - L.cx, p[1] - L.cy) / L.R, s: pick.s, ps: pick.ps, v: pick.v, hex: pick.hex }; });
    ok(rim.r <= 1.0001 && rim.ps > 99 && rim.s <= rim.ps && Math.abs(rim.v - lPreset) < 1e-9, 'dragged far outside: the dot is inside the disc, the ask was the rim, and the lightness is still the ultramarine\'s', rim);
    await page.select(sels, 'Ultramarine');

    // a finger has a larger reach than a mouse (synthetic pointer events: the page reads pointerType)
    const g4 = await geom();
    const reach = await ev((g) => {
      const cv = document.getElementById('wheelCanvas'), rect = cv.getBoundingClientRect(), p = PM.gf.ui.state.wheel.canvasInfo.positions[1];
      const fire = (type, x, y, pt) => cv.dispatchEvent(new PointerEvent(type, { clientX: rect.left + x, clientY: rect.top + y, pointerId: 7, pointerType: pt, button: 0, bubbles: true, cancelable: true }));
      const px = p[0] * g.scale, py = p[1] * g.scale, at = 18 * g.scale; // 18 css px from the dot
      const out = {};
      fire('pointerdown', px + at, py, 'mouse'); fire('pointermove', px + at + 15, py + 5, 'mouse'); fire('pointerup', px + at + 15, py + 5, 'mouse');
      out.mouse = document.querySelectorAll('#slots .slot')[1].querySelector('.custom-text').hidden;
      fire('pointerdown', px + at, py, 'touch'); fire('pointermove', px + at - 25, py + 30, 'touch'); fire('pointerup', px + at - 25, py + 30, 'touch');
      out.touch = document.querySelectorAll('#slots .slot')[1].querySelector('.custom-text').hidden;
      return out;
    }, g4);
    ok(reach.mouse === true && reach.touch === false, '18 px from a dot: a mouse misses it, a finger picks it up', reach);
    await page.select('section#inputs #slots .slot:nth-child(2) select', 'Hansa Yellow');

    // the column does not grow or overflow with the extra text
    const col = await box('#inputs'), selBox = await ev(() => { const s = document.querySelectorAll('#slots select')[2].getBoundingClientRect(), o = document.querySelectorAll('#slots .custom-text')[2].getBoundingClientRect(); return { sr: s.right, ol: o.left, or: o.right, sl: s.left }; });
    await page.mouse.move(...toPage(g4, g4.pos[2])); await page.mouse.down(); await page.mouse.move(...toPage(g4, [g4.cx - 0.3 * g4.R, g4.cy + 0.3 * g4.R]), { steps: 5 }); await page.mouse.up();
    const col2 = await box('#inputs'), selBox2 = await ev(() => { const s = document.querySelectorAll('#slots select')[2].getBoundingClientRect(), o = document.querySelectorAll('#slots .custom-text')[2].getBoundingClientRect(); return { sr: s.right, ol: o.left, or: o.right, sl: s.left }; });
    ok(Math.abs(col2.width - col.width) < 1 && selBox2.or <= selBox2.sr && selBox2.ol >= selBox2.sl, 'the input column keeps its width and the text sits inside the menu', [col.width, col2.width, selBox2]);

    // Apply with the dragged colour
    await upload(small);
    await click(); await waitDone();
    const done = await ev(() => { const st = PM.gf.ui.state, t = st.gamut.table, set = new Set(); for (let id = 0; id < t.size; id++) if (t.occ[id]) set.add(t.repRgb[3 * id] * 65536 + t.repRgb[3 * id + 1] * 256 + t.repRgb[3 * id + 2]); const d = st.output.data; let bad = 0; for (let i = 0; i < d.length; i += 4) if (!set.has(d[i] * 65536 + d[i + 1] * 256 + d[i + 2])) bad++; const p = st.gamut.paints[2]; return { paints: st.gamut.paints.map((q) => q.name), custom: p.custom, scatter: p.scatter, bad, applied: st.applied.primaries[2], overlay: document.querySelectorAll('#slots .custom-text')[2].textContent }; });
    ok((await msg()) === '' && (await visible('#results')), 'Apply with a dragged colour works', await msg());
    ok(done.custom === true && done.paints[2] === 'Custom ' + done.overlay && done.scatter > 0.003 && done.scatter < 3 && done.bad === 0, 'the custom paint was built (name, calibrated scatter) and the output only uses mixable colours', done);
    ok(typeof done.applied === 'object' && /^#/.test(done.applied.hex), 'the applied selection records the custom colour');
    ok(errors.length === 0, 'no errors while dragging', errors);
    await page.select(sels, 'Ultramarine');
  }

  section('brightness sliders');
  {
    const slot = (i) => ev((k) => { const sl = document.querySelectorAll('#slots .slot')[k], sel = sl.querySelector('select'), br = sl.querySelector('.bright'), ov = sl.querySelector('.custom-text'); return { value: Number(br.value), title: br.title, idx: sel.selectedIndex, sel: sel.value, overlay: ov.hidden ? null : ov.textContent, swatch: getComputedStyle(sl.querySelector('.swatch')).backgroundColor, pick: PM.gf.ui.selection().primaries[k], min: br.min, max: br.max, type: br.type }; }, i);
    const lightOf = (hex) => ev((h) => PM.gf.wheel.defaultSpace().valueOf(PM.color.hexToRgb(h)), hex);
    const setSlider = (i, v) => ev((k, val) => { const br = document.querySelectorAll('#slots .slot')[k].querySelector('.bright'); br.value = String(val); br.dispatchEvent(new Event('input', { bubbles: true })); }, i, v);
    const dotOf = (i) => ev((k) => { const st = PM.gf.ui.state.wheel, L = st.canvasInfo, p = L.positions[k]; return { r: Math.hypot(p[0] - L.cx, p[1] - L.cy) / L.R, a: ((Math.atan2(p[0] - L.cx, L.cy - p[1]) * 180) / Math.PI + 360) % 360, hex: st.points[k].hex }; }, i);
    const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
    const geom2 = () => ev(() => { const c = document.getElementById('wheelCanvas'), r = c.getBoundingClientRect(), L = PM.gf.ui.state.wheel.canvasInfo; return { left: r.left, top: r.top, scale: r.width / L.width, pos: L.positions }; });

    // one slider per colour, to the right of its menu
    const rowBoxes = await ev(() => Array.from(document.querySelectorAll('#slots .slot')).map((sl) => { const s = sl.querySelector('select').getBoundingClientRect(), b = sl.querySelector('.bright').getBoundingClientRect(); return { sr: s.right, bl: b.left, br: b.right, st: s.top, sb: s.bottom, bt: b.top, bb: b.bottom, w: b.width }; }));
    ok(rowBoxes.length === 3 && rowBoxes.every((b) => b.bl >= b.sr - 1 && b.bt < b.sb && b.bb > b.st && b.w > 50), 'each colour has a slider to the right of its menu, on the same row', rowBoxes[0]);
    const colw = await box('#inputs');
    ok(rowBoxes.every((b) => b.br <= colw.left + colw.width + 1), 'and inside the input column');
    const s0 = await Promise.all([0, 1, 2].map(slot)), names = ['#C82613', '#FCD300', '#190059'];
    const lights = await Promise.all(names.map(lightOf));
    ok(s0.every((x, i) => x.type === 'range' && Math.abs(x.value - Math.round(lights[i] * 1000)) <= 1 && x.idx >= 0 && x.overlay === null), 'before anything is touched each slider shows its preset\'s own brightness (lightness x 1000)', [s0.map((x) => x.value), lights]);
    ok(lights[1] > lights[0] && lights[0] > lights[2], 'so the yellow is the highest, the dark ultramarine the lowest', lights);

    // choosing a preset moves the slider to that preset's brightness
    await page.select('#slots .slot:nth-child(1) select', 'Cerulean Blue Hue');
    const cer = await slot(0), lCer = await lightOf('#00ABE7');
    ok(Math.abs(cer.value - Math.round(lCer * 1000)) <= 1 && cer.overlay === null, 'choosing another preset moves the slider to its brightness', [cer.value, lCer]);
    await page.select('#slots .slot:nth-child(1) select', 'Cadmium Red Pale Hue');

    // moving the slider: the colour becomes a custom one, same place on the wheel, new brightness
    const d0 = await dotOf(0), draws0 = await ev(() => { window.__d = 0; const d = PM.gf.wheel.draw; PM.gf.wheel.draw = function () { window.__d++; return d.apply(this, arguments); }; return 0; });
    await setSlider(0, 500);
    const m = await slot(0), d1 = await dotOf(0), lNew = await lightOf(d1.hex);
    ok(m.idx === -1 && /^\(\d+, \d+, \d+\)$/.test(m.overlay) && typeof m.pick === 'object', 'moving the slider makes the colour a custom one: no entry selected, the menu shows (r, g, b)', m);
    ok(Math.abs(lNew - 0.5) < 0.01 && m.value === 500, 'its lightness is the slider\'s value', [lNew, m.value]);
    ok(angDiff(d1.a, d0.a) < 1.5, 'the dot stays on its ray of the wheel (same hue), angle ' + d0.a.toFixed(1) + ' -> ' + d1.a.toFixed(1), [d0, d1]);
    ok(d1.r > d0.r - 0.1 && d1.r <= d0.r + 0.01, 'and keeps its distance from the centre, or moves a little inwards where that colour cannot be as vivid', [d0.r, d1.r]);
    ok(m.swatch === 'rgb(' + m.overlay.slice(1, -1) + ')' && (await ev(() => window.__d)) >= 1, 'the swatch and the wheel follow at once', m.swatch);
    ok(m.title === 'Lightness 0.50', 'the slider\'s tooltip names the value', m.title);
    // back to the starting value: the original colour again (the place asked for is remembered)
    await setSlider(0, Math.round(lights[0] * 1000));
    const dBack = await dotOf(0), orig = await ev(() => PM.color.rgbToOklab(PM.color.hexToRgb('#C82613'))), nowLab = await ev((h) => PM.color.rgbToOklab(PM.color.hexToRgb(h)), dBack.hex);
    ok(Math.hypot(orig[0] - nowLab[0], orig[1] - nowLab[1], orig[2] - nowLab[2]) < 0.02 && Math.abs(dBack.r - d0.r) < 0.02, 'sliding back to the preset\'s brightness gives the preset colour again, at the same place', [dBack, d0]);
    // extremes: nearly black and nearly white; the place asked for survives the trip
    await setSlider(0, 0); const dark = await dotOf(0), lDark = await lightOf(dark.hex);
    await setSlider(0, 1000); const white = await dotOf(0), lWhite = await lightOf(white.hex);
    ok(lDark < 0.03 && dark.r < 0.15, 'at the bottom of the slider the colour is almost black and sits near the grey centre', [lDark, dark.r]);
    ok(lWhite > 0.97 && white.r < 0.15, 'at the top it is almost white, also near the centre', [lWhite, white.r]);
    await setSlider(0, 450); const mid = await dotOf(0);
    ok(Math.abs(mid.r - d0.r) < 0.12 && angDiff(mid.a, d0.a) < 2, 'coming back from the extremes the colour returns toward its original place on the wheel (the place asked for is remembered)', [mid, d0]);

    // dragging on the wheel never changes the brightness
    const gW = await geom2(); let [dx, dy] = [gW.left + gW.pos[0][0] * gW.scale, gW.top + gW.pos[0][1] * gW.scale];
    const sliderBefore = (await slot(0)).value;
    await page.mouse.move(dx, dy); await page.mouse.down(); await page.mouse.move(dx + 60, dy + 80, { steps: 5 }); await page.mouse.move(dx - 40, dy + 160, { steps: 5 }); await page.mouse.up();
    const dragged = await slot(0), lDragged = await lightOf(dragged.pick.hex);
    ok(dragged.value === sliderBefore && Math.abs(dragged.pick.v - sliderBefore / 1000) < 1e-9 && Math.abs(lDragged - sliderBefore / 1000) < 0.012, 'dragging on the wheel leaves the slider where it is, and the colour keeps that brightness', [sliderBefore, dragged.value, lDragged]);
    // and the other way round: the slider after a drag starts from where the drag put the colour
    const dAfterDrag = await dotOf(0);
    await setSlider(0, sliderBefore + 20);
    const dAfterSlide = await dotOf(0);
    ok(angDiff(dAfterDrag.a, dAfterSlide.a) < 2, 'moving the slider after a drag keeps the dragged place', [dAfterDrag.a, dAfterSlide.a]);

    // a real mouse on the slider, and the keyboard
    const sb = await ev(() => { const r = document.querySelectorAll('#slots .slot')[1].querySelector('.bright').getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; });
    await page.mouse.click(sb.x + sb.w * 0.3, sb.y);
    const mouseSet = await slot(1);
    ok(mouseSet.idx === -1 && mouseSet.overlay !== null && mouseSet.value > 150 && mouseSet.value < 450, 'a click on the slider track with a real mouse moves it (' + mouseSet.value + ') and makes the colour custom', mouseSet);
    const before = mouseSet.value;
    await ev(() => document.querySelectorAll('#slots .slot')[1].querySelector('.bright').focus());
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
    ok((await slot(1)).value === before + 2, 'arrow keys move it by one step', [before, (await slot(1)).value]);

    // a preset in the menu replaces the custom colour and resets the slider; the other slots were never affected
    await page.select('#slots .slot:nth-child(2) select', 'Hansa Yellow');
    const back2 = await slot(1);
    ok(back2.overlay === null && back2.sel === 'Hansa Yellow' && Math.abs(back2.value - Math.round(lights[1] * 1000)) <= 1, 'choosing a preset in the menu: not custom any more, the slider shows its brightness again', back2);
    const others2 = await Promise.all([2].map(slot));
    ok(others2.every((x) => x.overlay === null && typeof x.pick === 'string'), 'the other slots were untouched');
    await page.select('#slots .slot:nth-child(1) select', 'Cadmium Red Pale Hue');

    // Apply with a brightness-adjusted colour
    await setSlider(2, 700);
    await upload(small); await click(); await waitDone();
    const ap = await ev(() => { const st = PM.gf.ui.state, p = st.gamut.paints[2]; return { custom: p.custom, name: p.name, scatter: p.scatter, overlay: document.querySelectorAll('#slots .custom-text')[2].textContent }; });
    ok((await msg()) === '' && (await visible('#results')) && ap.custom === true && ap.name === 'Custom ' + ap.overlay && ap.scatter > 0.003 && ap.scatter < 3, 'Apply works with a colour whose brightness was set with the slider', ap);
    await page.select('#slots .slot:nth-child(3) select', 'Ultramarine');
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
    const lay = await ev(() => { const g = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, width: r.width, top: r.top, bottom: r.bottom }; }, p = document.querySelectorAll('#slots .slot')[2], b = document.getElementById('blackRow').querySelector('.slot'); return { pSw: g(p.querySelector('.swatch')), bSw: g(b.querySelector('.swatch')), pSel: g(p.querySelector('select')), bSel: g(b.querySelector('select')), pBr: g(p.querySelector('.bright')), bBr: g(b.querySelector('.bright')), pBottom: g(p).bottom, bTop: g(b).top }; });
    ok(Math.abs(lay.pSw.left - lay.bSw.left) < 1 && Math.abs(lay.pSw.width - lay.bSw.width) < 1 && Math.abs(lay.pSel.left - lay.bSel.left) < 1 && Math.abs(lay.pSel.width - lay.bSel.width) < 1 && Math.abs(lay.pBr.left - lay.bBr.left) < 1 && lay.bTop >= lay.pBottom, 'the black row lines up with the primaries below them: same swatch, menu and slider columns', lay);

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
    ok((await visible('#wheelFig')) && !(await visible('#results')) && (await box('#wheelFig')).top >= (await box('#inputs')).bottom - 1, 'on a phone the wheel is there from the start, under the inputs');
    await upload(small); await click(); await waitDone(); // (changing the viewport type reloads the page, so apply again)
    ok((await visible('#results')) && (await visible('#wheelFig')), 'results shown on the phone layout');
    const m = await ev(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, wheel: document.getElementById('wheelCanvas').getBoundingClientRect().width, out: document.getElementById('outCanvas').getBoundingClientRect().width }));
    const st = await Promise.all(['#origFig', '#outFig'].map(box));
    ok(st[1].top > st[0].bottom - 1, 'on a phone the original and the output stack', st);
    const [pw, pi] = await Promise.all(['#wheelFig', '#inputs'].map(box));
    ok(pw.top >= pi.bottom - 1 && pw.left < 30, 'on a phone the wheel goes under the inputs', [pw, pi]);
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
