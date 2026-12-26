// Colour-slot widgets. A widget is { element, getPick(), setPick(v), onChange(fn), validate() -> message | '' }, so that a hex field or a
// wheel picker can replace the menu later without the page controller changing. getPick() is what goes into a selection's `primaries`
// (an id of the colour source's catalog; a later widget may return something else that its source understands).
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});

  // A menu of catalog entries [{ id, name, hex }] with a swatch. opts: { label, value (id) }
  function presetMenu(catalog, opts) {
    const root = document.createElement('label');
    root.className = 'slot';
    const title = document.createElement('span');
    title.className = 'slot-name'; title.textContent = opts.label;
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    const select = document.createElement('select');
    catalog.forEach((c) => {
      const op = document.createElement('option');
      const rgb = PM.color.hexToRgb(c.hex);
      op.value = c.id; op.textContent = c.name + ' (' + rgb.join(', ') + ')';
      select.appendChild(op);
    });
    root.appendChild(title); root.appendChild(swatch); root.appendChild(select);
    const listeners = [];
    function paintSwatch() {
      const c = catalog.find((x) => x.id === select.value);
      swatch.style.background = c ? c.hex : 'transparent';
      swatch.title = c ? c.hex : '';
    }
    select.addEventListener('change', () => { paintSwatch(); listeners.forEach((fn) => fn()); });
    if (opts.value !== undefined) select.value = opts.value;
    paintSwatch();
    return {
      element: root,
      getPick: () => select.value,
      setPick(v) { select.value = v; paintSwatch(); },
      onChange(fn) { listeners.push(fn); },
      validate: () => (select.value ? '' : 'Pick a colour.'),
    };
  }

  gf.inputs = { presetMenu };
})();
