// Shared by build-spectra.js and calibrate-scatter.js (dev-time only; not shipped).
// Reconstructs a 38-band reflectance spectrum (380-750 nm @ 10 nm) from an sRGB masstone with Spectral.js
// (MIT, Ronald van Wijnen; installed under bench/) and converts it to Kubelka-Munk K/S.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const spectralDir = path.join(root, 'bench', 'node_modules', 'spectral.js');
const spectral = require(spectralDir);

// CMF x D65 matrix: taken from Spectral.js's source so it stays consistent with the basis spectra its
// reflectance reconstruction was built against.
const src = fs.readFileSync(path.join(spectralDir, 'spectral.js'), 'utf8');
const m = src.match(/CMF:\s*(\[\s*\[[\s\S]*?\]\s*,\s*\[[\s\S]*?\]\s*,\s*\[[\s\S]*?\]\s*,?\s*\])\s*,\s*\}\)/);
if (!m) throw new Error('could not locate CMF table in spectral.js');
const CMF = vm.runInNewContext(m[1]);
if (CMF.length !== 3 || CMF.some((r) => r.length !== 38)) throw new Error('unexpected CMF shape');

// Real masstones never reflect exactly 0 in any band, but an sRGB masstone often has a 0 channel, which
// would reconstruct as total absorption there. Lift each channel to at least FLOOR (8-bit units) first.
// 6 was chosen by sweeping 0..16 against Mixbox (small gain; see PLAN.md). env SPECTRUM_FLOOR overrides.
const DEFAULT_FLOOR = process.env.SPECTRUM_FLOOR !== undefined ? +process.env.SPECTRUM_FLOOR : 6;

const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

function reconstruct(hex, floor = DEFAULT_FLOOR) {
  const lifted = hexRgb(hex).map((v) => Math.max(v, floor));
  const R = Array.from(new spectral.Color(lifted).R);
  const ks = R.map((r) => { r = Math.max(r, 1e-6); return ((1 - r) * (1 - r)) / (2 * r); });
  return { R, ks };
}

module.exports = { CMF, reconstruct, DEFAULT_FLOOR, root };
