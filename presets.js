// Colour presets: the entries of the "Preset" dropdown above the colour picker. EDIT THIS FILE to add, remove or
// reorder colours; reload the page to see the change. (It is a .js file, not .json, because a page opened by
// double-clicking index.html is not allowed to load JSON files.)
//
// One entry per colour:      { name: 'Shown in the menu', hex: '#RRGGBB' }
//   - name: optional; the hex code is shown if you leave it out.
//   - hex:  '#RRGGBB' (or '#RGB'); the # is optional. An entry without a valid hex is skipped, and the browser console
//           (F12 / Cmd+Opt+J) tells you which one.
// The menu lists the entries in this order, after "(none)". Choosing one sets the colour picker to exactly that colour,
// as if you had clicked it there. Delete every entry (or this file) and the dropdown is hidden.
(function () {
  var PM = (window.PM = window.PM || {});

  PM.PRESETS = [
    // starter set: the six primaries, as full-strength swatches (the values in js/paints.js).
    // White and black are left out; add { name: 'Titanium White', hex: '#FAFAF8' } etc. if you want them.
    { name: 'Cadmium Red Pale Hue', hex: '#C82613' },
    { name: 'Alizarin Crimson Hue', hex: '#7D3645' },
    { name: 'Cadmium Yellow Hue', hex: '#FCD300' },
    { name: 'Lemon Yellow Hue', hex: '#F5E81E' },
    { name: 'Ultramarine', hex: '#190059' },
    { name: 'Cerulean Blue Hue', hex: '#0A6296' },
  ];
})();
