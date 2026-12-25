// Round state, the mix sliders, live preview, watercolor mode, history/answer rows, Start/Shuffle/Show answer, debug mode.
(function () {
  var PM = (window.PM = window.PM || {});
  var C = PM.color, S = PM.solver, M = PM.mix, P = PM.picker, CFG = PM.config;

  var DEBUG_IDLE_MS = 180;               // after the last picker change, re-solve at full accuracy

  // The usable paint groups of presets.js (js/palette.js). Each is { name, paints: [group colours, white, black], white: index, mixer }.
  // A round plays one of them, fixed when the round starts (state.round.set); the "Paint set" menu picks the next round's and
  // what debug mode shows.
  var SETS = PM.paintSets;

  var $ = function (id) { return document.getElementById(id); };
  var dom = {
    idle: $('idle'), quiz: $('quiz'), debugPane: $('debugPane'),
    startBtn: $('startBtn'), shuffleBtn: $('shuffleBtn'), debugBtn: $('debugBtn'), restartBtn: $('restartBtn'),
    targetSwatch: $('targetSwatch'), notice: $('notice'), livePreview: $('livePreview'), watercolor: $('watercolor'),
    previewCol: $('previewCol'), previewSwatch: $('previewSwatch'), previewCaption: $('previewCaption'),
    mixRows: $('mixRows'), budget: $('budget'), submitBtn: $('submitBtn'), submitNormBtn: $('submitNormBtn'), answerBtn: $('answerBtn'), rows: $('rows'),
    dbgTarget: $('dbgTarget'), dbgMix: $('dbgMix'), dbgRows: $('dbgRows'), dbgStats: $('dbgStats'),
    dbgSimpleCol: $('dbgSimpleCol'), dbgSimpleMix: $('dbgSimpleMix'), dbgSimpleTitle: $('dbgSimpleTitle'), dbgRowsSimple: $('dbgRowsSimple'),
    dbgBestTitle: $('dbgBestTitle'), dbgBestCaption: $('dbgBestCaption'), dbgSimpleCaption: $('dbgSimpleCaption'),
    setRow: $('setRow'), paintSet: $('paintSet'), setHint: $('setHint'),
  };

  // presets.js gave nothing to mix with (palette.js has said why in the console too): say it here and leave the game switched off.
  // The picker still works.
  if (!SETS.length) {
    dom.idle.textContent = PM.paintSetsError;
    dom.idle.classList.add('notice');
    dom.startBtn.disabled = dom.shuffleBtn.disabled = dom.debugBtn.disabled = true;
    return;
  }

  var selected = SETS[0]; // what the "Paint set" menu shows
  var state = { debug: false, round: null, mix: null };

  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function textOn(hex) { return C.rgbToOklab(C.hexToRgb(hex))[0] > 0.62 ? '#111' : '#fff'; }
  function pct(dE) { return S.score(dE).toFixed(1) + '%'; }

  // One paint's row (paint i of `set`): colour dot, name, slider, percent. The mixer uses it live; debug mode uses it frozen.
  function paintRow(set, i, withAutoTag) {
    var p = set.paints[i], row = h('div', 'mix-row'), name = h('div', 'name'), dot = h('i'), input = document.createElement('input');
    row.setAttribute('data-i', i);
    dot.style.background = p.hex;
    name.appendChild(dot); name.appendChild(h('span', '', p.name));
    var autoTag = null;
    if (withAutoTag) { autoTag = h('small', 'temp auto', 'auto'); autoTag.title = 'Watercolor mode: white fills whatever the paints leave of 100%'; name.appendChild(autoTag); }
    if (p.note) name.title = p.note;
    input.type = 'range'; input.className = 'slider'; input.min = 0; input.max = 100; input.step = 1; input.value = 0;
    input.style.setProperty('--paint', p.hex);
    input.setAttribute('aria-label', p.name + ' share');
    var val = h('span', 'val');
    // the slider sits in a wrapper that carries --v / --c (value / cap as 0..1) for the track drawing, and holds the
    // bar that marks where the budget ends
    var wrap = h('div', 'slider-wrap'), mark = h('span', 'cap-mark');
    wrap.appendChild(input); wrap.appendChild(mark);
    row.appendChild(name); row.appendChild(wrap); row.appendChild(val);
    return {
      row: row, input: input, val: val, auto: autoTag, wrap: wrap, mark: mark,
      // value and cap as fractions of the track; showMark = draw the budget-boundary bar
      draw: function (v, c, showMark) {
        wrap.style.setProperty('--v', v); wrap.style.setProperty('--c', c);
        wrap.classList.toggle('no-mark', !showMark);
      },
    };
  }

  // ---------- mix panel: one capped slider per paint ----------
  // Every slider starts at 0. A slider can only go as high as the budget the others leave (100 - their
  // total), so the total can never exceed 100. Whole percents.
  // Watercolor ("auto white") mode: the white slider is not the user's any more. It always shows
  // 100 - (all the other sliders), moves by itself as they change, and cannot be touched. Only the paint
  // sliders count against the budget, and getWeights() returns the effective weights including that white.
  function MixPanel(set, onChange, auto) {
    var PAINTS = set.paints, WHITE = set.white;
    var n = PAINTS.length, w = PAINTS.map(function () { return 0; }), rows = [];
    dom.mixRows.innerHTML = '';

    function paintTotal() { var t = 0; for (var i = 0; i < n; i++) if (i !== WHITE) t += w[i]; return t; }
    function sum() { return w.reduce(function (a, b) { return a + b; }, 0); }
    // what the user has set: all sliders normally, only the paints in auto-white mode
    function total() { return auto ? paintTotal() : sum(); }
    // effective weights: in auto-white mode the white is whatever the paints leave of 100
    function weights() {
      var e = w.slice();
      if (auto) e[WHITE] = 100 - paintTotal();
      return e;
    }
    function cap(i) {
      if (auto && i === WHITE) return weights()[WHITE]; // fixed: it cannot move
      return 100 - ((auto ? paintTotal() : sum()) - w[i]);
    }

    function refresh() {
      var e = weights();
      rows.forEach(function (r, i) {
        var c = cap(i), isAutoWhite = auto && i === WHITE;
        r.input.value = e[i];
        r.draw(e[i] / 100, c / 100, c < 100 && !isAutoWhite); // no bar when the whole budget is open
        r.input.setAttribute('aria-valuetext', e[i] + (isAutoWhite ? '% (set automatically)' : '% (at most ' + c + '%)'));
        r.input.disabled = isAutoWhite;
        r.val.textContent = e[i] + '%';
        if (r.auto) r.auto.hidden = !isAutoWhite;
      });
      onChange();
    }

    PAINTS.forEach(function (p, i) {
      var r = paintRow(set, i, i === WHITE), input = r.input;
      input.addEventListener('input', function () { // clamp to what the budget allows, wherever the user dragged to
        if (auto && i === WHITE) { refresh(); return; } // a disabled control can still be sent events by scripts: ignore them and put the slider back
        w[i] = Math.max(0, Math.min(cap(i), Math.round(Number(input.value))));
        refresh();
      });
      dom.mixRows.appendChild(r.row);
      rows.push(r);
    });

    refresh();
    return {
      getWeights: weights, total: total, cap: cap,
      // put the sliders at these weights (used to start from the answer); in auto-white mode the white follows from the rest
      setWeights: function (v) { w = v.slice(); if (auto) w[WHITE] = 0; refresh(); },
      // switch the white slider between manual and automatic; a manual white value does not survive the switch
      setAuto: function (v) { if (v === auto) return; auto = v; w[WHITE] = 0; refresh(); },
    };
  }

  function miniBar(set, w) {
    var bar = h('div', 'mini');
    set.paints.forEach(function (p, i) {
      var s = h('div', 'seg', w[i] >= 8 ? w[i] + '%' : '');
      s.style.flex = '0 0 ' + w[i] + '%'; s.style.background = p.hex; s.style.color = textOn(p.hex);
      s.title = p.name + ' ' + w[i] + '%';
      if (!w[i]) s.style.borderLeftWidth = '0'; // an empty segment must not leave a divider line behind
      bar.appendChild(s);
    });
    return bar;
  }

  // ---------- what a set of slider values means ----------
  // Normal mode: the sliders must total exactly 100. Watercolor mode: the white slider is automatic, so paints +
  // white is always 100 (a diluted wash) and any paint total above 0 can be submitted. Either way the panel hands
  // back a whole-percent weight vector over all eight paints; these are the weights mixed, shown and scored.
  function watercolor() { return dom.watercolor.checked; }
  // Scale weights that do not add up to 100 so that they do, as whole percents (largest-remainder rounding, so the
  // result sums to exactly 100). The mixer only depends on ratios, so this changes nothing but the bookkeeping.
  function normalized(w) {
    var total = w.reduce(function (a, b) { return a + b; }, 0);
    if (total === 100 || total === 0) return w.slice();
    var exact = w.map(function (v) { return (v * 100) / total; }), out = exact.map(Math.floor);
    var left = 100 - out.reduce(function (a, b) { return a + b; }, 0);
    exact.map(function (v, i) { return [v - out[i], i]; }).sort(function (a, b) { return b[0] - a[0]; })
      .slice(0, left).forEach(function (p) { out[p[1]]++; });
    return out;
  }
  // The weights the preview shows and both submit buttons submit: watercolor mode pads with white (the panel
  // already does that), normal mode scales what is set up to 100%.
  function submissionWeights() {
    var m = state.mix, w = m.getWeights();
    return watercolor() ? w : normalized(w);
  }
  function roundOpen() { return !!(state.round && !state.round.revealed && state.mix); }
  function canSubmit() {
    var m = state.mix;
    if (!roundOpen()) return false;
    return watercolor() ? m.total() > 0 : m.total() === 100;
  }
  // "Submit mix (normalized)": no need to reach 100%, anything above 0 is scaled/padded exactly like the preview
  function canSubmitNormalized() { return roundOpen() && state.mix.total() > 0; }
  function updateBudget() {
    var m = state.mix, text = '', ready = false;
    if (state.round && state.round.revealed) {
      text = 'Round finished: the sliders start at the answer, experiment freely';
    } else if (m) {
      var t = m.total(), left = 100 - t;
      if (watercolor()) { text = t === 0 ? 'Set some paint' : left === 0 ? 'Ready to submit' : 'Adds ' + left + '% white'; ready = t > 0; }
      else { text = left === 0 ? 'Ready to submit' : 'Remaining ' + left + '%'; ready = left === 0; }
    }
    dom.budget.textContent = text;
    dom.budget.classList.toggle('ready', ready);
  }
  // Live preview: the colour the current slider values give. Normal mode scales whatever is set up to 100%
  // (the mixer only cares about ratios, so ultramarine 50 previews as ultramarine 100); watercolor mode pads
  // with white instead. Nothing is shown while every slider is at 0.
  // After the answer has been shown the preview is on whatever the checkbox says (it is how you see what your
  // experiments with the sliders give), until the next round starts.
  // The same preview colour is also marked on the picker (a diamond in the square and on the hue strip), so you can see where your
  // mix is relative to the target in the space you pick in. It shows exactly when the preview swatch shows a colour, and never moves
  // the real cursor. Not in debug mode, where the picker is for picking, not for comparing.
  function updatePreview() {
    var ticked = dom.livePreview.checked, on = ticked || !!(state.round && state.round.revealed);
    dom.previewCol.hidden = !on;
    if (!on) { P.setGhost(null); return; }
    dom.previewCaption.textContent = ticked ? 'Preview' : 'Preview (temporary)';
    var m = state.mix, empty = !m || m.total() === 0;
    dom.previewSwatch.classList.toggle('empty', empty);
    if (empty) { dom.previewSwatch.style.background = ''; P.setGhost(null); return; }
    var res = M.mixDisplay(state.round.set.mixer, submissionWeights()); // (a panel exists only while a round does)
    dom.previewSwatch.style.background = res.hex;
    P.setGhost(state.debug ? null : res.rgb.map(Math.round));
  }
  function onMixChange() { updateBudget(); updateSubmit(); updatePreview(); }

  // ---------- panes ----------
  function updatePanes() {
    dom.debugPane.hidden = !state.debug;
    dom.quiz.hidden = state.debug || !state.round;
    dom.idle.hidden = state.debug || !!state.round;
    // On small screens the layout is two pages and this class is the only thing that says which one shows (style.css):
    // the practice page while a round is on, the picker page otherwise.
    var practice = !!state.round && !state.debug;
    if (practice !== document.body.classList.contains('practice')) {
      document.body.classList.toggle('practice', practice);
      window.scrollTo(0, 0); // a new page starts at its top
    }
  }
  // "Restart (back to picker)", shown on small screens while a round is on: drop the round at once, no questions asked.
  // The picker is not touched, so it is still on the colour that was last picked.
  function restart() {
    state.round = null; state.mix = null;
    dom.rows.innerHTML = ''; dom.mixRows.innerHTML = '';
    onMixChange();
    updatePanes();
    updateSetHint();
  }

  // What the computed answers are called (the answer rows and debug mode both use this). One answer: "Best mix". Two (the best
  // mix needs more primaries than the limit allows): the limited one, which comes first, and the unrestricted one.
  function answerNames() {
    var max = CFG.SIMPLE_MAX_PRIMARIES;
    return {
      only: 'Best mix',
      limited: 'Best possible mix, limited to at most ' + max + ' primaries',
      best: 'Best possible mix',
      limitedShort: 'Limited to ' + max, bestShort: 'Best possible', // for the narrow captions under the debug swatches
      cannotMatch: ' (closest achievable: these paints cannot match the target exactly)',
    };
  }

  // ---------- normal rounds ----------
  // rgb: the 8-bit target (picked or shuffled: either may be out of the paints' reach, which the notice says).
  function startRound(rgb) {
    var lab = C.rgbToOklab(rgb), set = selected;
    var hopeless = S.solve(set.mixer, lab).dE > CFG.HOPELESS_DE;
    state.round = { target: { rgb: rgb, hex: C.rgbToHex(rgb), lab: lab }, attempts: [], revealed: false, set: set };
    dom.targetSwatch.style.background = state.round.target.hex;
    dom.notice.hidden = !hopeless;
    dom.notice.textContent = hopeless ? 'Heads up: this colour is outside what these paints can mix. Aim for the right hue and brightness; the saturation will fall short.' : '';
    dom.rows.innerHTML = '';
    dom.answerBtn.disabled = false;
    state.mix = null; // (so the call made while building the panel does not apply the previous round's panel, maybe of another set, to this one)
    state.mix = MixPanel(set, onMixChange, watercolor());
    onMixChange();
    updatePanes();
    updateSetHint();
  }

  function updateSubmit() { dom.submitBtn.disabled = !canSubmit(); dom.submitNormBtn.disabled = !canSubmitNormalized(); }

  function addRow(kind, w, res, dE, label) {
    var r = state.round, row = h('div', 'row' + (kind === 'answer' ? ' answer' : ''));
    var pair = h('div', 'pair'), a = h('div', 'sw'), b = h('div', 'sw');
    a.style.background = res.hex; b.style.background = r.target.hex;
    a.title = 'Your mix'; b.title = 'Target';
    pair.appendChild(a); pair.appendChild(b);
    var detail = h('div', 'detail');
    detail.appendChild(h('div', 'label', label));
    detail.appendChild(miniBar(r.set, w));
    row.appendChild(pair); row.appendChild(h('div', 'score', pct(dE))); row.appendChild(detail);
    dom.rows.appendChild(row);
    return row;
  }

  // Both buttons submit the same kind of thing (the weights the preview shows); they differ in what they accept:
  // "Submit mix" needs the sliders to be complete (100%, or any paint at all in watercolor mode), the normalized
  // button takes whatever is set.
  function submit(normalizedOnly) {
    var r = state.round;
    if (!r || r.revealed || !(normalizedOnly ? canSubmitNormalized() : canSubmit())) return;
    var total = state.mix.total(), w = submissionWeights(), res = M.mixDisplay(r.set.mixer, w), dE = C.labDist(res.lab, r.target.lab);
    var label = 'Mix ' + (r.attempts.length + 1) + (!watercolor() && total !== 100 ? ' (normalized from ' + total + '%)' : '');
    r.attempts.push({ w: w, dE: dE });
    addRow('attempt', w, res, dE, label);
    // The sliders stay exactly where they are, so the next try can be a small adjustment of this one.
  }

  function reveal() {
    var r = state.round;
    if (!r || r.revealed) return;
    r.revealed = true;
    // Two answers, in this order: first a SIMPLE one (at most CFG.SIMPLE_MAX_PRIMARIES of the primaries, plus white and black),
    // then the ABSOLUTE best (any paints). If the simple one already is the best there is, just one row. Both are seeded with the
    // player's own mixes, so neither is ever worse than something they made (the simple one only counts simple-enough mixes).
    var mixer = r.set.mixer;
    var a = S.solveAnswers(mixer, r.target.lab, { seeds: r.attempts.map(function (x) { return x.w; }) });
    var unreachable = a.best.dE > CFG.UNREACHABLE_DE, names = answerNames(), row;
    if (a.same) {
      row = addRow('answer', a.simple.w, M.mixDisplay(mixer, a.simple.w), a.simple.dE, names.only + (unreachable ? names.cannotMatch : ''));
    } else {
      addRow('answer', a.simple.w, M.mixDisplay(mixer, a.simple.w), a.simple.dE, names.limited);
      row = addRow('answer', a.best.w, M.mixDisplay(mixer, a.best.w), a.best.dE, names.best + (unreachable ? names.cannotMatch : ''));
    }
    state.mix.setWeights(a.simple.w); // sliders stay live, starting from the (first, simple) answer, so it can be experimented with
    dom.answerBtn.disabled = true;
    row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---------- debug mode ----------
  var dbg = { raf: 0, timer: 0 }, dbgBestRows = null, dbgSimpleRows = null, dbgSet = null; // dbgSet: the paint set the rows were built for
  // the same rows as the mixer, but read-only: every slider is disabled and only ever set by the solver
  function buildDebugRows(set, container) {
    container.innerHTML = '';
    return set.paints.map(function (p, i) {
      var r = paintRow(set, i, false);
      r.input.disabled = true; r.input.tabIndex = -1;
      r.draw(0, 1, false); // no checkerboard "unavailable" part and no bar: nothing here is capped, it is just a readout
      container.appendChild(r.row);
      return r;
    });
  }
  function fillDebugRows(rows, w) { // a mix, shown on frozen sliders
    w.forEach(function (v, i) {
      var r = rows[i];
      r.input.value = v;
      r.draw(v / 100, 1, false);
      r.input.setAttribute('aria-valuetext', v + '%');
      r.val.textContent = v + '%';
      r.row.classList.toggle('unused', v === 0);
    });
  }
  function scheduleDebug() {
    if (!state.debug || dbg.raf) return;
    dbg.raf = requestAnimationFrame(function () {
      dbg.raf = 0;
      runDebug(true);
      clearTimeout(dbg.timer);
      dbg.timer = setTimeout(function () { if (state.debug) runDebug(false); }, DEBUG_IDLE_MS);
    });
  }
  function runDebug(fast) {
    var rgb = P.getRgb(), lab = C.rgbToOklab(rgb), t0 = performance.now(), set = selected, mixer = set.mixer;
    var a = S.solveAnswers(mixer, lab, { fast: fast });
    var ms = performance.now() - t0, names = answerNames();
    if (dbgSet !== set) { dbgBestRows = buildDebugRows(set, dom.dbgRows); dbgSimpleRows = buildDebugRows(set, dom.dbgRowsSimple); dbgSet = set; }
    dom.dbgTarget.style.background = C.rgbToHex(rgb);
    dom.dbgMix.style.background = M.mixDisplay(mixer, a.best.w).hex;
    fillDebugRows(dbgBestRows, a.best.w);
    // when the simple answer already is the best there is, there is only one mix to show
    dom.dbgSimpleCol.hidden = dom.dbgSimpleTitle.hidden = dom.dbgRowsSimple.hidden = a.same;
    if (!a.same) {
      dom.dbgSimpleMix.style.background = M.mixDisplay(mixer, a.simple.w).hex;
      fillDebugRows(dbgSimpleRows, a.simple.w);
    }
    dom.dbgSimpleTitle.textContent = names.limited;
    dom.dbgSimpleCaption.textContent = names.limitedShort;
    dom.dbgBestCaption.textContent = a.same ? names.only : names.bestShort;
    dom.dbgBestTitle.textContent = a.same ? names.only : names.best;
    var flags = a.best.dE > CFG.HOPELESS_DE ? ' - well outside the paints\' reach' : a.best.dE > CFG.UNREACHABLE_DE ? ' - closest achievable, not an exact match' : '';
    var lines = [];
    if (!a.same) lines.push(names.limited + ': score ' + pct(a.simple.dE) + '   (Oklab distance ' + a.simple.dE.toFixed(4) + ', ' + a.simple.primaries + ' primaries)');
    lines.push((a.same ? names.only : names.best) + ': score ' + pct(a.best.dE) + '   (Oklab distance ' + a.best.dE.toFixed(4) + ', ' + a.best.primaries + ' primaries)' + flags);
    lines.push((fast ? 'Live preview' : 'Full solve') + ' in ' + ms.toFixed(0) + ' ms over ' + set.paints.length + ' paints');
    dom.dbgStats.innerHTML = '';
    lines.forEach(function (t) { dom.dbgStats.appendChild(h('div', '', t)); });
  }

  function setDebug(on) {
    state.debug = on;
    document.body.classList.toggle('debug', on);
    dom.debugBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    dom.debugBtn.textContent = on ? 'Back to practice mode' : 'Just calculate';
    dom.shuffleBtn.textContent = on ? 'Get a random color' : 'Start with a random color';
    updatePanes();
    updatePreview(); // (hides or restores the live-mix marker on the picker)
    if (on) scheduleDebug();
  }

  // ---------- paint set menu ----------
  // One entry per group of presets.js; there is nothing to choose with one, so the menu is hidden then. A running round keeps the set it
  // started with (its sliders, mixer and answers all belong to it), so a change applies from the next round; the hint says so.
  // Debug mode (no round needed) follows the menu at once.
  SETS.forEach(function (s, i) {
    var o = document.createElement('option');
    o.value = String(i); o.textContent = s.name;
    dom.paintSet.appendChild(o);
  });
  dom.setRow.hidden = SETS.length < 2;
  function updateSetHint() { dom.setHint.hidden = !(state.round && state.round.set !== selected); }
  dom.paintSet.addEventListener('change', function () {
    selected = SETS[+dom.paintSet.value];
    updateSetHint();
    if (state.debug) scheduleDebug();
  });

  // ---------- wiring ----------
  dom.startBtn.addEventListener('click', function () { startRound(P.getRgb()); });
  dom.shuffleBtn.addEventListener('click', function () {
    var rgb = S.generateTarget();
    P.setRgb(rgb);
    if (!state.debug) startRound(rgb);
  });
  dom.submitBtn.addEventListener('click', function () { submit(false); });
  dom.submitNormBtn.addEventListener('click', function () { submit(true); });
  dom.answerBtn.addEventListener('click', reveal);
  dom.restartBtn.addEventListener('click', restart);
  // both options are settings, not part of a round: they only change how the current slider values are read
  dom.livePreview.addEventListener('change', function () { updatePreview(); });
  dom.watercolor.addEventListener('change', function () { if (state.mix) state.mix.setAuto(watercolor()); });
  dom.debugBtn.addEventListener('click', function () { setDebug(!state.debug); });
  P.onInput(scheduleDebug);

  // Where the two option checkboxes (and, on phones, the Restart button) live. In the two-column layouts they are in the practice panel between the
  // target swatches and "Your mix" (their home in index.html). On phones style.css turns them into a bar stuck to the top of BOTH pages, which
  // needs them to be a direct child of .app (the practice panel is hidden on the picker page). So this one element, with its state and
  // listeners, is moved there whenever the window is phone-sized, and back when it is not.
  var PHONE = window.matchMedia('(max-width: 740px)'); // keep in step with the media query in style.css
  var appEl = document.querySelector('.app'), optionsEl = $('options'), mixerEl = document.querySelector('.mixer');
  function placeOptions() {
    if (PHONE.matches) appEl.insertBefore(optionsEl, appEl.firstChild);
    else dom.quiz.insertBefore(optionsEl, mixerEl);
  }
  placeOptions();
  if (PHONE.addEventListener) PHONE.addEventListener('change', placeOptions); else PHONE.addListener(placeOptions);

  updatePanes();

  PM.game = { state: state, submit: submit, normalized: normalized }; // (what the tests need to reach)
})();
