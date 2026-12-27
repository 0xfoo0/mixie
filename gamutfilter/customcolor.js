// Colours that are not in presets.js (picked by dragging on the wheel): a custom pick is { hex, h?, s?, v? } (h, s, v = the exact hue, saturation and
// brightness it was dragged to; only hex matters for mixing). paint(pick) makes the paint the mixer needs: a spectrum (PM.gf.spectrum) and a scatter
// (PM.gf.scatter), both computed here in the browser. A custom colour that equals a preset's hex IS that preset (its shipped spectrum and fitted scatter).
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const C = PM.color;

  // normalised hex '#RRGGBB' of a pick, or null
  function hexOf(pick) {
    const rgb = pick && typeof pick.hex === 'string' ? C.hexToRgb(pick.hex) : null;
    return rgb ? C.rgbToHex(rgb) : null;
  }
  const nameOf = (hex, label) => (label || 'Custom') + ' (' + C.hexToRgb(hex).join(', ') + ')';

  // opts: { role ('' by default, 'black' for the black paint), label ('Custom'), pool (the partners of the scatter calibration, see PM.gf.scatter) }.
  // Resolves to { name, hex, scatter, role, custom: true, residual }
  async function paint(pick, opts) {
    const hex = hexOf(pick);
    if (!hex) throw new Error('This custom colour is not a valid RGB value.');
    await gf.util.yieldNow(); // the calibration takes about 0.1 s: let the page draw first
    const o = opts || {}, cal = gf.scatter.calibrate(hex, o.pool ? { pool: o.pool } : undefined);
    return { name: nameOf(hex, o.label), hex, scatter: cal.scatter, role: o.role || '', custom: true, residual: cal.residual };
  }

  gf.customcolor = { hexOf, nameOf, paint };
})();
