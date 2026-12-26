// The colour wheel of the results: a disc of colours with the chosen primaries marked, the triangle joining them, and everything outside
// the triangle dimmed. Split so that nearly all of it is DOM-free (and testable in Node):
//   spaces.hsb        a wheel space { name, toXY(rgb) -> [x, y], fromXY(x, y) -> rgb | null } on the unit disc (y up). HSB like the mixing tool's
//                     picker: hue = angle (red at the top, clockwise), saturation = radius, brightness 100%. Another space (Oklch...) is another object.
//   triangleRegion    the lit region as { inside(x, y), area, degenerate }; any other region with the same shape can replace it
//                     (e.g. the footprint the gamut table really reaches).
//   layout            primaries [{ name, hex }] -> points on the disc + the region
//   renderPixels      RGBA array of the wheel (no canvas needed)
//   layerPixels       the two full-disc layers (lit, dimmed) a draw is composed from, cached
//   draw              the only canvas code: composes the layers, then lines + dots + names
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

  // Points of extra colours (the ones not selected) on the same disc: [{ name, hex, x, y }]
  function placeDots(list, space) {
    space = space || hsb;
    return list.map((p) => { const xy = space.toXY(C.hexToRgb(p.hex)); return { name: p.name, hex: p.hex, x: xy[0], y: xy[1] }; });
  }

  // Label rectangles { x, y, w, h, fixed }: fixed ones stay where they are; each other one tries its own place, then moves down/up in steps of
  // 14 px until it overlaps no earlier rectangle (fixed ones first); if nothing fits within 3 steps it is hidden (hidden = true). Mutates and returns items.
  // Rectangles are kept inside [4, height - 4] vertically.
  function nudgeLabels(items, height) {
    const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const placed = items.filter((it) => it.fixed);
    items.filter((it) => !it.fixed).forEach((it) => {
      const y0 = it.y;
      let ok = false;
      for (const d of [0, 14, -14, 28, -28, 42, -42]) {
        const y = Math.max(4, Math.min(height - 4 - it.h, y0 + d)), cand = { x: it.x, y, w: it.w, h: it.h };
        if (!placed.some((q) => hit(cand, q))) { it.y = y; ok = true; break; }
      }
      if (ok) placed.push(it); else { it.y = y0; it.hidden = true; }
    });
    return items;
  }

  // The two full-disc layers every draw is composed from: the wheel at full strength and the wheel dimmed. Rendered once per (pixel size, space, dim)
  // with renderPixels and cached, so a redraw (a menu change, later a drag) costs a few milliseconds instead of a pixel-by-pixel render
  // (94 ms at 360 px, 321 ms at 720 px). Pure (no canvas): { lit, dim } RGBA arrays of size * size pixels.
  const layerCache = new Map();
  function layerPixels(size, opts) {
    const space = (opts && opts.space) || hsb, dim = opts && opts.dim !== undefined ? opts.dim : gf.config.wheelDim, key = space.name + '|' + size + '|' + dim;
    if (!layerCache.has(key)) {
      if (layerCache.size >= 6) layerCache.delete(layerCache.keys().next().value);
      layerCache.set(key, {
        lit: renderPixels(size, { space, region: { inside: () => true }, dim }),
        dim: renderPixels(size, { space, region: { inside: () => false }, dim }),
      });
    }
    return layerCache.get(key);
  }
  const canvasCache = new Map(); // the same layers as canvases (drawImage is what a redraw uses)
  function layerCanvases(size, opts) {
    const space = (opts && opts.space) || hsb, dim = opts && opts.dim !== undefined ? opts.dim : gf.config.wheelDim, key = space.name + '|' + size + '|' + dim;
    if (!canvasCache.has(key)) {
      if (canvasCache.size >= 6) canvasCache.delete(canvasCache.keys().next().value);
      const px = layerPixels(size, opts), make = (data) => {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), size, size), 0, 0);
        return c;
      };
      canvasCache.set(key, { lit: make(px.lit), dim: make(px.dim) });
    }
    return canvasCache.get(key);
  }

  // canvas: the page's <canvas>. Draws a (size + 2 * side margin) wide picture so the names fit beside the wheel.
  // opts: { size (CSS px), dim, space, others: [{ name, hex }] (colours that are not selected: small dots without lines) }. Composition: the dimmed layer, then the full-strength layer replacing it inside the triangle (clipped, so the
  // canvas anti-aliases the edge), then the three lines, the dots and the names. Returns the layout (with .canvasInfo for tests).
  function draw(canvas, primaries, opts) {
    const o = Object.assign({ size: gf.config.wheelSize, dim: gf.config.wheelDim, space: hsb }, opts || {});
    const lay = layout(primaries, o.space), size = o.size, padX = 130, padY = 28, W = size + 2 * padX, H = size + 2 * padY;
    const dpr = Math.max(1, Math.round(window.devicePixelRatio || 1)), D = size * dpr;
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
    canvas.style.width = W + 'px';
    const ctx = canvas.getContext('2d'), layers = layerCanvases(D, { space: o.space, dim: o.dim });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(layers.dim, padX * dpr, padY * dpr);
    const cx = padX + size / 2, cy = padY + size / 2, R = size / 2;
    const pos = lay.points.map((q) => [cx + q.x * R, cy - q.y * R]);
    if (!lay.region.degenerate) {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.beginPath();
      pos.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.closePath();
      ctx.clip();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(layers.lit, padX * dpr, padY * dpr);
      ctx.restore();
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pos.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 5; ctx.stroke();
    ctx.strokeStyle = '#222'; ctx.lineWidth = 2; ctx.stroke();
    // the colours that are not selected: small dots, no lines, drawn under the selected ones
    const others = placeDots(o.others || [], o.space), opos = others.map((q) => [cx + q.x * R, cy - q.y * R]);
    const dot = (p, r, hex) => {
      ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
      ctx.fillStyle = hex; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = r > 6 ? 3 : 2; ctx.stroke();
      ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
      ctx.strokeStyle = '#222'; ctx.lineWidth = 1; ctx.stroke();
    };
    others.forEach((q, i) => dot(opos[i], 5, q.hex));
    lay.points.forEach((q, i) => dot(pos[i], 8, q.hex));
    // names: the selected ones first (fixed), the others move out of their way
    ctx.font = '13px system-ui, -apple-system, "Segoe UI", sans-serif'; ctx.textBaseline = 'middle';
    const labelFor = (q, p, gap, font) => {
      ctx.font = font;
      const len = Math.hypot(q.x, q.y) || 1, dx = q.x / len, dy = -q.y / len, w = ctx.measureText(q.name).width;
      let tx = p[0] + dx * gap + (dx >= 0 ? 0 : -w), ty = p[1] + dy * gap;
      tx = Math.max(4, Math.min(W - 4 - w, tx)); ty = Math.max(10, Math.min(H - 10, ty));
      return { name: q.name, x: tx, y: ty - 8, w, h: 16, font };
    };
    const items = lay.points.map((q, i) => Object.assign(labelFor(q, pos[i], 15, '13px system-ui, -apple-system, "Segoe UI", sans-serif'), { fixed: true }))
      .concat(others.map((q, i) => Object.assign(labelFor(q, opos[i], 10, '11px system-ui, -apple-system, "Segoe UI", sans-serif'), { fixed: false })));
    nudgeLabels(items, H);
    items.forEach((it) => {
      if (it.hidden) return;
      ctx.font = it.font;
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.strokeText(it.name, it.x, it.y + 8);
      ctx.fillStyle = it.fixed ? '#111' : '#666'; ctx.fillText(it.name, it.x, it.y + 8);
    });
    lay.others = others;
    lay.canvasInfo = { width: W, height: H, padX, padY, size, dpr, positions: pos, otherPositions: opos, labels: items.map((it) => ({ name: it.name, x: it.x, y: it.y, w: it.w, h: it.h, fixed: it.fixed, hidden: !!it.hidden })) };
    return lay;
  }

  gf.wheel = { spaces: { hsb }, triangleRegion, layout, placeDots, nudgeLabels, renderPixels, layerPixels, draw };
})();
