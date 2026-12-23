// Kubelka-Munk (single-constant) paint mixing on a 38-band spectrum.
// A "mixer" is built once per set of paints (here: red, yellow, blue, white, black) and then
// evaluated for many weight vectors. K/S tables come from js/spectra.js (generated).
//
//   ks[b] = sum_i  w_i * scatter_i * KS_i[b]  /  sum_i w_i * scatter_i
//   R[b]  = 1 + ks - sqrt(ks^2 + 2 ks)                      (inverse Kubelka-Munk)
//   XYZ   = CMFxD65 . R ;  linear sRGB = M . XYZ ;  -> Oklab (chroma-reduced if out of gamut)
(function () {
  var PM = (window.PM = window.PM || {});
  var S = PM.SPECTRA, C = PM.color, N = S.bands;
  var cmfX = Float64Array.from(S.CMF[0]), cmfY = Float64Array.from(S.CMF[1]), cmfZ = Float64Array.from(S.CMF[2]);

  var byId = {};
  PM.PAINTS.forEach(function (p) { byId[p.id] = p; });
  PM.paintById = byId;

  // Coarse 13-band version (groups of 3 bands: sample the middle band, sum the CMF weights) used only
  // for screening/ranking candidates; ~3x cheaper than the full 38 bands.
  var LB = 13, liteIdx = [], liteX = new Float64Array(LB), liteY = new Float64Array(LB), liteZ = new Float64Array(LB);
  (function () {
    for (var g = 0; g < LB; g++) {
      var lo = g * 3, hi = Math.min(lo + 2, N - 1);
      liteIdx.push(Math.min(lo + 1, N - 1));
      for (var b = lo; b <= hi; b++) { liteX[g] += cmfX[b]; liteY[g] += cmfY[b]; liteZ[g] += cmfZ[b]; }
    }
  })();
  function makeLite(tks) {
    return tks.map(function (arr) {
      var o = new Float64Array(LB);
      for (var g = 0; g < LB; g++) o[g] = arr[liteIdx[g]];
      return o;
    });
  }

  var mixerCache = {};
  // paints: array of paint objects (any length). Cached by id list.
  function makeMixer(paints) {
    var key = paints.map(function (p) { return p.id + ':' + p.scatter; }).join('|');
    if (mixerCache[key]) return mixerCache[key];
    var n = paints.length;
    var tks = [], t = new Float64Array(n);
    for (var i = 0; i < n; i++) {
      var ks = S.KS[paints[i].id];
      if (!ks) throw new Error('no spectrum for ' + paints[i].id + ' - run tools/build-spectra.js');
      var arr = new Float64Array(N);
      for (var b = 0; b < N; b++) arr[b] = ks[b] * paints[i].scatter;
      tks.push(arr); t[i] = paints[i].scatter;
    }
    var mixer = { key: key, paints: paints, n: n, tks: tks, t: t, lite: n === 5 ? makeLite(tks) : null };
    mixerCache[key] = mixer;
    return mixer;
  }

  // Oklab of the mix of `w` (nonnegative weights, any scale). Writes into `out` ([L,a,b]) and returns it.
  function mixLab(mixer, w, out) {
    var n = mixer.n, tks = mixer.tks, t = mixer.t, den = 0, i, b, ks, R;
    for (i = 0; i < n; i++) den += w[i] * t[i];
    var X = 0, Y = 0, Z = 0;
    if (n === 5) { // the game's case; unrolled because the solver calls this ~10^5 times per solve
      var a0 = tks[0], a1 = tks[1], a2 = tks[2], a3 = tks[3], a4 = tks[4];
      var k0 = w[0] / den, k1 = w[1] / den, k2 = w[2] / den, k3 = w[3] / den, k4 = w[4] / den;
      for (b = 0; b < N; b++) {
        ks = k0 * a0[b] + k1 * a1[b] + k2 * a2[b] + k3 * a3[b] + k4 * a4[b];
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
    var r = 3.2409699419 * X - 1.5373831776 * Y - 0.4986107603 * Z;
    var g = -0.9692436363 * X + 1.8759675015 * Y + 0.0415550574 * Z;
    var bl = 0.0556300797 * X - 0.2039769589 * Y + 1.0569715143 * Z;
    var lab = C.linToOklab(r, g, bl);
    if (r < -1e-6 || r > 1 + 1e-6 || g < -1e-6 || g > 1 + 1e-6 || bl < -1e-6 || bl > 1 + 1e-6) {
      lab = C.oklabToDisplay(lab[0], lab[1], lab[2]).lab;
    }
    out[0] = lab[0]; out[1] = lab[1]; out[2] = lab[2];
    return out;
  }

  // Same as mixLab but on the coarse bands; only for 5-paint mixers. Less accurate: use for ranking only.
  function mixLabLite(mixer, w, out) {
    var tks = mixer.lite, t = mixer.t;
    var den = w[0] * t[0] + w[1] * t[1] + w[2] * t[2] + w[3] * t[3] + w[4] * t[4];
    var a0 = tks[0], a1 = tks[1], a2 = tks[2], a3 = tks[3], a4 = tks[4];
    var k0 = w[0] / den, k1 = w[1] / den, k2 = w[2] / den, k3 = w[3] / den, k4 = w[4] / den;
    var X = 0, Y = 0, Z = 0;
    for (var b = 0; b < LB; b++) {
      var ks = k0 * a0[b] + k1 * a1[b] + k2 * a2[b] + k3 * a3[b] + k4 * a4[b];
      var R = 1 + ks - Math.sqrt(ks * ks + 2 * ks);
      X += liteX[b] * R; Y += liteY[b] * R; Z += liteZ[b] * R;
    }
    var r = 3.2409699419 * X - 1.5373831776 * Y - 0.4986107603 * Z;
    var g = -0.9692436363 * X + 1.8759675015 * Y + 0.0415550574 * Z;
    var bl = 0.0556300797 * X - 0.2039769589 * Y + 1.0569715143 * Z;
    var lab = C.linToOklab(r < 0 ? 0 : r > 1 ? 1 : r, g < 0 ? 0 : g > 1 ? 1 : g, bl < 0 ? 0 : bl > 1 ? 1 : bl); // clip: ranking only
    out[0] = lab[0]; out[1] = lab[1]; out[2] = lab[2];
    return out;
  }

  // Convenience for UI/tests: displayable result of a mix.
  // returns { rgb: [0-255 floats], hex, lab }
  function mixDisplay(mixer, w) {
    var lab = mixLab(mixer, w, [0, 0, 0]);
    var d = C.oklabToDisplay(lab[0], lab[1], lab[2]);
    return { rgb: d.rgb, hex: C.rgbToHex(d.rgb), lab: d.lab };
  }

  PM.mix = { makeMixer: makeMixer, mixLab: mixLab, mixLabLite: mixLabLite, mixDisplay: mixDisplay };
})();
