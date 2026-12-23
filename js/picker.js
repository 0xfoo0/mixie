// Photoshop-style colour picker: SV square + hue strip + R/G/B, H/S/B and hex fields.
// Dragging / typing fires `onInput` listeners with the current 8-bit rgb on every change (live).
// Starting a quiz is the game's business (Start button); the picker never starts anything itself.
(function () {
  var PM = (window.PM = window.PM || {});
  var C = PM.color;
  var $ = function (id) { return document.getElementById(id); };

  var sv = $('sv'), svHandle = $('svHandle'), hue = $('hue'), hueHandle = $('hueHandle'), swatch = $('pickedSwatch');
  var fields = { r: $('fR'), g: $('fG'), b: $('fB'), h: $('fH'), s: $('fS'), v: $('fV'), hex: $('fHex') };

  var st = { h: 24, s: 70, v: 90 }; // source of truth (floats): hue 0-360, sat/brightness 0-100
  var listeners = [];

  function rgb8() { return C.hsbToRgb([st.h, st.s, st.v]).map(Math.round); }

  function render(except) {
    var rgb = rgb8();
    sv.style.backgroundColor = C.rgbToHex(C.hsbToRgb([st.h, 100, 100]));
    svHandle.style.left = st.s + '%';
    svHandle.style.top = 100 - st.v + '%';
    hueHandle.style.top = (st.h / 360) * 100 + '%';
    swatch.style.backgroundColor = C.rgbToHex(rgb);
    var vals = {
      r: rgb[0], g: rgb[1], b: rgb[2], h: Math.round(st.h) % 361, s: Math.round(st.s), v: Math.round(st.v), hex: C.rgbToHex(rgb),
    };
    for (var k in fields) if (k !== except) fields[k].value = vals[k];
  }

  function emit() {
    var rgb = rgb8();
    listeners.forEach(function (fn) { fn(rgb); });
  }
  function changed(except) { render(except); emit(); }

  // Take a new rgb. Hue/saturation are kept when they are undefined for the colour (grey / black),
  // so the handles don't jump around.
  function setFromRgb(rgb, except) {
    var hsb = C.rgbToHsb(rgb);
    if (hsb[1] > 0 && hsb[2] > 0) st.h = hsb[0];
    if (hsb[2] > 0) st.s = hsb[1];
    st.v = hsb[2];
    changed(except);
  }

  // ---- dragging ----
  function drag(el, fn) {
    el.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      fn(e);
      function move(ev) { fn(ev); }
      function up() {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
      }
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
  }
  drag(sv, function (e) {
    var r = sv.getBoundingClientRect();
    st.s = C.clamp(((e.clientX - r.left) / r.width) * 100, 0, 100);
    st.v = C.clamp(100 - ((e.clientY - r.top) / r.height) * 100, 0, 100);
    changed();
  });
  drag(hue, function (e) {
    var r = hue.getBoundingClientRect();
    st.h = C.clamp(((e.clientY - r.top) / r.height) * 360, 0, 360);
    changed();
  });

  // ---- fields ----
  function intIn(el, lo, hi) {
    if (el.value.trim() === '') return null;
    var v = Number(el.value);
    if (!isFinite(v)) return null;
    return Math.round(C.clamp(v, lo, hi));
  }
  ['r', 'g', 'b'].forEach(function (k, i) {
    fields[k].addEventListener('input', function () {
      var v = intIn(fields[k], 0, 255);
      if (v === null) return;
      var rgb = rgb8(); rgb[i] = v;
      setFromRgb(rgb, k);
    });
  });
  [['h', 360], ['s', 100], ['v', 100]].forEach(function (p) {
    var k = p[0];
    fields[k].addEventListener('input', function () {
      var v = intIn(fields[k], 0, p[1]);
      if (v === null) return;
      st[k] = v;
      changed(k);
    });
  });
  fields.hex.addEventListener('input', function () {
    var rgb = C.hexToRgb(fields.hex.value);
    if (rgb) setFromRgb(rgb, 'hex');
  });
  Object.keys(fields).forEach(function (k) { // normalise whatever was typed when leaving the field
    fields[k].addEventListener('blur', function () { render(); });
    fields[k].addEventListener('keydown', function (e) { if (e.key === 'Enter') render(); });
  });

  PM.picker = {
    getRgb: rgb8,
    setRgb: function (rgb) { setFromRgb(rgb.map(Math.round)); },
    onInput: function (fn) { listeners.push(fn); },
  };
  render();
})();
