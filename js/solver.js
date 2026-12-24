// Scoring, best-answer search and target generation for the fixed palette (PM.PAINTS: 6 chromatic primaries,
// white, black). Weights are whole percents summing to 100, in PM.PAINTS order.
(function () {
  var PM = (window.PM = window.PM || {});
  var M = PM.mix;

  // Tunables (see PLAN.md).
  var CFG = (PM.config = {
    DE_ZERO: 0.30,        // Oklab distance that scores 0%
    UNREACHABLE_DE: 0.05, // best dE above this -> answer is labelled "closest achievable"
    HOPELESS_DE: 0.09,    // picked/shuffled target whose best dE exceeds this gets a notice
    SIMPLE_MAX_PRIMARIES: 3,  // the "simple" answer may use at most this many of the chromatic paints (white and black are free extras)
    SIMPLE_FAST_CANDIDATES: 8, // live debug preview only: of all the choices of primaries, solve this many (the best on a coarse screening)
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
  var REFINE_STEPS = [5, 2, 1];
  function refine(mixer, target, w0) {
    var n = mixer.n, w = w0.slice(), best = evalDE(mixer, w, target);
    for (var s = 0; s < REFINE_STEPS.length; s++) {
      var step = REFINE_STEPS[s], improved = true;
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
      var r = refine(mixer, target, w0);
      if (!best || r.dE < best.dE) best = r;
    });
    return { mixer: mixer, w: best.w, dE: best.dE };
  }

  // ---- the "simple" answer ----
  // The absolute best mix may use every primary at once (two yellows, two reds and a blue...). A practical mix uses few. So
  // we also find the best mix that uses at most `maxPrimaries` of the chromatic paints; white and black are optional extras
  // that do not count. Every choice of that many primaries or fewer is tried (42 of them for 6 primaries and 3: none, 6 single,
  // 15 pairs, 20 triples), each solved on a small mixer of just those paints plus white and black, and the best one wins.
  // On an exact tie the choice with fewer paints wins (the choices are tried smallest first).
  function splitPaints(mixer) {
    var g = { primaries: [], neutrals: [] };
    mixer.paints.forEach(function (p, i) { (p.family === 'white' || p.family === 'black' ? g.neutrals : g.primaries).push(i); });
    return g;
  }
  function combinations(items, maxSize) { // every subset of `items` with at most maxSize members, smallest first
    var out = [[]];
    for (var size = 1; size <= Math.min(maxSize, items.length); size++) {
      (function pick(start, chosen) {
        if (chosen.length === size) { out.push(chosen.slice()); return; }
        for (var i = start; i < items.length; i++) { chosen.push(items[i]); pick(i + 1, chosen); chosen.pop(); }
      })(0, []);
    }
    return out;
  }
  // how many chromatic paints a weight vector actually uses
  function primariesUsed(mixer, w) {
    return splitPaints(mixer).primaries.filter(function (i) { return w[i] > 0; }).length;
  }
  // opts: maxPrimaries (default SIMPLE_MAX_PRIMARIES), fast (live preview), seeds (e.g. the player's own mixes: those that
  // already use few enough primaries can only improve the answer; the others are ignored, they are not allowed here)
  function solveSimple(mixer, target, opts) {
    opts = opts || {};
    var max = opts.maxPrimaries === undefined ? CFG.SIMPLE_MAX_PRIMARIES : opts.maxPrimaries;
    var groups = splitPaints(mixer);
    var seeds = (opts.seeds || []).filter(function (s) { return primariesUsed(mixer, s) <= max; });
    var cands = combinations(groups.primaries, max).map(function (sub, order) {
      var idx = sub.concat(groups.neutrals).sort(function (a, b) { return a - b; });
      return { idx: idx, order: order, mixer: M.makeMixer(idx.map(function (i) { return mixer.paints[i]; })) };
    });
    if (opts.fast) { // screen every choice on a coarse lattice and solve only the most promising few
      cands.forEach(function (c) { c.screen = gridSearch(c.mixer, target, 20, 1, true)[0].dE; });
      cands = cands.sort(function (a, b) { return a.screen - b.screen; }).slice(0, CFG.SIMPLE_FAST_CANDIDATES)
        .sort(function (a, b) { return a.order - b.order; });
    }
    var best = null;
    cands.forEach(function (c) {
      var fits = seeds.filter(function (s) { return s.every(function (v, i) { return v === 0 || c.idx.indexOf(i) >= 0; }); });
      var r = solve(c.mixer, target, { fast: opts.fast, seeds: fits.map(function (s) { return c.idx.map(function (i) { return s[i]; }); }) });
      if (!best || r.dE < best.dE - 1e-9) {
        var w = new Array(mixer.n).fill(0);
        c.idx.forEach(function (gi, k) { w[gi] = r.w[k]; });
        best = { mixer: mixer, w: w, dE: r.dE };
      }
    });
    best.primaries = primariesUsed(mixer, best.w);
    return best;
  }
  // Both answers for one target. The absolute best is seeded with the simple one, so it can never be worse than it, and with
  // the player's own mixes (opts.seeds), so neither answer is ever worse than something the player actually made (the simple
  // one only counts attempts that are simple enough). `same` is true when the simple answer is already the best there is; then
  // `best` is the very same object as `simple`.
  function solveAnswers(mixer, target, opts) {
    opts = opts || {};
    var simple = solveSimple(mixer, target, { fast: opts.fast, seeds: opts.seeds });
    var best = solve(mixer, target, { fast: opts.fast, seeds: (opts.seeds || []).concat([simple.w]) });
    best.primaries = primariesUsed(mixer, best.w);
    var same = simple.dE <= best.dE + 1e-9;
    return { simple: simple, best: same ? simple : best, same: same }; // when they are equally good there is only one answer: the simple one
  }

  // ---- shuffle ----
  // A random target is simply a random colour: each of R, G, B is drawn independently and uniformly from 0..255.
  // No attempt is made to keep it within what the paints can mix (the round says so when it is far out of reach).
  // Returns [r, g, b] (whole numbers). `rng` is an optional () => [0,1) for reproducible tests.
  function generateTarget(rng) {
    rng = rng || Math.random;
    return [Math.floor(rng() * 256), Math.floor(rng() * 256), Math.floor(rng() * 256)];
  }

  PM.palette = PM.PAINTS;
  PM.paletteMixer = M.makeMixer(PM.PAINTS);
  PM.solver = {
    score: score, evalDE: evalDE, solve: solve, solveSimple: solveSimple, solveAnswers: solveAnswers, primariesUsed: primariesUsed,
    generateTarget: generateTarget, forEachLattice: forEachLattice,
  };
})();
