// Dev-time: node tools/calibrate-scatter.js
// Fits the per-paint `scatter` (opacity) values of the 'fitted' paints so that this page's
// Kubelka-Munk mixer matches Mixbox (fitted to real paint data; CC BY-NC, used here only as a local
// calibration reference) over random mixes. Titanium white is fixed at 1; only ratios matter.
// Prints the fitted values; paste them into js/paints.js (paints without data copy a similar pigment).
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
const mixbox = require(path.join(root, 'bench', 'node_modules', 'mixbox'));

const sandbox = { window: {}, Math };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
for (const f of ['paints', 'spectra', 'color', 'mix', 'solver']) vm.runInContext(fs.readFileSync(path.join(root, 'js', f + '.js'), 'utf8'), sandbox);
const PM = sandbox.window.PM, C = PM.color, M = PM.mix;
const P = PM.paintById;

const REDS = ['cadmium-red', 'quinacridone-magenta'], YELLOWS = ['cadmium-yellow-light', 'cadmium-yellow-hue'], BLUES = ['french-ultramarine', 'cobalt-blue-hue', 'phthalo-blue'];
const FREE = [...REDS, ...YELLOWS, ...BLUES, 'ivory-black'];

function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function makeSamples(n, seed) {
  const rng = seeded(seed), pick = (a) => a[Math.floor(rng() * a.length)], out = [];
  for (let i = 0; i < n; i++) {
    const ids = [pick(REDS), pick(YELLOWS), pick(BLUES), 'titanium-white', 'ivory-black'];
    let w;
    if (rng() < 0.5) w = PM.solver.generateTarget ? null : null;
    // sparse-ish random weights, mix of chromatic / white / black
    const raw = [Math.pow(rng(), 2), Math.pow(rng(), 2), Math.pow(rng(), 2), rng() < 0.6 ? rng() * 1.5 : 0, rng() < 0.25 ? rng() * 0.3 : 0];
    const tot = raw.reduce((a, b) => a + b, 0) || 1;
    w = raw.map((v) => v / tot);
    const lat = ids.map((id) => mixbox.rgbToLatent(C.hexToRgb(P[id].hex)));
    const z = new Array(mixbox.LATENT_SIZE).fill(0);
    lat.forEach((l, k) => l.forEach((v, j) => { z[j] += v * w[k]; }));
    const ref = C.rgbToOklab(mixbox.latentToRgb(z));
    out.push({ ids, w, ref });
  }
  return out;
}

function objective(scatter, samples) {
  let sum = 0;
  for (const s of samples) {
    const paints = s.ids.map((id) => Object.assign({}, P[id], { scatter: scatter[id] !== undefined ? scatter[id] : P[id].scatter }));
    const lab = M.mixDisplay(M.makeMixer(paints), s.w).lab;
    sum += C.labDist(lab, s.ref);
  }
  return sum / samples.length;
}

const train = makeSamples(1500, 1), hold = makeSamples(1500, 2);
const sc = { 'titanium-white': 1 };
const start = { 'cadmium-red': 0.4, 'quinacridone-magenta': 0.1, 'cadmium-yellow-light': 0.4, 'cadmium-yellow-hue': 0.3, 'french-ultramarine': 0.05, 'cobalt-blue-hue': 0.1, 'phthalo-blue': 0.05, 'ivory-black': 0.2 };
Object.assign(sc, start);
const ones = Object.assign({}, sc); FREE.forEach((id) => (ones[id] = 1));
console.log('mean Oklab dE vs Mixbox   all scatter=1: train', objective(ones, train).toFixed(4), ' holdout', objective(ones, hold).toFixed(4));
console.log('                          start guess   : train', objective(sc, train).toFixed(4), ' holdout', objective(sc, hold).toFixed(4));

let best = objective(sc, train);
for (let sweep = 0; sweep < 14; sweep++) {
  let improved = false;
  for (const id of FREE) {
    for (const f of [0.5, 0.7, 0.85, 0.93, 1.08, 1.18, 1.4, 2]) {
      const trial = Object.assign({}, sc, { [id]: Math.min(3, Math.max(0.003, sc[id] * f)) });
      const v = objective(trial, train);
      if (v < best - 1e-7) { best = v; sc[id] = trial[id]; improved = true; }
    }
  }
  console.log('sweep', sweep, 'train', best.toFixed(4));
  if (!improved) break;
}
console.log('\nfitted: train', objective(sc, train).toFixed(4), ' holdout', objective(sc, hold).toFixed(4));
for (const id of Object.keys(sc)) console.log('  ' + id.padEnd(24), +sc[id].toPrecision(3));
