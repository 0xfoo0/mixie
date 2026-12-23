// Scoring, best-answer search and target generation for the fixed palette (PM.PAINTS: 6 chromatic primaries,
// white, black). Weights are whole percents summing to 100, in PM.PAINTS order.
(function () {
  var PM = (window.PM = window.PM || {});
  var C = PM.color, M = PM.mix;

  // Tunables (see PLAN.md).
  var CFG = (PM.config = {
    DE_ZERO: 0.30,        // Oklab distance that scores 0%
    UNREACHABLE_DE: 0.05, // best dE above this -> answer is labelled "closest achievable"
    SHUFFLE_MAX_DE: 0.05, // shuffle only accepts targets the palette can get this close to
    HOPELESS_DE: 0.09,    // picked target whose best dE exceeds this gets a notice
    P_STRETCH: 0.5,       // chance a shuffled target gets its chroma pushed toward/past the paints' reach
    STRETCH_MIN: 1.5, STRETCH_MAX: 3.0, // chroma multiplier range (tuned: ~20% of rounds end visibly short on saturation)
    MIN_L: 0.12, MAX_L: 0.97, // shuffled targets must lie in this lightness range
  });

  function score(dE) { return Math.max(0, 100 * (1 - dE / CFG.DE_ZERO)); }

  var scratch = [0, 0, 0];
  function evalDE(mixer, w, target, lite) {
    if (lite) M.mixLabLite(mixer, w, scratch); else M.mixLab(mixer, w, scratch);
    var dl = scratch[0] - target[0], da = scratch[1] - target[1], db = scratch[2] - target[2];
    return Math.sqrt(dl * dl + da * da + db * db);
  }

  // Visit every n-vector of multiples of `step` that sums to 100 (the same array is reused: copy to keep).
  function forEachLattice(step, n, cb) {
    var w = new Array(n).fill(0);
    (function rec(i, left) {
      if (i === n - 1) { w[i] = left * step; cb(w); return; }
      for (var v = 0; v <= left; v++) { w[i] = v * step; rec(i + 1, left - v); }
    })(0, 100 / step);
  }

  // Best `k` lattice points at a given step: [{w, dE}] ascending. lite = rank on the coarse spectrum.
  function gridSearch(mixer, target, step, k, lite) {
    var best = [];
    forEachLattice(step, mixer.n, function (w) {
      var d = evalDE(mixer, w, target, lite);
      if (best.length < k || d < best[best.length - 1].dE) {
        var item = { w: w.slice(), dE: d }, i = best.length;
        best.push(item);
        while (i > 0 && best[i - 1].dE > d) { best[i] = best[i - 1]; i--; }
        best[i] = item;
        if (best.length > k) best.pop();
      }
    });
    return best;
  }

  // Pairwise-transfer hill climb on the whole-percent lattice (move `step` percent from paint i to paint j).
  function refine(mixer, target, w0, steps) {
    var n = mixer.n, w = w0.slice(), best = evalDE(mixer, w, target);
    steps = steps || [5, 2, 1];
    for (var s = 0; s < steps.length; s++) {
      var step = steps[s], improved = true;
      while (improved) {
        improved = false;
        for (var i = 0; i < n && !improved; i++) {
          if (w[i] < step) continue;
          for (var j = 0; j < n; j++) {
            if (j === i) continue;
            w[i] -= step; w[j] += step;
            var d = evalDE(mixer, w, target);
            if (d < best - 1e-12) { best = d; improved = true; break; }
            w[i] += step; w[j] -= step;
          }
        }
      }
    }
    return { w: w, dE: best };
  }

  // Best mix of the mixer's paints for a target Oklab colour. opts:
  //   fast      - fewer starting points (live debug preview)
  //   gridStep  - lattice step for choosing starting points (default 10)
  //   topK      - number of starting points taken from the grid (default 6; 2 when fast)
  //   seeds     - extra starting weight vectors (e.g. the player's own mixes: the answer can never be worse)
  function solve(mixer, target, opts) {
    opts = opts || {};
    var k = opts.topK || (opts.fast ? 2 : 6);
    var starts = gridSearch(mixer, target, opts.gridStep || 10, k, true).map(function (x) { return x.w; });
    (opts.seeds || []).forEach(function (s) { starts.push(s.slice()); });
    var best = null;
    starts.forEach(function (w0) {
      var r = refine(mixer, target, w0, opts.steps);
      if (!best || r.dE < best.dE) best = r;
    });
    return { mixer: mixer, w: best.w, dE: best.dE };
  }

  // ---- shuffle: generate a reasonably reachable target ----
  function chromaticIdx(mixer) {
    var idx = [];
    mixer.paints.forEach(function (p, i) { if (p.family !== 'white' && p.family !== 'black') idx.push(i); });
    return idx;
  }
  // Sparse random weights: 1-3 chromatic paints (so targets are often vivid, not mud), maybe white, maybe black.
  function randomWeights(mixer, rng) {
    var n = mixer.n, chrom = chromaticIdx(mixer), u = rng(), k = u < 0.15 ? 1 : u < 0.6 ? 2 : 3;
    var pool = chrom.slice(), picked = [];
    while (picked.length < k) picked.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    var raw = new Array(n).fill(0), tot = 0;
    picked.forEach(function (i) { raw[i] = Math.pow(rng(), 2) + 0.02; tot += raw[i]; });
    var iw = -1, ib = -1;
    mixer.paints.forEach(function (p, i) { if (p.family === 'white') iw = i; if (p.family === 'black') ib = i; });
    var white = rng() < 0.55 ? 0.05 + rng() * 0.6 : 0, black = rng() < 0.2 ? 0.02 + rng() * 0.18 : 0, rest = 1 - white - black;
    picked.forEach(function (i) { raw[i] = (raw[i] / tot) * rest; });
    raw[iw] = white; raw[ib] = black;
    var fl = raw.map(function (v) { return Math.floor(v * 100); }); // largest-remainder rounding to 100
    var left = 100 - fl.reduce(function (a, b) { return a + b; }, 0);
    raw.map(function (v, i) { return [v * 100 - fl[i], i]; }).sort(function (a, b) { return b[0] - a[0]; })
      .slice(0, left).forEach(function (p) { fl[p[1]]++; });
    return fl;
  }

  // Returns { rgb (8-bit), lab, source: {w, stretched}, bestDE }.
  function generateTarget(mixer, rng) {
    rng = rng || Math.random;
    for (var attempt = 0; attempt < 500; attempt++) {
      var w = randomWeights(mixer, rng);
      var d = M.mixDisplay(mixer, w), lab = d.lab, stretched = false;
      if (rng() < CFG.P_STRETCH) {
        var lch = C.labToLch(lab);
        lch[1] *= CFG.STRETCH_MIN + rng() * (CFG.STRETCH_MAX - CFG.STRETCH_MIN);
        var l2 = C.lchToLab(lch), dd = C.oklabToDisplay(l2[0], l2[1], l2[2]);
        d = { rgb: dd.rgb, lab: dd.lab }; stretched = true;
      }
      var rgb = d.rgb.map(Math.round), tlab = C.rgbToOklab(rgb);
      if (tlab[0] < CFG.MIN_L || tlab[0] > CFG.MAX_L) continue;
      var chroma = Math.sqrt(tlab[1] * tlab[1] + tlab[2] * tlab[2]);
      if (chroma < 0.03 && rng() < 0.7) continue; // mostly avoid near-greys
      var best = solve(mixer, tlab, { fast: true, gridStep: 20 });
      if (best.dE > CFG.SHUFFLE_MAX_DE) continue;
      return { rgb: rgb, lab: tlab, source: { w: w, stretched: stretched }, bestDE: best.dE };
    }
    throw new Error('generateTarget: could not find an acceptable target');
  }

  PM.palette = PM.PAINTS;
  PM.paletteMixer = M.makeMixer(PM.PAINTS);
  PM.solver = {
    score: score, evalDE: evalDE, gridSearch: gridSearch, refine: refine, solve: solve,
    generateTarget: generateTarget, forEachLattice: forEachLattice,
  };
})();
