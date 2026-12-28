// Core tests of the filter tool (no browser): node gamutfilter/tests/test.js
// Separate from the mixing tool's tools/test.js; it only loads the mixing tool's scripts to use them, like the page does.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..', '..');
const sandbox = { window: {}, Math, console, setTimeout, performance };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
const load = (f) => vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), sandbox, { filename: f });
// the page's order; js/solver.js is not on the page: the tests use it only as an independent oracle
['js/spectra.js', 'js/color.js', 'js/mix.js', 'js/solver.js', 'presets.js', 'js/palette.js'].forEach(load);
['config', 'spectrum', 'scatter', 'customcolor', 'colorsource', 'metric', 'sampler', 'nearest', 'tone', 'apply', 'chroma', 'engine', 'downsample', 'wheel', 'imageio', 'inputs'].forEach((n) => load('gamutfilter/' + n + '.js'));
const PM = sandbox.window.PM, gf = PM.gf, C = PM.color, M = PM.mix;

let passed = 0, failed = 0;
function ok(cond, msg, extra) { if (cond) passed++; else { failed++; console.log('  FAIL: ' + msg + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); } }
const section = (n) => console.log('\n' + n);
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const seeded = (seed) => gf.util.seeded(seed);
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const rgbOf = (hex) => C.hexToRgb(hex);

// Coarse settings keep the many builds fast; the shipped settings are used in the sections that say so.
const PLAIN = gf.tone.identityCurve(); // passed as `curve` to skip the brightness fit: the sections that use it test the plain nearest-colour filter
const COARSE = { voxel: 0.02, randomSamples: 30000, seed: 7, sliceMs: 1000, curve: PLAIN };
const SHIPPED = { sliceMs: 1000, curve: PLAIN };
const src = gf.sources.get('presets');
const SEL5 = { source: 'presets', primaries: ['Cadmium Red Pale Hue', 'Hansa Yellow', 'Ultramarine'], black: true };
const SEL4 = Object.assign({}, SEL5, { black: false });

function image(w, h, fn) { // RGBA from a function (x, y) -> [r, g, b, a?]
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = fn(x, y), o = (y * w + x) * 4; data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = c[3] === undefined ? 255 : c[3]; }
  return { data, width: w, height: h };
}
function randomPixels(n, seed) {
  const r = seeded(seed), d = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) { d[4 * i] = r() * 256; d[4 * i + 1] = r() * 256; d[4 * i + 2] = r() * 256; d[4 * i + 3] = 255; }
  return { data: d, width: n, height: 1 };
}

