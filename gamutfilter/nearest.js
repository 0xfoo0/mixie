// Voxel table of a point set in a 3D search space, answering "which stored point is nearest?" for any location in O(1).
//   1. add(space, lab, w): every sample is binned into a cubic voxel (side h); a voxel keeps the sample closest to its centre
//      (with its Oklab colour and weights).
//   2. finish(): an exact Euclidean feature transform (Felzenszwalb & Huttenlocher, three separable passes) gives every voxel the
//      id of the nearest occupied voxel. lookup(x, y, z) is then one array read.
// It knows nothing about paints, images or colour: only points. The id of a representative is its voxel's index.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});

  // One 1D pass: f[q] = cost carried by position q (Infinity = no seed), s[q] = id of that seed. Writes outD/outS.
  function pass1d(f, s, len, outD, outS, v, z) {
    let k = -1;
    for (let q = 0; q < len; q++) {
      if (f[q] === Infinity) continue;
      if (k < 0) { k = 0; v[0] = q; z[0] = -Infinity; z[1] = Infinity; continue; }
      let sx;
      for (;;) {
        const p = v[k];
        sx = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
        if (sx <= z[k] && k > 0) k--; else break;
      }
      if (sx <= z[k]) { v[k] = q; z[k] = -Infinity; z[k + 1] = Infinity; } // k == 0 and q beats v[0] everywhere
      else { k++; v[k] = q; z[k] = sx; z[k + 1] = Infinity; }
    }
    if (k < 0) { for (let q = 0; q < len; q++) { outD[q] = Infinity; outS[q] = -1; } return; }
    let j = 0;
    for (let q = 0; q < len; q++) {
      while (z[j + 1] < q) j++;
      const p = v[j];
      outD[q] = (q - p) * (q - p) + f[p];
      outS[q] = s[p];
    }
  }

  // opts: { min: [x,y,z], max: [x,y,z] (box the table must cover), h (voxel side), n (length of the weight vectors) }
  function createGrid(opts) {
    const h = opts.h, n = opts.n, min = opts.min.slice();
    const dims = [0, 1, 2].map((a) => Math.max(1, Math.ceil((opts.max[a] - min[a]) / h) + 1));
    const ny = dims[1], nz = dims[2], NV = dims[0] * ny * nz;
    const occ = new Uint8Array(NV), bestD = new Float32Array(NV).fill(Infinity);
    const repLab = new Float32Array(NV * 3), repW = new Float32Array(NV * n);
    let occupied = 0, finished = null;

    function cell(x, a) { const i = Math.floor((x - min[a]) / h); return i < 0 ? 0 : i >= dims[a] ? dims[a] - 1 : i; }
    function voxelOf(x, y, z) { return (cell(x, 0) * ny + cell(y, 1)) * nz + cell(z, 2); }

    function add(space, lab, w) {
      const i = cell(space[0], 0), j = cell(space[1], 1), k = cell(space[2], 2), id = (i * ny + j) * nz + k;
      const dx = space[0] - (min[0] + (i + 0.5) * h), dy = space[1] - (min[1] + (j + 0.5) * h), dz = space[2] - (min[2] + (k + 0.5) * h);
      const d = dx * dx + dy * dy + dz * dz;
      if (!occ[id]) { occ[id] = 1; occupied++; }
      if (d < bestD[id]) {
        bestD[id] = d;
        repLab[3 * id] = lab[0]; repLab[3 * id + 1] = lab[1]; repLab[3 * id + 2] = lab[2];
        for (let q = 0; q < n; q++) repW[id * n + q] = w[q];
      }
    }

    function finish() {
      if (finished) return finished;
      const D = new Float64Array(NV), S = new Int32Array(NV);
      for (let id = 0; id < NV; id++) { D[id] = occ[id] ? 0 : Infinity; S[id] = occ[id] ? id : -1; }
      const maxLen = Math.max(dims[0], ny, nz);
      const f = new Float64Array(maxLen), s = new Int32Array(maxLen), od = new Float64Array(maxLen), os = new Int32Array(maxLen);
      const v = new Int32Array(maxLen), z = new Float64Array(maxLen + 1);
      function pass(len, stride, count, startOf) {
        for (let li = 0; li < count; li++) {
          const base = startOf(li);
          for (let q = 0; q < len; q++) { f[q] = D[base + q * stride]; s[q] = S[base + q * stride]; }
          pass1d(f, s, len, od, os, v, z);
          for (let q = 0; q < len; q++) { D[base + q * stride] = od[q]; S[base + q * stride] = os[q]; }
        }
      }
      pass(nz, 1, dims[0] * ny, (li) => li * nz);                                           // along the third axis
      pass(ny, nz, dims[0] * nz, (li) => Math.floor(li / nz) * ny * nz + (li % nz));        // along the second
      pass(dims[0], ny * nz, ny * nz, (li) => li);                                          // along the first
      finished = {
        h, min, dims, n, size: NV, occupied, occ, seed: S, dist2: D, repLab, repW,
        voxelOf,
        lookup(x, y, z) { return S[voxelOf(x, y, z)]; }, // id of the representative nearest to the point, -1 if the table is empty
      };
      return finished;
    }
    return { add, finish, voxelOf, dims, size: NV, get occupied() { return occupied; } };
  }

  gf.nearest = { createGrid, pass1d };
})();
