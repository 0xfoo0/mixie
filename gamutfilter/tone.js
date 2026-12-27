// The brightness fit ("tone"): a stage between "pixel -> Oklab" and "table lookup" (PLAN.md F12).
// Without it every pixel is mapped to the nearest mixable colour independently, so everything darker (or lighter) than what the paints can
// reach collapses onto one boundary colour and the shadows go flat. The fit remaps lightness, in an order-preserving way, into the range the
// paints can reach before the nearest colour is looked up. It needs the image (what range it spans) and the gamut (what range the paints
// span), so it is computed at filter time and is not part of the cached table.
//   profile(table, opts)      -> what the gamut offers (darkest/lightest colour, and the "effective" range with room for hue and chroma)
//   analyze(img, opts)        -> lightness statistics of the image (histogram, percentiles), from a regular grid of at most opts.analysisPixels pixels
//   modes.get(name).fit(stats, profile, opts) -> a curve { mode, label, params, identity, analytic(L), lut, map(lab, out) }
// A mode is { name, label, fit }. Modes: 'none' (identity), 'compress' (only squeezes what lies outside the reachable range),
// 'stretch' (the image's range onto the paints' range). Curves act on L only in v1, but `map` takes a whole Oklab colour so a mode may later
// use chroma or hue; the pixel loop uses `lut` directly when the curve only changes L.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const registry = {}, order = [];
  const LUT_N = 4096, HIST_N = 2048, SLICE = 0.02;

  // ---- the gamut ----
  function profile(table, opts) {
    const o = Object.assign({}, gf.config, opts || {}), nb = Math.round(1 / SLICE) + 1, counts = new Int32Array(nb);
    let darkest = Infinity, lightest = -Infinity;
    for (let id = 0; id < table.size; id++) {
      if (!table.occ[id]) continue;
      const L = table.repLab[3 * id];
      if (L < darkest) darkest = L;
      if (L > lightest) lightest = L;
      counts[Math.min(nb - 1, Math.floor(L / SLICE))]++;
    }
    let max = 0;
    for (let b = 0; b < nb; b++) if (counts[b] > max) max = counts[b];
    const need = o.toneEffectiveShare * max;
    let lo = 0, hi = nb - 1;
    while (lo < nb - 1 && counts[lo] < need) lo++;
    while (hi > 0 && counts[hi] < need) hi--;
    // the effective range: the L where a slice first has room (a share of the widest slice's footprint of colours) for hue and chroma
    const effDark = Math.max(darkest, lo * SLICE), effLight = Math.min(lightest, (hi + 1) * SLICE);
    return { darkest, lightest, effDark, effLight, slices: { width: SLICE, counts } };
  }
  // [dark, light] the fit aims at
  function targetRange(prof, opts) {
    const o = Object.assign({}, gf.config, opts || {});
    if (o.toneRange === 'effective' && prof.effLight - prof.effDark > 0.1) return [prof.effDark, prof.effLight];
    return [prof.darkest, prof.lightest];
  }

  // ---- the image ----
  // img: { data (RGBA), width, height }. Resolves nothing asynchronous: a plain function (it is fast: about 250k pixels).
  function analyze(img, opts) {
    const o = Object.assign({}, gf.config, opts || {}), total = img.width * img.height;
    const step = Math.max(1, Math.ceil(Math.sqrt(total / o.analysisPixels))), hist = new Float64Array(HIST_N), lab = [0, 0, 0], d = img.data;
    let count = 0, min = Infinity, max = -Infinity;
    for (let y = 0; y < img.height; y += step) {
      for (let x = 0; x < img.width; x += step) {
        const i = (y * img.width + x) * 4;
        if (d[i + 3] === 0) continue;
        gf.apply.srgbToOklab(d[i], d[i + 1], d[i + 2], lab);
        const L = lab[0];
        hist[Math.min(HIST_N - 1, Math.max(0, Math.floor(L * HIST_N)))]++;
        count++;
        if (L < min) min = L;
        if (L > max) max = L;
      }
    }
    const stats = { count, hist, step, min: count ? min : 0, max: count ? max : 0 };
    stats.lo = percentile(stats, o.tonePercentile);
    stats.hi = percentile(stats, 100 - o.tonePercentile);
    return stats;
  }
  // p in 0..100 -> L (interpolated inside the histogram bin)
  function percentile(stats, p) {
    if (!stats.count) return 0;
    const target = (p / 100) * stats.count;
    let acc = 0;
    for (let b = 0; b < HIST_N; b++) {
      const h = stats.hist[b];
      if (acc + h >= target && h > 0) return Math.min(stats.max, Math.max(stats.min, (b + (target - acc) / h) / HIST_N));
      acc += h;
    }
    return stats.max;
  }

  // ---- curves ----
  function makeCurve(mode, label, params, analytic, identity) {
    const lut = new Float32Array(LUT_N + 1);
    for (let i = 0; i <= LUT_N; i++) lut[i] = identity ? i / LUT_N : analytic(i / LUT_N);
    return {
      mode, label, params, identity: !!identity, analytic, lut, lutSize: LUT_N,
      map(lab, out) { // whole-colour interface (the pixel loop reads `lut` itself)
        let x = lab[0] * LUT_N;
        x = x < 0 ? 0 : x > LUT_N ? LUT_N : x;
        let i = Math.floor(x);
        if (i >= LUT_N) i = LUT_N - 1;
        out[0] = lut[i] + (lut[i + 1] - lut[i]) * (x - i); out[1] = lab[1]; out[2] = lab[2];
        return out;
      },
    };
  }
  const identityCurve = (mode, label, params) => makeCurve(mode, label, params || {}, (L) => L, true);

  // below `lo` -> `floor`; from `K` up -> unchanged; in between a monotone cubic Hermite curve with the secant slope at `lo` and slope 1 at `K`
  // (limited to 3 x secant where that would otherwise break monotonicity), so there is no visible kink where the squeeze starts.
  function toe(lo, K, floor) {
    const h = K - lo, s = (K - floor) / h, m0 = s, m1 = Math.min(1, 3 * s);
    return function (L) {
      if (L <= lo) return floor;
      if (L >= K) return L;
      const t = (L - lo) / h, t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * floor + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * K + (t3 - t2) * h * m1;
    };
  }

  function register(mode) {
    if (!mode || typeof mode.name !== 'string' || typeof mode.fit !== 'function') throw new Error('a tone mode needs a name and fit(stats, profile, opts)');
    if (!registry[mode.name]) order.push(mode.name);
    registry[mode.name] = mode;
    return mode;
  }

  register({
    name: 'none', label: 'Closest colour only',
    fit: () => identityCurve('none', 'Closest colour only'),
  });

  register({
    name: 'compress', label: 'Keep shadows and highlights',
    fit(stats, prof, opts) {
      const o = Object.assign({}, gf.config, opts || {}), range = targetRange(prof, o), dark = range[0], light = range[1];
      const knee = Math.min(0.45, Math.max(0.05, o.toneKnee)), span = light - dark;
      const params = { lo: stats.lo, hi: stats.hi, dark, light, knee, darkActive: false, lightActive: false };
      if (!stats.count) return identityCurve('compress', this.label, params);
      const kLo = dark + knee * span, kHi = light - knee * span;
      params.darkActive = stats.lo < dark - 1e-6; params.lightActive = stats.hi > light + 1e-6;
      if (!params.darkActive && !params.lightActive) return identityCurve('compress', this.label, params);
      const dk = params.darkActive ? toe(stats.lo, kLo, dark) : null;
      const sh = params.lightActive ? toe(1 - stats.hi, 1 - kHi, 1 - light) : null; // the same curve seen from the light end
      params.kneeLow = kLo; params.kneeHigh = kHi;
      const analytic = (L) => (dk && L < kLo ? dk(L) : sh && L > kHi ? 1 - sh(1 - L) : L);
      return makeCurve('compress', this.label, params, analytic, false);
    },
  });

  register({
    name: 'stretch', label: "Use the paints' full range",
    fit(stats, prof, opts) {
      const o = Object.assign({}, gf.config, opts || {}), range = targetRange(prof, o), dark = range[0], light = range[1];
      const params = { lo: stats.lo, hi: stats.hi, dark, light, skipped: '' };
      if (!stats.count) { params.skipped = 'empty'; return identityCurve('stretch', this.label, params); }
      if (stats.hi - stats.lo < o.toneMinSpan) { params.skipped = 'flat'; return identityCurve('stretch', this.label, params); } // a (nearly) flat image would only have its noise blown up
      const k = (light - dark) / (stats.hi - stats.lo);
      return makeCurve('stretch', this.label, params, (L) => (L <= stats.lo ? dark : L >= stats.hi ? light : dark + (L - stats.lo) * k), false);
    },
  });

  // a sentence for the page about what was done
  function describe(curve, stats) {
    const f = (v) => v.toFixed(2), p = curve.params;
    if (curve.mode === 'none') return '';
    if (curve.mode === 'stretch' && p.skipped === 'flat') return 'Brightness: the image is nearly flat, so it was left as it is.';
    if (curve.mode === 'stretch' && p.skipped) return '';
    if (curve.identity) return 'Brightness: the image already fits what the paints can reach (lightness ' + f(stats.lo) + ' to ' + f(stats.hi) + '), so nothing was changed.';
    return 'Brightness fitted: the image spans lightness ' + f(stats.lo) + ' to ' + f(stats.hi) + ', these paints ' + f(p.dark) + ' to ' + f(p.light) + ' (Oklab L).';
  }

  gf.tone = {
    profile, targetRange, analyze, percentile, describe, identityCurve,
    modes: { register, get(name) { if (!registry[name]) throw new Error('unknown brightness mode "' + name + '" (known: ' + order.join(', ') + ')'); return registry[name]; }, names: () => order.slice(), list: () => order.map((n) => ({ name: n, label: registry[n].label })) },
  };
})();
