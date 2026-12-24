// Node tests for the core (non-DOM) scripts: node tools/test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const sandbox = { window: {}, Math };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
for (const f of ['paints', 'spectra', 'color', 'mix', 'solver']) {
  vm.runInContext(fs.readFileSync(path.join(root, 'js', f + '.js'), 'utf8'), sandbox, { filename: f + '.js' });
}
vm.runInContext(fs.readFileSync(path.join(root, 'presets.js'), 'utf8'), sandbox, { filename: 'presets.js' });
const PM = sandbox.window.PM;
const C = PM.color, M = PM.mix, S = PM.solver, MX = PM.paletteMixer;
// Oklab -> [L, chroma, hue in degrees]; only the tests need this
const labToLch = (lab) => { const h = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI; return [lab[0], Math.hypot(lab[1], lab[2]), h < 0 ? h + 360 : h]; };

let passed = 0, failed = 0;
function ok(cond, msg, extra) {
  if (cond) { passed++; } else { failed++; console.log('  FAIL: ' + msg + (extra !== undefined ? '  -> ' + extra : '')); }
}
function section(name) { console.log('\n' + name); }
function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// weights in palette order from a name->percent map
const IDX = {}; PM.PAINTS.forEach((p, i) => { IDX[p.id] = i; });
const W = (m) => { const w = PM.PAINTS.map(() => 0); for (const k in m) w[IDX[k]] = m[k]; return w; };
const hex = (m) => M.mixDisplay(MX, W(m)).hex;
const hue = (m) => labToLch(M.mixDisplay(MX, W(m)).lab)[2];

