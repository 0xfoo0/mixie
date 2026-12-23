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
const PM = sandbox.window.PM;
const C = PM.color, M = PM.mix, S = PM.solver, P = PM.paintById;

let passed = 0, failed = 0;
function ok(cond, msg, extra) {
  if (cond) { passed++; } else { failed++; console.log('  FAIL: ' + msg + (extra !== undefined ? '  -> ' + extra : '')); }
}
function section(name) { console.log('\n' + name); }
function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

const white = P['titanium-white'], black = P['ivory-black'];
const pool = (vib) => {
  const pick = (fam) => PM.PAINTS.filter((p) => p.family === fam && (p.set === 'base' || (vib && p.set === 'vibrant')));
  return { red: pick('red'), yellow: pick('yellow'), blue: pick('blue'), white, black };
};
const mixerOf = (r, y, b) => M.makeMixer([P[r], P[y], P[b], white, black]);
const lch = (hex) => C.labToLch(C.rgbToOklab(C.hexToRgb(hex)));
const hueDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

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
    const lab = C.linToOklab(...lin), back = C.oklabToLin(...lab);
    e2 = Math.max(e2, ...back.map((v, k) => Math.abs(v - lin[k])));
  }
  ok(e2 < 1e-6, 'lin->oklab->lin', e2);
  const w = C.rgbToOklab([255, 255, 255]);
  ok(Math.abs(w[0] - 1) < 1e-3 && Math.abs(w[1]) < 1e-3, 'white is L=1 a=b=0', w);
}

section('mix sanity');
{
  // each paint alone reproduces its masstone (within gamut mapping / reconstruction tolerance)
  for (const p of PM.PAINTS) {
    const mixer = M.makeMixer([p, p, p, p, p]);
    const got = M.mixDisplay(mixer, [20, 20, 20, 20, 20]);
    const dE = C.labDist(got.lab, C.rgbToOklab(C.hexToRgb(p.hex)));
    ok(dE < 0.03, p.id + ' reproduces masstone', dE.toFixed(4) + ' got ' + got.hex + ' want ' + p.hex);
  }
  const hueOf = (mixer, w) => C.labToLch(M.mixDisplay(mixer, w).lab)[2];
  const m1 = mixerOf('cadmium-red-hue', 'lemon-yellow-hue', 'french-ultramarine');
  // [red, yellow, blue, white, black]
  const green = M.mixDisplay(m1, [0, 50, 50, 0, 0]);
  const gh = C.labToLch(green.lab)[2];
  // Known weak spot (see paints.js): ultramarine+yellow is duller/browner than Mixbox's clear green.
  // We only require an olive-to-green hue, not a vivid green.
  ok(gh > 70 && gh < 200, 'ultramarine + lemon yellow -> olive/green hue (known to be dull)', gh.toFixed(0) + ' ' + green.hex);
  const m2 = mixerOf('cadmium-red-hue', 'cadmium-yellow-hue', 'cobalt-blue-hue');
  const g2 = M.mixDisplay(m2, [0, 50, 50, 0, 0]);
  const g2h = C.labToLch(g2.lab)[2];
  ok(g2h > 110 && g2h < 200, 'cobalt + cadmium yellow hue -> green hue', g2h.toFixed(0) + ' ' + g2.hex);
  const orange = M.mixDisplay(m2, [50, 50, 0, 0, 0]);
  const oh = C.labToLch(orange.lab)[2];
  ok(oh > 40 && oh < 80, 'red + yellow -> orange', oh.toFixed(0) + ' ' + orange.hex);
  const purple = M.mixDisplay(mixerOf('permanent-rose', 'lemon-yellow-hue', 'french-ultramarine'), [50, 0, 50, 0, 0]);
  const ph = C.labToLch(purple.lab)[2];
  ok(ph > 290 || ph < 20, 'rose + ultramarine -> purple/violet', ph.toFixed(0) + ' ' + purple.hex);
  // complement of orange + blue is not pink: should be low chroma and not in 330-360/0-20 pink band with high chroma
  const brown = M.mixDisplay(mixerOf('cadmium-red-hue', 'cadmium-yellow-hue', 'french-ultramarine'), [25, 25, 50, 0, 0]);
  const bl = C.labToLch(brown.lab);
  ok(bl[1] < 0.12, 'red+yellow+blue is a muted neutral-ish colour', bl[1].toFixed(3) + ' ' + brown.hex);
  // white monotonically lightens, black monotonically darkens
  let prev = -1, mono = true;
  for (let wt = 0; wt <= 90; wt += 10) {
    const L = M.mixDisplay(m2, [0, 0, 100 - wt, wt, 0]).lab[0];
    if (L < prev - 1e-9) mono = false;
    prev = L;
  }
  ok(mono, 'adding white raises lightness monotonically');
  prev = 2; mono = true;
  for (let bk = 0; bk <= 90; bk += 10) {
    const L = M.mixDisplay(m2, [0, 100 - bk, 0, 0, bk]).lab[0];
    if (L > prev + 1e-9) mono = false;
    prev = L;
  }
  ok(mono, 'adding black lowers lightness monotonically');
  // scale invariance of weights
  const a = M.mixDisplay(m2, [10, 20, 30, 20, 20]).lab, b = M.mixDisplay(m2, [1, 2, 3, 2, 2]).lab;
  ok(C.labDist(a, b) < 1e-9, 'weights are scale invariant');
  // white tint of blue stays blue-ish hue
  const tint = M.mixDisplay(m2, [0, 0, 20, 80, 0]);
  const th = C.labToLch(tint.lab);
  ok(th[0] > 0.8 && hueDiff(th[2], lch('#002185')[2]) < 40, 'white tint of cobalt stays blue and light', tint.hex + ' ' + th.map((v) => v.toFixed(2)));
  console.log('  sample mixes: UM+lemon', green.hex, ' cobalt+cadY', g2.hex, ' red+yellow', orange.hex, ' rose+UM', purple.hex, ' RYB', brown.hex);
}

