// Round state, ratio bar, history/answer rows, Start/Shuffle/Show answer, debug mode.
(function () {
  var PM = (window.PM = window.PM || {});
  var C = PM.color, S = PM.solver, M = PM.mix, P = PM.picker, CFG = PM.config;

  var MAX_ATTEMPTS = 6;                  // mixes allowed per round (the answer is revealed after the last)
  var DEBUG_IDLE_MS = 180;               // after the last picker change, re-solve at full accuracy

  var $ = function (id) { return document.getElementById(id); };
  var dom = {
    idle: $('idle'), busy: $('busy'), quiz: $('quiz'), debugPane: $('debugPane'),
    startBtn: $('startBtn'), shuffleBtn: $('shuffleBtn'), vibrant: $('vibrant'), debugBtn: $('debugBtn'),
    targetSwatch: $('targetSwatch'), counter: $('counter'), chips: $('paintChips'), notice: $('notice'),
    ratio: $('ratio'), submitBtn: $('submitBtn'), answerBtn: $('answerBtn'), rows: $('rows'),
    dbgTarget: $('dbgTarget'), dbgMix: $('dbgMix'), dbgPie: $('dbgPie'), dbgLegend: $('dbgLegend'), dbgStats: $('dbgStats'),
  };

  var state = { debug: false, busy: false, round: null, bar: null };

  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function textOn(hex) { return C.rgbToOklab(C.hexToRgb(hex))[0] > 0.62 ? '#111' : '#fff'; }
  function pct(dE) { return S.score(dE).toFixed(1) + '%'; }

  // ---------- paint pool ----------
  function pool() {
    var vib = dom.vibrant.checked;
    function pick(f) { return PM.PAINTS.filter(function (p) { return p.family === f && (p.set === 'base' || (vib && p.set === 'vibrant')); }); }
    return { red: pick('red'), yellow: pick('yellow'), blue: pick('blue'), white: PM.paintById['titanium-white'], black: PM.paintById['ivory-black'] };
  }
  var mixerSets = {};
  function allMixers() {
    var key = dom.vibrant.checked ? 'vibrant' : 'base';
    if (!mixerSets[key]) mixerSets[key] = S.triadMixers(pool());
    return mixerSets[key];
  }

  // ---------- ratio bar (5 segments, 4 draggable dividers, whole percents summing to 100) ----------
  function RatioBar(container, paints) {
    var w = [20, 20, 20, 20, 20], segs = [], divs = [], locked = false;
    container.innerHTML = '';
    container.classList.remove('locked');
    paints.forEach(function (p) {
      var seg = h('div', 'seg');
      seg.style.background = p.hex; seg.style.color = textOn(p.hex);
      container.appendChild(seg); segs.push(seg);
    });
    function bounds() { return [w[0], w[0] + w[1], w[0] + w[1] + w[2], w[0] + w[1] + w[2] + w[3]]; }
    function render() {
      var b = bounds();
      segs.forEach(function (s, i) {
        s.style.flex = '0 0 ' + w[i] + '%';
        s.textContent = w[i] >= 6 ? w[i] + '%' : '';
        s.title = paints[i].name + ' ' + w[i] + '%';
      });
      divs.forEach(function (d, j) { d.style.left = b[j] + '%'; d.setAttribute('aria-valuenow', b[j]); });
    }
    // Move divider j to `value`; dividers it passes are pushed along (so nothing ever gets stuck).
    function setBound(j, value) {
      var b = bounds(), v = Math.max(0, Math.min(100, Math.round(value)));
      b[j] = v;
      for (var k = j + 1; k < 4; k++) if (b[k] < v) b[k] = v;
      for (k = j - 1; k >= 0; k--) if (b[k] > v) b[k] = v;
      w = [b[0], b[1] - b[0], b[2] - b[1], b[3] - b[2], 100 - b[3]];
      render();
    }
    for (var j = 0; j < 4; j++) (function (j) {
      var d = h('div', 'divider');
      d.tabIndex = 0; d.setAttribute('role', 'slider');
      d.setAttribute('aria-label', 'Boundary between ' + paints[j].name + ' and ' + paints[j + 1].name);
      d.setAttribute('aria-valuemin', 0); d.setAttribute('aria-valuemax', 100);
      d.addEventListener('pointerdown', function (e) {
        if (locked || (e.button !== undefined && e.button !== 0)) return;
        e.preventDefault(); d.focus(); d.setPointerCapture(e.pointerId);
        function at(ev) { var r = container.getBoundingClientRect(); setBound(j, ((ev.clientX - r.left) / r.width) * 100); }
        function up() { d.removeEventListener('pointermove', at); d.removeEventListener('pointerup', up); d.removeEventListener('pointercancel', up); }
        d.addEventListener('pointermove', at); d.addEventListener('pointerup', up); d.addEventListener('pointercancel', up);
        at(e);
      });
      d.addEventListener('keydown', function (e) {
        if (locked) return;
        var step = e.shiftKey ? 5 : 1, dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
        if (!dir) return;
        e.preventDefault(); setBound(j, bounds()[j] + dir * step);
      });
      container.appendChild(d); divs.push(d);
    })(j);
    render();
    return {
      getWeights: function () { return w.slice(); },
      setLocked: function (v) { locked = v; container.classList.toggle('locked', v); },
    };
  }

  function miniBar(paints, w) {
    var bar = h('div', 'mini');
    paints.forEach(function (p, i) {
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
    dom.busy.hidden = state.debug || !state.busy;
    dom.quiz.hidden = state.debug || state.busy || !state.round;
    dom.idle.hidden = state.debug || state.busy || !!state.round;
  }

  // ---------- normal rounds ----------
  function startRound(rgb, preMixer) {
    state.busy = true; updatePanes();
    setTimeout(function () { // let the "Choosing paints" message paint before the solver blocks
      var lab = C.rgbToOklab(rgb), mixer = preMixer, hopeless = false;
      if (!mixer) { var r = S.pickTriad(allMixers(), lab); mixer = r.mixer; hopeless = r.hopeless; }
      state.round = { target: { rgb: rgb, hex: C.rgbToHex(rgb), lab: lab }, mixer: mixer, attempts: [], revealed: false };
      state.busy = false;
      renderRound(hopeless);
      updatePanes();
    }, 20);
  }

  function renderRound(hopeless) {
    var r = state.round, paints = r.mixer.paints;
    dom.targetSwatch.style.background = r.target.hex;
    dom.chips.innerHTML = '';
    paints.forEach(function (p) {
      var chip = h('span', 'chip'), dot = h('i');
      dot.style.background = p.hex;
      chip.appendChild(dot); chip.appendChild(document.createTextNode(p.name));
      chip.title = p.pigments + ' - masstone colour source: ' + p.confidence;
      dom.chips.appendChild(chip);
    });
    dom.notice.hidden = !hopeless;
    dom.notice.textContent = hopeless ? 'Heads up: this colour is outside what these paints can mix. Aim for the right hue and brightness; the saturation will fall short.' : '';
    state.bar = RatioBar(dom.ratio, paints);
    dom.rows.innerHTML = '';
    dom.submitBtn.disabled = false; dom.answerBtn.disabled = false;
    updateCounter();
  }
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
    detail.appendChild(miniBar(r.mixer.paints, w));
    row.appendChild(pair); row.appendChild(h('div', 'score', pct(dE))); row.appendChild(detail);
    dom.rows.appendChild(row);
    return row;
  }

  function submit() {
    var r = state.round;
    if (!r || r.revealed) return;
    var w = state.bar.getWeights(), res = M.mixDisplay(r.mixer, w), dE = C.labDist(res.lab, r.target.lab);
    r.attempts.push({ w: w, dE: dE });
    addRow('attempt', w, res, dE, 'Mix ' + r.attempts.length);
    updateCounter();
    if (r.attempts.length >= MAX_ATTEMPTS) reveal();
  }

  function reveal() {
    var r = state.round;
    if (!r || r.revealed) return;
    r.revealed = true;
    // seeded with the player's own mixes, so the answer is never worse than their best attempt
    var sol = S.solveTriad(r.mixer, r.target.lab, { seeds: r.attempts.map(function (a) { return a.w; }) });
    var res = M.mixDisplay(r.mixer, sol.w);
    var unreachable = sol.dE > CFG.UNREACHABLE_DE;
    var row = addRow('answer', sol.w, res, sol.dE, unreachable ? 'Closest achievable mix (these paints cannot match the target exactly)' : 'Computed best mix');
    state.bar.setLocked(true);
    dom.submitBtn.disabled = true; dom.answerBtn.disabled = true;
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
    var best = S.bestOverTriads(allMixers(), lab, { fast: fast })[0];
    var ms = performance.now() - t0;
    var res = M.mixDisplay(best.mixer, best.w), paints = best.mixer.paints;
    dom.dbgTarget.style.background = C.rgbToHex(rgb);
    dom.dbgMix.style.background = res.hex;
    var acc = 0, stops = [];
    best.w.forEach(function (v, i) { stops.push(paints[i].hex + ' ' + acc + '% ' + (acc + v) + '%'); acc += v; });
    dom.dbgPie.style.background = 'conic-gradient(' + stops.join(', ') + ')';
    dom.dbgLegend.innerHTML = '';
    paints.forEach(function (p, i) {
      var li = h('li'), sw = h('i');
      sw.style.background = p.hex;
      li.appendChild(sw); li.appendChild(h('span', '', p.name)); li.appendChild(h('span', 'pct', best.w[i] + '%'));
      dom.dbgLegend.appendChild(li);
    });
    var flags = best.dE > CFG.HOPELESS_DE ? ' - well outside the paints\' reach' : best.dE > CFG.UNREACHABLE_DE ? ' - closest achievable, not an exact match' : '';
    dom.dbgStats.innerHTML = '';
    [
      'Score ' + pct(best.dE) + '   (Oklab distance ' + best.dE.toFixed(4) + ')' + flags,
      'Triad: ' + paints.slice(0, 3).map(function (p) { return p.name; }).join(' / '),
      (fast ? 'Live preview' : 'Full solve') + ' in ' + ms.toFixed(0) + ' ms over ' + allMixers().length + ' triads',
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
  dom.startBtn.addEventListener('click', function () { startRound(P.getRgb()); });
  dom.shuffleBtn.addEventListener('click', function () {
    var t = S.generateTarget(pool());
    P.setRgb(t.rgb);
    if (!state.debug) startRound(t.rgb, t.mixer);
  });
  dom.submitBtn.addEventListener('click', submit);
  dom.answerBtn.addEventListener('click', reveal);
  dom.debugBtn.addEventListener('click', function () { setDebug(!state.debug); });
  dom.vibrant.addEventListener('change', scheduleDebug); // normal rounds only read it when a round starts
  P.onInput(scheduleDebug);

  updatePanes();

  PM.game = { state: state, startRound: startRound, submit: submit, reveal: reveal, setDebug: setDebug, MAX_ATTEMPTS: MAX_ATTEMPTS };
})();
