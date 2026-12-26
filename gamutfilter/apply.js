// Pixels through a built gamut table: sRGB -> Oklab -> nearest mixable colour -> sRGB bytes, plus the statistics of what that cost.
// The per-pixel loop is the hot spot (about 0.3 s per million pixels): the sRGB -> Oklab step is its own function (srgbToOklab) so a
// table or cache can replace it, and the runner works in slices so the page stays responsive.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});

  const LIN = new Float64Array(256); // sRGB byte -> linear light
  for (let i = 0; i < 256; i++) { const v = i / 255; LIN[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }

  // Same matrices as PM.color.linToOklab (a test keeps the two in step); written out so no array is allocated per pixel.
  function srgbToOklab(r, g, b, out) {
    const lr = LIN[r], lg = LIN[g], lb = LIN[b];
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    out[0] = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    out[1] = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
    return out;
  }

  // sRGB bytes of every representative of a built table (Uint8Array, 3 per voxel id); only occupied voxels are filled.
  function prepare(table) {
    const rgb = new Uint8Array(table.size * 3);
    for (let id = 0; id < table.size; id++) {
      if (!table.occ[id]) continue;
      const d = PM.color.oklabToDisplay(table.repLab[3 * id], table.repLab[3 * id + 1], table.repLab[3 * id + 2]).rgb;
      rgb[3 * id] = Math.round(d[0]); rgb[3 * id + 1] = Math.round(d[1]); rgb[3 * id + 2] = Math.round(d[2]);
    }
    table.repRgb = rgb;
    return table;
  }

  const CHUNK = 16384; // pixels between looks at the clock

  // src: RGBA array of width*height pixels (not modified). Returns { step(budgetMs) -> done, progress(), data, stats() }.
  // opts: { outsideDE } threshold for the "not mixable" count. Pixels with alpha 0 are copied and not counted.
  function createRunner(table, metric, src, pixelCount, opts) {
    const dst = new Uint8ClampedArray(pixelCount * 4), rgb = table.repRgb, repLab = table.repLab, lookup = table.lookup;
    const outsideDE = opts && opts.outsideDE !== undefined ? opts.outsideDE : gf.config.outsideDE;
    const lab = [0, 0, 0], sp = metric.identity ? lab : [0, 0, 0], toSpace = metric.toSpace, identity = !!metric.identity;
    let pos = 0, pr = -1, pg = -1, pb = -1, pid = 0, pd = 0;
    let counted = 0, sum = 0, max = 0, outside = 0;

    function step(budgetMs) {
      const t0 = gf.util.now();
      while (pos < pixelCount) {
        const end = Math.min(pixelCount, pos + CHUNK);
        for (; pos < end; pos++) {
          const o = pos * 4, r = src[o], g = src[o + 1], b = src[o + 2], a = src[o + 3];
          dst[o + 3] = a;
          if (a === 0) { dst[o] = r; dst[o + 1] = g; dst[o + 2] = b; continue; }
          if (r !== pr || g !== pg || b !== pb) { // a run of equal pixels (flat areas) costs nothing
            srgbToOklab(r, g, b, lab);
            if (!identity) toSpace(lab, sp);
            const id = lookup(sp[0], sp[1], sp[2]);
            const dl = lab[0] - repLab[3 * id], da = lab[1] - repLab[3 * id + 1], db = lab[2] - repLab[3 * id + 2];
            pr = r; pg = g; pb = b; pid = id; pd = Math.sqrt(dl * dl + da * da + db * db);
          }
          dst[o] = rgb[3 * pid]; dst[o + 1] = rgb[3 * pid + 1]; dst[o + 2] = rgb[3 * pid + 2];
          counted++; sum += pd; if (pd > max) max = pd; if (pd > outsideDE) outside++;
        }
        if (gf.util.now() - t0 >= budgetMs) break;
      }
      return pos >= pixelCount;
    }
    return {
      step, data: dst, progress: () => (pixelCount ? pos / pixelCount : 1),
      // error is the Oklab distance between each pixel and its output colour (the output's exact colour, before rounding to bytes)
      stats: () => ({ pixels: counted, meanError: counted ? sum / counted : 0, maxError: max, outside, outsideShare: counted ? outside / counted : 0, outsideDE }),
    };
  }

  gf.apply = { srgbToOklab, prepare, createRunner };
})();
