// Colour-slot widgets. A widget is { element, getPick(), setPick(v), getColor(), onChange(fn), validate() -> message | '' }, so that other widgets
// (a hex field, ...) can replace the menu without the page controller changing.
//   getPick()  is what goes into a selection's `primaries`: the id of a catalog colour (a string), or, for a colour that is not in the catalog (dragged on the
//              wheel, or its brightness changed with the slider), a custom pick { hex, h, s, v, ph, ps }: hex = the colour, v = its lightness (what the slider
//              shows), h / s = where it is on the wheel, ph / ps = where the user asked it to be (they differ when the colour cannot exist there at that lightness).
//   getColor() -> { name, hex, hs?, v, custom } for drawing: hs = [angle, radius share * 100] of a custom colour, v = lightness 0-1.
// A slot (one row: swatch, menu, slider; its label is only for screen readers) is a menu of catalog entries [{ id, name, hex }], a swatch and a brightness slider. While the slot holds a custom colour the menu shows its
// "(r, g, b)" text, but no entry is selected (selectedIndex -1) and no entry is added: the list is exactly what it was at the start, and picking any
// entry, the one it was on before included, fires a normal change event and makes the slot a preset again. The slider shows the lightness of the colour
// (a preset's own at the start); moving it makes the colour a custom one: same place on the wheel, new lightness.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const C = PM.color;
  const SLIDER_MAX = 1000; // the slider holds lightness * 1000

  // opts: { label, value (id) }
  function presetMenu(catalog, opts) {
    const space = () => gf.wheel.defaultSpace();
    const root = document.createElement('label');
    root.className = 'slot';
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    const wrap = document.createElement('span');
    wrap.className = 'select-wrap';
    const select = document.createElement('select');
    catalog.forEach((c) => {
      const op = document.createElement('option');
      op.value = c.id; op.textContent = c.name + ' (' + C.hexToRgb(c.hex).join(', ') + ')';
      select.appendChild(op);
    });
    const overlay = document.createElement('span'); // the text shown while the slot holds a custom colour
    overlay.className = 'custom-text'; overlay.hidden = true; overlay.setAttribute('aria-hidden', 'true');
    wrap.appendChild(select); wrap.appendChild(overlay);
    const slider = document.createElement('input');
    slider.type = 'range'; slider.className = 'bright'; slider.min = '0'; slider.max = String(SLIDER_MAX); slider.step = '1';
    slider.setAttribute('aria-label', 'Brightness of ' + opts.label.toLowerCase());
    select.setAttribute('aria-label', opts.label + ' colour'); // the label is not shown (the rows are self-explanatory) but read out
    root.appendChild(swatch); root.appendChild(wrap); root.appendChild(slider);
    const listeners = [];
    let custom = null; // { hex, h, s, v, ph, ps } while the slot holds a custom colour

    const presetColor = () => catalog.find((x) => x.id === select.value);
    function refresh() {
      if (custom) {
        select.selectedIndex = -1;
        overlay.textContent = '(' + C.hexToRgb(custom.hex).join(', ') + ')'; overlay.hidden = false;
        select.setAttribute('aria-label', opts.label + ' colour ' + overlay.textContent + ' (custom); pick a preset here to replace it');
        swatch.style.background = custom.hex; swatch.title = custom.hex;
        slider.value = String(Math.round(custom.v * SLIDER_MAX));
      } else {
        overlay.hidden = true; select.setAttribute('aria-label', opts.label + ' colour');
        const c = presetColor();
        swatch.style.background = c ? c.hex : 'transparent'; swatch.title = c ? c.hex : '';
        slider.value = String(c ? Math.round(space().valueOf(C.hexToRgb(c.hex)) * SLIDER_MAX) : 0); // a preset shows its own brightness
      }
      slider.title = 'Lightness ' + (Number(slider.value) / SLIDER_MAX).toFixed(2);
    }
    const fire = () => listeners.forEach((fn) => fn());
    select.addEventListener('change', () => { custom = null; refresh(); fire(); });
    if (opts.value !== undefined) select.value = opts.value;
    refresh();

    const norm = (c) => ({ hex: C.rgbToHex(C.hexToRgb(c.hex)), h: c.h, s: c.s, v: c.v, ph: c.ph === undefined ? c.h : c.ph, ps: c.ps === undefined ? c.s : c.ps });
    function setCustom(c) { custom = norm(c); refresh(); fire(); }
    // where the colour was asked to be on the wheel: [angle, radius share * 100] (a preset's own place for a preset)
    function place() {
      if (custom && custom.ph !== undefined) return [custom.ph, custom.ps];
      const c = presetColor(), xy = space().toXY(C.hexToRgb(c.hex));
      return space().hueSat(xy[0], xy[1]);
    }
    // the slider: same place on the wheel, new lightness; the colour becomes a custom one
    slider.addEventListener('input', () => {
      const L = Number(slider.value) / SLIDER_MAX, p = place(), xy = space().xyOf(p[0], p[1]), c = gf.wheel.colorAt(xy[0], xy[1], L);
      custom = { hex: c.hex, h: c.h, s: c.s, v: L, ph: p[0], ps: p[1] };
      refresh(); fire();
    });
    return {
      element: root,
      getPick: () => (custom ? Object.assign({}, custom) : select.value),
      setPick(v) { if (typeof v === 'string') { custom = null; select.value = v; refresh(); } else { custom = norm(v); refresh(); } },
      setCustom,
      isCustom: () => !!custom,
      getColor() {
        if (custom) {
          const rgb = C.hexToRgb(custom.hex);
          return { name: 'Custom (' + rgb.join(', ') + ')', hex: custom.hex, hs: custom.h === undefined ? undefined : [custom.h, custom.s], v: custom.v === undefined ? space().valueOf(rgb) : custom.v, custom: true };
        }
        const c = presetColor();
        return c ? { name: c.name, hex: c.hex, v: space().valueOf(C.hexToRgb(c.hex)), custom: false, id: c.id } : null;
      },
      onChange(fn) { listeners.push(fn); },
      validate: () => (custom || select.value ? '' : 'Pick a colour.'),
    };
  }

  // The black paint, as a row like the primaries: a swatch with its colour, a menu "Include black paint" / "No black paint", and a slider that sets how dark
  // the black is (its Oklab lightness x 1000, from 0 = true black up to 500). The slider is greyed out and the swatch faded with "No black paint". Moving
  // the slider makes the black a custom colour (same place on the wheel, new lightness: Ivory Black is a warm near-neutral), shown in the menu as
  // "Black paint (r, g, b)" with nothing selected, as with the primaries; picking either entry replaces it (Include = the preset black again).
  // opts: { preset: { name, hex } | null (the black of presets.js), on (start with black included) }
  // getBlack() -> false (no black paint) | true (the preset) | a custom pick { hex, h, s, v, ph, ps }  (this is selection.black)
  const BLACK_MAX = 500;
  function blackMenu(opts) {
    const space = () => gf.wheel.defaultSpace(), preset = opts.preset;
    const root = document.createElement('label');
    root.className = 'slot black-slot';
    const swatch = document.createElement('span');
    swatch.className = 'swatch'; swatch.id = 'blackSwatch';
    const wrap = document.createElement('span');
    wrap.className = 'select-wrap';
    const select = document.createElement('select');
    select.id = 'blackSel';
    [['include', 'Include black paint'], ['none', 'No black paint']].forEach((o) => {
      if (o[0] === 'include' && !preset) return; // no black in presets.js: only "No black paint"
      const op = document.createElement('option');
      op.value = o[0]; op.textContent = o[1];
      select.appendChild(op);
    });
    const overlay = document.createElement('span');
    overlay.className = 'custom-text'; overlay.hidden = true; overlay.setAttribute('aria-hidden', 'true');
    wrap.appendChild(select); wrap.appendChild(overlay);
    const slider = document.createElement('input');
    slider.type = 'range'; slider.className = 'bright'; slider.id = 'blackBright'; slider.min = '0'; slider.max = String(BLACK_MAX); slider.step = '1';
    slider.setAttribute('aria-label', 'How dark the black paint is');
    root.appendChild(swatch); root.appendChild(wrap); root.appendChild(slider);
    const listeners = [];
    let custom = null;
    const presetL = preset ? space().valueOf(C.hexToRgb(preset.hex)) : 0.2;
    const noBlack = () => select.value === 'none' && !custom;

    function refresh() {
      const off = noBlack();
      if (custom) {
        select.selectedIndex = -1;
        overlay.textContent = 'Black paint (' + C.hexToRgb(custom.hex).join(', ') + ')'; overlay.hidden = false;
        select.setAttribute('aria-label', overlay.textContent + ' (custom); pick an entry here to replace it');
        swatch.style.background = custom.hex; swatch.title = custom.hex;
        slider.value = String(Math.round(custom.v * 1000));
      } else {
        overlay.hidden = true; select.setAttribute('aria-label', 'Black paint');
        swatch.style.background = preset ? preset.hex : '#000'; swatch.title = preset ? preset.hex : '';
        slider.value = String(Math.round(presetL * 1000));
      }
      swatch.style.opacity = off ? '0.3' : '1';
      slider.disabled = off;
      slider.title = off ? 'No black paint' : 'Lightness ' + (Number(slider.value) / 1000).toFixed(2);
    }
    const fire = () => listeners.forEach((fn) => fn());
    select.addEventListener('change', () => { custom = null; refresh(); fire(); });
    if (!opts.on || !preset) select.value = 'none';
    refresh();
    slider.addEventListener('input', () => {
      if (noBlack()) return;
      const L = Number(slider.value) / 1000;
      let p;
      if (custom) p = [custom.ph, custom.ps];
      else { const xy = space().toXY(C.hexToRgb(preset.hex)); p = space().hueSat(xy[0], xy[1]); }
      const xy = space().xyOf(p[0], p[1]), c = gf.wheel.colorAt(xy[0], xy[1], L);
      custom = { hex: c.hex, h: c.h, s: c.s, v: L, ph: p[0], ps: p[1] };
      refresh(); fire();
    });
    return {
      element: root,
      getBlack: () => (custom ? Object.assign({}, custom) : select.value === 'include'),
      setBlack(v) { custom = v && typeof v === 'object' ? Object.assign({}, v) : null; select.value = v ? 'include' : 'none'; refresh(); },
      isOn: () => !noBlack(),
      onChange(fn) { listeners.push(fn); },
    };
  }

  gf.inputs = { presetMenu, blackMenu };
})();
