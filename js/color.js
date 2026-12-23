// Color conversions: hex, sRGB <-> HSB, linear sRGB, XYZ, Oklab/Oklch. No dependencies.
// RGB arrays are [r, g, b] in 0-255 (floats allowed) unless a name says "lin" (0-1 linear light).
(function () {
  var PM = (window.PM = window.PM || {});

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  function hexToRgb(hex) {
    var h = String(hex).trim().replace(/^#/, '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(function (v) {
      var s = Math.round(clamp(v, 0, 255)).toString(16);
      return s.length < 2 ? '0' + s : s;
    }).join('').toUpperCase();
  }

  // h 0-360, s 0-100, v 0-100
  function rgbToHsb(rgb) {
    var r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, h = 0;
    if (d > 0) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return [h, max === 0 ? 0 : (d / max) * 100, max * 100];
  }
  function hsbToRgb(hsb) {
    var h = ((hsb[0] % 360) + 360) % 360, s = hsb[1] / 100, v = hsb[2] / 100;
    var c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c, r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; } else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; } else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
  }

  function srgbToLin(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  function linToSrgb(v) { return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055); }

  // linear sRGB <-> Oklab (Bjorn Ottosson's matrices, applied directly to linear sRGB)
  function linToOklab(r, g, b) {
    var l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    var m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    var s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ];
  }
  function oklabToLin(L, a, b) {
    var l = L + 0.3963377774 * a + 0.2158037573 * b;
    var m = L - 0.1055613458 * a - 0.0638541728 * b;
    var s = L - 0.0894841775 * a - 1.2914855480 * b;
    l = l * l * l; m = m * m * m; s = s * s * s;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    ];
  }

  function rgbToOklab(rgb) { return linToOklab(srgbToLin(rgb[0]), srgbToLin(rgb[1]), srgbToLin(rgb[2])); }

  var GAMUT_EPS = 1e-6;
  function inGamut(lin) {
    return lin[0] >= -GAMUT_EPS && lin[0] <= 1 + GAMUT_EPS && lin[1] >= -GAMUT_EPS && lin[1] <= 1 + GAMUT_EPS &&
      lin[2] >= -GAMUT_EPS && lin[2] <= 1 + GAMUT_EPS;
  }
  // Oklab -> displayable sRGB. If out of gamut, reduce chroma at constant lightness and hue
  // (binary search) instead of clipping channels, which would shift hue.
  // Returns { rgb: [0-255], lab: [L,a,b] of what is actually displayed }.
  function oklabToDisplay(L, a, b) {
    var lin = oklabToLin(L, a, b);
    if (!inGamut(lin)) {
      if (L <= 0) { lin = [0, 0, 0]; a = 0; b = 0; L = 0; }
      else if (L >= 1) { lin = [1, 1, 1]; a = 0; b = 0; L = 1; }
      else {
        var lo = 0, hi = 1;
        for (var i = 0; i < 18; i++) {
          var mid = (lo + hi) / 2;
          if (inGamut(oklabToLin(L, a * mid, b * mid))) lo = mid; else hi = mid;
        }
        a *= lo; b *= lo;
        lin = oklabToLin(L, a, b);
      }
    }
    var out = [0, 0, 0];
    for (var k = 0; k < 3; k++) out[k] = linToSrgb(clamp(lin[k], 0, 1));
    return { rgb: out, lab: [L, a, b] };
  }

  function labToLch(lab) {
    var c = Math.sqrt(lab[1] * lab[1] + lab[2] * lab[2]), h = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI;
    return [lab[0], c, h < 0 ? h + 360 : h];
  }
  function lchToLab(lch) {
    var h = (lch[2] * Math.PI) / 180;
    return [lch[0], lch[1] * Math.cos(h), lch[1] * Math.sin(h)];
  }
  function labDist(p, q) {
    var dl = p[0] - q[0], da = p[1] - q[1], db = p[2] - q[2];
    return Math.sqrt(dl * dl + da * da + db * db);
  }

  PM.color = {
    clamp: clamp, hexToRgb: hexToRgb, rgbToHex: rgbToHex, rgbToHsb: rgbToHsb, hsbToRgb: hsbToRgb,
    srgbToLin: srgbToLin, linToSrgb: linToSrgb, linToOklab: linToOklab, oklabToLin: oklabToLin,
    rgbToOklab: rgbToOklab, oklabToDisplay: oklabToDisplay, labToLch: labToLch, lchToLab: lchToLab,
    labDist: labDist,
  };
})();
