// Node tests for the core (non-DOM) scripts: node tools/test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const sandbox = { window: {}, Math, console };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
// same order as index.html
for (const f of ['js/spectra', 'js/color', 'js/mix', 'js/solver', 'presets', 'js/palette']) {
  vm.runInContext(fs.readFileSync(path.join(root, f + '.js'), 'utf8'), sandbox, { filename: f + '.js' });
}
const PM = sandbox.window.PM;
// the shipped config's first paint group is what most tests below mix with
const SET = PM.paintSets[0], PAINTS = SET.paints, MX = SET.mixer;
const C = PM.color, M = PM.mix, S = PM.solver;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); // 'Cadmium Red Pale Hue' -> 'cadmium-red-pale-hue'
// Oklab -> [L, chroma, hue in degrees]; only the tests need this
const labToLch = (lab) => { const h = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI; return [lab[0], Math.hypot(lab[1], lab[2]), h < 0 ? h + 360 : h]; };

let passed = 0, failed = 0;
function ok(cond, msg, extra) {
  if (cond) { passed++; } else { failed++; console.log('  FAIL: ' + msg + (extra !== undefined ? '  -> ' + extra : '')); }
}
function section(name) { console.log('\n' + name); }
function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// weights in palette order from a name->percent map
const IDX = {}; PAINTS.forEach((p, i) => { IDX[slug(p.name)] = i; });
const W = (m) => { const w = PAINTS.map(() => 0); for (const k in m) w[IDX[k]] = m[k]; return w; };
const hex = (m) => M.mixDisplay(MX, W(m)).hex;
const hue = (m) => labToLch(M.mixDisplay(MX, W(m)).lab)[2];

