// Dragging the selected colours on the wheel (DOM events only; the maths is pure, in PM.gf.wheel). Attach to the wheel canvas:
//   attach(canvas, { info() -> canvasInfo of the last draw, dots() -> [{ v (brightness 0-100 kept while dragging) }] in the order of info.positions,
//                    onDrag(index, colour) with colour = { hex, h, s, v, ph, ps }, onRelease(index) (optional, after the last onDrag), space })
// A press within reach of a selected dot (12 CSS px for a mouse, 22 for a finger) picks it up; moving sets the colour under the pointer (hue and saturation
// from the position, the lightness (the slot's slider value) never changes; clamped at the rim; where that chroma does not exist at that lightness
// the dot stops at the nearest place where it does); releasing keeps it. The unselected colours are not draggable. Redraws are limited to one
// per animation frame.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});

  function attach(canvas, hooks) {
    let drag = null, pending = null, frame = 0;
    canvas.style.touchAction = 'none'; // a finger on the wheel drags a dot instead of scrolling the page

    function local(e) { // the pointer in the canvas's own CSS pixels, whatever size the page shows it at
      const rect = canvas.getBoundingClientRect(), info = hooks.info();
      return [((e.clientX - rect.left) * info.width) / rect.width, ((e.clientY - rect.top) * info.height) / rect.height];
    }
    const radius = (e) => (e.pointerType === 'touch' || e.pointerType === 'pen' ? gf.config.hitRadiusTouch : gf.config.hitRadiusMouse);

    function apply() {
      frame = 0;
      if (!drag || !pending) return;
      const info = hooks.info(), p = gf.wheel.pointerToDisc(info, pending[0], pending[1]), c = gf.wheel.colorAt(p.x, p.y, drag.v, hooks.space);
      pending = null;
      hooks.onDrag(drag.index, { hex: c.hex, h: c.h, s: c.s, v: c.v, ph: c.ph, ps: c.ps });
    }
    function schedule() {
      if (frame) return;
      frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(apply) : setTimeout(apply, 16);
    }

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      const info = hooks.info(), pt = local(e), i = info ? gf.wheel.pickDot(info, pt[0], pt[1], radius(e)) : -1;
      if (i < 0) return;
      e.preventDefault();
      const dots = hooks.dots();
      drag = { index: i, v: dots[i].v, pointerId: e.pointerId };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events have no active pointer */ }
      canvas.style.cursor = 'grabbing';
      pending = pt; apply(); // the dot jumps to the pointer at once
    });
    canvas.addEventListener('pointermove', (e) => {
      if (drag) { pending = local(e); schedule(); return; }
      const info = hooks.info(); // hover: show that a dot can be picked up
      if (!info) return;
      const pt = local(e);
      canvas.style.cursor = gf.wheel.pickDot(info, pt[0], pt[1], radius(e)) >= 0 ? 'grab' : '';
    });
    function end(e) {
      if (!drag) return;
      if (pending) apply();
      try { canvas.releasePointerCapture(drag.pointerId); } catch (err) { /* ignore */ }
      const done = drag.index;
      drag = null; pending = null;
      canvas.style.cursor = '';
      if (hooks.onRelease) hooks.onRelease(done);
    }
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    return { get dragging() { return !!drag; } };
  }

  gf.wheelinput = { attach };
})();
