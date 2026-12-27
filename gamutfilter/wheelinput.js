// Dragging the selected colours on the wheel (DOM events only; the maths is pure, in PM.gf.wheel). Attach to the wheel canvas:
//   attach(canvas, { info() -> canvasInfo of the last draw, onDrag(index, colour) with colour = { rgb, hex, h, s }, onRelease(index) (optional, after the last
//                    onDrag), space })
// A press within reach of a selected dot (12 CSS px for a mouse, 22 for a finger) picks it up; moving sets the colour the wheel shows under the pointer (h, s =
// the place under the pointer, clamped just inside the rim, so a dot can be put anywhere on the disc); releasing keeps it. The unselected colours are not
// draggable. Brightness is set with the colour picker, not here. Redraws are limited to one per animation frame.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});

  function attach(canvas, hooks) {
    let drag = null, pending = null, frame = 0;

    function local(e) { // the pointer in the canvas's own CSS pixels, whatever size the page shows it at
      const rect = canvas.getBoundingClientRect(), info = hooks.info();
      return [((e.clientX - rect.left) * info.width) / rect.width, ((e.clientY - rect.top) * info.height) / rect.height];
    }
    // A finger that lands on a dot drags it instead of scrolling the page; a finger anywhere else on the canvas (the names beside the wheel, empty disc) scrolls the
    // page as usual, so a thumb scrolling past the wheel cannot pick a colour. (touch-action would have to be 'none' for the whole canvas to do this in CSS.)
    canvas.addEventListener('touchstart', (e) => {
      const info = hooks.info();
      if (!info || e.touches.length !== 1) return;
      const pt = local(e.touches[0]);
      if (gf.wheel.pickDot(info, pt[0], pt[1], gf.config.hitRadiusTouch) >= 0) e.preventDefault();
    }, { passive: false });
    const radius = (e) => (e.pointerType === 'touch' || e.pointerType === 'pen' ? gf.config.hitRadiusTouch : gf.config.hitRadiusMouse);

    function apply() {
      frame = 0;
      if (!drag || !pending) return;
      const info = hooks.info(), p = gf.wheel.pointerToDisc(info, pending[0], pending[1]), c = gf.wheel.colorAt(p.x, p.y, undefined, hooks.space);
      pending = null;
      hooks.onDrag(drag.index, { rgb: c.rgb, hex: c.hex, h: c.h, s: c.s });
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
      drag = { index: i, pointerId: e.pointerId };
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
