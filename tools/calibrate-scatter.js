// Dev-time: node tools/calibrate-scatter.js [--write]
// Fits the `scatter` (opacity) value of every paint in js/paints.js so this page's Kubelka-Munk mixer
// agrees with Mixbox (fitted to real paint data; CC BY-NC, used here only as a local calibration
// reference) over random mixes of the page's own eight paints, each taken at its own swatch colour.
// Titanium white is fixed at 1 because only ratios matter. With --write the fitted values are written
// back into js/paints.js (then run tools/build-spectra.js is NOT needed: scatter is not in spectra.js).
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
const mixbox = require(path.join(root, 'bench', 'node_modules', 'mixbox'));

const sandbox = { window: {}, Math };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
for (const f of ['paints', 'spectra', 'color', 'mix']) vm.runInContext(fs.readFileSync(path.join(root, 'js', f + '.js'), 'utf8'), sandbox);
const PM = sandbox.window.PM, C = PM.color, M = PM.mix;
const PAINTS = PM.PAINTS, n = PAINTS.length;
const FREE = PAINTS.map((p) => p.id).filter((id) => id !== 'titanium-white');
const lat = PAINTS.map((p) => mixbox.rgbToLatent(C.hexToRgb(p.hex)));

function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function makeSamples(count, seed) {
  const rng = seeded(seed), out = [];
  while (out.length < count) {
    // sparse-ish: each chromatic paint active with p=0.4; usually some white, sometimes a little black
    const raw = PAINTS.map((p) => p.family === 'white' ? (rng() < 0.6 ? rng() * 1.5 : 0) : p.family === 'black' ? (rng() < 0.25 ? rng() * 0.3 : 0) : (rng() < 0.4 ? Math.pow(rng(), 2) : 0));
    const tot = raw.reduce((a, b) => a + b, 0);
    if (!tot) continue;
    const w = raw.map((v) => v / tot), z = new Array(mixbox.LATENT_SIZE).fill(0);
    lat.forEach((l, k) => l.forEach((v, j) => { z[j] += v * w[k]; }));
    out.push({ w, ref: C.rgbToOklab(mixbox.latentToRgb(z)) });
  }
  return out;
}
function objective(scatter, samples) {
  const mixer = M.makeMixer(PAINTS.map((p) => ({ id: p.id, scatter: scatter[p.id] })));
  let sum = 0;
  for (const s of samples) sum += C.labDist(M.mixDisplay(mixer, s.w).lab, s.ref);
  return sum / samples.length;
}

const train = makeSamples(1500, 1), hold = makeSamples(1500, 2);
const sc = {}; PAINTS.forEach((p) => { sc[p.id] = p.scatter; });
const ones = {}; PAINTS.forEach((p) => { ones[p.id] = p.id === 'titanium-white' ? 1 : 1; });
console.log('mean Oklab dE vs Mixbox   all scatter=1   : train', objective(ones, train).toFixed(4), ' holdout', objective(ones, hold).toFixed(4));
console.log('                          values in file  : train', objective(sc, train).toFixed(4), ' holdout', objective(sc, hold).toFixed(4));
let best = objective(sc, train);
for (let sweep = 0; sweep < 20; sweep++) {
  let improved = false;
  for (const id of FREE) for (const f of [0.5, 0.7, 0.85, 0.93, 1.08, 1.18, 1.4, 2]) {
    const trial = Object.assign({}, sc, { [id]: Math.min(3, Math.max(0.003, sc[id] * f)) });
    const v = objective(trial, train);
    if (v < best - 1e-7) { best = v; sc[id] = trial[id]; improved = true; }
  }
  if (!improved) break;
}
console.log('\nfitted: train', objective(sc, train).toFixed(4), ' holdout', objective(sc, hold).toFixed(4));
const fitted = {};
for (const p of PAINTS) { fitted[p.id] = +sc[p.id].toPrecision(3); console.log('  ' + p.id.padEnd(24), String(p.scatter).padEnd(8), '->', fitted[p.id]); }

if (process.argv.includes('--write')) {
  const file = path.join(root, 'js', 'paints.js');
  let src = fs.readFileSync(file, 'utf8');
  for (const p of PAINTS) src = src.replace(new RegExp("(id: '" + p.id + "'[^\\n]*scatter: )[0-9.]+"), '$1' + fitted[p.id]);
  fs.writeFileSync(file, src);
  console.log('\nwrote fitted scatter values into js/paints.js');
}
