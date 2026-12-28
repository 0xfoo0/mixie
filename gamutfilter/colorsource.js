// Where the colours come from. A source is  { name, status(), catalog(), validate(selection), resolve(selection) }:
//   status()    -> '' when usable, else a sentence for the page
//   catalog()   -> [{ id, name, hex }] the colours a menu may offer
//   validate(s) -> '' or the reason the selection cannot be used
//   resolve(s)  -> Promise<{ paints, primaries, white, black }>: paints = [primaries..., white, black?] as { name, hex, scatter, role }.
//                  Every returned hex has a spectrum in PM.SPECTRA.KS (the mixer reads it from there). A source that has to compute
//                  spectra (custom colours, later) registers them into that table before resolving: js/mix.js needs no change.
// A selection is plain data: { source: 'presets', primaries: [pick, pick, pick], black: false | true | { hex, ... } } (true = the black of presets.js, an object = a black of another lightness); a pick is a catalog id or, for a colour dragged on the
// wheel, { hex, ... } (resolved by PM.gf.customcolor: spectrum and scatter are computed in the browser). Nothing downstream sees menus.
// The v1 source 'presets' offers the individual colours of presets.js (PM.paletteColors, from js/palette.js); colour *sets* (PM.GROUPS) are ignored.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const registry = {};

  const hasSpectrum = (hex) => !!(PM.SPECTRA && PM.SPECTRA.KS && PM.SPECTRA.KS[hex]);
  const all = () => (Array.isArray(PM.paletteColors) ? PM.paletteColors : []);
  const role = (r) => all().find((p) => p.role === r) || null;

  const presets = {
    name: 'presets',
    status() {
      if (!all().length) return 'presets.js has no usable colours (see the browser console, F12).';
      const white = role('white');
      if (!white) return 'presets.js needs one colour with role: \'white\'.';
      if (!hasSpectrum(white.hex)) return 'The white has no spectrum: run  node tools/build-spectra.js';
      if (this.catalog().length < gf.config.primaryCount) return 'presets.js needs at least ' + gf.config.primaryCount + ' colours (besides white and black) that have a spectrum.';
      return '';
    },
    blackColor() { const b = role('black'); return b && hasSpectrum(b.hex) ? { name: b.name, hex: b.hex } : null; },
    catalog() { return all().filter((p) => !p.role && hasSpectrum(p.hex)).map((p) => ({ id: p.name, name: p.name, hex: p.hex })); },
    // picks: a catalog id (string) or a custom pick { hex, ... } (a colour dragged on the wheel, see customcolor.js)
    describePick(pick) {
      if (typeof pick === 'string') { const c = this.catalog().find((x) => x.id === pick); return c ? { id: c.id, name: c.name, hex: c.hex } : null; }
      const hex = gf.customcolor && gf.customcolor.hexOf(pick);
      if (!hex) return null;
      const preset = this.catalog().find((x) => x.hex === hex);
      return preset ? { id: preset.id, name: preset.name, hex } : { id: null, name: gf.customcolor.nameOf(hex), hex, custom: true };
    },
    validate(sel) {
      const need = gf.config.primaryCount;
      if (!sel || !Array.isArray(sel.primaries) || sel.primaries.length !== need) return 'Pick ' + need + ' colours.';
      const picked = [];
      for (const pick of sel.primaries) {
        const c = this.describePick(pick);
        if (!c) return typeof pick === 'string' ? 'The colour "' + pick + '" is not available.' : 'A dragged colour is not a valid RGB value.';
        picked.push(c);
      }
      for (let i = 0; i < picked.length; i++) {
        for (let j = i + 1; j < picked.length; j++) {
          if (picked[i].hex === picked[j].hex) return 'Pick ' + need + ' different colours (' + picked[i].name + ' is chosen twice).';
        }
      }
      const white = role('white');
      if (!white || !hasSpectrum(white.hex)) return 'The white is not available.';
      if (sel.black === true && !(role('black') && hasSpectrum(role('black').hex))) return 'The black is not available.';
      if (sel.black && typeof sel.black === 'object' && !(gf.customcolor && gf.customcolor.hexOf(sel.black))) return 'The black paint is not a valid RGB value.';
      return '';
    },
    // The colours as hex strings, without computing any spectrum or scatter (what the chromatic mode needs, which mixes the colours as RGB):
    // { primaries: [hex x3], white: hex, black: hex | null }. Synchronous and cheap, so it can run on every change of a colour.
    hexes(sel) {
      const problem = this.validate(sel);
      if (problem) throw new Error(problem);
      const black = sel.black === true ? role('black').hex : sel.black ? gf.customcolor.hexOf(sel.black) : null;
      return { primaries: sel.primaries.map((pick) => this.describePick(pick).hex), white: role('white').hex, black };
    },
    async resolve(sel) {
      const problem = this.validate(sel);
      if (problem) throw new Error(problem);
      const byName = (n) => all().find((p) => p.name === n);
      const mk = (p, r) => ({ name: p.name, hex: p.hex, scatter: p.scatter, role: r });
      const primaries = [];
      for (const pick of sel.primaries) {
        const d = this.describePick(pick);
        primaries.push(d.custom ? await gf.customcolor.paint(pick) : mk(byName(d.id), ''));
      }
      const white = mk(role('white'), 'white');
      let black = null;
      if (sel.black === true) black = mk(role('black'), 'black');
      else if (sel.black) { // a black of another lightness (the slider): a custom colour with the role 'black', calibrated against the paints that are not black
        const hex = gf.customcolor.hexOf(sel.black), preset = role('black');
        black = preset && preset.hex === hex ? mk(preset, 'black')
          : await gf.customcolor.paint(sel.black, { role: 'black', label: 'Black', pool: all().filter((p) => p.role !== 'black' && hasSpectrum(p.hex)) });
      }
      return { paints: primaries.concat([white], black ? [black] : []), primaries, white, black };
    },
  };

  gf.sources = {
    register(src) { registry[src.name] = src; return src; },
    get(name) { if (!registry[name]) throw new Error('unknown colour source "' + name + '"'); return registry[name]; },
    names: () => Object.keys(registry),
  };
  gf.sources.register(presets);
})();