section('palette (the shipped presets.js)');
{
  ok(PM.paintSets.length === 1 && PM.paintSetsError === '', 'one paint set, no error', PM.paintSets.length + ' ' + PM.paintSetsError);
  ok(PAINTS.length === 8 && MX.n === 8, 'eight paints: six primaries + white + black', PAINTS.length);
  ok(SET.name === 'Six primaries', 'the set is named after its group', SET.name);
  ok(PAINTS.slice(0, 6).every((p) => !p.role) && PAINTS[6].role === 'white' && PAINTS[7].role === 'black' && SET.white === 6 && SET.black === 7, 'order: primaries, then white, then black');
  ok(PAINTS.map((p) => p.name).join('|') === 'Cadmium Red Pale Hue|Alizarin Crimson Hue|Hansa Yellow|Lemon Yellow Hue|Ultramarine|Cerulean Blue Hue|Titanium White|Ivory Black', 'the six Cotman primaries in the group\'s order, then white and black', PAINTS.map((p) => p.name));
  ok(PAINTS.every((p) => PM.SPECTRA.KS[p.hex] && PM.SPECTRA.KS[p.hex].length === 38), 'every paint has a 38-band spectrum (run tools/build-spectra.js if not)');
  ok(PAINTS.every((p) => p.scatter > 0 && /^#[0-9A-F]{6}$/.test(p.hex) && typeof p.note === 'string'), 'every paint has a normalised hex, a scatter and a note');
  ok(PAINTS.every((p) => !('temp' in p) && !('family' in p)), 'no warm/cool or family fields any more');
  const hexes = new Set(PM.PRESETS.map((e) => PM.color.rgbToHex(PM.color.hexToRgb(e.hex))));
  ok(Object.keys(PM.SPECTRA.KS).sort().join() === [...hexes].sort().join(), 'spectra.js holds exactly the colours of the full list (no stale ones)', Object.keys(PM.SPECTRA.KS));
  // the committed js/spectra.js must be what tools/build-spectra.js makes of the current presets.js
  const tmp = path.join(require('os').tmpdir(), 'colorflee-spectra-check.js');
  require('child_process').execFileSync('node', [path.join(root, 'tools', 'build-spectra.js'), '--out', tmp], { env: Object.assign({}, process.env, { QUIET: '1' }), stdio: 'pipe' });
  ok(fs.readFileSync(tmp, 'utf8') === fs.readFileSync(path.join(root, 'js', 'spectra.js'), 'utf8'), 'js/spectra.js is up to date with presets.js (else run node tools/build-spectra.js)');
  fs.rmSync(tmp, { force: true });
}

section('presets.js (the shipped starter config)');
{
  const list = PM.PRESETS;
  ok(Array.isArray(list) && list.length > 0, 'PM.PRESETS is a non-empty list');
  ok(list.every((e) => e && typeof e.name === 'string' && e.name.trim() !== '' && typeof e.hex === 'string' && PM.color.hexToRgb(e.hex) !== null), 'every entry has a name and a valid hex colour', list.filter((e) => !(e && e.name && PM.color.hexToRgb(e.hex))));
  ok(new Set(list.map((e) => e.name)).size === list.length, 'preset names are unique');
  ok(list.filter((e) => e.role === 'white').length === 1 && list.filter((e) => e.role === 'black').length === 1, 'exactly one white and one black');
  ok(Array.isArray(PM.GROUPS) && PM.GROUPS.every((g) => g.name && g.colors.every((n) => list.some((e) => e.name === n && !e.role))), 'every group lists colours that are in the full list (and not white or black)');
  ok(list.every((e) => typeof e.scatter === 'number' && e.scatter > 0), 'every shipped colour has a scatter');
}

// palette.js on made-up configs: PM.PRESETS / PM.GROUPS source in, paint sets and console warnings out. The spectra of the
// made-up colours are borrowed from the shipped white (their values do not matter here, only that a spectrum exists).
function paletteFor(configSource, opts) {
  opts = opts || {};
  const warns = [];
  const sb = { window: {}, Math, console: { warn: (m) => warns.push(m), log() {} } };
  sb.window.window = sb.window; vm.createContext(sb);
  for (const f of ['js/spectra', 'js/color', 'js/mix', 'js/solver']) vm.runInContext(fs.readFileSync(path.join(root, f + '.js'), 'utf8'), sb, { filename: f + '.js' });
  const P = sb.window.PM, borrowed = P.SPECTRA.KS['#FAFAF8'];
  vm.runInContext(configSource, sb, { filename: 'config.js' });
  const list = Array.isArray(sb.window.PM.PRESETS) ? sb.window.PM.PRESETS : [];
  for (const e of list) { const rgb = e && typeof e.hex === 'string' ? P.color.hexToRgb(e.hex) : null; if (rgb && !(opts.noSpectrum || []).includes(e.name)) P.SPECTRA.KS[P.color.rgbToHex(rgb)] = borrowed; }
  vm.runInContext(fs.readFileSync(path.join(root, 'js', 'palette.js'), 'utf8'), sb, { filename: 'js/palette.js' });
  return { PM: P, warns, names: (set) => set.paints.map((p) => p.name) };
}
const wrap = (body) => '(function(){var PM=(window.PM=window.PM||{});' + body + '})();';
const NINE = "PM.PRESETS=[{name:'A',hex:'#C82613',scatter:.07},{name:'B',hex:'#7D3645',scatter:.08},{name:'C',hex:'#FCD300',scatter:.4},{name:'D',hex:'#F5E81E',scatter:.5}," +
  "{name:'E',hex:'#190059',scatter:.02},{name:'F',hex:'#0A6296',scatter:.06},{name:'G',hex:'#123456',scatter:.1},{name:'H',hex:'#654321',scatter:.1},{name:'I',hex:'#33AA55'}," +
  "{name:'Wht',hex:'#FAFAF8',scatter:1,role:'white'},{name:'Blk',hex:'#292421',scatter:.02,role:'black'}];";

section('palette.js: paint groups drawn from the full list');
{
  const r = paletteFor(wrap(NINE + "PM.GROUPS=[{name:'Set 1',colors:['A','B','C','D','E','F']},{name:'Set 2',colors:['D','E','F','G','H','I']}];"));
  const [s1, s2] = r.PM.paintSets;
  ok(r.PM.paintSets.length === 2 && r.PM.paintSetsError === '', 'nine colours, two groups of six: two paint sets', r.PM.paintSets.length);
  ok(r.names(s1).join() === 'A,B,C,D,E,F,Wht,Blk' && r.names(s2).join() === 'D,E,F,G,H,I,Wht,Blk', 'each set is its group in the listed order, then white and black', [r.names(s1), r.names(s2)]);
  ok(s1.name === 'Set 1' && s2.name === 'Set 2' && s1.mixer.n === 8 && s2.mixer.n === 8 && s1.white === 6 && s1.black === 7, 'names, an 8-paint mixer per set, white and black at the end');
  ok(s1.paints[3] === s2.paints[0] && s1.paints[4] === s2.paints[1] && s1.paints[5] === s2.paints[2], 'the three shared colours are the same paints in both sets');
  ok(s1.mixer !== s2.mixer, 'but each set has a mixer of its own');
  ok(r.warns.length === 1 && /"I" has no scatter, using 0\.1/.test(r.warns[0]) && s2.paints[5].scatter === 0.1, 'a colour without scatter gets 0.1 and the console says so', r.warns);
  ok(r.PM.paletteColors.length === 11, 'the normalised full list is exposed too', r.PM.paletteColors.length);
  // the solver works on any set, and counts primaries by role
  const lab = C.rgbToOklab([120, 160, 90]);
  for (const s of [s1, s2]) {
    const sol = r.PM.solver.solveAnswers(s.mixer, lab, { fast: true }); // (the sandbox's own solver: it builds sub-mixers from its own spectra)
    ok(sol.best.w.length === 8 && sol.best.w.reduce((a, b) => a + b, 0) === 100 && sol.simple.w.length === 8 && r.PM.solver.primariesUsed(s.mixer, sol.simple.w) <= 3, 'solver: answers over ' + s.name + ' are 8 weights summing to 100, the simple one with at most 3 primaries', [sol.best.w.join(), sol.simple.w.join()]);
  }
  const solBlack = r.PM.solver.solveAnswers(s2.mixer, C.rgbToOklab([0, 0, 0]), { fast: true });
  ok(solBlack.best.w.length === s2.paints.length, 'weights always have one entry per paint of the set');
}
{
  const r = paletteFor(wrap(NINE));
  ok(r.PM.paintSets.length === 1 && r.names(r.PM.paintSets[0]).join() === 'A,B,C,D,E,F,G,H,I,Wht,Blk' && r.PM.paintSets[0].name === 'All colours', 'no PM.GROUPS: one group with every colour except white and black');
  ok(r.PM.paintSets[0].mixer.n === 11, 'and the generic (non-8) mixer path handles it');
}
{
  const r = paletteFor(wrap(NINE + "PM.GROUPS=[{colors:['A','B']},{name:'Bad',colors:['A','Nope']},{name:'Dup',colors:['A','A']},{name:'W',colors:['A','Wht']},{name:'Empty',colors:[]},{name:'NoList'},null,{name:'Good',colors:['G']}];"));
  ok(r.PM.paintSets.map((s) => s.name).join() === 'Set 1,Good', 'a nameless group is called "Set <position>"; broken groups are skipped, good ones stay', r.PM.paintSets.map((s) => s.name));
  ok(r.warns.some((w) => /group 2 "Bad" skipped, "Nope" is not in PM\.PRESETS/.test(w)), 'unknown colour is named in the console', r.warns);
  ok(r.warns.some((w) => /group 3 "Dup" skipped, "A" is listed twice/.test(w)) && r.warns.some((w) => /group 4 "W" skipped, "Wht" is the white/.test(w)), 'a repeated colour and a white/black in a group are reported', r.warns);
  ok(r.warns.some((w) => /group 5 "Empty" skipped/.test(w)) && r.warns.some((w) => /group 6 "NoList" skipped/.test(w)) && r.warns.some((w) => /group 7 skipped/.test(w)), 'empty, list-less and null groups are reported', r.warns);
}
{
  const r = paletteFor(wrap(NINE + "PM.GROUPS=[{name:'New',colors:['A','G']},{name:'Fine',colors:['A','B']}];"), { noSpectrum: ['G'] });
  ok(r.PM.paintSets.map((s) => s.name).join() === 'Fine' && r.warns.some((w) => /group 1 "New" skipped, no spectrum for "G" \(#123456\).*build-spectra\.js/.test(w)), 'a group using a colour with no spectrum is skipped and the console says to run build-spectra.js', r.warns);
}
{
  const r = paletteFor(wrap("PM.PRESETS=[{name:'A',hex:'#C82613',scatter:.07},{name:'Wht',hex:'#FAFAF8',scatter:1,role:'white'}];PM.GROUPS=[{name:'G',colors:['A']}];"));
  ok(r.PM.paintSets.length === 0 && /role: 'black'/.test(r.PM.paintSetsError), 'without a black the page gets an error sentence and no sets', r.PM.paintSetsError);
}
{
  const r = paletteFor(wrap(NINE + "PM.GROUPS=[{name:'Bad',colors:['A','Nope']}];"));
  ok(r.PM.paintSets.length === 0 && /No usable paint group/.test(r.PM.paintSetsError), 'no usable group: no sets and an error sentence', r.PM.paintSetsError);
}
{
  ok(paletteFor('').PM.paintSets.length === 0 && /did not load/.test(paletteFor('').PM.paintSetsError), 'no presets.js: an error sentence, nothing thrown');
  ok(/must be a list/.test(paletteFor(wrap("PM.PRESETS='red';")).PM.paintSetsError), 'PM.PRESETS not a list: reported');
  ok(/must be a list/.test(paletteFor(wrap(NINE + "PM.GROUPS='x';")).PM.paintSetsError), 'PM.GROUPS not a list: reported');
}
{
  const r = paletteFor(wrap("PM.PRESETS=[{name:'A',hex:'#C82613',scatter:-1},{name:'A',hex:'#7D3645',scatter:.1},{name:'X',hex:'#111111',scatter:.1,role:'grey'},{name:'W1',hex:'#FAFAF8',scatter:1,role:'white'},{name:'W2',hex:'#EEEEEE',scatter:1,role:'white'},{name:'Blk',hex:'#292421',scatter:.02,role:'black'},{name:'NoHex'},{hex:'#abc',scatter:.2}];"));
  const set = r.PM.paintSets[0];
  ok(set && r.names(set).join() === 'A,#AABBCC,W1,Blk', 'bad entries are skipped (second A, role grey, second white, no hex); a nameless entry is named by its hex', set && r.names(set));
  ok(set && set.paints[0].scatter === 0.1 && r.warns.some((w) => /"A": scatter must be a number above 0/.test(w)) && r.warns.some((w) => /"A" is listed twice/.test(w)) && r.warns.some((w) => /"X" skipped, its role must be/.test(w)) && r.warns.some((w) => /"W2" skipped, only one colour can have the role "white"/.test(w)), 'each of those is reported in the console', r.warns);
}

section('tools/build-spectra.js on another presets file');
{
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'colorflee-build-'));
  fs.writeFileSync(path.join(dir, 'p.js'), wrap("PM.PRESETS=[{name:'One',hex:'#336699'},{name:'Same',hex:'336699'},{name:'Short',hex:'#fa0'},{name:'Bad',hex:'#12'}];"));
  const out = require('child_process').execFileSync('node', [path.join(root, 'tools', 'build-spectra.js'), '--presets', path.join(dir, 'p.js'), '--out', path.join(dir, 's.js')], { env: Object.assign({}, process.env, { QUIET: '1' }), stdio: 'pipe' }).toString();
  const sb = { window: {} }; sb.window.window = sb.window; vm.createContext(sb); vm.runInContext(fs.readFileSync(path.join(dir, 's.js'), 'utf8'), sb);
  ok(Object.keys(sb.window.PM.SPECTRA.KS).sort().join() === '#336699,#FFAA00', 'one spectrum per distinct colour, keyed by the normalised hex (#fa0 -> #FFAA00, a repeated colour once)', Object.keys(sb.window.PM.SPECTRA.KS));
  ok(/wrote .*s\.js \(2 colours/.test(out), 'it reports what it wrote', out);
  fs.rmSync(dir, { recursive: true, force: true });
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
  for (const p of PAINTS) {
    const got = M.mixDisplay(MX, W({ [slug(p.name)]: 100 }));
    const dE = C.labDist(got.lab, C.rgbToOklab(C.hexToRgb(p.hex)));
    ok(dE < 0.03, p.name + ' at 100% reproduces its masstone', dE.toFixed(4) + ' got ' + got.hex + ' want ' + p.hex);
  }
  const g1 = hue({ 'cerulean-blue-hue': 50, 'lemon-yellow-hue': 50 });
  ok(g1 > 110 && g1 < 200, 'cerulean + lemon yellow -> green hue', g1.toFixed(0) + ' ' + hex({ 'cerulean-blue-hue': 50, 'lemon-yellow-hue': 50 }));
  const o = hue({ 'cadmium-red-pale-hue': 50, 'hansa-yellow': 50 });
  ok(o > 40 && o < 80, 'warm red + warm yellow -> orange', o.toFixed(0));
  const pu = hue({ 'alizarin-crimson-hue': 50, 'ultramarine': 50 });
  ok(pu > 290 || pu < 20, 'cool red + warm blue -> purple/violet', pu.toFixed(0) + ' ' + hex({ 'alizarin-crimson-hue': 50, 'ultramarine': 50 }));
  // the classic reason for two of each primary: cool+cool mixes are cleaner than warm+warm
  const chroma = (m) => labToLch(M.mixDisplay(MX, W(m)).lab)[1];
  const cleanOrange = chroma({ 'cadmium-red-pale-hue': 50, 'hansa-yellow': 50}), dullOrange = chroma({ 'alizarin-crimson-hue': 50, 'hansa-yellow': 50 });
  ok(cleanOrange > dullOrange, 'warm red + warm yellow is a more vivid orange than cool red + warm yellow', [cleanOrange.toFixed(3), dullOrange.toFixed(3)]);
  const cleanGreen = chroma({ 'cerulean-blue-hue': 50, 'lemon-yellow-hue': 50 }), dullGreen = chroma({ 'ultramarine': 50, 'hansa-yellow': 50 });
  ok(cleanGreen > dullGreen, 'cool blue + cool yellow is a more vivid green than warm blue + warm yellow', [cleanGreen.toFixed(3), dullGreen.toFixed(3)]);
  // complements make a muted neutral, not pink (colorfle's failure)
  const muted = labToLch(M.mixDisplay(MX, W({ 'cadmium-red-pale-hue': 25, 'hansa-yellow': 25, 'ultramarine': 50 })).lab);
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
    const L = M.mixDisplay(MX, W({ 'hansa-yellow': 100 - bk, 'ivory-black': bk })).lab[0];
    if (L > prev + 1e-9) mono = false;
    prev = L;
  }
  ok(mono, 'adding black lowers lightness monotonically');
  const a = M.mixDisplay(MX, [10, 0, 20, 0, 30, 0, 20, 20]).lab, b = M.mixDisplay(MX, [1, 0, 2, 0, 3, 0, 2, 2]).lab;
  ok(C.labDist(a, b) < 1e-9, 'weights are scale invariant');
  const tint = labToLch(M.mixDisplay(MX, W({ 'cerulean-blue-hue': 20, 'titanium-white': 80 })).lab);
  ok(tint[0] > 0.8, 'a 20% cerulean tint on white is light', tint.map((v) => v.toFixed(2)));
  // the unrolled 8-paint path must equal the generic path
  const mx8 = M.makeMixer(PAINTS.slice()), generic = M.makeMixer(PAINTS.concat(PAINTS[0])); // 9 paints -> generic loop
  const w8 = [5, 10, 15, 0, 20, 10, 30, 10], w9 = w8.concat([0]);
  ok(C.labDist(M.mixLab(mx8, w8, [0, 0, 0]), M.mixLab(generic, w9, [0, 0, 0])) < 1e-9, 'unrolled 8-paint mixer equals the generic one');
  console.log('  sample mixes: cerulean+lemon', hex({ 'cerulean-blue-hue': 50, 'lemon-yellow-hue': 50 }), ' red+hansa yellow', hex({ 'cadmium-red-pale-hue': 50, 'hansa-yellow': 50 }),
    ' alizarin+ultramarine', hex({ 'alizarin-crimson-hue': 50, 'ultramarine': 50 }), ' ultramarine+hansa yellow', hex({ 'ultramarine': 50, 'hansa-yellow': 50 }));
}

section('agreement with Mixbox on this palette (calibration reference; skipped if bench/ is not installed)');
{
  let mixbox = null;
  try { mixbox = require(path.join(root, 'bench', 'node_modules', 'mixbox')); } catch (e) { /* optional */ }
  if (!mixbox) console.log('  (skipped)');
  else {
    const rng = seeded(99); let sum = 0, n = 0;
    const lat = PAINTS.map((p) => mixbox.rgbToLatent(C.hexToRgb(p.hex)));
    for (let i = 0; i < 400; i++) {
      const raw = PAINTS.map((p, k) => (k < 6 ? (rng() < 0.4 ? Math.pow(rng(), 2) : 0) : k === 6 ? (rng() < 0.6 ? rng() * 1.5 : 0) : (rng() < 0.25 ? rng() * 0.3 : 0)));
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

section('two answers: simple (at most 3 primaries) and absolute best');
{
  const prim = (w) => S.primariesUsed(MX, w);
  const sumOk = (w) => w.length === 8 && w.every((v) => Number.isInteger(v) && v >= 0) && w.reduce((a, b) => a + b, 0) === 100;
  const rng = seeded(2024);
  // recipe with exactly `k` distinct primaries plus some white / black
  const recipe = (k) => {
    const w = [0, 0, 0, 0, 0, 0, 0, 0], pool = [0, 1, 2, 3, 4, 5];
    for (let j = 0; j < k; j++) w[pool.splice(Math.floor(rng() * pool.length), 1)[0]] = 8 + Math.floor(rng() * 30);
    w[6] = Math.floor(rng() * 25); w[7] = rng() < 0.5 ? Math.floor(rng() * 12) : 0;
    const tot = w.reduce((a, b) => a + b, 0), out = w.map((v) => Math.floor((v * 100) / tot));
    out[w.indexOf(Math.max(...w))] += 100 - out.reduce((a, b) => a + b, 0);
    return out;
  };
  // 1. targets that three primaries (or fewer) can make exactly: the simple answer finds them, and is then the best answer too
  let worst = 0, sum = 0, mergedCount = 0, N = 30;
  for (let i = 0; i < N; i++) {
    const w = recipe(1 + (i % 3)), lab = M.mixDisplay(MX, w).lab, a = S.solveAnswers(MX, lab);
    ok(prim(a.simple.w) <= 3 && sumOk(a.simple.w), 'simple answer uses at most 3 primaries and is whole percents summing to 100', a.simple.w);
    worst = Math.max(worst, a.simple.dE); sum += a.simple.dE; if (a.same) mergedCount++;
  }
  ok(worst < 0.012 && sum / N < 0.003, 'a target made from <= 3 primaries is recovered by the simple answer (worst ' + worst.toFixed(5) + ', mean ' + (sum / N).toFixed(5) + ')');
  // (the searches are heuristics: now and then the simple one stops in a local minimum a hair short of 0 and the seeded absolute best
  // does marginally better; then there are two nearly identical rows)
  ok(mergedCount >= 26, 'and then it is also the absolute best: one answer, not two (' + mergedCount + '/' + N + ' merged)', mergedCount);
  // 2. exact 2-primary recipes: the simple answer really is a 2-primary one (no spurious sliver of a third, ties go to fewer paints)
  let twoOk = 0;
  for (let i = 0; i < 20; i++) { const w = recipe(2), a = S.solveSimple(MX, M.mixDisplay(MX, w).lab); if (a.primaries === 2) twoOk++; }
  ok(twoOk >= 18, 'an exact two-primary recipe is answered with two primaries (' + twoOk + '/20)', twoOk);
  // 3. targets that need 4-5 primaries: two different answers, the simple one limited, the absolute best never worse
  let differ = 0, better = 0;
  for (let i = 0; i < 30; i++) {
    const w = recipe(4 + (i % 2)), lab = M.mixDisplay(MX, w).lab, a = S.solveAnswers(MX, lab);
    ok(prim(a.simple.w) <= 3 && a.best.dE <= a.simple.dE + 1e-12 && sumOk(a.best.w), 'absolute best is never worse than the simple answer, which stays within 3 primaries');
    if (!a.same) { differ++; if (a.best.dE < a.simple.dE - 1e-9 && a.best !== a.simple) better++; }
    else ok(a.best === a.simple, 'when they are equally good it is one and the same answer');
  }
  // (five paints - 3 primaries + white + black - already reach most colours exactly, so many 4-5 primary targets still get one answer)
  ok(differ >= 8 && better === differ, 'for 4-5 primary targets a good share get two distinct answers, the second strictly better (' + differ + '/30 differ)', [differ, better]);
  // 4. exhaustive check: nothing on the 5% lattice with <= 3 primaries beats the simple answer
  for (const rgb of [[60, 160, 80], [150, 70, 60], [90, 110, 130]]) {
    const tgt = C.rgbToOklab(rgb); let bf = Infinity;
    S.forEachLattice(5, 8, (w) => { if (prim(w) <= 3) { const d = S.evalDE(MX, w, tgt); if (d < bf) bf = d; } });
    const a = S.solveSimple(MX, tgt);
    ok(a.dE <= bf + 1e-9, 'simple answer is not beaten by a brute-force search of the 5% lattice (rgb ' + rgb + ')', a.dE.toFixed(5) + ' vs ' + bf.toFixed(5));
  }
  // 5. the limit is a parameter
  const colourful = C.rgbToOklab([200, 80, 60]);
  ok(prim(S.solveSimple(MX, colourful, { maxPrimaries: 1 }).w) <= 1, 'maxPrimaries 1 uses at most one primary');
  const greyMix = [0, 0, 0, 0, 0, 0, 40, 60], none = S.solveSimple(MX, M.mixDisplay(MX, greyMix).lab, { maxPrimaries: 0 });
  ok(none.primaries === 0 && none.w[6] + none.w[7] === 100 && none.dE < 0.004, 'maxPrimaries 0 uses white and black only (and recovers a white+black mix)', none);
  ok(S.solveSimple(MX, C.rgbToOklab([120, 120, 120]), { maxPrimaries: 0 }).primaries === 0, 'maxPrimaries 0 never uses a primary, even for a target that white and black cannot match exactly (ivory black is warm)');
  ok(S.solveSimple(MX, colourful, { maxPrimaries: 6 }).dE <= S.solve(MX, colourful).dE + 1e-9, 'with the limit lifted (6) the simple answer is as good as the unrestricted search');
  // 6. seeds (the player's own mixes)
  const four = [10, 10, 15, 15, 0, 0, 30, 20], tgt4 = M.mixDisplay(MX, four).lab;       // 4 primaries
  const withFour = S.solveAnswers(MX, tgt4, { seeds: [four] });
  ok(prim(withFour.simple.w) <= 3, 'a 4-primary attempt is not allowed to seed the simple answer');
  ok(withFour.best.dE <= S.evalDE(MX, four, tgt4) + 1e-12 && withFour.best.dE < 1e-6, 'but it does seed the absolute best, which is then never worse than it', withFour.best.dE);
  const two = [0, 0, 30, 0, 0, 40, 30, 0], tgt2 = C.rgbToOklab([100, 130, 120]);          // a 2-primary attempt
  ok(S.solveSimple(MX, tgt2, { seeds: [two] }).dE <= S.evalDE(MX, two, tgt2) + 1e-12, 'a simple-enough attempt does seed the simple answer, which is then never worse than it');
  // 7. live-preview ("fast") mode is a close draft of the exhaustive one
  const sample = Array.from({ length: 30 }, () => C.rgbToOklab([Math.floor(rng() * 256), Math.floor(rng() * 256), Math.floor(rng() * 256)]));
  let maxEx = 0, sumEx = 0;
  sample.forEach((l) => { const ex = S.solveSimple(MX, l), fa = S.solveSimple(MX, l, { fast: true }); const d = Math.max(0, fa.dE - ex.dE); maxEx = Math.max(maxEx, d); sumEx += d; ok(prim(fa.w) <= 3, 'fast mode also respects the limit'); });
  ok(sumEx / sample.length < 6e-4 && maxEx < 8e-3, 'fast mode is close to exhaustive (mean excess ' + (sumEx / sample.length).toExponential(1) + ', max ' + maxEx.toExponential(1) + ' Oklab distance)');
  // 8. cost
  const t0 = process.hrtime.bigint(); S.solveAnswers(MX, sample[0]); const tFull = Number(process.hrtime.bigint() - t0) / 1e6;
  const t1 = process.hrtime.bigint(); S.solveAnswers(MX, sample[1], { fast: true }); const tFast = Number(process.hrtime.bigint() - t1) / 1e6;
  console.log('  solveAnswers in Node: full ' + tFull.toFixed(0) + ' ms, fast ' + tFast.toFixed(0) + ' ms');
  ok(tFull < 1500 && tFast < 400, 'both answers are computed in a reasonable time (full ' + tFull.toFixed(0) + ' ms, fast ' + tFast.toFixed(0) + ' ms in Node)');
}

section('reachability thresholds');
{
  const dE = (rgb) => S.solve(MX, C.rgbToOklab(rgb)).dE;
  const yellow = dE([255, 255, 0]), cyan = dE([0, 255, 255]), magenta = dE([255, 0, 255]), green = dE([40, 170, 60]);
  console.log('  best dE: pure yellow', yellow.toFixed(3), ' pure cyan', cyan.toFixed(3), ' pure magenta', magenta.toFixed(3), ' vivid green', green.toFixed(3));
  ok(yellow > 0.03 && yellow < 0.08, 'pure #FFFF00 is close but not perfectly reachable', yellow);
  ok(cyan > PM.config.UNREACHABLE_DE, 'pure #00FFFF is not exactly reachable (the cerulean #00ABE7 gets close, so it is no longer hopeless)', cyan);
  ok(magenta > PM.config.HOPELESS_DE, 'pure magenta is flagged hopeless (outside what these paints can make)', magenta);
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
