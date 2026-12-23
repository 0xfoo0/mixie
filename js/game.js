// Round state, the mix sliders, history/answer rows, Start/Shuffle/Show answer, debug mode.
(function () {
  var PM = (window.PM = window.PM || {});
  var C = PM.color, S = PM.solver, M = PM.mix, P = PM.picker, CFG = PM.config;

  var MAX_ATTEMPTS = 6;                  // mixes allowed per round (the answer is revealed after the last)
  var DEBUG_IDLE_MS = 180;               // after the last picker change, re-solve at full accuracy

  var PAINTS = PM.palette, MIXER = PM.paletteMixer; // the fixed palette: 6 chromatic primaries, white, black

  var $ = function (id) { return document.getElementById(id); };
  var dom = {
    idle: $('idle'), quiz: $('quiz'), debugPane: $('debugPane'),
    startBtn: $('startBtn'), shuffleBtn: $('shuffleBtn'), debugBtn: $('debugBtn'),
    targetSwatch: $('targetSwatch'), counter: $('counter'), notice: $('notice'),
    mixRows: $('mixRows'), budget: $('budget'), submitBtn: $('submitBtn'), answerBtn: $('answerBtn'), rows: $('rows'),
    dbgTarget: $('dbgTarget'), dbgMix: $('dbgMix'), dbgPie: $('dbgPie'), dbgLegend: $('dbgLegend'), dbgStats: $('dbgStats'),
  };

  var state = { debug: false, round: null, mix: null };

  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function textOn(hex) { return C.rgbToOklab(C.hexToRgb(hex))[0] > 0.62 ? '#111' : '#fff'; }
  function pct(dE) { return S.score(dE).toFixed(1) + '%'; }

  // ---------- mix panel: one capped slider per paint ----------
  // Every slider starts at 0. A slider can only go as high as the budget the others leave (100 - their
  // total), so the total can never exceed 100. Whole percents.
  function MixPanel(onChange) {
    var n = PAINTS.length, w = PAINTS.map(function () { return 0; }), rows = [], locked = false;
    dom.mixRows.innerHTML = '';

    function total() { return w.reduce(function (a, b) { return a + b; }, 0); }
    function cap(i) { return 100 - (total() - w[i]); }

    function refresh() {
      rows.forEach(function (r, i) {
        var c = cap(i);
        r.input.value = w[i];
        r.input.style.setProperty('--v', w[i] / 100);
        r.input.style.setProperty('--c', c / 100);
        r.input.setAttribute('aria-valuetext', w[i] + '% (at most ' + c + '%)');
        r.input.disabled = locked;
        r.val.textContent = w[i] + '%';
      });
      var left = 100 - total();
      dom.budget.textContent = locked ? '' : left === 0 ? 'Ready to submit' : 'Remaining ' + left + '%';
      dom.budget.classList.toggle('ready', !locked && left === 0);
      onChange();
    }

    PAINTS.forEach(function (p, i) {
      var row = h('div', 'mix-row'), name = h('div', 'name'), dot = h('i'), input = document.createElement('input');
      row.setAttribute('data-i', i);
      dot.style.background = p.hex;
      name.appendChild(dot); name.appendChild(h('span', '', p.name));
      if (p.temp) name.appendChild(h('small', 'temp', p.temp));
      name.title = (p.pigments || '') + ' - masstone colour source: ' + p.confidence;
      input.type = 'range'; input.className = 'slider'; input.min = 0; input.max = 100; input.step = 1; input.value = 0;
      input.style.setProperty('--paint', p.hex);
      input.setAttribute('aria-label', p.name + ' share');
      var val = h('span', 'val');
      input.addEventListener('input', function () { // clamp to what the budget allows, wherever the user dragged to
        if (locked) return;
        w[i] = Math.max(0, Math.min(cap(i), Math.round(Number(input.value))));
        refresh();
      });
      row.appendChild(name); row.appendChild(input); row.appendChild(val);
      dom.mixRows.appendChild(row);
      rows.push({ row: row, input: input, val: val });
    });

    refresh();
    return {
      getWeights: function () { return w.slice(); }, total: total, cap: cap,
      reset: function () { w = w.map(function () { return 0; }); refresh(); },
      isReady: function () { return !locked && total() === 100; },
      setLocked: function (v) { locked = v; refresh(); },
    };
  }

  function miniBar(w) {
    var bar = h('div', 'mini');
    PAINTS.forEach(function (p, i) {
      var s = h('div', 'seg', w[i] >= 8 ? w[i] + '%' : '');
      s.style.flex = '0 0 ' + w[i] + '%'; s.style.background = p.hex; s.style.color = textOn(p.hex);
      s.title = p.name + ' ' + w[i] + '%';
      bar.appendChild(s);
    });
    return bar;
  }

  // ---------- panes ----------
  function updatePanes() {
    dom.debugPane.hidden = !state.debug;
    dom.quiz.hidden = state.debug || !state.round;
    dom.idle.hidden = state.debug || !!state.round;
  }

  // ---------- normal rounds ----------
  // rgb: the 8-bit target. knownReachable: shuffled targets are reachable by construction, skip the notice check.
  function startRound(rgb, knownReachable) {
    var lab = C.rgbToOklab(rgb);
    var hopeless = !knownReachable && S.solve(MIXER, lab).dE > CFG.HOPELESS_DE;
    state.round = { target: { rgb: rgb, hex: C.rgbToHex(rgb), lab: lab }, attempts: [], revealed: false };
    dom.targetSwatch.style.background = state.round.target.hex;
    dom.notice.hidden = !hopeless;
    dom.notice.textContent = hopeless ? 'Heads up: this colour is outside what these paints can mix. Aim for the right hue and brightness; the saturation will fall short.' : '';
    state.mix = MixPanel(updateSubmit);
    dom.rows.innerHTML = '';
    dom.answerBtn.disabled = false;
    updateSubmit();
    updateCounter();
    updatePanes();
  }

  function updateSubmit() { dom.submitBtn.disabled = !(state.round && !state.round.revealed && state.mix && state.mix.isReady()); }
  function updateCounter() {
    var r = state.round;
    dom.counter.textContent = r.revealed ? 'Round finished' : r.attempts.length + ' / ' + MAX_ATTEMPTS + ' mixes used';
  }

  function addRow(kind, w, res, dE, label) {
    var r = state.round, row = h('div', 'row' + (kind === 'answer' ? ' answer' : ''));
    var pair = h('div', 'pair'), a = h('div', 'sw'), b = h('div', 'sw');
    a.style.background = res.hex; b.style.background = r.target.hex;
    a.title = 'Your mix'; b.title = 'Target';
    pair.appendChild(a); pair.appendChild(b);
    var detail = h('div', 'detail');
    detail.appendChild(h('div', 'label', label));
    detail.appendChild(miniBar(w));
    row.appendChild(pair); row.appendChild(h('div', 'score', pct(dE))); row.appendChild(detail);
    dom.rows.appendChild(row);
    return row;
  }

  function submit() {
    var r = state.round;
    if (!r || r.revealed || !state.mix.isReady()) return;
    var w = state.mix.getWeights(), res = M.mixDisplay(MIXER, w), dE = C.labDist(res.lab, r.target.lab);
    r.attempts.push({ w: w, dE: dE });
    addRow('attempt', w, res, dE, 'Mix ' + r.attempts.length);
    state.mix.reset(); // every submission starts again from an empty mix
    updateCounter();
    if (r.attempts.length >= MAX_ATTEMPTS) reveal();
  }

  function reveal() {
    var r = state.round;
    if (!r || r.revealed) return;
    r.revealed = true;
    // seeded with the player's own mixes, so the answer is never worse than their best attempt
    var sol = S.solve(MIXER, r.target.lab, { seeds: r.attempts.map(function (a) { return a.w; }) });
    var res = M.mixDisplay(MIXER, sol.w);
    var unreachable = sol.dE > CFG.UNREACHABLE_DE;
    var row = addRow('answer', sol.w, res, sol.dE, unreachable ? 'Closest achievable mix (these paints cannot match the target exactly)' : 'Computed best mix');
    state.mix.reset(); state.mix.setLocked(true);
    dom.answerBtn.disabled = true;
    updateSubmit();
    updateCounter();
    row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---------- debug mode ----------
  var dbg = { raf: 0, timer: 0 };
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
    var rgb = P.getRgb(), lab = C.rgbToOklab(rgb), t0 = performance.now();
    var best = S.solve(MIXER, lab, { fast: fast });
    var ms = performance.now() - t0;
    var res = M.mixDisplay(MIXER, best.w);
    dom.dbgTarget.style.background = C.rgbToHex(rgb);
    dom.dbgMix.style.background = res.hex;
    var acc = 0, stops = [];
    best.w.forEach(function (v, i) { stops.push(PAINTS[i].hex + ' ' + acc + '% ' + (acc + v) + '%'); acc += v; });
    dom.dbgPie.style.background = 'conic-gradient(' + stops.join(', ') + ')';
    dom.dbgLegend.innerHTML = '';
    PAINTS.forEach(function (p, i) {
      var li = h('li'), sw = h('i');
      sw.style.background = p.hex;
      li.appendChild(sw); li.appendChild(h('span', '', p.name)); li.appendChild(h('span', 'pct', best.w[i] + '%'));
      dom.dbgLegend.appendChild(li);
    });
    var flags = best.dE > CFG.HOPELESS_DE ? ' - well outside the paints\' reach' : best.dE > CFG.UNREACHABLE_DE ? ' - closest achievable, not an exact match' : '';
    dom.dbgStats.innerHTML = '';
    [
      'Score ' + pct(best.dE) + '   (Oklab distance ' + best.dE.toFixed(4) + ')' + flags,
      (fast ? 'Live preview' : 'Full solve') + ' in ' + ms.toFixed(0) + ' ms over ' + PAINTS.length + ' paints',
    ].forEach(function (t) { dom.dbgStats.appendChild(h('div', '', t)); });
  }

  function setDebug(on) {
    state.debug = on;
    document.body.classList.toggle('debug', on);
    dom.debugBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    updatePanes();
    if (on) scheduleDebug();
  }

  // ---------- wiring ----------
  dom.startBtn.addEventListener('click', function () { startRound(P.getRgb(), false); });
  dom.shuffleBtn.addEventListener('click', function () {
    var t = S.generateTarget(MIXER);
    P.setRgb(t.rgb);
    if (!state.debug) startRound(t.rgb, true);
  });
  dom.submitBtn.addEventListener('click', submit);
  dom.answerBtn.addEventListener('click', reveal);
  dom.debugBtn.addEventListener('click', function () { setDebug(!state.debug); });
  P.onInput(scheduleDebug);

  updatePanes();

  PM.game = { state: state, startRound: startRound, submit: submit, reveal: reveal, setDebug: setDebug, MAX_ATTEMPTS: MAX_ATTEMPTS };
})();
