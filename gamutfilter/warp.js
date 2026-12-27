// "compress": a smooth global warp of colour space into the gamut (PLAN.md F14), the image-dependent alternative to clipping each colour to its own
// nearest gamut colour. Clipping sends every out-of-gamut colour to its own boundary point, so distinct colours collapse and the colours next to them
// do not make room. Here the colours of the sRGB cube are the nodes of a 3D grid; each node gets a target position x in Oklab chosen to
//     minimise   sum_i w_i |x_i - c_i|^2   +   lambda * sum_(i,j neighbours) |(x_i - c_i) - (x_j - c_j)|^2      subject to  x_i inside the gamut
// c_i = where node i is now (after the brightness fit), w_i = how much of the image has that colour (so colours the image does not use do not
// constrain the solution). The second term makes the displacement field smooth: neighbouring colours move together, so when yellows are pushed to
// where the paints can reach, the oranges and greens next to them are moved too and the differences between them are kept (compressed, not collapsed).
// Solved by ADMM: a few Gauss-Seidel sweeps of the (linear) smoothness system, then projection onto the gamut (the table's nearest-colour lookup).
// At filter time a pixel's RGB is mapped by trilinear interpolation of the node targets, and the table lookup then picks a real mix, so the output is
// still always a mixable colour. Pure compute (no DOM).
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const C = PM.color;

  // gamut: { table, metric }; img: { data, width, height }; opts: warpGrid, warpLambda, warpIterations, warpRho, warpFloor, analysisPixels, curve (a brightness
  // curve from PM.gf.tone applied to the nodes first). Returns a map { identity, N, lut, apply(r, g, b, out), params, report }.
  function fit(gamut, img, opts) {
    const o = Object.assign({}, gf.config, opts || {}), N = o.warpGrid, NN = N * N * N, table = gamut.table, metric = gamut.metric;
    const t0 = gf.util.now(), curve = o.curve && !o.curve.identity ? o.curve : null;
    // nodes: the sRGB colours of a regular grid, their Oklab position c (after the brightness fit)
    const cx = new Float64Array(NN * 3), tmp = [0, 0, 0];
    for (let r = 0; r < N; r++) for (let g = 0; g < N; g++) for (let b = 0; b < N; b++) {
      const i = (r * N + g) * N + b, lab = C.rgbToOklab([(r * 255) / (N - 1), (g * 255) / (N - 1), (b * 255) / (N - 1)]);
      if (curve) curve.map(lab, tmp); else { tmp[0] = lab[0]; tmp[1] = lab[1]; tmp[2] = lab[2]; }
      cx[3 * i] = tmp[0]; cx[3 * i + 1] = tmp[1]; cx[3 * i + 2] = tmp[2];
    }
    // weights: the image's colours splatted trilinearly onto the nodes
    const w = new Float64Array(NN), step = Math.max(1, Math.ceil(Math.sqrt((img.width * img.height) / o.analysisPixels))), d = img.data;
    let total = 0;
    for (let y = 0; y < img.height; y += step) for (let x = 0; x < img.width; x += step) {
      const p = (y * img.width + x) * 4;
      if (d[p + 3] === 0) continue;
      splat(w, N, d[p], d[p + 1], d[p + 2]);
      total++;
    }
    let used = 0;
    for (let i = 0; i < NN; i++) if (w[i] > 0) used++;
    const mean = used ? total / used : 1;
    for (let i = 0; i < NN; i++) w[i] = Math.max(o.warpFloor, w[i] / mean); // about 1 for the colours the image uses
    // projection onto the gamut: the table's nearest representative (search space of the metric)
    const sp = [0, 0, 0], lab = [0, 0, 0];
    function project(v, out) {
      lab[0] = v[0]; lab[1] = v[1]; lab[2] = v[2];
      metric.toSpace(lab, sp);
      const id = table.lookup(sp[0], sp[1], sp[2]);
      out[0] = table.repLab[3 * id]; out[1] = table.repLab[3 * id + 1]; out[2] = table.repLab[3 * id + 2];
    }
    // Penalty method with continuation on the displacements dd = x - c: Gauss-Seidel sweeps of the linear smoothness system with the gamut projection z of the
    // current x frozen, while the pull toward the gamut (mu) grows from small to large; at the end x is (nearly) inside the gamut. (An ADMM version
    // did not converge: the projection onto a discrete, non-convex set made it oscillate.)
    const dd = new Float64Array(NN * 3), pr = [0, 0, 0], v = [0, 0, 0], z = new Float64Array(NN * 3);
    const lam = o.warpLambda, strides = [N * N, N, 1], its = o.warpIterations, mu0 = o.warpRho, mu1 = o.warpRho * 400;
    let residual = 0;
    for (let it = 0; it < its; it++) {
      const mu = mu0 * Math.pow(mu1 / mu0, its > 1 ? it / (its - 1) : 1);
      for (let i = 0; i < NN; i++) {
        v[0] = cx[3 * i] + dd[3 * i]; v[1] = cx[3 * i + 1] + dd[3 * i + 1]; v[2] = cx[3 * i + 2] + dd[3 * i + 2];
        project(v, pr);
        z[3 * i] = pr[0]; z[3 * i + 1] = pr[1]; z[3 * i + 2] = pr[2];
      }
      for (let sweep = 0; sweep < 2; sweep++) {
        for (let r = 0; r < N; r++) for (let g = 0; g < N; g++) for (let b = 0; b < N; b++) {
          const i = (r * N + g) * N + b;
          let deg = 0, s0 = 0, s1 = 0, s2 = 0;
          const idx = [r, g, b];
          for (let a = 0; a < 3; a++) {
            if (idx[a] > 0) { const j = i - strides[a]; s0 += dd[3 * j]; s1 += dd[3 * j + 1]; s2 += dd[3 * j + 2]; deg++; }
            if (idx[a] < N - 1) { const j = i + strides[a]; s0 += dd[3 * j]; s1 += dd[3 * j + 1]; s2 += dd[3 * j + 2]; deg++; }
          }
          const den = w[i] + lam * deg + mu;
          dd[3 * i] = (lam * s0 + mu * (z[3 * i] - cx[3 * i])) / den;
          dd[3 * i + 1] = (lam * s1 + mu * (z[3 * i + 1] - cx[3 * i + 1])) / den;
          dd[3 * i + 2] = (lam * s2 + mu * (z[3 * i + 2] - cx[3 * i + 2])) / den;
        }
      }
    }
    for (let i = 0; i < NN; i++) {
      v[0] = cx[3 * i] + dd[3 * i]; v[1] = cx[3 * i + 1] + dd[3 * i + 1]; v[2] = cx[3 * i + 2] + dd[3 * i + 2];
      project(v, pr);
      residual = Math.max(residual, Math.hypot(v[0] - pr[0], v[1] - pr[1], v[2] - pr[2]));
    }
    // result: the smooth targets x = c + dd (not the projected z): the table lookup at filter time projects the final colour
    const lut = new Float32Array(NN * 3);
    let maxDisp = 0, moved = 0;
    for (let i = 0; i < NN; i++) {
      for (let a = 0; a < 3; a++) lut[3 * i + a] = cx[3 * i + a] + dd[3 * i + a];
      const m = Math.hypot(dd[3 * i], dd[3 * i + 1], dd[3 * i + 2]);
      if (w[i] > o.warpFloor * 1.01 && m > maxDisp) maxDisp = m;
      if (w[i] > o.warpFloor * 1.01 && m > 0.01) moved++;
    }
    const map = {
      mode: 'compress', N, lut, identity: maxDisp < 0.002,
      apply(r, g, b, out) { // trilinear interpolation of the node targets (r, g, b: 0-255)
        const fr = (r * (N - 1)) / 255, fg = (g * (N - 1)) / 255, fb = (b * (N - 1)) / 255;
        let r0 = fr | 0, g0 = fg | 0, b0 = fb | 0;
        if (r0 >= N - 1) r0 = N - 2; if (g0 >= N - 1) g0 = N - 2; if (b0 >= N - 1) b0 = N - 2;
        const tr = fr - r0, tg = fg - g0, tb = fb - b0, base = ((r0 * N + g0) * N + b0) * 3;
        const s1 = N * 3, s2 = N * N * 3;
        for (let a = 0; a < 3; a++) {
          const k = base + a;
          const c00 = lut[k] * (1 - tb) + lut[k + 3] * tb, c01 = lut[k + s1] * (1 - tb) + lut[k + s1 + 3] * tb;
          const c10 = lut[k + s2] * (1 - tb) + lut[k + s2 + 3] * tb, c11 = lut[k + s2 + s1] * (1 - tb) + lut[k + s2 + s1 + 3] * tb;
          out[a] = (c00 * (1 - tg) + c01 * tg) * (1 - tr) + (c10 * (1 - tg) + c11 * tg) * tr;
        }
        return out;
      },
      params: { grid: N, lambda: lam, iterations: o.warpIterations, usedNodes: used, movedNodes: moved, maxDisplacement: maxDisp, residual, ms: gf.util.now() - t0 },
    };
    return map;
  }

  function splat(w, N, r, g, b) {
    const fr = (r * (N - 1)) / 255, fg = (g * (N - 1)) / 255, fb = (b * (N - 1)) / 255;
    let r0 = fr | 0, g0 = fg | 0, b0 = fb | 0;
    if (r0 >= N - 1) r0 = N - 2; if (g0 >= N - 1) g0 = N - 2; if (b0 >= N - 1) b0 = N - 2;
    const tr = fr - r0, tg = fg - g0, tb = fb - b0;
    for (let a = 0; a < 2; a++) for (let c = 0; c < 2; c++) for (let e = 0; e < 2; e++) {
      w[((r0 + a) * N + g0 + c) * N + b0 + e] += (a ? tr : 1 - tr) * (c ? tg : 1 - tg) * (e ? tb : 1 - tb);
    }
  }

  gf.warp = { fit };
})();
