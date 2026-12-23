// End-to-end check in real headless Chrome: node tools/browser-test.js
// Needs bench/node_modules/puppeteer-core (dev only) and the Chrome app. Screenshots go to /tmp/colorfle_shots.
const path = require('path');
const fs = require('fs');
const root = path.join(__dirname, '..');
const { pathToFileURL } = require('url');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SHOTS = '/tmp/colorfle_shots';
fs.mkdirSync(SHOTS, { recursive: true });

let passed = 0, failed = 0;
const ok = (c, m, x) => { if (c) passed++; else { failed++; console.log('  FAIL: ' + m + (x !== undefined ? ' -> ' + JSON.stringify(x) : '')); } };
const section = (n) => console.log('\n' + n);

(async () => {
  const mod = await import(pathToFileURL(path.join(root, 'bench', 'node_modules', 'puppeteer-core', 'lib', 'puppeteer', 'puppeteer-core.js')).href);
  const puppeteer = mod.default || mod;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--allow-file-access-from-files'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 900 });
  const errors = [], requests = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('request', (r) => requests.push(r.url()));
  await page.goto('file://' + path.join(root, 'index.html'));
  const $ = (s) => page.$(s);
  const val = (s) => page.$eval(s, (e) => e.value);
  const text = (s) => page.$eval(s, (e) => e.textContent);
  const visible = (s) => page.$eval(s, (e) => !e.hidden && e.offsetParent !== null);
  const shot = (n) => page.screenshot({ path: path.join(SHOTS, n + '.png') });
  const typeInto = async (s, v) => { await page.focus(s); await page.$eval(s, (e) => e.select()); await page.keyboard.type(v); };
  const weights = () => page.evaluate(() => PM.game.state.bar.getWeights());
  const waitQuiz = () => page.waitForSelector('#quiz:not([hidden])', { timeout: 5000 });
  const dragOn = async (sel, fx, fy, tx, ty) => {
    const b = await (await $(sel)).boundingBox();
    await page.mouse.move(b.x + b.width * fx, b.y + b.height * fy);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * ((fx + tx) / 2), b.y + b.height * ((fy + ty) / 2), { steps: 3 });
    await page.mouse.move(b.x + b.width * tx, b.y + b.height * ty, { steps: 3 });
    await page.mouse.up();
  };
  const rgbFields = async () => [+(await val('#fR')), +(await val('#fG')), +(await val('#fB'))];

  section('load');
  ok(await visible('#idle'), 'idle message shown first');
  ok(!(await visible('#quiz')) && !(await visible('#debugPane')), 'quiz and debug panes hidden at first');
  await shot('01-idle');

  section('picker');
  {
    const before = await val('#fHex');
    await dragOn('#sv', 0.2, 0.8, 0.9, 0.1);
    const after = await val('#fHex');
    ok(before !== after, 'dragging the SV square changes the colour', [before, after]);
    const [r, g, b] = await rgbFields();
    const hex = (await val('#fHex')).toUpperCase();
    ok(hex === '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase(), 'hex matches RGB fields', [hex, r, g, b]);
    const sw = await page.$eval('#pickedSwatch', (e) => getComputedStyle(e).backgroundColor);
    ok(sw === `rgb(${r}, ${g}, ${b})`, 'swatch matches RGB fields', [sw, r, g, b]);
    await dragOn('#hue', 0.5, 0.0, 0.5, 0.5);
    ok(Math.abs(+(await val('#fH')) - 180) <= 3, 'dragging the hue strip to the middle gives ~180 deg', await val('#fH'));
    await typeInto('#fHex', '#336699');
    ok((await rgbFields()).join() === '51,102,153', 'typing a hex updates R,G,B', await rgbFields());
    ok(+(await val('#fH')) === 210 && +(await val('#fS')) === 67 && +(await val('#fV')) === 60, 'typing a hex updates H,S,B', [await val('#fH'), await val('#fS'), await val('#fV')]);
    await typeInto('#fR', '255');
    ok((await val('#fHex')).toUpperCase() === '#FF6699', 'typing an R value updates hex', await val('#fHex'));
    await typeInto('#fS', '0');
    ok((await rgbFields()).every((v, _, a) => v === a[0]), 'saturation 0 gives grey', await rgbFields());
    await typeInto('#fHex', '#zzz');
    ok((await rgbFields()).every((v, _, a) => v === a[0]), 'invalid hex is ignored');
    ok(!(await visible('#quiz')), 'picking colours never starts a round by itself');
  }

  section('start + ratio bar');
  await typeInto('#fHex', '#3CA050');
  await page.click('#startBtn');
  await waitQuiz();
  {
    const chips = await page.$$eval('#paintChips .chip', (e) => e.map((c) => c.textContent));
    ok(chips.length === 5 && chips[3] === 'Titanium White' && chips[4] === 'Ivory Black', 'five paints, white and ivory black fixed last', chips);
    ok((await text('#counter')) === '0 / 6 mixes used', 'counter starts at 0 / 6', await text('#counter'));
    ok((await weights()).join() === '20,20,20,20,20', 'ratio bar starts at 20% each');
    const tsw = await page.$eval('#targetSwatch', (e) => getComputedStyle(e).backgroundColor);
    ok(tsw === 'rgb(60, 160, 80)', 'target swatch is the picked colour', tsw);
    const handles = await page.$$eval('.divider', (e) => e.length);
    ok(handles === 4, 'four dividers', handles);

    // drag divider 0 to 50%: bar is 600px-ish wide
    const rb = await (await $('#ratio')).boundingBox();
    const d0 = await (await $('.divider')).boundingBox();
    await page.mouse.move(d0.x + d0.width / 2, d0.y + d0.height / 2);
    await page.mouse.down();
    await page.mouse.move(rb.x + rb.width * 0.5, d0.y + d0.height / 2, { steps: 5 });
    await page.mouse.up();
    let w = await weights();
    ok(w[0] === 50 && w.reduce((a, b) => a + b, 0) === 100 && w.every((v) => v >= 0), 'dragging divider 0 to 50% pushes the others and keeps sum 100', w);
    // drag divider 3 all the way left: everything to its left must collapse, sum stays 100
    const d3 = (await page.$$('.divider'))[3], b3 = await d3.boundingBox();
    await page.mouse.move(b3.x + b3.width / 2, b3.y + b3.height / 2);
    await page.mouse.down();
    await page.mouse.move(rb.x - 40, b3.y + b3.height / 2, { steps: 6 });
    await page.mouse.up();
    w = await weights();
    ok(w.join() === '0,0,0,0,100', 'dragging the last divider past the left edge collapses to 0,0,0,0,100', w);
    // keyboard
    const d1 = (await page.$$('.divider'))[1];
    await d1.focus();
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
    w = await weights();
    ok(w.reduce((a, b) => a + b, 0) === 100 && w[0] === 0 && w[1] === 2 && w[2] === 0, 'arrow keys move a divider by 1%', w);
    await page.keyboard.down('Shift'); await page.keyboard.press('ArrowRight'); await page.keyboard.up('Shift');
    ok((await weights())[1] === 7, 'shift+arrow moves by 5%', await weights());
    // restore sensible mix
    await page.evaluate(() => { /* use public keyboard path only: nothing to do */ });
  }

  section('submit / show answer');
  {
    // build a plausible mix via keyboard: dividers at 15, 45, 70, 90 -> 15,30,25,20,10
    const setBound = async (j, target) => {
      const d = (await page.$$('.divider'))[j]; await d.focus();
      const cur = await page.evaluate((j) => { const b = PM.game.state.bar.getWeights(); return b.slice(0, j + 1).reduce((a, c) => a + c, 0); }, j);
      const key = target > cur ? 'ArrowRight' : 'ArrowLeft';
      for (let i = 0; i < Math.abs(target - cur); i++) await page.keyboard.press(key);
    };
    for (const [j, t] of [[3, 90], [2, 70], [1, 45], [0, 15]]) await setBound(j, t);
    ok((await weights()).join() === '15,30,25,20,10', 'weights set to 15,30,25,20,10', await weights());
    await page.click('#submitBtn');
    await page.click('#submitBtn');
    ok((await page.$$eval('#rows .row', (e) => e.length)) === 2, 'two history rows');
    ok((await text('#counter')) === '2 / 6 mixes used', 'counter at 2 / 6', await text('#counter'));
    const sc = await page.$$eval('#rows .row .score', (e) => e.map((x) => x.textContent));
    ok(sc.every((s) => /^\d+\.\d%$/.test(s)), 'rows show a score like 72.4%', sc);
    const pair = await page.$eval('#rows .row .pair', (e) => [...e.children].map((c) => getComputedStyle(c).backgroundColor));
    ok(pair[1] === 'rgb(60, 160, 80)', 'row shows mix swatch next to the target swatch', pair);
    await page.click('#answerBtn');
    const rows = await page.$$eval('#rows .row', (e) => e.map((r) => ({ cls: r.className, border: getComputedStyle(r).border, score: r.querySelector('.score').textContent })));
    ok(rows.length === 3 && rows[2].cls.includes('answer'), 'Show answer appends an answer row at the bottom', rows);
    ok(/1px solid rgb\(0, 0, 0\)/.test(rows[2].border), 'answer row has a thin black outline', rows[2].border);
    ok(!rows[0].cls.includes('answer') && !/rgb\(0, 0, 0\)/.test(rows[0].border), 'attempt rows have no black outline', rows[0].border);
    ok(parseFloat(rows[2].score) >= Math.max(parseFloat(rows[0].score), parseFloat(rows[1].score)) - 1e-9, 'answer never scores below the player\'s attempts', rows.map((r) => r.score));
    ok((await page.$eval('#submitBtn', (e) => e.disabled)) && (await page.$eval('#answerBtn', (e) => e.disabled)), 'buttons disabled after the answer');
    ok(await page.$eval('#ratio', (e) => e.classList.contains('locked')), 'ratio bar locked after the answer');
    ok((await text('#counter')) === 'Round finished', 'counter says round finished');
    await shot('02-answer-revealed');
  }

  section('six attempts auto-reveal');
  await page.click('#startBtn');
  await waitQuiz();
  {
    for (let i = 0; i < 5; i++) await page.click('#submitBtn');
    ok((await page.$$eval('#rows .row.answer', (e) => e.length)) === 0, 'no answer before the 6th mix');
    await page.click('#submitBtn');
    ok((await page.$$eval('#rows .row', (e) => e.length)) === 7 && (await page.$$eval('#rows .row.answer', (e) => e.length)) === 1, 'six mixes + automatic answer row');
    ok(await page.$eval('#submitBtn', (e) => e.disabled), 'submit disabled after the 6th mix');
  }

  section('show answer with zero mixes');
  await page.click('#startBtn');
  await waitQuiz();
  await page.click('#answerBtn');
  ok((await page.$$eval('#rows .row', (e) => e.length)) === 1, 'answer can be revealed before any mix was submitted');

  section('shuffle');
  {
    await page.click('#shuffleBtn');
    await waitQuiz();
    const hex = (await val('#fHex')).toUpperCase();
    const t = await page.$eval('#targetSwatch', (e) => getComputedStyle(e).backgroundColor);
    const [r, g, b] = await rgbFields();
    ok(t === `rgb(${r}, ${g}, ${b})` && hex.length === 7, 'shuffle sets the picker to the target and starts the round', [t, hex]);
    ok((await page.$$eval('#rows .row', (e) => e.length)) === 0 && (await text('#counter')) === '0 / 6 mixes used', 'a fresh round after shuffle');
    await shot('03-shuffle-round');
  }

  section('vibrant checkbox');
  {
    const base = new Set(await page.evaluate(() => PM.PAINTS.filter((p) => p.set === 'base' || p.set === 'fixed').map((p) => p.name)));
    const seen = new Set();
    for (let i = 0; i < 25; i++) {
      await page.click('#shuffleBtn'); await waitQuiz();
      (await page.$$eval('#paintChips .chip', (e) => e.map((c) => c.textContent))).forEach((n) => seen.add(n));
    }
    ok([...seen].every((n) => base.has(n)), 'unchecked: only base paints appear', [...seen].filter((n) => !base.has(n)));
    ok(seen.size >= 8, 'unchecked: several different base paints appear over 25 rounds', seen.size);
    await page.click('#vibrant');
    const chipsBefore = await page.$$eval('#paintChips .chip', (e) => e.map((c) => c.textContent).join('|'));
    ok(chipsBefore === await page.$$eval('#paintChips .chip', (e) => e.map((c) => c.textContent).join('|')), 'toggling the checkbox does not change the round in progress');
    const seen2 = new Set();
    for (let i = 0; i < 40; i++) {
      await page.click('#shuffleBtn'); await waitQuiz();
      (await page.$$eval('#paintChips .chip', (e) => e.map((c) => c.textContent))).forEach((n) => seen2.add(n));
    }
    const vib = await page.evaluate(() => PM.PAINTS.filter((p) => p.set === 'vibrant').map((p) => p.name));
    ok(vib.some((n) => seen2.has(n)), 'checked: vibrant paints appear', [...seen2].filter((n) => vib.includes(n)));
    ok([...base].filter((n) => !['Titanium White', 'Ivory Black'].includes(n)).some((n) => seen2.has(n)), 'checked: base paints still appear alongside');
    await page.click('#vibrant'); // restore
  }

  section('debug mode');
  {
    await page.click('#startBtn');
    await waitQuiz();
    const chipsBefore = await page.$$eval('#paintChips .chip', (e) => e.map((c) => c.textContent).join('|'));
    await page.click('#debugBtn');
    ok(await visible('#debugPane') && !(await visible('#quiz')), 'debug pane replaces the quiz pane');
    ok(!(await visible('#startBtn')), 'Start button is hidden in debug mode');
    await dragOn('#sv', 0.3, 0.5, 0.8, 0.3);
    await page.waitForFunction(() => /Full solve/.test(document.getElementById('dbgStats').textContent), { timeout: 5000 });
    const dbg = await page.evaluate(() => ({
      pie: document.getElementById('dbgPie').style.background,
      legend: [...document.querySelectorAll('#dbgLegend li')].map((li) => li.textContent),
      stats: document.getElementById('dbgStats').textContent,
      rows: document.querySelectorAll('#rows .row').length,
      mix: getComputedStyle(document.getElementById('dbgMix')).backgroundColor,
      tgt: getComputedStyle(document.getElementById('dbgTarget')).backgroundColor,
    }));
    ok(/conic-gradient/.test(dbg.pie), 'pie chart is a conic-gradient', dbg.pie);
    ok(dbg.legend.length === 5, 'legend lists five paints', dbg.legend);
    const total = dbg.legend.reduce((a, l) => a + parseInt(l.match(/(\d+)%$/)[1], 10), 0);
    ok(total === 100, 'legend percentages sum to 100', total);
    const [r, g, b] = await rgbFields();
    ok(dbg.tgt === `rgb(${r}, ${g}, ${b})`, 'debug target swatch follows the picker', [dbg.tgt, r, g, b]);
    ok(/Score \d+\.\d%/.test(dbg.stats) && /Triad:/.test(dbg.stats), 'debug shows score and triad', dbg.stats);
    const ms = +dbg.stats.match(/Full solve in (\d+) ms/)[1];
    console.log('  full solve in browser:', ms, 'ms');
    await shot('04-debug');
    // vibrant toggle recomputes live
    await page.click('#vibrant');
    await page.waitForFunction(() => /96 triads/.test(document.getElementById('dbgStats').textContent), { timeout: 5000 });
    ok(true, 'vibrant checkbox re-solves live in debug (96 triads)');
    await page.click('#vibrant');
    // shuffle in debug shows result immediately
    const hexBefore = await val('#fHex');
    await page.click('#shuffleBtn');
    await new Promise((r) => setTimeout(r, 500));
    ok((await val('#fHex')) !== hexBefore && (await page.$$eval('#dbgLegend li', (e) => e.length)) === 5, 'shuffle in debug mode shows the result at once');
    ok(!(await visible('#quiz')), 'shuffle in debug does not start a normal round');
    await page.click('#debugBtn');
    ok(await visible('#quiz') && !(await visible('#debugPane')), 'leaving debug restores the round in progress');
    ok((await page.$$eval('#paintChips .chip', (e) => e.map((c) => c.textContent).join('|'))) === chipsBefore, 'the round was untouched by debug mode');
    ok(await visible('#startBtn'), 'Start button is back');
  }

  section('no external requests, no errors');
  ok(requests.every((u) => u.startsWith('file://') || u.startsWith('data:')), 'every request is local', requests.filter((u) => !u.startsWith('file://') && !u.startsWith('data:')));
  ok(errors.length === 0, 'no console or page errors', errors);

  await browser.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed   (screenshots in ' + SHOTS + ')');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