section('palette');
{
  const fam = (f) => PM.PAINTS.filter((p) => p.family === f);
  ok(PM.PAINTS.length === 8 && MX.n === 8, 'eight paints: six primaries + white + black', PM.PAINTS.length);
  ok(fam('red').length === 2 && fam('yellow').length === 2 && fam('blue').length === 2, 'two reds, two yellows, two blues');
  ok(['red', 'yellow', 'blue'].every((f) => fam(f).filter((p) => p.temp === 'warm').length === 1 && fam(f).filter((p) => p.temp === 'cool').length === 1), 'each primary has one warm and one cool version');
  ok(PM.PAINTS.slice(0, 6).every((p) => p.family !== 'white' && p.family !== 'black') && PM.PAINTS[6].family === 'white' && PM.PAINTS[7].family === 'black', 'order: primaries, then white, then black');
  ok(PM.PAINTS.every((p) => PM.SPECTRA.KS[p.id] && PM.SPECTRA.KS[p.id].length === 38), 'every paint has a 38-band spectrum (run tools/build-spectra.js if not)');
  ok(PM.PAINTS.every((p) => p.scatter > 0 && /^#[0-9A-F]{6}$/i.test(p.hex) && p.confidence), 'every paint has hex, scatter and a provenance tag');
  ok(Object.keys(PM.SPECTRA.KS).length === 8, 'spectra.js holds only the palette (no stale paints)', Object.keys(PM.SPECTRA.KS));
}

section('presets.js (the shipped starter config)');
{
  const list = PM.PRESETS;
  ok(Array.isArray(list) && list.length > 0, 'PM.PRESETS is a non-empty list');
  ok(list.every((e) => e && typeof e.name === 'string' && e.name.trim() !== '' && typeof e.hex === 'string' && PM.color.hexToRgb(e.hex) !== null), 'every entry has a name and a valid hex colour', list.filter((e) => !(e && e.name && PM.color.hexToRgb(e.hex))));
  ok(new Set(list.map((e) => e.name)).size === list.length, 'preset names are unique');
}

section('color round-trips');
{
  let maxErr = 0;
  for (let i = 0; i < 2000; i++) {
    const rgb = [Math.random() * 255, Math.random() * 255, Math.random() * 255];
    const back = C.hsbToRgb(C.rgbToHsb(rgb));
    maxErr = Math.max(maxErr, ...back.map((v, k) => Math.abs(v - rgb[k])));
  }
  ok(maxErr < 1e-6, 'rgb->hsb->rgb', maxErr);
  ok(C.rgbToHex(C.hexToRgb('#1a2B3c')) === '#1A2B3C', 'hex round trip');
  ok(C.hexToRgb('zzz') === null && C.hexToRgb('#12') === null, 'bad hex rejected');
  let e2 = 0;
  for (let i = 0; i < 2000; i++) {
    const lin = [Math.random(), Math.random(), Math.random()];
    const back = C.oklabToLin(...C.linToOklab(...lin));
    e2 = Math.max(e2, ...back.map((v, k) => Math.abs(v - lin[k])));
  }
  ok(e2 < 1e-6, 'lin->oklab->lin', e2);
  const w = C.rgbToOklab([255, 255, 255]);
  ok(Math.abs(w[0] - 1) < 1e-3 && Math.abs(w[1]) < 1e-3, 'white is L=1 a=b=0', w);
}

section('mix sanity');
{
  for (const p of PM.PAINTS) {
    const got = M.mixDisplay(MX, W({ [p.id]: 100 }));
    const dE = C.labDist(got.lab, C.rgbToOklab(C.hexToRgb(p.hex)));
    ok(dE < 0.03, p.id + ' at 100% reproduces its masstone', dE.toFixed(4) + ' got ' + got.hex + ' want ' + p.hex);
  }
  const g1 = hue({ 'cerulean-blue-hue': 50, 'lemon-yellow-hue': 50 });
  ok(g1 > 110 && g1 < 200, 'cerulean + lemon yellow -> green hue', g1.toFixed(0) + ' ' + hex({ 'cerulean-blue-hue': 50, 'lemon-yellow-hue': 50 }));
  const o = hue({ 'cadmium-red-pale-hue': 50, 'cadmium-yellow-hue': 50 });
  ok(o > 40 && o < 80, 'warm red + warm yellow -> orange', o.toFixed(0));
  const pu = hue({ 'alizarin-crimson-hue': 50, 'ultramarine': 50 });
  ok(pu > 290 || pu < 20, 'cool red + warm blue -> purple/violet', pu.toFixed(0) + ' ' + hex({ 'alizarin-crimson-hue': 50, 'ultramarine': 50 }));
  // the classic reason for two of each primary: cool+cool mixes are cleaner than warm+warm
  const chroma = (m) => labToLch(M.mixDisplay(MX, W(m)).lab)[1];
  const cleanOrange = chroma({ 'cadmium-red-pale-hue': 50, 'cadmium-yellow-hue': 50}), dullOrange = chroma({ 'alizarin-crimson-hue': 50, 'cadmium-yellow-hue': 50 });
  ok(cleanOrange > dullOrange, 'warm red + warm yellow is a more vivid orange than cool red + warm yellow', [cleanOrange.toFixed(3), dullOrange.toFixed(3)]);
  const cleanGreen = chroma({ 'cerulean-blue-hue': 50, 'lemon-yellow-hue': 50 }), dullGreen = chroma({ 'ultramarine': 50, 'cadmium-yellow-hue': 50 });
  ok(cleanGreen > dullGreen, 'cool blue + cool yellow is a more vivid green than warm blue + warm yellow', [cleanGreen.toFixed(3), dullGreen.toFixed(3)]);
  // complements make a muted neutral, not pink (colorfle's failure)
  const muted = labToLch(M.mixDisplay(MX, W({ 'cadmium-red-pale-hue': 25, 'cadmium-yellow-hue': 25, 'ultramarine': 50 })).lab);
  ok(muted[1] < 0.12, 'red + yellow + blue is a muted neutral-ish colour', muted[1].toFixed(3));
  let prev = -1, mono = true;
  for (let wt = 0; wt <= 90; wt += 10) {
    const L = M.mixDisplay(MX, W({ 'cerulean-blue-hue': 100 - wt, 'titanium-white': wt })).lab[0];
    if (L < prev - 1e-9) mono = false;
    prev = L;
  }
  ok(mono, 'adding white raises lightness monotonically');
  prev = 2; mono = true;
  for (let bk = 0; bk <= 90; bk += 10) {
    const L = M.mixDisplay(MX, W({ 'cadmium-yellow-hue': 100 - bk, 'ivory-black': bk })).lab[0];
    if (L > prev + 1e-9) mono = false;
    prev = L;
  }
  ok(mono, 'adding black lowers lightness monotonically');
  const a = M.mixDisplay(MX, [10, 0, 20, 0, 30, 0, 20, 20]).lab, b = M.mixDisplay(MX, [1, 0, 2, 0, 3, 0, 2, 2]).lab;
  ok(C.labDist(a, b) < 1e-9, 'weights are scale invariant');
  const tint = labToLch(M.mixDisplay(MX, W({ 'cerulean-blue-hue': 20, 'titanium-white': 80 })).lab);
  ok(tint[0] > 0.8, 'a 20% cerulean tint on white is light', tint.map((v) => v.toFixed(2)));
  // the unrolled 8-paint path must equal the generic path
  const mx8 = M.makeMixer(PM.PAINTS.slice()), generic = M.makeMixer(PM.PAINTS.concat(PM.PAINTS[0])); // 9 paints -> generic loop
  const w8 = [5, 10, 15, 0, 20, 10, 30, 10], w9 = w8.concat([0]);
  ok(C.labDist(M.mixLab(mx8, w8, [0, 0, 0]), M.mixLab(generic, w9, [0, 0, 0])) < 1e-9, 'unrolled 8-paint mixer equals the generic one');
  console.log('  sample mixes: cerulean+lemon', hex({ 'cerulean-blue-hue': 50, 'lemon-yellow-hue': 50 }), ' red+cadmium yellow', hex({ 'cadmium-red-pale-hue': 50, 'cadmium-yellow-hue': 50 }),
    ' alizarin+ultramarine', hex({ 'alizarin-crimson-hue': 50, 'ultramarine': 50 }), ' ultramarine+cadmium yellow', hex({ 'ultramarine': 50, 'cadmium-yellow-hue': 50 }));
}

section('agreement with Mixbox on this palette (calibration reference; skipped if bench/ is not installed)');
{
  let mixbox = null;
  try { mixbox = require(path.join(root, 'bench', 'node_modules', 'mixbox')); } catch (e) { /* optional */ }
  if (!mixbox) console.log('  (skipped)');
  else {
    const rng = seeded(99); let sum = 0, n = 0;
    const lat = PM.PAINTS.map((p) => mixbox.rgbToLatent(C.hexToRgb(p.hex)));
    for (let i = 0; i < 400; i++) {
      const raw = PM.PAINTS.map((p, k) => (k < 6 ? (rng() < 0.4 ? Math.pow(rng(), 2) : 0) : k === 6 ? (rng() < 0.6 ? rng() * 1.5 : 0) : (rng() < 0.25 ? rng() * 0.3 : 0)));
      const tot = raw.reduce((a, b) => a + b, 0);
      if (!tot) continue;
      const ww = raw.map((v) => v / tot), z = new Array(mixbox.LATENT_SIZE).fill(0);
      lat.forEach((l, k) => l.forEach((v, j) => { z[j] += v * ww[k]; }));
      sum += C.labDist(M.mixDisplay(MX, ww).lab, C.rgbToOklab(mixbox.latentToRgb(z))); n++;
    }
    console.log('  mean Oklab dE vs Mixbox over', n, 'random mixes of the 8 palette paints:', (sum / n).toFixed(4));
    ok(sum / n < 0.1, 'model stays reasonably close to Mixbox on this palette (mean dE < 0.1)', (sum / n).toFixed(4));
  }
}

section('score');
{
  ok(S.score(0) === 100, 'score(0) = 100');
  ok(S.score(PM.config.DE_ZERO) === 0 && S.score(1) === 0, 'score >= DE_ZERO is 0');
  let mono = true, prev = 101;
  for (let d = 0; d < 0.4; d += 0.01) { const s = S.score(d); if (s > prev) mono = false; prev = s; }
  ok(mono, 'score is non-increasing in dE');
}

section('lattice + solver');
{
  let count = 0; S.forEachLattice(10, 8, (w) => { count++; if (w.reduce((a, b) => a + b, 0) !== 100) throw new Error('bad lattice point'); });
  ok(count === 19448, '10% lattice over 8 paints has 19,448 points (C(17,7))', count);
  // reachable targets are recovered to ~0 even though 8 paints give many equivalent recipes
  const rng = seeded(7); let worst = 0, sumDE = 0, n = 0;
  for (let i = 0; i < 40; i++) {
    // a reachable target: a random mix of 1-3 primaries plus maybe some white and black
    const w = [0, 0, 0, 0, 0, 0, 0, 0], k = 1 + Math.floor(rng() * 3);
    for (let j = 0; j < k; j++) w[Math.floor(rng() * 6)] += 1 + Math.floor(rng() * 40);
    if (rng() < 0.6) w[6] = Math.floor(rng() * 60);
    if (rng() < 0.2) w[7] = Math.floor(rng() * 15);
    const lab = M.mixDisplay(MX, w).lab;
    const sol = S.solve(MX, lab);
    worst = Math.max(worst, sol.dE); sumDE += sol.dE; n++;
  }
  ok(worst < 0.012 && sumDE / n < 0.003, 'recovers reachable targets (worst dE ' + worst.toFixed(5) + ', mean ' + (sumDE / n).toFixed(5) + ')', null);
  ok(S.solve(MX, C.rgbToOklab([60, 160, 80])).w.every((v) => Number.isInteger(v) && v >= 0) && S.solve(MX, C.rgbToOklab([60, 160, 80])).w.reduce((a, b) => a + b, 0) === 100, 'answer is whole percents summing to 100');
  // vs exhaustive 5% lattice (888,030 mixes) for out-of-gamut and in-gamut targets: solver must not lose
  for (const rgb of [[0, 255, 0], [255, 255, 0], [60, 160, 80], [240, 120, 20]]) {
    const tgt = C.rgbToOklab(rgb);
    let bf = Infinity; S.forEachLattice(5, 8, (w) => { const d = S.evalDE(MX, w, tgt); if (d < bf) bf = d; });
    const sol = S.solve(MX, tgt);
    ok(sol.dE <= bf + 1e-9, 'never worse than brute force over the 5% lattice for rgb ' + rgb, sol.dE.toFixed(4) + ' vs ' + bf.toFixed(4));
  }
  // seeds: the answer can never be worse than the player's own mix
  const attempt = [10, 10, 20, 10, 20, 10, 10, 10], tg = C.rgbToOklab([120, 90, 60]);
  const withSeed = S.solve(MX, tg, { seeds: [attempt], fast: true });
  ok(withSeed.dE <= S.evalDE(MX, attempt, tg) + 1e-12, 'answer never scores below a seeded attempt');
  const exact = [13, 0, 17, 0, 11, 29, 10, 20];
  const ex = S.solve(MX, M.mixDisplay(MX, exact).lab, { gridStep: 20, topK: 1, seeds: [exact] });
  ok(ex.dE < 1e-9, 'an exact seed is returned', ex.dE);
}

section('reachability thresholds');
{
  const dE = (rgb) => S.solve(MX, C.rgbToOklab(rgb)).dE;
  const yellow = dE([255, 255, 0]), cyan = dE([0, 255, 255]), green = dE([40, 170, 60]);
  console.log('  best dE: pure yellow', yellow.toFixed(3), ' pure cyan', cyan.toFixed(3), ' vivid green', green.toFixed(3));
  ok(yellow > 0.03 && yellow < 0.08, 'pure #FFFF00 is close but not perfectly reachable', yellow);
  ok(cyan > PM.config.HOPELESS_DE, 'pure cyan is flagged hopeless', cyan);
  ok(green < PM.config.UNREACHABLE_DE, 'a vivid mid green is reachable', green);
}

section('shuffle');
{
  // A shuffled target is just a random colour: R, G and B drawn independently and uniformly from 0..255.
  const rng = seeded(42), N = 6000, ch = [[], [], []];
  for (let i = 0; i < N; i++) {
    S.generateTarget(rng).forEach((v, k) => ch[k].push(v));
  }
  ok(ch.every((a) => a.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)), 'every channel is a whole number in 0..255');
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  ok(ch.every((a) => Math.abs(mean(a) - 127.5) < 4), 'every channel averages about 127.5', ch.map((a) => mean(a).toFixed(1)));
  ok(ch.every((a) => Math.min(...a) <= 2 && Math.max(...a) >= 253), 'every channel reaches both ends of 0..255');
  const hist = (a) => { const h = new Array(8).fill(0); a.forEach((v) => h[v >> 5]++); return h; };
  ok(ch.every((a) => hist(a).every((n) => Math.abs(n / N - 0.125) < 0.02)), 'every channel is flat across 8 equal bins', ch.map((a) => hist(a).map((n) => (n / N).toFixed(2)).join(' ')));
  const corr = (a, b) => { const ma = mean(a), mb = mean(b); let sab = 0, sa = 0, sb = 0; a.forEach((v, i) => { sab += (v - ma) * (b[i] - mb); sa += (v - ma) ** 2; sb += (b[i] - mb) ** 2; }); return sab / Math.sqrt(sa * sb); };
  ok(Math.abs(corr(ch[0], ch[1])) < 0.05 && Math.abs(corr(ch[0], ch[2])) < 0.05 && Math.abs(corr(ch[1], ch[2])) < 0.05, 'the three channels are independent', [corr(ch[0], ch[1]), corr(ch[0], ch[2]), corr(ch[1], ch[2])].map((v) => v.toFixed(3)));
  const a1 = S.generateTarget(seeded(5)).join(), a2 = S.generateTarget(seeded(5)).join();
  ok(a1 === a2, 'the same rng gives the same target');
  ok(S.generateTarget().length === 3, 'works with no rng argument (Math.random)');
}

section('performance');
{
  const targets = [[40, 170, 60], [200, 80, 120], [90, 90, 200], [240, 200, 20], [120, 60, 30]].map((c) => C.rgbToOklab(c));
  for (const mode of ['fast', 'full']) {
    const times = targets.map((t) => { const s = process.hrtime.bigint(); S.solve(MX, t, { fast: mode === 'fast' }); return Number(process.hrtime.bigint() - s) / 1e6; });
    console.log('  ' + mode + ' solve, ms:', times.map((v) => v.toFixed(0)).join(' '));
    ok(Math.max(...times) < 150, mode + ' solve is comfortably interactive (<150 ms in Node)', Math.max(...times).toFixed(0));
  }
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
