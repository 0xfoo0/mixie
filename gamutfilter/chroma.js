// "Chromatic matching" (PLAN.md F19): a port of the independent implementation in dev_example/gamutfilter.html (createGamutFilter; its write-up is idea1.md),
// which keeps the CHROMATIC DIFFERENCES between the picture's colours when the paints cannot make them.
//
// Mixing model (a deliberate change from the Kubelka-Munk of the other entries, PLAN.md F19.1): paints mix LINEARLY in encoded sRGB, so the gamut of the
// three primaries + white + (optionally) black is the CONVEX HULL of five RGB points. Every output colour is the exact projection of something onto that hull
// (up to rounding to bytes), so it is a convex mixture of the paints by construction. No table, no spectra, no scatter: any RGB colour works as a paint.
//
// Pipeline (all colour maths on encoded sRGB bytes, in the "opponent" basis Y = (r + 2g + b) / 4, O = (r - g) / 2, G = (r / 4 + 3g / 4 - b) / 2):
//   1. histogram of the picture on a 5-bit grid
//   2. weighted k-means of the bins in YCoCg (`clusters` representative colours)
//   3. which clusters touch (multi-scale neighbour counts)
//   4. the clusters' placements q_i in the hull are optimised: minimise  sum m_i |q_i - c_i|^2  (fidelity, m = sqrt(area))
//        + strength * sum w_ij |d|^2  (the chromatic gap between two clusters: d = the difference of their displacements, restricted to the two chroma channels;
//        w_ij = (0.65 global + 0.35 near) (gap / 60)^2); projected gradient, every iterate inside the hull
//        + one option that is NOT in the original (PLAN.md F22): a HUE CAP (a cluster's chroma direction may not turn more than a set angle from its original: a
//          convex wedge around the grey axis, intersected with the hull EXACTLY: the intersection is a small polytope whose vertices are computed, and the same
//          exact projector is used on it). Off (90 degrees or more) = the original, byte for byte
//   5. the displacement of each cluster is spread over colour space (a 33^3 lattice, inverse-fourth-power weights) and added to every pixel's nearest mix.
// The code follows the original closely on purpose (same constants), so that the two give the same pixels; a test pins that. Pure compute, no DOM.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});

  const yCoCg = (r, g, b) => [(r + 2 * g + b) / 4, (r - b) / 2, (2 * g - r - b) / 4];
  const opponentOfYCoCg = (y, co, cg) => [y, 0.5 * co - cg, 0.625 * co + 0.75 * cg]; // change of basis after clustering: yellow-blue weighted apart from red-green
  const toOpponent = (r, g, b) => [(r + 2 * g + b) / 4, (r - g) / 2, (0.25 * r + 0.75 * g - b) / 2];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const dist2 = (x, y, z, p) => (x - p[0]) ** 2 + (y - p[1]) ** 2 + (z - p[2]) ** 2;

  // Exact Euclidean projection (opponent basis) onto the convex hull of `points`: inside -> unchanged; else the nearest point of a face (barycentric test) or edge.
  function projector(points) {
    const edges = [], faces = [];
    let solid = false;
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      for (let j = 0; j < i; j++) {
        const u = sub(points[j], a), uu = dot(u, u);
        if (!uu) continue;
        edges.push({ a, u, inv: 1 / uu });
        for (let k = 0; k < j; k++) {
          const v = sub(points[k], a), n = cross(u, v), nn = dot(n, n);
          if (nn < 1e-12) continue;
          const sides = points.map((p) => dot(n, sub(p, a)));
          const pos = Math.max(...sides) > 1e-8, neg = Math.min(...sides) < -1e-8;
          if (pos && neg) continue; // not a face of the hull
          if (pos || neg) solid = true;
          if (pos) for (let c = 0; c < 3; c++) n[c] *= -1; // outward
          faces.push({ a, u, v, n, uu, uv: dot(u, v), vv: dot(v, v), inv: 1 / nn });
        }
      }
    }
    return function project(x, y, z, out) {
      out = out || [0, 0, 0];
      let best = Infinity, inside = solid;
      for (let i = 0; i < faces.length; i++) {
        const { a, u, v, n, uu, uv, vv, inv } = faces[i];
        const dx = x - a[0], dy = y - a[1], dz = z - a[2], h = dx * n[0] + dy * n[1] + dz * n[2];
        if (solid && h <= 0) continue;
        inside = false;
        const d = h * h * inv;
        if (d >= best) continue;
        const du = dx * u[0] + dy * u[1] + dz * u[2], dv = dx * v[0] + dy * v[1] + dz * v[2];
        const s = (du * vv - dv * uv) * inv, t = (dv * uu - du * uv) * inv;
        if (s >= 0 && t >= 0 && s + t <= 1) { best = d; out[0] = x - h * inv * n[0]; out[1] = y - h * inv * n[1]; out[2] = z - h * inv * n[2]; }
      }
      if (inside || !edges.length) {
        out[0] = inside ? x : points[0][0]; out[1] = inside ? y : points[0][1]; out[2] = inside ? z : points[0][2];
        return out;
      }
      for (let i = 0; i < edges.length; i++) {
        const { a, u, inv } = edges[i];
        const t = clamp(((x - a[0]) * u[0] + (y - a[1]) * u[1] + (z - a[2]) * u[2]) * inv, 0, 1);
        const X = a[0] + t * u[0], Y = a[1] + t * u[1], Z = a[2] + t * u[2], d = (X - x) ** 2 + (Y - y) ** 2 + (Z - z) ** 2;
        if (d < best) { best = d; out[0] = X; out[1] = Y; out[2] = Z; }
      }
      return out;
    };
  }

  const key = (d, i) => ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3); // a 5-bit histogram bounds the cost of k-means, not the output precision

  function analyse(img) {
    const d = img.data, bins = new Array(32768), list = [];
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3] / 255;
      if (!a) continue;
      const id = key(d, i);
      let b = bins[id];
      if (!b) { b = bins[id] = { p: [0, 0, 0], mass: 0, id: -1 }; list.push(b); }
      b.mass += a;
      b.p[0] += a * d[i]; b.p[1] += a * d[i + 1]; b.p[2] += a * d[i + 2];
    }
    for (const b of list) b.p = yCoCg(b.p[0] / b.mass, b.p[1] / b.mass, b.p[2] / b.mass);
    return { list, bins };
  }

  function cluster(list, k) {
    const centres = [];
    while (centres.length < k) { // deterministic start: separated colours that have visible area
      let pick, score = 0;
      for (const b of list) {
        const last = centres[centres.length - 1];
        b.near = last ? Math.min(b.near, dist2(b.p[0], b.p[1], b.p[2], last)) : Infinity;
        const s = last ? Math.sqrt(b.mass) * b.near : b.mass;
        if (s > score) { score = s; pick = b; }
      }
      if (!pick) break;
      centres.push(pick.p.slice());
    }
    let sums;
    for (let pass = 0; pass < 18; pass++) {
      sums = centres.map(() => [0, 0, 0, 0]);
      let changed = false;
      for (const b of list) {
        let nearest = Infinity, id = 0;
        const [x, y, z] = b.p;
        for (let i = 0; i < centres.length; i++) { const dd = dist2(x, y, z, centres[i]); if (dd < nearest) { nearest = dd; id = i; } }
        if (id !== b.id) changed = true;
        b.id = id;
        const s = sums[id];
        s[0] += x * b.mass; s[1] += y * b.mass; s[2] += z * b.mass; s[3] += b.mass;
      }
      for (let i = 0; i < centres.length; i++) if (sums[i][3]) for (let c = 0; c < 3; c++) centres[i][c] = sums[i][c] / sums[i][3];
      if (!changed) break;
    }
    return { centres, area: sums.map((s) => s[3]) };
  }

  // how often two clusters meet, at three scales (a narrow border must not keep a panel from interacting with the background)
  function proximity(img, bins, k) {
    const d = img.data, w = img.width, h = img.height, counts = new Float64Array(k * k);
    const stride = Math.max(1, Math.floor(Math.sqrt((w * h) / 60000))), steps = new Set([1, Math.ceil(Math.min(w, h) / 32), Math.ceil(Math.min(w, h) / 6)]);
    function add(i, j) {
      if (!d[j + 3]) return;
      const a = bins[key(d, i)].id, b = bins[key(d, j)].id;
      if (a === b) return;
      const wt = Math.min(d[i + 3], d[j + 3]) / 255;
      counts[a * k + b] += wt; counts[b * k + a] += wt;
    }
    for (let y = 0; y < h; y += stride) for (let x = 0; x < w; x += stride) {
      const i = 4 * (y * w + x);
      if (!d[i + 3]) continue;
      for (const step of steps) { if (x + step < w) add(i, i + 4 * step); if (y + step < h) add(i, i + 4 * step * w); }
    }
    return counts;
  }

  // The hue cap: the part of the hull whose chroma (O, G) lies within `cap` radians (< pi/2) of the direction (ux, uy), luma free. That wedge is two half-spaces through
  // the grey axis, so hull INTERSECT wedge is a convex polytope; its vertices are (a) the paints inside the wedge, (b) the points where a segment between two paints
  // crosses a bounding plane, (c) the points where the grey axis meets a triangle of paints. The nearest point of the polytope is then the ordinary hull
  // projection of those vertices: exact, no iteration, and the result is inside the hull and inside the wedge (to rounding). Returns project(x, y, z, out).
  function cappedProjector(points, ux, uy, cap) {
    const ph = Math.atan2(uy, ux), a1 = ph - cap + Math.PI / 2, a2 = ph + cap - Math.PI / 2;
    const n = [[Math.cos(a1), Math.sin(a1)], [Math.cos(a2), Math.sin(a2)]]; // v . n >= 0 for both: inside the wedge
    const side = (p, k) => p[1] * n[k][0] + p[2] * n[k][1];
    const inside = (p) => side(p, 0) >= -1e-9 && side(p, 1) >= -1e-9;
    const V = points.filter(inside).map((p) => p.slice());
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) for (let k = 0; k < 2; k++) {
      const a = side(points[i], k), b = side(points[j], k);
      if (a * b < 0) { const t = a / (a - b), q = [0, 1, 2].map((c) => points[i][c] + t * (points[j][c] - points[i][c])); if (inside(q)) V.push(q); }
    }
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) for (let k = j + 1; k < points.length; k++) {
      const A = points[i], u = sub(points[j], A), v = sub(points[k], A), nn = cross(u, v);
      if (Math.abs(nn[0]) < 1e-9) continue; // a plane parallel to the grey axis never meets it
      const y = A[0] + (nn[1] * A[1] + nn[2] * A[2]) / nn[0], d = [y - A[0], -A[1], -A[2]]; // the grey-axis point (y, 0, 0) on the plane of the triangle
      const uu = dot(u, u), uv = dot(u, v), vv = dot(v, v), du = dot(d, u), dv = dot(d, v), den = uu * vv - uv * uv;
      if (den < 1e-12) continue;
      const s = (du * vv - dv * uv) / den, t = (dv * uu - du * uv) / den;
      if (s >= -1e-9 && t >= -1e-9 && s + t <= 1 + 1e-9) V.push([y, 0, 0]);
    }
    return V.length ? projector(V) : projector(points); // an empty intersection cannot happen while the grey axis meets the hull; then the cap is simply not applied
  }

  // hueCap: radians, or null for no cap; points: the hull's points (for the capped projectors)
  function optimise(centres, area, counts, project, strength, hueCap, points) {
    const capMin = 4; // clusters with less chroma than this (opponent units) have no hue to keep
    const k = centres.length, m = area.map((x) => Math.sqrt(x));
    const total = m.reduce((a, b) => a + b, 0), local = counts.reduce((a, b) => a + b, 0);
    const edges = [], degree = new Float64Array(k);
    for (let i = 0; i < k; i++) for (let j = 0; j < i; j++) {
      const a = centres[i][1] - centres[j][1], b = centres[i][2] - centres[j][2], delta = Math.hypot(a, b);
      if (!delta) continue;
      const global = (m[i] * m[j]) / total, near = local ? (counts[i * k + j] * total) / local : global;
      const weight = strength * (0.65 * global + 0.35 * near) * (delta / 60) ** 2;
      degree[i] += weight; degree[j] += weight;
      edges.push({ i, j, weight });
    }
    const base = centres.map((p) => project(p[0], p[1], p[2])), q = base.map((p) => p.slice());
    const capped = centres.map((c) => { const n = Math.hypot(c[1], c[2]); return hueCap && n >= capMin ? cappedProjector(points, c[1] / n, c[2] / n, hueCap) : null; });
    const grad = q.map(() => [0, 0, 0]);
    let passes = 0;
    for (let pass = 0; pass < 240; pass++) {
      passes++;
      for (let i = 0; i < k; i++) for (let c = 0; c < 3; c++) grad[i][c] = m[i] * (q[i][c] - centres[i][c]);
      for (const { i, j, weight } of edges) {
        const a = weight * (q[i][1] - centres[i][1] - (q[j][1] - centres[j][1])), b = weight * (q[i][2] - centres[i][2] - (q[j][2] - centres[j][2]));
        grad[i][1] += a; grad[j][1] -= a; grad[i][2] += b; grad[j][2] -= b;
      }
      let maxMove = 0;
      for (let i = 0; i < k; i++) {
        if (!m[i]) continue;
        const step = 1 / (m[i] + 2 * degree[i]), p = q[i], g = grad[i];
        const tx = p[0] - step * g[0], ty = p[1] - step * g[1], tz = p[2] - step * g[2];
        const next = capped[i] ? capped[i](tx, ty, tz) : project(tx, ty, tz);
        maxMove = Math.max(maxMove, dist2(next[0], next[1], next[2], p)); q[i] = next;
      }
      if (maxMove < 1e-8) break;
    }
    return { offsets: q.map((p, i) => sub(p, base[i])), passes };
  }

  // the clusters' offsets, spread over colour space on a 33^3 lattice and read back by trilinear interpolation
  function corrections(centres, offsets) {
    const size = 33, grid = new Float32Array(size ** 3 * 3);
    for (let r = 0, f = 0; r < size; r++) for (let g = 0; g < size; g++) for (let b = 0; b < size; b++, f += 3) {
      const [x, y, z] = yCoCg(r * 8, g * 8, b * 8);
      let sum = 0, u = 0, v = 0, w = 0;
      for (let j = 0; j < centres.length; j++) {
        const weight = 1 / (1 + dist2(x, y, z, centres[j])) ** 2;
        sum += weight; u += weight * offsets[j][0]; v += weight * offsets[j][1]; w += weight * offsets[j][2];
      }
      grid[f] = u / sum; grid[f + 1] = v / sum; grid[f + 2] = w / sum;
    }
    const R = 3 * size * size, G = 3 * size;
    return function apply(r, g, b, p) {
      const idx = (r >> 3) * R + (g >> 3) * G + 3 * (b >> 3), a = (r & 7) / 8, t = (g & 7) / 8, v = (b & 7) / 8;
      for (let c = 0; c < 3; c++) {
        const i = idx + c, j = i + R;
        p[c] += (1 - a) * ((1 - t) * ((1 - v) * grid[i] + v * grid[i + 3]) + t * ((1 - v) * grid[i + G] + v * grid[i + G + 3])) +
          a * ((1 - t) * ((1 - v) * grid[j] + v * grid[j + 3]) + t * ((1 - v) * grid[j + G] + v * grid[j + G + 3]));
      }
    };
  }

  // paints: { primaries: [[r,g,b] x3], white: [r,g,b], black: [r,g,b] | null }. opts: chromaStrength (0-10), chromaClusters (1-64), chromaHueCap (degrees; 90 or more = no cap).
  // Returns everything the pixel pass needs: { project, correct, used, points, ... }.
  function fit(img, paints, opts) {
    const o = Object.assign({}, gf.config, opts || {}), strength = o.chromaStrength, clusters = o.chromaClusters, hueCapDeg = o.chromaHueCap;
    const rgbs = paints.primaries.concat([paints.white], paints.black ? [paints.black] : []);
    for (const c of rgbs) if (c.length !== 3 || c.some((v) => !Number.isFinite(v) || v < 0 || v > 255)) throw new Error('Expected three RGB primaries, a white and an optional black, with channels in [0, 255]');
    if (!Number.isFinite(strength) || strength < 0 || !Number.isInteger(clusters) || clusters < 1 || clusters > 64) throw new Error('Check the strength and the number of clusters');
    if (!Number.isFinite(hueCapDeg) || hueCapDeg <= 0 || hueCapDeg > 180) throw new Error('Check the hue cap (degrees above 0; 90 or more means no cap)');
    const hueCap = hueCapDeg < 90 ? (hueCapDeg * Math.PI) / 180 : null;
    const points = rgbs.map((c) => toOpponent(c[0], c[1], c[2])), project = projector(points);
    const t0 = gf.util.now();
    const an = strength ? analyse(img) : { list: [] };
    let correct = null, used = 0, passes = 0, offsets = null, centres = null;
    if (strength && an.list && an.list.length > 1) {
      const cl = cluster(an.list, clusters);
      used = cl.centres.length;
      const counts = proximity(img, an.bins, used);
      centres = cl.centres.map((p) => opponentOfYCoCg(p[0], p[1], p[2]));
      const opt = optimise(centres, cl.area, counts, project, strength, hueCap, points);
      offsets = opt.offsets; passes = opt.passes;
      correct = corrections(cl.centres, offsets); // the lattice lives in the picture's own (YCoCg) colour space
    }
    return { project, correct, used, points, centres, offsets, passes, strength, clusters, hueCap: hueCapDeg, ms: gf.util.now() - t0 };
  }

  const CHUNK = 16384;
  // The pixel pass, in slices (as apply.createRunner): nearest mix of the pixel, plus the lattice correction, projected again; alpha kept,
  // transparent pixels copied. Statistics as the other runner: the Oklab distance from the ORIGINAL pixel to the output byte colour.
  function createRenderer(img, f, opts) {
    const o = Object.assign({}, gf.config, opts || {}), differDE = o.differDE, src = img.data, n = img.width * img.height, dst = new Uint8ClampedArray(src.length);
    const p = [0, 0, 0], l0 = [0, 0, 0], l1 = [0, 0, 0], project = f.project, correct = f.correct;
    let pos = 0, counted = 0, sum = 0, max = 0, differ = 0, pr = -1, pg = -1, pb = -1, or = -1, og = -1, ob = -1; // the Oklab of the last input / output colour is reused for runs of equal pixels
    function step(budgetMs) {
      const t0 = gf.util.now();
      while (pos < n) {
        const end = Math.min(n, pos + CHUNK);
        for (; pos < end; pos++) {
          const i = pos * 4, r = src[i], g = src[i + 1], b = src[i + 2], a = src[i + 3];
          dst[i + 3] = a;
          if (!a) { dst[i] = r; dst[i + 1] = g; dst[i + 2] = b; continue; }
          project((r + 2 * g + b) / 4, (r - g) / 2, (0.25 * r + 0.75 * g - b) / 2, p);
          if (correct) { correct(r, g, b, p); project(p[0], p[1], p[2], p); }
          dst[i] = p[0] + 1.375 * p[1] + 0.5 * p[2]; dst[i + 1] = p[0] - 0.625 * p[1] + 0.5 * p[2]; dst[i + 2] = p[0] - 0.125 * p[1] - 1.5 * p[2];
          if (r !== pr || g !== pg || b !== pb) { gf.apply.srgbToOklab(r, g, b, l0); pr = r; pg = g; pb = b; }
          if (dst[i] !== or || dst[i + 1] !== og || dst[i + 2] !== ob) { gf.apply.srgbToOklab(dst[i], dst[i + 1], dst[i + 2], l1); or = dst[i]; og = dst[i + 1]; ob = dst[i + 2]; }
          const dl = l0[0] - l1[0], da = l0[1] - l1[1], db = l0[2] - l1[2], d = Math.sqrt(dl * dl + da * da + db * db);
          counted++; sum += d; if (d > max) max = d; if (d > differDE) differ++;
        }
        if (gf.util.now() - t0 >= budgetMs) break;
      }
      return pos >= n;
    }
    return { step, data: dst, progress: () => (n ? pos / n : 1), stats: () => ({ pixels: counted, meanError: counted ? sum / counted : 0, maxError: max, differ, differShare: counted ? differ / counted : 0, differDE }) };
  }

  function describe(f) {
    if (!f.strength) return 'Chromatic matching at strength 0: each pixel is moved to the nearest colour the paints can mix (linear mixing in sRGB).';
    if (!f.used) return 'Chromatic matching: the picture has a single colour, nothing to balance.';
    return 'Chromatic matching: ' + f.used + ' colour clusters at strength ' + f.strength + (f.hueCap < 90 ? ', hue shift capped at ' + f.hueCap + ' degrees' : '') + '; paints mixed linearly in sRGB, so every output colour is a mixture of the primaries, white' + (f.points.length > 4 ? ' and black.' : '.');
  }

  gf.chroma = { cappedProjector, projector, analyse, cluster, proximity, optimise, corrections, fit, createRenderer, describe, toOpponent };
})();
