// Samples the gamut of a mixer: the Oklab colour (as the mixing tool displays it) of many weight vectors, with the weights.
//  1. a skeleton: every vertex, edge, triangle and tetrahedron face of the weight simplex on a lattice. The boundary of the gamut is
//     made of images of these faces, and colours outside the gamut are projected onto that boundary, so it must be well covered.
//  2. random mixes: Dirichlet draws (alpha 1 or 0.3, the latter favouring few-paint mixes) in "effective concentration" c (what K/S is
//     linear in), each paint's draw divided by its mean K/S so strong dark paints get small amounts (measured: about 3x fewer holes).
// Weights handed out are normalised to sum 1 and are what PM.mix.mixLab takes (w = c / scatter). The sequence only depends on the seed,
// not on how the work is sliced into step() calls. Works for any number of paints >= 2.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});

  const SKELETON_STEPS = { 1: 1, 2: 400, 3: 60, 4: 24 }; // lattice divisions by face size (number of paints on the face)
  const BATCH = 64;                                      // samples between looks at the clock

  const binom = (n, k) => { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return Math.round(r); };
  const latticeCount = (steps, m) => (m === 1 ? 1 : binom(steps + m - 1, m - 1));

  // number of skeleton samples for n paints
  function skeletonCount(n) {
    let total = 0;
    for (let mask = 1; mask < 1 << n; mask++) {
      let m = 0;
      for (let i = 0; i < n; i++) if (mask >> i & 1) m++;
      if (SKELETON_STEPS[m]) total += latticeCount(SKELETON_STEPS[m], m);
    }
    return total;
  }

  // yields (filling `c`, the concentrations) every lattice point of every face; the same array is reused
  function* skeletonPoints(n, c) {
    for (let mask = 1; mask < 1 << n; mask++) {
      const idx = [];
      for (let i = 0; i < n; i++) if (mask >> i & 1) idx.push(i);
      const m = idx.length, N = SKELETON_STEPS[m];
      if (!N) continue;
      const part = new Array(m).fill(0);
      const rec = function* (p, left) {
        if (p === m - 1) {
          part[p] = left;
          c.fill(0);
          for (let q = 0; q < m; q++) c[idx[q]] = part[q] / N;
          yield c;
          return;
        }
        for (let v = 0; v <= left; v++) { part[p] = v; yield* rec(p + 1, left - v); }
      };
      if (m === 1) { c.fill(0); c[idx[0]] = 1; yield c; } else yield* rec(0, N);
    }
  }

  // opts: { seed, randomCount, skeleton (default true), onSample(lab, w) }  - lab and w are reused arrays: copy to keep.
  function create(mixer, opts) {
    const M = PM.mix, n = mixer.n, t = mixer.t, rng = gf.util.seeded(opts.seed === undefined ? 1 : opts.seed);
    const randomCount = opts.randomCount === undefined ? 0 : opts.randomCount, useSkeleton = opts.skeleton !== false;
    const onSample = opts.onSample;
    const S = PM.SPECTRA, inv = mixer.paints.map((p) => {
      const ks = S.KS[p.hex];
      let sum = 0;
      for (let b = 0; b < ks.length; b++) sum += ks[b];
      return 1 / (sum / ks.length + 0.05);
    });
    const c = new Float64Array(n), w = new Float64Array(n), lab = [0, 0, 0];
    const skeleton = useSkeleton ? skeletonPoints(n, c) : null;
    const skelTotal = useSkeleton ? skeletonCount(n) : 0, total = skelTotal + randomCount;
    let count = 0, inSkeleton = useSkeleton;

    function toWeights() { // concentrations -> normalised weights (volume shares), c / scatter
      let s = 0;
      for (let i = 0; i < n; i++) { w[i] = c[i] / t[i]; s += w[i]; }
      for (let i = 0; i < n; i++) w[i] /= s;
    }
    function nextSample() {
      if (inSkeleton) {
        if (!skeleton.next().done) { toWeights(); return true; }
        inSkeleton = false;
      }
      if (count - skelTotal >= randomCount) return false;
      const alpha = rng() < 0.5 ? 1 : 0.3;
      let s = 0;
      for (let i = 0; i < n; i++) { c[i] = Math.pow(-Math.log(1 - rng()), 1 / alpha) * inv[i]; s += c[i]; }
      for (let i = 0; i < n; i++) c[i] /= s;
      toWeights();
      return true;
    }

    // Work for at least one batch and until budgetMs has passed (budget 0 = one batch, Infinity = to the end). Returns true when finished.
    function step(budgetMs) {
      const t0 = gf.util.now();
      while (count < total) {
        for (let k = 0; k < BATCH; k++) {
          if (!nextSample()) { count = total; break; }
          M.mixLab(mixer, w, lab);
          onSample(lab, w);
          count++;
        }
        if (count >= total || gf.util.now() - t0 >= budgetMs) break;
      }
      return count >= total;
    }
    return { step, total, progress: () => (total ? count / total : 1), get count() { return count; } };
  }

  gf.sampler = { create, skeletonCount, SKELETON_STEPS };
})();
