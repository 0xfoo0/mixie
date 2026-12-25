// Dev-time: node tools/calibrate-scatter.js [--write] [--presets FILE]
// Fits the `scatter` (opacity) value of every colour in the full list of presets.js (white and black included) so this page's
// Kubelka-Munk mixer agrees with Mixbox (fitted to real paint data; CC BY-NC, used here only as a local calibration
// reference) over random mixes of those colours, each taken at its own swatch colour. The colour with role 'white' is fixed at 1
// because only ratios matter. A colour with no scatter yet starts from the default (0.1). With --write the fitted values are
// written back into the entries of presets.js (no rebuild needed: scatter is not in spectra.js); an entry the script cannot find
// on one line as  name: '...' ... scatter: <number>  is reported and left alone. Every colour needs a spectrum in js/spectra.js
// first (node tools/build-spectra.js). --presets reads (and writes) another file than presets.js.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
const mixbox = require(path.join(root, 'bench', 'node_modules', 'mixbox'));

const argAfter = (flag, dflt) => { const i = process.argv.indexOf(flag); return i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : dflt; };
const presetsFile = argAfter('--presets', path.join(root, 'presets.js'));

const sandbox = { window: {}, Math, console };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
for (const f of ['js/spectra.js', 'js/color.js', 'js/mix.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), sandbox, { filename: f });
vm.runInContext(fs.readFileSync(presetsFile, 'utf8'), sandbox, { filename: presetsFile });
vm.runInContext(fs.readFileSync(path.join(root, 'js', 'palette.js'), 'utf8'), sandbox, { filename: 'js/palette.js' });
const PM = sandbox.window.PM, C = PM.color, M = PM.mix;
const PAINTS = PM.paletteColors; // the normalised full list: { name, hex, scatter, role, note }
if (PM.paintSetsError && !PAINTS.length) { console.error(PM.paintSetsError); process.exit(1); }
const FREE = PAINTS.filter((p) => p.role !== 'white').map((p) => p.name);
const lat = PAINTS.map((p) => mixbox.rgbToLatent(C.hexToRgb(p.hex)));

function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function makeSamples(count, seed) {
  const rng = seeded(seed), out = [];
  while (out.length < count) {
    // sparse-ish: each chromatic paint active with p=0.4; usually some white, sometimes a little black
    const raw = PAINTS.map((p) => p.role === 'white' ? (rng() < 0.6 ? rng() * 1.5 : 0) : p.role === 'black' ? (rng() < 0.25 ? rng() * 0.3 : 0) : (rng() < 0.4 ? Math.pow(rng(), 2) : 0));
    const tot = raw.reduce((a, b) => a + b, 0);
    if (!tot) continue;
    const w = raw.map((v) => v / tot), z = new Array(mixbox.LATENT_SIZE).fill(0);
    lat.forEach((l, k) => l.forEach((v, j) => { z[j] += v * w[k]; }));
    out.push({ w, ref: C.rgbToOklab(mixbox.latentToRgb(z)) });
  }
  return out;
}
function objective(scatter, samples) {
  const mixer = M.makeMixer(PAINTS.map((p) => ({ hex: p.hex, scatter: scatter[p.name] })));
  let sum = 0;
  for (const s of samples) sum += C.labDist(M.mixDisplay(mixer, s.w).lab, s.ref);
  return sum / samples.length;
}

const train = makeSamples(1500, 1), hold = makeSamples(1500, 2);
const sc = {}; PAINTS.forEach((p) => { sc[p.name] = p.scatter; });
const ones = {}; PAINTS.forEach((p) => { ones[p.name] = 1; });
console.log('mean Oklab dE vs Mixbox   all scatter=1   : train', objective(ones, train).toFixed(4), ' holdout', objective(ones, hold).toFixed(4));
console.log('                          values in file  : train', objective(sc, train).toFixed(4), ' holdout', objective(sc, hold).toFixed(4));
let best = objective(sc, train);
for (let sweep = 0; sweep < 20; sweep++) {
  let improved = false;
  for (const name of FREE) for (const f of [0.5, 0.7, 0.85, 0.93, 1.08, 1.18, 1.4, 2]) {
    const trial = Object.assign({}, sc, { [name]: Math.min(3, Math.max(0.003, sc[name] * f)) });
    const v = objective(trial, train);
    if (v < best - 1e-7) { best = v; sc[name] = trial[name]; improved = true; }
  }
  if (!improved) break;
}
console.log('\nfitted: train', objective(sc, train).toFixed(4), ' holdout', objective(sc, hold).toFixed(4));
const fitted = {};
for (const p of PAINTS) { fitted[p.name] = +sc[p.name].toPrecision(3); console.log('  ' + p.name.padEnd(24), String(p.scatter).padEnd(8), '->', fitted[p.name]); }

if (process.argv.includes('--write')) {
  let src = fs.readFileSync(presetsFile, 'utf8');
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let written = 0;
  for (const p of PAINTS) {
    const re = new RegExp("(name: '" + esc(p.name) + "'[^\\n]*?scatter: )[0-9.]+");
    if (re.test(src)) { src = src.replace(re, '$1' + fitted[p.name]); written++; }
    else console.log('  not updated (no  name: \'' + p.name + '\' ... scatter: <number>  on one line): set scatter: ' + fitted[p.name] + ' by hand');
  }
  fs.writeFileSync(presetsFile, src);
  console.log('\nwrote ' + written + ' fitted scatter values into ' + path.relative(process.cwd(), presetsFile));
}
