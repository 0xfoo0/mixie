// The colour wheel of the results: a disc of colours with the chosen primaries marked, the triangle joining them, and everything outside
// the triangle dimmed. Split so that nearly all of it is DOM-free (and testable in Node):
//   spaces.hsb        a wheel space { name, toXY(rgb) -> [x, y], fromXY(x, y) -> rgb | null } on the unit disc (y up). HSB like the mixing tool's
//                     picker: hue = angle (red at the top, clockwise), saturation = radius, brightness 100%. Another space (Oklch...) is another object.
//   triangleRegion    the lit region as { inside(x, y), area, degenerate }; any other region with the same shape can replace it
//                     (e.g. the footprint the gamut table really reaches).
//   layout            primaries [{ name, hex }] -> points on the disc + the region
//   renderPixels      RGBA array of the wheel (no canvas needed)
//   layerPixels       the two full-disc layers (lit, dimmed) a draw is composed from, cached
//   pointerToDisc, pickDot, colorAt   the maths of dragging (pure): the point under the pointer, the dot within reach, the colour of a point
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
    // v = brightness 0-100 of the colour wanted (the disc itself is drawn at 100); null outside the disc
    fromXY(x, y, v) {
      const r = Math.hypot(x, y);
      if (r > 1 + 1e-9) return null; // (a rim point can come out a rounding error beyond 1)
      const hs = this.hueSat(x, y);
      return C.hsbToRgb([hs[0], hs[1], v === undefined ? 100 : v]);
    },
    // [hue 0-360, saturation 0-100] of a point of the disc (saturation capped at 100)
    hueSat(x, y) {
      let h = (Math.atan2(x, y) * 180) / Math.PI;
      if (h < 0) h += 360;
      return [h, Math.min(1, Math.hypot(x, y)) * 100];
    },
    xyOf(h, s) { const a = (h * Math.PI) / 180; return [(s / 100) * Math.sin(a), (s / 100) * Math.cos(a)]; },
    valueOf(rgb) { return C.rgbToHsb(rgb)[2]; }, // brightness 0-100 of a colour
  };

  // The paint wheel (the default): like a painter's colour wheel the centre is a neutral GREY (what complementary paints mix to), not white, and
  // the rim holds the most vivid colour of each hue. Light mixing (the HSB wheel above) fades to white in the centre; paint fades to grey.
  //   angle  = Oklab hue stretched so that the twelve pure hues of a standard colour wheel are exactly 30 degrees apart: yellow at the top, then clockwise
  //            orange, red (2 o'clock), rose, magenta, violet, blue (bottom), azure, cyan, spring green, green (10 o'clock), chartreuse
  //   radius = chroma as a share of the most vivid sRGB colour of that hue (1 on the rim, 0 at the centre)
  //   disc   = a straight line in Oklab from the grey (lightness config.wheelGrayL) to the vivid colour of that hue
  // Brightness (what the mixer calls a colour's lightness) is not a dimension of the disc; a dragged colour keeps its Oklab lightness `v` (0-1).
  const paint = (() => {
    // The rim: the pure colour of the standard wheel at each angle (the colour of HSB hue 60 - angle at full saturation and brightness: the most vivid
    // colours of the sRGB cube, running along its edges), so the rim changes smoothly with the angle. (Taking "the most vivid colour of each Oklab hue"
    // instead gives a rim that jumps near blue, where a tiny change of Oklab hue is a large change of colour.)
    // The angle of any colour is a piecewise-linear function of its Oklab hue through twelve reference points (the pure colours at 0, 30, ... 330
    // degrees), which keeps the round trip colour -> place -> colour exact and puts the twelve pure hues exactly 30 degrees apart.
    const N = 360, hueOf = (lab) => ((Math.atan2(lab[2], lab[1]) * 180) / Math.PI + 360) % 360;
    let rim = null, h0 = 0, U = null; // rim[H] = Oklab of the pure HSB hue H; U: the reference hues as positions on the hue axis u (below)
    const K = 12, STEP = 360 / K;      // twelve reference hues, 30 degrees apart
    const A = Array.from({ length: K + 1 }, (_, i) => i * STEP); // their wheel angles: 0 = yellow at the top, 60 red, 120 magenta, 180 blue, 240 cyan, 300 green
    function build() {
      rim = [];
      for (let H = 0; H <= N; H++) rim.push(C.rgbToOklab(C.hsbToRgb([H % 360, 100, 100])));
      h0 = hueOf(rim[0]); // pure red
      // u = Oklab hue measured from pure red, increasing. Angle i * 30 belongs to the HSB hue 60 - i * 30; the six pure hues are 60 degrees apart on
      // the wheel and the twelve 30 (Oklab itself spaces them 15 to 81 degrees apart): yellow at the top, then clockwise orange, red, rose, magenta,
      // violet, blue, azure, cyan, spring green, green, chartreuse.
      U = [];
      for (let i = 0; i < K; i++) {
        let u = (hueOf(rim[(((60 - i * STEP) % 360) + 360) % 360]) - h0 + 360) % 360;
        if (i > 0) while (u > U[i - 1]) u -= 360; // unwrap: u falls while the angle grows
        U.push(u);
      }
      while (U[0] - U[K - 1] > 360) U[K - 1] += 360;
      U.push(U[0] - 360);
      for (let i = 0; i < K; i++) if (!(U[i] > U[i + 1])) throw new Error('the reference hues are not in order on the wheel');
    }
    // wheel angle (degrees, clockwise from the top) of a point of the hue axis u, and back
    function toAngle(u) {
      if (!rim) build();
      while (u > U[0]) u -= 360;
      while (u <= U[K]) u += 360;
      let i = 0;
      while (i < K - 1 && u < U[i + 1]) i++;
      return A[i] + ((U[i] - u) / (U[i] - U[i + 1])) * STEP;
    }
    function toU(angle) {
      if (!rim) build();
      angle = ((angle % 360) + 360) % 360;
      const i = Math.min(K - 1, Math.floor(angle / STEP)), u = U[i] - ((angle - A[i]) / STEP) * (U[i] - U[i + 1]);
      return ((u % 360) + 360) % 360;
    }
    // Oklab -> float sRGB by clipping the channels (PM.color.oklabToDisplay reduces chroma at constant lightness instead, which near the sharp corners
    // of the gamut, e.g. pure blue, turns a rounding error into a visible jump of colour; here the colours are in the gamut up to rounding)
    const enc = (v) => { v = Math.min(1, Math.max(0, v)); return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055); };
    const clipRgb = (L, a, b) => C.oklabToLin(L, a, b).map(enc);
    const grayLab = () => [gf.config.wheelGrayL, 0, 0];
    // the pure colour at wheel angle `angle` (degrees): Oklab, interpolated between the 1-degree entries
    function rimLab(angle) {
      if (!rim) build();
      const H = (((60 - angle) % 360) + 360) % 360, lo = Math.floor(H), t = H - lo;
      return [0, 1, 2].map((k) => rim[lo][k] + (rim[lo + 1][k] - rim[lo][k]) * t);
    }
    const cusp = (f) => { const l = rimLab(f); return Math.hypot(l[1], l[2]); };
    function place(lab) { // [angle, radius share] of an Oklab colour
      const c = Math.hypot(lab[1], lab[2]);
      if (c < 1e-9) return [0, 0];
      const angle = toAngle((hueOf(lab) - h0 + 360) % 360);
      return [angle, Math.min(1, c / cusp(angle))];
    }
    return {
      name: 'paint',
      get table() { if (!rim) build(); return { rim, h0, knots: U.slice() }; },
      toAngle, toU,
      toXY(rgb) {
        const p = place(C.rgbToOklab(rgb)), a = (p[0] * Math.PI) / 180;
        return [p[1] * Math.sin(a), p[1] * Math.cos(a)];
      },
      // v undefined: the colour of the disc at this point. v given: the colour this point stands for AT Oklab lightness v: the hue and the chroma of the
      // point, and when that chroma does not exist at that lightness (a dark colour at the rim) the chroma is reduced to the most there is, so
      // the lightness is never changed. Float sRGB triple; null outside the disc.
      fromXY(x, y, v) {
        const d = this.fromXYDetailed(x, y, v);
        return d && d.rgb;
      },
      // the same plus where the colour really is on the wheel: { rgb, hs: [angle, radius share * 100] }; when the chroma had to be reduced the colour is
      // nearer to the centre than the point asked for, on the same ray
      fromXYDetailed(x, y, v) {
        const r = Math.hypot(x, y);
        if (r > 1 + 1e-9) return null;
        const hs = this.hueSat(x, y), rho = hs[1] / 100, rl = rimLab(hs[0]);
        if (v === undefined) {
          const g = grayLab(), lab = [g[0] + (rl[0] - g[0]) * rho, rl[1] * rho, rl[2] * rho];
          return { rgb: clipRgb(lab[0], lab[1], lab[2]), hs };
        }
        const cusp = Math.hypot(rl[1], rl[2]), want = cusp * rho, hue = ((toU(hs[0]) + (rim ? h0 : (build(), h0))) * Math.PI) / 180, ch = Math.cos(hue), sh = Math.sin(hue);
        const inGamut = (c) => { const lin = C.oklabToLin(v, c * ch, c * sh); return lin[0] >= -1e-6 && lin[0] <= 1 + 1e-6 && lin[1] >= -1e-6 && lin[1] <= 1 + 1e-6 && lin[2] >= -1e-6 && lin[2] <= 1 + 1e-6; };
        let c = want;
        if (!inGamut(want)) { // the largest chroma at this lightness and hue, by bisection (the gamut is an interval along the chroma axis)
          let lo = 0, hi = want;
          for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (inGamut(m)) lo = m; else hi = m; }
          c = lo;
        }
        return { rgb: clipRgb(v, c * ch, c * sh), hs: [hs[0], Math.min(100, cusp > 0 ? (100 * c) / cusp : 0)] };
      },
      hueSat(x, y) {
        let a = (Math.atan2(x, y) * 180) / Math.PI;
        if (a < 0) a += 360;
        return [a, Math.min(1, Math.hypot(x, y)) * 100];
      },
      xyOf(h, s) { const a = (h * Math.PI) / 180; return [(s / 100) * Math.sin(a), (s / 100) * Math.cos(a)]; },
      valueOf(rgb) { return C.rgbToOklab(rgb)[0]; }, // lightness 0-1
      rimLab, cusp, grayRgb() { return clipRgb(...grayLab()); },
    };
  })();
  const spaces = { hsb, paint };
  const defaultSpace = () => spaces[gf.config.wheelSpace] || paint;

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

  // primaries: [{ name, hex, hs? }] (three; hs = [hue, saturation] gives the exact place of a dragged colour, which its rounded hex cannot).
  // Returns { points: [{ name, hex, x, y }], region }.
  function layout(primaries, space) {
    space = space || defaultSpace();
    const points = primaries.map((p) => {
      const xy = p.hs && space.xyOf ? space.xyOf(p.hs[0], p.hs[1]) : space.toXY(C.hexToRgb(p.hex));
      return { name: p.name, hex: p.hex, x: xy[0], y: xy[1] };
    });
    return { points, region: primaries.length === 3 ? triangleRegion(points.map((q) => [q.x, q.y])) : { inside: () => false, area: 0, degenerate: true } };
  }

  const SS = 4; // sub-samples per pixel side, for smooth edges
  // opts: { space, region, dim (0..1), background [r,g,b] }. Pixels outside the disc are transparent; outside the region they are blended
  // toward the background by `dim`; the disc edge and the region edge are anti-aliased.
  function renderPixels(size, opts) {
    const space = opts.space || defaultSpace(), region = opts.region, dim = opts.dim, bg = opts.background || [255, 255, 255];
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
    space = space || defaultSpace();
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
    const space = (opts && opts.space) || defaultSpace(), dim = opts && opts.dim !== undefined ? opts.dim : gf.config.wheelDim, key = space.name + '|' + size + '|' + dim;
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
    const space = (opts && opts.space) || defaultSpace(), dim = opts && opts.dim !== undefined ? opts.dim : gf.config.wheelDim, key = space.name + '|' + size + '|' + dim;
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

  // canvas: the page's <canvas>. Draws a (size + left margin + right margin) wide picture: names go on the outer side of their dot, and the margin on the
  // right is wide enough for them; the left one is narrow (less white space between the wheel and what is to its left), so a name that would not fit on the
  // left of its dot is put on its right instead (over the disc, with a white outline).
  // opts: { size (CSS px), dim, space, active (index of the primary to ring), others: [{ name, hex }] (colours that are not selected: small dots without lines) }. Composition: the dimmed layer, then the full-strength layer replacing it inside the triangle (clipped, so the
  // canvas anti-aliases the edge), then the three lines, the dots and the names. Returns the layout (with .canvasInfo for tests).
  function draw(canvas, primaries, opts) {
    const o = Object.assign({ size: gf.config.wheelSize, dim: gf.config.wheelDim, space: defaultSpace() }, opts || {});
    const lay = layout(primaries, o.space), size = o.size, padX = 24, padR = 130, padY = 28, W = padX + size + padR, H = size + 2 * padY;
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
    if (o.active !== undefined && o.active >= 0 && pos[o.active]) { // the primary the colour picker is editing
      ctx.beginPath(); ctx.arc(pos[o.active][0], pos[o.active][1], 13, 0, Math.PI * 2);
      ctx.strokeStyle = '#2b6cb0'; ctx.lineWidth = 2.5; ctx.stroke();
    }
    // names: the selected ones first (fixed), the others move out of their way
    ctx.font = '13px system-ui, -apple-system, "Segoe UI", sans-serif'; ctx.textBaseline = 'middle';
    const labelFor = (q, p, gap, font) => {
      ctx.font = font;
      const len = Math.hypot(q.x, q.y) || 1, dx = q.x / len, dy = -q.y / len, w = ctx.measureText(q.name).width;
      let tx = p[0] + dx * gap + (dx >= 0 ? 0 : -w), ty = p[1] + dy * gap;
      if (tx < 4) tx = p[0] + Math.abs(dx) * gap; // no room on the left of the dot: to its right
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
    lay.canvasInfo = { width: W, height: H, padX, padR, padY, size, dpr, cx, cy, R, positions: pos, otherPositions: opos, labels: items.map((it) => ({ name: it.name, x: it.x, y: it.y, w: it.w, h: it.h, fixed: it.fixed, hidden: !!it.hidden })) };
    return lay;
  }

  // ---- pointer maths for dragging (pure; px, py are in the canvas's own CSS pixels, i.e. canvasInfo.width wide) ----
  // The point of the disc under the pointer, clamped to the rim: { x, y, r (before clamping), outside }
  function pointerToDisc(info, px, py) {
    let x = (px - info.cx) / info.R, y = (info.cy - py) / info.R;
    const r = Math.hypot(x, y);
    if (r > 1) { x = (x / r) * 0.999999; y = (y / r) * 0.999999; } // just inside the rim, so the point is still on the disc after rounding
    return { x, y, r, outside: r > 1 };
  }
  // Index of the nearest dot (of info.positions, the selected colours) within `radius` CSS pixels of the pointer, or -1.
  function pickDot(info, px, py, radius) {
    let best = -1, bd = radius;
    info.positions.forEach((p, i) => { const d = Math.hypot(p[0] - px, p[1] - py); if (d <= bd) { bd = d; best = i; } });
    return best;
  }
  // The colour for a point of the disc; v undefined: the colour the disc shows there (what a drag picks). With v: the colour of that point at lightness v: { rgb (rounded), hex, h, s (where the colour really is: nearer the centre than the point when the
  // chroma had to be reduced), ph, ps (the point asked for), v }.
  function colorAt(x, y, v, space) {
    space = space || defaultSpace();
    const ask = space.hueSat(x, y), det = space.fromXYDetailed ? space.fromXYDetailed(x, y, v) : null;
    const hs = det ? det.hs : ask, rgb = (det ? det.rgb : space.fromXY(x, y, v)).map(Math.round);
    return { rgb, hex: C.rgbToHex(rgb), h: hs[0], s: hs[1], ph: ask[0], ps: ask[1], v };
  }

  gf.wheel = { spaces, defaultSpace, colorAt, pointerToDisc, pickDot, triangleRegion, layout, placeDots, nudgeLabels, renderPixels, layerPixels, draw };
})();
