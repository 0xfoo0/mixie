// Evaluation harness (not a test, no pass/fail): node gamutfilter/tests/eval.js [--tone none|compress|stretch]
// Compares matching strategies (PLAN.md F14) on palettes that reproduce the problem and on synthetic images, with perceptual and structural measures.
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..', '..');
const sandbox = { window: {}, Math, console, setTimeout, performance };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
['js/spectra.js', 'js/color.js', 'js/mix.js', 'presets.js', 'js/palette.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), sandbox));
['config', 'colorsource', 'metric', 'sampler', 'nearest', 'tone', 'apply', 'warp', 'scielab', 'match', 'engine'].forEach((n) => vm.runInContext(fs.readFileSync(path.join(root, 'gamutfilter', n + '.js'), 'utf8'), sandbox));
const PM = sandbox.window.PM, gf = PM.gf, C = PM.color, src = gf.sources.get('presets');
const toneArg = process.argv.includes('--tone') ? process.argv[process.argv.indexOf('--tone') + 1] : 'none';
const lambdas = process.argv.includes('--lambda') ? process.argv[process.argv.indexOf('--lambda') + 1].split(',').map(Number) : [2, 8, 32];

// ---- synthetic images (deterministic) ----
const rng = gf.util.seeded(5);
function make(w, h, fn) { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = fn(x, y), o = (y * w + x) * 4; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255; } return { data: d, width: w, height: h }; }
const lch = (L, c, hDeg) => C.oklabToDisplay(L, c * Math.cos((hDeg * Math.PI) / 180), c * Math.sin((hDeg * Math.PI) / 180)).rgb.map(Math.round);
const IMAGES = {
  wheel: make(256, 256, (x, y) => { const dx = x - 127.5, dy = 127.5 - y, r = Math.hypot(dx, dy) / 127.5; if (r > 1) return [255, 255, 255]; return lch(0.7, 0.30 * r, ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360); }),
  chart: make(288, 192, (x, y) => { const P = [[200, 30, 30], [255, 220, 0], [0, 150, 70], [30, 60, 200], [255, 255, 0], [0, 255, 255], [255, 0, 255], [255, 128, 0], [128, 0, 255], [0, 255, 128], [240, 190, 160], [120, 80, 60], [255, 255, 255], [200, 200, 200], [128, 128, 128], [60, 60, 60], [10, 10, 10], [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 192, 203], [150, 200, 80], [90, 140, 220], [230, 170, 40]]; return P[Math.floor(y / 48) * 6 + Math.floor(x / 48)]; }),
  scene: make(320, 240, (x, y) => {
    const n = (rng() - 0.5) * 14;
    let c;
    if (y < 150) { const t = y / 150; c = [90 + 130 * t, 150 + 80 * t, 235 - 20 * t]; const d = Math.hypot(x - 230, y - 60); if (d < 28) c = [255, 240, 60]; else if (d < 48) { const k = (48 - d) / 20; c = c.map((v, i) => v + ([255, 235, 90][i] - v) * k * 0.6); } }
    else c = [70 + 20 * Math.sin(x / 7), 150 + 25 * Math.sin(y / 5 + x / 11), 50];
    if (x > 40 && x < 120 && y > 100 && y < 170) c = [185, 40, 35];
    if (x > 40 && x < 120 && y > 85 && y < 100) c = [110, 30, 30];
    if (Math.hypot(x - 170, y - 190) < 16) c = [245, 140, 20];
    if (Math.hypot(x - 280, y - 140) < 40 && y < 160) c = [25, 55, 25];
    return c.map((v) => Math.max(0, Math.min(255, v + n)));
  }),
  hueramp: make(360, 24, (x) => lch(0.72, 0.17, x)),
};