(async () => {
  section('colour source "presets"');
  {
    ok(src.status() === '', 'the shipped presets.js is usable', src.status());
    const cat = src.catalog();
    ok(cat.length === 6 && cat.every((c) => c.id && c.name && /^#[0-9A-F]{6}$/.test(c.hex)), 'catalog: the six chromatic colours, no white or black', cat.map((c) => c.name));
    ok(!cat.some((c) => /white|black/i.test(c.name)), 'white and black are not offered');
    ok(gf.sources.names().indexOf('presets') >= 0, 'registered');
    const r5 = await src.resolve(SEL5), r4 = await src.resolve(SEL4);
    ok(r5.paints.length === 5 && r4.paints.length === 4, 'five paints with black, four without', [r5.paints.length, r4.paints.length]);
    ok(r5.paints.map((p) => p.role).join() === ',,,white,black' && r4.paints.map((p) => p.role).join() === ',,,white', 'order: primaries, white, black');
    ok(r5.paints[0].name === 'Cadmium Red Pale Hue' && r5.paints[2].name === 'Ultramarine', 'primaries in the order picked');
    ok(r5.paints.every((p) => typeof p.scatter === 'number' && PM.SPECTRA.KS[p.hex]), 'every paint has a scatter and a spectrum');
    ok(r5.primaries.length === 3 && r5.white.role === 'white' && r5.black.role === 'black' && r4.black === null, 'primaries / white / black reported separately');
    const bad = async (sel) => { try { await src.resolve(sel); return ''; } catch (e) { return e.message; } };
    ok(/different/.test(await bad({ primaries: ['Hansa Yellow', 'Hansa Yellow', 'Ultramarine'], black: true })), 'a colour twice is rejected');
    ok(/not available/.test(await bad({ primaries: ['Hansa Yellow', 'Nope', 'Ultramarine'], black: true })), 'an unknown colour is rejected');
    ok(/not available/.test(await bad({ primaries: ['Hansa Yellow', 'Titanium White', 'Ultramarine'], black: true })), 'white cannot be picked as a primary');
    ok(/Pick 3/.test(await bad({ primaries: ['Hansa Yellow', 'Ultramarine'], black: true })), 'two colours are rejected');
    ok(src.validate(SEL5) === '' && src.validate(null) !== '', 'validate()');
    // the page ignores colour sets: a colour in no group is still offered
    ok(PM.GROUPS.length >= 1 && cat.length >= PM.GROUPS[0].colors.length, 'colour sets (PM.GROUPS) play no part');
  }

  section('metric');
  {
    const id = gf.metrics.get('oklab');
    ok(id.identity && id.toSpace([0.5, 0.1, -0.2], [0, 0, 0]).join() === '0.5,0.1,-0.2', 'oklab is the identity');
    const box = gf.metrics.bounds(id), r = seeded(3);
    let inside = true;
    for (let i = 0; i < 3000; i++) { const lab = C.rgbToOklab([r() * 255, r() * 255, r() * 255]); for (let a = 0; a < 3; a++) if (lab[a] < box.min[a] || lab[a] > box.max[a]) inside = false; }
    ok(inside, 'the bounds contain random sRGB colours');
    ok(near(box.min[0], 0, 1e-6) && near(box.max[0], 1, 1e-3), 'L spans 0..1', [box.min[0], box.max[0]]);
    gf.metrics.register({ name: 'test-l4', toSpace(lab, out) { out[0] = lab[0] * 4; out[1] = lab[1]; out[2] = lab[2]; return out; } });
    const b4 = gf.metrics.bounds(gf.metrics.get('test-l4'));
    ok(near(b4.max[0], 4 * box.max[0], 1e-6) && near(b4.max[1], box.max[1], 1e-9), 'bounds follow the metric');
    let threw = false; try { gf.metrics.get('nope'); } catch (e) { threw = /unknown metric/.test(e.message); }
    ok(threw, 'unknown metric is an error');
    threw = false; try { gf.metrics.register({ name: 'x' }); } catch (e) { threw = true; }
    ok(threw, 'a metric needs toSpace');
  }

  section('sampler');
  {
    const paints5 = (await src.resolve(SEL5)).paints, paints4 = (await src.resolve(SEL4)).paints;
    const mx5 = M.makeMixer(paints5), mx4 = M.makeMixer(paints4);
    function run(mixer, opts, budgets) {
      const seq = [];
      const s = gf.sampler.create(mixer, Object.assign({}, opts, { onSample(lab, w) { seq.push(Array.from(lab).concat(Array.from(w)).map((v) => +v.toFixed(9)).join(',')); } }));
      let i = 0;
      while (!s.step(budgets[i++ % budgets.length])) { /* sliced */ }
      return { seq, s };
    }
    const a = run(mx5, { seed: 11, randomCount: 500 }, [Infinity]), b = run(mx5, { seed: 11, randomCount: 500 }, [Infinity]);
    ok(a.seq.join('|') === b.seq.join('|'), 'deterministic for a seed');
    ok(a.seq.join('|') !== run(mx5, { seed: 12, randomCount: 500 }, [Infinity]).seq.join('|'), 'a different seed gives different samples');
    const sliced = run(mx5, { seed: 11, randomCount: 500 }, [0]);
    ok(sliced.seq.join('|') === a.seq.join('|'), 'slicing the work does not change the samples');
    const total = gf.sampler.skeletonCount(5) + 500;
    ok(a.seq.length === total && a.s.total === total && a.s.progress() === 1, 'count = skeleton + random', [a.seq.length, total]);
    ok(gf.sampler.skeletonCount(5) === 37550, 'skeleton size for five paints (the prototype\'s 37,550)', gf.sampler.skeletonCount(5));
    // weights: nonnegative, sum 1; vertices present
    let good = true;
    const seen = {}, s2 = gf.sampler.create(mx5, { seed: 1, randomCount: 200, onSample(lab, w) {
      let sum = 0; for (let i = 0; i < 5; i++) { if (w[i] < 0 || !isFinite(w[i])) good = false; sum += w[i]; }
      if (!near(sum, 1, 1e-9)) good = false;
      if (w.some((v) => v === 1)) seen[w.indexOf(1)] = true;
    } });
    s2.step(Infinity);
    ok(good, 'every weight vector is nonnegative and sums to 1');
    ok([0, 1, 2, 3, 4].every((i) => seen[i]), 'the skeleton contains every vertex (pure paints)');
    // the sample really is the mixer's colour of those weights
    let match = true;
    const s3 = gf.sampler.create(mx5, { seed: 2, randomCount: 300, onSample(lab, w) { const l = M.mixLab(mx5, Array.from(w), [0, 0, 0]); if (dist(l, lab) > 1e-9) match = false; } });
    s3.step(Infinity);
    ok(match, 'reported colour = mixLab(weights)');
    const f4 = run(mx4, { seed: 5, randomCount: 100 }, [Infinity]);
    ok(f4.seq.length === gf.sampler.skeletonCount(4) + 100 && f4.seq.length > 100, 'works for four paints', f4.seq.length);
    ok(run(mx5, { seed: 1, randomCount: 40, skeleton: false }, [Infinity]).seq.length === 40, 'skeleton can be turned off');
    // random samples cover the middle of the simplex too (not only faces)
    let interior = 0;
    gf.sampler.create(mx5, { seed: 9, randomCount: 2000, skeleton: false, onSample(l, w) { if (w.every((v) => v > 0.001)) interior++; } }).step(Infinity);
    ok(interior > 300, 'random draws include strictly interior mixes', interior);
  }

  section('nearest (voxel table + feature transform)');
  {
    // 1D pass against brute force
    const rnd = seeded(5);
    let pass1ok = true;
    for (let trial = 0; trial < 200; trial++) {
      const len = 1 + Math.floor(rnd() * 30), f = new Float64Array(len), s = new Int32Array(len);
      for (let q = 0; q < len; q++) { f[q] = rnd() < 0.3 ? Math.floor(rnd() * 9) : Infinity; s[q] = q; }
      const od = new Float64Array(len), os = new Int32Array(len);
      gf.nearest.pass1d(f, s, len, od, os, new Int32Array(len), new Float64Array(len + 1));
      for (let q = 0; q < len; q++) {
        let best = Infinity; for (let p = 0; p < len; p++) best = Math.min(best, (q - p) * (q - p) + f[p]);
        if (od[q] !== best) pass1ok = false;
        if (best !== Infinity && (q - os[q]) * (q - os[q]) + f[os[q]] !== best) pass1ok = false;
      }
    }
    ok(pass1ok, '1D transform equals brute force (with empty positions)');
    // whole 3D table against brute force
    const h = 0.1, grid = gf.nearest.createGrid({ min: [0, 0, 0], max: [1, 0.8, 0.6], h, n: 2 });
    const pts = [];
    for (let i = 0; i < 25; i++) { const p = [rnd(), rnd() * 0.8, rnd() * 0.6]; pts.push(p); grid.add(p, [p[0], p[1], p[2]], [0.25, 0.75]); }
    const t = grid.finish();
    ok(t.occupied > 0 && t.occupied <= 25 && grid.dims.join() === t.dims.join(), 'occupied voxels counted', t.occupied);
    const occIds = []; for (let id = 0; id < t.size; id++) if (t.occ[id]) occIds.push(id);
    const idx = (id) => { const k = id % t.dims[2], j = Math.floor(id / t.dims[2]) % t.dims[1], i = Math.floor(id / (t.dims[1] * t.dims[2])); return [i, j, k]; };
    let exact = true, selfOk = true;
    for (let id = 0; id < t.size; id++) {
      const a = idx(id); let best = Infinity;
      occIds.forEach((o) => { const b = idx(o); best = Math.min(best, (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2); });
      const sd = idx(t.seed[id]); const got = (a[0] - sd[0]) ** 2 + (a[1] - sd[1]) ** 2 + (a[2] - sd[2]) ** 2;
      if (got !== best || t.dist2[id] !== best) exact = false;
      if (t.occ[id] && t.seed[id] !== id) selfOk = false;
    }
    ok(exact, 'every voxel points at a nearest occupied voxel (equals brute force)');
    ok(selfOk, 'an occupied voxel points at itself');
    const p = pts[3], id = t.lookup(p[0], p[1], p[2]);
    ok(t.occ[id] === 1 && Math.abs(t.repW[id * 2] - 0.25) < 1e-6 && Math.abs(t.repW[id * 2 + 1] - 0.75) < 1e-6, 'lookup returns a stored representative with its weights');
    ok(t.lookup(-5, 99, 3) >= 0, 'a point outside the box is clamped, not an error');
    // representative = the sample closest to the voxel centre
    const g2 = gf.nearest.createGrid({ min: [0, 0, 0], max: [1, 1, 1], h: 1, n: 1 });
    g2.add([0.9, 0.9, 0.9], [9, 9, 9], [1]); g2.add([0.45, 0.5, 0.55], [5, 5, 5], [1]); g2.add([0.1, 0.1, 0.1], [1, 1, 1], [1]);
    const t2 = g2.finish(), id2 = t2.voxelOf(0.5, 0.5, 0.5);
    ok(t2.repLab[3 * id2] === 5, 'a voxel keeps the sample nearest its centre');
    const empty = gf.nearest.createGrid({ min: [0, 0, 0], max: [1, 1, 1], h: 0.5, n: 1 }).finish();
    ok(empty.occupied === 0 && empty.lookup(0.2, 0.2, 0.2) === -1, 'an empty table answers -1');
  }

  section('apply: pixels, alpha, statistics');
  {
    const r = seeded(21);
    let same = true;
    for (let i = 0; i < 500; i++) {
      const rgb = [Math.floor(r() * 256), Math.floor(r() * 256), Math.floor(r() * 256)], q = gf.apply.srgbToOklab(rgb[0], rgb[1], rgb[2], [0, 0, 0]);
      if (dist(q, C.rgbToOklab(rgb)) > 1e-12) same = false;
    }
    ok(same, 'srgbToOklab equals PM.color.rgbToOklab');
    const g = await gf.engine.build((await src.resolve(SEL5)).paints, COARSE);
    const img = image(4, 1, (x) => [[250, 250, 248, 255], [10, 200, 30, 255], [123, 45, 67, 0], [0, 0, 0, 128]][x]);
    const orig = Uint8ClampedArray.from(img.data);
    const out = await gf.engine.filter(g, img, COARSE);
    ok(img.data.join() === orig.join(), 'the input array is not modified');
    ok(out.data.length === 16 && out.width === 4 && out.height === 1, 'output has the same size');
    ok(out.data[3] === 255 && out.data[7] === 255 && out.data[11] === 0 && out.data[15] === 128, 'alpha is kept exactly');
    ok(out.data[8] === 123 && out.data[9] === 45 && out.data[10] === 67, 'fully transparent pixels are left alone');
    ok(out.stats.pixels === 3, 'transparent pixels are not counted', out.stats.pixels);
    ok(out.stats.maxError >= out.stats.meanError && out.stats.meanError >= 0, 'mean <= max');
    // statistics arithmetic against a direct computation
    const px = randomPixels(2000, 33), o2 = await gf.engine.filter(g, px, Object.assign({}, COARSE, { differDE: 0.05 }));
    let sum = 0, mx = 0, out5 = 0;
    for (let i = 0; i < 2000; i++) {
      const a = C.rgbToOklab([px.data[4 * i], px.data[4 * i + 1], px.data[4 * i + 2]]);
      // find the table's output colour: the representative whose rounded rgb we got
      const d = (() => { let best = Infinity; for (let id = 0; id < g.table.size; id++) { if (!g.table.occ[id]) continue; if (g.table.repRgb[3 * id] === o2.data[4 * i] && g.table.repRgb[3 * id + 1] === o2.data[4 * i + 1] && g.table.repRgb[3 * id + 2] === o2.data[4 * i + 2]) best = Math.min(best, dist(a, [g.table.repLab[3 * id], g.table.repLab[3 * id + 1], g.table.repLab[3 * id + 2]])); } return best; })();
      sum += d; mx = Math.max(mx, d); if (d > 0.05) out5++;
    }
    ok(near(o2.stats.meanError, sum / 2000, 1e-6) && near(o2.stats.maxError, mx, 1e-6) && o2.stats.differ === out5, 'statistics equal a direct computation', [o2.stats.meanError, sum / 2000, o2.stats.differ, out5]);
    ok(o2.stats.differDE === 0.05 && near(o2.stats.differShare, out5 / 2000, 1e-12), 'differ share = differing / pixels');
  }

  section('engine: containment, accuracy, cache (coarse settings)');
  for (const [label, sel] of [['five paints', SEL5], ['four paints (no black)', SEL4]]) {
    const resolved = await src.resolve(sel), g = await gf.engine.build(resolved.paints, COARSE), t = g.table, n = g.mixer.n;
    ok(t.occupied > 1000, label + ': a table with many colours', t.occupied);
    // containment: every stored colour is the exact mix of its stored weights, and the stored bytes are that colour as sRGB
    let worst = 0, worstRgb = 0, badW = 0;
    for (let id = 0; id < t.size; id++) {
      if (!t.occ[id]) continue;
      const w = Array.from(t.repW.subarray(id * n, id * n + n)), lab = M.mixLab(g.mixer, w, [0, 0, 0]);
      worst = Math.max(worst, dist(lab, [t.repLab[3 * id], t.repLab[3 * id + 1], t.repLab[3 * id + 2]]));
      const disp = M.mixDisplay(g.mixer, w).rgb;
      for (let c = 0; c < 3; c++) worstRgb = Math.max(worstRgb, Math.abs(disp[c] - t.repRgb[3 * id + c]));
      if (w.some((v) => v < -1e-6) || !near(w.reduce((a, b) => a + b, 0), 1, 1e-5)) badW++;
    }
    ok(worst < 1e-4, label + ': every stored colour = mixLab of its stored weights', worst);
    ok(worstRgb <= 1, label + ': stored sRGB bytes = that mix, displayed', worstRgb);
    ok(badW === 0, label + ': stored weights are valid shares');
    // every output pixel of a random image is one of those colours
    const palette = new Set();
    for (let id = 0; id < t.size; id++) if (t.occ[id]) palette.add(t.repRgb[3 * id] * 65536 + t.repRgb[3 * id + 1] * 256 + t.repRgb[3 * id + 2]);
    const px = randomPixels(20000, 77), out = await gf.engine.filter(g, px, COARSE);
    let allIn = true;
    for (let i = 0; i < 20000; i++) if (!palette.has(out.data[4 * i] * 65536 + out.data[4 * i + 1] * 256 + out.data[4 * i + 2])) allIn = false;
    ok(allIn, label + ': every output pixel is a mixable colour (20,000 random pixels)');
    // a colour that IS mixable comes back within the voxel error
    const r = seeded(41); let maxErr = 0;
    for (let i = 0; i < 300; i++) {
      const w = [0, 0, 0, 0, 0].slice(0, n).map(() => -Math.log(1 - r()));
      const d = M.mixDisplay(g.mixer, w), rgb = d.rgb.map((v) => Math.round(v)), o = await gf.engine.filter(g, image(1, 1, () => rgb), COARSE);
      maxErr = Math.max(maxErr, dist(C.rgbToOklab(rgb), C.rgbToOklab([o.data[0], o.data[1], o.data[2]])));
    }
    ok(maxErr < 0.02 * Math.sqrt(3) + 0.004, label + ': mixable colours come back within the voxel diagonal', maxErr);
    // white and every primary come back (nearly) unchanged
    const solids = g.paints.map((p) => p.hex);
    let solidErr = 0;
    for (const hex of solids) {
      const rgb = rgbOf(hex), o = await gf.engine.filter(g, image(1, 1, () => rgb), COARSE);
      solidErr = Math.max(solidErr, dist(C.rgbToOklab(rgb), C.rgbToOklab([o.data[0], o.data[1], o.data[2]])));
    }
    ok(solidErr < 0.035, label + ': the paints\' own colours come back nearly unchanged', solidErr);
    // cache
    const again = await gf.engine.build(resolved.paints, COARSE);
    ok(again.cached === true && again.table === t, label + ': same paints and settings: cached table');
  }
  {
    const p5 = (await src.resolve(SEL5)).paints, p4 = (await src.resolve(SEL4)).paints;
    const g5 = await gf.engine.build(p5, COARSE), g4 = await gf.engine.build(p4, COARSE);
    ok(g5.key !== g4.key && g5.table !== g4.table, 'black on / off are different tables');
    const black = image(1, 1, () => [0, 0, 0]);
    const o5 = await gf.engine.filter(g5, black, COARSE), o4 = await gf.engine.filter(g4, black, COARSE);
    const L = (o) => C.rgbToOklab([o.data[0], o.data[1], o.data[2]])[0];
    ok(L(o5) < L(o4) - 0.01, 'black paint makes darker output possible', [L(o5), L(o4)]);
    ok(L(o4) > 0.1, 'without black, pure black is not reachable (output is lighter than black)', L(o4));
    const fine = await gf.engine.build(p5, Object.assign({}, COARSE, { seed: 8 }));
    ok(fine.key !== g5.key && !fine.cached, 'a different setting rebuilds');
    const before = gf.engine.cacheSize;
    for (let s = 100; s < 106; s++) await gf.engine.build(p5, Object.assign({}, COARSE, { seed: s, randomSamples: 2000 }));
    ok(gf.engine.cacheSize <= before && gf.engine.cacheSize <= 3, 'the cache stays small', gf.engine.cacheSize);
    let progress = [];
    await gf.engine.build(p5, Object.assign({}, COARSE, { seed: 999, randomSamples: 3000, sliceMs: 0, onProgress: (f) => progress.push(f) }));
    ok(progress.length > 3 && progress[0] === 0 && progress[progress.length - 1] === 1 && progress.every((v, i) => !i || v >= progress[i - 1]), 'progress goes 0 -> 1 in order', progress.length);
    let threw = '';
    try { await gf.engine.build([p5[0]], COARSE); } catch (e) { threw = e.message; }
    ok(/two paints/.test(threw), 'one paint is refused');
    threw = '';
    try { await gf.engine.build([{ hex: '#123456', scatter: 1 }, p5[0]], COARSE); } catch (e) { threw = e.message; }
    ok(/no spectrum/.test(threw), 'a paint without a spectrum is refused with a clear message', threw);
  }

  section('engine: the metric is replaceable');
  {
    const p5 = (await src.resolve(SEL5)).paints;
    gf.metrics.register({ name: 'test-l4', toSpace(lab, out) { out[0] = lab[0] * 4; out[1] = lab[1]; out[2] = lab[2]; return out; } });
    const plain = await gf.engine.build(p5, COARSE), weighted = await gf.engine.build(p5, Object.assign({}, COARSE, { metric: 'test-l4' }));
    ok(plain.key !== weighted.key, 'metric is part of the cache key');
    const px = randomPixels(1500, 61), a = await gf.engine.filter(plain, px, COARSE), b = await gf.engine.filter(weighted, px, COARSE);
    let dlA = 0, dlB = 0, dA = 0, dB = 0;
    for (let i = 0; i < 1500; i++) {
      const o = C.rgbToOklab([px.data[4 * i], px.data[4 * i + 1], px.data[4 * i + 2]]);
      const x = C.rgbToOklab([a.data[4 * i], a.data[4 * i + 1], a.data[4 * i + 2]]), y = C.rgbToOklab([b.data[4 * i], b.data[4 * i + 1], b.data[4 * i + 2]]);
      dlA += Math.abs(o[0] - x[0]); dlB += Math.abs(o[0] - y[0]); dA += dist(o, x); dB += dist(o, y);
    }
    ok(dlB < dlA, 'weighting lightness 4x keeps lightness closer', [dlA / 1500, dlB / 1500]);
    ok(dA <= dB + 1e-9, 'plain Oklab nearest has the smaller plain Oklab error', [dA / 1500, dB / 1500]);
    // outputs of the weighted metric are still real mixes
    const t = weighted.table; let worst = 0;
    for (let id = 0; id < t.size; id += 7) if (t.occ[id]) { const w = Array.from(t.repW.subarray(id * 5, id * 5 + 5)); worst = Math.max(worst, dist(M.mixLab(weighted.mixer, w, [0, 0, 0]), [t.repLab[3 * id], t.repLab[3 * id + 1], t.repLab[3 * id + 2]])); }
    ok(worst < 1e-4, 'still contained under another metric', worst);
  }

  section('engine: a colour source that computes its own spectrum (the seam for custom colours)');
  {
    // stub: a "custom" colour with a made-up spectrum registered at runtime, resolved through the same interface
    const base = (await src.resolve(SEL5)).paints;
    const hex = '#3A7D44';
    PM.SPECTRA.KS[hex] = PM.SPECTRA.KS[base[1].hex].map((v, i) => v * (1 + (i % 5) * 0.1)); // any positive K/S table
    gf.sources.register({
      name: 'stub', status: () => '', catalog: () => [], validate: () => '',
      async resolve(sel) { await gf.util.yieldNow(); return { paints: [{ name: 'Custom', hex, scatter: 0.2, role: '' }, base[0], base[2], base[3]], primaries: [], white: base[3], black: null }; },
    });
    const r = await gf.sources.get('stub').resolve({});
    const g = await gf.engine.build(r.paints, COARSE);
    ok(g.table.occupied > 1000 && g.mixer.n === 4, 'the engine builds a table from a source other than presets');
    const own = M.mixDisplay(g.mixer, [1, 0, 0, 0]).rgb.map((v) => Math.round(v));
    const o = await gf.engine.filter(g, image(1, 1, () => own), COARSE);
    ok(dist(C.rgbToOklab(own), C.rgbToOklab([o.data[0], o.data[1], o.data[2]])) < 0.035, 'the custom paint\'s own colour is reproduced');
    delete PM.SPECTRA.KS[hex];
  }

  section('accuracy against the mixing tool\'s own solver, and speed (shipped settings)');
  {
    const r5 = await src.resolve(SEL5), t0 = Date.now();
    const g = await gf.engine.build(r5.paints, SHIPPED), buildMs = Date.now() - t0;
    ok(g.table.occupied > 10000 && g.table.occupied < 14000, 'shipped table size is near the prototype\'s 11.6k voxels', g.table.occupied);
    ok(buildMs < 15000, 'build time under 15 s (' + buildMs + ' ms)', buildMs);
    const px = randomPixels(120, 5), out = await gf.engine.filter(g, px, SHIPPED);
    let maxExcess = -1, maxReach = 0;
    for (let i = 0; i < 120; i++) {
      const target = C.rgbToOklab([px.data[4 * i], px.data[4 * i + 1], px.data[4 * i + 2]]);
      const got = dist(target, C.rgbToOklab([out.data[4 * i], out.data[4 * i + 1], out.data[4 * i + 2]]));
      if (i < 40) { // the solver is the independent oracle (1% lattice hill-climb, same paints, same order)
        const best = PM.solver.solve(g.mixer, target).dE;
        maxExcess = Math.max(maxExcess, got - best - 0.0);
      }
    }
    ok(maxExcess < 0.012, 'never more than 0.012 farther than the mixing tool\'s solver (40 random targets)', maxExcess);
    const r = seeded(99);
    for (let i = 0; i < 300; i++) {
      const w = [0, 0, 0, 0, 0].map(() => -Math.log(1 - r())), rgb = M.mixDisplay(g.mixer, w).rgb.map((v) => Math.round(v));
      const o = await gf.engine.filter(g, image(1, 1, () => rgb), SHIPPED);
      maxReach = Math.max(maxReach, dist(C.rgbToOklab(rgb), C.rgbToOklab([o.data[0], o.data[1], o.data[2]])));
    }
    ok(maxReach < 0.012, 'mixable colours come back within 0.012 (prototype: max 0.0084)', maxReach);
    // 4 million pixels (a 2000 x 2000 image)
    const big = image(2000, 2000, (x, y) => [(x * 255 / 1999) | 0, (y * 255 / 1999) | 0, ((x + y) * 127 / 3998) | 0]);
    const t1 = Date.now(), bo = await gf.engine.filter(g, big, SHIPPED), ms = Date.now() - t1;
    ok(bo.data.length === 16000000 && ms < 8000, '2000 x 2000 pixels filtered in under 8 s (' + ms + ' ms)', ms);
    const rnd4 = randomPixels(4000000, 123), t2 = Date.now();
    await gf.engine.filter(g, rnd4, SHIPPED);
    const ms2 = Date.now() - t2;
    ok(ms2 < 10000, '4 million random pixels (worst case for the run cache) in under 10 s (' + ms2 + ' ms)', ms2);
    console.log('  (4M random pixels ' + ms2 + ' ms)');
    console.log('  (build ' + buildMs + ' ms, 4M pixels ' + ms + ' ms, ' + g.table.occupied + ' voxels)');
  }

  section('tone: the brightness fit (profile, analysis, curves)');
  {
    const LIGHT_NO_BLACK = { source: 'presets', primaries: ['Alizarin Crimson Hue', 'Lemon Yellow Hue', 'Cerulean Blue Hue'], black: false };
    const TONE_BUILD = { voxel: 0.01, randomSamples: 250000, seed: 7, sliceMs: 1000 };
    const T = gf.tone, g = await gf.engine.build((await src.resolve(LIGHT_NO_BLACK)).paints, TONE_BUILD), t = g.table;
    const prof = g.profile;
    // profile = brute force over the representatives
    let dk = Infinity, lt = -Infinity, n = 0;
    for (let id = 0; id < t.size; id++) if (t.occ[id]) { dk = Math.min(dk, t.repLab[3 * id]); lt = Math.max(lt, t.repLab[3 * id]); n++; }
    ok(prof.darkest === dk && prof.lightest === lt, 'profile: darkest / lightest equal a scan of the table', [prof.darkest, dk]);
    ok(Array.from(prof.slices.counts).reduce((a, b) => a + b, 0) === n && n === t.occupied, 'profile: slice counts add up to the occupied voxels');
    ok(prof.darkest > 0.35 && prof.darkest < 0.45, 'light trio without black: the darkest mixable colour is light (about 0.405)', prof.darkest);
    ok(prof.effDark >= prof.darkest && prof.effLight <= prof.lightest && prof.effDark < prof.effLight, 'effective range lies inside the full range', [prof.effDark, prof.effLight]);
    ok(prof.effDark > prof.darkest && prof.effDark < 0.5, 'and its dark end is a little lighter than the darkest colour', [prof.darkest, prof.effDark]);
    ok(T.targetRange(prof, { toneRange: 'darkest' }).join() === [prof.darkest, prof.lightest].join() && T.targetRange(prof, { toneRange: 'effective' })[0] === prof.effDark, 'targetRange follows config.toneRange');

    // analyze
    const rnd = seeded(14), an = 5000, a = new Uint8ClampedArray(an * 4), Ls = [];
    for (let i = 0; i < an; i++) { a[4 * i] = rnd() * 256; a[4 * i + 1] = rnd() * 256; a[4 * i + 2] = rnd() * 256; a[4 * i + 3] = 255; Ls.push(C.rgbToOklab([a[4 * i], a[4 * i + 1], a[4 * i + 2]])[0]); }
    const st = T.analyze({ data: a, width: an, height: 1 });
    Ls.sort((x, y) => x - y);
    ok(st.count === an && st.step === 1 && near(st.lo, Ls[Math.floor(0.005 * an)], 0.003) && near(st.hi, Ls[Math.floor(0.995 * an)], 0.003), 'analyze: percentiles equal the sorted values', [st.lo, Ls[Math.floor(0.005 * an)], st.hi, Ls[Math.floor(0.995 * an)]]);
    ok(near(st.min, Ls[0], 1e-9) && near(st.max, Ls[an - 1], 1e-9), 'analyze: min and max');
    const half = new Uint8ClampedArray(an * 8);
    half.set(a, 0); for (let i = 0; i < an; i++) { half[an * 4 + 4 * i] = 255; half[an * 4 + 4 * i + 3] = 0; } // the same pixels plus as many transparent white ones
    const st2 = T.analyze({ data: half, width: an * 2, height: 1 });
    ok(st2.count === an && st2.lo === st.lo && st2.hi === st.hi, 'analyze: transparent pixels are ignored');
    const flat = T.analyze(image(50, 50, () => [90, 90, 90]));
    ok(flat.count === 2500 && near(flat.lo, flat.hi, 0.001), 'analyze: a flat image has lo = hi', [flat.lo, flat.hi]);
    const bigImg = image(2000, 2000, (x, y) => [x & 255, y & 255, 77]), t0 = Date.now(), bst = T.analyze(bigImg), ams = Date.now() - t0;
    ok(bst.count <= 300000 && bst.count > 150000 && bst.step === 4, 'analyze: a 4M-pixel image is measured on a grid of about 250k pixels', [bst.count, bst.step]);
    ok(ams < 300, 'analyze: a 2000 x 2000 image takes under 300 ms (' + ams + ' ms)', ams);
    ok(T.analyze(image(3, 3, () => [1, 2, 3, 0])).count === 0, 'analyze: all transparent -> empty');
    ok(T.analyze(bigImg).hist.join() === bst.hist.join(), 'analyze is deterministic');

    // the curve, on made-up statistics and a made-up gamut so the numbers are exact
    const fake = { darkest: 0.40, lightest: 0.98, effDark: 0.42, effLight: 0.97, slices: null };
    const O = { toneRange: 'effective', toneMinSpan: 0.05 };
    const stat = (lo, hi) => ({ count: 100, lo, hi, min: lo, max: hi, hist: null });
    const grid = Array.from({ length: 2001 }, (_, i) => i / 2000);
    const idc = T.identityCurve();
    ok(idc.identity && grid.every((L) => idc.lut[Math.round(L * idc.lutSize)] === Math.round(L * idc.lutSize) / idc.lutSize), 'identityCurve: identity');
    const str = T.fit(stat(0.05, 0.99), fake, O);
    let mono3 = true; for (let i = 1; i < grid.length; i++) if (str.analytic(grid[i]) < str.analytic(grid[i - 1]) - 1e-12) mono3 = false;
    ok(near(str.analytic(0.05), 0.42, 1e-12) && near(str.analytic(0.99), 0.97, 1e-12) && mono3 && near(str.analytic(0.52), 0.695, 1e-9), 'fit: lo -> dark end, hi -> light end, linear, monotone', str.analytic(0.52));
    ok(str.analytic(0) === 0.42 && str.analytic(1) === 0.97, 'fit: beyond lo and hi the ends hold');
    ok(near(T.fit(stat(0.55, 0.65), fake, O).analytic(0.55), 0.42, 1e-12), 'fit also expands a low-contrast image');
    const fl = T.fit(stat(0.50, 0.52), fake, O);
    ok(fl.identity && fl.params.skipped === 'flat', 'fit: a nearly flat image is left alone');
    ok(T.fit({ count: 0, lo: 0, hi: 0 }, fake, O).identity, 'an empty analysis gives the identity curve');
    ok(T.describe(str, stat(0.05, 0.99)).indexOf('0.05 to 0.99') >= 0 && /nearly flat/.test(T.describe(fl, stat(0.5, 0.52))) && T.describe(T.fit({ count: 0, lo: 0, hi: 0 }, fake, O), stat(0, 0)) === '', 'describe() sentences');
    let bakeErr = 0; const rr = seeded(3);
    for (let i = 0; i < 2000; i++) { const L = rr(), o3 = str.map([L, 0.1, -0.2], [0, 0, 0]); bakeErr = Math.max(bakeErr, Math.abs(o3[0] - str.analytic(L))); if (o3[1] !== 0.1 || o3[2] !== -0.2) bakeErr = 9; }
    ok(bakeErr < 1e-3, 'the baked table follows the analytic curve within 1e-3, and a, b pass through', bakeErr);
    ok(gf.config.toneRange === 'effective' && gf.tone.modes === undefined, 'defaults: the effective range; there is one brightness fit, no mode registry');

    // pipeline: a grey ramp through the light trio WITHOUT black
    const ramp = image(256, 1, (x) => [x, x, x]);
    const Lout = (o, i) => C.rgbToOklab([o.data[4 * i], o.data[4 * i + 1], o.data[4 * i + 2]])[0];
    const plateau = (o) => { const m = {}; let best = 0; for (let i = 0; i < 256; i++) { const k = o.data[4 * i] + ',' + o.data[4 * i + 1] + ',' + o.data[4 * i + 2]; m[k] = (m[k] || 0) + 1; best = Math.max(best, m[k]); } return best / 256; };
    const distinct = (o, from, to) => new Set(Array.from({ length: to - from }, (_, i) => o.data.slice(4 * (from + i), 4 * (from + i) + 3).join())).size;
    const oPlain = await gf.engine.filter(g, ramp, { curve: PLAIN }), oStr = await gf.engine.filter(g, ramp);
    ok(plateau(oPlain) >= 0.25, 'without the fit about a third of the ramp collapses to one colour (the problem)', plateau(oPlain));
    let nonDec = true; for (let i = 1; i < 256; i++) if (Lout(oStr, i) < Lout(oStr, i - 1) - 0.004) nonDec = false;
    ok(nonDec, 'with the fit the output lightness never goes down along the ramp');
    ok(plateau(oStr) < 0.07, 'far fewer collapsed pixels than without the fit (under 7%)', [plateau(oStr), plateau(oPlain)]);
    ok(distinct(oStr, 0, 26) >= 4 * distinct(oPlain, 0, 26) && distinct(oStr, 0, 26) >= 4, 'the darkest tenth keeps several distinct colours (without the fit: ' + distinct(oPlain, 0, 26) + ')', [distinct(oStr, 0, 26), distinct(oPlain, 0, 26)]);
    ok(Lout(oStr, 0) < prof.effDark + 0.04 && Lout(oStr, 255) > prof.effLight - 0.04, 'the darkest and lightest ramp ends land at the ends of the paints\' range', [Lout(oStr, 0), Lout(oStr, 255), prof.effDark, prof.effLight]);
    ok(/Brightness fitted/.test(oStr.tone.text) && !oStr.tone.identity && oPlain.tone.text === '' && oPlain.tone.identity && oStr.tone.mode === undefined, 'the result says what was done');
    // containment, with and without the fit
    const palette = new Set();
    for (let id = 0; id < t.size; id++) if (t.occ[id]) palette.add(t.repRgb[3 * id] * 65536 + t.repRgb[3 * id + 1] * 256 + t.repRgb[3 * id + 2]);
    for (const [name, oo] of [['plain', { curve: PLAIN }], ['fitted', {}]]) {
      const px = randomPixels(15000, 202), o = await gf.engine.filter(g, px, oo);
      let all = true; for (let i = 0; i < 15000; i++) if (!palette.has(o.data[4 * i] * 65536 + o.data[4 * i + 1] * 256 + o.data[4 * i + 2])) all = false;
      ok(all, name + ': every output pixel is still a mixable colour');
    }
    // statistics: error is against the ORIGINAL pixel, also when the lightness was moved
    const px = randomPixels(3000, 17), so = await gf.engine.filter(g, px, { differDE: 0.05 });
    const stats = T.analyze(px), curve = T.fit(stats, g.profile, gf.config);
    let sum = 0, mx = 0, df = 0;
    for (let i = 0; i < 3000; i++) {
      const lab = C.rgbToOklab([px.data[4 * i], px.data[4 * i + 1], px.data[4 * i + 2]]), adj = curve.map(lab, [0, 0, 0]);
      const id = g.table.lookup(adj[0], adj[1], adj[2]), d = dist(lab, [g.table.repLab[3 * id], g.table.repLab[3 * id + 1], g.table.repLab[3 * id + 2]]);
      sum += d; mx = Math.max(mx, d); if (d > 0.05) df++;
    }
    ok(near(so.stats.meanError, sum / 3000, 1e-6) && near(so.stats.maxError, mx, 1e-6) && so.stats.differ === df, 'statistics are measured against the original pixels', [so.stats.meanError, sum / 3000, so.stats.differ, df]);
    // transparent pixels do not influence the fit
    const opaque = randomPixels(4000, 9), mixed = { data: new Uint8ClampedArray(8000 * 4), width: 8000, height: 1 };
    mixed.data.set(opaque.data, 0); for (let i = 4000; i < 8000; i++) { mixed.data[4 * i] = 3; mixed.data[4 * i + 1] = 3; mixed.data[4 * i + 2] = 3; mixed.data[4 * i + 3] = 0; }
    const m1 = await gf.engine.filter(g, opaque, {}), m2 = await gf.engine.filter(g, mixed, {});
    ok(m1.tone.params.lo === m2.tone.params.lo && m1.tone.params.hi === m2.tone.params.hi && m1.data.join() === m2.data.slice(0, 16000).join(), 'transparent pixels are ignored by the fit and the output of the others is unchanged');
    // cost
    const rnd4 = randomPixels(4000000, 5), tN = Date.now();
    await gf.engine.filter(g, rnd4, { curve: PLAIN });
    const msN = Date.now() - tN, tS = Date.now();
    await gf.engine.filter(g, rnd4, {});
    const msS = Date.now() - tS;
    ok(msS < msN * 1.4 + 400, '4M random pixels: the fit costs little more than the plain filter (' + msS + ' ms vs ' + msN + ' ms)', [msS, msN]);
    console.log('  (tone: 4M pixels plain ' + msN + ' ms, fitted ' + msS + ' ms, analyze 2000x2000 ' + ams + ' ms; light trio no black: darkest ' + prof.darkest.toFixed(3) + ', effective ' + prof.effDark.toFixed(3) + '..' + prof.effLight.toFixed(3) + ')');
  }

  section('custom colours: spectrum from a hex, scatter calibrated in the browser (no Spectral.js, no Mixbox)');
  {
    const SP = gf.spectrum, SC = gf.scatter, CCOL = gf.customcolor;
    const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    // every preset colour is reproduced by its sigmoid spectrum (a single paint at weight 1 shows the paint's own colour)
    let worst = 0, worstRes = 0;
    for (const p of PM.paletteColors) {
      const f = SP.fit(rgbOf(p.hex));
      PM.SPECTRA.KS['#TMP' + p.hex.slice(1)] = f.ks;
      const lab = M.mixDisplay(M.makeMixer([{ hex: '#TMP' + p.hex.slice(1), scatter: 1 }]), [1]).lab;
      worst = Math.max(worst, dist(lab, C.rgbToOklab(rgbOf(p.hex)))); worstRes = Math.max(worstRes, f.residual);
      delete PM.SPECTRA.KS['#TMP' + p.hex.slice(1)];
    }
    ok(worst < 0.012 && worstRes < 1e-5, 'sigmoid spectra reproduce all preset colours (the fit is exact; the small error is the same lift of channels below 6 that the shipped spectra have; worst Oklab error ' + worst.toFixed(5) + ', residual ' + worstRes.toExponential(1) + ')', [worst, worstRes]);
    const rr = seeded(77); let bad = 0, maxRes = 0, maxIt = 0;
    for (let i = 0; i < 300; i++) { const rgb = [Math.floor(rr() * 256), Math.floor(rr() * 256), Math.floor(rr() * 256)], f = SP.fit(rgb); maxRes = Math.max(maxRes, f.residual); maxIt = Math.max(maxIt, f.iterations); if (f.residual > 5e-4 || !f.ks.every((v) => isFinite(v) && v >= 0)) bad++; }
    ok(bad === 0, '300 random colours: the fit converges, K/S finite and non-negative (worst residual ' + maxRes.toExponential(1) + ', up to ' + maxIt + ' iterations)', [bad, maxRes]);
    const corners = [[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [0, 255, 255], [255, 0, 255], [6, 6, 6], [128, 128, 128], [1, 2, 3], [254, 254, 254]];
    ok(corners.every((c) => SP.fit(c).residual < 2e-3), 'corners, greys and near-black/white all converge', corners.map((c) => SP.fit(c).residual.toExponential(1)).join(' '));
    const t0 = Date.now(); for (let i = 0; i < 200; i++) SP.fit([i, 255 - i, (i * 7) % 256]); const per = (Date.now() - t0) / 200;
    ok(per < 3, 'a fit takes under 3 ms (' + per.toFixed(2) + ' ms)', per);
    const hx = '#3A7D44'; delete PM.SPECTRA.KS[hx];
    const ks1 = SP.register(hx), ks2 = SP.register(hx);
    ok(ks1 === ks2 && PM.SPECTRA.KS[hx] === ks1 && ks1.length === 38, 'register() adds the table once and returns it');
    const presetKs = PM.SPECTRA.KS[PM.paletteColors[0].hex]; SP.register(PM.paletteColors[0].hex);
    ok(PM.SPECTRA.KS[PM.paletteColors[0].hex] === presetKs, 'register() never replaces a shipped spectrum');
    delete PM.SPECTRA.KS[hx];

    // scatter
    const rows = PM.paletteColors.map((p) => ({ p, c: SC.calibrate(p.hex) }));
    ok(rows.every((r) => isFinite(r.c.scatter) && r.c.scatter > 0.003 && r.c.scatter < 3 && r.c.residual < 0.09), 'calibrated scatters are positive, finite and inside the search range, residual under 0.09', rows.map((r) => [r.p.name, +r.c.scatter.toFixed(3), +r.c.residual.toFixed(3)]));
    ok(rows.filter((r) => !r.p.role).every((r) => { const q = r.c.scatter / r.p.scatter; return q > 0.45 && q < 2.2; }), 'the six presets re-derived without Mixbox land within a factor of 2.2 of their fitted scatter', rows.filter((r) => !r.p.role).map((r) => +(r.c.scatter / r.p.scatter).toFixed(2)));
    ok(SC.calibrate('#3A7D44').scatter === SC.calibrate('#3A7D44').scatter && SC.calibrate('#3A7D44', { seed: 3 }).scatter > 0, 'deterministic; another seed also works');
    const calMs = (() => { const t = Date.now(); SC.calibrate('#7A3B9C', { seed: 99 }); return Date.now() - t; })();
    ok(calMs < 600, 'a calibration takes under 0.6 s (' + calMs + ' ms)', calMs);
    // the scatter scales the weight: equal to mixing with that scatter directly (the trick the search relies on)
    {
      const hex2 = '#7A3B9C', s = 0.37, pa = PM.paletteColors[2];
      const direct = M.mixDisplay(M.makeMixer([{ hex: hex2, scatter: s }, { hex: pa.hex, scatter: pa.scatter }]), [0.4, 0.6]).lab;
      const trick = M.mixDisplay(M.makeMixer([{ hex: hex2, scatter: 1 }, { hex: pa.hex, scatter: pa.scatter }]), [0.4 * s, 0.6]).lab;
      ok(dist(direct, trick) < 1e-9, 'scatter s with weight w equals scatter 1 with weight w * s');
    }
    // held out: 30 random new colours, mixes with presets vs the plain RGB mix the scatter was calibrated against
    {
      const R3 = seeded(2024), errs = [];
      for (let i = 0; i < 30; i++) {
        const L = 0.25 + 0.6 * R3(), c = 0.03 + 0.2 * R3(), h = 360 * R3(), rgb = C.oklabToDisplay(L, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)).rgb.map(Math.round), hex = C.rgbToHex(rgb);
        const sc = SC.calibrate(hex).scatter;
        for (let k = 0; k < 20; k++) {
          const partner = PM.paletteColors[Math.floor(R3() * PM.paletteColors.length)], t = 0.15 + 0.7 * R3();
          const km = M.mixDisplay(M.makeMixer([{ hex, scatter: sc }, { hex: partner.hex, scatter: partner.scatter }]), [t, 1 - t]).lab;
          errs.push(dist(km, C.rgbToOklab(SC.powerMean([rgb, rgbOf(partner.hex)], [t, 1 - t], 0.8))));
        }
      }
      const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
      ok(mean < 0.075, '30 unseen colours: their Kubelka-Munk mixes stay within 0.075 (mean Oklab) of the RGB mix they were calibrated to', mean);
    }

    // the colour source and the custom colour
    ok(CCOL.hexOf({ hex: '#abc' }) === '#AABBCC' && CCOL.hexOf({ hex: 'nope' }) === null && CCOL.hexOf(null) === null && CCOL.nameOf('#254859') === 'Custom (37, 72, 89)', 'customcolor: hex normalisation and names');
    const pa = await CCOL.paint({ hex: '#254859' });
    ok(pa.name === 'Custom (37, 72, 89)' && pa.hex === '#254859' && pa.role === '' && pa.custom === true && pa.scatter > 0 && PM.SPECTRA.KS['#254859'], 'customcolor.paint: a paint with a name, a scatter and a registered spectrum', pa);
    const bad1 = await CCOL.paint({ hex: 'zz' }).then(() => '', (e) => e.message);
    ok(/not a valid RGB/.test(bad1), 'a bad hex is refused');
    const selC = { source: 'presets', primaries: ['Cadmium Red Pale Hue', 'Hansa Yellow', { hex: '#254859', h: 200, s: 58, v: 35 }], black: true };
    ok(src.validate(selC) === '', 'a selection with a dragged colour validates', src.validate(selC));
    ok(/twice/.test(src.validate({ source: 'presets', primaries: ['Hansa Yellow', 'Cadmium Red Pale Hue', { hex: '#FCD300' }], black: true })), 'a dragged colour equal to a chosen preset counts as a duplicate (by hex)');
    ok(/twice/.test(src.validate({ source: 'presets', primaries: ['Hansa Yellow', { hex: '#112233' }, { hex: '#112233' }], black: true })), 'two dragged colours with the same hex are a duplicate');
    ok(/valid RGB/.test(src.validate({ source: 'presets', primaries: ['Hansa Yellow', 'Ultramarine', { hex: 'xyz' }], black: true })), 'an invalid dragged colour is reported');
    const res = await src.resolve(selC);
    ok(res.paints.length === 5 && res.paints[2].custom === true && res.paints[2].name === 'Custom (37, 72, 89)' && res.paints[3].role === 'white' && res.paints[4].role === 'black', 'resolve: presets and the custom paint, then white and black', res.paints.map((p) => p.name));
    const res4 = await src.resolve(Object.assign({}, selC, { black: false }));
    ok(res4.paints.length === 4, 'and without black');
    const asPreset = await src.resolve({ source: 'presets', primaries: ['Cadmium Red Pale Hue', 'Hansa Yellow', { hex: '#190059' }], black: true });
    ok(asPreset.paints[2].name === 'Ultramarine' && asPreset.paints[2].scatter === PM.paletteColors.find((q) => q.name === 'Ultramarine').scatter && !asPreset.paints[2].custom, 'a dragged colour that equals a preset hex is that preset (shipped spectrum, fitted scatter)');
    // the black paint: false, true (the preset) or a black of another lightness
    ok(src.blackColor() && src.blackColor().hex === '#292421' && src.blackColor().name === 'Ivory Black', 'the colour source names the preset black');
    const SB = { source: 'presets', primaries: ['Cadmium Red Pale Hue', 'Hansa Yellow', 'Ultramarine'] };
    ok(src.validate(Object.assign({ black: false }, SB)) === '' && src.validate(Object.assign({ black: true }, SB)) === '' && src.validate(Object.assign({ black: { hex: '#101010', v: 0.18 } }, SB)) === '', 'black: false, true and a custom pick all validate');
    ok(/black paint is not a valid/.test(src.validate(Object.assign({ black: { hex: 'nope' } }, SB))), 'a black that is not a colour is reported');
    const rb = await src.resolve(Object.assign({ black: { hex: '#050505', h: 80, s: 3, v: 0.05 } }, SB));
    ok(rb.paints.length === 5 && rb.paints[4].role === 'black' && rb.black === rb.paints[4] && rb.paints[4].custom === true && /^Black \(5, 5, 5\)$/.test(rb.paints[4].name) && rb.paints[4].scatter > 0 && PM.SPECTRA.KS['#050505'], 'resolve: a custom black is the fifth paint with the role black, a spectrum and a scatter', rb.paints.map((q) => q.name));
    const rp = await src.resolve(Object.assign({ black: { hex: '#292421' } }, SB));
    ok(!rp.paints[4].custom && rp.paints[4].name === 'Ivory Black' && rp.paints[4].scatter === PM.paletteColors.find((q) => q.role === 'black').scatter, 'a black with the preset\'s hex is the preset (its fitted scatter)');
    ok((await src.resolve(Object.assign({ black: false }, SB))).paints.length === 4 && (await src.resolve(Object.assign({ black: true }, SB))).paints[4].name === 'Ivory Black', 'false: four paints; true: the preset black');
    // a blacker black reaches darker colours
    const gB0 = await gf.engine.build((await src.resolve(Object.assign({ black: true }, SB))).paints, { voxel: 0.02, randomSamples: 30000, seed: 7, sliceMs: 1000 });
    const gB1 = await gf.engine.build(rb.paints, { voxel: 0.02, randomSamples: 30000, seed: 7, sliceMs: 1000 });
    ok(gB1.profile.darkest < gB0.profile.darkest - 0.03, 'with a true black the darkest mixable colour is darker than with the preset black (' + gB0.profile.darkest.toFixed(3) + ' -> ' + gB1.profile.darkest.toFixed(3) + ')', [gB0.profile.darkest, gB1.profile.darkest]);
    const gC = await gf.engine.build(res.paints, { voxel: 0.02, randomSamples: 30000, seed: 7, sliceMs: 1000 });
    ok(gC.table.occupied > 1000, 'the engine builds a table with a custom paint');
    const palC = new Set();
    for (let id = 0; id < gC.table.size; id++) if (gC.table.occ[id]) palC.add(gC.table.repRgb[3 * id] * 65536 + gC.table.repRgb[3 * id + 1] * 256 + gC.table.repRgb[3 * id + 2]);
    const rpx = randomPixels(8000, 91), ro = await gf.engine.filter(gC, rpx, { curve: PLAIN });
    let allIn = true; for (let i = 0; i < 8000; i++) if (!palC.has(ro.data[4 * i] * 65536 + ro.data[4 * i + 1] * 256 + ro.data[4 * i + 2])) allIn = false;
    ok(allIn, 'filtering with a custom paint: every output pixel is a mixable colour');
    const own = M.mixDisplay(gC.mixer, [0, 0, 1, 0, 0]).rgb.map((v) => Math.round(v)), po = await gf.engine.filter(gC, image(1, 1, () => own), { curve: PLAIN });
    ok(dist(C.rgbToOklab(own), C.rgbToOklab([po.data[0], po.data[1], po.data[2]])) < 0.035, 'the custom paint\'s own colour comes back nearly unchanged');
    const again = await gf.engine.build((await src.resolve(selC)).paints, { voxel: 0.02, randomSamples: 30000, seed: 7, sliceMs: 1000 });
    ok(again.cached === true, 'the same custom colour again hits the table cache (same hex and scatter)');
  }

  section('wheel: dragging maths and colorAt, which the black paint\'s slider uses (on the HSB wheel, the light-mixing one)');
  gf.config.wheelSpace = 'hsb';
  {
    const W = gf.wheel, hsb = W.spaces.hsb;
    const info = { width: 620, height: 416, cx: 310, cy: 208, R: 180, positions: [[310, 28], [400, 100], [220, 300]] };
    const p0 = W.pointerToDisc(info, 310, 208);
    ok(near(p0.x, 0, 1e-12) && near(p0.y, 0, 1e-12) && !p0.outside, 'the centre of the canvas is the centre of the disc');
    const p1 = W.pointerToDisc(info, 310 + 90, 208 - 90);
    ok(near(p1.x, 0.5, 1e-12) && near(p1.y, 0.5, 1e-12), 'pointer to unit coordinates (y up)');
    const p2 = W.pointerToDisc(info, 310 + 500, 208);
    ok(p2.outside && Math.hypot(p2.x, p2.y) < 1 && Math.hypot(p2.x, p2.y) > 0.99999 && near(p2.y, 0, 1e-9), 'beyond the rim the point is clamped to just inside it, in the same direction', p2);
    ok(hsb.fromXY(p2.x, p2.y, 50) !== null, 'a clamped point is still a point of the disc (no null colour)');
    ok(W.pickDot(info, 312, 30, 12) === 0 && W.pickDot(info, 405, 104, 12) === 1 && W.pickDot(info, 330, 150, 12) === -1, 'pickDot: within reach picks the dot, elsewhere nothing');
    ok(W.pickDot({ positions: [[100, 100], [108, 100]] }, 106, 100, 12) === 1, 'pickDot: the nearest of two close dots wins');
    ok(W.pickDot(info, 310 + 20, 28, 12) === -1 && W.pickDot(info, 310 + 20, 28, 22) === 0, 'a finger has a larger reach than a mouse');
    const rnd2 = seeded(15);
    let rt = true;
    for (let i = 0; i < 300; i++) {
      const rgb = [Math.floor(rnd2() * 256), Math.floor(rnd2() * 256), Math.floor(rnd2() * 256)], xy = hsb.toXY(rgb), q = C.rgbToHsb(rgb);
      const c = W.colorAt(xy[0], xy[1], hsb.valueOf(rgb), hsb);
      if (q[1] > 2 && q[2] > 5 && (Math.abs(((c.h - q[0] + 540) % 360) - 180) > 0.5 || Math.abs(c.s - q[1]) > 0.5)) rt = false;
      if (q[2] > 20 && q[1] > 20 && dist(C.rgbToOklab(c.rgb), C.rgbToOklab(rgb)) > 0.02) rt = false;
    }
    ok(rt, 'a colour dropped where it was found comes back as the same colour (hue, saturation, brightness kept)');
    const c1 = W.colorAt(0, 1 - 1e-9, 35, hsb), c2 = W.colorAt(0, 0, 80, hsb);
    ok(c1.rgb[0] > c1.rgb[1] && c1.rgb[0] > c1.rgb[2] && c1.hex.length === 7 && near(c1.v, 35, 0) && c2.rgb.every((v) => v === c2.rgb[0]) && c2.rgb[0] === 204, 'colorAt: red at the top rim at brightness 35; grey at the centre; the hex is whole numbers', [c1, c2]);
    const lay = W.layout([{ name: 'a', hex: '#FF0000', hs: [90, 50] }, { name: 'b', hex: '#00FF00' }, { name: 'c', hex: '#0000FF' }]);
    ok(near(lay.points[0].x, 0.5, 1e-9) && near(lay.points[0].y, 0, 1e-9) && near(lay.points[1].x, hsb.toXY([0, 255, 0])[0], 1e-12), 'layout: an exact hue/saturation overrides the place of the rounded colour');
  }

  section('downsample');
  {
    const D = gf.downsample, T = D.targetSize;
    const cases = [[3000, 1000], [1000, 3000], [3000, 3000], [2000, 2000], [2001, 2000], [2000, 2001], [4000, 1], [1, 4000], [10, 10], [1, 1], [5000, 3333], [2000, 1999]];
    let sane = true, why = '';
    cases.forEach(([w, h]) => {
      const t = T(w, h, 2000, 2000);
      if (t.width > 2000 || t.height > 2000 || t.width < 1 || t.height < 1) { sane = false; why = [w, h, t.width, t.height].join('x'); }
      if (!t.scaled && (t.width !== w || t.height !== h)) { sane = false; why = 'unscaled changed ' + w + 'x' + h; }
      if (t.scaled && Math.abs(t.width / t.height - w / h) > Math.max(1 / t.height, 1 / t.width) * 1.01 + 1e-9 && Math.min(t.width, t.height) > 1) { sane = false; why = 'aspect ' + [w, h, t.width, t.height].join('x'); }
      if (!(w > 2000 || h > 2000) && t.scaled) { sane = false; why = 'scaled although inside ' + w + 'x' + h; }
    });
    ok(sane, 'targetSize: never above the limits, never zero, aspect kept, never upscaled', why);
    ok(T(3000, 1000, 2000, 2000).width === 2000 && T(3000, 1000, 2000, 2000).height === 667, 'wide: 3000x1000 -> 2000x667', T(3000, 1000, 2000, 2000));
    ok(T(1000, 3000, 2000, 2000).height === 2000 && T(1000, 3000, 2000, 2000).width === 667, 'tall: 1000x3000 -> 667x2000');
    ok(T(2000, 2000, 2000, 2000).scaled === false && T(2001, 2000, 2000, 2000).scaled === true, 'exactly 2000 is left alone, 2001 is reduced');
    ok(T(4000, 1, 2000, 2000).height === 1, 'a 1-pixel-high strip stays 1 pixel high');
    ok(T(8, 4, 4, 4).width === 4 && T(8, 4, 4, 4).height === 2, 'other limits work (maxW 4)');

    const small = image(5, 3, (x, y) => [x * 40, y * 80, 7]);
    const same = D.resample(small, 2000, 2000);
    ok(same.data === small.data && !same.scaled && same.width === 5, 'an image inside the limits is returned as it is (same array)');
    const flat = image(40, 30, () => [200, 100, 50]);
    const f = D.resample(flat, 10, 10);
    ok(f.width === 10 && f.height === 8 && f.data.length === 10 * 8 * 4, 'flat 40x30 -> 10x8 (30/40*10 = 7.5 rounds to 8)', [f.width, f.height]);
    let flatOk = true; for (let i = 0; i < f.width * f.height; i++) if (f.data[4 * i] !== 200 || f.data[4 * i + 1] !== 100 || f.data[4 * i + 2] !== 50 || f.data[4 * i + 3] !== 255) flatOk = false;
    ok(flatOk, 'a flat colour stays exactly that colour (also with a fractional factor)');
    const odd = D.resample(image(37, 29, () => [17, 255, 0]), 10, 10), oddOk = Array.from({ length: odd.width * odd.height }, (_, i) => odd.data.slice(4 * i, 4 * i + 4).join()).every((s) => s === '17,255,0,255');
    ok(oddOk, 'flat colour exact for 37x29 -> 10x8 too');
    const checker = image(2, 2, (x, y) => ((x + y) % 2 ? [255, 255, 255] : [0, 0, 0]));
    const lin = D.resample(checker, 1, 1, { linear: true }), gam = D.resample(checker, 1, 1, { linear: false });
    ok(lin.data[0] === 188 && lin.data[1] === 188 && lin.data[2] === 188, 'black/white checkerboard averages to 188 in linear light', lin.data[0]);
    ok(gam.data[0] === 128 || gam.data[0] === 127, 'and to 128 with linear off', gam.data[0]);
    ok(D.resample(checker, 1, 1).data[0] === 188, 'linear is the default');
    // integer factor: plain mean of each block (gamma mode so the arithmetic is simple)
    const gradient = image(8, 4, (x, y) => [x * 30, y * 60, (x * y * 7) % 256]);
    const g2 = D.resample(gradient, 4, 2, { linear: false });
    let blocks = true;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 4; dx++) for (let c = 0; c < 3; c++) {
      let s = 0; for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) s += gradient.data[((dy * 2 + j) * 8 + dx * 2 + i) * 4 + c];
      if (g2.data[(dy * 4 + dx) * 4 + c] !== Math.round(s / 4)) blocks = false;
    }
    ok(blocks, 'integer factor 2: each output pixel is the mean of its 2x2 block');
    // fractional factor: 3 -> 2 pixels in one row: each output covers 1.5 source pixels
    const row = image(3, 1, (x) => [[0, 0, 0], [90, 90, 90], [240, 240, 240]][x]);
    const fr = D.resample({ data: row.data, width: 3, height: 1 }, 2, 1, { linear: false });
    ok(fr.width === 2 && fr.data[0] === Math.round((0 * 1 + 90 * 0.5) / 1.5) && fr.data[4] === Math.round((90 * 0.5 + 240 * 1) / 1.5), 'fractional factor 3 -> 2: edge pixels are weighted by coverage (30 and 190)', [fr.data[0], fr.data[4]]);
    // alpha: a transparent neighbour does not darken or tint the colour, only the alpha
    const edge = image(2, 1, (x) => (x ? [255, 0, 0, 0] : [0, 0, 255, 255]));
    const e = D.resample(edge, 1, 1);
    ok(e.data[0] === 0 && e.data[1] === 0 && e.data[2] === 255 && e.data[3] === 128, 'alpha-weighted: the colour stays blue, alpha halves', Array.from(e.data));
    const src2 = image(6, 6, (x, y) => [x * 40, y * 40, 9]), copy = Uint8ClampedArray.from(src2.data);
    const rs = D.resample(src2, 3, 3);
    ok(src2.data.join() === copy.join(), 'the source array is not modified');
    ok(rs.data.length === 3 * 3 * 4 && rs.data.constructor.name === 'Uint8ClampedArray', 'output length = width * height * 4');
    ok(D.resample(image(7, 1, (x) => [x * 30, 0, 0]), 3, 1, { linear: false }).width === 3, 'width-only reduction');
    const w1 = D.resample(image(1, 9, (x, y) => [y * 20, 0, 0]), 1, 3, { linear: false });
    ok(w1.width === 1 && w1.height === 3 && w1.data[0] === 20 && w1.data[4] === 80 && w1.data[8] === 140, 'one-pixel-wide image: vertical means', Array.from(w1.data));
    // a large smooth gradient survives (mean colour is preserved to a code value)
    const big = image(600, 400, (x, y) => [(x * 255 / 599) | 0, (y * 255 / 399) | 0, 128]);
    const bs = D.resample(big, 200, 200, { linear: false });
    let meanA = 0, meanB = 0; for (let i = 0; i < 600 * 400; i++) meanA += big.data[4 * i]; for (let i = 0; i < bs.width * bs.height; i++) meanB += bs.data[4 * i];
    ok(near(meanA / (600 * 400), meanB / (bs.width * bs.height), 1), 'gradient: the mean of the red channel is preserved', [meanA / 240000, meanB / (bs.width * bs.height)]);
    // speed: 12 megapixels
    const t0 = Date.now();
    D.resample(image(4000, 3000, (x, y) => [x & 255, y & 255, 100]), 2000, 2000);
    const ms = Date.now() - t0;
    ok(ms < 6000, '12 megapixels reduce in under 6 s (incl. building the test image) (' + ms + ' ms)', ms);
  }

  section('wheel (HSB, the light-mixing wheel; the page uses the paint wheel, tested below)');
  {
    const W = gf.wheel, hsb = W.spaces.hsb, close = (a, b) => near(a, b, 1e-9);
    const red = hsb.toXY([255, 0, 0]), yellow = hsb.toXY([255, 255, 0]), white = hsb.toXY([255, 255, 255]), grey = hsb.toXY([90, 90, 90]);
    ok(close(red[0], 0) && close(red[1], 1), 'red is at the top of the rim', red);
    ok(close(yellow[0], Math.sin(Math.PI / 3)) && close(yellow[1], 0.5), 'yellow (hue 60) is 60 degrees clockwise', yellow);
    ok(close(white[0], 0) && close(white[1], 0) && close(grey[0], 0) && close(grey[1], 0), 'whites and greys are at the centre');
    const rnd = seeded(8);
    let trip = true;
    for (let i = 0; i < 300; i++) {
      const rgb = [rnd() * 255, rnd() * 255, rnd() * 255], xy = hsb.toXY(rgb), back = hsb.fromXY(xy[0], xy[1]), q = C.rgbToHsb(rgb), qb = C.rgbToHsb(back);
      if (Math.abs(q[1] - qb[1]) > 1e-6 || (q[1] > 1 && Math.abs(((q[0] - qb[0] + 540) % 360) - 180) > 1e-6)) trip = false;
    }
    ok(trip, 'toXY then fromXY keeps hue and saturation');
    ok(hsb.fromXY(0.8, 0.8) === null && hsb.fromXY(0, 0).join() === '255,255,255', 'outside the disc: null; centre: white');
    const lay = W.layout([{ name: 'A', hex: '#FF0000' }, { name: 'B', hex: '#00FF00' }, { name: 'C', hex: '#0000FF' }]);
    ok(lay.points.length === 3 && close(lay.points[0].x, 0) && close(lay.points[0].y, 1) && lay.points[0].name === 'A', 'layout places the primaries at their hue and saturation');
    ok(!lay.region.degenerate && lay.region.inside(0, 0) && !lay.region.inside(0, -0.9) && !lay.region.inside(1.5, 0), 'triangle region: centre in, far outside out');
    const tri = W.triangleRegion([[0, 0], [1, 0], [0, 1]]);
    ok(tri.inside(0.2, 0.2) && !tri.inside(0.8, 0.8) && tri.inside(0.5, 0.5) && tri.inside(0, 0) && !tri.inside(-0.01, 0.2), 'edges and corners count as inside; just outside is out', tri.area);
    ok(close(tri.area, 0.5), 'area');
    ok(tri.inside(0.1, 0.1) === W.triangleRegion([[1, 0], [0, 1], [0, 0]]).inside(0.1, 0.1), 'orientation does not matter');
    const flatTri = W.layout([{ name: 'A', hex: '#FF0000' }, { name: 'B', hex: '#FF8080' }, { name: 'C', hex: '#FFC0C0' }]); // same hue: one line from the centre
    ok(flatTri.region.degenerate && !flatTri.region.inside(0.3, 0.3), 'collinear points: degenerate, lights nothing');
    ok(W.layout([{ name: 'A', hex: '#FF0000' }, { name: 'A2', hex: '#FF0000' }, { name: 'B', hex: '#00FF00' }]).region.degenerate, 'coincident points: degenerate');
    // pixels
    const size = 100, lit = W.renderPixels(size, { region: lay.region, dim: 0.65, background: [255, 255, 255] });
    const px = (x, y) => { const o = (y * size + x) * 4; return Array.from(lit.slice(o, o + 4)); };
    ok(px(0, 0)[3] === 0 && px(99, 0)[3] === 0 && px(0, 99)[3] === 0, 'transparent outside the disc (corners)');
    ok(px(50, 50)[3] === 255, 'opaque at the centre');
    // inside the triangle: exactly the wheel colour; outside: blended 65% toward white
    const inside = [50, 45], outside = [50, 96];
    const cIn = hsb.fromXY(((inside[0] + 0.5) / size) * 2 - 1, 1 - ((inside[1] + 0.5) / size) * 2), cOut = hsb.fromXY(((outside[0] + 0.5) / size) * 2 - 1, 1 - ((outside[1] + 0.5) / size) * 2);
    ok(lay.region.inside(((inside[0] + 0.5) / size) * 2 - 1, 1 - ((inside[1] + 0.5) / size) * 2) && !lay.region.inside(((outside[0] + 0.5) / size) * 2 - 1, 1 - ((outside[1] + 0.5) / size) * 2), 'test pixels are where they should be');
    ok(px(...inside).slice(0, 3).every((v, i) => Math.abs(v - Math.round(cIn[i])) <= 1), 'inside the triangle: full wheel colour', [px(...inside), cIn]);
    ok(px(...outside).slice(0, 3).every((v, i) => Math.abs(v - Math.round(cOut[i] * 0.35 + 255 * 0.65)) <= 1), 'outside the triangle: dimmed 65% toward the background', [px(...outside), cOut]);
    const nodim = W.renderPixels(size, { region: lay.region, dim: 0, background: [255, 255, 255] });
    ok(Array.from(nodim.slice((outside[1] * size + outside[0]) * 4, (outside[1] * size + outside[0]) * 4 + 3)).every((v, i) => Math.abs(v - Math.round(cOut[i])) <= 1), 'dim 0: nothing is dimmed');
    const none = W.renderPixels(60, { region: flatTri.region, dim: 0.65 });
    const cn = hsb.fromXY((30.5 / 60) * 2 - 1, 1 - (2.5 / 60) * 2), nn = Array.from(none.slice((2 * 60 + 30) * 4, (2 * 60 + 30) * 4 + 3));
    ok(nn.every((v, k) => Math.abs(v - Math.round(cn[k] * 0.35 + 255 * 0.65)) <= 1), 'a degenerate triangle: the whole wheel is dimmed', [nn, cn]);
    // edges are smooth: some pixel along the triangle edge is partly dimmed
    let partial = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4; if (lit[o + 3] < 255) continue;
      const xx = ((x + 0.5) / size) * 2 - 1, yy = 1 - ((y + 0.5) / size) * 2, c = hsb.fromXY(xx, yy), full = c.map((v) => Math.round(v)), dimmed = c.map((v) => Math.round(v * 0.35 + 255 * 0.65));
      if (lit[o] !== full[0] && lit[o] !== dimmed[0]) partial++;
    }
    ok(partial > 20, 'the triangle edge is anti-aliased', partial);
    // unselected colours: dots at their own place, labels that make way for each other
    const pd = W.placeDots([{ name: 'A', hex: '#FF0000' }, { name: 'B', hex: '#FFFF00' }]);
    ok(pd.length === 2 && close(pd[0].x, 0) && close(pd[0].y, 1) && close(pd[1].x, yellow[0]) && pd[1].name === 'B', 'placeDots puts extra colours where layout() would');
    ok(W.placeDots([]).length === 0 && W.placeDots([{ name: 'X', hex: '#777777' }])[0].x === 0, 'placeDots: empty list, a grey sits at the centre');
    const rect = (x, y, fixed) => ({ x, y, w: 100, h: 16, fixed });
    const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const lab = W.nudgeLabels([rect(10, 100, true), rect(10, 104, false), rect(10, 108, false), rect(300, 100, false)], 400);
    ok(lab[0].y === 100 && !hits(lab[0], lab[1]) && !hits(lab[0], lab[2]) && !hits(lab[1], lab[2]) && !lab[1].hidden && !lab[2].hidden, 'nudgeLabels: overlapping labels move apart, the fixed one stays');
    ok(lab[3].y === 100 && !lab[3].hidden, 'nudgeLabels: a label with room is not moved');
    const jam = W.nudgeLabels([rect(0, 100, true), rect(0, 114, true), rect(0, 128, true), rect(0, 86, true), rect(0, 72, true), rect(0, 58, true), rect(0, 142, true), rect(0, 156, true), rect(0, 170, true), rect(0, 100, false)], 400);
    ok(jam[9].hidden === true, 'nudgeLabels: a label that cannot be placed is hidden');
    const edge = W.nudgeLabels([rect(0, 2, false)], 400)[0];
    ok(edge.y >= 4, 'nudgeLabels: stays inside the canvas', edge.y);
    // the cached layers a live redraw is composed from
    const lay1 = W.layerPixels(80, { dim: 0.65 }), lay2 = W.layerPixels(80, { dim: 0.65 });
    ok(lay1 === lay2, 'layerPixels is cached (the same object comes back)');
    ok(lay1.lit.join() === W.renderPixels(80, { region: { inside: () => true }, dim: 0.65 }).join() && lay1.dim.join() === W.renderPixels(80, { region: { inside: () => false }, dim: 0.65 }).join(), 'layers = renderPixels with everything lit / everything dimmed');
    ok(W.layerPixels(80, { dim: 0.3 }) !== lay1 && W.layerPixels(60, { dim: 0.65 }).lit.length === 60 * 60 * 4, 'another dim or size is another layer');
    // composing the layers inside a triangle equals the direct render (away from the edge)
    let compose = true;
    for (let y = 0; y < 80; y += 3) for (let x = 0; x < 80; x += 3) {
      const xx = ((x + 0.5) / 80) * 2 - 1, yy = 1 - ((y + 0.5) / 80) * 2;
      const direct = W.renderPixels(80, { region: lay.region, dim: 0.65 }), o = (y * 80 + x) * 4, inTri = lay.region.inside(xx, yy);
      const src = (inTri ? lay1.lit : lay1.dim);
      // skip the few pixels within one pixel of an edge (they are blended in the direct render)
      const near = [0.03, -0.03].some((d) => lay.region.inside(xx + d, yy) !== inTri || lay.region.inside(xx, yy + d) !== inTri);
      if (!near && (src[o] !== direct[o] || src[o + 1] !== direct[o + 1] || src[o + 2] !== direct[o + 2] || src[o + 3] !== direct[o + 3])) compose = false;
    }
    ok(compose, 'picking the lit layer inside the triangle and the dimmed layer outside equals the direct render away from the edge');
    // determinism and pure function
    ok(W.renderPixels(40, { region: lay.region, dim: 0.5 }).join() === W.renderPixels(40, { region: lay.region, dim: 0.5 }).join(), 'renderPixels is deterministic');
  }

  gf.config.wheelSpace = 'paint';
  section('paint wheel (the default): grey in the middle, vivid colours on the rim');
  {
    const W = gf.wheel, P = W.spaces.paint, close = (a, b, t) => Math.abs(a - b) <= t;
    ok(gf.config.wheelSpace === 'paint' && W.defaultSpace() === P, 'the paint wheel is the default');
    const c0 = P.fromXY(0, 0);
    ok(close(c0[0], c0[1], 1.5) && close(c0[1], c0[2], 1.5) && close(c0[0], 128, 6), 'the centre is a neutral grey (about 128), not white', c0.map(Math.round));
    // no white anywhere on the disc
    const px = W.renderPixels(120, { region: { inside: () => true }, dim: 0.65 });
    let whitest = 0; for (let i = 0; i < px.length; i += 4) if (px[i + 3] === 255) whitest = Math.max(whitest, Math.min(px[i], px[i + 1], px[i + 2]));
    ok(whitest < 200, 'no near-white pixel anywhere in the disc (the HSB wheel has white in the middle)', whitest);
    const top = P.fromXY(0, 0.999999);
    ok(top[0] > 250 && top[1] > 250 && top[2] < 6, 'pure yellow is at the top of the rim', top.map(Math.round));
    // the standard wheel: the twelve pure hues exactly 30 degrees apart; yellow top, red at 2 o'clock, blue at the bottom, green at 10 o'clock
    const angleOf = (rgb) => { const xy = P.toXY(rgb); return ((Math.atan2(xy[0], xy[1]) * 180) / Math.PI + 360) % 360; };
    const names = ['yellow', 'orange', 'red', 'rose', 'magenta', 'violet', 'blue', 'azure', 'cyan', 'spring green', 'green', 'chartreuse'];
    const offs = names.map((n, i) => [n, Math.abs(((angleOf(C.hsbToRgb([(((60 - i * 30) % 360) + 360) % 360, 100, 100])) - i * 30 + 540) % 360) - 180)]);
    ok(offs.every((o) => o[1] < 0.01), 'the twelve pure hues of the standard wheel sit exactly at 0, 30, ... 330 degrees clockwise from the top (yellow top, red 2 o\'clock, blue bottom, green 10 o\'clock)', offs.filter((o) => o[1] >= 0.01));
    const exact = [[[255, 255, 0], 0], [[255, 0, 0], 60], [[255, 0, 255], 120], [[0, 0, 255], 180], [[0, 255, 255], 240], [[0, 255, 0], 300]];
    ok(exact.every(([c, a]) => Math.abs(angleOf(c) - a) < 0.01), 'in particular yellow 12 o\'clock, red 2, magenta 4, blue 6, cyan 8, green 10', exact.map(([c]) => angleOf(c).toFixed(2)));
    let step = true;
    for (let a = 0; a < 360; a += 2) { const d = ((P.toAngle(P.toU(a + 1)) - P.toAngle(P.toU(a)) + 540) % 360) - 180; if (!(d > 0 && d < 5)) step = false; }
    ok(step, 'the angle grows smoothly and without reversals all the way round (no jumps, no folds)');
    ok(Math.abs(((P.toAngle(P.toU(123.4)) - 123.4 + 540) % 360) - 180) < 1e-9, 'toU and toAngle are inverses');
    // along every ray the chroma grows from the centre to the rim, and the rim colours are on the surface of the sRGB cube (as vivid as sRGB gets)
    let mono = true, vivid = true;
    for (let a = 0; a < 360; a += 10) {
      let prev = -1;
      for (let r = 0; r <= 1.0001; r += 0.1) {
        const x = Math.min(r, 0.999999) * Math.sin((a * Math.PI) / 180), y = Math.min(r, 0.999999) * Math.cos((a * Math.PI) / 180), lab = C.rgbToOklab(P.fromXY(x, y)), ch = Math.hypot(lab[1], lab[2]);
        if (ch < prev - 0.004) mono = false;
        prev = ch;
      }
      const rimRgb = P.fromXY(0.999999 * Math.sin((a * Math.PI) / 180), 0.999999 * Math.cos((a * Math.PI) / 180));
      if (!(Math.min(...rimRgb) < 6 && Math.max(...rimRgb) > 249)) vivid = false;
    }
    ok(mono, 'chroma never decreases from the centre outwards along any of 36 rays');
    ok(vivid, 'every rim colour has a channel at 0 and one at 255: the most vivid colour of its hue');
    // colour order around the rim: red, yellow, green, cyan, blue, magenta
    const at = (a) => P.fromXY(0.999999 * Math.sin((a * Math.PI) / 180), 0.999999 * Math.cos((a * Math.PI) / 180)).map(Math.round);
    const order = [at(0), at(60), at(120), at(180), at(240), at(300)]; // yellow, red, magenta, blue, cyan, green
    ok(order[0][0] > 250 && order[0][1] > 250 && order[1][0] > 250 && order[1][1] < 6 && order[2][0] > 250 && order[2][2] > 250 && order[3][2] > 250 && order[3][0] < 6 && order[4][1] > 250 && order[4][2] > 250 && order[5][1] > 250 && order[5][0] < 6 && order[5][2] < 6, 'the rim runs yellow, red, magenta, blue, cyan, green clockwise at 0, 60, ... 300 degrees', order.map((c) => c.join(',')));
    // rim table covers every hue
    const tbl = P.table;
    ok(tbl.rim.length === 361 && tbl.rim.every((l) => l.every(isFinite) && Math.hypot(l[1], l[2]) > 0.1 && Math.hypot(l[1], l[2]) < 0.36), 'the table of pure colours has an entry for every degree of hue', tbl.rim.length);
    // no seams: neighbouring angles have neighbouring colours (on the rim and half way in)
    let jump = 0, jumpIn = 0;
    for (let a = 0; a < 360; a += 0.5) {
      const lab = (r, ang) => C.rgbToOklab(P.fromXY(r * Math.sin((ang * Math.PI) / 180), r * Math.cos((ang * Math.PI) / 180)));
      jump = Math.max(jump, dist(lab(0.999999, a), lab(0.999999, a + 0.5)));
      jumpIn = Math.max(jumpIn, dist(lab(0.5, a), lab(0.5, a + 0.5)));
    }
    ok(jump < 0.02 && jumpIn < 0.012, 'no seams: colours half a degree apart differ by less than 0.02 on the rim and 0.012 half way in (worst ' + jump.toFixed(4) + ' / ' + jumpIn.toFixed(4) + ')', [jump, jumpIn]);
    // positions: round trip and the presets
    const rr = seeded(51); let back = 0, worst = 0;
    for (let i = 0; i < 400; i++) {
      const rgb = [Math.floor(rr() * 256), Math.floor(rr() * 256), Math.floor(rr() * 256)], lab = C.rgbToOklab(rgb);
      if (Math.hypot(lab[1], lab[2]) < 0.02) continue;
      const xy = P.toXY(rgb), c = W.colorAt(xy[0] * 0.999999, xy[1] * 0.999999, P.valueOf(rgb), P);
      worst = Math.max(worst, dist(C.rgbToOklab(c.rgb), lab)); back++;
    }
    ok(back > 300 && worst < 0.02, 'a colour put on the wheel and taken off again at its own lightness comes back (worst Oklab error ' + worst.toFixed(4) + ')', [back, worst]);
    const ang = (rgb) => { const xy = P.toXY(rgb); return ((Math.atan2(xy[0], xy[1]) * 180) / Math.PI + 360) % 360; };
    const hexA = (n) => ang(rgbOf(PM.paletteColors.find((p) => p.name === n).hex));
    ok(hexA('Lemon Yellow Hue') < hexA('Hansa Yellow') && hexA('Hansa Yellow') < hexA('Cadmium Red Pale Hue') && hexA('Cadmium Red Pale Hue') < hexA('Alizarin Crimson Hue') && hexA('Alizarin Crimson Hue') < hexA('Ultramarine') && hexA('Ultramarine') < hexA('Cerulean Blue Hue'), 'the presets sit around the wheel in hue order clockwise from the top: yellows, red, crimson, ultramarine, cerulean');
    ok(PM.paletteColors.every((p) => { const xy = P.toXY(rgbOf(p.hex)); return isFinite(xy[0]) && Math.hypot(xy[0], xy[1]) <= 1.0000001; }), 'every preset lands inside the disc');
    const rHansa = Math.hypot(...P.toXY(rgbOf('#FCD300'))), rUltra = Math.hypot(...P.toXY(rgbOf('#190059')));
    ok(rHansa > 0.95 && rUltra > 0.3 && rUltra < 0.65, 'a vivid yellow is near the rim, a dark blue pigment well inside it', [rHansa, rUltra]);
    // dragging a dot anywhere: the colour is the one the disc shows under the pointer (the page puts the dot exactly there: the place of a colour computed from its
    // hex differs a little from the disc's own colouring between the twelve reference hues, so the exact place is kept)
    {
      const rd = seeded(33); let same = true;
      for (let i = 0; i < 400; i++) {
        const a = rd() * 2 * Math.PI, r = i < 40 ? 0.999999 : Math.sqrt(rd()) * 0.999999, x = r * Math.sin(a), y = r * Math.cos(a), c = W.colorAt(x, y, undefined, P), shown = P.fromXY(x, y).map(Math.round);
        if (c.rgb.join() !== shown.join()) same = false;
        if (r > 0.03 && Math.abs(((c.h - (a * 180) / Math.PI + 540) % 360) - 180) > 1e-6) same = false;
      }
      ok(same, 'colorAt without a lightness is the colour the disc shows at that point (rounded to whole numbers), and reports the pointer\'s own hue and saturation (the page keeps them, so the dot sits exactly under the pointer)');
      const mid = W.colorAt(0, 0, undefined, P).rgb;
      ok(Math.abs(mid[0] - mid[1]) <= 1 && Math.abs(mid[1] - mid[2]) <= 1 && Math.abs(mid[0] - 128) < 8, 'the middle of the disc is the neutral grey');
    }
    // with a lightness given (the black paint's slider) the colour keeps it, and where the colour cannot be had the dot goes where the colour really is
    const keep = W.colorAt(0.3, 0.2, 0.55, P), lab1 = C.rgbToOklab(keep.rgb);
    ok(close(lab1[0], 0.55, 0.01) && keep.v === 0.55, 'colorAt keeps the lightness it is given', lab1[0]);
    // a dark colour asked for toward the rim: the lightness never changes, the chroma gives way (the colour sits nearer the centre, on the same ray)
    const rimDark = W.colorAt(0.4, 0.9, 0.3, P), labD = C.rgbToOklab(rimDark.rgb), asked = Math.hypot(0.4, 0.9) * 100;
    ok(Math.abs(labD[0] - 0.3) < 0.01 && rimDark.v === 0.3, 'at the rim a dark colour keeps its lightness (0.3)', labD[0]);
    ok(Math.abs(rimDark.ps - asked) < 1e-9 && rimDark.s < rimDark.ps - 5 && Math.abs(rimDark.h - rimDark.ph) < 1e-9, 'its chroma was reduced: it sits nearer the centre than the point asked for, on the same ray (ph, ps record the ask)', [rimDark.s, rimDark.ps]);
    const whereIs = P.toXY(rimDark.rgb), seenS = Math.hypot(whereIs[0], whereIs[1]) * 100;
    ok(Math.abs(seenS - rimDark.s) < 2.5, 'and the reported place is where the colour really is on the wheel', [seenS, rimDark.s]);
    const beyond1 = W.colorAt(0.3, 0.7, 0.3, P), beyond2 = W.colorAt(0.34, 0.8, 0.3, P);
    ok(beyond1.hex !== undefined && Math.abs(beyond1.h - beyond2.h) < 6, 'two nearby asks beyond the limit give nearby colours');
    const inner = W.colorAt(0.1, 0.1, 0.3, P);
    ok(Math.abs(C.rgbToOklab(inner.rgb)[0] - 0.3) < 0.01 && Math.abs(inner.s - inner.ps) < 1e-6, 'near the middle the colour is exactly where it was asked, at the requested lightness');
    // out to the limit and farther: the colour stops changing once the limit is reached; back in it follows again
    const o1 = W.colorAt(0, -0.6, 0.228, P), o2 = W.colorAt(0, -0.95, 0.228, P), i1 = W.colorAt(0, -0.2, 0.228, P);
    ok(o1.hex === o2.hex && i1.hex !== o1.hex, 'asking for more than the limit gives the limit colour; asking for less gives a different colour');
    const mid = W.colorAt(0, 0.2, 0.7, P);
    ok(Math.abs(mid.s - 20) < 0.5 && (Math.abs(mid.h) < 0.01 || Math.abs(mid.h - 360) < 0.01), 'inside the gamut the reported place is where the pointer is', [mid.h, mid.s]);
    // layers
    const lay = W.layerPixels(60, { dim: 0.65 }), centre = (30 * 60 + 30) * 4;
    ok(Math.abs(lay.lit[centre] - 128) < 8 && Math.abs(lay.lit[centre + 1] - 128) < 8, 'the cached lit layer has the grey centre too');
    ok(Math.abs(P.grayRgb()[0] - 128) < 8 && P.cusp(0) > 0.2, 'helpers: the grey and the cusp chroma of red');
    // the HSB wheel is still there for comparison, with white in the middle
    ok(W.spaces.hsb.fromXY(0, 0).join() === '255,255,255', 'the HSB space is still available (white centre)');
  }

  section('chromatic matching (chroma.js): linear mixing in sRGB, the convex hull of the paints');
  {
    const PRIM = [[124, 180, 212], [164, 93, 103], [117, 165, 163]], WHITE = [255, 255, 255], BLACK = [0, 0, 0];
    const fnv = (a) => { let h = 2166136261; for (const b of a) { h ^= b; h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; };
    // the scene of the golden hashes below: they are the output of the ORIGINAL implementation (dev_example/gamutfilter.html, createGamutFilter) on it
    const pscene = () => {
      const rg = seeded(11);
      return image(96, 64, (x, y) => {
        let c;
        if (y < 28) c = [150 + x * 0.6, 185 + x * 0.2, 225 - x * 0.3]; else if (Math.hypot(x - 30, y - 46) < 12) c = [235, 215, 40]; else if (Math.hypot(x - 66, y - 46) < 12) c = [200, 30, 60];
        else if (x > 84) c = [245, 245, 240]; else c = [105 + (y - 28) * 1.5, 120 + (y - 28), 100 + x * 0.3];
        const o = c.map((v) => Math.max(0, Math.min(255, v + (rg() - 0.5) * 8))); o.push(x < 3 && y < 3 ? 0 : 255); return o;
      });
    };
    const run = async (im, paints, o) => gf.engine.filterChroma(im, paints, Object.assign({ sliceMs: 1e5 }, o));
    const ps = pscene();
    const cases = [['default', { black: BLACK }, { chromaStrength: 5.3, chromaClusters: 4, chromaHueCap: 90 }, 3236659453],
      ['no black', { black: null }, { chromaStrength: 5.3, chromaClusters: 6, chromaHueCap: 90 }, 1456107048],
      ['strength 0', { black: BLACK }, { chromaStrength: 0, chromaClusters: 4, chromaHueCap: 90 }, 1420683859]];
    for (const [name, pp, oo, hash] of cases) {
      const out = await run(ps, Object.assign({ primaries: PRIM, white: WHITE }, pp), oo);
      ok(fnv(out.data) === hash, 'with the hue cap off, the port gives the original implementation\'s pixels, byte for byte (' + name + ')', fnv(out.data));
    }
    // the projector: exact nearest point of the hull
    const toO = gf.chroma.toOpponent, pts = PRIM.concat([WHITE, BLACK]).map((c) => toO(c[0], c[1], c[2])), proj = gf.chroma.projector(pts), rr = seeded(5);
    const inside = [0, 0, 0].map((_, k) => pts.reduce((a, p) => a + p[k] / pts.length, 0));
    ok(dist(proj(inside[0], inside[1], inside[2]), inside) < 1e-9, 'a point inside the hull is returned unchanged');
    ok(pts.every((p) => dist(proj(p[0], p[1], p[2]), p) < 1e-6), 'every corner of the hull projects to itself');
    let worst = 0, outsideCount = 0;
    for (let t = 0; t < 300; t++) {
      const q = [rr() * 300 - 20, rr() * 300 - 150, rr() * 300 - 150], pq = proj(q[0], q[1], q[2]);
      if (dist(proj(pq[0], pq[1], pq[2]), pq) > 1e-6) worst = Infinity;                       // idempotent
      let best = Infinity; // brute force: no random mixture of the five points is nearer than the projection
      for (let s = 0; s < 400; s++) { const w = pts.map(() => -Math.log(rr() + 1e-12)), sum = w.reduce((a, b) => a + b, 0), m = [0, 1, 2].map((k) => pts.reduce((a, p, i) => a + (w[i] / sum) * p[k], 0)); best = Math.min(best, dist(q, m)); }
      if (dist(q, pq) > best + 1e-6) worst = Infinity;
      if (dist(q, pq) > 1e-9) outsideCount++;
    }
    ok(worst === 0 && outsideCount > 150, 'the projection is idempotent and no random mixture of the paints is nearer to the query than it is (300 queries, ' + outsideCount + ' outside the hull)');
    // containment: every output pixel is a mixture of the paints (inside the hull, to rounding of the bytes), at several settings
    const rpx = randomPixels(6000, 91);
    for (const [name, pp, oo] of [['black', { black: BLACK }, { chromaStrength: 5.3, chromaClusters: 4 }], ['no black', { black: null }, { chromaStrength: 8, chromaClusters: 12 }], ['many clusters', { black: BLACK }, { chromaStrength: 10, chromaClusters: 32 }]]) {
      const out = await run(rpx, Object.assign({ primaries: PRIM, white: WHITE }, pp), oo);
      const hp = (pp.black ? PRIM.concat([WHITE, BLACK]) : PRIM.concat([WHITE])).map((c) => toO(c[0], c[1], c[2])), pj = gf.chroma.projector(hp);
      let far = 0, worstRgb = 0;
      for (let i = 0; i < 6000; i++) {
        const r = out.data[4 * i], g = out.data[4 * i + 1], b = out.data[4 * i + 2], p = pj(...toO(r, g, b)), back = [p[0] + 1.375 * p[1] + 0.5 * p[2], p[0] - 0.625 * p[1] + 0.5 * p[2], p[0] - 0.125 * p[1] - 1.5 * p[2]];
        const dd = Math.max(Math.abs(back[0] - r), Math.abs(back[1] - g), Math.abs(back[2] - b)); worstRgb = Math.max(worstRgb, dd); if (dd > 1.5) far++;
      }
      ok(far === 0, 'containment (' + name + '): every output colour is within 1.5 levels of the hull of the paints, white' + (pp.black ? ' and black' : '') + ' (worst ' + worstRgb.toFixed(2) + ')', [far, worstRgb]);
    }
    // behaviour
    const sceneP = (st) => run(ps, { primaries: PRIM, white: WHITE, black: BLACK }, { chromaStrength: st, chromaClusters: 4 });
    const o0 = await sceneP(0), o53 = await sceneP(5.3), o53b = await sceneP(5.3);
    ok(o53.data.join() === o53b.data.join() && o53.match.params.clusters === 4, 'deterministic; four clusters as asked');
    ok(o0.match.identity && !o53.match.identity && /strength 0/.test(o0.match.text) && /4 colour clusters at strength 5.3/.test(o53.match.text), 'the result says what was done', [o0.match.text, o53.match.text]);
    // alpha: transparent pixels are copied, alpha is kept
    ok(o53.data[0] === ps.data[0] && o53.data[1] === ps.data[1] && o53.data[2] === ps.data[2] && o53.data[3] === 0 && o53.data[(40 * 96 + 50) * 4 + 3] === 255, 'transparent pixels are copied, alpha is kept');
    // the effect: the weak blue sky is moved toward a stronger blue than the plain nearest mixture gives (the chromatic difference to the yellow is kept)
    const skyOf = (o) => C.rgbToOklab([o.data[(10 * 96 + 40) * 4], o.data[(10 * 96 + 40) * 4 + 1], o.data[(10 * 96 + 40) * 4 + 2]]);
    ok(skyOf(o53)[2] < skyOf(o0)[2] - 0.01, 'strength 5.3 makes the sky bluer than the plain nearest mixture does (b ' + skyOf(o0)[2].toFixed(3) + ' -> ' + skyOf(o53)[2].toFixed(3) + ')', [skyOf(o0), skyOf(o53)]);
    // statistics against a direct computation
    let sum = 0, cnt = 0, mx = 0;
    for (let i = 0; i < 96 * 64; i++) { if (!ps.data[4 * i + 3]) continue; const a = C.rgbToOklab([ps.data[4 * i], ps.data[4 * i + 1], ps.data[4 * i + 2]]), b = C.rgbToOklab([o53.data[4 * i], o53.data[4 * i + 1], o53.data[4 * i + 2]]), d = dist(a, b); sum += d; cnt++; if (d > mx) mx = d; }
    ok(o53.stats.pixels === cnt && near(o53.stats.meanError, sum / cnt, 1e-6) && near(o53.stats.maxError, mx, 1e-6), 'statistics equal a direct computation (transparent pixels not counted)', [o53.stats, sum / cnt]);
    // errors, and the engine's other entry point refuses this mode
    for (const [bad, why] of [[{ chromaStrength: -1 }, 'negative strength'], [{ chromaClusters: 0 }, '0 clusters'], [{ chromaClusters: 65 }, '65 clusters'], [{ chromaClusters: 2.5 }, 'a fractional cluster count']]) {
      let t = false; try { await run(ps, { primaries: PRIM, white: WHITE, black: BLACK }, bad); } catch (e) { t = /strength|cluster/i.test(e.message); } ok(t, 'refused: ' + why);
    }
    let t2 = false; try { await run(ps, { primaries: [[300, 0, 0], PRIM[1], PRIM[2]], white: WHITE, black: null }, {}); } catch (e) { t2 = /channels/.test(e.message); } ok(t2, 'refused: a channel outside 0-255');

    // ---- PLAN.md F22: the hue cap (off = the original, pinned by the golden hashes above) ----
    {
      const GREEN = [[40, 160, 80], [164, 93, 103], [124, 180, 212]], pal = { primaries: GREEN, white: [250, 250, 248], black: [41, 36, 33] };
      const yel = [240, 220, 60], pink = [225, 40, 120], skyc = [150, 190, 225], wht = [245, 245, 240];
      const sc = image(120, 60, (x) => (x < 30 ? yel : x < 60 ? pink : x < 90 ? skyc : wht)); // a yellow patch beside a hot pink one: the optimiser wants the yellow greener
      const at = (o, x) => [o.data[4 * x], o.data[4 * x + 1], o.data[4 * x + 2]];
      const go = (oo) => run(sc, pal, Object.assign({ chromaStrength: 5.3, chromaClusters: 4 }, oo));
      const off = await go({ chromaHueCap: 90 }), capped = await go({ chromaHueCap: 45 }), tight = await go({ chromaHueCap: 30 });
      const Lof = (o) => C.rgbToOklab(at(o, 5))[0], chrom = (o) => { const l = C.rgbToOklab(at(o, 5)); return Math.hypot(l[1], l[2]); };
      ok(Lof(off) < 0.65 && chrom(off) > 0.12, 'without the cap the yellow next to the pink becomes a darker, strong green (the problem: L ' + Lof(off).toFixed(2) + ', chroma ' + chrom(off).toFixed(3) + ')', [Lof(off), chrom(off)]);
      ok(chrom(capped) < chrom(off) * 0.6, 'the hue cap takes the strong green away (chroma ' + chrom(off).toFixed(3) + ' -> ' + chrom(capped).toFixed(3) + ')', [chrom(off), chrom(capped)]);
      ok(chrom(tight) <= chrom(capped) + 0.005, 'a tighter cap (30 degrees) leaves no more chroma than 45 degrees does (' + chrom(tight).toFixed(3) + ' against ' + chrom(capped).toFixed(3) + ')', [chrom(tight), chrom(capped)]);
      // the cap, measured: the hue of the optimised cluster in the opponent chroma plane stays within the cap of the original (unless it has almost no chroma)
      const ang = (rgb) => { const o = toO(rgb[0], rgb[1], rgb[2]); return [Math.atan2(o[2], o[1]), Math.hypot(o[1], o[2])]; };
      const [a0] = ang(yel); let worstTurn = 0;
      for (const [capDeg, o] of [[45, capped], [30, tight]]) { const [a1, n1] = ang(at(o, 5)); let d = Math.abs(a1 - a0); d = Math.min(d, 2 * Math.PI - d); if (n1 > 6) worstTurn = Math.max(worstTurn, (d * 180) / Math.PI - capDeg); }
      ok(worstTurn < 3, 'the yellow\'s hue turns no more than the cap (worst excess ' + worstTurn.toFixed(1) + ' degrees)', worstTurn);
      ok((await go({ chromaHueCap: 180 })).data.join() === off.data.join() && (await go({ chromaHueCap: 90 })).data.join() === off.data.join(), 'a hue cap of 90 degrees or more means no cap');
      ok((await go({ chromaHueCap: 45 })).data.join() === capped.data.join(), 'deterministic');
      // containment with the cap on, at several strengths
      const rp2 = randomPixels(4000, 33);
      for (const [st, cap] of [[5.3, 45], [10, 20], [2, 70]]) {
        const out = await run(rp2, { primaries: PRIM, white: WHITE, black: BLACK }, { chromaStrength: st, chromaClusters: 8, chromaHueCap: cap });
        const hp = PRIM.concat([WHITE, BLACK]).map((c) => toO(c[0], c[1], c[2])), pj = gf.chroma.projector(hp); let worst = 0;
        for (let i = 0; i < 4000; i++) { const r = out.data[4 * i], g = out.data[4 * i + 1], b = out.data[4 * i + 2], p = pj(...toO(r, g, b)), back = [p[0] + 1.375 * p[1] + 0.5 * p[2], p[0] - 0.625 * p[1] + 0.5 * p[2], p[0] - 0.125 * p[1] - 1.5 * p[2]]; worst = Math.max(worst, Math.abs(back[0] - r), Math.abs(back[1] - g), Math.abs(back[2] - b)); }
        ok(worst <= 1.5, 'containment with a ' + cap + ' degree cap at strength ' + st + ' (worst ' + worst.toFixed(2) + ' levels)', worst);
      }
      // the piece: the exact projection onto (hull intersect wedge)
      const capR = (40 * Math.PI) / 180, hullPts = PRIM.concat([WHITE, BLACK]).map((c) => toO(c[0], c[1], c[2])), hp2 = gf.chroma.projector(hullPts), rq = seeded(8);
      const turn = (axis, y, z) => { const a = Math.atan2(z, y); let d = Math.abs(a - axis); return Math.min(d, 2 * Math.PI - d); };
      for (const axis of [1.0, -2.3]) {
        const cp = gf.chroma.cappedProjector(hullPts, Math.cos(axis), Math.sin(axis), capR);
        let worstHull = 0, worstWedge = 0, idem = 0, moved = 0, nearer = 0;
        for (let t = 0; t < 150; t++) {
          const q = [rq() * 260 - 10, rq() * 240 - 120, rq() * 240 - 120], r = cp(q[0], q[1], q[2], [0, 0, 0]), inHull = hp2(r[0], r[1], r[2], [0, 0, 0]);
          worstHull = Math.max(worstHull, dist(r, inHull));
          if (Math.hypot(r[1], r[2]) > 1e-6) worstWedge = Math.max(worstWedge, turn(axis, r[1], r[2]) - capR);
          idem = Math.max(idem, dist(cp(r[0], r[1], r[2], [0, 0, 0]), r));
          if (dist(r, hp2(q[0], q[1], q[2], [0, 0, 0])) > 1) moved++;
          // nothing inside both the hull and the wedge is nearer to the query (random mixtures of the paints, kept when they lie in the wedge)
          for (let m = 0; m < 300; m++) {
            const w = hullPts.map(() => -Math.log(rq() + 1e-12)), sum = w.reduce((x, y) => x + y, 0), mix = [0, 1, 2].map((c) => hullPts.reduce((acc, p, i) => acc + (w[i] / sum) * p[c], 0));
            if ((Math.hypot(mix[1], mix[2]) < 1e-6 || turn(axis, mix[1], mix[2]) <= capR) && dist(q, mix) < dist(q, r) - 1e-6) nearer++;
          }
        }
        ok(worstHull < 1e-9 && worstWedge < 1e-9 && idem < 1e-9, 'capped projection (axis ' + axis + '): inside the hull and inside the wedge exactly, and idempotent', [worstHull, worstWedge, idem]);
        ok(nearer === 0 && moved > 20, 'capped projection (axis ' + axis + '): no mixture inside the wedge is nearer to the query (' + moved + ' of 150 queries were moved by the cap)', [nearer, moved]);
      }
      // validation
      for (const [bad, why] of [[{ chromaHueCap: 0 }, 'a hue cap of 0'], [{ chromaHueCap: 200 }, 'a hue cap above 180'], [{ chromaHueCap: NaN }, 'a hue cap that is not a number']]) {
        let t = false; try { await run(ps, { primaries: PRIM, white: WHITE, black: BLACK }, bad); } catch (e) { t = /hue cap/i.test(e.message); } ok(t, 'refused: ' + why);
      }
      ok(/capped at 45 degrees/.test(capped.match.text) && !/capped/.test(off.match.text), 'the sentence names the cap only when it is on', capped.match.text);
    }
    // speed (inside a vm context, which is several times slower than a browser)
    const big = image(500, 400, (x, y) => [Math.min(255, 90 + x / 4 + (Math.hypot(x - 200, y - 200) < 90 ? 100 : 0)), 140 + y / 6, 200 - x / 5]);
    const tt = Date.now(); await run(big, { primaries: PRIM, white: WHITE, black: BLACK }, { chromaStrength: 5.3, chromaClusters: 4 });
    ok(Date.now() - tt < 8000, 'speed: 200k pixels in ' + (Date.now() - tt) + ' ms (inside a vm context)');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
