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
    const result = { key, paints: paints.slice(), mixer, metric, table, cached: false, buildMs: gf.util.now() - t0 };
    cache.set(key, result);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return result;
  }

  // img: { data (RGBA), width, height }. opts: sliceMs, outsideDE, onProgress(fraction).
  // Resolves to { data: Uint8ClampedArray, width, height, stats, ms }.
  async function filter(gamut, img, opts) {
    const o = settings(opts), progress = o.onProgress || function () {}, t0 = gf.util.now();
    const runner = gf.apply.createRunner(gamut.table, gamut.metric, img.data, img.width * img.height, o);
    progress(0);
    while (!runner.step(o.sliceMs)) { progress(runner.progress()); await gf.util.yieldNow(); }
    progress(1);
    return { data: runner.data, width: img.width, height: img.height, stats: runner.stats(), ms: gf.util.now() - t0 };
  }

  gf.engine = { build, filter, keyOf, clearCache() { cache.clear(); }, get cacheSize() { return cache.size; } };
})();
