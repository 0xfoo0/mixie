// Page controller of gamutfilter.html: inputs -> selection (plain data) -> pipeline -> results. DOM only; the work is done by
// PM.gf.sources / imageio / engine / wheel. The Original/Output images always describe the selection that was applied (a menu
// changed afterwards does not touch them until the next click); the colour wheel is a live view of the current menus.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const $ = (id) => document.getElementById(id);

  const state = { applied: null, image: null, output: null, gamut: null, busy: false }; // read by the browser test
  let downloadUrl = null;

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
    const blackPreset = source.blackColor ? source.blackColor() : null;
    const blackSlot = gf.inputs.blackMenu({ preset: blackPreset, on: cfg.defaultBlack });
    $('blackRow').appendChild(blackSlot.element);
    const toneSel = $('toneSel');
    gf.tone.modes.list().forEach((m) => { const op = document.createElement('option'); op.value = m.name; op.textContent = m.label; toneSel.appendChild(op); });
    toneSel.value = cfg.toneMode;
    if (fatal) { say(fatal); applyBtn.disabled = true; }

    // The wheel is a live view of the CURRENT menus (the images below describe the applied selection).
    function drawWheel() {
      if (fatal) return;
      const colors = slots.map((sl) => sl.getColor()).filter(Boolean);
      if (colors.length !== cfg.primaryCount) return;
      const primaries = colors.map((c) => ({ name: c.name, hex: c.hex, hs: c.hs }));
      const picked = colors.map((c) => c.id).filter(Boolean);
      const others = catalog.filter((c) => picked.indexOf(c.id) < 0).map((c) => ({ name: c.name, hex: c.hex })); // every colour not selected: a dot, no lines
      const lay = gf.wheel.draw($('wheelCanvas'), primaries, { others });
      // no caption normally; only a warning when the three colours cover no area of the wheel (a colour twice, or all on one line)
      $('wheelInfo').textContent = lay.region.degenerate ? 'These colours lie on one line (or on one point) of the wheel, so they cover no area.' : '';
      $('wheelInfo').hidden = !lay.region.degenerate;
      state.wheel = lay;
    }
    slots.forEach((sl) => sl.onChange(drawWheel));
    // dragging a selected dot on the wheel sets that slot to the colour under the pointer (brightness kept)
    gf.wheelinput.attach($('wheelCanvas'), {
      info: () => state.wheel && state.wheel.canvasInfo,
      dots: () => slots.map((sl) => ({ v: sl.getColor().v })),
      onDrag: (i, colour) => slots[i].setCustom(colour),
    });
    if (fatal) wheelFig.hidden = true; else drawWheel();

    function selection() { return { source: source.name, primaries: slots.map((s) => s.getPick()), black: blackSlot.getBlack() }; }

    function drawImage(canvas, img) {
      canvas.width = img.width; canvas.height = img.height;
      canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
    }
    const pct = (v) => (v * 100 < 10 ? (v * 100).toFixed(1) : Math.round(v * 100)) + '%';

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
        const resolved = await source.resolve(sel);
        show(0, 'Preparing the paints...');
        const gamut = await gf.engine.build(resolved.paints, { onProgress: (f) => show(f, 'Preparing the paints... ' + Math.round(f * 100) + '%') });
        show(0, 'Filtering...');
        const options = { tone: toneSel.value };
        const out = await gf.engine.filter(gamut, image, { tone: options.tone, onProgress: (f) => show(f, 'Filtering... ' + Math.round(f * 100) + '%') });

        drawImage($('origCanvas'), image);
        drawImage($('outCanvas'), out);
        $('origInfo').textContent = image.width + ' x ' + image.height + ' pixels' +
          (image.scaled ? ' (reduced from ' + image.sourceWidth + ' x ' + image.sourceHeight + '; this reduced image is what was filtered)' : '');
        const st = out.stats;
        $('stats').textContent = 'Average error ' + st.meanError.toFixed(3) + ', largest ' + st.maxError.toFixed(3) +
          ' (Oklab distance from the original; about 0.02 is just visible). ' + pct(st.differShare) + ' of the pixels differ visibly from the original (more than ' +
          st.differDE + '). ' + out.tone.text;
        if (downloadUrl) URL.revokeObjectURL(downloadUrl);
        $('download').removeAttribute('href');
        $('outCanvas').toBlob((blob) => {
          if (!blob) return;
          downloadUrl = URL.createObjectURL(blob);
          $('download').href = downloadUrl;
        }, 'image/png');
        Object.assign(state, { applied: sel, options, image, output: out, gamut });
        results.hidden = false;
        show(null, '');
      } catch (e) {
        show(null, '');
        say(e && e.message ? e.message : String(e));
      } finally {
        state.busy = false; applyBtn.disabled = !!fatal;
      }
    }
    applyBtn.addEventListener('click', apply);
    gf.ui.selection = selection;
  }

  gf.ui = { init, state };
  init();
})();