// Neighbour pairs (right and down): "tears" = the output pulls apart pixels the input has next to each other (a discontinuity that was not in the
// picture: out-difference > 2 x in-difference + 0.03); "collapses" = pairs the input tells apart (in-difference > 0.02) that the output merges (out < 20% of in).
function pairStats(a, b, w, h) {
  let pairs = 0, tears = 0, collapses = 0, distinctPairs = 0;
  const lab = (d, i) => C.rgbToOklab([d[4 * i], d[4 * i + 1], d[4 * i + 2]]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    for (const j of [x + 1 < w ? i + 1 : -1, y + 1 < h ? i + w : -1]) {
      if (j < 0) continue;
      const p = lab(a.data, i), q = lab(a.data, j), r = lab(b, i), s = lab(b, j);
      const din = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), dout = Math.hypot(r[0] - s[0], r[1] - s[1], r[2] - s[2]);
      pairs++;
      if (dout > 2 * din + 0.03) tears++;
      if (din > 0.02) { distinctPairs++; if (dout < 0.2 * din) collapses++; }
    }
  }
  return { tears: tears / pairs, collapses: distinctPairs ? collapses / distinctPairs : 0 };
}
const key = (d, i) => d[4 * i] * 65536 + d[4 * i + 1] * 256 + d[4 * i + 2];

(async () => {
  const PALETTES = [
    ['default trio + black', ['Cadmium Red Pale Hue', 'Hansa Yellow', 'Ultramarine'], true],
    ['light trio, no black', ['Alizarin Crimson Hue', 'Lemon Yellow Hue', 'Cerulean Blue Hue'], false],
    ['no yellow: red, ultramarine, cerulean + black', ['Cadmium Red Pale Hue', 'Ultramarine', 'Cerulean Blue Hue'], true],
  ];
  for (const [pname, prim, black] of PALETTES) {
    const g = await gf.engine.build((await src.resolve({ primaries: prim, black })).paints, { voxel: 0.01, randomSamples: 250000, seed: 7, sliceMs: 1e5, tone: 'none' });
    console.log('\n=== ' + pname + '   (brightness fit: ' + toneArg + ', viewing scale ' + gf.config.viewingPpd + ' ppd)');
    console.log('image     method           S-dE mean  p95    pixel dE  tears %  collapses %  fit ms  filter ms');
    for (const [iname, img] of Object.entries(IMAGES)) {
      const n = img.width * img.height;
      const clipOut = await gf.engine.filter(g, img, { tone: toneArg, match: 'clip' });
      const rows = [['clip', clipOut]];
      for (const lam of lambdas) rows.push(['compress l=' + lam, await gf.engine.filter(g, img, { tone: toneArg, match: 'compress', warpLambda: lam })]);
      for (const [mname, out] of rows) {
        const sd = gf.scielab.difference(img.data, out.data, img.width, img.height, gf.config.viewingPpd);
        const ps = pairStats(img, out.data, img.width, img.height);
        console.log(iname.padEnd(9), mname.padEnd(15), sd.mean.toFixed(4).padStart(9), sd.p95.toFixed(3).padStart(7), out.stats.meanError.toFixed(4).padStart(9),
          (100 * ps.tears).toFixed(2).padStart(8), (100 * ps.collapses).toFixed(1).padStart(12), String(Math.round(out.match.params.ms || 0)).padStart(8), String(Math.round(out.ms)).padStart(9));
      }
      if (iname === 'hueramp') { // hue order along the ramp
        for (const [mname, out] of rows) {
          let back = 0, plateau = 1, best = 1, prev = null, distinct = new Set();
          for (let x = 0; x < 360; x++) {
            const lab = C.rgbToOklab([out.data[4 * x], out.data[4 * x + 1], out.data[4 * x + 2]]), h = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI;
            distinct.add(key(out.data, x));
            if (prev) { let d = h - prev.h; d = ((d + 540) % 360) - 180; if (d < -2) back++; plateau = prev.k === key(out.data, x) ? plateau + 1 : 1; best = Math.max(best, plateau); }
            prev = { h, k: key(out.data, x) };
          }
          console.log('   hue ramp ' + mname.padEnd(14), 'distinct output colours', String(distinct.size).padStart(3), '| backwards hue steps', String(back).padStart(3), '| longest run of one colour', best);
        }
      }
    }
  }
})();
