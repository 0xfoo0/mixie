// Page controller of gamutfilter.html: inputs -> selection (plain data) -> pipeline -> results. DOM only; the work is done by
// PM.gf.sources / imageio / engine / wheel. The Original/Output images always describe the selection that was applied (a menu
// changed afterwards does not touch them until the next click). The colour wheel is a live view of the three primaries; its colouring is fixed. Dragging a
// primary's dot to any place of the disc sets that primary to the colour the disc shows there. The colour picker next to it edits the ACTIVE primary (the row
// last pressed or focused or dragged), and is where brightness is set; menu, R, G, B fields, picker and wheel are all linked.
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
    let active = 0;
    const picker = gf.picker.create({ onChange: (hsb) => slots[active].setHsb(hsb) }); // the picker edits the active primary
    $('pickerCol').appendChild(picker.element);
    const blackPreset = source.blackColor ? source.blackColor() : null;
    const blackSlot = gf.inputs.blackMenu({ preset: blackPreset, on: cfg.defaultBlack });
    $('blackRow').appendChild(blackSlot.element);
    const toneSel = $('toneSel');
    // one drop-down: the brightness modes (the plain closest-colour match with that brightness fit), then 'Chromatic matching' (value 'chromatic': a different mixing
    // model with its own settings and no gamut table, PLAN.md F19). Values: a brightness mode name, or 'chromatic'.
    gf.tone.modes.list().forEach((m) => { const op = document.createElement('option'); op.value = m.name; op.textContent = m.label; toneSel.appendChild(op); });
    { const op = document.createElement('option'); op.value = 'chromatic'; op.textContent = 'Chromatic matching'; op.title = 'A different mixing model: paints mix linearly in sRGB (the gamut is the convex hull of the paints, white and black); the chromatic differences between the picture\'s colours are kept as far as the paints allow'; toneSel.appendChild(op); }
    toneSel.value = cfg.toneMode;
    // The Strength slider and the cluster / hue settings belong to the chromatic entry: strength 0-10 (the slider holds tenths, shown as a plain number). They are
    // dimmed and disabled (the strength) or hidden (the other two) while a brightness entry is chosen.
    const strengthRange = $('strengthRange'), strengthVal = $('strengthVal'), strengthRow = $('strengthRow'), chromaOpts = $('chromaOpts');
    strengthRange.value = String(Math.round(cfg.chromaStrength * 10));
    function syncStrength() {
      const on = toneSel.value === 'chromatic';
      strengthVal.textContent = (Number(strengthRange.value) / 10).toFixed(1);
      strengthRange.disabled = !on; strengthRow.classList.toggle('disabled', !on);
      chromaOpts.hidden = !on;
    }
    toneSel.addEventListener('change', syncStrength); strengthRange.addEventListener('input', syncStrength);
    syncStrength();
    const clusterInput = $('clusterCount'), protectBox = $('protectHues');
    clusterInput.value = String(cfg.chromaClusters); protectBox.checked = cfg.chromaProtect;
    function chosen() {
      const v = toneSel.value;
      if (v !== 'chromatic') return { tone: v, match: 'clip' };
      const k = Math.round(Number(clusterInput.value));
      return { match: 'chromatic', strength: Number(strengthRange.value) / 10, clusters: Math.max(1, Math.min(64, Number.isFinite(k) ? k : cfg.chromaClusters)), protect: protectBox.checked };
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
        const options = chosen();
        let gamut = null, out;
        if (options.match === 'chromatic') {
          // linear mixing in sRGB: the gamut is the hull of the paints' colours, nothing to build; the white and the black are the paints' own colours
          const rgbOf = (c) => PM.color.hexToRgb(c.hex);
          const paints = { primaries: resolved.primaries.map(rgbOf), white: rgbOf(resolved.white), black: resolved.black ? rgbOf(resolved.black) : null };
          show(0, 'Filtering...');
          out = await gf.engine.filterChroma(image, paints, { chromaStrength: options.strength, chromaClusters: options.clusters, chromaProtect: options.protect, onProgress: (f) => show(f, 'Filtering... ' + Math.round(f * 100) + '%') });
        } else {
          gamut = await gf.engine.build(resolved.paints, { onProgress: (f) => show(f, 'Preparing the paints... ' + Math.round(f * 100) + '%') });
          show(0, 'Filtering...');
          out = await gf.engine.filter(gamut, image, { tone: options.tone, onProgress: (f) => show(f, 'Filtering... ' + Math.round(f * 100) + '%') });
        }

        drawImage($('origCanvas'), image);
        drawImage($('outCanvas'), out);
        $('origInfo').textContent = image.width + ' x ' + image.height + ' pixels' +
          (image.scaled ? ' (reduced from ' + image.sourceWidth + ' x ' + image.sourceHeight + '; this reduced image is what was filtered)' : '');
        const st = out.stats;
        $('stats').textContent = 'Average error ' + st.meanError.toFixed(3) + ', largest ' + st.maxError.toFixed(3) +
          ' (Oklab distance from the original; about 0.02 is just visible). ' + pct(st.differShare) + ' of the pixels differ visibly from the original (more than ' +
          st.differDE + '). ' + (out.tone ? out.tone.text : '') + (out.match ? ' ' + out.match.text : '');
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
    // the real file input is hidden: the button opens it, and the chosen file's name is shown under the button
    $('pickBtn').addEventListener('click', () => $('file').click());
    $('file').addEventListener('change', () => { const f = $('file').files && $('file').files[0]; $('fileName').textContent = f ? f.name : ''; $('fileName').title = f ? f.name : ''; });
    applyBtn.addEventListener('click', apply);
    gf.ui.selection = selection;
  }

  gf.ui = { init, state };
  init();
})();
