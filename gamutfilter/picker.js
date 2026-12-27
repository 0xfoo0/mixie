// A Photoshop-style colour picker: a square for saturation (left to right) and brightness (bottom to top) of the current hue, and a vertical hue strip on its
// right (red at the top, hue growing downwards, like the mixing tool's picker). Pure widget: PM.gf.picker.create({ onChange(hsb) }) -> { element, set(hsb), get() };
// hsb = [hue 0-360, saturation 0-100, brightness 0-100] (floats; the hue of a grey or of black is whatever the picker was last given, so it does not jump).
// onChange fires while the user drags or uses the arrow keys, never for set(). Which colour it edits is the page's business (ui.js links it to the active primary).
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const C = PM.color;

  function create(opts) {
    const root = document.createElement('div');
    root.className = 'pk';
    root.innerHTML = '<div class="pk-sv" tabindex="0" role="application" aria-label="Saturation and brightness: arrow keys move, shift for bigger steps"><span class="pk-sv-h"></span></div>' +
      '<div class="pk-hue" tabindex="0" role="slider" aria-label="Hue" aria-valuemin="0" aria-valuemax="360"><span class="pk-hue-h"></span></div>';
    const sv = root.querySelector('.pk-sv'), svH = root.querySelector('.pk-sv-h'), hue = root.querySelector('.pk-hue'), hueH = root.querySelector('.pk-hue-h');
    let st = [24, 70, 90];

    function render() {
      sv.style.backgroundColor = C.rgbToHex(C.hsbToRgb([st[0], 100, 100]));
      svH.style.left = st[1] + '%'; svH.style.top = 100 - st[2] + '%';
      hueH.style.top = (st[0] / 360) * 100 + '%';
      hue.setAttribute('aria-valuenow', String(Math.round(st[0])));
    }
    const emit = () => { render(); if (opts && opts.onChange) opts.onChange(st.slice()); };

    function drag(el, fn) {
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        el.focus();
        try { el.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events have no active pointer */ }
        fn(e);
        const move = (ev) => fn(ev);
        const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
        el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
      });
    }
    drag(sv, (e) => {
      const r = sv.getBoundingClientRect();
      st[1] = C.clamp(((e.clientX - r.left) / r.width) * 100, 0, 100);
      st[2] = C.clamp(100 - ((e.clientY - r.top) / r.height) * 100, 0, 100);
      emit();
    });
    drag(hue, (e) => {
      const r = hue.getBoundingClientRect();
      st[0] = C.clamp(((e.clientY - r.top) / r.height) * 360, 0, 360);
      emit();
    });
    sv.addEventListener('keydown', (e) => {
      const d = e.shiftKey ? 10 : 1, k = e.key;
      if (k === 'ArrowLeft') st[1] = C.clamp(st[1] - d, 0, 100);
      else if (k === 'ArrowRight') st[1] = C.clamp(st[1] + d, 0, 100);
      else if (k === 'ArrowUp') st[2] = C.clamp(st[2] + d, 0, 100);
      else if (k === 'ArrowDown') st[2] = C.clamp(st[2] - d, 0, 100);
      else return;
      e.preventDefault(); emit();
    });
    hue.addEventListener('keydown', (e) => {
      const d = e.shiftKey ? 10 : 1, k = e.key;
      if (k === 'ArrowUp' || k === 'ArrowLeft') st[0] = C.clamp(st[0] - d, 0, 360);
      else if (k === 'ArrowDown' || k === 'ArrowRight') st[0] = C.clamp(st[0] + d, 0, 360);
      else return;
      e.preventDefault(); emit();
    });
    render();
    return { element: root, set(hsb) { st = hsb.slice(); render(); }, get() { return st.slice(); } };
  }

  gf.picker = { create };
})();