section('agreement with Mixbox (calibration reference; skipped if bench/ is not installed)');
{
  let mixbox = null;
  try { mixbox = require(path.join(root, 'bench', 'node_modules', 'mixbox')); } catch (e) { /* optional */ }
  if (!mixbox) console.log('  (skipped)');
  else {
    const fitted = PM.PAINTS.filter((p) => p.confidence === 'fitted' && p.family !== 'white');
    const by = (f) => fitted.filter((p) => p.family === f);
    const rng = seeded(99); let sum = 0, n = 0;
    for (let i = 0; i < 400; i++) {
      const pick = (a) => a[Math.floor(rng() * a.length)];
      const paints = [pick(by('red')), pick(by('yellow')), pick(by('blue')), white, black];
      const raw = [Math.pow(rng(), 2), Math.pow(rng(), 2), Math.pow(rng(), 2), rng() < 0.6 ? rng() * 1.5 : 0, rng() < 0.25 ? rng() * 0.3 : 0];
      const tot = raw.reduce((a, b) => a + b, 0), w = raw.map((v) => v / tot);
      const z = new Array(mixbox.LATENT_SIZE).fill(0);
      paints.forEach((p, k) => mixbox.rgbToLatent(C.hexToRgb(p.hex)).forEach((v, j) => { z[j] += v * w[k]; }));
      const ref = C.rgbToOklab(mixbox.latentToRgb(z));
      sum += C.labDist(M.mixDisplay(M.makeMixer(paints), w).lab, ref); n++;
    }
    console.log('  mean Oklab dE vs Mixbox over 400 random mixes of the fitted paints:', (sum / n).toFixed(4));
    ok(sum / n < 0.07, 'model stays calibrated to Mixbox (mean dE < 0.07)', (sum / n).toFixed(4));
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

section('solver');
{
  const rng = seeded(7);
  const mixer = mixerOf('cadmium-red-hue', 'lemon-yellow-hue', 'french-ultramarine');
  let worst = 0, sumDE = 0, n = 0;
  for (let i = 0; i < 40; i++) {
    const w = [0, 0, 0, 0, 0];
    let left = 100;
    for (let k = 0; k < 4; k++) { const v = Math.floor(rng() * (left + 1) / (k === 0 ? 1.5 : 1)); w[k] = v; left -= v; }
    w[4] = left;
    const target = M.mixDisplay(mixer, w).lab;
    const sol = S.solveTriad(mixer, target);
    worst = Math.max(worst, sol.dE); sumDE += sol.dE; n++;
  }
  // Dark mixes have local minima where 1% steps matter; accept < ~0.5 JND worst case, < 0.1 JND mean.
  ok(worst < 0.012 && sumDE / n < 0.003, 'recovers reachable targets (worst dE ' + worst.toFixed(5) + ', mean ' + (sumDE / n).toFixed(5) + ')');
  // out-of-gamut target vs brute force on 5% lattice: solver must not be worse
  const tgt = C.rgbToOklab([0, 255, 0]);
  const sol = S.solveTriad(mixer, tgt);
  let bf = Infinity;
  S.forEachLattice(5, (w) => { bf = Math.min(bf, S.evalDE(mixer, w, tgt)); });
  ok(sol.dE <= bf + 1e-12, 'never worse than brute-force 5% lattice', sol.dE.toFixed(4) + ' vs ' + bf.toFixed(4));
  ok(sol.w.reduce((a, b) => a + b, 0) === 100 && sol.w.every((v) => Number.isInteger(v) && v >= 0), 'answer is whole percents summing to 100', sol.w);
  // seeds: a seed better than the grid must be kept
  const seeded2 = S.solveTriad(mixer, M.mixDisplay(mixer, [13, 37, 11, 29, 10]).lab, { gridStep: 20, topK: 1, seeds: [[13, 37, 11, 29, 10]] });
  ok(seeded2.dE < 1e-9, 'a seed that is exact is returned', seeded2.dE);
  // the solver must not lose to the player's attempt
  const attempt = [30, 30, 20, 10, 10], tg = C.rgbToOklab([120, 90, 60]);
  const withSeed = S.solveTriad(mixer, tg, { seeds: [attempt] });
  ok(withSeed.dE <= S.evalDE(mixer, attempt, tg) + 1e-12, 'answer never scores below a seeded attempt');
}

section('triad choice');
{
  const pBase = S.triadMixers(pool(false)), pVib = S.triadMixers(pool(true));
  console.log('  triads: base', pBase.length, ' with vibrant', pVib.length);
  ok(pBase.length === 3 * 2 * 3 && pVib.length === 6 * 4 * 4, 'pool sizes (base 18, vibrant 96)');
  // vibrant extras are *added*: every base paint is still present
  const vibPool = pool(true), basePool = pool(false);
  ok(basePool.red.every((p) => vibPool.red.includes(p)) && basePool.blue.every((p) => vibPool.blue.includes(p)) &&
    basePool.yellow.every((p) => vibPool.yellow.includes(p)), 'vibrant pool is a superset of base pool');
  const t0 = Date.now();
  const green = C.rgbToOklab([40, 170, 60]);
  const r = S.pickTriad(pVib, green, seeded(3));
  console.log('  vibrant mid green ->', r.mixer.paints.slice(0, 3).map((p) => p.name).join(' / '), ' dMin', r.dMin.toFixed(3), 'hopeless', r.hopeless, (Date.now() - t0) + 'ms');
  ok(r.dMin < 0.12, 'a vibrant green is at least roughly reachable', r.dMin);
  const bright = C.rgbToOklab([255, 255, 0]);
  const ry = S.pickTriad(pBase, bright, seeded(3));
  console.log('  pure #FFFF00 (base pool) -> dMin', ry.dMin.toFixed(3), 'hopeless', ry.hopeless);
  ok(ry.dMin > 0.03 && ry.dMin < 0.08, 'pure yellow is close but not perfectly reachable with base paints', ry.dMin);
  const rc = S.pickTriad(pBase, C.rgbToOklab([0, 255, 255]), seeded(3));
  ok(rc.hopeless, 'pure cyan is flagged hopeless', rc.dMin);
}

section('shuffle');
{
  const rng = seeded(42);
  for (const vib of [false, true]) {
    const pl = pool(vib);
    let bad = 0, stretched = 0, high = 0, N = 300, maxDE = 0, minL = 9, maxL = 0, chromas = [];
    const t0 = Date.now();
    for (let i = 0; i < N; i++) {
      const t = S.generateTarget(pl, rng);
      maxDE = Math.max(maxDE, t.bestDE);
      minL = Math.min(minL, t.lab[0]); maxL = Math.max(maxL, t.lab[0]);
      if (t.bestDE > PM.config.SHUFFLE_MAX_DE) bad++;
      if (t.source.stretched) stretched++;
      const ch = Math.hypot(t.lab[1], t.lab[2]); chromas.push(ch);
    }
    chromas.sort((a, b) => a - b);
    const ms = Date.now() - t0;
    console.log('  vibrant=' + vib + ': ' + N + ' targets in ' + ms + 'ms; stretched ' + stretched + '; maxBestDE ' + maxDE.toFixed(3) +
      '; L ' + minL.toFixed(2) + '-' + maxL.toFixed(2) + '; chroma median/p90 ' + chromas[N >> 1].toFixed(3) + '/' + chromas[Math.floor(N * 0.9)].toFixed(3));
    ok(bad === 0, 'all shuffled targets within SHUFFLE_MAX_DE (vibrant=' + vib + ')');
    ok(minL >= PM.config.MIN_L - 0.02 && maxL <= PM.config.MAX_L + 0.02, 'shuffled lightness within bounds');
    ok(stretched > N * 0.1, 'some targets are stretched');
  }
}

section('performance (debug live path)');
{
  const mixers = S.triadMixers(pool(true));
  const targets = [[40, 170, 60], [200, 80, 120], [90, 90, 200], [240, 200, 20], [120, 60, 30]].map((c) => C.rgbToOklab(c));
  for (const mode of ['fast', 'full']) {
    const times = targets.map((t) => { const s = process.hrtime.bigint(); S.bestOverTriads(mixers, t, { fast: mode === 'fast' }); return Number(process.hrtime.bigint() - s) / 1e6; });
    console.log('  ' + mode + ' bestOverTriads over 96 triads, ms:', times.map((v) => v.toFixed(0)).join(' '));
  }
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
