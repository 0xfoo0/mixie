// Scoring, best-answer search, triad selection and target generation.
// A round has 5 paints in this fixed order: [red, yellow, blue, white, black]; weights are whole
// percents summing to 100.
(function () {
  var PM = (window.PM = window.PM || {});
  var C = PM.color, M = PM.mix;

  // Tunables (see PLAN.md sections 5-6).
  var CFG = (PM.config = {
    DE_ZERO: 0.30,        // Oklab distance that scores 0%
    UNREACHABLE_DE: 0.05, // best dE above this -> answer is labelled "closest achievable"
    SHUFFLE_MAX_DE: 0.05, // shuffle only accepts targets the round's paints can get this close to
    HOPELESS_DE: 0.09,    // picked target whose best dE exceeds this gets a notice
    TRIAD_SLACK: 0.015,   // choose randomly among triads within this of the best
    P_STRETCH: 0.45,      // chance a shuffled target gets its chroma pushed toward/past the paints' reach
    STRETCH_MIN: 1.2, STRETCH_MAX: 1.8, // chroma multiplier range (tuned: ~21% of rounds end up visibly short on saturation)
    MIN_L: 0.12, MAX_L: 0.97, // shuffled targets must lie in this lightness range
  });

  function score(dE) { return Math.max(0, 100 * (1 - dE / CFG.DE_ZERO)); }

  var scratch = [0, 0, 0];
  function evalDE(mixer, w, target, lite) {
    if (lite) M.mixLabLite(mixer, w, scratch); else M.mixLab(mixer, w, scratch);
    var dl = scratch[0] - target[0], da = scratch[1] - target[1], db = scratch[2] - target[2];
    return Math.sqrt(dl * dl + da * da + db * db);
  }

  // Visit every 5-vector of multiples of `step` that sums to 100.
  function forEachLattice(step, cb) {
    var n = 100 / step, w = [0, 0, 0, 0, 0];
    for (var a = 0; a <= n; a++)
      for (var b = 0; a + b <= n; b++)
        for (var c = 0; a + b + c <= n; c++)
          for (var d = 0; a + b + c + d <= n; d++) {
            w[0] = a * step; w[1] = b * step; w[2] = c * step; w[3] = d * step; w[4] = (n - a - b - c - d) * step;
            cb(w);
          }
  }

  // Best `k` lattice points at a given step: [{w, dE}] sorted ascending.
  // lite = rank on the coarse 13-band spectrum (screening only; refine/solve use the full spectrum).
  function gridSearch(mixer, target, step, k, lite) {
    var best = [];
    forEachLattice(step, function (w) {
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

  // Pairwise-transfer hill climb on the whole-percent lattice, steps 5,2,1.
  function refine(mixer, target, w0, steps) {
    var w = w0.slice(), best = evalDE(mixer, w, target);
    steps = steps || [5, 2, 1];
    for (var s = 0; s < steps.length; s++) {
      var step = steps[s], improved = true;
      while (improved) {
        improved = false;
        for (var i = 0; i < 5 && !improved; i++) {
          if (w[i] < step) continue;
          for (var j = 0; j < 5; j++) {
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

  // Best mix of one mixer's 5 paints. opts: gridStep (default 5), topK (5), seeds (extra weight vectors).
  function solveTriad(mixer, target, opts) {
    opts = opts || {};
    var starts = opts.skipGrid ? [] : gridSearch(mixer, target, opts.gridStep || 5, opts.topK || 5).map(function (x) { return x.w; });
    (opts.seeds || []).forEach(function (s) { starts.push(s.slice()); });
    var best = null;
    starts.forEach(function (w0) {
      var r = refine(mixer, target, w0, opts.steps);
      if (!best || r.dE < best.dE) best = r;
    });
    return { mixer: mixer, w: best.w, dE: best.dE };
  }

  // All triads (red x yellow x blue) from a pool {red:[...], yellow:[...], blue:[...], white, black}.
  function triadMixers(pool) {
    var out = [];
    pool.red.forEach(function (r) { pool.yellow.forEach(function (y) { pool.blue.forEach(function (b) {
      out.push(M.makeMixer([r, y, b, pool.white, pool.black]));
    }); }); });
    return out;
  }

  // Rank every triad for a target. Staged to stay fast: 20% grid on all, 10% grid on the best 12,
  // then the full solver on the best few. opts.fast = skip the 5% grid in the last stage (live debug).
  function bestOverTriads(mixers, target, opts) {
    opts = opts || {};
    var stageA = mixers.map(function (m) { return { m: m, dE: gridSearch(m, target, 20, 1, true)[0].dE }; })
      .sort(function (p, q) { return p.dE - q.dE; }).slice(0, 12);
    var stageB = stageA.map(function (x) { var g = gridSearch(x.m, target, 10, 3, true); return { m: x.m, g: g, dE: g[0].dE }; })
      .sort(function (p, q) { return p.dE - q.dE; });
    var nFull = opts.fast ? 3 : 6;
    return stageB.slice(0, nFull).map(function (x) {
      return opts.fast
        ? solveTriad(x.m, target, { skipGrid: true, seeds: x.g.map(function (e) { return e.w; }) })
        : solveTriad(x.m, target, { seeds: x.g.map(function (e) { return e.w; }) });
    }).sort(function (p, q) { return p.dE - q.dE; });
  }

  // Choose a triad for a picked target: random among those within TRIAD_SLACK of the best.
  function pickTriad(mixers, target, rng) {
    rng = rng || Math.random;
    var ranked = bestOverTriads(mixers, target);
    var dMin = ranked[0].dE;
    var cands = ranked.filter(function (r) { return r.dE <= dMin + CFG.TRIAD_SLACK; });
    var pick = cands[Math.floor(rng() * cands.length)];
    return { mixer: pick.mixer, dMin: dMin, hopeless: dMin > CFG.HOPELESS_DE, ranked: ranked };
  }

  // ---- shuffle: generate a reasonably reachable target ----
  function randomWeights(rng) {
    var u = rng(), k = u < 0.15 ? 1 : u < 0.6 ? 2 : 3;
    var idx = [0, 1, 2].sort(function () { return rng() - 0.5; }).slice(0, k);
    var chrom = [0, 0, 0], tot = 0;
    idx.forEach(function (i) { chrom[i] = Math.pow(rng(), 2) + 0.02; tot += chrom[i]; });
    var white = rng() < 0.55 ? 0.05 + rng() * 0.6 : 0;
    var black = rng() < 0.2 ? 0.02 + rng() * 0.18 : 0;
    var rest = 1 - white - black;
    var raw = [chrom[0] / tot * rest, chrom[1] / tot * rest, chrom[2] / tot * rest, white, black];
    // largest-remainder rounding to whole percents summing to 100
    var fl = raw.map(function (v) { return Math.floor(v * 100); });
    var left = 100 - fl.reduce(function (a, b) { return a + b; }, 0);
    raw.map(function (v, i) { return [v * 100 - fl[i], i]; }).sort(function (a, b) { return b[0] - a[0]; })
      .slice(0, left).forEach(function (p) { fl[p[1]]++; });
    return fl;
  }

  // pool as for triadMixers. Returns { mixer, rgb (8-bit), lab, source: {w, stretched}, bestDE }.
  function generateTarget(pool, rng) {
    rng = rng || Math.random;
    for (var attempt = 0; attempt < 500; attempt++) {
      var pick = function (arr) { return arr[Math.floor(rng() * arr.length)]; };
      var mixer = M.makeMixer([pick(pool.red), pick(pool.yellow), pick(pool.blue), pool.white, pool.black]);
      var w = randomWeights(rng);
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
      var best = solveTriad(mixer, tlab, { gridStep: 10, topK: 3 });
      if (best.dE > CFG.SHUFFLE_MAX_DE) continue;
      return { mixer: mixer, rgb: rgb, lab: tlab, source: { w: w, stretched: stretched }, bestDE: best.dE };
    }
    throw new Error('generateTarget: could not find an acceptable target');
  }

  PM.solver = {
    score: score, evalDE: evalDE, gridSearch: gridSearch, refine: refine, solveTriad: solveTriad,
    triadMixers: triadMixers, bestOverTriads: bestOverTriads, pickTriad: pickTriad,
    generateTarget: generateTarget, forEachLattice: forEachLattice,
  };
})();
