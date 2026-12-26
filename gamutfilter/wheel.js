// The colour wheel of the results: a disc of colours with the chosen primaries marked, the triangle joining them, and everything outside
// the triangle dimmed. Split so that nearly all of it is DOM-free (and testable in Node):
//   spaces.hsb        a wheel space { name, toXY(rgb) -> [x, y], fromXY(x, y) -> rgb | null } on the unit disc (y up). HSB like the mixing tool's
//                     picker: hue = angle (red at the top, clockwise), saturation = radius, brightness 100%. Another space (Oklch...) is another object.
//   triangleRegion    the lit region as { inside(x, y), area, degenerate }; any other region with the same shape can replace it
//                     (e.g. the footprint the gamut table really reaches).
//   layout            primaries [{ name, hex }] -> points on the disc + the region
//   renderPixels      RGBA array of the wheel (no canvas needed)
//   draw              the only canvas code: pixels + lines + dots + names
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const C = PM.color;

  const hsb = {
    name: 'hsb',
    toXY(rgb) {
      const q = C.rgbToHsb(rgb), r = q[1] / 100, a = (q[0] * Math.PI) / 180;
      return [r * Math.sin(a), r * Math.cos(a)];
    },
    fromXY(x, y) {
      const r = Math.hypot(x, y);
      if (r > 1) return null;
      let h = (Math.atan2(x, y) * 180) / Math.PI;
      if (h < 0) h += 360;
      return C.hsbToRgb([h, r * 100, 100]);
    },
  };

  function triangleRegion(p) {
    const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const signed = cross(p[0][0], p[0][1], p[1][0], p[1][1], p[2][0], p[2][1]);
    const area = Math.abs(signed) / 2, degenerate = area < 1e-6;
    return {
      area, degenerate,
      inside(x, y) {
        if (degenerate) return false;
        const d1 = cross(p[0][0], p[0][1], p[1][0], p[1][1], x, y);
        const d2 = cross(p[1][0], p[1][1], p[2][0], p[2][1], x, y);
        const d3 = cross(p[2][0], p[2][1], p[0][0], p[0][1], x, y);
        return (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0);
      },
    };
  }

  // primaries: [{ name, hex }] (three). Returns { points: [{ name, hex, x, y }], region }.
  function layout(primaries, space) {
    space = space || hsb;
    const points = primaries.map((p) => {
      const xy = space.toXY(C.hexToRgb(p.hex));
      return { name: p.name, hex: p.hex, x: xy[0], y: xy[1] };
    });
    return { points, region: primaries.length === 3 ? triangleRegion(points.map((q) => [q.x, q.y])) : { inside: () => false, area: 0, degenerate: true } };
  }

  const SS = 4; // sub-samples per pixel side, for smooth edges
  // opts: { space, region, dim (0..1), background [r,g,b] }. Pixels outside the disc are transparent; outside the region they are blended
  // toward the background by `dim`; the disc edge and the region edge are anti-aliased.
  function renderPixels(size, opts) {
    const space = opts.space || hsb, region = opts.region, dim = opts.dim, bg = opts.background || [255, 255, 255];
    const out = new Uint8ClampedArray(size * size * 4);
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        let nd = 0, nt = 0;
        for (let sy = 0; sy < SS; sy++) {
          for (let sx = 0; sx < SS; sx++) {
            const x = ((px + (sx + 0.5) / SS) / size) * 2 - 1, y = 1 - ((py + (sy + 0.5) / SS) / size) * 2;
            if (x * x + y * y <= 1) { nd++; if (region.inside(x, y)) nt++; }
          }
        }
        if (!nd) continue;
        let x = ((px + 0.5) / size) * 2 - 1, y = 1 - ((py + 0.5) / size) * 2;
        const r = Math.hypot(x, y);
        if (r > 1) { x /= r * (1 + 1e-9); y /= r * (1 + 1e-9); } // a pixel only partly inside the disc takes the colour of the nearest point of the rim
        const rgb = space.fromXY(x, y), lit = nt / nd, o = (py * size + px) * 4;
        for (let c = 0; c < 3; c++) {
          const faded = rgb[c] * (1 - dim) + bg[c] * dim;
          out[o + c] = Math.round(faded * (1 - lit) + rgb[c] * lit);
        }
        out[o + 3] = Math.round((255 * nd) / (SS * SS));
      }
    }
    return out;
  }

  // canvas: the page's <canvas>. Draws a (size + 2 * side margin) wide picture so the names fit beside the wheel.
  // opts: { size (CSS px), dim, space }. Returns the layout.
  function draw(canvas, primaries, opts) {
    const o = Object.assign({ size: gf.config.wheelSize, dim: gf.config.wheelDim, space: hsb }, opts || {});
    const lay = layout(primaries, o.space), size = o.size, padX = 130, padY = 28, W = size + 2 * padX, H = size + 2 * padY;
    const dpr = Math.max(1, Math.round(window.devicePixelRatio || 1)), D = size * dpr;
    canvas.width = W * dpr; canvas.height = H * dpr;
    canvas.style.width = W + 'px';
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const px = renderPixels(D, { space: o.space, region: lay.region, dim: o.dim });
    ctx.putImageData(new ImageData(px, D, D), padX * dpr, padY * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = padX + size / 2, cy = padY + size / 2, R = size / 2;
    const pos = lay.points.map((q) => [cx + q.x * R, cy - q.y * R]);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pos.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 5; ctx.stroke();
    ctx.strokeStyle = '#222'; ctx.lineWidth = 2; ctx.stroke();
    ctx.font = '13px system-ui, -apple-system, "Segoe UI", sans-serif'; ctx.textBaseline = 'middle';
    lay.points.forEach((q, i) => {
      const p = pos[i];
      ctx.beginPath(); ctx.arc(p[0], p[1], 8, 0, Math.PI * 2);
      ctx.fillStyle = q.hex; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ctx.arc(p[0], p[1], 8, 0, Math.PI * 2);
      ctx.strokeStyle = '#222'; ctx.lineWidth = 1; ctx.stroke();
      const len = Math.hypot(q.x, q.y) || 1, dx = q.x / len, dy = -q.y / len, w = ctx.measureText(q.name).width;
      let tx = p[0] + dx * 15 + (dx >= 0 ? 0 : -w), ty = p[1] + dy * 15;
      tx = Math.max(4, Math.min(W - 4 - w, tx)); ty = Math.max(10, Math.min(H - 10, ty));
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.strokeText(q.name, tx, ty);
      ctx.fillStyle = '#111'; ctx.fillText(q.name, tx, ty);
    });
    lay.canvasInfo = { width: W, height: H, padX, padY, size, dpr, positions: pos };
    return lay;
  }

  gf.wheel = { spaces: { hsb }, triangleRegion, layout, renderPixels, draw };
})();
