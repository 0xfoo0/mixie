// End-to-end check in real headless Chrome: node tools/browser-test.js
// Needs bench/node_modules/puppeteer-core (dev only) and the Chrome app. Screenshots go to /tmp/colorfle_shots.
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const root = path.join(__dirname, '..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SHOTS = '/tmp/colorfle_shots';
fs.mkdirSync(SHOTS, { recursive: true });

let passed = 0, failed = 0;
const ok = (c, m, x) => { if (c) passed++; else { failed++; console.log('  FAIL: ' + m + (x !== undefined ? ' -> ' + JSON.stringify(x) : '')); } };
const section = (n) => console.log('\n' + n);

// palette order (= slider order)
const RED_W = 0, ALIZARIN = 1, CADYEL = 2, LEMON = 3, ULTRA = 4, CERULEAN = 5, WHITE = 6, BLACK = 7;

(async () => {
  const mod = await import(pathToFileURL(path.join(root, 'bench', 'node_modules', 'puppeteer-core', 'lib', 'puppeteer', 'puppeteer-core.js')).href);
  const puppeteer = mod.default || mod;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--allow-file-access-from-files'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 1000 });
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
  const slider = (i) => page.$(`.mix-row[data-i="${i}"] input.slider`);
  const setSlider = (i, v) => page.$eval(`.mix-row[data-i="${i}"] input.slider`, (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);
  const sliderVal = (i) => page.$eval(`.mix-row[data-i="${i}"] input.slider`, (e) => +e.value);
  const mixW = () => page.evaluate(() => PM.game.state.mix.getWeights());
  const cap = (i) => page.evaluate((i) => PM.game.state.mix.cap(i), i);
  const budget = () => text('#budget');
  const submitDisabled = () => page.$eval('#submitBtn', (e) => e.disabled);
  const rowCount = () => page.$$eval('#mixRows .mix-row', (e) => e.length);
  const build = async (m) => { for (const k in m) await setSlider(+k, m[k]); };

  section('load');
  ok(await visible('#idle'), 'idle message shown first');
  ok(!(await visible('#quiz')) && !(await visible('#debugPane')), 'quiz and debug panes hidden at first');
  ok((await page.$('#vibrant')) === null && !/vibrant/i.test(await page.content()), 'the "allow vibrant primaries" option is gone');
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

  section('start + one slider per paint');
  await typeInto('#fHex', '#3CA050');
  await page.click('#startBtn');
  await waitQuiz();
  {
    ok((await rowCount()) === 8, 'eight sliders are shown at once', await rowCount());
    const names = await page.$$eval('#mixRows .mix-row .name span:not(.temp)', (e) => e.map((x) => x.textContent));
    ok(names.join('|') === 'Cadmium Red Pale Hue|Alizarin Crimson Hue|Cadmium Yellow Hue|Lemon Yellow Hue|Ultramarine|Cerulean Blue Hue|Titanium White|Ivory Black', 'the Cotman primaries (two reds, two yellows, two blues) then white and black', names);
    const temps = await page.$$eval('#mixRows .mix-row .temp', (e) => e.map((x) => x.textContent));
    ok(temps.join() === 'warm,cool,warm,cool,warm,cool', 'each primary is tagged warm or cool', temps);
    ok((await page.$$eval('#mixRows input.slider', (e) => e.every((s) => +s.value === 0))), 'every slider starts at 0');
    ok((await page.$('#paintChips')) === null && (await page.$('#mixRows .x')) === null, 'no click-to-add buttons or remove buttons any more');
    ok((await text('#counter')) === '0 / 6 mixes used', 'counter starts at 0 / 6', await text('#counter'));
    ok((await budget()) === 'Remaining 100%' && (await submitDisabled()), 'budget 100% and submit disabled for an empty mix', await budget());
    const tsw = await page.$eval('#targetSwatch', (e) => getComputedStyle(e).backgroundColor);
    ok(tsw === 'rgb(60, 160, 80)', 'target swatch is the picked colour', tsw);
    const widths = [];
    for (let i = 0; i < 8; i++) widths.push(Math.round((await (await slider(i)).boundingBox()).width));
    ok(Math.max(...widths) - Math.min(...widths) <= 1 && widths[0] > 200, 'all sliders are full-size', widths);

    // the cap: first slider to 70% -> every other slider can reach at most 30%
    await setSlider(RED_W, 70);
    ok((await sliderVal(RED_W)) === 70 && (await budget()) === 'Remaining 30%', 'a slider at 70% leaves 30%', await budget());
    for (const i of [ALIZARIN, CADYEL, LEMON, ULTRA, CERULEAN, WHITE, BLACK]) {
      ok((await cap(i)) === 30, 'slider ' + i + ' is capped at 30%', await cap(i));
    }
    await setSlider(ULTRA, 80);
    ok((await sliderVal(ULTRA)) === 30, 'forcing another slider to 80% is clamped to 30%', await sliderVal(ULTRA));
    ok((await mixW()).join() === '70,0,0,0,30,0,0,0' && (await budget()) === 'Ready to submit' && !(await submitDisabled()), 'total is 100%, submit enabled', await mixW());
    ok((await cap(CADYEL)) === 0 && (await cap(RED_W)) === 70, 'once the budget is spent the others are capped at 0, the first at 70', [await cap(CADYEL), await cap(RED_W)]);
    await setSlider(CADYEL, 10);
    ok((await sliderVal(CADYEL)) === 0, 'a spent budget cannot be exceeded by a third slider');
    // real mouse drag past the cap
    await setSlider(ULTRA, 0);
    const sb = await (await slider(CERULEAN)).boundingBox();
    await page.mouse.move(sb.x + 9, sb.y + sb.height / 2); // thumb at 0
    await page.mouse.down();
    await page.mouse.move(sb.x + sb.width - 2, sb.y + sb.height / 2, { steps: 12 });
    await page.mouse.up();
    ok((await sliderVal(CERULEAN)) === 30, 'dragging a thumb all the way right stops at the cap (30)', await sliderVal(CERULEAN));
    // caps follow the budget
    await setSlider(RED_W, 50);
    ok((await cap(CERULEAN)) === 50 && (await cap(RED_W)) === 70, 'caps recompute when another slider changes', [await cap(CERULEAN), await cap(RED_W)]);
    ok((await submitDisabled()) && (await budget()) === 'Remaining 20%', 'submit disabled again below 100%', await budget());
    await setSlider(RED_W, 70);
    // keyboard
    await setSlider(CERULEAN, 20);
    await (await slider(CERULEAN)).focus();
    for (let i = 0; i < 15; i++) await page.keyboard.press('ArrowRight');
    ok((await sliderVal(CERULEAN)) === 30, 'arrow keys stop at the cap too', await sliderVal(CERULEAN));
    await shot('02a-sliders');

    // submit -> row appears, every slider back at 0
    await page.click('#submitBtn');
    ok((await page.$$eval('#rows .row', (e) => e.length)) === 1 && (await page.$$eval('#rows .row.answer', (e) => e.length)) === 0, 'submitting adds one history row');
    ok((await mixW()).every((v) => v === 0) && (await budget()) === 'Remaining 100%', 'all sliders are cleared after submitting', await mixW());
    ok((await rowCount()) === 8 && (await submitDisabled()), 'the eight sliders stay; submit disabled until a full mix is built');
    const widthsRow = await page.$eval('#rows .row .mini', (e) => [...e.children].map((c) => c.style.flexBasis));
    ok(widthsRow.join() === '70%,0%,0%,0%,0%,30%,0%,0%', 'history row keeps the fixed paint order with the submitted ratio', widthsRow);
  }

  section('submit / show answer');
  {
    await build({ [LEMON]: 40, [CERULEAN]: 60 });
    await page.click('#submitBtn');
    ok((await page.$$eval('#rows .row', (e) => e.length)) === 2, 'two history rows');
    ok((await text('#counter')) === '2 / 6 mixes used', 'counter at 2 / 6', await text('#counter'));
    const sc = await page.$$eval('#rows .row .score', (e) => e.map((x) => x.textContent));
    ok(sc.every((s) => /^\d+\.\d%$/.test(s)), 'rows show a score like 72.4%', sc);
    const pair = await page.$eval('#rows .row .pair', (e) => [...e.children].map((c) => getComputedStyle(c).backgroundColor));
    ok(pair[1] === 'rgb(60, 160, 80)', 'row shows mix swatch next to the target swatch', pair);
    await build({ [ALIZARIN]: 30, [CADYEL]: 30 }); // an unfinished mix when the round ends
    await page.click('#answerBtn');
    const rows = await page.$$eval('#rows .row', (e) => e.map((r) => ({ cls: r.className, border: getComputedStyle(r).border, score: r.querySelector('.score').textContent })));
    ok(rows.length === 3 && rows[2].cls.includes('answer'), 'Show answer appends an answer row at the bottom', rows);
    ok(/1px solid rgb\(0, 0, 0\)/.test(rows[2].border), 'answer row has a thin black outline', rows[2].border);
    ok(!rows[0].cls.includes('answer') && !/rgb\(0, 0, 0\)/.test(rows[0].border), 'attempt rows have no black outline', rows[0].border);
    ok(parseFloat(rows[2].score) >= Math.max(parseFloat(rows[0].score), parseFloat(rows[1].score)) - 1e-9, 'answer never scores below the player\'s attempts', rows.map((r) => r.score));
    ok((await submitDisabled()) && (await page.$eval('#answerBtn', (e) => e.disabled)), 'buttons disabled after the answer');
    ok(await page.$$eval('#mixRows input.slider', (e) => e.every((s) => s.disabled && +s.value === 0)), 'sliders are locked and cleared after the round ends');
    ok((await text('#counter')) === 'Round finished', 'counter says round finished');
    const answerMini = await page.$eval('#rows .row.answer .mini', (e) => [...e.children].map((c) => parseInt(c.style.flexBasis, 10)));
    ok(answerMini.length === 8 && answerMini.reduce((a, b) => a + b, 0) === 100, 'answer row shows eight paint shares summing to 100', answerMini);
    await shot('02-answer-revealed');
  }

  section('six attempts auto-reveal');
  await page.click('#startBtn');
  await waitQuiz();
  {
    const quick = async () => { await setSlider(LEMON, 100); await page.click('#submitBtn'); };
    for (let i = 0; i < 5; i++) await quick();
    ok((await page.$$eval('#rows .row.answer', (e) => e.length)) === 0, 'no answer before the 6th mix');
    await quick();
    ok((await page.$$eval('#rows .row', (e) => e.length)) === 7 && (await page.$$eval('#rows .row.answer', (e) => e.length)) === 1, 'six mixes + automatic answer row');
    ok(await submitDisabled(), 'submit disabled after the 6th mix');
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
    ok((await page.$$eval('#rows .row', (e) => e.length)) === 0 && (await text('#counter')) === '0 / 6 mixes used' && (await rowCount()) === 8, 'a fresh round after shuffle');
    const seen = new Set();
    for (let i = 0; i < 12; i++) { await page.click('#shuffleBtn'); await waitQuiz(); seen.add(await page.$eval('#targetSwatch', (e) => getComputedStyle(e).backgroundColor)); }
    ok(seen.size >= 10, 'shuffle gives different targets', seen.size);
    await shot('03-shuffle-round');
  }

  section('debug mode');
  {
    await page.click('#startBtn');
    await waitQuiz();
    await setSlider(WHITE, 40);
    await page.click('#debugBtn');
    ok(await visible('#debugPane') && !(await visible('#quiz')), 'debug pane replaces the quiz pane');
    ok(!(await visible('#startBtn')), 'Start button is hidden in debug mode');
    await dragOn('#sv', 0.3, 0.5, 0.8, 0.3);
    await page.waitForFunction(() => /Full solve/.test(document.getElementById('dbgStats').textContent), { timeout: 5000 });
    const dbg = await page.evaluate(() => ({
      pie: document.getElementById('dbgPie').style.background,
      legend: [...document.querySelectorAll('#dbgLegend li')].map((li) => li.textContent),
      stats: document.getElementById('dbgStats').textContent,
      tgt: getComputedStyle(document.getElementById('dbgTarget')).backgroundColor,
    }));
    ok(/conic-gradient/.test(dbg.pie), 'pie chart is a conic-gradient', dbg.pie);
    ok(dbg.legend.length === 8, 'legend lists the eight paints', dbg.legend);
    const total = dbg.legend.reduce((a, l) => a + parseInt(l.match(/(\d+)%$/)[1], 10), 0);
    ok(total === 100, 'legend percentages sum to 100', total);
    const [r, g, b] = await rgbFields();
    ok(dbg.tgt === `rgb(${r}, ${g}, ${b})`, 'debug target swatch follows the picker', [dbg.tgt, r, g, b]);
    ok(/Score \d+\.\d%/.test(dbg.stats), 'debug shows the score', dbg.stats);
    const ms = +dbg.stats.match(/Full solve in (\d+) ms/)[1];
    console.log('  full solve in browser:', ms, 'ms');
    ok(ms < 150, 'a full solve is comfortably interactive', ms);
    await shot('04-debug');
    const hexBefore = await val('#fHex');
    await page.click('#shuffleBtn');
    await new Promise((r) => setTimeout(r, 500));
    ok((await val('#fHex')) !== hexBefore && (await page.$$eval('#dbgLegend li', (e) => e.length)) === 8, 'shuffle in debug mode shows the result at once');
    ok(!(await visible('#quiz')), 'shuffle in debug does not start a normal round');
    await page.click('#debugBtn');
    ok(await visible('#quiz') && !(await visible('#debugPane')), 'leaving debug restores the round in progress');
    ok((await sliderVal(WHITE)) === 40, 'the round (and its half-built mix) was untouched by debug mode', await sliderVal(WHITE));
    ok(await visible('#startBtn'), 'Start button is back');
  }

  section('no external requests, no errors');
  ok(requests.every((u) => u.startsWith('file://') || u.startsWith('data:')), 'every request is local', requests.filter((u) => !u.startsWith('file://') && !u.startsWith('data:')));
  ok(errors.length === 0, 'no console or page errors', errors);

  await browser.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed   (screenshots in ' + SHOTS + ')');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
