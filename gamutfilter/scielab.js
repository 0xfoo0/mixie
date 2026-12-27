// A spatial colour-difference measure in the spirit of S-CIELAB (Zhang & Wandell 1997), used to judge how an output *looks* rather than how each
// pixel differs: the image is converted to linear-light opponent channels (luminance, red-green, blue-yellow), each is blurred by a
// contrast-sensitivity kernel, and the colour difference is taken between the blurred images, so differences finer than the eye resolves at the
// viewing distance are averaged away (as light, which is why the blur is done in linear light: a black/white checkerboard averages to the
// linear-light mean, not to the mean of the gamma-encoded values). Differences from the original S-CIELAB, on purpose and stated:
//   - the opponent transform is a simple one on linear sRGB (luminance; R-G; B-(R+G)/2), not Poirson-Wandell's;
//   - the final difference is the Oklab distance (not CIELAB dE), so it is in the same units as every other error in this tool;
//   - the kernels are the sums of Gaussians of Johnson & Fairchild (2003) as I remember them (weights sum to 1 per channel, a check of the
//     recollection); their exact numbers should be verified before this is quoted as "S-CIELAB".
// It is a comparison tool (tests, the evaluation harness, statistics), not part of the filtering itself. Pure: no DOM.
//   ppd = pixels per degree of visual angle: about 40 for a 96-ppi screen at 60 cm.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});

  // [weight, sigma in degrees] per channel
  const KERNELS = {
    lum: [[1.00327, 0.0500], [0.11442, 0.2250], [-0.11769, 7.0]],
    rg: [[0.61672, 0.0685], [0.38328, 0.8260]],
    by: [[0.56789, 0.0920], [0.43211, 0.6451]],
  };

  // Gaussian blur of one channel (Float32Array w*h), edges replicated. Small sigma: true separable kernel; large sigma: three box blurs (O(n)).
  function blur(src, w, h, sigma) {
    if (sigma < 0.3) return Float32Array.from(src);
    return sigma <= 6 ? gaussian(src, w, h, sigma) : boxes(src, w, h, sigma);
  }
  function gaussian(src, w, h, sigma) {
    const r = Math.ceil(3 * sigma), k = new Float64Array(2 * r + 1);
    let s = 0;
    for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
    for (let i = 0; i < k.length; i++) k[i] /= s;
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) { const xx = x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i; a += k[i + r] * src[y * w + xx]; }
      tmp[y * w + x] = a;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) { const yy = y + i < 0 ? 0 : y + i >= h ? h - 1 : y + i; a += k[i + r] * tmp[yy * w + x]; }
      out[y * w + x] = a;
    }
    return out;
  }
  // Three box blurs whose widths are chosen (Kovesi's recipe: some passes one odd width, the rest the next) so that the total variance matches sigma^2.
  function boxes(src, w, h, sigma) {
    const ideal = Math.sqrt((12 * sigma * sigma) / 3 + 1);
    let wl = Math.floor(ideal);
    if (wl % 2 === 0) wl--;
    const wu = wl + 2, m = Math.round((12 * sigma * sigma - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4));
    const radii = [0, 1, 2].map((i) => ((i < m ? wl : wu) - 1) / 2);
    let a = Float32Array.from(src), b = new Float32Array(w * h);
    for (const r of radii) {
      if (r < 1) continue;
      for (let y = 0; y < h; y++) { // horizontal moving average with replicated edges
        let acc = 0;
        for (let i = -r; i <= r; i++) acc += a[y * w + Math.min(w - 1, Math.max(0, i))];
        for (let x = 0; x < w; x++) {
          b[y * w + x] = acc / (2 * r + 1);
          acc += a[y * w + Math.min(w - 1, x + r + 1)] - a[y * w + Math.max(0, x - r)];
        }
      }
      for (let x = 0; x < w; x++) { // vertical
        let acc = 0;
        for (let i = -r; i <= r; i++) acc += b[Math.min(h - 1, Math.max(0, i)) * w + x];
        for (let y = 0; y < h; y++) {
          a[y * w + x] = acc / (2 * r + 1);
          acc += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
        }
      }
    }
    return a;
  }

  // linear sRGB -> opponent (luminance, red-green, blue-yellow) and back
  const OPP = [[0.2126, 0.7152, 0.0722], [1, -1, 0], [-0.5, -0.5, 1]];
  const INV = (() => { // inverse of OPP, 3x3
    const m = OPP, det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const c = (r, q) => { const rows = [0, 1, 2].filter((i) => i !== r), cols = [0, 1, 2].filter((j) => j !== q); return ((r + q) % 2 ? -1 : 1) * (m[rows[0]][cols[0]] * m[rows[1]][cols[1]] - m[rows[0]][cols[1]] * m[rows[1]][cols[0]]); };
    return [0, 1, 2].map((i) => [0, 1, 2].map((j) => c(j, i) / det));
  })();
  const LIN = new Float64Array(256);
  for (let i = 0; i < 256; i++) { const v = i / 255; LIN[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }

  // Linear-light opponent planes { lum, rg, by } (Float32Arrays) of an RGBA array (alpha ignored).
  function toPlanes(rgba, count) {
    const P = { lum: new Float32Array(count), rg: new Float32Array(count), by: new Float32Array(count) };
    for (let i = 0; i < count; i++) {
      const r = LIN[rgba[4 * i]], g = LIN[rgba[4 * i + 1]], b = LIN[rgba[4 * i + 2]];
      P.lum[i] = OPP[0][0] * r + OPP[0][1] * g + OPP[0][2] * b;
      P.rg[i] = OPP[1][0] * r + OPP[1][1] * g + OPP[1][2] * b;
      P.by[i] = OPP[2][0] * r + OPP[2][1] * g + OPP[2][2] * b;
    }
    return P;
  }
  // The planes after the eye's blur at `ppd` pixels per degree.
  function perceive(planes, w, h, ppd) {
    const out = {};
    for (const ch of ['lum', 'rg', 'by']) {
      const acc = new Float32Array(w * h);
      for (const [weight, deg] of KERNELS[ch]) {
        const f = blur(planes[ch], w, h, deg * ppd);
        for (let i = 0; i < acc.length; i++) acc[i] += weight * f[i];
      }
      out[ch] = acc;
    }
    return out;
  }
  // Oklab of pixel i of perceived planes
  function labAt(P, i, out) {
    const o1 = P.lum[i], o2 = P.rg[i], o3 = P.by[i];
    const r = INV[0][0] * o1 + INV[0][1] * o2 + INV[0][2] * o3, g = INV[1][0] * o1 + INV[1][1] * o2 + INV[1][2] * o3, b = INV[2][0] * o1 + INV[2][1] * o2 + INV[2][2] * o3;
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    out[0] = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    out[1] = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
    return out;
  }
  // Spatial colour difference between two RGBA images of the same size: per pixel Oklab distance of the perceived (blurred) images.
  // Returns { mean, p95, max } (pixels with alpha 0 in the first image are skipped).
  function difference(rgbaA, rgbaB, w, h, ppd) {
    const n = w * h, A = perceive(toPlanes(rgbaA, n), w, h, ppd), B = perceive(toPlanes(rgbaB, n), w, h, ppd), d = [], p = [0, 0, 0], q = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      if (rgbaA[4 * i + 3] === 0) continue;
      labAt(A, i, p); labAt(B, i, q);
      d.push(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
    }
    d.sort((x, y) => x - y);
    const sum = d.reduce((x, y) => x + y, 0);
    return { mean: d.length ? sum / d.length : 0, p95: d.length ? d[Math.floor(0.95 * (d.length - 1))] : 0, max: d.length ? d[d.length - 1] : 0 };
  }

  gf.scielab = { KERNELS, blur, toPlanes, perceive, difference };
})();
