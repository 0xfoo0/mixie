// Colour-slot widgets. A widget is { element, getPick(), setPick(v), getColor(), onChange(fn), validate() -> message | '' }, so that other widgets
// (a hex field, ...) can replace the menu without the page controller changing.
//   getPick()  is what goes into a selection's `primaries`: the id of a catalog colour (a string), or, for a colour that is not in the catalog (dragged on the
//              wheel, or its brightness changed with the slider), a custom pick { hex, h, s, v, ph, ps }: hex = the colour, v = its lightness (what the slider
//              shows), h / s = where it is on the wheel, ph / ps = where the user asked it to be (they differ when the colour cannot exist there at that lightness).
//   getColor() -> { name, hex, hs?, v, custom } for drawing: hs = [angle, radius share * 100] of a custom colour, v = lightness 0-1.
// A slot is a menu of catalog entries [{ id, name, hex }], a swatch and a brightness slider. While the slot holds a custom colour the menu shows its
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
    const title = document.createElement('span');
    title.className = 'slot-name'; title.textContent = opts.label;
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
    root.appendChild(title); root.appendChild(swatch); root.appendChild(wrap); root.appendChild(slider);
    const listeners = [];
    let custom = null; // { hex, h, s, v, ph, ps } while the slot holds a custom colour

    const presetColor = () => catalog.find((x) => x.id === select.value);
    function refresh() {
      if (custom) {
        select.selectedIndex = -1;
        overlay.textContent = '(' + C.hexToRgb(custom.hex).join(', ') + ')'; overlay.hidden = false;
        select.setAttribute('aria-label', 'Colour ' + overlay.textContent + ' (custom); pick a preset here to replace it');
        swatch.style.background = custom.hex; swatch.title = custom.hex;
        slider.value = String(Math.round(custom.v * SLIDER_MAX));
      } else {
        overlay.hidden = true; select.removeAttribute('aria-label');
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

  gf.inputs = { presetMenu };
})();
