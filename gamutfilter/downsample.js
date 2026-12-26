// The downsampling script (PLAN.md F3b): pure JS on RGBA arrays, no canvas, no DOM.
//   targetSize(w, h, maxW, maxH)  -> { width, height, scaled }            the arithmetic
//   resample(img, maxW, maxH, opts) -> { data, width, height, scaled }    img = { data, width, height }, data = RGBA bytes (not modified)
// Width and height both end up at most maxW / maxH with the aspect ratio kept; never upscaled; an image already inside the limits
// is returned as it is (the same data array, no resampling). Method: exact area averaging (a box filter with fractional coverage at
// the edges) in linear light and weighted by alpha, so the result is the true average colour of the area each new pixel covers.
// opts.linear = false averages the sRGB numbers instead (what most image tools do). One source row at a time is reduced horizontally
// and accumulated vertically, so the memory needed is a couple of rows, not a second image.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});

  const ENC_N = 16384; // linear light -> sRGB byte table (the spacing is finer than half an sRGB step everywhere)
  const LIN = new Float64Array(256), ENC = new Uint8Array(ENC_N + 1);
  for (let i = 0; i < 256; i++) { const v = i / 255; LIN[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  for (let i = 0; i <= ENC_N; i++) {
    const v = i / ENC_N, s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    ENC[i] = Math.round(255 * s);
  }

  function targetSize(w, h, maxW, maxH) {
    const scale = Math.min(1, maxW / w, maxH / h);
    if (!(scale < 1)) return { width: w, height: h, scaled: false };
    return { width: Math.min(maxW, Math.max(1, Math.round(w * scale))), height: Math.min(maxH, Math.max(1, Math.round(h * scale))), scaled: true };
  }

  function resample(img, maxW, maxH, opts) {
    const w = img.width, h = img.height, src = img.data;
    const t = targetSize(w, h, maxW, maxH);
    if (!t.scaled) return { data: src, width: w, height: h, scaled: false };
    const linear = !(opts && opts.linear === false), nw = t.width, nh = t.height;
    const sx = w / nw, sy = h / nh, out = new Uint8ClampedArray(nw * nh * 4);
    const toLin = linear ? LIN : (() => { const a = new Float64Array(256); for (let i = 0; i < 256; i++) a[i] = i / 255; return a; })();
    const row = new Float64Array(nw * 4), acc = new Float64Array(nw * 4);
    let rowOf = -1;

    // source row j reduced to nw pixels: premultiplied colour (alpha-weighted) and alpha, each summed with its area weight (units of source pixels)
    function reduceRow(j) {
      row.fill(0);
      const base = j * w * 4;
      for (let dx = 0; dx < nw; dx++) {
        const x0 = dx * sx, x1 = x0 + sx, i0 = Math.floor(x0), i1 = Math.min(w - 1, Math.ceil(x1) - 1);
        let r = 0, g = 0, b = 0, a = 0;
        for (let i = i0; i <= i1; i++) {
          const wx = Math.min(i + 1, x1) - Math.max(i, x0);
          if (wx <= 0) continue;
          const o = base + i * 4, al = src[o + 3] / 255 * wx;
          r += toLin[src[o]] * al; g += toLin[src[o + 1]] * al; b += toLin[src[o + 2]] * al; a += al;
        }
        row[dx * 4] = r; row[dx * 4 + 1] = g; row[dx * 4 + 2] = b; row[dx * 4 + 3] = a;
      }
      rowOf = j;
    }
    const area = sx * sy;
    for (let dy = 0; dy < nh; dy++) {
      acc.fill(0);
      const y0 = dy * sy, y1 = y0 + sy, j0 = Math.floor(y0), j1 = Math.min(h - 1, Math.ceil(y1) - 1);
      for (let j = j0; j <= j1; j++) {
        const wy = Math.min(j + 1, y1) - Math.max(j, y0);
        if (wy <= 0) continue;
        if (rowOf !== j) reduceRow(j);
        for (let q = 0; q < nw * 4; q++) acc[q] += row[q] * wy;
      }
      for (let dx = 0; dx < nw; dx++) {
        const o = (dy * nw + dx) * 4, a = acc[dx * 4 + 3];
        if (a > 0) {
          for (let c = 0; c < 3; c++) {
            const v = acc[dx * 4 + c] / a;
            out[o + c] = linear ? ENC[Math.min(ENC_N, Math.max(0, Math.round(v * ENC_N)))] : Math.round(v * 255);
          }
        }
        out[o + 3] = Math.round(255 * Math.min(1, a / area));
      }
    }
    return { data: out, width: nw, height: nh, scaled: true };
  }

  gf.downsample = { targetSize, resample };
})();
