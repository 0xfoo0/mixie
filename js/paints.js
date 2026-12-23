// The palette: six Cotman-style primaries - a warm and a cool version of each primary (two reds, two
// yellows, two blues; equivalently two 3-colour primary sets) - plus a white and a black. Every round uses
// all eight, in this order (this is also the slider order). Pigment codes are as supplied by the user:
//   Cadmium Red Pale Hue (PY65, PR255)   Alizarin Crimson Hue (PR179)
//   Cadmium Yellow Hue (PY97, PY65)      Lemon Yellow Hue (PY175)
//   Ultramarine (PB29)                   Cerulean Blue Hue (PB15)
//
// `hex` is the *masstone* (full-strength, straight from the tube) as shown on screen.
//
// Provenance / confidence (screen swatches of tubes are approximations - be sceptical):
//   'fitted'   - masstone sRGB from the Mixbox pigment table (Sochorova & Jamriska, 2021), which was
//                fitted to real paint data. https://scrtwpns.com/mixbox  (CC BY-NC 4.0: fine for this
//                local, non-commercial tool; keep this credit.)
//   'display'  - display colour from the CC BY 4.0 "Historical Artist Pigments" Zenodo dataset
//                (M. Semoglou, doi 10.5281/zenodo.24725364). A display value, not a measurement.
//   'estimate' - no open source found for this tube's masstone; chosen by the author from the pigment's
//                known character. VERIFY AGAINST YOUR OWN TUBE (see README, "Calibrating to your tubes").
// "Hue" paints are imitations of the genuine pigment; their `note` says which proxy swatch is used.
//
// scatter: relative light-scattering power per unit volume (opacity / hiding power), titanium white = 1.
// Two-constant Kubelka-Munk with a wavelength-flat S: K_i = scatter_i * (K/S)_i(masstone), S_i = scatter_i.
// Opaque paints (white, cadmiums) get larger values; transparent dark ones (ultramarine) small.
// Every value was fitted directly on this palette: tools/calibrate-scatter.js adjusts each paint's `scatter` so
// mixes of these eight paints (each at its own swatch colour) agree with Mixbox, which is fitted to real paint
// (mean Oklab dE 0.041 over random mixes). A paint's strength depends on its swatch AND its scatter, so values
// must be refitted whenever a swatch changes:  node tools/calibrate-scatter.js --write
// Known weak spot: ultramarine + yellow mixes are duller/browner than Mixbox's (dE ~0.1), because a spectrum
// reconstructed from the (25,0,89) swatch absorbs green too strongly.
//
// After editing this list run:  node tools/build-spectra.js
(function () {
  var PM = (window.PM = window.PM || {});

  PM.PAINTS = [
    // reds
    { id: 'cadmium-red-pale-hue', name: 'Cadmium Red Pale Hue', family: 'red', temp: 'warm', pigments: 'PY65, PR255', hex: '#C82613', scatter: 0.0701, confidence: 'display', note: 'proxy: Zenodo "Cadmium Red Light" (PR108) display colour; an orange-leaning pyrrole red + arylide yellow imitation' },
    { id: 'alizarin-crimson-hue', name: 'Alizarin Crimson Hue', family: 'red', temp: 'cool', pigments: 'PR179', hex: '#7D3645', scatter: 0.0814, confidence: 'display', note: 'Zenodo "Perylene Maroon" (PR179) display colour: a transparent deep maroon, so it cannot make bright pinks' },
    // yellows
    { id: 'cadmium-yellow-hue', name: 'Cadmium Yellow Hue', family: 'yellow', temp: 'warm', pigments: 'PY97, PY65', hex: '#FCD300', scatter: 0.375, confidence: 'fitted', note: 'proxy: Mixbox Hansa Yellow (252,211,0); hue paints are arylide yellows' },
    { id: 'lemon-yellow-hue', name: 'Lemon Yellow Hue', family: 'yellow', temp: 'cool', pigments: 'PY175', hex: '#F5E81E', scatter: 0.516, confidence: 'estimate', note: 'cool, slightly greenish light yellow (benzimidazolone); near Mixbox cadmium yellow (254,236,0)' },
    // blues
    { id: 'ultramarine', name: 'Ultramarine', family: 'blue', temp: 'warm', pigments: 'PB29', hex: '#190059', scatter: 0.0169, confidence: 'fitted', note: 'Mixbox Ultramarine Blue (25,0,89); warm, violet-leaning blue' },
    { id: 'cerulean-blue-hue', name: 'Cerulean Blue Hue', family: 'blue', temp: 'cool', pigments: 'PB15', hex: '#0A6296', scatter: 0.0599, confidence: 'estimate', note: 'PB15 presumably reduced with white to a cerulean look: a greenish mid sky-blue. Straight PB15 masstone would be near-black blue' },
    // fixed pair
    { id: 'titanium-white', name: 'Titanium White', family: 'white', temp: '', pigments: 'PW6', hex: '#FAFAF8', scatter: 1, confidence: 'display', note: 'Zenodo dataset display colour' },
    { id: 'ivory-black', name: 'Ivory Black', family: 'black', temp: '', pigments: 'PBk9', hex: '#292421', scatter: 0.0207, confidence: 'display', note: 'Zenodo dataset display colour' },
  ];
})();
