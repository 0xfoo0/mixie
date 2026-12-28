// Ties the pieces together: a list of paints -> a gamut table (sampler + metric + nearest + apply.prepare), and a table + image -> filtered
// image. It knows nothing about where the paints came from (menus, presets or, later, custom colours): paints are { hex, scatter }
// (anything else is carried along), and every hex needs a spectrum in PM.SPECTRA.KS because PM.mix reads it from there.
// Tables are cached by paint list and settings, so a second image with the same paints needs no rebuild.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const cache = new Map(), CACHE_MAX = 3;

  function settings(opts) { return Object.assign({}, gf.config, opts || {}); }
  function keyOf(paints, o) {
    return [o.metric, o.voxel, o.randomSamples, o.seed, paints.map((p) => p.hex + ':' + p.scatter).join('|')].join('#');
  }

  // opts overrides config (voxel, randomSamples, seed, metric, sliceMs) plus onProgress(fraction). Resolves to
  // { key, paints, mixer, metric, table, cached, buildMs }.
  async function build(paints, opts) {
    const o = settings(opts), progress = o.onProgress || function () {};
    if (!Array.isArray(paints) || paints.length < 2) throw new Error('at least two paints are needed');
    const key = keyOf(paints, o);
    if (cache.has(key)) { const hit = cache.get(key); progress(1); return Object.assign({}, hit, { cached: true }); }
    const t0 = gf.util.now();
    const metric = gf.metrics.get(o.metric);
    const mixer = PM.mix.makeMixer(paints.map((p) => ({ hex: p.hex, scatter: p.scatter }))); // throws if a hex has no spectrum
    const box = gf.metrics.bounds(metric);
    const grid = gf.nearest.createGrid({
      min: box.min.map((v) => v - o.voxel), max: box.max.map((v) => v + o.voxel), h: o.voxel, n: mixer.n,
    });
    const sp = [0, 0, 0];
    const sampler = gf.sampler.create(mixer, {
      seed: o.seed, randomCount: o.randomSamples,
      onSample(lab, w) { metric.toSpace(lab, sp); grid.add(sp, lab, w); },
    });
    progress(0);
    while (!sampler.step(o.sliceMs)) { progress(0.97 * sampler.progress()); await gf.util.yieldNow(); }
    progress(0.97);
    await gf.util.yieldNow();
    const table = grid.finish();
    if (!table.occupied) throw new Error('the paints produced no colours');
    gf.apply.prepare(table);
    progress(1);
    const result = { key, paints: paints.slice(), mixer, metric, table, profile: gf.tone.profile(table, o), cached: false, buildMs: gf.util.now() - t0 };
    cache.set(key, result);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return result;
  }

  // img: { data (RGBA), width, height }. opts: tone (brightness mode name, default config.toneMode; or a ready curve in opts.curve), sliceMs,
  // differDE, onProgress(fraction), and the tone settings of config.
  // Resolves to { data: Uint8ClampedArray, width, height, stats, tone: { mode, label, params, identity, text, imageStats }, ms }.
  async function filter(gamut, img, opts) {
    const o = settings(opts), progress = o.onProgress || function () {}, t0 = gf.util.now();
    const mode = gf.tone.modes.get(o.tone === undefined ? o.toneMode : o.tone);
    let stats = null, curve = o.curve;
    if (!curve) {
      if (mode.name !== 'none') { stats = gf.tone.analyze(img, o); if (!gamut.profile) gamut.profile = gf.tone.profile(gamut.table, o); }
      curve = mode.fit(stats, gamut.profile, o);
    }
    const runner = gf.apply.createRunner(gamut.table, gamut.metric, img.data, img.width * img.height, Object.assign({}, o, { tone: curve }));
    progress(0);
    while (!runner.step(o.sliceMs)) { progress(runner.progress()); await gf.util.yieldNow(); }
    progress(1);
    const tone = { mode: curve.mode, label: curve.label, params: curve.params, identity: curve.identity, text: stats ? gf.tone.describe(curve, stats) : '', imageStats: stats && { lo: stats.lo, hi: stats.hi, min: stats.min, max: stats.max, count: stats.count } };
    return { data: runner.data, width: img.width, height: img.height, stats: runner.stats(), tone, ms: gf.util.now() - t0 };
  }

  // Chromatic matching (PM.gf.chroma): paints = { primaries: [[r, g, b] x3], white: [r, g, b], black: [r, g, b] | null }; the gamut is the convex hull of these points in
  // sRGB, so there is no table to build and no brightness fit. opts: chromaStrength (0-10), chromaClusters, chromaProtect (config defaults), sliceMs, onProgress(fraction),
  // differDE. Resolves to { data, width, height, stats, match: { mode, identity, params, text }, ms } (stats as filter's).
  async function filterChroma(img, paints, opts) {
    const o = settings(opts), progress = o.onProgress || function () {}, t0 = gf.util.now();
    progress(0);
    await gf.util.yieldNow(); // the analysis is one block of work: let the page draw the progress first
    const f = gf.chroma.fit(img, paints, o), runner = gf.chroma.createRenderer(img, f, o);
    while (!runner.step(o.sliceMs)) { progress(runner.progress()); await gf.util.yieldNow(); }
    progress(1);
    const match = { mode: 'chromatic', identity: !f.correct, text: gf.chroma.describe(f),
      params: { clusters: f.used, strength: f.strength, protect: f.protect, passes: f.passes, ms: f.ms, centres: f.centres, offsets: f.offsets } };
    return { data: runner.data, width: img.width, height: img.height, stats: runner.stats(), match, ms: gf.util.now() - t0 };
  }

  gf.engine = { build, filter, filterChroma, keyOf, clearCache() { cache.clear(); }, get cacheSize() { return cache.size; } };
})();
