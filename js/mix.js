// Kubelka-Munk paint mixing on a 38-band spectrum (two-constant KM with a wavelength-flat S per paint).
// A "mixer" is built once for a list of paints ({ hex, scatter }) and then evaluated for many weight vectors. K/S tables
// come from js/spectra.js (generated from presets.js), one per hex colour.
//
//   ks[b] = sum_i  w_i * scatter_i * (K/S)_i[b]  /  sum_i w_i * scatter_i
//   R[b]  = 1 + ks - sqrt(ks^2 + 2 ks)                      (inverse Kubelka-Munk)
//   XYZ   = CMFxD65 . R ;  linear sRGB = M . XYZ ;  -> Oklab (chroma-reduced if out of gamut)
(function () {
  var PM = (window.PM = window.PM || {});
  var S = PM.SPECTRA, C = PM.color, N = S.bands;
  var cmfX = Float64Array.from(S.CMF[0]), cmfY = Float64Array.from(S.CMF[1]), cmfZ = Float64Array.from(S.CMF[2]);

  // Coarse 13-band version (groups of 3 bands: sample the middle band, sum the CMF weights), used only for
  // screening candidates in the solver; ~3x cheaper than the full 38 bands.
  var LB = 13, liteIdx = [], liteX = new Float64Array(LB), liteY = new Float64Array(LB), liteZ = new Float64Array(LB);
  (function () {
    for (var g = 0; g < LB; g++) {
      var lo = g * 3, hi = Math.min(lo + 2, N - 1);
      liteIdx.push(Math.min(lo + 1, N - 1));
      for (var b = lo; b <= hi; b++) { liteX[g] += cmfX[b]; liteY[g] += cmfY[b]; liteZ[g] += cmfZ[b]; }
    }
  })();

  var mixerCache = {};
  function makeMixer(paints) {
    var key = paints.map(function (p) { return p.hex + ':' + p.scatter; }).join('|');
    if (mixerCache[key]) return mixerCache[key];
    var n = paints.length, tks = [], lite = [], t = new Float64Array(n);
    for (var i = 0; i < n; i++) {
      var ks = S.KS[paints[i].hex]; // spectra are keyed by the paint's normalised hex (#RRGGBB, upper case)
      if (!ks) throw new Error('no spectrum for ' + paints[i].hex + ' - run tools/build-spectra.js');
      var arr = new Float64Array(N), l = new Float64Array(LB);
      for (var b = 0; b < N; b++) arr[b] = ks[b] * paints[i].scatter;
      for (var g = 0; g < LB; g++) l[g] = arr[liteIdx[g]];
      tks.push(arr); lite.push(l); t[i] = paints[i].scatter;
    }
    var mixer = { key: key, paints: paints, n: n, tks: tks, lite: lite, t: t };
    mixerCache[key] = mixer;
    return mixer;
  }

  // XYZ -> Oklab (chroma-reduced into the sRGB gamut if needed unless `clip`, which only clamps: for ranking).
  function finish(X, Y, Z, out, clip) {
    var r = 3.2409699419 * X - 1.5373831776 * Y - 0.4986107603 * Z;
    var g = -0.9692436363 * X + 1.8759675015 * Y + 0.0415550574 * Z;
    var bl = 0.0556300797 * X - 0.2039769589 * Y + 1.0569715143 * Z;
    var lab;
    if (clip) {
      lab = C.linToOklab(r < 0 ? 0 : r > 1 ? 1 : r, g < 0 ? 0 : g > 1 ? 1 : g, bl < 0 ? 0 : bl > 1 ? 1 : bl);
    } else {
      lab = C.linToOklab(r, g, bl);
      if (r < -1e-6 || r > 1 + 1e-6 || g < -1e-6 || g > 1 + 1e-6 || bl < -1e-6 || bl > 1 + 1e-6) {
        lab = C.oklabToDisplay(lab[0], lab[1], lab[2]).lab;
      }
    }
    out[0] = lab[0]; out[1] = lab[1]; out[2] = lab[2];
    return out;
  }

  // Oklab of the mix of `w` (nonnegative weights, any scale; length = number of paints). Writes into `out`.
  function mixLab(mixer, w, out) {
    var n = mixer.n, tks = mixer.tks, t = mixer.t, den = 0, i, b, ks, R, X = 0, Y = 0, Z = 0;
    for (i = 0; i < n; i++) den += w[i] * t[i];
    if (n === 8) { // the page's case, unrolled: the solver calls this ~10^5 times per solve
      var a0 = tks[0], a1 = tks[1], a2 = tks[2], a3 = tks[3], a4 = tks[4], a5 = tks[5], a6 = tks[6], a7 = tks[7];
      var k0 = w[0] / den, k1 = w[1] / den, k2 = w[2] / den, k3 = w[3] / den, k4 = w[4] / den, k5 = w[5] / den, k6 = w[6] / den, k7 = w[7] / den;
      for (b = 0; b < N; b++) {
        ks = k0 * a0[b] + k1 * a1[b] + k2 * a2[b] + k3 * a3[b] + k4 * a4[b] + k5 * a5[b] + k6 * a6[b] + k7 * a7[b];
        R = 1 + ks - Math.sqrt(ks * ks + 2 * ks);
        X += cmfX[b] * R; Y += cmfY[b] * R; Z += cmfZ[b] * R;
      }
    } else {
      for (b = 0; b < N; b++) {
        ks = 0;
        for (i = 0; i < n; i++) ks += w[i] * tks[i][b];
        ks /= den;
        R = 1 + ks - Math.sqrt(ks * ks + 2 * ks);
        X += cmfX[b] * R; Y += cmfY[b] * R; Z += cmfZ[b] * R;
      }
    }
    return finish(X, Y, Z, out, false);
  }

  // Same on the coarse bands; less accurate: use for ranking only.
  function mixLabLite(mixer, w, out) {
    var n = mixer.n, tks = mixer.lite, t = mixer.t, den = 0, i, b, ks, R, X = 0, Y = 0, Z = 0;
    for (i = 0; i < n; i++) den += w[i] * t[i];
    if (n === 8) {
      var a0 = tks[0], a1 = tks[1], a2 = tks[2], a3 = tks[3], a4 = tks[4], a5 = tks[5], a6 = tks[6], a7 = tks[7];
      var k0 = w[0] / den, k1 = w[1] / den, k2 = w[2] / den, k3 = w[3] / den, k4 = w[4] / den, k5 = w[5] / den, k6 = w[6] / den, k7 = w[7] / den;
      for (b = 0; b < LB; b++) {
        ks = k0 * a0[b] + k1 * a1[b] + k2 * a2[b] + k3 * a3[b] + k4 * a4[b] + k5 * a5[b] + k6 * a6[b] + k7 * a7[b];
        R = 1 + ks - Math.sqrt(ks * ks + 2 * ks);
        X += liteX[b] * R; Y += liteY[b] * R; Z += liteZ[b] * R;
      }
    } else {
      for (b = 0; b < LB; b++) {
        ks = 0;
        for (i = 0; i < n; i++) ks += w[i] * tks[i][b];
        ks /= den;
        R = 1 + ks - Math.sqrt(ks * ks + 2 * ks);
        X += liteX[b] * R; Y += liteY[b] * R; Z += liteZ[b] * R;
      }
    }
    return finish(X, Y, Z, out, true);
  }

  // Convenience for UI/tests: displayable result of a mix -> { rgb: [0-255 floats], hex, lab }
  function mixDisplay(mixer, w) {
    var lab = mixLab(mixer, w, [0, 0, 0]);
    var d = C.oklabToDisplay(lab[0], lab[1], lab[2]);
    return { rgb: d.rgb, hex: C.rgbToHex(d.rgb), lab: d.lab };
  }

  PM.mix = { makeMixer: makeMixer, mixLab: mixLab, mixLabLite: mixLabLite, mixDisplay: mixDisplay };
})();
