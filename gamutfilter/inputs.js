// Colour-slot widgets. A widget is { element, getPick(), getColor(), getHsb(), setHsb(hsb), setRgb(rgb), onChange(fn), onActivate(fn), setActive(on), validate() }.
//   getPick()  is what goes into a selection's `primaries`: the id of a catalog colour (a string), or, for a colour that is not in the catalog (typed as r, g, b or
//              set with the colour picker), a custom pick { hex, hsb }: hex = the colour, hsb = the hue / saturation / brightness the picker shows for it.
//   getColor() -> { name, hex, custom, id? } for drawing the wheel.
// A primary's row is: a swatch with the colour, a menu of the catalog entries [{ id, name, hex }], and three integer fields R, G, B (0-255). The three ways to set the
// colour are linked: choosing a preset in the menu fills the fields (and the picker, if this row is the active one); typing numbers or using the picker makes the colour a
// custom one: the menu then shows its "(r, g, b)" text with no entry selected (selectedIndex -1) and no entry added, so the list is exactly what it was at the start, and
// picking any entry, the one it was on before included, fires a normal change event and makes the row a preset again. A press or focus anywhere in the row makes it the
// one the colour picker edits (onActivate); setActive marks it.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const C = PM.color;

  // keeps the hue (and saturation) the picker had when the new colour is a grey or black, where they are undefined, so the picker's handles do not jump
  function hsbOf(rgb, prev) {
    const q = C.rgbToHsb(rgb);
    if (prev && q[2] === 0) { q[0] = prev[0]; q[1] = prev[1]; } else if (prev && q[1] === 0) q[0] = prev[0];
    return q;
  }

  // opts: { label, value (id) }
  function presetMenu(catalog, opts) {
    const root = document.createElement('div');
    root.className = 'slot primary';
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
    const overlay = document.createElement('span'); // the text shown while the row holds a custom colour
    overlay.className = 'custom-text'; overlay.hidden = true; overlay.setAttribute('aria-hidden', 'true');
    wrap.appendChild(select); wrap.appendChild(overlay);
    select.setAttribute('aria-label', opts.label + ' colour'); // the label is not shown (the rows are self-explanatory) but read out
    const rgbBox = document.createElement('span');
    rgbBox.className = 'rgb';
    const fields = ['R', 'G', 'B'].map((ch) => {
      const lab = document.createElement('label'), inp = document.createElement('input');
      lab.className = 'ch'; lab.appendChild(document.createTextNode(ch));
      inp.type = 'number'; inp.min = '0'; inp.max = '255'; inp.step = '1'; inp.inputMode = 'numeric'; inp.className = 'rgb-' + ch.toLowerCase();
      inp.setAttribute('aria-label', opts.label + ' colour, ' + { R: 'red', G: 'green', B: 'blue' }[ch] + ' 0 to 255');
      lab.appendChild(inp); rgbBox.appendChild(lab);
      return inp;
    });
    root.appendChild(swatch); root.appendChild(wrap); root.appendChild(rgbBox);
    const listeners = [], activators = [];
    let custom = null; // { hex, hsb } while the row holds a custom colour

    const presetColor = () => catalog.find((x) => x.id === select.value);
    const currentRgb = () => C.hexToRgb(custom ? custom.hex : presetColor().hex);
    // keep: the field being typed in (its text is left alone so the cursor does not jump)
    function refresh(keep) {
      const rgb = currentRgb();
      if (custom) {
        select.selectedIndex = -1;
        overlay.textContent = '(' + rgb.join(', ') + ')'; overlay.hidden = false;
        select.setAttribute('aria-label', opts.label + ' colour ' + overlay.textContent + ' (custom); pick a preset here to replace it');
      } else {
        overlay.hidden = true; select.setAttribute('aria-label', opts.label + ' colour');
      }
      const hex = C.rgbToHex(rgb);
      swatch.style.background = hex; swatch.title = hex;
      fields.forEach((f, i) => { if (f !== keep) f.value = String(rgb[i]); });
    }
    const fire = () => listeners.forEach((fn) => fn());
    select.addEventListener('change', () => { custom = null; refresh(); fire(); });
    if (opts.value !== undefined) select.value = opts.value;
    refresh();

    function setRgb(rgb, keep) {
      const prev = custom ? custom.hsb : C.rgbToHsb(currentRgb());
      custom = { hex: C.rgbToHex(rgb), hsb: hsbOf(rgb, prev) };
      refresh(keep); fire();
    }
    // typing: an empty or half-typed field changes nothing; a number is clamped to 0-255 and taken at once
    fields.forEach((f, i) => {
      f.addEventListener('input', () => {
        const n = parseInt(f.value, 10);
        if (!isFinite(n)) return;
        const v = Math.max(0, Math.min(255, n));
        if (v !== n || /[.eE]/.test(f.value)) f.value = String(v); // out of range, or not a whole number: show what is taken
        const rgb = currentRgb();
        if (rgb[i] === v && custom) return;
        rgb[i] = v;
        setRgb(rgb, f);
      });
      f.addEventListener('change', () => refresh()); // leaving a field writes the number back in its plain form (an empty field gets the colour's value again)
    });
    const activate = () => activators.forEach((fn) => fn());
    root.addEventListener('pointerdown', activate);
    root.addEventListener('focusin', activate);
    return {
      element: root,
      getPick: () => (custom ? { hex: custom.hex, hsb: custom.hsb.slice() } : select.value),
      isCustom: () => !!custom,
      getRgb: () => currentRgb(),
      setRgb(rgb) { setRgb(rgb); },
      getHsb: () => (custom ? custom.hsb.slice() : C.rgbToHsb(currentRgb())),
      setHsb(hsb) { const rgb = C.hsbToRgb(hsb).map(Math.round); custom = { hex: C.rgbToHex(rgb), hsb: hsb.slice() }; refresh(); fire(); },
      setPick(v) { if (typeof v === 'string') { custom = null; select.value = v; refresh(); } else { custom = { hex: C.rgbToHex(C.hexToRgb(v.hex)), hsb: v.hsb || C.rgbToHsb(C.hexToRgb(v.hex)) }; refresh(); } },
      setActive(on) { root.classList.toggle('active', !!on); },
      getColor() {
        if (custom) return { name: 'Custom (' + C.hexToRgb(custom.hex).join(', ') + ')', hex: custom.hex, custom: true };
        const c = presetColor();
        return c ? { name: c.name, hex: c.hex, custom: false, id: c.id } : null;
      },
      onChange(fn) { listeners.push(fn); },
      onActivate(fn) { activators.push(fn); },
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
