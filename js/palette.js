// Builds the paint sets the game plays with from the two lists in presets.js (PM.PRESETS, the full list of colours, and
// PM.GROUPS, which of them go on the sliders together). One set per usable group:
//   PM.paintSets = [ { name, paints: [group colours..., white, black], white: index, black: index, mixer }, ... ]
// where a paint is { name, hex, scatter, role, note } (hex normalised to #RRGGBB, scatter always a number) and `mixer` is the
// Kubelka-Munk mixer for exactly those paints. Slider order = paint order. PM.paletteColors is the normalised full list.
// presets.js is edited by hand, so every problem is reported in the console (F12) and the offending entry or group is skipped; if
// nothing usable is left, PM.paintSetsError holds a sentence for the page to show and PM.paintSets is empty.
// (Entries without a valid hex are reported by picker.js, which reads the same list for its dropdown.)
(function () {
  var PM = (window.PM = window.PM || {});
  var C = PM.color, M = PM.mix, KS = PM.SPECTRA.KS;

  var DEFAULT_SCATTER = 0.1; // for a colour that has none: a guess, in the range of the fitted values

  var sets = [], colors = [], byName = {}, white = null, black = null, error = '';
  function warn(msg) { console.warn('presets.js: ' + msg); }
  function fail(msg) { error = msg + ' See the browser console (F12) for details.'; console.warn('presets.js: ' + msg); }

  function loadColors() {
    var list = PM.PRESETS;
    if (list === undefined) { fail('presets.js did not load or has no PM.PRESETS list, so there are no paints.'); return; }
    if (!Array.isArray(list)) { fail('PM.PRESETS must be a list [ { name, hex }, ... ], so there are no paints.'); return; }
    list.forEach(function (e) {
      var rgb = e && typeof e.hex === 'string' ? C.hexToRgb(e.hex) : null;
      if (!rgb) return;
      var hex = C.rgbToHex(rgb), name = e.name === undefined || e.name === null ? '' : String(e.name).trim();
      name = name || hex;
      var role = e.role === undefined ? '' : e.role;
      if (role !== '' && role !== 'white' && role !== 'black') { warn('"' + name + '" skipped, its role must be "white", "black" or left out'); return; }
      if (byName[name]) { warn('"' + name + '" is listed twice, the later entry is skipped for the paint groups'); return; }
      if (role === 'white' && white || role === 'black' && black) { warn('"' + name + '" skipped, only one colour can have the role "' + role + '"'); return; }
      var scatter = e.scatter;
      if (scatter === undefined) { scatter = DEFAULT_SCATTER; warn('"' + name + '" has no scatter, using ' + DEFAULT_SCATTER + ' (node tools/calibrate-scatter.js --write fits one)'); }
      else if (typeof scatter !== 'number' || !isFinite(scatter) || scatter <= 0) { warn('"' + name + '": scatter must be a number above 0, using ' + DEFAULT_SCATTER); scatter = DEFAULT_SCATTER; }
      var p = { name: name, hex: hex, scatter: scatter, role: role, note: typeof e.note === 'string' ? e.note : '' };
      byName[name] = p; colors.push(p);
      if (role === 'white') white = p; else if (role === 'black') black = p;
    });
    if (!white || !black) fail('presets.js needs one colour with role: \'white\' and one with role: \'black\' (every group ends with them).');
  }

  function loadGroups() {
    var groups = PM.GROUPS;
    if (groups === undefined) groups = [{ name: 'All colours', colors: colors.filter(function (p) { return !p.role; }).map(function (p) { return p.name; }) }];
    if (!Array.isArray(groups)) { fail('PM.GROUPS must be a list [ { name, colors: [ ... ] }, ... ], so there are no paint groups.'); return; }
    groups.forEach(function (g, i) {
      var name = g && g.name !== undefined && g.name !== null ? String(g.name).trim() : '';
      var label = 'group ' + (i + 1) + (name ? ' "' + name + '"' : '');
      if (!g || !Array.isArray(g.colors) || !g.colors.length) { warn(label + ' skipped, it needs colors: [ \'Name\', ... ]'); return; }
      var paints = [], seen = {}, problem = '';
      g.colors.forEach(function (n) {
        var p = byName[n];
        if (problem) return;
        if (!p) problem = '"' + n + '" is not in PM.PRESETS';
        else if (p.role) problem = '"' + n + '" is the ' + p.role + ', which every group gets automatically';
        else if (seen[n]) problem = '"' + n + '" is listed twice';
        else { seen[n] = true; paints.push(p); }
      });
      if (problem) { warn(label + ' skipped, ' + problem); return; }
      paints.push(white, black);
      var missing = paints.filter(function (p) { return !KS[p.hex]; });
      if (missing.length) {
        warn(label + ' skipped, no spectrum for ' + missing.map(function (p) { return '"' + p.name + '" (' + p.hex + ')'; }).join(', ') + ': run  node tools/build-spectra.js');
        return;
      }
      sets.push({ name: name || 'Set ' + (i + 1), paints: paints, white: paints.length - 2, black: paints.length - 1, mixer: M.makeMixer(paints) });
    });
    if (!sets.length) fail('No usable paint group in presets.js, so there is nothing to mix.');
  }

  loadColors();
  if (!error) loadGroups();

  PM.paletteColors = colors;
  PM.paintSets = sets;
  PM.paintSetsError = error;
})();
