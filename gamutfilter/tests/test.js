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
['config', 'colorsource', 'metric', 'sampler', 'nearest', 'tone', 'apply', 'engine', 'downsample', 'wheel', 'imageio', 'inputs'].forEach((n) => load('gamutfilter/' + n + '.js'));
const PM = sandbox.window.PM, gf = PM.gf, C = PM.color, M = PM.mix;

let passed = 0, failed = 0;
function ok(cond, msg, extra) { if (cond) passed++; else { failed++; console.log('  FAIL: ' + msg + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); } }
const section = (n) => console.log('\n' + n);
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const seeded = (seed) => gf.util.seeded(seed);
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const rgbOf = (hex) => C.hexToRgb(hex);

// Coarse settings keep the many builds fast; the shipped settings are used in the sections that say so.
const COARSE = { voxel: 0.02, randomSamples: 30000, seed: 7, sliceMs: 1000, tone: 'none' }; // 'none': these sections test the plain nearest-colour filter
const SHIPPED = { sliceMs: 1000, tone: 'none' };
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
    const TONE_BUILD = { voxel: 0.01, randomSamples: 250000, seed: 7, sliceMs: 1000, tone: 'none' };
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

    // curves, on made-up statistics and a made-up gamut so the numbers are exact
    const fake = { darkest: 0.40, lightest: 0.98, effDark: 0.42, effLight: 0.97, slices: null };
    const O = { toneRange: 'effective', toneKnee: 0.3, toneMinSpan: 0.05 };
    const stat = (lo, hi) => ({ count: 100, lo, hi, min: lo, max: hi, hist: null });
    const grid = Array.from({ length: 2001 }, (_, i) => i / 2000);
    const none = T.modes.get('none').fit(stat(0, 1), fake, O);
    ok(none.identity && grid.every((L) => none.lut[Math.round(L * none.lutSize)] === Math.round(L * none.lutSize) / none.lutSize), 'none: identity');
    const cmp = T.modes.get('compress').fit(stat(0.05, 0.99), fake, O), p = cmp.params;
    ok(!cmp.identity && p.darkActive && p.lightActive && p.dark === 0.42 && p.light === 0.97, 'compress: both ends are active when the image exceeds the range', p);
    let mono = true, within = true;
    for (let i = 1; i < grid.length; i++) if (cmp.analytic(grid[i]) < cmp.analytic(grid[i - 1]) - 1e-12) mono = false;
    for (const L of grid) if (L >= p.lo && L <= p.hi) { const v = cmp.analytic(L); if (v < p.dark - 1e-9 || v > p.light + 1e-9) within = false; }
    ok(mono, 'compress: monotone non-decreasing');
    ok(within, 'compress: the image\'s range lands inside the paints\' range');
    ok(near(cmp.analytic(p.lo), p.dark, 1e-12) && near(cmp.analytic(p.hi), p.light, 1e-12) && cmp.analytic(0) === p.dark && cmp.analytic(1) === p.light, 'compress: lo -> dark end, hi -> light end, beyond the percentiles it clamps');
    ok(grid.every((L) => L < p.kneeLow || L > p.kneeHigh || cmp.analytic(L) === L), 'compress: exactly the identity between the knees');
    const eps = 1e-6, slopeAt = (f, x) => (f(x) - f(x - eps)) / eps;
    ok(near(cmp.analytic(p.kneeLow), p.kneeLow, 1e-9) && slopeAt(cmp.analytic, p.kneeLow) > 0.9 && near(slopeAt(cmp.analytic, p.kneeLow + 2 * eps), 1, 1e-6), 'compress: continuous at the knee, slope 0.9+ on the squeezed side (heavy squeeze) and 1 above', slopeAt(cmp.analytic, p.kneeLow));
    const mild = T.modes.get('compress').fit(stat(0.2, 0.9), fake, O);
    ok(near(slopeAt(mild.analytic, mild.params.kneeLow), 1, 1e-4), 'compress: slope exactly 1 at the knee when the squeeze is mild (no kink)', slopeAt(mild.analytic, mild.params.kneeLow));
    const hs = (cmp.analytic(p.kneeHigh) - cmp.analytic(p.kneeHigh - eps)) / eps;
    ok(near(cmp.analytic(p.kneeHigh), p.kneeHigh, 1e-9) && near(hs, 1, 0.02), 'compress: the light end behaves the same way', hs);
    ok(T.modes.get('compress').fit(stat(0.5, 0.9), fake, O).identity, 'compress: an image that already fits gets the identity');
    const dOnly = T.modes.get('compress').fit(stat(0.05, 0.9), fake, O);
    ok(dOnly.params.darkActive && !dOnly.params.lightActive && dOnly.analytic(0.95) === 0.95, 'compress: only the end that is out of range is touched');
    const steep = T.modes.get('compress').fit(stat(0.0, 0.9), { darkest: 0.9, lightest: 0.98, effDark: 0.9, effLight: 0.98, slices: null }, Object.assign({}, O, { toneRange: 'darkest' }));
    let mono2 = true; for (let i = 1; i < grid.length; i++) if (steep.analytic(grid[i]) < steep.analytic(grid[i - 1]) - 1e-12) mono2 = false;
    ok(mono2, 'compress: stays monotone even for a very heavy squeeze');
    let bakeErr = 0; const rr = seeded(3);
    for (let i = 0; i < 2000; i++) { const L = rr(), o3 = cmp.map([L, 0.1, -0.2], [0, 0, 0]); bakeErr = Math.max(bakeErr, Math.abs(o3[0] - cmp.analytic(L))); if (o3[1] !== 0.1 || o3[2] !== -0.2) bakeErr = 9; }
    ok(bakeErr < 1e-3, 'the baked table follows the analytic curve within 1e-3, and a, b pass through', bakeErr);
    const str = T.modes.get('stretch').fit(stat(0.05, 0.99), fake, O);
    let mono3 = true; for (let i = 1; i < grid.length; i++) if (str.analytic(grid[i]) < str.analytic(grid[i - 1]) - 1e-12) mono3 = false;
    ok(near(str.analytic(0.05), 0.42, 1e-12) && near(str.analytic(0.99), 0.97, 1e-12) && mono3 && near(str.analytic(0.52), 0.695, 1e-9), 'stretch: lo -> dark end, hi -> light end, linear, monotone', str.analytic(0.52));
    ok(near(T.modes.get('stretch').fit(stat(0.55, 0.65), fake, O).analytic(0.55), 0.42, 1e-12), 'stretch also expands a low-contrast image');
    const fl = T.modes.get('stretch').fit(stat(0.50, 0.52), fake, O);
    ok(fl.identity && fl.params.skipped === 'flat', 'stretch: a nearly flat image is left alone');
    ok(T.modes.get('stretch').fit({ count: 0, lo: 0, hi: 0 }, fake, O).identity && T.modes.get('compress').fit({ count: 0, lo: 0, hi: 0 }, fake, O).identity, 'an empty analysis gives identity curves');
    ok(T.describe(str, stat(0.05, 0.99)).indexOf('0.05 to 0.99') >= 0 && T.describe(none, stat(0, 1)) === '' && /nearly flat/.test(T.describe(fl, stat(0.5, 0.52))), 'describe() sentences');
    let threw = false; try { T.modes.get('nope'); } catch (e) { threw = /unknown brightness mode/.test(e.message); }
    ok(threw && T.modes.names().join() === 'none,compress,stretch' && T.modes.list()[2].label === "Use the paints' full range", 'registry: names, labels, unknown mode is an error');
    ok(gf.config.toneMode === 'stretch' && gf.config.toneRange === 'effective', 'defaults: stretch, effective range');

    // pipeline: a grey ramp through the light trio WITHOUT black
    const ramp = image(256, 1, (x) => [x, x, x]);
    const Lout = (o, i) => C.rgbToOklab([o.data[4 * i], o.data[4 * i + 1], o.data[4 * i + 2]])[0];
    const plateau = (o) => { const m = {}; let best = 0; for (let i = 0; i < 256; i++) { const k = o.data[4 * i] + ',' + o.data[4 * i + 1] + ',' + o.data[4 * i + 2]; m[k] = (m[k] || 0) + 1; best = Math.max(best, m[k]); } return best / 256; };
    const distinct = (o, from, to) => new Set(Array.from({ length: to - from }, (_, i) => o.data.slice(4 * (from + i), 4 * (from + i) + 3).join())).size;
    const oNone = await gf.engine.filter(g, ramp, { tone: 'none' }), oStr = await gf.engine.filter(g, ramp, { tone: 'stretch' }), oCmp = await gf.engine.filter(g, ramp, { tone: 'compress' });
    ok(plateau(oNone) >= 0.25, 'without the fit about a third of the ramp collapses to one colour (the problem)', plateau(oNone));
    for (const [name, o] of [['stretch', oStr], ['compress', oCmp]]) {
      let nonDec = true; for (let i = 1; i < 256; i++) if (Lout(o, i) < Lout(o, i - 1) - 0.004) nonDec = false;
      ok(nonDec, name + ': output lightness never goes down along the ramp');
      ok(name === 'stretch' ? plateau(o) < 0.07 : plateau(o) < 0.2 && plateau(o) < plateau(oNone) * 0.7, name + ': far fewer collapsed pixels than without the fit (stretch under 7%, compress under 20%)', [name, plateau(o), plateau(oNone)]);
      ok(distinct(o, 0, 26) >= 4 * distinct(oNone, 0, 26) && distinct(o, 0, 26) >= 4, name + ': the darkest tenth keeps several distinct colours (none: ' + distinct(oNone, 0, 26) + ')', [distinct(o, 0, 26), distinct(oNone, 0, 26)]);
    }
    ok(Lout(oStr, 0) < prof.effDark + 0.04 && Lout(oStr, 255) > prof.effLight - 0.04, 'stretch: the darkest and lightest ramp ends land at the ends of the paints\' range', [Lout(oStr, 0), Lout(oStr, 255), prof.effDark, prof.effLight]);
    ok(oStr.tone.mode === 'stretch' && /Brightness fitted/.test(oStr.tone.text) && oNone.tone.text === '' && oNone.tone.identity, 'the result says what was done');
    // containment in every mode
    const palette = new Set();
    for (let id = 0; id < t.size; id++) if (t.occ[id]) palette.add(t.repRgb[3 * id] * 65536 + t.repRgb[3 * id + 1] * 256 + t.repRgb[3 * id + 2]);
    for (const mode of ['none', 'compress', 'stretch']) {
      const px = randomPixels(15000, 202), o = await gf.engine.filter(g, px, { tone: mode });
      let all = true; for (let i = 0; i < 15000; i++) if (!palette.has(o.data[4 * i] * 65536 + o.data[4 * i + 1] * 256 + o.data[4 * i + 2])) all = false;
      ok(all, mode + ': every output pixel is still a mixable colour');
    }
    // an image that already fits: compress == none, byte for byte
    const fits = image(60, 60, (x, y) => { const v = 130 + ((x * 7 + y * 3) % 70); return [v, v - 10, v - 20]; });
    const fo = await gf.engine.filter(g, fits, { tone: 'compress' }), fn = await gf.engine.filter(g, fits, { tone: 'none' });
    ok(fo.tone.identity && fo.data.join() === fn.data.join(), 'an image inside the reachable range comes out byte-identical with compress and none', fo.tone.params);
    ok(/already fits/.test(fo.tone.text), 'and says so');
    // statistics: error is against the ORIGINAL pixel, also when the lightness was moved
    const px = randomPixels(3000, 17), so = await gf.engine.filter(g, px, { tone: 'stretch', differDE: 0.05 });
    const stats = T.analyze(px), curve = T.modes.get('stretch').fit(stats, g.profile, gf.config);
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
    const m1 = await gf.engine.filter(g, opaque, { tone: 'stretch' }), m2 = await gf.engine.filter(g, mixed, { tone: 'stretch' });
    ok(m1.tone.params.lo === m2.tone.params.lo && m1.tone.params.hi === m2.tone.params.hi && m1.data.join() === m2.data.slice(0, 16000).join(), 'transparent pixels are ignored by the fit and the output of the others is unchanged');
    // a mode registered from outside works through the engine
    T.modes.register({ name: 'test-dark', label: 'test', fit: () => T.identityCurve('test-dark', 'test') });
    ok((await gf.engine.filter(g, ramp, { tone: 'test-dark' })).data.join() === oNone.data.join(), 'a registered mode can be used by name');
    // cost
    const rnd4 = randomPixels(4000000, 5), tN = Date.now();
    await gf.engine.filter(g, rnd4, { tone: 'none' });
    const msN = Date.now() - tN, tS = Date.now();
    await gf.engine.filter(g, rnd4, { tone: 'stretch' });
    const msS = Date.now() - tS;
    ok(msS < msN * 1.4 + 400, '4M random pixels: stretch costs little more than none (' + msS + ' ms vs ' + msN + ' ms)', [msS, msN]);
    console.log('  (tone: 4M pixels none ' + msN + ' ms, stretch ' + msS + ' ms, analyze 2000x2000 ' + ams + ' ms; light trio no black: darkest ' + prof.darkest.toFixed(3) + ', effective ' + prof.effDark.toFixed(3) + '..' + prof.effLight.toFixed(3) + ')');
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

  section('wheel');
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

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
