// Page controller of gamutfilter.html: inputs -> selection (plain data) -> pipeline -> results. DOM only; the work is done by
// PM.gf.sources / imageio / engine / wheel. One click on Apply computes BOTH outputs (the Kubelka-Munk mixing LUT and the linear mixing & chromatic match) from the
// same picture and shows them beside the original. The images always describe the selection and settings that were applied: nothing changes until the next click. The colour wheel is a live view of the three primaries; its colouring is fixed. Dragging a
// primary's dot to any place of the disc sets that primary to the colour the disc shows there. The colour picker next to it edits the ACTIVE primary (the row
// last pressed or focused or dragged), and is where brightness is set; menu, R, G, B fields, picker and wheel are all linked.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const $ = (id) => document.getElementById(id);

  const state = { applied: null, options: null, image: null, outputs: null, gamut: null, busy: false }; // read by the browser test; outputs = { lut, chroma }
  const downloadUrls = {};

  function init() {
    const source = gf.sources.get('presets'), cfg = gf.config;
    const message = $('message'), progress = $('progress'), status = $('status'), applyBtn = $('applyBtn'), results = $('results'), wheelFig = $('wheelFig');

    function say(text) { message.textContent = text || ''; message.hidden = !text; }
    function show(fraction, label) {
      progress.hidden = fraction === null;
      if (fraction !== null) progress.value = fraction;
      status.textContent = label || '';
    }

    const fatal = source.status();
    const catalog = source.catalog();
    const defaults = [];
    cfg.defaultPicks.forEach((n) => { if (catalog.some((c) => c.id === n) && defaults.indexOf(n) < 0) defaults.push(n); });
    catalog.forEach((c) => { if (defaults.length < cfg.primaryCount && defaults.indexOf(c.id) < 0) defaults.push(c.id); });
    const slots = [];
    for (let i = 0; i < cfg.primaryCount; i++) {
      const slot = gf.inputs.presetMenu(catalog, { label: 'Primary ' + (i + 1), value: defaults[i] });
      slots.push(slot);
      $('slots').appendChild(slot.element);
    }
    let active = 0;
    const picker = gf.picker.create({ onChange: (hsb) => slots[active].setHsb(hsb) }); // the picker edits the active primary
    $('pickerCol').appendChild(picker.element);
    const blackPreset = source.blackColor ? source.blackColor() : null;
    const blackSlot = gf.inputs.blackMenu({ preset: blackPreset, on: cfg.defaultBlack });
    $('blackRow').appendChild(blackSlot.element);
    // The settings of the linear mixing & chromatic match output (the table output has none): Strength 0-10 (the slider holds tenths, shown as a plain number),
    // the number of clusters and the hue cap. They are read when Apply is pressed.
    const strengthRange = $('strengthRange'), strengthVal = $('strengthVal');
    strengthRange.value = String(Math.round(cfg.chromaStrength * 10));
    const showStrength = () => { strengthVal.textContent = (Number(strengthRange.value) / 10).toFixed(1); };
    strengthRange.addEventListener('input', showStrength);
    showStrength();
    const clusterInput = $('clusterCount'), capInput = $('hueCap');
    clusterInput.value = String(cfg.chromaClusters); capInput.value = String(cfg.chromaHueCap);
    const number = (el, fallback, lo, hi) => { const v = Number(el.value); return el.value !== '' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback; };
    function chosen() { // an empty or invalid field falls back to the default, an out-of-range one is clamped
      return { strength: Number(strengthRange.value) / 10, clusters: Math.round(number(clusterInput, cfg.chromaClusters, 1, 64)), hueCap: number(capInput, cfg.chromaHueCap, 5, 90) };
    }
    if (fatal) { say(fatal); applyBtn.disabled = true; }

    // The wheel is a live view of the CURRENT colours (the images below describe the applied selection).
    // exact[i]: where a colour that was dragged really is on the wheel (its 8-bit hex is too coarse to give the place back, dark colours most of all);
    // used while the primary still has that hex.
    const exact = [];
    function drawWheel() {
      if (fatal) return;
      const colors = slots.map((sl) => sl.getColor()).filter(Boolean);
      if (colors.length !== cfg.primaryCount) return;
      const primaries = colors.map((c, i) => ({ name: c.name, hex: c.hex, hs: exact[i] && exact[i].hex === c.hex ? exact[i].hs : undefined }));
      const picked = colors.map((c) => c.id).filter(Boolean);
      const others = catalog.filter((c) => picked.indexOf(c.id) < 0).map((c) => ({ name: c.name, hex: c.hex })); // every colour not selected: a dot, no lines
      const lay = gf.wheel.draw($('wheelCanvas'), primaries, { others, active });
      // no caption normally; only a warning when the three colours cover no area of the wheel (a colour twice, or all on one line)
      $('wheelInfo').textContent = lay.region.degenerate ? 'These colours lie on one line (or on one point) of the wheel, so they cover no area.' : '';
      $('wheelInfo').hidden = !lay.region.degenerate;
      state.wheel = lay;
    }
    function activate(i) {
      active = i;
      slots.forEach((sl, k) => sl.setActive(k === i));
      picker.set(slots[i].getHsb());
      drawWheel();
    }
    slots.forEach((sl, i) => {
      sl.onChange(() => { if (i === active) picker.set(sl.getHsb()); drawWheel(); }); // a menu choice or typed numbers move the picker too
      sl.onActivate(() => { if (active !== i) activate(i); });
    });
    if (fatal) { wheelFig.hidden = true; $('pickerCol').hidden = true; } else {
      activate(0);
      gf.wheelinput.attach($('wheelCanvas'), {
        info: () => state.wheel && state.wheel.canvasInfo,
        get space() { return gf.wheel.defaultSpace(); },
        onDrag(i, c) {
          if (i !== active) activate(i);
          exact[i] = { hex: c.hex, hs: [c.h, c.s] };
          slots[i].setRgb(c.rgb); // the same path as typed numbers: the colour becomes custom, the menu, fields and picker follow, the wheel is redrawn
        },
      });
    }

    function selection() { return { source: source.name, primaries: slots.map((s) => s.getPick()), black: blackSlot.getBlack() }; }

    function drawImage(canvas, img) {
      canvas.width = img.width; canvas.height = img.height;
      canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
    }

    // The chromatic mode takes only the colours, as RGB: no spectra, no scatter (source.hexes), no gamut table.
    const rgbOf = (hex) => PM.color.hexToRgb(hex);
    function chromaPaints(sel) { const h = source.hexes(sel); return { primaries: h.primaries.map(rgbOf), white: rgbOf(h.white), black: h.black ? rgbOf(h.black) : null }; }
    function chromaSettings(o, extra) { return Object.assign({ chromaStrength: o.strength, chromaClusters: o.clusters, chromaHueCap: o.hueCap }, extra || {}); }

    // the PNG of an output (its "Download PNG" link)
    function setDownload(canvas, link) {
      if (downloadUrls[link.id]) URL.revokeObjectURL(downloadUrls[link.id]);
      delete downloadUrls[link.id]; link.removeAttribute('href');
      canvas.toBlob((blob) => { if (!blob) return; downloadUrls[link.id] = URL.createObjectURL(blob); link.href = downloadUrls[link.id]; }, 'image/png');
    }

    async function apply() {
      if (state.busy || fatal) return;
      say('');
      const file = $('file').files && $('file').files[0];
      if (!file) { say('Choose an image file first.'); return; }
      for (const s of slots) { const p = s.validate(); if (p) { say(p); return; } }
      const sel = selection(), problem = source.validate(sel);
      if (problem) { say(problem); return; }
      state.busy = true; applyBtn.disabled = true; results.hidden = true;
      try {
        show(0, 'Reading the image...');
        const image = await gf.imageio.loadFile(file);
        const options = chosen(), resolved = await source.resolve(sel);
        // 1. the Kubelka-Munk mixing LUT: a table of every colour the paints can mix (cached while the paints stay the same), then the pixels through it
        show(0, 'Preparing the paints...');
        const gamut = await gf.engine.build(resolved.paints, { onProgress: (f) => show(f, 'Preparing the paints... ' + Math.round(f * 100) + '%') });
        show(0, 'Kubelka–Munk mixing LUT...');
        const lut = await gf.engine.filter(gamut, image, { onProgress: (f) => show(f, 'Kubelka–Munk mixing LUT... ' + Math.round(f * 100) + '%') });
        // 2. linear mixing & chromatic match: the gamut is the hull of the paints' colours, nothing to build
        show(0, 'Linear mixing & chromatic match...');
        const chroma = await gf.engine.filterChroma(image, chromaPaints(sel), chromaSettings(options, { onProgress: (f) => show(f, 'Linear mixing & chromatic match... ' + Math.round(f * 100) + '%') }));
        drawImage($('origCanvas'), image);
        $('origInfo').textContent = image.width + ' x ' + image.height + ' pixels' +
          (image.scaled ? ' (reduced from ' + image.sourceWidth + ' x ' + image.sourceHeight + '; this reduced image is what was filtered)' : '');
        drawImage($('lutCanvas'), lut); setDownload($('lutCanvas'), $('downloadLut'));
        drawImage($('chromaCanvas'), chroma); setDownload($('chromaCanvas'), $('downloadChroma'));
        Object.assign(state, { applied: sel, options, image, outputs: { lut, chroma }, gamut });
        results.hidden = false;
        show(null, '');
      } catch (e) {
        show(null, '');
        say(e && e.message ? e.message : String(e));
      } finally {
        state.busy = false; applyBtn.disabled = !!fatal;
      }
    }
    // the real file input is hidden: the button opens it, and the chosen file's name is shown under the button
    $('pickBtn').addEventListener('click', () => $('file').click());
    $('file').addEventListener('change', () => { const f = $('file').files && $('file').files[0]; $('fileName').textContent = f ? f.name : ''; $('fileName').title = f ? f.name : ''; });
    applyBtn.addEventListener('click', apply);
    gf.ui.selection = selection;
  }

  gf.ui = { init, state };
  init();
})();
