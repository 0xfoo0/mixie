// Page controller of gamutfilter.html: inputs -> selection (plain data) -> pipeline -> results. DOM only; the work is done by
// PM.gf.sources / imageio / engine / wheel. The Original/Output images always describe the selection that was applied (a menu
// changed afterwards does not touch them until the next click). The colour wheel is a live view of the three primaries; its colouring is fixed. Dragging a
// primary's dot to any place of the disc sets that primary to the colour the disc shows there. The colour picker next to it edits the ACTIVE primary (the row
// last pressed or focused or dragged), and is where brightness is set; menu, R, G, B fields, picker and wheel are all linked.
(function () {
  const PM = (window.PM = window.PM || {});
  const gf = (PM.gf = PM.gf || {});
  const $ = (id) => document.getElementById(id);

  const state = { applied: null, image: null, output: null, gamut: null, busy: false, livePending: false }; // read by the browser test
  const LIVE_DELAY_MS = 30; // a change of colour or setting in the chromatic mode is computed this long after the last change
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
    blackSlot.onChange(() => scheduleLive());
    const toneSel = $('toneSel');
    // The drop-down is in the page: 'stretch' (the closest mixable colour of each pixel, after fitting the picture's brightness to the paints' range) and
    // 'chromatic' (a different mixing model with its own settings and no gamut table, PLAN.md F19).
    // The Strength slider and the cluster / hue-cap settings belong to the chromatic entry: strength 0-10 (the slider holds tenths, shown as a plain number). They are
    // dimmed and disabled (the strength) or hidden (the other two) while the other entry is chosen.
    const strengthRange = $('strengthRange'), strengthVal = $('strengthVal'), strengthRow = $('strengthRow'), chromaOpts = $('chromaOpts');
    strengthRange.value = String(Math.round(cfg.chromaStrength * 10));
    function syncStrength() {
      const on = toneSel.value === 'chromatic';
      strengthVal.textContent = (Number(strengthRange.value) / 10).toFixed(1);
      strengthRange.disabled = !on; strengthRow.classList.toggle('disabled', !on);
      chromaOpts.hidden = !on;
    }
    toneSel.addEventListener('change', () => { syncStrength(); scheduleLive(); }); strengthRange.addEventListener('input', () => { syncStrength(); scheduleLive(); });
    syncStrength();
    const clusterInput = $('clusterCount'), capInput = $('hueCap');
    clusterInput.value = String(cfg.chromaClusters); capInput.value = String(cfg.chromaHueCap);
    const number = (el, fallback, lo, hi) => { const v = Number(el.value); return el.value !== '' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback; };
    for (const [el, ev] of [[clusterInput, 'input'], [capInput, 'input']]) el.addEventListener(ev, () => scheduleLive());
    function chosen() {
      const v = toneSel.value;
      if (v !== 'chromatic') return { match: 'clip' };
      const k = Math.round(Number(clusterInput.value));
      return { match: 'chromatic', strength: Number(strengthRange.value) / 10, clusters: Math.max(1, Math.min(64, Number.isFinite(k) ? k : cfg.chromaClusters)), hueCap: number(capInput, cfg.chromaHueCap, 5, 90) };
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
      sl.onChange(() => { if (i === active) picker.set(sl.getHsb()); drawWheel(); scheduleLive(); }); // a menu choice or typed numbers move the picker too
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

    // The chromatic mode takes only the colours, as RGB: no spectra, no scatter (source.hexes), no gamut table.
    const rgbOf = (hex) => PM.color.hexToRgb(hex);
    function chromaPaints(sel) { const h = source.hexes(sel); return { primaries: h.primaries.map(rgbOf), white: rgbOf(h.white), black: h.black ? rgbOf(h.black) : null }; }
    function chromaSettings(o, extra) { return Object.assign({ chromaStrength: o.strength, chromaClusters: o.clusters, chromaHueCap: o.hueCap }, extra || {}); }

    // the PNG of the output (the "Download PNG" link); while a picture is being updated live it waits for a pause, as encoding it takes a moment
    let downloadTimer = null;
    function refreshDownload(delay) {
      clearTimeout(downloadTimer);
      const go = () => {
        if (downloadUrl) URL.revokeObjectURL(downloadUrl);
        downloadUrl = null; $('download').removeAttribute('href');
        $('outCanvas').toBlob((blob) => { if (!blob) return; downloadUrl = URL.createObjectURL(blob); $('download').href = downloadUrl; }, 'image/png');
      };
      if (delay) downloadTimer = setTimeout(go, delay); else go();
    }
    // draws a finished result and records what it describes; `image` is only redrawn when it is a new one
    function showResult(out, options, image, gamut, sel, newImage) {
      if (newImage) {
        drawImage($('origCanvas'), image);
        $('origInfo').textContent = image.width + ' x ' + image.height + ' pixels' +
          (image.scaled ? ' (reduced from ' + image.sourceWidth + ' x ' + image.sourceHeight + '; this reduced image is what was filtered)' : '');
      }
      drawImage($('outCanvas'), out);
      const st = out.stats;
      $('stats').textContent = 'Average error ' + st.meanError.toFixed(3) + ', largest ' + st.maxError.toFixed(3) +
        ' (Oklab distance from the original; about 0.02 is just visible). ' + pct(st.differShare) + ' of the pixels differ visibly from the original (more than ' +
        st.differDE + '). ' + (out.tone ? out.tone.text : '') + (out.match ? ' ' + out.match.text : '');
      refreshDownload(newImage ? 0 : 250);
      Object.assign(state, { applied: sel, options, image, output: out, gamut });
      results.hidden = false;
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
        const options = chosen();
        let gamut = null, out;
        if (options.match === 'chromatic') {
          show(0, 'Filtering...');
          out = await gf.engine.filterChroma(image, chromaPaints(sel), chromaSettings(options, { onProgress: (f) => show(f, 'Filtering... ' + Math.round(f * 100) + '%') }));
        } else {
          const resolved = await source.resolve(sel);
          show(0, 'Preparing the paints...');
          gamut = await gf.engine.build(resolved.paints, { onProgress: (f) => show(f, 'Preparing the paints... ' + Math.round(f * 100) + '%') });
          show(0, 'Filtering...');
          out = await gf.engine.filter(gamut, image, { onProgress: (f) => show(f, 'Filtering... ' + Math.round(f * 100) + '%') });
        }
        showResult(out, options, image, gamut, sel, true);
        show(null, '');
      } catch (e) {
        show(null, '');
        say(e && e.message ? e.message : String(e));
      } finally {
        state.busy = false; applyBtn.disabled = !!fatal;
        if (liveAgain) { liveAgain = false; scheduleLive(); } // something changed while this ran
      }
    }

    // Live updates (chromatic mode only): once a picture has been applied, a change of a colour (menu, R G B, picker, wheel), of the black or of a setting is computed
    // and drawn at once, from the picture already decoded. The Apply button still does the first run, the error message when no picture is chosen, and the
    // other entries (their gamut table takes seconds to build). Changes that arrive while one is computing are coalesced: the latest runs next.
    let liveTimer = null, liveAgain = false;
    function scheduleLive() {
      if (fatal || toneSel.value !== 'chromatic' || !state.image || !state.output) return; // inert until a picture has been applied
      state.livePending = true;
      clearTimeout(liveTimer);
      liveTimer = setTimeout(runLive, LIVE_DELAY_MS);
    }
    async function runLive() {
      liveTimer = null;
      if (state.busy) { liveAgain = true; return; }
      // an invalid selection (a colour chosen twice while typing) is reported, and the previous result stays on the screen
      for (const s of slots) { const p = s.validate(); if (p) { say(p); state.livePending = false; return; } }
      const sel = selection(), problem = source.validate(sel);
      if (problem) { say(problem); state.livePending = false; return; }
      say('');
      state.busy = true;
      try {
        const options = chosen(), out = await gf.engine.filterChroma(state.image, chromaPaints(sel), chromaSettings(options));
        showResult(out, options, state.image, null, sel, false);
      } catch (e) {
        say(e && e.message ? e.message : String(e));
      } finally {
        state.busy = false;
        if (liveAgain) { liveAgain = false; scheduleLive(); } else state.livePending = false;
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
