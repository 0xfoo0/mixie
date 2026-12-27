// A spectrum for any colour, without Spectral.js: the reflectance is modelled as a sigmoid of a quadratic in wavelength (three numbers, the shape
// Jakob & Hanika use for smooth reflectances), R(l) = s(c0 l^2 + c1 l + c2) with s(x) = 1/2 + x / (2 sqrt(1 + x^2)), and the three numbers are found
// by a Levenberg-Marquardt fit so that the reflectance, seen under the same CMF x D65 table the mixer uses (PM.SPECTRA.CMF), gives exactly the
// wanted colour. About 0.05 ms per colour; the fit reproduces the colour to about 1e-6 in linear RGB. The result is the K/S table the mixer
// reads from PM.SPECTRA.KS[hex]. The shipped presets keep their Spectral.js spectra; this is for colours that are not in presets.js (PLAN.md F15).
// Same conventions as tools/spectra-lib.js: channels are lifted to at least 6 (8-bit units) first, K/S = (1-R)^2 / (2R) with R floored at 1e-6.
// Pure compute (no DOM).
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});

  const FLOOR = 6;
  const XYZ2RGB = [[3.2409699419, -1.5373831776, -0.4986107603], [-0.9692436363, 1.8759675015, 0.0415550574], [0.0556300797, -0.2039769589, 1.0569715143]];
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const sigmoid = (x) => 0.5 + x / (2 * Math.sqrt(1 + x * x));

  function solve3(A, b) { // Gaussian elimination with partial pivoting
    const m = A.map((row, i) => row.concat([b[i]]));
    for (let i = 0; i < 3; i++) {
      let p = i;
      for (let r = i + 1; r < 3; r++) if (Math.abs(m[r][i]) > Math.abs(m[p][i])) p = r;
      const t = m[i]; m[i] = m[p]; m[p] = t;
      for (let r = i + 1; r < 3; r++) { const f = m[r][i] / m[i][i]; for (let c = i; c < 4; c++) m[r][c] -= f * m[i][c]; }
    }
    const x = [0, 0, 0];
    for (let i = 2; i >= 0; i--) { let s = m[i][3]; for (let c = i + 1; c < 3; c++) s -= m[i][c] * x[c]; x[i] = s / m[i][i]; }
    return x;
  }

  // rgb: [r, g, b] 0-255. Returns { ks (K/S per band), R (reflectance), residual (linear RGB distance), iterations }.
  function fit(rgb) {
    const S = PM.SPECTRA, N = S.bands, CMF = S.CMF, target = rgb.map((v) => lin(Math.max(v, FLOOR)));
    const lam = new Float64Array(N);
    for (let i = 0; i < N; i++) lam[i] = (i / (N - 1)) * 2 - 1;
    const R = new Float64Array(N), out = [0, 0, 0];
    function render(c) { // reflectance and its colour (linear sRGB) for the coefficients c
      for (let b = 0; b < N; b++) R[b] = sigmoid(c[0] * lam[b] * lam[b] + c[1] * lam[b] + c[2]);
      let X = 0, Y = 0, Z = 0;
      for (let b = 0; b < N; b++) { X += CMF[0][b] * R[b]; Y += CMF[1][b] * R[b]; Z += CMF[2][b] * R[b]; }
      for (let k = 0; k < 3; k++) out[k] = XYZ2RGB[k][0] * X + XYZ2RGB[k][1] * Y + XYZ2RGB[k][2] * Z;
      return out;
    }
    const err = (c) => { const f = render(c); return Math.hypot(f[0] - target[0], f[1] - target[1], f[2] - target[2]); };
    let c = [0, 0, 0], e = err(c), damping = 1e-3, it = 0;
    for (; it < 300 && e > 1e-7; it++) {
      const f = render(c).slice(), J = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      for (let k = 0; k < 3; k++) { // numerical Jacobian
        const d = c.slice(), h = 1e-5 * Math.max(1, Math.abs(c[k]));
        d[k] += h;
        const g = render(d);
        for (let r = 0; r < 3; r++) J[r][k] = (g[r] - f[r]) / h;
      }
      const res = [target[0] - f[0], target[1] - f[1], target[2] - f[2]];
      const A = [0, 1, 2].map((i) => [0, 1, 2].map((j) => J[0][i] * J[0][j] + J[1][i] * J[1][j] + J[2][i] * J[2][j] + (i === j ? damping * (1 + J[0][i] * J[0][i] + J[1][i] * J[1][i] + J[2][i] * J[2][i]) : 0)));
      const gv = [0, 1, 2].map((i) => J[0][i] * res[0] + J[1][i] * res[1] + J[2][i] * res[2]);
      const step = solve3(A, gv), c2 = c.map((v, i) => v + step[i]), e2 = err(c2);
      if (e2 < e) { c = c2; e = e2; damping = Math.max(1e-12, damping / 3); } else damping *= 4;
      if (damping > 1e12) break;
    }
    render(c);
    const refl = Array.from(R, (r) => Math.max(r, 1e-6));
    return { ks: refl.map((r) => ((1 - r) * (1 - r)) / (2 * r)), R: refl, residual: e, iterations: it, coefficients: c };
  }

  // Makes sure PM.SPECTRA.KS has a table for this colour (hex '#RRGGBB', upper case, as PM.color.rgbToHex writes it); returns it.
  function register(hex) {
    const KS = PM.SPECTRA.KS;
    if (!KS[hex]) KS[hex] = fit(PM.color.hexToRgb(hex)).ks;
    return KS[hex];
  }

  gf.spectrum = { fit, register, FLOOR };
})();
