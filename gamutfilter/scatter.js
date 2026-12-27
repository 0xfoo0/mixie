// The scatter (opacity / tinting strength) of a colour that is not in presets.js, found at run time without Mixbox (PLAN.md F15): the scatter
// that makes Kubelka-Munk mixes of the new colour with the presets, white and black agree best with a plain RGB mix of the same colours, the
// power mean of the sRGB codes with exponent `gamma` (0.8). Measured: the six presets re-derived this way land within a factor of 2 of their
// Mixbox-fitted values, and mixes of arbitrary new colours are as close to Mixbox as the shipped model is (0.047 mean Oklab distance).
//   calibrate(hex, opts) -> { scatter, residual, mixes }   (residual = mean Oklab distance to the RGB reference at the best scatter)
// A paint's scatter only multiplies its weight in the mixer, so the search builds each mixer once with scatter 1 for the new colour and scales its
// weight instead: the number of mixers stays bounded (no growth with the number of candidates). About 120 ms per colour; deterministic.
// Needs a spectrum for the colour (PM.gf.spectrum.register is called) and for every partner (the presets have them).
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const C = PM.color;
  const cache = new Map();

  function powerMean(cols, w, g) {
    return [0, 1, 2].map((k) => 255 * Math.pow(cols.reduce((a, c, i) => a + w[i] * Math.pow(c[k] / 255, g), 0), 1 / g));
  }

  // opts: gamma (0.8), mixes (300), seed (7), logMin / logMax / logStep (-2.5 .. 0.5 by 0.05), pool [{ hex, scatter }] (default: every colour of PM.paletteColors with a spectrum)
  function calibrate(hex, opts) {
    const o = Object.assign({ gamma: 0.8, mixes: 300, seed: 7, logMin: -2.5, logMax: 0.5, logStep: 0.05 }, opts || {});
    const pool = (o.pool || PM.paletteColors.filter((p) => PM.SPECTRA.KS[p.hex])).filter((p) => p.hex !== hex);
    const key = [hex, o.gamma, o.mixes, o.seed, o.logMin, o.logMax, o.logStep, pool.map((p) => p.hex + ':' + p.scatter).join('|')].join('#');
    if (cache.has(key)) return cache.get(key);
    gf.spectrum.register(hex);
    const rng = gf.util.seeded(o.seed), cases = [], mixers = new Map(), own = C.hexToRgb(hex);
    for (let t = 0; t < o.mixes; t++) {
      const k = 1 + Math.floor(rng() * 2), idx = [];
      for (let i = 0; i < k; i++) idx.push(Math.floor(rng() * pool.length));
      let w = [0.05 + rng()].concat(idx.map(() => 0.05 + rng()));
      const sum = w.reduce((a, b) => a + b, 0);
      w = w.map((x) => x / sum);
      const mk = idx.join(',');
      if (!mixers.has(mk)) mixers.set(mk, PM.mix.makeMixer([{ hex, scatter: 1 }].concat(idx.map((i) => ({ hex: pool[i].hex, scatter: pool[i].scatter })))));
      const cols = [own].concat(idx.map((i) => C.hexToRgb(pool[i].hex)));
      cases.push({ mixer: mixers.get(mk), w, ref: C.rgbToOklab(powerMean(cols, w, o.gamma)) });
    }
    let best = null;
    const wk = [];
    for (let e = o.logMin; e <= o.logMax + 1e-9; e += o.logStep) {
      const s = Math.pow(10, e);
      let total = 0;
      for (const cs of cases) {
        wk.length = 0;
        for (let i = 0; i < cs.w.length; i++) wk.push(i === 0 ? cs.w[0] * s : cs.w[i]); // scatter s on the new colour == its weight times s with scatter 1
        const lab = PM.mix.mixDisplay(cs.mixer, wk).lab;
        total += Math.hypot(lab[0] - cs.ref[0], lab[1] - cs.ref[1], lab[2] - cs.ref[2]);
      }
      total /= cases.length;
      if (!best || total < best.residual) best = { scatter: s, residual: total, mixes: cases.length };
    }
    cache.set(key, best);
    return best;
  }

  gf.scatter = { calibrate, powerMean };
})();
