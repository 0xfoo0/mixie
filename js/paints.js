// Paint data. Each paint is a real tube paint (no synthetic pure-RGB primaries).
// `hex` is the *masstone* (full-strength, straight from the tube) as shown on screen.
//
// Provenance / confidence (be honest about it; screen swatches of tubes are approximations):
//   'fitted'   - masstone sRGB from the Mixbox pigment table (Sochorova & Jamriska, 2021),
//                which were fitted to real paint data. https://scrtwpns.com/mixbox
//                Mixbox is CC BY-NC 4.0: fine for this local, non-commercial tool; keep this credit.
//   'display'  - display colour from the CC BY 4.0 "Historical Artist Pigments" Zenodo dataset
//                (M. Semoglou, doi 10.5281/zenodo.24725364). Display value, not a measurement.
//   'estimate' - no open source found for this tube's masstone; value chosen by the author from
//                the pigment's known character. VERIFY AGAINST YOUR OWN TUBE (see README calibration).
// "Hue" paints (imitations) use a proxy swatch; the proxy is noted in `note`.
//
// scatter: relative light-scattering power per unit volume (opacity / hiding power), white = 1.
// Two-constant Kubelka-Munk with a wavelength-flat S: K_i = scatter_i * (K/S)_i(masstone), S_i = scatter_i.
// Opaque paints (white, cadmiums) get larger values; transparent dark ones (ultramarine, phthalo) small.
// Fitted against Mixbox (random mixes, mean Oklab dE ~0.054) by tools/calibrate-scatter.js for the
// 'fitted' paints and the black; every other paint copies the most similar fitted pigment:
//   Cadmium Red Hue, Pyrrole Red <- Cadmium Red;  Alizarin Crimson Hue, Permanent Rose <- Quinacridone Magenta;
//   Lemon Yellow Hue <- Hansa/Cadmium Yellow Hue;  Cadmium Yellow Deep <- Cadmium Yellow Light;
//   Cerulean Blue Hue <- Cobalt Blue Hue.
// Known weak spot: ultramarine + yellow mixes are much duller/browner than Mixbox's (dE ~0.1), because a
// spectrum reconstructed from the (25,0,89) swatch absorbs green too strongly.
//
// To change this list, edit it and re-run:  node tools/build-spectra.js
(function () {
  var PM = (window.PM = window.PM || {});

  PM.PAINTS = [
    // ---- fixed in every round ----
    { id: 'titanium-white', name: 'Titanium White', family: 'white', set: 'fixed', pigments: 'PW6', hex: '#FAFAF8', scatter: 1, confidence: 'display', note: 'Zenodo dataset display colour' },
    { id: 'ivory-black', name: 'Ivory Black', family: 'black', set: 'fixed', pigments: 'PBk9', hex: '#292421', scatter: 0.0179, confidence: 'display', note: 'Zenodo dataset display colour' },

    // ---- base set: primaries found in the Winsor & Newton Cotman 12-pan/12-tube sets ----
    { id: 'cadmium-red-hue', name: 'Cadmium Red Hue', family: 'red', set: 'base', pigments: 'imitation', hex: '#C82613', scatter: 0.0664, confidence: 'display', note: 'proxy: Zenodo "Cadmium Red Light" PR108 display colour (a Hue is duller than genuine cadmium)' },
    { id: 'alizarin-crimson-hue', name: 'Alizarin Crimson Hue', family: 'red', set: 'base', pigments: 'imitation', hex: '#680A1E', scatter: 0.0214, confidence: 'estimate', note: 'dark wine-red masstone, similar to quinacridone magenta but deeper' },
    { id: 'permanent-rose', name: 'Permanent Rose', family: 'red', set: 'base', pigments: 'PV19', hex: '#A00854', scatter: 0.0214, confidence: 'estimate', note: 'quinacridone rose masstone' },
    { id: 'lemon-yellow-hue', name: 'Lemon Yellow Hue', family: 'yellow', set: 'base', pigments: 'PY3 (arylide)', hex: '#F5E81E', scatter: 0.32, confidence: 'estimate', note: 'cool, slightly greenish light yellow; near Mixbox cadmium yellow' },
    { id: 'cadmium-yellow-hue', name: 'Cadmium Yellow Hue', family: 'yellow', set: 'base', pigments: 'PY74/PY3 (arylide)', hex: '#FCD300', scatter: 0.32, confidence: 'fitted', note: 'proxy: Mixbox Hansa Yellow (252,211,0); hue paints are arylide yellows' },
    { id: 'french-ultramarine', name: 'French Ultramarine', family: 'blue', set: 'base', pigments: 'PB29', hex: '#190059', scatter: 0.015, confidence: 'fitted', note: 'Mixbox Ultramarine Blue (25,0,89)' },
    { id: 'cobalt-blue-hue', name: 'Cobalt Blue Hue', family: 'blue', set: 'base', pigments: 'imitation', hex: '#002185', scatter: 0.021, confidence: 'fitted', note: 'proxy: Mixbox Cobalt Blue (0,33,133)' },
    { id: 'cerulean-blue-hue', name: 'Cerulean Blue Hue', family: 'blue', set: 'base', pigments: 'imitation', hex: '#0A6296', scatter: 0.021, confidence: 'estimate', note: 'greenish mid sky-blue masstone' },

    // ---- vibrant extras: only offered when the checkbox is on; added alongside the base choices ----
    { id: 'cadmium-red', name: 'Cadmium Red', family: 'red', set: 'vibrant', pigments: 'PR108', hex: '#FF2702', scatter: 0.0664, confidence: 'fitted', note: 'Mixbox Cadmium Red (255,39,2)' },
    { id: 'pyrrole-red', name: 'Pyrrole Red', family: 'red', set: 'vibrant', pigments: 'PR254', hex: '#D32432', scatter: 0.0664, confidence: 'display', note: 'Zenodo dataset display colour' },
    { id: 'quinacridone-magenta', name: 'Quinacridone Magenta', family: 'red', set: 'vibrant', pigments: 'PR122', hex: '#80022E', scatter: 0.0214, confidence: 'fitted', note: 'Mixbox Quinacridone Magenta (128,2,46)' },
    { id: 'cadmium-yellow-light', name: 'Cadmium Yellow Light', family: 'yellow', set: 'vibrant', pigments: 'PY35', hex: '#FEEC00', scatter: 0.468, confidence: 'fitted', note: 'Mixbox Cadmium Yellow (254,236,0)' },
    { id: 'cadmium-yellow-deep', name: 'Cadmium Yellow Deep', family: 'yellow', set: 'vibrant', pigments: 'PY37', hex: '#FFA300', scatter: 0.468, confidence: 'display', note: 'Zenodo dataset display colour' },
    { id: 'phthalo-blue', name: 'Phthalo Blue', family: 'blue', set: 'vibrant', pigments: 'PB15', hex: '#0D1B44', scatter: 0.0161, confidence: 'fitted', note: 'Mixbox Phthalo Blue (13,27,68)' },
  ];
})();
