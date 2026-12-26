// The distance the filter minimises, as a coordinate map: a metric turns an Oklab colour into "search space" coordinates, and the
// table finds the nearest mixable colour by plain Euclidean distance in that space. Identity = plain Oklab distance (what the mixing
// tool uses). Anything that is a Euclidean distance after a coordinate map (weighting L or chroma, cylindrical Lch...) is one more
// entry in the registry and needs no other change. A rule that is not "nearest point" would be a different table strategy instead.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const registry = {};

  // metric = { name, toSpace(lab, out) -> out, identity?: true }   (identity lets the pixel loop skip the call)
  function register(m) {
    if (!m || typeof m.name !== 'string' || typeof m.toSpace !== 'function') throw new Error('a metric needs a name and toSpace(lab, out)');
    registry[m.name] = m;
    return m;
  }
  function get(name) {
    const m = registry[name];
    if (!m) throw new Error('unknown metric "' + name + '" (known: ' + Object.keys(registry).join(', ') + ')');
    return m;
  }

  // Box around the image of the whole sRGB cube in search space (the table must be able to index any pixel).
  function bounds(metric) {
    const C = PM.color, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], sp = [0, 0, 0];
    function see(r, g, b) {
      metric.toSpace(C.rgbToOklab([r, g, b]), sp);
      for (let a = 0; a < 3; a++) { if (sp[a] < min[a]) min[a] = sp[a]; if (sp[a] > max[a]) max[a] = sp[a]; }
    }
    const levels = [];
    for (let v = 0; v < 255; v += 15) levels.push(v);
    levels.push(255);
    for (const r of levels) for (const g of levels) for (const b of levels) see(r, g, b); // the extremes sit on the cube's surface
    for (let v = 0; v < 256; v++) { // all twelve edges at full resolution
      for (const x of [0, 255]) for (const y of [0, 255]) { see(v, x, y); see(x, v, y); see(x, y, v); }
    }
    return { min, max };
  }

  register({ name: 'oklab', identity: true, toSpace(lab, out) { out[0] = lab[0]; out[1] = lab[1]; out[2] = lab[2]; return out; } });

  gf.metrics = { register, get, names: () => Object.keys(registry), bounds };
})();
