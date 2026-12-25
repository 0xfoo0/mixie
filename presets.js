// The colours of the app. EDIT THIS FILE to add, remove or reorder colours and to choose which ones go on the sliders.
// (It is a .js file, not .json, because a page opened by double-clicking index.html is not allowed to load JSON files.)
//
// There are two lists:
//
//   PM.PRESETS  the FULL LIST of colours. It feeds the "Preset" dropdown above the colour picker (in this order, after
//               "(none)"), and it is the pool the paint groups below draw from.
//   PM.GROUPS   the paint groups: which colours of the full list are on the sliders together. The page offers one "Paint set"
//               choice per group (the choice is hidden while there is only one group). A group is a list of colour NAMES; a
//               colour may be in several groups.
//
// One entry of PM.PRESETS per colour:   { name: 'Shown in the menus', hex: '#RRGGBB', scatter: 0.07, role: 'white', note: '...' }
//   - hex:     '#RRGGBB' (or '#RGB'); the # is optional. Required: an entry without a valid hex is skipped (the browser console,
//              F12 / Cmd+Opt+J, says which one).
//   - name:    shown in the menu and next to the slider; groups refer to a colour by it, so names must be unique. The hex code
//              is used if you leave it out.
//   - scatter: how strongly the paint hides what is under it (its opacity / tinting strength), relative to titanium white = 1.
//              Opaque paints (cadmiums) get larger values, transparent dark ones (ultramarine) small ones. It decides how much of
//              this paint it takes to move a mix. Optional: without it the colour gets 0.1 (and the console says so), which is a
//              guess. `node tools/calibrate-scatter.js --write` fits the values of all colours against Mixbox.
//   - role:    'white' or 'black' on exactly one entry each. The sliders always end with these two (white, then black); they are
//              not listed in the groups. Leave it out for every other colour.
//   - note:    optional text, shown as a tooltip on the slider's name (use it for where the colour came from).
//
// One entry of PM.GROUPS per paint group:   { name: 'Shown in the Paint set menu', colors: ['Name', 'Name', ...] }
//   - colors:  names from PM.PRESETS, without the white and the black. These are the sliders, in this order, followed by white and
//              black. The game is tuned for 6 colours per group (8 sliders with white and black); other sizes work, but larger
//              groups get slower.
//   - A group with a problem (an unknown name, a name listed twice, ...) is skipped, and the console says why. If PM.GROUPS is left
//     out, one group with every colour except white and black is used.
//   - Example: nine colours A..I in the list, two groups of six that share three of them:
//         { name: 'Set 1', colors: ['A', 'B', 'C', 'D', 'E', 'F'] },
//         { name: 'Set 2', colors: ['D', 'E', 'F', 'G', 'H', 'I'] },
//
// AFTER CHANGING A HEX (or adding a colour): run   node tools/build-spectra.js   once. The mixing needs a light spectrum for every
// colour, and that script computes them into js/spectra.js. Names, groups, roles, notes and scatter values need no rebuild; just
// reload the page. If a group uses a colour that has no spectrum yet, the group is skipped and the console tells you to run the script.
//
// Where the starter colours come from ("display" = a swatch from the CC BY 4.0 "Historical Artist Pigments" Zenodo dataset,
// M. Semoglou, doi 10.5281/zenodo.24725364, a display value and not a measurement; "fitted" = from the Mixbox pigment table,
// Sochorova & Jamriska 2021, https://scrtwpns.com/mixbox, CC BY-NC 4.0, fine for this local non-commercial tool; "chosen" = a
// colour picked by the user without a published source). Screen swatches of tubes are approximations: VERIFY AGAINST YOUR OWN TUBES.
// The scatter values of the starter colours were fitted by tools/calibrate-scatter.js. "Hue" paints are imitations of the genuine
// pigment, so their notes say which proxy swatch is used (Hansa Yellow is named after the proxy it uses).
(function () {
  var PM = (window.PM = window.PM || {});

  PM.PRESETS = [
    { name: 'Cadmium Red Pale Hue', hex: '#C82613', scatter: 0.0695, note: 'PY65, PR255. Colour source (display): the Zenodo "Cadmium Red Light" (PR108) swatch, used as a stand-in; an orange-leaning red' },
    { name: 'Alizarin Crimson Hue', hex: '#7D3645', scatter: 0.0807, note: 'PR179. Colour source (display): the Zenodo "Perylene Maroon" swatch; a transparent deep maroon, so it cannot make bright pinks' },
    { name: 'Hansa Yellow', hex: '#FCD300', scatter: 0.375, note: 'Colour source (fitted): Mixbox Hansa Yellow (252,211,0). Stands in for the Cotman Cadmium Yellow Hue tube (PY97, PY65), for which no colour data was found' },
    { name: 'Lemon Yellow Hue', hex: '#FFF573', scatter: 0.767, note: 'PY175. Colour source (chosen): #FFF573 picked by the user; no published colour data was found for PY175' },
    { name: 'Ultramarine', hex: '#190059', scatter: 0.0155, note: 'PB29. Colour source (fitted): Mixbox Ultramarine Blue (25,0,89); a violet-leaning blue' },
    { name: 'Cerulean Blue Hue', hex: '#00ABE7', scatter: 0.127, note: 'PB15. Colour source (chosen): #00ABE7 picked by the user; no published colour data was found for this tube' },
    { name: 'Titanium White', hex: '#FAFAF8', scatter: 1, role: 'white', note: 'PW6. Colour source (display): Zenodo dataset' },
    { name: 'Ivory Black', hex: '#292421', scatter: 0.019, role: 'black', note: 'PBk9. Colour source (display): Zenodo dataset' },
  ];

  PM.GROUPS = [
    { name: 'Six primaries', colors: ['Cadmium Red Pale Hue', 'Alizarin Crimson Hue', 'Hansa Yellow', 'Lemon Yellow Hue', 'Ultramarine', 'Cerulean Blue Hue'] },
  ];
})();
