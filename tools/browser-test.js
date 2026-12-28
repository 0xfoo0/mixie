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
const RED_W = 0, ALIZARIN = 1, HANSA = 2, LEMON = 3, ULTRA = 4, CERULEAN = 5, WHITE = 6, BLACK = 7;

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
  await page.goto('file://' + path.join(root, 'paintmixer.html'));
  const $ = (s) => page.$(s);
  // --- read real rendered pixels (to test what the slider tracks actually look like) ---
  const zlib = require('zlib');
  const decodePng = (buf) => {
    let pos = 8, w = 0, h = 0, ct = 0; const idat = [];
    while (pos < buf.length) {
      const len = buf.readUInt32BE(pos), type = buf.toString('ascii', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
      if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); ct = data[9]; }
      if (type === 'IDAT') idat.push(data);
      pos += 12 + len;
    }
    const bpp = ct === 6 ? 4 : 3, raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, out = Buffer.alloc(h * stride);
    for (let y = 0; y < h; y++) {
      const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? out[y * stride + x - bpp] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0;
        let v = row[x];
        if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
        else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
        out[y * stride + x] = v & 255;
      }
    }
    return { w, h, px: (x, y) => [out[y * stride + x * bpp], out[y * stride + x * bpp + 1], out[y * stride + x * bpp + 2]] };
  };
  // screenshot of one element's box -> { w, h, px(x, y) }
  const snap = async (el) => { const b = await el.boundingBox(); const png = await page.screenshot({ clip: { x: Math.floor(b.x), y: Math.floor(b.y), width: Math.ceil(b.width), height: Math.ceil(b.height) } }); const d = decodePng(png); d.box = b; return d; };
  const isGrey = (p, g = 236) => Math.abs(p[0] - g) <= 3 && Math.abs(p[1] - g) <= 3 && Math.abs(p[2] - g) <= 3;
  // Is this region a two-colour checkerboard with `cell`-px squares (like Photoshop's transparency grid)?
  // Squares repeat every 2 cells in both directions and neighbouring cells differ; diagonal stripes fail both tests.
  const checkerStats = (d, xs, ys, cell) => {
    const eq = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) <= 12;
    let n = 0, sameX2 = 0, sameY2 = 0, diffX1 = 0, diffY1 = 0; const colours = new Set();
    for (const y of ys) for (const x of xs) {
      const p = d.px(x, y); n++; colours.add(p.map((v) => v >> 4).join());
      if (eq(p, d.px(x + 2 * cell, y))) sameX2++;
      if (eq(p, d.px(x, y + 2 * cell))) sameY2++;
      if (!eq(p, d.px(x + cell, y))) diffX1++;
      if (!eq(p, d.px(x, y + cell))) diffY1++;
    }
    return { n, colours: colours.size, sameX2: sameX2 / n, sameY2: sameY2 / n, diffX1: diffX1 / n, diffY1: diffY1 / n };
  };
  const range = (a, b) => { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; };
  // does the horizontal line through the middle of the track show solid grey between x0 and x1?
  const solidGrey = (d, x0, x1) => { const y = Math.round(d.h / 2); const bad = []; for (let x = x0; x <= x1; x++) if (!isGrey(d.px(x, y))) bad.push([x, d.px(x, y).join('/')]); return bad; };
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
  // the sliders keep their values after a submit, so a test that wants a fresh mix starts by zeroing them (the automatic white ignores this)
  const clearMix = async () => { for (let i = 0; i < 8; i++) await setSlider(i, 0); };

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

  section('presets dropdown');
  {
    const fs2 = require('fs'), os = require('os');
    const optionTexts = () => page.$$eval('#preset option', (e) => e.map((o) => o.textContent));
    const presetFile = fs2.readFileSync(path.join(root, 'presets.js'), 'utf8');
    const shipped = new Function('window', presetFile + '; return window.PM.PRESETS;')({ PM: undefined, }) ;
    ok(await visible('#presetRow'), 'the Preset row is shown');
    ok(/id="presetRow"[^>]*\bhidden\b/.test(fs2.readFileSync(path.join(root, 'paintmixer.html'), 'utf8')), 'but the markup starts it hidden, so a missing presets.js can never make it flash up and vanish'); // (fs2 is defined just above)
    const texts = await optionTexts();
    ok(texts[0] === '(none)' && texts.length === 1 + shipped.length && texts.slice(1).join('|') === shipped.map((p) => p.name).join('|'), '"(none)" first, then the presets from presets.js in file order', texts);
    ok((await val('#preset')) === '', '"(none)" is selected at first');
    ok((await text('#quiz').catch(() => '')) === '' || !(await visible('#quiz')), 'nothing has started');

    // every preset: the picker ends up exactly on that colour, in every field and handle
    let allOk = true; const problems = [];
    for (let i = 0; i < shipped.length; i++) {
      await page.select('#preset', String(i));
      const want = shipped[i].hex.toUpperCase(), rgb = [1, 3, 5].map((k) => parseInt(want.slice(k, k + 2), 16));
      const got = { hex: (await val('#fHex')).toUpperCase(), rgb: await rgbFields(), swatch: await page.$eval('#pickedSwatch', (e) => getComputedStyle(e).backgroundColor), picker: await page.evaluate(() => PM.picker.getRgb()) };
      const hsb = await page.evaluate((rgb) => PM.color.rgbToHsb(rgb).map(Math.round), rgb);
      const fieldsHsb = [+(await val('#fH')), +(await val('#fS')), +(await val('#fV'))];
      const hs = await page.evaluate(() => ({ sv: [document.getElementById('svHandle').style.left, document.getElementById('svHandle').style.top], hue: document.getElementById('hueHandle').style.top }));
      const exact = got.hex === want && got.rgb.join() === rgb.join() && got.swatch === `rgb(${rgb.join(', ')})` && got.picker.join() === rgb.join() &&
        fieldsHsb.join() === hsb.join() && Math.abs(parseFloat(hs.sv[0]) - hsb[1]) < 0.6 && Math.abs(parseFloat(hs.sv[1]) - (100 - hsb[2])) < 0.6;
      if (!exact) { allOk = false; problems.push([shipped[i].name, got, hsb, fieldsHsb, hs]); }
    }
    ok(allOk, 'choosing each preset puts the picker exactly on its colour (hex, R/G/B, H/S/B, swatch, square handle)', problems[0]);
    ok(!(await visible('#quiz')), 'choosing a preset does not start a round');

    // the dropdown follows the picker
    await page.select('#preset', '4'); // Ultramarine
    ok((await val('#preset')) === '4', 'selected: Ultramarine');
    await dragOn('#sv', 0.5, 0.5, 0.6, 0.4);
    ok((await val('#preset')) === '', 'moving the picker away puts the dropdown back to "(none)"');
    await typeInto('#fHex', shipped[3].hex.toLowerCase());
    ok((await val('#preset')) === '3', 'typing a hex that equals a preset (lower case) selects that preset', await val('#preset'));
    await page.select('#preset', '');
    ok((await val('#fHex')).toUpperCase() === shipped[3].hex.toUpperCase(), 'choosing "(none)" leaves the colour where it is');
    await page.select('#preset', '1');
    await typeInto('#fR', String((await rgbFields())[0] + 1));
    ok((await val('#preset')) === '', 'nudging one channel by 1 is no longer the preset');

    // hue/saturation memory: a grey-ish preset must not lose the hue handle (same rule as the picker itself)
    await page.select('#preset', '0');
    const hue0 = await val('#fH');
    ok(+hue0 >= 0 && +hue0 <= 360, 'hue field stays a valid number after a preset', hue0);

    // debug mode: a preset is solved at once, like any other pick
    await page.click('#debugBtn');
    await page.select('#preset', '5');
    await page.waitForFunction(() => /Full solve/.test(document.getElementById('dbgStats').textContent) &&
      getComputedStyle(document.getElementById('dbgTarget')).backgroundColor === 'rgb(0, 171, 231)', { timeout: 5000 });
    ok(true, 'debug mode: choosing Cerulean Blue Hue shows its best mix immediately (target swatch is its colour)');
    await page.click('#debugBtn');
    // shuffle leaves the dropdown honest too
    await page.click('#shuffleBtn');
    await waitQuiz();
    const shuffled = (await val('#fHex')).toUpperCase();
    ok((await val('#preset')) === '' || shipped.some((p) => p.hex.toUpperCase() === shuffled), 'after a shuffle the dropdown shows "(none)" (or the preset it happens to equal)', [await val('#preset'), shuffled]);
    await page.click('#answerBtn');

    // ---- the config file is user-edited, so bad input must not break the page ----
    const variant = async (label, presetsSource) => {
      const dir = fs2.mkdtempSync(path.join(os.tmpdir(), 'colorfle-presets-'));
      for (const f of ['paintmixer.html', 'style.css']) fs2.copyFileSync(path.join(root, f), path.join(dir, f));
      fs2.cpSync(path.join(root, 'js'), path.join(dir, 'js'), { recursive: true });
      if (presetsSource !== null) fs2.writeFileSync(path.join(dir, 'presets.js'), presetsSource);
      const p2 = await browser.newPage();
      const warns = [], errs = [];
      p2.on('console', (m) => { if (m.type() === 'warn' || m.type() === 'warning') warns.push(m.text()); if (m.type() === 'error') errs.push(m.text()); });
      p2.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
      // record whether the Preset row is ever visible while the page loads (a row that flashes up and then vanishes
      // is what happened on GitHub Pages when presets.js had not been committed)
      await p2.evaluateOnNewDocument(() => {
        window.__rowEverShown = false;
        const check = () => { const r = document.getElementById('presetRow'); if (r && !r.hidden) window.__rowEverShown = true; };
        new MutationObserver(check).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });
        document.addEventListener('readystatechange', check);
      });
      await p2.goto('file://' + path.join(dir, 'paintmixer.html'));
      const r = {
        label, warns, errs, everShown: await p2.evaluate(() => window.__rowEverShown),
        rowShown: await p2.$eval('#presetRow', (e) => !e.hidden),
        options: await p2.$$eval('#preset option', (e) => e.map((o) => o.textContent)),
        pickerWorks: await (async () => { await p2.focus('#fHex'); await p2.$eval('#fHex', (e) => e.select()); await p2.keyboard.type('#123456'); return (await p2.evaluate(() => PM.picker.getRgb())).join() === '18,52,86'; })(),
        select: async (v) => { await p2.select('#preset', v); return { hex: await p2.$eval('#fHex', (e) => e.value.toUpperCase()), sel: await p2.$eval('#preset', (e) => e.value) }; },
      };
      return { r, close: async () => { await p2.close(); fs2.rmSync(dir, { recursive: true, force: true }); } };
    };
    {
      const v = await variant('mixed', "(function(){var PM=(window.PM=window.PM||{});PM.PRESETS=[{name:'Good',hex:'#112233'},{name:'NoHex'},{name:'BadHex',hex:'#12'},{hex:'#abc'},null,{name:'  Short  ',hex:'FA0'},{name:'Num',hex:123},{name:5,hex:'#000000'}];})();");
      ok(v.r.everShown, 'with valid presets the row does appear (so the probe above can tell the difference)', v.r.everShown);
      ok(v.r.rowShown && v.r.options.join('|') === '(none)|Good|#AABBCC|Short|5', 'bad entries are skipped, nameless ones show their hex, names are trimmed, # is optional', v.r.options);
      ok(v.r.warns.filter((w) => /presets\.js: entry \d+ skipped/.test(w)).length === 4, 'each skipped entry is reported in the console with its position', v.r.warns);
      ok(v.r.errs.length === 0 && v.r.pickerWorks, 'the page and the picker still work', v.r.errs);
      const sel = await v.r.select('2'); // option values count from 0 after "(none)": Good=0, #AABBCC=1, Short=2
      ok(sel.hex === '#FFAA00', 'the shorthand "FA0" works as #FFAA00', sel);
      await v.close();
    }
    {
      const v = await variant('empty', "(function(){var PM=(window.PM=window.PM||{});PM.PRESETS=[];})();");
      ok(!v.r.rowShown && v.r.pickerWorks && v.r.errs.length === 0, 'an empty list hides the dropdown', v.r);
      ok(!v.r.everShown, 'and the row never flashes up while loading', v.r.everShown);
      await v.close();
    }
    {
      const v = await variant('missing', null);
      ok(!v.r.rowShown && v.r.pickerWorks, 'a missing presets.js hides the dropdown and nothing else breaks');
      ok(!v.r.everShown, 'and the row never flashes up while loading (the GitHub Pages bug: the file had not been committed)', v.r.everShown);
      await v.close();
    }
    {
      const v = await variant('wrong type', "(function(){var PM=(window.PM=window.PM||{});PM.PRESETS='red';})();");
      ok(!v.r.rowShown && v.r.pickerWorks && v.r.warns.some((w) => /must be a list/.test(w)), 'a non-list is ignored with a warning', v.r.warns);
      ok(!v.r.everShown, 'and the row never flashes up while loading', v.r.everShown);
      await v.close();
    }
    {
      const v = await variant('syntax error', "(function(){ PM.PRESETS = [ {name:'x', hex:'#fff'} ; })();");
      ok(!v.r.rowShown && v.r.pickerWorks, 'a syntax error in presets.js hides the dropdown but the app still works');
      ok(!v.r.everShown, 'and the row never flashes up while loading', v.r.everShown);
      await v.close();
    }
    {
      const v = await variant('duplicates', "(function(){var PM=(window.PM=window.PM||{});PM.PRESETS=[{name:'First',hex:'#336699'},{name:'Second',hex:'#336699'}];})();");
      const sel = await v.r.select('1');
      ok(sel.sel === '1' && sel.hex === '#336699', 'two presets with the same colour: choosing the second keeps the second selected', sel);
      await v.close();
    }
  }

  section('paint sets: groups drawn from the full list in presets.js');
  {
    const fs2 = require('fs'), os = require('os'), cp = require('child_process');
    // 9 primaries (the shipped six + three made-up ones) with white and black, and two groups of six that share the three made-up ones
    const shipped = new Function('window', fs2.readFileSync(path.join(root, 'presets.js'), 'utf8') + '; return window.PM.PRESETS;')({});
    const extra = [{ name: 'Test Green', hex: '#2E8B57', scatter: 0.1 }, { name: 'Test Orange', hex: '#E8751A', scatter: 0.2 }, { name: 'Test Violet', hex: '#6A2C91', scatter: 0.05 }];
    const full = shipped.slice(0, 6).concat(extra, shipped.slice(6));
    const SET_A = ['Cadmium Red Pale Hue', 'Hansa Yellow', 'Ultramarine', 'Test Green', 'Test Orange', 'Test Violet'];
    const SET_B = ['Alizarin Crimson Hue', 'Lemon Yellow Hue', 'Cerulean Blue Hue', 'Test Green', 'Test Orange', 'Test Violet'];
    const config = (groups) => '(function(){var PM=(window.PM=window.PM||{});PM.PRESETS=' + JSON.stringify(full) + ';PM.GROUPS=' + JSON.stringify(groups) + ';})();';
    const rgbOf = (hex) => { const n = parseInt(hex.slice(1), 16); return 'rgb(' + (n >> 16) + ', ' + ((n >> 8) & 255) + ', ' + (n & 255) + ')'; };
    // a throwaway copy of the page with its own presets.js; rebuild = also run tools/build-spectra.js on it
    const open = async (source, rebuild, viewport) => {
      const dir = fs2.mkdtempSync(path.join(os.tmpdir(), 'colorfle-sets-'));
      for (const f of ['paintmixer.html', 'style.css']) fs2.copyFileSync(path.join(root, f), path.join(dir, f));
      fs2.cpSync(path.join(root, 'js'), path.join(dir, 'js'), { recursive: true });
      fs2.writeFileSync(path.join(dir, 'presets.js'), source);
      if (rebuild) cp.execFileSync('node', [path.join(root, 'tools', 'build-spectra.js'), '--presets', path.join(dir, 'presets.js'), '--out', path.join(dir, 'js', 'spectra.js')], { env: Object.assign({}, process.env, { QUIET: '1' }), stdio: 'pipe' });
      const p2 = await browser.newPage();
      await p2.setViewport(viewport || { width: 1200, height: 1000 });
      const warns = [], errs = [];
      p2.on('console', (m) => { if (m.type() === 'warn' || m.type() === 'warning') warns.push(m.text()); if (m.type() === 'error') errs.push(m.text()); });
      p2.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
      await p2.goto('file://' + path.join(dir, 'paintmixer.html'));
      return {
        p2, warns, errs,
        vis: (s) => p2.$eval(s, (e) => !e.hidden && e.offsetParent !== null),
        names: () => p2.$$eval('#mixRows .mix-row .name span', (e) => e.map((x) => x.textContent)),
        dots: () => p2.$$eval('#mixRows .mix-row .name i', (e) => e.map((x) => getComputedStyle(x).backgroundColor)),
        start: async () => { await p2.click('#startBtn'); await p2.waitForSelector('#quiz:not([hidden])', { timeout: 5000 }); },
        close: async () => { await p2.close(); fs2.rmSync(dir, { recursive: true, force: true }); },
      };
    };
    const withWB = (names) => names.concat(['Titanium White', 'Ivory Black']);
    const hexOf = (n) => full.find((e) => e.name === n).hex;

    {
      const g = await open(config([{ name: 'Set A', colors: SET_A }, { name: 'Set B', colors: SET_B }]), true);
      const p2 = g.p2;
      ok(await g.vis('#setRow'), 'with two groups the "Paint set" menu is shown');
      ok((await p2.$$eval('#paintSet option', (e) => e.map((o) => o.textContent))).join('|') === 'Set A|Set B' && (await p2.$eval('#paintSet', (e) => e.value)) === '0', 'one entry per group, in file order, the first selected');
      ok((await p2.$$eval('#preset option', (e) => e.map((o) => o.textContent))).join('|') === '(none)|' + full.map((e) => e.name).join('|'), 'the Preset menu lists the whole full list (all 9 colours plus white and black)');
      await g.start();
      ok((await g.names()).join('|') === withWB(SET_A).join('|'), 'the sliders are group A\'s six colours in order, then white and black', await g.names());
      ok((await g.dots()).join('|') === withWB(SET_A).map((n) => rgbOf(hexOf(n))).join('|'), 'each slider\'s colour dot is that colour\'s hex from presets.js', await g.dots());
      ok(!(await g.vis('#setHint')), 'no hint while the menu and the round agree');

      // changing the menu in the middle of a round only applies to the next one
      await p2.select('#paintSet', '1');
      ok(await g.vis('#setHint') && /next round/.test(await p2.$eval('#setHint', (e) => e.textContent)), 'changing the menu mid-round shows "Applies from the next round"');
      ok((await g.names()).join('|') === withWB(SET_A).join('|') && (await p2.evaluate(() => PM.game.state.round.set.name)) === 'Set A', 'the running round keeps its sliders and its set');
      await p2.$eval('.mix-row[data-i="3"] input.slider', (e) => { e.value = 100; e.dispatchEvent(new Event('input', { bubbles: true })); });
      await p2.click('#submitBtn');
      const attempt = await p2.$eval('#rows .row .sw', (e) => getComputedStyle(e).backgroundColor);
      const want = rgbOf(hexOf('Test Green')).match(/\d+/g).map(Number), got = attempt.match(/\d+/g).map(Number);
      ok(want.every((v, k) => Math.abs(v - got[k]) <= 12), 'a 100% Test Green mix gives (about) Test Green, so a colour that exists only in presets.js really mixes', [attempt, rgbOf(hexOf('Test Green'))]);
      await p2.click('#answerBtn');
      const segTitles = await p2.$$eval('#rows .row .seg', (e) => e.map((x) => x.title.replace(/ \d+%$/, '')));
      const nSeg = segTitles.length / (await p2.$$eval('#rows .row', (e) => e.length));
      ok(nSeg === 8 && segTitles.every((t) => withWB(SET_A).includes(t)), 'after the menu change, the history and the computed answers still use group A (8 segments per bar, only A\'s names)', [...new Set(segTitles)]);

      await p2.click('#startBtn');
      await p2.waitForFunction(() => PM.game.state.round.set.name === 'Set B', { timeout: 3000 }).catch(() => {}); // (a failure shows in the checks below, not as a crash)
      ok((await g.names()).join('|') === withWB(SET_B).join('|') && !(await g.vis('#setHint')), 'the next round uses group B (and the hint is gone)', await g.names());
      ok(SET_A.filter((n) => SET_B.includes(n)).length === 3, '(three colours are shared by the two groups)');
      ok(await p2.evaluate(() => { const a = PM.paintSets[0].paints, b = PM.paintSets[1].paints; return a[3] === b[3] && a[4] === b[4] && a[5] === b[5] && a[0] !== b[0]; }), 'the shared colours are the same paints in both sets');

      // debug mode follows the menu, with or without a round
      await p2.click('#debugBtn');
      await p2.waitForFunction(() => document.querySelector('#dbgRows .mix-row .name span'), { timeout: 3000 }).catch(() => {});
      const dbgNames = () => p2.$$eval('#dbgRows .mix-row .name span', (e) => e.map((x) => x.textContent));
      ok((await dbgNames()).join('|') === withWB(SET_B).join('|'), 'debug mode shows the selected set (B)', await dbgNames());
      await p2.select('#paintSet', '0');
      await p2.waitForFunction(() => document.querySelector('#dbgRows .mix-row .name span').textContent === 'Cadmium Red Pale Hue', { timeout: 3000 }).catch(() => {});
      ok((await dbgNames()).join('|') === withWB(SET_A).join('|') && (await dbgNames()).length === 8, 'changing the menu in debug mode switches the frozen sliders at once (A)', await dbgNames());
      const dbgW = await p2.$$eval('#dbgRows .mix-row input.slider', (e) => e.map((x) => +x.value));
      ok(dbgW.length === 8 && dbgW.reduce((a, b) => a + b, 0) === 100, 'and they show a solved mix of 100%', dbgW);
      ok(/over 8 paints/.test(await p2.$eval('#dbgStats', (e) => e.textContent)), 'the stats count the set\'s paints');
      await p2.click('#debugBtn');
      ok(g.errs.length === 0 && g.warns.length === 0, 'no errors or warnings on the way', [g.errs, g.warns]);
      await g.close();
    }

    {
      // phone layout: the menu belongs to the picker page and is not shown during a round
      const g = await open(config([{ name: 'Set A', colors: SET_A }, { name: 'Set B', colors: SET_B }]), true, { width: 390, height: 800, isMobile: true });
      ok(await g.vis('#setRow') && await g.vis('#startBtn'), 'phone: the menu is on the picker page');
      await g.start();
      ok(!(await g.vis('#setRow')), 'phone: and gone while a round is on (page 2)');
      await g.p2.click('#restartBtn');
      ok(await g.vis('#setRow'), 'phone: back after Restart');
      await g.close();
    }

    {
      const g = await open(config([{ name: 'Only', colors: SET_A }]), true);
      ok(!(await g.vis('#setRow')), 'a single group: nothing to choose, so the menu is hidden');
      await g.start();
      ok((await g.names()).join('|') === withWB(SET_A).join('|'), 'and the round uses that group');
      await g.close();
    }

    {
      // a hex that spectra.js does not know yet (presets.js edited, build-spectra.js not run): that group is skipped, the rest works
      const g = await open(config([{ name: 'Needs rebuild', colors: SET_A }, { name: 'Shipped', colors: shipped.slice(0, 6).map((e) => e.name) }]), false);
      ok(!(await g.vis('#setRow')) && g.warns.some((w) => /group 1 "Needs rebuild" skipped, no spectrum for .*build-spectra\.js/.test(w)), 'no spectrum for a colour: that group is skipped with a console hint to run build-spectra.js', g.warns);
      await g.start();
      ok((await g.names()).join('|') === withWB(shipped.slice(0, 6).map((e) => e.name)).join('|') && g.errs.length === 0, 'the other group plays normally', await g.names());
      await g.close();
    }

    {
      const g = await open(config([{ name: 'Broken', colors: ['No such colour'] }]), true);
      const idle = await g.p2.$eval('#idle', (e) => e.textContent);
      ok(/No usable paint group/.test(idle) && /console/.test(idle), 'no usable group: the page says so where the instructions would be', idle);
      ok(await g.p2.$eval('#startBtn', (e) => e.disabled) && await g.p2.$eval('#shuffleBtn', (e) => e.disabled) && await g.p2.$eval('#debugBtn', (e) => e.disabled), 'and Start / random / debug are switched off');
      await g.p2.focus('#fHex'); await g.p2.$eval('#fHex', (e) => e.select()); await g.p2.keyboard.type('#123456');
      ok((await g.p2.evaluate(() => PM.picker.getRgb())).join() === '18,52,86' && (await g.p2.$$eval('#preset option', (e) => e.length)) === 1 + full.length, 'the picker and the Preset menu still work');
      ok(g.errs.length === 0, 'without errors', g.errs);
      await g.close();
    }
  }

  section('start + one slider per paint');
  await typeInto('#fHex', '#3CA050');
  await page.click('#startBtn');
  await waitQuiz();
  {
    ok((await rowCount()) === 8, 'eight sliders are shown at once', await rowCount());
    const names = await page.$$eval('#mixRows .mix-row .name span:not(.temp)', (e) => e.map((x) => x.textContent));
    ok(names.join('|') === 'Cadmium Red Pale Hue|Alizarin Crimson Hue|Hansa Yellow|Lemon Yellow Hue|Ultramarine|Cerulean Blue Hue|Titanium White|Ivory Black', 'the Cotman primaries (two reds, two yellows, two blues) then white and black', names);
    const tags = await page.$$eval('#mixRows .mix-row .temp:not(.auto)', (e) => e.map((x) => x.textContent));
    ok(tags.length === 0, 'no warm/cool tags next to the names', tags);
    const tips = await page.$$eval('#mixRows .mix-row .name', (e) => e.map((x) => x.title));
    ok(tips.length === 8 && tips.every((t) => t.length > 0) && /^PY65, PR255\./.test(tips[0]) && /^PBk9\./.test(tips[7]), 'each name\'s tooltip is the note from presets.js', tips);
    ok((await page.$$eval('#mixRows input.slider', (e) => e.every((s) => +s.value === 0))), 'every slider starts at 0');
    ok((await budget()) === 'Remaining 100%' && (await submitDisabled()), 'budget 100% and submit disabled for an empty mix', await budget());
    const tsw = await page.$eval('#targetSwatch', (e) => getComputedStyle(e).backgroundColor);
    ok(tsw === 'rgb(60, 160, 80)', 'target swatch is the picked colour', tsw);
    const widths = [];
    for (let i = 0; i < 8; i++) widths.push(Math.round((await (await slider(i)).boundingBox()).width));
    ok(Math.max(...widths) - Math.min(...widths) <= 1 && widths[0] > 200, 'all sliders are full-size', widths);

    // rendering: with nothing set the whole budget is open, so a track must be solid grey right up to its end
    {
      const d = await snap(await slider(CERULEAN));
      const bad = solidGrey(d, d.w - 14, d.w - 3);
      ok(bad.length === 0, 'full budget: the right end of the track is solid grey (no stray sliver)', bad.slice(0, 4));
    }
    // the cap: first slider to 70% -> every other slider can reach at most 30%
    await setSlider(RED_W, 70);
    ok((await sliderVal(RED_W)) === 70 && (await budget()) === 'Remaining 30%', 'a slider at 70% leaves 30%', await budget());
    // rendering of the budget boundary: a dark bar where the budget ends, grey before it, checkerboard after it
    {
      const markInfo = (i) => page.$eval(`.mix-row[data-i="${i}"] .cap-mark`, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, shown: getComputedStyle(e).display !== 'none' }; });
      const b = await (await slider(CERULEAN)).boundingBox();
      const wantX = (cap) => b.x + 18 + (b.width - 18) * cap; // thumb 18px: the boundary is the right edge of the farthest the thumb can reach
      let m = await markInfo(CERULEAN);
      ok(m.shown && Math.abs(m.x - wantX(0.3)) <= 2, 'a bar marks where the remaining budget (30%) ends', [m.x, wantX(0.3)]);
      const d = await snap(await slider(CERULEAN));
      const mx = Math.round(m.x - d.box.x), cy = Math.round(d.h / 2);
      ok(solidGrey(d, 24, mx - 4).length === 0, 'the track is solid grey up to the bar', solidGrey(d, 24, mx - 4).slice(0, 3));
      const ck = checkerStats(d, range(mx + 5, d.w - 15), range(cy - 3, cy - 2), 4); // 4px squares; rows cy-3.. and +4 stay inside the 8px-tall track
      // (the track is only two squares tall, so the vertical repeat cannot be tested here: sameY2 would look below the track)
      ok(ck.colours <= 4 && ck.sameX2 > 0.95 && ck.diffX1 > 0.9 && ck.diffY1 > 0.9, 'and a white/grey checkerboard (4px squares, not stripes) beyond it', ck);
      ok(d.px(mx, cy)[0] < 90, 'the bar itself is dark', d.px(mx, cy));
      // it follows the boundary when the budget changes
      await setSlider(RED_W, 50);
      m = await markInfo(CERULEAN);
      ok(Math.abs(m.x - wantX(0.5)) <= 2, 'the bar moves with the boundary (red 50% -> boundary at 50%)', [m.x, wantX(0.5)]);
      await setSlider(RED_W, 0);
      m = await markInfo(CERULEAN);
      ok(!m.shown, 'the bar is hidden when the whole budget is open');
      const d2 = await snap(await slider(CERULEAN));
      ok(solidGrey(d2, 24, d2.w - 3).length === 0, 'and the whole track, right to its end, is solid grey', solidGrey(d2, 24, d2.w - 3).slice(0, 3));
      await setSlider(RED_W, 70);
      ok(!(await markInfo(RED_W)).shown, 'the slider that holds the budget (the others use none, so its own limit is 100%) shows no bar', await markInfo(RED_W));
    }
    for (const i of [ALIZARIN, HANSA, LEMON, ULTRA, CERULEAN, WHITE, BLACK]) {
      ok((await cap(i)) === 30, 'slider ' + i + ' is capped at 30%', await cap(i));
    }
    await setSlider(ULTRA, 80);
    ok((await sliderVal(ULTRA)) === 30, 'forcing another slider to 80% is clamped to 30%', await sliderVal(ULTRA));
    ok((await mixW()).join() === '70,0,0,0,30,0,0,0' && (await budget()) === 'Ready to submit' && !(await submitDisabled()), 'total is 100%, submit enabled', await mixW());
    ok((await cap(HANSA)) === 0 && (await cap(RED_W)) === 70, 'once the budget is spent the others are capped at 0, the first at 70', [await cap(HANSA), await cap(RED_W)]);
    await setSlider(HANSA, 10);
    ok((await sliderVal(HANSA)) === 0, 'a spent budget cannot be exceeded by a third slider');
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

    // submit -> a row appears, and the sliders stay exactly where they were
    const beforeSubmit = await mixW();
    await page.click('#submitBtn');
    ok((await page.$$eval('#rows .row', (e) => e.length)) === 1 && (await page.$$eval('#rows .row.answer', (e) => e.length)) === 0, 'submitting adds one history row');
    ok((await mixW()).join() === beforeSubmit.join() && (await budget()) === 'Ready to submit', 'the sliders stay where they were after submitting', [await mixW(), beforeSubmit]);
    ok((await rowCount()) === 8 && !(await submitDisabled()), 'and Submit is still available (the mix is still complete)');
    const widthsRow = await page.$eval('#rows .row .mini', (e) => [...e.children].map((c) => c.style.flexBasis));
    ok(widthsRow.join() === '70%,0%,0%,0%,0%,30%,0%,0%', 'history row keeps the fixed paint order with the submitted ratio', widthsRow);
  }

  section('submit / show answer');
  {
    await clearMix();
    await build({ [LEMON]: 40, [CERULEAN]: 60 });
    await page.click('#submitBtn');
    ok((await page.$$eval('#rows .row', (e) => e.length)) === 2, 'two history rows');
    const sc = await page.$$eval('#rows .row .score', (e) => e.map((x) => x.textContent));
    ok(sc.every((s) => /^\d+\.\d%$/.test(s)), 'rows show a score like 72.4%', sc);
    const pair = await page.$eval('#rows .row .pair', (e) => [...e.children].map((c) => getComputedStyle(c).backgroundColor));
    ok(pair[1] === 'rgb(60, 160, 80)', 'row shows mix swatch next to the target swatch', pair);
    await clearMix();
    await build({ [ALIZARIN]: 30, [HANSA]: 30 }); // an unfinished mix when the round ends
    await page.click('#answerBtn');
    const rows = await page.$$eval('#rows .row', (e) => e.map((r) => ({ cls: r.className, border: getComputedStyle(r).border, score: r.querySelector('.score').textContent })));
    const nAnswers = await page.evaluate(() => { const r = PM.game.state.round; return PM.solver.solveAnswers(PM.paintSets[0].mixer, r.target.lab, { seeds: r.attempts.map((x) => x.w) }).same ? 1 : 2; });
    ok(rows.length === 2 + nAnswers && rows.slice(2).every((r) => r.cls.includes('answer')), 'Show answer appends its answer row(s) at the bottom (one if the simple mix is already the best, else two)', [rows.map((r) => r.cls), nAnswers]);
    ok(rows.slice(2).every((r) => /1px solid rgb\(0, 0, 0\)/.test(r.border)), 'answer rows have a thin black outline', rows.slice(2).map((r) => r.border));
    ok(!rows[0].cls.includes('answer') && !/rgb\(0, 0, 0\)/.test(rows[0].border), 'attempt rows have no black outline', rows[0].border);
    ok(rows.slice(2).every((r) => parseFloat(r.score) >= Math.max(parseFloat(rows[0].score), parseFloat(rows[1].score)) - 1e-9), 'every answer scores at least as well as the player\'s attempts', rows.map((r) => r.score));
    ok((await submitDisabled()) && (await page.$eval('#answerBtn', (e) => e.disabled)), 'buttons disabled after the answer');
    const ansBar = await page.$eval('#rows .row.answer .mini', (e) => [...e.children].map((c) => parseInt(c.style.flexBasis, 10)));
    ok((await mixW()).join() === ansBar.join() && await page.$$eval('#mixRows input.slider', (e) => e.every((x) => !x.disabled)), 'after the answer the sliders are live again and start at the answer (the unfinished mix is replaced)', [await mixW(), ansBar]);
    const answerMini = await page.$eval('#rows .row.answer .mini', (e) => [...e.children].map((c) => parseInt(c.style.flexBasis, 10)));
    ok(answerMini.length === 8 && answerMini.reduce((a, b) => a + b, 0) === 100, 'answer row shows eight paint shares summing to 100', answerMini);
    await shot('02-answer-revealed');
  }

  section('the sliders stay after submitting');
  {
    await typeInto('#fHex', '#3CA050');
    await page.click('#startBtn'); await waitQuiz();
    const rowsN = () => page.$$eval('#rows .row', (e) => e.length);
    const lastBar = () => page.$eval('#rows .row:last-child .mini', (e) => [...e.children].map((c) => parseInt(c.style.flexBasis, 10)));
    const hexOfSw = (sel) => page.$eval(sel, (e) => { const c = getComputedStyle(e).backgroundColor.match(/\d+/g).map(Number); return '#' + c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase(); });
    await page.click('#livePreview');
    await build({ [LEMON]: 40, [CERULEAN]: 60 });
    const prev = await hexOfSw('#previewSwatch');
    await page.click('#submitBtn');
    ok((await rowsN()) === 1 && (await mixW()).join() === '0,0,0,40,0,60,0,0', 'Submit mix: one row, and the sliders still read 40 / 60', await mixW());
    ok((await hexOfSw('#previewSwatch')) === prev && (await budget()) === 'Ready to submit' && !(await submitDisabled()), 'the preview and the budget line are unchanged and Submit is still enabled');
    // a small adjustment of the same mix: it starts from where it was
    await setSlider(CERULEAN, 50);
    ok((await budget()) === 'Remaining 10%' && (await submitDisabled()), 'nudge one slider down by 10: 10% is free and Submit waits', await budget());
    await setSlider(LEMON, 50);
    ok((await budget()) === 'Ready to submit', 'and nudging another up completes it again');
    await page.click('#submitBtn');
    ok((await rowsN()) === 2 && (await lastBar()).join() === '0,0,0,50,0,50,0,0' && (await mixW()).join() === '0,0,0,50,0,50,0,0', 'the second row is the adjusted mix; the sliders still read 50 / 50', [await lastBar(), await mixW()]);
    // submitting without changing anything simply adds the same mix again
    await page.click('#submitBtn');
    ok((await rowsN()) === 3 && (await lastBar()).join() === '0,0,0,50,0,50,0,0', 'pressing Submit again without changing anything adds the same mix once more');
    // the normalized button leaves the raw slider values alone, too
    await clearMix();
    await build({ [LEMON]: 25, [CERULEAN]: 50 });
    await page.click('#submitNormBtn');
    ok((await lastBar()).join() === '0,0,0,33,0,67,0,0' && (await mixW()).join() === '0,0,0,25,0,50,0,0', 'Submit mix (normalized): the row shows 33 / 67, the sliders still read 25 / 50', [await lastBar(), await mixW()]);
    // watercolor mode: the paints stay and the automatic white stays with them
    await page.click('#watercolor');
    await page.click('#submitBtn');
    ok((await lastBar()).join() === '0,0,0,25,0,50,25,0' && (await mixW()).join() === '0,0,0,25,0,50,25,0' && (await budget()) === 'Adds 25% white', 'watercolor mode: the row has the added white and the sliders (white included) stay put', [await lastBar(), await mixW()]);
    await page.click('#watercolor');
    // the answer still takes over the sliders, as before
    await page.click('#answerBtn');
    const afterAnswer = await mixW();
    ok(afterAnswer.reduce((a, b) => a + b, 0) === 100 && afterAnswer.join() !== '0,0,0,25,0,50,0,0', 'Show answer still moves the sliders to the answer');
    await page.click('#livePreview');
    // and a new round starts from zero
    await page.click('#startBtn'); await waitQuiz();
    ok((await mixW()).every((v) => v === 0) && (await rowsN()) === 0, 'a new round starts with every slider at 0');
    await page.click('#answerBtn');
  }

  section('no limit on the number of mixes');
  await page.click('#startBtn');
  await waitQuiz();
  {
    const quick = async () => { await setSlider(LEMON, 100); await page.click('#submitBtn'); };
    for (let i = 0; i < 9; i++) await quick();
    ok((await page.$$eval('#rows .row', (e) => e.length)) === 9 && (await page.$$eval('#rows .row.answer', (e) => e.length)) === 0, 'nine mixes later there is still no answer row (no round limit)');
    await setSlider(LEMON, 100);
    ok(!(await submitDisabled()) && !(await page.$eval('#answerBtn', (e) => e.disabled)), 'submit and show answer are still available after nine mixes');
    await page.click('#submitBtn');
    ok((await page.$$eval('#rows .row', (e) => e.length)) === 10, 'a tenth mix is accepted');
    const labels = await page.$$eval('#rows .row .label', (e) => e.map((x) => x.textContent));
    ok(labels[9] === 'Mix 10', 'mixes keep numbering', labels);
  }

  section('show answer with zero mixes');
  await page.click('#startBtn');
  await waitQuiz();
  await page.click('#answerBtn');
  ok((await page.$$eval('#rows .row', (e) => e.length)) === (await page.evaluate(() => PM.solver.solveAnswers(PM.paintSets[0].mixer, PM.game.state.round.target.lab).same ? 1 : 2)), 'answer can be revealed before any mix was submitted');

  section('experimenting after the answer');
  {
    await typeInto('#fHex', '#3CA050');
    await page.click('#startBtn');
    await waitQuiz();
    ok(!(await page.$eval('#livePreview', (e) => e.checked)), 'precondition: the live preview checkbox is off');
    ok(!(await visible('#previewCol')), 'no preview before the answer (checkbox off)');
    await build({ [LEMON]: 30 }); // an unfinished mix of the player's own
    await page.click('#answerBtn');
    const w0 = await mixW();
    const ansBar = await page.$eval('#rows .row.answer .mini', (e) => [...e.children].map((c) => parseInt(c.style.flexBasis, 10)));
    const hexOf = (sel) => page.$eval(sel, (e) => { const c = getComputedStyle(e).backgroundColor.match(/\d+/g).map(Number); return '#' + c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase(); });
    ok(w0.join() === ansBar.join() && w0.reduce((a, b) => a + b, 0) === 100, 'sliders are set to the answer (replacing the unfinished mix)', [w0, ansBar]);
    ok(await page.$$eval('#mixRows input.slider', (e) => e.every((x) => !x.disabled)), 'every slider can be used');
    ok(await visible('#previewCol') && (await text('#previewCaption')) === 'Preview (temporary)', 'a temporary preview appears although the checkbox is off, captioned as temporary', await text('#previewCaption'));
    const answerSwatch = await hexOf('#rows .row.answer .pair .sw');
    const prev0 = await hexOf('#previewSwatch');
    ok(prev0 === answerSwatch, 'at first the preview shows exactly the answer colour', [prev0, answerSwatch]);
    ok(/Round finished/.test(await budget()), 'the budget line says the round is over, not "ready to submit"', await budget());
    ok(await submitDisabled() && await page.$eval('#submitNormBtn', (e) => e.disabled) && await page.$eval('#answerBtn', (e) => e.disabled), 'submitting is still off: the round is over');

    // experiment: take 10 points off the biggest share; the freed budget can go to another paint, but no more than that
    const big = w0.indexOf(Math.max(...w0.slice(0, 6)));
    const idle = w0.findIndex((v, i) => v === 0 && i !== big && i < 6);
    await setSlider(big, w0[big] - 10);
    ok((await sliderVal(big)) === w0[big] - 10 && (await hexOf('#previewSwatch')) !== prev0, 'moving a slider changes the preview live', [await sliderVal(big), await hexOf('#previewSwatch')]);
    ok((await cap(idle)) === 10, 'the 100% budget still caps the other sliders (10 points freed -> cap 10)', await cap(idle));
    await setSlider(idle, 50);
    ok((await sliderVal(idle)) === 10, 'forcing a slider past the cap is clamped', await sliderVal(idle));
    const prev1 = await hexOf('#previewSwatch');
    ok(prev1 === await page.evaluate((w) => PM.mix.mixDisplay(PM.paintSets[0].mixer, w).hex.toUpperCase(), await mixW()), 'the preview is the mix of the current slider values', prev1);
    // nothing can be submitted, even by forcing it
    const rowsBefore = await page.$$eval('#rows .row', (e) => e.length);
    await page.evaluate(() => { PM.game.submit(false); PM.game.submit(true); });
    ok((await page.$$eval('#rows .row', (e) => e.length)) === rowsBefore, 'forcing a submit after the answer adds no row');

    // with the checkbox ticked it is the ordinary preview (one preview, plain caption)
    await page.click('#livePreview');
    ok((await text('#previewCaption')) === 'Preview' && (await page.$$eval('#previewCol', (e) => e.length)) === 1 && (await hexOf('#previewSwatch')) === prev1, 'with the checkbox on there is just the normal preview');
    await page.click('#livePreview');
    ok(await visible('#previewCol') && (await text('#previewCaption')) === 'Preview (temporary)', 'unticking it leaves the temporary one in place');

    // watercolor mode works on the experiment too: white becomes automatic
    await page.click('#watercolor');
    const wi = await page.$eval(`.mix-row[data-i="${WHITE}"] input`, (e) => e.disabled);
    ok(wi && (await mixW()).reduce((a, b) => a + b, 0) === 100, 'watercolor mode: the white slider turns automatic and the total stays 100', await mixW());
    await page.click('#watercolor');

    // the next round starts clean
    await page.click('#startBtn');
    await waitQuiz();
    ok(!(await visible('#previewCol')), 'a new round: the temporary preview is gone (checkbox off)');
    ok((await mixW()).every((v) => v === 0) && (await budget()) === 'Remaining 100%' && await page.$$eval('#mixRows input.slider', (e) => e.every((x) => !x.disabled)), 'a new round: sliders back at 0 and usable, budget open', [await mixW(), await budget()]);
    ok((await page.$$eval('#rows .row', (e) => e.length)) === 0, 'a new round: history is empty');
    await page.click('#answerBtn');
  }

  section('two answers: simple first, absolute best second');
  {
    // targets found with the same solver the page uses (it is deterministic)
    const find = (cands, wantSame) => page.evaluate((cands, wantSame) => { for (const rgb of cands) { if (PM.solver.solveAnswers(PM.paintSets[0].mixer, PM.color.rgbToOklab(rgb)).same === wantSame) return rgb; } return null; }, cands, wantSame);
    const twoRgb = await find([[158, 200, 50], [184, 228, 151], [46, 95, 127], [167, 171, 33], [120, 75, 40]], false);
    const oneRgb = await find([[60, 160, 80], [240, 120, 20], [30, 150, 150]], true);
    ok(twoRgb !== null && oneRgb !== null, 'test targets found: one with two different answers, one with a single answer', [twoRgb, oneRgb]);
    const toHex = (rgb) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
    const answerRows = () => page.$$eval('#rows .row.answer', (e) => e.map((r) => ({
      label: r.querySelector('.label').textContent, score: parseFloat(r.querySelector('.score').textContent),
      bar: [...r.querySelectorAll('.mini .seg')].map((c) => parseInt(c.style.flexBasis, 10)),
      border: getComputedStyle(r).border, swatch: getComputedStyle(r.querySelector('.pair .sw')).backgroundColor,
    })));
    const primariesIn = (bar) => bar.slice(0, 6).filter((v) => v > 0).length;
    const expectedFor = (rgb) => page.evaluate((rgb) => { const a = PM.solver.solveAnswers(PM.paintSets[0].mixer, PM.color.rgbToOklab(rgb)); return { simple: a.simple.w, best: a.best.w, same: a.same, simpleP: a.simple.primaries, bestP: a.best.primaries }; }, rgb);

    // ---- a target where the absolute best beats the simple one
    await typeInto('#fHex', toHex(twoRgb));
    await page.click('#startBtn'); await waitQuiz();
    await page.click('#answerBtn');
    const exp = await expectedFor(twoRgb);
    let rows = await answerRows();
    ok(rows.length === 2 && !exp.same, 'a target with two different answers shows two answer rows', rows.length);
    ok(rows[0].label === 'Best possible mix, limited to at most 3 primaries' && /^Best possible mix( \(closest achievable.*\))?$/.test(rows[1].label), 'the limited answer comes first ("Best possible mix, limited to at most 3 primaries"), the unrestricted one second ("Best possible mix")', rows.map((r) => r.label));
    ok(rows[0].bar.join() === exp.simple.join() && rows[1].bar.join() === exp.best.join(), 'the rows show what the solver computed', [rows.map((r) => r.bar), exp]);
    ok(primariesIn(rows[0].bar) <= 3 && rows[0].bar.reduce((a, b) => a + b, 0) === 100 && rows[1].bar.reduce((a, b) => a + b, 0) === 100, 'the simple row uses at most 3 primaries; both rows add up to 100%', rows.map((r) => r.bar));
    ok(rows[1].score >= rows[0].score && rows[1].bar.join() !== rows[0].bar.join(), 'the second (absolute best) scores at least as well and is a different mix', rows.map((r) => r.score));
    ok(rows.every((r) => !/used|already simple|simple|absolute|computed/i.test(r.label) && !/\(\d/.test(r.label)), 'the labels carry no primary counts and none of the old wording', rows.map((r) => r.label));
    ok(rows.every((r) => /1px solid rgb\(0, 0, 0\)/.test(r.border)), 'both answer rows have the black outline');
    const lastTwo = await page.$$eval('#rows .row', (e) => e.slice(-2).map((r) => r.classList.contains('answer')));
    ok(lastTwo.join() === 'true,true', 'and they are the last two rows, in that order');
    ok((await mixW()).join() === exp.simple.join(), 'the experiment sliders start at the FIRST (simple) answer', [await mixW(), exp.simple]);
    ok((await page.$eval('#previewSwatch', (e) => getComputedStyle(e).backgroundColor)) === rows[0].swatch, 'and the temporary preview shows the simple answer\'s colour');
    await shot('12-two-answers');
    await page.click('#debugBtn');   // debug mode shows both too
    // (debug mode was used earlier in this run, so wait for THIS colour's result, not for leftover text from the previous one)
    await page.waitForFunction((a, b) => /Full solve/.test(document.getElementById('dbgStats').textContent) &&
      [...document.querySelectorAll('#dbgRowsSimple .mix-row input')].map((e) => +e.value).join() === a &&
      [...document.querySelectorAll('#dbgRows .mix-row input')].map((e) => +e.value).join() === b, { timeout: 8000 }, exp.simple.join(), exp.best.join());
    {
      const d = await page.evaluate(() => {
        const vals = (id) => [...document.querySelectorAll('#' + id + ' .mix-row input')].map((e) => +e.value);
        const shown = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return b.width > 0 && b.height > 0; };
        return { simple: vals('dbgRowsSimple'), best: vals('dbgRows'), simpleShown: shown('dbgRowsSimple') && shown('dbgSimpleCol') && shown('dbgSimpleTitle'),
          captions: [...document.querySelectorAll('.debug-swatches .caption')].map((e) => e.textContent), titles: [document.getElementById('dbgSimpleTitle').textContent, document.getElementById('dbgBestTitle').textContent],
          stats: document.getElementById('dbgStats').textContent, swatches: [...document.querySelectorAll('.dbg-swatch')].map((e) => Math.round(e.getBoundingClientRect().width)) };
      });
      ok(d.simpleShown && d.simple.join() === exp.simple.join() && d.best.join() === exp.best.join(), 'debug mode shows both mixes on frozen sliders, simple above absolute best', [d.simple, d.best]);
      ok(d.captions.join() === 'Target,Limited to 3,Best possible' && d.titles.join('|') === 'Best possible mix, limited to at most 3 primaries|Best possible mix', 'with the same names as captions (short) and titles', [d.captions, d.titles]);
      ok(/Best possible mix, limited to at most 3 primaries: score \d+\.\d%/.test(d.stats) && /Best possible mix: score \d+\.\d%/.test(d.stats) && !/simple|absolute/i.test(d.stats), 'and both scores in the stats, under the same names', d.stats);
      ok(d.swatches.length === 3 && d.swatches.every((w) => w > 60), 'three swatches', d.swatches);
    }
    // ---- a target where the simple mix is already the best: one answer
    await typeInto('#fHex', toHex(oneRgb));
    await page.waitForFunction(() => /Full solve/.test(document.getElementById('dbgStats').textContent) && getComputedStyle(document.getElementById('dbgTarget')).backgroundColor === 'rgb(60, 160, 80)', { timeout: 8000 }).catch(() => {});
    {
      const expOne = await expectedFor(oneRgb);
      await page.waitForFunction((w) => [...document.querySelectorAll('#dbgRows .mix-row input')].map((e) => +e.value).join() === w, { timeout: 8000 }, expOne.best.join());
      const d = await page.evaluate(() => {
        const shown = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return b.width > 0 && b.height > 0; };
        return { simpleShown: shown('dbgRowsSimple') || shown('dbgSimpleCol') || shown('dbgSimpleTitle'), caption: document.getElementById('dbgBestCaption').textContent, title: document.getElementById('dbgBestTitle').textContent, stats: document.getElementById('dbgStats').textContent };
      });
      ok(expOne.same && !d.simpleShown && d.caption === 'Best mix' && d.title === 'Best mix' && !/limited|possible|simple/i.test(d.stats) && /^Best mix: score/m.test(d.stats), 'debug mode: when the limited mix already is the best there is one block, just called "Best mix"', d);
    }
    await page.click('#debugBtn');
    await page.click('#debugBtn'); await page.click('#debugBtn'); // (leave debug mode off)
    // back to the round for the one-answer check in the normal view
    await page.click('#startBtn'); await waitQuiz();
    await page.click('#answerBtn');
    rows = await answerRows();
    const expOne = await expectedFor(oneRgb);
    ok(rows.length === 1 && expOne.same, 'a target whose simple mix is already the best shows just ONE answer row', rows.length);
    ok(/^Best mix( \(closest achievable.*\))?$/.test(rows[0].label), 'a single answer is simply called "Best mix"', rows[0].label);
    ok(rows[0].bar.join() === expOne.simple.join() && primariesIn(rows[0].bar) <= 3, 'and it is the simple answer, with at most 3 primaries', rows[0].bar);
    await page.click('#restartBtn').catch(() => {});

    // ---- a target the paints cannot reach: the name stays the same, plus one short note that it is the closest possible
    await typeInto('#fHex', '#00FFFF');
    await page.click('#startBtn'); await waitQuiz();
    await page.click('#answerBtn');
    rows = await answerRows();
    ok(rows.length >= 1 && rows.every((r) => /^Best (mix|possible mix|possible mix, limited to at most 3 primaries)( \(closest achievable: these paints cannot match the target exactly\))?$/.test(r.label)), 'unreachable target: same names, with a short "closest achievable" note on the final answer', rows.map((r) => r.label));
    ok(/\(closest achievable: these paints cannot match the target exactly\)$/.test(rows[rows.length - 1].label) && rows.slice(0, -1).every((r) => !/closest/.test(r.label)), 'and the note is only on the last row (the best one)', rows.map((r) => r.label));
    await page.click('#restartBtn').catch(() => {});

    // ---- on a 320px phone, debug mode with three swatches and two blocks still fits
    {
      const p2 = await browser.newPage();
      await p2.setViewport({ width: 320, height: 640, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
      await p2.goto('file://' + path.join(root, 'paintmixer.html'));
      await p2.evaluate((hex) => { const e = document.getElementById('fHex'); e.focus(); e.value = hex; e.dispatchEvent(new Event('input', { bubbles: true })); }, toHex(twoRgb));
      await p2.click('#debugBtn');
      await p2.waitForFunction(() => /Full solve/.test(document.getElementById('dbgStats').textContent) && document.getElementById('dbgRowsSimple').children.length === 8, { timeout: 8000 });
      const m = await p2.evaluate(() => ({ over: document.documentElement.scrollWidth - window.innerWidth, sw: [...document.querySelectorAll('.dbg-swatch')].map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height), Math.round(b.right)]; }), vw: window.innerWidth }));
      ok(m.over <= 0 && m.sw.length === 3 && m.sw.every(([w, h, r]) => Math.abs(w - h) <= 1 && r <= m.vw), '320px phone: debug mode with the three swatches fits without sideways scrolling, swatches stay square', m);
      await p2.close();
    }
  }

  section('shuffle');
  {
    await page.click('#shuffleBtn');
    await waitQuiz();
    const hex = (await val('#fHex')).toUpperCase();
    const t = await page.$eval('#targetSwatch', (e) => getComputedStyle(e).backgroundColor);
    const [r, g, b] = await rgbFields();
    ok(t === `rgb(${r}, ${g}, ${b})` && hex.length === 7, 'shuffle sets the picker to the target and starts the round', [t, hex]);
    ok((await page.$$eval('#rows .row', (e) => e.length)) === 0 && (await rowCount()) === 8, 'a fresh round after shuffle');
    const seen = new Set();
    for (let i = 0; i < 12; i++) { await page.click('#shuffleBtn'); await waitQuiz(); seen.add(await page.$eval('#targetSwatch', (e) => getComputedStyle(e).backgroundColor)); }
    ok(seen.size >= 10, 'shuffle gives different targets', seen.size);
    // the target is just three independent random channel values: stub Math.random to check exactly
    const stub = (seq) => page.evaluate((seq) => { window.__rand = Math.random; let i = 0; Math.random = () => seq[i++ % seq.length]; }, seq);
    const unstub = () => page.evaluate(() => { Math.random = window.__rand; });
    await stub([0.9999, 0, 0.9999]);
    await page.click('#shuffleBtn'); await waitQuiz();
    ok((await page.$eval('#targetSwatch', (e) => getComputedStyle(e).backgroundColor)) === 'rgb(255, 0, 255)', 'random numbers 0.9999, 0, 0.9999 give R=255, G=0, B=255', await page.$eval('#targetSwatch', (e) => getComputedStyle(e).backgroundColor));
    ok((await rgbFields()).join() === '255,0,255', 'and the picker shows the same colour', await rgbFields());
    ok(await visible('#notice') && /outside what these paints can mix/.test(await text('#notice')), 'a shuffled colour the paints cannot reach gets the "outside the paints\' reach" notice');
    await stub([0.5, 0.5, 0.5]);
    await page.click('#shuffleBtn'); await waitQuiz();
    ok((await rgbFields()).join() === '128,128,128' && !(await visible('#notice')), 'a reachable shuffled colour (mid grey) gets no notice', await rgbFields());
    await unstub();
    await shot('03-shuffle-round');
  }

  section('live preview');
  {
    await typeInto('#fHex', '#3CA050');
    await page.click('#startBtn');
    await waitQuiz();
    const expected = (w) => page.evaluate((w) => PM.mix.mixDisplay(PM.paintSets[0].mixer, w).hex, w);
    const previewHex = () => page.$eval('#previewSwatch', (e) => { const c = getComputedStyle(e).backgroundColor.match(/\d+/g).map(Number); return '#' + c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase(); });
    ok(!(await visible('#previewCol')), 'live preview is off by default: no preview swatch');
    await page.click('#livePreview'); // look at the empty swatch, then switch it off again
    {
      const d = await snap(await $('#previewSwatch'));
      ok(await page.$eval('#previewSwatch', (e) => e.classList.contains('empty')), 'the preview swatch is "empty" while nothing is set');
      const ck = checkerStats(d, range(6, d.w - 24), range(6, d.h - 24), 8);
      ok(ck.colours <= 4 && ck.sameX2 > 0.95 && ck.sameY2 > 0.95 && ck.diffX1 > 0.9 && ck.diffY1 > 0.9, 'the empty preview swatch is a white/grey checkerboard (8px squares), like transparency in Photoshop', ck);
      const hist = new Set(); for (const [x, y] of [[10, 10], [18, 10], [10, 18], [18, 18], [26, 10]]) hist.add(d.px(x, y)[0]);
      ok([...hist].every((v) => v === 204 || v === 255), 'its two colours are exactly white and #CCCCCC', [...hist]);
    }
    await page.click('#livePreview');
    await setSlider(ULTRA, 50);
    ok(!(await visible('#previewCol')), 'still no preview swatch with sliders moved');
    await page.click('#livePreview');
    ok(await visible('#previewCol'), 'ticking Live preview shows the preview swatch next to the target');
    const tb = await (await $('#targetSwatch')).boundingBox(), pb = await (await $('#previewSwatch')).boundingBox();
    ok(Math.abs(pb.x - (tb.x + tb.width)) <= 2 && Math.abs(pb.y - tb.y) <= 1, 'preview touches the target swatch', [tb, pb]);
    // the user's example: ultramarine at 50 alone previews as ultramarine at 100
    ok((await previewHex()) === (await expected([0, 0, 0, 0, 100, 0, 0, 0])), 'ultramarine 50 alone previews as ultramarine 100', await previewHex());
    ok(await submitDisabled(), 'the preview does not make an incomplete mix submittable');
    // the user's second example: cadmium red 30 + lemon 20 previews as 60 + 40
    await setSlider(ULTRA, 0);
    await build({ [RED_W]: 30, [LEMON]: 20 });
    ok((await previewHex()) === (await expected([60, 0, 0, 40, 0, 0, 0, 0])), 'cadmium red 30 + lemon 20 previews as 60 + 40', await previewHex());
    ok(await page.$eval('#previewSwatch', (e) => !e.classList.contains('empty')), 'preview swatch is filled while paint is set');
    await setSlider(RED_W, 60); await setSlider(LEMON, 40);
    ok((await previewHex()) === (await expected([60, 0, 0, 40, 0, 0, 0, 0])), 'the same ratio at full budget gives the same preview');
    // updates live as a slider moves, and empties when everything is back to 0
    const before = await previewHex();
    await setSlider(LEMON, 10);
    ok((await previewHex()) !== before, 'preview changes while a slider moves');
    await setSlider(RED_W, 0); await setSlider(LEMON, 0);
    ok(await page.$eval('#previewSwatch', (e) => e.classList.contains('empty')), 'preview is empty when every slider is 0');
    // after submitting, the sliders stay and so does the preview: it still shows the mix that was just submitted
    await build({ [RED_W]: 20, [LEMON]: 80 });
    await page.click('#submitBtn');
    ok(!(await page.$eval('#previewSwatch', (e) => e.classList.contains('empty'))) && (await previewHex()) === (await expected([20, 0, 0, 80, 0, 0, 0, 0])), 'the preview keeps showing the submitted mix (the sliders did not move)', await previewHex());
    await shot('05-live-preview');
    await page.click('#livePreview');
    ok(!(await visible('#previewCol')), 'unticking hides the preview again');
    await page.click('#answerBtn');
  }

  section('live-mix marker on the picker');
  {
    const ghost = () => page.evaluate(() => {
      const g = (id) => { const e = document.getElementById(id), cs = getComputedStyle(e), b = e.getBoundingClientRect(); return { hidden: e.hidden, shown: b.width > 0 && b.height > 0, left: parseFloat(e.style.left), top: parseFloat(e.style.top), bg: cs.backgroundColor, pe: cs.pointerEvents, cx: b.left + b.width / 2, cy: b.top + b.height / 2 }; };
      return { sv: g('svGhost'), hue: g('hueGhost') };
    });
    const cursor = () => page.evaluate(() => ({ sv: [document.getElementById('svHandle').style.left, document.getElementById('svHandle').style.top], hue: document.getElementById('hueHandle').style.top,
      rgb: PM.picker.getRgb().join(), hex: document.getElementById('fHex').value, fields: ['fR', 'fG', 'fB', 'fH', 'fS', 'fV'].map((i) => document.getElementById(i).value).join() }));
    // where the marker should be for a given slider setting (normal mode: the preview scales the sliders up to 100 with the app's own rounding)
    const expectFor = (w) => page.evaluate((w) => { const r = PM.mix.mixDisplay(PM.paintSets[0].mixer, PM.game.normalized(w)).rgb.map(Math.round); const hsb = PM.color.rgbToHsb(r); return { s: hsb[1], top: 100 - hsb[2], h: hsb[0] / 360 * 100, rgb: `rgb(${r[0]}, ${r[1]}, ${r[2]})`, spread: Math.max(...r) - Math.min(...r) }; }, w);
    const near = (a, b, tol) => Math.abs(a - b) <= tol;

    await typeInto('#fHex', '#6FB84A');
    await page.click('#startBtn'); await waitQuiz();
    ok((await ghost()).sv.hidden && (await ghost()).hue.hidden, 'no marker while the live preview is off');
    await page.click('#livePreview');
    ok((await ghost()).sv.hidden && (await ghost()).hue.hidden, 'live preview on but nothing mixed yet: no marker');

    // lemon 30 + cerulean 20 (previewed as 60 + 40)
    const cur0 = await cursor();
    await build({ [LEMON]: 30, [CERULEAN]: 20 });
    let g = await ghost(), e = await expectFor([0, 0, 0, 60, 0, 40, 0, 0]);
    const swatch = await page.$eval('#previewSwatch', (x) => getComputedStyle(x).backgroundColor);
    ok(g.sv.shown && g.hue.shown && !g.sv.hidden, 'a marker appears in the square and on the hue strip', g);
    ok(near(g.sv.left, e.s, 0.05) && near(g.sv.top, e.top, 0.05), `in the square it sits at the mix's saturation/brightness (${e.s.toFixed(1)}, ${(100 - e.top).toFixed(1)})`, [g.sv, e]);
    ok(near(g.hue.top, e.h, 0.05), `on the strip it sits at the mix's hue (${(e.h * 3.6).toFixed(0)} deg)`, [g.hue.top, e.h]);
    ok(g.sv.bg === swatch && g.hue.bg === swatch && swatch === e.rgb, 'and both markers are filled with the preview swatch\'s colour', [g.sv.bg, g.hue.bg, swatch]);
    ok(JSON.stringify(await cursor()) === JSON.stringify(cur0), 'the real cursor, the strip handle and all the fields did not move', [await cursor(), cur0]);
    ok(g.sv.pe === 'none' && g.hue.pe === 'none', 'the markers never catch the mouse');

    // it follows the mix
    await setSlider(CERULEAN, 60); await setSlider(LEMON, 10); await setSlider(HANSA, 15);
    g = await ghost(); e = await expectFor([0, 0, 15, 10, 0, 60, 0, 0]);
    ok(near(g.sv.left, e.s, 0.05) && near(g.sv.top, e.top, 0.05) && near(g.hue.top, e.h, 0.05), 'it moves as the sliders move (a three-paint mix)', [g, e]);
    ok(JSON.stringify(await cursor()) === JSON.stringify(cur0), 'and the real cursor still has not moved');
    const before = g;
    await setSlider(CERULEAN, 10);
    ok((await ghost()).sv.left !== before.sv.left || (await ghost()).sv.top !== before.sv.top, 'every slider change updates it');

    // the pointer goes straight through the marker to the square beneath
    g = await ghost();
    await page.mouse.click(g.sv.cx, g.sv.cy);
    const cur1 = await cursor();
    ok(cur1.rgb !== cur0.rgb && (await ghost()).sv.shown, 'clicking right on the marker still picks that point of the square', [cur0.rgb, cur1.rgb]);

    // near-greys have no hue, so no hue marker (the square marker stays)
    await clearMix(); await setSlider(WHITE, 40);
    g = await ghost(); e = await expectFor([0, 0, 0, 0, 0, 0, 100, 0]);
    ok(g.sv.shown && e.spread < 3 && !g.hue.shown, 'a white-ish mix has a marker in the square but none on the hue strip', [g, e.spread]);
    await clearMix();
    ok((await ghost()).sv.hidden && (await ghost()).hue.hidden, 'zeroing every slider removes the markers');
    await build({ [LEMON]: 30, [CERULEAN]: 20 });
    ok((await ghost()).sv.shown, '(markers back)');

    // submitting keeps the sliders, so it keeps the marker too
    await page.click('#submitNormBtn');
    ok((await ghost()).sv.shown, 'submitting leaves the marker where the (unchanged) sliders put it');

    // switching things off and on
    await page.click('#livePreview');
    ok((await ghost()).sv.hidden && (await ghost()).hue.hidden, 'unticking Live preview hides both markers');
    await page.click('#livePreview');
    ok((await ghost()).sv.shown, 'ticking it again brings them back');
    await page.click('#debugBtn');
    ok((await ghost()).sv.hidden && (await ghost()).hue.hidden, 'debug mode shows no markers (the picker is for picking there)');
    await page.click('#debugBtn');
    ok((await ghost()).sv.shown, 'and leaving debug mode restores them');

    // the temporary preview after "Show answer" is marked too, even with the checkbox off
    await page.click('#livePreview');
    ok((await ghost()).sv.hidden, '(checkbox off again: no marker)');
    await page.click('#answerBtn');
    const answerSwatch = await page.$eval('#previewSwatch', (x) => getComputedStyle(x).backgroundColor);
    g = await ghost();
    ok(g.sv.shown && g.sv.bg === answerSwatch, 'after Show answer the temporary preview is marked as well, in the answer colour', [g.sv, answerSwatch]);
    await setSlider(LEMON, 5);
    ok((await ghost()).sv.bg === await page.$eval('#previewSwatch', (x) => getComputedStyle(x).backgroundColor), 'and it follows the experiments with the sliders');
    // a new round: nothing mixed, nothing marked
    await page.click('#startBtn'); await waitQuiz();
    ok((await ghost()).sv.hidden && (await ghost()).hue.hidden, 'a new round starts without markers');
    await page.click('#answerBtn');
    await shot('20-live-mix-marker');
  }

  section('submit mix (normalized)');
  {
    await typeInto('#fHex', '#3CA050');
    await page.click('#startBtn');
    await waitQuiz();
    const normDisabled = () => page.$eval('#submitNormBtn', (e) => e.disabled);
    const expected = (w) => page.evaluate((w) => PM.mix.mixDisplay(PM.paintSets[0].mixer, w).hex, w);
    const swatchHex = (sel) => page.$eval(sel, (e) => { const c = getComputedStyle(e).backgroundColor.match(/\d+/g).map(Number); return '#' + c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase(); });
    const lastRow = () => page.$eval('#rows .row:last-child', (e) => ({
      label: e.querySelector('.label').textContent,
      bar: [...e.querySelectorAll('.mini .seg')].map((c) => parseInt(c.style.flexBasis, 10)),
      mix: (() => { const c = getComputedStyle(e.querySelector('.pair .sw')).backgroundColor.match(/\d+/g).map(Number); return '#' + c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase(); })(),
    }));
    const buttons = await page.$$eval('#quiz .buttons button', (e) => e.map((b) => b.textContent));
    ok(buttons.join('|') === 'Submit mix|Submit mix (normalized)|Show answer and end this round', 'the normalized button sits between Submit mix and Show answer', buttons);
    ok(await submitDisabled() && await normDisabled(), 'both submit buttons are disabled while every slider is 0');
    await page.click('#livePreview');

    // the first example: ultramarine 50 alone is submitted as ultramarine 100
    await setSlider(ULTRA, 50);
    ok(await submitDisabled() && !(await normDisabled()), 'at 50% only the normalized button is enabled');
    const prev = await swatchHex('#previewSwatch');
    await page.click('#submitNormBtn');
    let row = await lastRow();
    ok(row.bar.join() === '0,0,0,0,100,0,0,0', 'ultramarine 50 is submitted as ultramarine 100', row.bar);
    ok(row.mix === prev && row.mix === (await expected([0, 0, 0, 0, 100, 0, 0, 0])), 'the submitted colour is exactly the one the preview showed', [row.mix, prev]);
    ok(/^Mix 1 \(normalized from 50%\)$/.test(row.label), 'the row says it was normalized, and from what', row.label);
    ok((await mixW()).join() === '0,0,0,0,50,0,0,0' && (await sliderVal(ULTRA)) === 50 && (await swatchHex('#previewSwatch')) === prev, 'the sliders stay as set after a normalized submission (ultramarine still 50, it is not scaled up to 100 on screen)', await mixW());
    // the second example: cadmium red 30 + lemon 20 is submitted as 60 + 40
    await clearMix();
    await build({ [RED_W]: 30, [LEMON]: 20 });
    const prev2 = await swatchHex('#previewSwatch');
    await page.click('#submitNormBtn');
    row = await lastRow();
    ok(row.bar.join() === '60,0,0,40,0,0,0,0' && row.mix === prev2, 'cadmium red 30 + lemon 20 is submitted as 60 + 40', [row.bar, row.mix, prev2]);
    ok(/normalized from 50%/.test(row.label), 'label shows the 50% it came from', row.label);
    // scaled values that are not whole percents are rounded so the row still adds up to exactly 100
    await clearMix();
    await build({ [HANSA]: 1, [LEMON]: 1, [ULTRA]: 1 });
    const prev3 = await swatchHex('#previewSwatch');
    await page.click('#submitNormBtn');
    row = await lastRow();
    ok(row.bar.reduce((a, b) => a + b, 0) === 100 && [...row.bar].sort((a, b) => b - a).slice(0, 3).join() === '34,33,33', '1+1+1 is submitted as 34/33/33 (sums to 100)', row.bar);
    ok(row.mix === prev3, 'and the preview shows that same rounded mix', [row.mix, prev3]);
    ok(/normalized from 3%/.test(row.label), 'label shows 3%', row.label);
    // a complete 100% mix behaves like a normal submission: no "normalized" note, identical result
    await clearMix();
    await build({ [RED_W]: 60, [LEMON]: 40 });
    ok(!(await submitDisabled()) && !(await normDisabled()), 'at 100% both buttons are enabled');
    await page.click('#submitNormBtn');
    row = await lastRow();
    ok(row.bar.join() === '60,0,0,40,0,0,0,0' && /^Mix 4$/.test(row.label) && row.mix === (await expected([60, 0, 0, 40, 0, 0, 0, 0])), 'at 100% it is the plain mix, labelled without a note', [row.bar, row.label]);
    // sliders that were reduced below 100 are not "fixed up" by Submit mix: that button still refuses
    await clearMix();
    await setSlider(ULTRA, 50);
    const rowsNow = await page.$$eval('#rows .row', (e) => e.length);
    ok(await submitDisabled(), 'Submit mix is disabled at 50% (it still needs a complete mix)');
    await page.evaluate(() => PM.game.submit(false)); // even a forced call must not submit it
    ok((await page.$$eval('#rows .row', (e) => e.length)) === rowsNow, 'and forcing it does not submit an incomplete mix');
    await setSlider(ULTRA, 0);
    await page.click('#livePreview');
    await page.click('#answerBtn');
    ok(await submitDisabled() && await normDisabled(), 'both submit buttons are disabled after the round ends');
  }

  section('normalization arithmetic');
  {
    const res = await page.evaluate(() => {
      let bad = 0, worst = 0, n = 0;
      for (let t = 0; t < 5000; t++) {
        const w = [0, 0, 0, 0, 0, 0, 0, 0]; let left = 100;
        for (let i = 0; i < 8 && left > 0; i++) { if (Math.random() < 0.5) continue; const v = Math.floor(Math.random() * (left + 1)); w[i] = v; left -= v; }
        const total = w.reduce((a, b) => a + b, 0);
        if (total === 0) continue;
        const o = PM.game.normalized(w); n++;
        const sum = o.reduce((a, b) => a + b, 0);
        if (sum !== 100 || o.some((v, i) => !Number.isInteger(v) || v < 0 || (w[i] === 0 && v !== 0))) bad++;
        o.forEach((v, i) => { worst = Math.max(worst, Math.abs(v - (w[i] * 100) / total)); });
      }
      return { bad, worst, n };
    });
    ok(res.bad === 0, 'normalized() always gives whole, non-negative percents summing to 100 and never invents a paint (' + res.n + ' random vectors)', res);
    ok(res.worst < 1, 'every share is within one percentage point of the exact scaled value', res.worst);
  }

  section('submit mix (normalized) in watercolor mode');
  {
    await page.click('#startBtn');
    await waitQuiz();
    await page.click('#watercolor');
    await setSlider(ULTRA, 50);
    const normDisabled = await page.$eval('#submitNormBtn', (e) => e.disabled);
    ok(!normDisabled && !(await submitDisabled()), 'in watercolor mode both buttons accept 50%');
    await page.click('#submitNormBtn');
    const bar = await page.$eval('#rows .row:last-child .mini', (e) => [...e.children].map((c) => parseInt(c.style.flexBasis, 10)));
    const label = await page.$eval('#rows .row:last-child .label', (e) => e.textContent);
    ok(bar.join() === '0,0,0,0,50,0,50,0', 'it submits the preview: ultramarine 50 + white 50 (padded, not scaled)', bar);
    ok(label === 'Mix 1', 'no "normalized" note: nothing was scaled', label);
    await page.click('#watercolor');
    await page.click('#answerBtn');
  }

  section('watercolor mode');
  {
    await page.click('#startBtn');
    await waitQuiz();
    const expected = (w) => page.evaluate((w) => PM.mix.mixDisplay(PM.paintSets[0].mixer, w).hex, w);
    const previewHex = () => page.$eval('#previewSwatch', (e) => { const c = getComputedStyle(e).backgroundColor.match(/\d+/g).map(Number); return '#' + c.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase(); });
    // normal mode first: 50% is not submittable
    await setSlider(ULTRA, 50);
    ok(await submitDisabled() && (await budget()) === 'Remaining 50%', 'normal mode: 50% is not enough to submit', await budget());
    await page.click('#watercolor');
    ok(!(await submitDisabled()) && (await budget()) === 'Adds 50% white', 'watercolor mode: 50% can be submitted, the rest is white', await budget());
    ok((await cap(RED_W)) === 50, 'the 100% budget cap still applies in watercolor mode', await cap(RED_W));
    // the white slider is automatic and locked out
    const whiteInfo = () => page.$eval(`.mix-row[data-i="${WHITE}"]`, (r) => ({ value: +r.querySelector('input').value, disabled: r.querySelector('input').disabled, label: r.querySelector('.val').textContent, tag: !r.querySelector('.auto').hidden }));
    let wi = await whiteInfo();
    ok(wi.value === 50 && wi.label === '50%' && wi.disabled && wi.tag, 'white slider shows 100 - the others (50), is disabled and tagged auto', wi);
    ok(await page.$$eval('#mixRows .mix-row:not([data-i="6"]) input', (e) => e.every((x) => !x.disabled)), 'every other slider stays usable');
    ok(!(await page.$eval(`.mix-row[data-i="${WHITE}"] .cap-mark`, (e) => getComputedStyle(e).display !== 'none')), 'the automatic white slider shows no budget bar (it is not limited by the budget, it is locked)');
    ok(await page.$eval(`.mix-row[data-i="${RED_W}"] .cap-mark`, (e) => getComputedStyle(e).display !== 'none'), 'the paint sliders still show their budget bar in watercolor mode');
    await setSlider(ULTRA, 20);
    ok((await whiteInfo()).value === 80, 'white moves by itself when another slider changes (ultramarine 20 -> white 80)', await whiteInfo());
    await setSlider(ULTRA, 50);
    ok((await whiteInfo()).value === 50, 'and back (ultramarine 50 -> white 50)', await whiteInfo());
    await setSlider(WHITE, 5); // a script can still send events to a disabled control: they must be ignored
    wi = await whiteInfo();
    ok(wi.value === 50 && (await mixW())[ULTRA] === 50 && (await mixW())[WHITE] === 50, 'forcing a value onto the white slider is ignored', [wi, await mixW()]);
    const wb = await (await slider(WHITE)).boundingBox();
    await page.mouse.move(wb.x + wb.width * 0.5, wb.y + wb.height / 2);
    await page.mouse.down(); await page.mouse.move(wb.x + 5, wb.y + wb.height / 2, { steps: 5 }); await page.mouse.up();
    ok((await whiteInfo()).value === 50, 'dragging the white slider with the mouse does nothing', await whiteInfo());
    await (await slider(WHITE)).focus().catch(() => {});
    await page.keyboard.press('ArrowLeft');
    ok((await whiteInfo()).value === 50, 'arrow keys do nothing on the white slider either');
    await page.click('#livePreview');
    ok((await previewHex()) === (await expected([0, 0, 0, 0, 50, 0, 50, 0])), 'preview pads with white: ultramarine 50 + white 50 (not normalised to ultramarine 100)', await previewHex());
    ok((await previewHex()) !== (await expected([0, 0, 0, 0, 100, 0, 0, 0])), 'watercolor preview differs from the normalised one');
    await setSlider(CERULEAN, 30);
    ok((await budget()) === 'Adds 20% white' && (await previewHex()) === (await expected([0, 0, 0, 0, 50, 30, 20, 0])), 'preview follows the sliders, white fills the rest', [await budget(), await previewHex()]);
    // submit: the actual result uses the padded weights
    await page.click('#submitBtn');
    const row = await page.$eval('#rows .row:last-child', (e) => ({
      mix: getComputedStyle(e.querySelector('.pair .sw')).backgroundColor,
      bar: [...e.querySelectorAll('.mini .seg')].map((c) => parseInt(c.style.flexBasis, 10)),
    }));
    ok(row.bar.join() === '0,0,0,0,50,30,20,0', 'the history row shows the white that was added', row.bar);
    const wantRgb = await page.evaluate(() => { const r = PM.mix.mixDisplay(PM.paintSets[0].mixer, [0, 0, 0, 0, 50, 30, 20, 0]).rgb.map(Math.round); return `rgb(${r[0]}, ${r[1]}, ${r[2]})`; });
    ok(row.mix === wantRgb, 'the submitted result is the padded mix', [row.mix, wantRgb]);
    ok((await mixW()).join() === '0,0,0,0,50,30,20,0' && (await budget()) === 'Adds 20% white' && !(await submitDisabled()), 'after a watercolor submission the paints stay as set and the automatic white stays at 20', await mixW());
    // a full 100% mix gets no extra white
    await clearMix();
    await build({ [RED_W]: 60, [LEMON]: 40 });
    ok((await budget()) === 'Ready to submit', 'at 100% nothing is added', await budget());
    await page.click('#submitBtn');
    const bar2 = await page.$eval('#rows .row:last-child .mini', (e) => [...e.children].map((c) => parseInt(c.style.flexBasis, 10)));
    ok(bar2.join() === '60,0,0,40,0,0,0,0', 'a full mix is submitted unchanged', bar2);
    // toggling back: normal mode demands 100 again, and white is the user's again, starting at 0
    await clearMix();
    await setSlider(ULTRA, 50);
    await page.click('#watercolor');
    const wi2 = await page.$eval(`.mix-row[data-i="${WHITE}"]`, (r) => ({ value: +r.querySelector('input').value, disabled: r.querySelector('input').disabled, tag: !r.querySelector('.auto').hidden }));
    ok(wi2.value === 0 && !wi2.disabled && !wi2.tag, 'switching watercolor off gives the white slider back to the user, at 0', wi2);
    ok(await submitDisabled() && (await budget()) === 'Remaining 50%', 'switching watercolor off restores the 100% rule');
    await setSlider(WHITE, 20);
    ok((await sliderVal(WHITE)) === 20 && (await mixW())[WHITE] === 20, 'the white slider can be set by hand again');
    // switching watercolor on throws a manual white value away: white becomes 100 - the paints
    await page.click('#watercolor');
    ok((await sliderVal(WHITE)) === 50 && (await mixW())[WHITE] === 50, 'switching watercolor on replaces a manual white by 100 - paints', [await sliderVal(WHITE), await mixW()]);
    await page.click('#watercolor');
    await setSlider(WHITE, 0);
    ok((await previewHex()) === (await expected([0, 0, 0, 0, 100, 0, 0, 0])), 'and the preview is normalised again');
    await page.click('#livePreview');
    // answer rows still work and never score worse than the attempts
    await page.click('#answerBtn');
    const sc = await page.$$eval('#rows .row .score', (e) => e.map((x) => parseFloat(x.textContent)));
    ok(sc[sc.length - 1] >= Math.max(...sc.slice(0, -1)) - 1e-9, 'the answer is at least as good as the watercolor attempts', sc);
  }

  section('option checkboxes: where they live');
  {
    const shownIn = (pg, sel) => pg.$eval(sel, (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }).catch(() => false);
    const home = (pg) => pg.evaluate(() => {
      const o = document.getElementById('options'), r = o.getBoundingClientRect(), q = (sel) => document.querySelector(sel).getBoundingClientRect();
      return { parent: o.parentElement.id || o.parentElement.className, inQuiz: document.getElementById('quiz').contains(o), inLeft: document.querySelector('.left').contains(o),
        top: r.top, bottom: r.bottom, swatchesBottom: q('.swatch-pair').bottom, mixerTop: q('.mixer').top, boxes: [...o.querySelectorAll('input')].map((i) => i.checked).join() };
    });
    const pw = await browser.newPage();
    await pw.setViewport({ width: 1100, height: 800 });
    await pw.goto('file://' + path.join(root, 'paintmixer.html'));
    let h = await home(pw);
    ok(h.inQuiz && !h.inLeft && h.parent === 'quiz', 'two-column layout: the checkboxes belong to the practice panel', h);
    ok(await pw.evaluate(() => document.querySelectorAll('.left input[type="checkbox"]').length === 0 && document.querySelector('.actions').children.length === 1), 'and the left panel has none: its action area holds only the two start buttons');
    ok(!(await shownIn(pw, '#livePreview')) && !(await shownIn(pw, '#watercolor')), 'before a round the practice panel is not shown, so neither are they');
    await pw.click('#shuffleBtn'); await pw.waitForSelector('#quiz:not([hidden])');
    h = await home(pw);
    ok(await shownIn(pw, '#livePreview') && await shownIn(pw, '#watercolor'), 'during a round they are shown');
    ok(h.top >= h.swatchesBottom - 0.5 && h.bottom <= h.mixerTop + 0.5, 'below the target / preview swatches and above "Your mix"', [h.swatchesBottom, h.top, h.bottom, h.mixerTop]);
    // the two start buttons share a row (the left panel is no longer crammed)
    const startRow = await pw.evaluate(() => { const a = document.getElementById('startBtn').getBoundingClientRect(), b = document.getElementById('shuffleBtn').getBoundingClientRect(); return { sameRow: Math.abs(a.top - b.top) < 1, h: a.height, w: [a.width, b.width] }; });
    ok(startRow.sameRow && startRow.h < 70 && startRow.w.every((x) => x > 130), 'the two start buttons share one row with room to spare (two lines each, not squeezed)', startRow);
    // they still work from there, and keep their state from round to round
    await pw.click('#livePreview'); await pw.click('#watercolor');
    ok(await shownIn(pw, '#previewCol'), 'ticking Live preview in the practice panel still shows the preview');
    await pw.click('#shuffleBtn'); await pw.waitForSelector('#quiz:not([hidden])');
    ok((await home(pw)).boxes === 'true,true', 'a new round keeps both boxes ticked', (await home(pw)).boxes);
    // not in debug mode
    await pw.click('#debugBtn');
    ok(!(await shownIn(pw, '#livePreview')), 'debug mode shows no checkboxes');
    await pw.click('#debugBtn');
    ok(await shownIn(pw, '#livePreview'), 'and leaving debug mode brings them back');
    // across the phone breakpoint, without reloading: the same element moves, with its state
    await pw.setViewport({ width: 600, height: 800 });
    await pw.waitForFunction(() => document.getElementById('options').parentElement.classList.contains('app'), { timeout: 3000 });
    h = await home(pw);
    ok(h.parent === 'app' && !h.inQuiz && h.boxes === 'true,true', 'shrinking the window to phone size moves the checkboxes to the top of the page, still ticked', h);
    ok(await shownIn(pw, '#livePreview') && Math.abs((await pw.$eval('#options', (e) => e.getBoundingClientRect().top))) < 1, 'and they are the sticky bar at the very top');
    await pw.setViewport({ width: 1100, height: 800 });
    await pw.waitForFunction(() => document.getElementById('quiz').contains(document.getElementById('options')), { timeout: 3000 });
    h = await home(pw);
    ok(h.inQuiz && h.top >= h.swatchesBottom - 0.5 && h.bottom <= h.mixerTop + 0.5 && h.boxes === 'true,true', 'growing it back puts them between the swatches and "Your mix" again, still ticked', h);
    // the first page of the phone layout has them too (no round needed)
    const pp = await browser.newPage();
    await pp.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await pp.goto('file://' + path.join(root, 'paintmixer.html'));
    ok((await home(pp)).parent === 'app' && await shownIn(pp, '#livePreview') && await shownIn(pp, '#sv'), 'phone, picker page: the checkboxes are at the top even though no round has started');
    await pp.close(); await pw.close();
  }

  section('debug button look');
  {
    const look = (sel) => page.$eval(sel, (e) => { const c = getComputedStyle(e); return [c.backgroundColor, c.borderTopColor, c.color].join(' | '); });
    await page.mouse.move(5, 5);
    ok((await look('#debugBtn')) === (await look('#shuffleBtn')), 'Debug button, not activated: same colours as a regular button (not greyed out)', [await look('#debugBtn'), await look('#shuffleBtn')]);
    await page.hover('#debugBtn');
    const hoverOff = await look('#debugBtn');
    await page.hover('#shuffleBtn');
    ok(hoverOff === (await look('#shuffleBtn')), 'and it reacts to the mouse like a regular button', [hoverOff, await look('#shuffleBtn')]);
    ok((await text('#debugBtn')) === 'Just calculate', 'Debug button, not activated: labelled "Just calculate"');
    await page.click('#debugBtn');   // activate; the mouse is still over it
    const on = 'rgb(255, 244, 214) | rgb(214, 164, 0) | rgb(107, 82, 0)';
    ok((await text('#debugBtn')) === 'Back to practice mode', 'activated: labelled "Back to practice mode"');
    ok((await text('#shuffleBtn')) === 'Get a random color', 'activated: the random button is labelled "Get a random color"');
    ok((await look('#debugBtn')) === on, 'activated: the yellow look, also while the mouse is still over the button', await look('#debugBtn'));
    await page.mouse.move(5, 5);
    ok((await look('#debugBtn')) === on, 'activated: and when the mouse is away', await look('#debugBtn'));
    await page.click('#debugBtn');   // leave debug mode
    await page.mouse.move(5, 5);
    ok((await look('#debugBtn')) === (await look('#shuffleBtn')), 'switched off again: back to the regular look');
    ok((await text('#debugBtn')) === 'Just calculate', 'switched off again: labelled "Just calculate" once more');
    ok((await text('#shuffleBtn')) === 'Start with a random color', 'switched off again: the random button is "Start with a random color" once more');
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
    const readRows = () => page.evaluate(() => [...document.querySelectorAll('#dbgRows .mix-row')].map((r) => ({
      name: r.querySelector('.name span').textContent,
      value: +r.querySelector('input').value,
      label: r.querySelector('.val').textContent,
      disabled: r.querySelector('input').disabled,
      unused: r.classList.contains('unused'),
    })));
    const dbg = await page.evaluate(() => ({
      stats: document.getElementById('dbgStats').textContent,
      tgt: getComputedStyle(document.getElementById('dbgTarget')).backgroundColor,
    }));
    let rows = await readRows();
    ok(rows.length === 8 && rows.map((r) => r.name).join('|') === 'Cadmium Red Pale Hue|Alizarin Crimson Hue|Hansa Yellow|Lemon Yellow Hue|Ultramarine|Cerulean Blue Hue|Titanium White|Ivory Black', 'one row per paint, in palette order, in the same style as the mixer', rows.map((r) => r.name));
    ok(rows.every((r) => r.disabled), 'every debug slider is frozen (disabled)');
    ok(await page.$$eval('#dbgRows .cap-mark', (e) => e.length === 8 && e.every((m) => getComputedStyle(m).display === 'none')), 'debug sliders show no budget bar');
    {
      const idle = rows.findIndex((r) => r.value === 0);
      const d = await snap(await page.$(`#dbgRows .mix-row[data-i="${idle}"] input`));
      // (an unused row is dimmed: its track, normally #ececec = 236, blends towards white: 255 - (255 - 236) * 0.45 = about 246)
      const cy = Math.round(d.h / 2), stray = [];
      for (let x = 24; x <= d.w - 3; x++) if (!isGrey(d.px(x, cy), 246)) stray.push([x, d.px(x, cy).join('/')]);
      ok(stray.length === 0, 'an unused debug slider is a steady (dimmed) grey right to its end (no stray sliver)', stray.slice(0, 3));
    }
    ok(rows.every((r) => r.label === r.value + '%'), 'each slider has its percentage to the right', rows);
    ok(rows.reduce((a, r) => a + r.value, 0) === 100, 'the shares sum to 100', rows.map((r) => r.value));
    const expectedW = await page.evaluate(() => PM.solver.solveAnswers(PM.paintSets[0].mixer, PM.color.rgbToOklab(PM.picker.getRgb())).best.w);
    ok(rows.map((r) => r.value).join() === expectedW.join(), 'the sliders show exactly the solver\'s best mix', [rows.map((r) => r.value), expectedW]);
    ok(rows.every((r) => r.unused === (r.value === 0)), 'paints the best mix does not use are dimmed');
    {
      const parts = await page.evaluate(() => [...document.querySelectorAll('#dbgRows .mix-row')].map((r) => { const o = (q) => { const e = r.querySelector(q); return e ? +getComputedStyle(e).opacity : null; }; return { unused: r.classList.contains('unused'), dot: o('.name i'), text: o('.name span'), tag: o('.name .temp'), val: o('.val'), slider: o('.slider-wrap') }; }));
      ok(parts.every((p) => p.dot === 1), 'the colour dot is never dimmed, used or not', parts.map((p) => p.dot));
      ok(parts.filter((p) => p.unused).every((p) => p.text < 0.6 && (p.tag === null || p.tag < 0.6) && p.val < 0.6 && p.slider < 0.6), 'an unused paint\'s name, tag, percentage and whole slider (track and knob) are dimmed', parts.filter((p) => p.unused));
      ok(parts.filter((p) => !p.unused).every((p) => p.text === 1 && p.val === 1 && p.slider === 1), 'a used paint is not dimmed at all', parts.filter((p) => !p.unused));
    }
    ok((await page.$$eval('#dbgRows .mix-row .temp:not(.auto)', (e) => e.length)) === 0, 'no warm/cool tags here either');
    // frozen: neither the mouse nor the keyboard can move them
    const used = rows.findIndex((r) => r.value > 0);
    const sb = await (await page.$(`#dbgRows .mix-row[data-i="${used}"] input`)).boundingBox();
    await page.mouse.move(sb.x + sb.width * 0.5, sb.y + sb.height / 2);
    await page.mouse.down(); await page.mouse.move(sb.x + sb.width - 3, sb.y + sb.height / 2, { steps: 6 }); await page.mouse.up();
    await page.keyboard.press('ArrowRight');
    ok(JSON.stringify((await readRows()).map((r) => r.value)) === JSON.stringify(rows.map((r) => r.value)), 'dragging or pressing keys on a debug slider changes nothing');
    // and they follow the picker
    await typeInto('#fHex', '#B02A60');
    // wait for the sliders to show the full solve for the NEW colour (the stats text still says "Full solve" from the old one)
    await page.waitForFunction(() => {
      const w = PM.solver.solve(PM.paintSets[0].mixer, PM.color.rgbToOklab(PM.picker.getRgb())).w;
      return /Full solve/.test(document.getElementById('dbgStats').textContent) &&
        [...document.querySelectorAll('#dbgRows .mix-row input')].every((e, i) => +e.value === w[i]);
    }, { timeout: 8000 });
    const rows2 = await readRows();
    const expected2 = await page.evaluate(() => PM.solver.solve(PM.paintSets[0].mixer, PM.color.rgbToOklab(PM.picker.getRgb())).w);
    ok(rows2.map((r) => r.value).join() === expected2.join() && rows2.map((r) => r.value).join() !== rows.map((r) => r.value).join(), 'the sliders move when the picked colour changes', [rows2.map((r) => r.value), expected2]);
    const [r, g, b] = await rgbFields();
    const tgtNow = await page.$eval('#dbgTarget', (e) => getComputedStyle(e).backgroundColor);
    ok(tgtNow === `rgb(${r}, ${g}, ${b})` && dbg.tgt !== tgtNow, 'debug target swatch follows the picker', [tgtNow, r, g, b]);
    ok(/score \d+\.\d%/i.test(dbg.stats), 'debug shows the score', dbg.stats);
    const ms = +dbg.stats.match(/Full solve in (\d+) ms/)[1];
    console.log('  full solve in browser:', ms, 'ms');
    ok(ms < 150, 'a full solve is comfortably interactive', ms);
    await shot('04-debug');
    const hexBefore = await val('#fHex');
    await page.click('#shuffleBtn');
    await new Promise((r) => setTimeout(r, 500));
    ok((await val('#fHex')) !== hexBefore && (await page.$$eval('#dbgRows .mix-row', (e) => e.length)) === 8, 'shuffle in debug mode shows the result at once');
    ok(!(await visible('#quiz')), 'shuffle in debug does not start a normal round');
    await page.click('#debugBtn');
    ok(await visible('#quiz') && !(await visible('#debugPane')), 'leaving debug restores the round in progress');
    ok((await sliderVal(WHITE)) === 40, 'the round (and its half-built mix) was untouched by debug mode', await sliderVal(WHITE));
    ok(await visible('#startBtn'), 'Start button is back');
  }

  section('responsive layout: wide and scaled (two columns)');
  {
    const open = async (w, h, mobile) => {
      const p2 = await browser.newPage();
      await p2.setViewport({ width: w, height: h, isMobile: !!mobile, hasTouch: !!mobile, deviceScaleFactor: mobile ? 2 : 1 });
      const log = { errs: [], dialogs: [] };
      p2.on('pageerror', (e) => log.errs.push('pageerror: ' + e.message));
      p2.on('console', (m) => { if (m.type() === 'error') log.errs.push(m.text()); });
      p2.on('dialog', async (d) => { log.dialogs.push(d.message()); await d.dismiss(); });
      await p2.goto('file://' + path.join(root, 'paintmixer.html'));
      return { p2, log };
    };
    const metrics = (p2) => p2.evaluate(() => {
      const r = (s) => { const e = document.querySelector(s); const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
      return {
        rem: parseFloat(getComputedStyle(document.documentElement).fontSize), vw: window.innerWidth,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        left: r('.left'), right: r('.right'), sv: r('#sv'), slider: r('.mix-row input.slider'),
        restartShown: getComputedStyle(document.getElementById('restartBtn')).display !== 'none',
        optionsPos: getComputedStyle(document.querySelector('.options')).position,
      };
    });
    for (const w of [1280, 1100, 1000, 900, 800, 760, 745]) {
      const { p2, log } = await open(w, 900);
      await p2.click('#shuffleBtn'); await p2.waitForSelector('#quiz:not([hidden])');
      const m = await metrics(p2);
      const wantRem = Math.max(11.8, Math.min(16, 0.016 * w));
      ok(Math.abs(m.rem - wantRem) < 0.06, `${w}px: base size is ${wantRem.toFixed(2)}px (16px at full size, following the window below that)`, m.rem);
      ok(m.overflow <= 0, `${w}px: no sideways scrolling`, m.overflow);
      ok(m.right.x >= m.left.r - 1 && Math.abs(m.right.y - m.left.y) < 2, `${w}px: the two columns sit side by side`, [m.left, m.right]);
      ok(Math.abs(m.sv.w / m.rem - 16) < 0.1, `${w}px: the picker scales with everything else (16rem square)`, m.sv.w / m.rem);
      ok(m.slider.w / m.rem > 17.4, `${w}px: sliders keep a usable length (${(m.slider.w / m.rem).toFixed(1)}rem)`, m.slider.w / m.rem);
      ok(!m.restartShown && m.optionsPos !== 'sticky', `${w}px: no Restart button and no sticky bar in the two-column layout`, [m.restartShown, m.optionsPos]);
      ok(log.errs.length === 0, `${w}px: no errors`, log.errs);
      await p2.close();
    }
  }

  section('responsive layout: small screens (two pages)');
  {
    const open = async (w, h) => {
      const p2 = await browser.newPage();
      await p2.setViewport({ width: w, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
      const log = { errs: [], dialogs: [] };
      p2.on('pageerror', (e) => log.errs.push('pageerror: ' + e.message));
      p2.on('console', (m) => { if (m.type() === 'error') log.errs.push(m.text()); });
      p2.on('dialog', async (d) => { log.dialogs.push(d.message()); await d.dismiss(); });
      await p2.goto('file://' + path.join(root, 'paintmixer.html'));
      return { p2, log };
    };
    // is this element really on screen? (not display:none, has a box)
    const shown = (p2, sel) => p2.$eval(sel, (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }).catch(() => false);
    const box = (p2, sel) => p2.$eval(sel, (e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, b: b.bottom, r: b.right }; });
    const overflow = (p2) => p2.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const setS = (p2, i, v) => p2.$eval(`.mix-row[data-i="${i}"] input.slider`, (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);
    const hexOf = (p2) => p2.$eval('#fHex', (e) => e.value.toUpperCase());

    // (heights chosen so that the practice page is clearly taller than the screen: the sticky parts need something to scroll past)
    for (const [w, h] of [[740, 640], [600, 640], [430, 700], [390, 844], [360, 740], [320, 568]]) {
      const tag = `${w}px`;
      const { p2, log } = await open(w, h);
      const rem = await p2.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
      ok(rem === 16, `${tag}: back to normal text size (16px)`, rem);

      // ---- page 1: the picker
      ok(await shown(p2, '#sv') && await shown(p2, '#startBtn') && await shown(p2, '#shuffleBtn') && await shown(p2, '#presetRow') && await shown(p2, '#fHex'), `${tag}: page 1 shows the picker, the preset menu, the fields and Start/Shuffle`);
      ok(!(await shown(p2, '.right')) && !(await shown(p2, '#restartBtn')), `${tag}: page 1 does not show the practice side or Restart`);
      const sv = await box(p2, '#sv'), hue = await box(p2, '#hue');
      ok(Math.abs(sv.w - sv.h) <= 1 && sv.w <= 256 + 1 && hue.r <= w - 8 && Math.abs(hue.h - sv.h) <= 1, `${tag}: the picker is a square that fits the screen (${Math.round(sv.w)}px), the hue strip matches it`, [sv, hue]);
      ok((await overflow(p2)) <= 0, `${tag}: page 1 has no sideways scrolling`, await overflow(p2));
      const bar = await box(p2, '.options');
      ok(await shown(p2, '#livePreview') && await shown(p2, '#watercolor') && Math.abs(bar.y) < 1 && bar.w >= w - 1, `${tag}: the option checkboxes are in a bar at the very top`, bar);
      ok((await p2.evaluate(() => getComputedStyle(document.querySelector('.options')).position)) === 'sticky', `${tag}: and that bar is sticky`);
      ok(await p2.evaluate(() => { const o = document.getElementById('options'); return o.parentElement.classList.contains('app') && o.parentElement.firstElementChild === o; }), `${tag}: it is the first thing on the page, directly under the app container (moved there from the practice panel)`);

      // ---- Start -> page 2
      await p2.click('#livePreview');                       // a setting made on page 1 must still be there on page 2
      await p2.evaluate(() => { const e = document.getElementById('fHex'); e.focus(); e.select(); });
      await p2.keyboard.type('#6FB84A');
      const picked = await hexOf(p2);
      await p2.click('#startBtn'); await p2.waitForSelector('#quiz:not([hidden])');
      ok(await p2.evaluate(() => document.body.classList.contains('practice')), `${tag}: Start switches to the practice page`);
      ok(!(await shown(p2, '#sv')) && !(await shown(p2, '#startBtn')) && !(await shown(p2, '#presetRow')) && !(await shown(p2, '#fHex')) && !(await shown(p2, '.debug-btn')) && !(await shown(p2, 'h1')), `${tag}: the picker parts are hidden on page 2`);
      ok(await shown(p2, '#quiz') && await shown(p2, '#targetSwatch') && await shown(p2, '#submitBtn') && (await p2.$$eval('#mixRows .mix-row', (e) => e.length)) === 8, `${tag}: the sliders and the buttons are shown on page 2`);
      const bar2 = await box(p2, '.options');
      ok(Math.abs(bar2.y) < 1 && await shown(p2, '#livePreview') && await shown(p2, '#watercolor') && await p2.$eval('#livePreview', (e) => e.checked), `${tag}: the option checkboxes are still at the top, with their state kept`, bar2);
      ok(await shown(p2, '#restartBtn'), `${tag}: the Restart button appears next to them`);
      const css = await p2.$eval('#restartBtn', (e) => { const c = getComputedStyle(e); return { bg: c.backgroundColor.match(/\d+/g).map(Number), fg: c.color.match(/\d+/g).map(Number), text: e.textContent }; });
      ok(css.bg[0] > 150 && css.bg[1] < 90 && css.bg[2] < 90 && css.fg.slice(0, 3).join() === '255,255,255' && css.text === 'Restart (back to picker)', `${tag}: it is red with white text and labelled "Restart (back to picker)"`, css);
      const rb = await box(p2, '#restartBtn');
      ok(rb.r <= w + 0.5 && rb.x >= bar2.x + bar2.w * 0.4 && rb.b <= bar2.b + 1 && rb.h >= 30, `${tag}: and it fits in the bar and is big enough to tap`, [rb, bar2]);
      ok((await overflow(p2)) <= 0, `${tag}: page 2 has no sideways scrolling`, await overflow(p2));
      ok(await p2.evaluate(() => window.scrollY) === 0, `${tag}: the new page starts at its top`);

      // ---- stickiness: scroll a long way down; the bar and the swatches stay put
      await p2.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const scrolled = await p2.evaluate(() => window.scrollY);
      const barS = await box(p2, '.options'), strip = await box(p2, '.swatch-pair'), tgt = await box(p2, '#targetSwatch'), prev = await box(p2, '#previewSwatch');
      ok(scrolled > 100, `${tag}: (the page really scrolls: ${Math.round(scrolled)}px)`, scrolled);
      ok(Math.abs(barS.y) < 1 && await shown(p2, '#restartBtn'), `${tag}: scrolled down, the bar with Restart is still at the top of the screen`, barS);
      ok(Math.abs(strip.y - barS.b) < 1.5 && tgt.w > 20 && tgt.h > 20 && prev.w > 20 && tgt.y >= barS.b - 1 && prev.y >= barS.b - 1 && Math.abs(tgt.r - prev.x) < 3, `${tag}: and the target + preview swatches stay just below it, side by side`, [barS, strip, tgt, prev]);
      await p2.evaluate(() => window.scrollTo(0, 0));

      // ---- sliders are short and centred, so there is room to scroll on both sides; names line up with their slider's left edge
      {
        const g = await p2.evaluate(() => {
          const out = [];
          document.querySelectorAll('#mixRows .mix-row').forEach((row) => {
            const r = row.getBoundingClientRect(), sl = row.querySelector('.slider-wrap').getBoundingClientRect(), v = row.querySelector('.val').getBoundingClientRect();
            const nm = row.querySelector('.name').getBoundingClientRect(), dot = row.querySelector('.name i').getBoundingClientRect(), sp = row.querySelector('.name span');
            out.push({ rowW: r.width, rowL: r.left, rowR: r.right, slL: sl.left, slR: sl.right, slW: sl.width, slY: sl.top + sl.height / 2, vL: v.left, vR: v.right,
              nameL: nm.left, nameR: nm.right, dotL: dot.left, truncated: sp.scrollWidth > sp.clientWidth + 0.5 });
          });
          return { rows: out, rem: parseFloat(getComputedStyle(document.documentElement).fontSize), vw: window.innerWidth };
        });
        const r0 = g.rows[0], oldLen = r0.rowW - 3 * g.rem - 0.75 * g.rem, expectedW = 0.6 * oldLen;
        ok(g.rows.length === 8 && g.rows.every((r) => Math.abs(r.slW - expectedW) < 1.5), `${tag}: every slider is 60% as long as before (${Math.round(r0.slW)}px of ${Math.round(oldLen)}px)`, [r0.slW, expectedW]);
        ok(g.rows.every((r) => Math.abs((r.slL + r.slR) / 2 - g.vw / 2) < 1.5), `${tag}: every slider is centred on the screen (centre ${((r0.slL + r0.slR) / 2).toFixed(1)} vs ${g.vw / 2})`, g.rows.map((r) => (r.slL + r.slR) / 2));
        const lm = r0.slL - r0.rowL, rm = r0.rowR - r0.slR;
        ok(Math.abs(lm - rm) < 1.5 && lm >= 0.2 * r0.rowW && lm >= 70, `${tag}: with equal empty margins on both sides (${Math.round(lm)}px = ${Math.round(100 * lm / r0.rowW)}% of the row each)`, [lm, rm]);
        ok(g.rows.every((r) => Math.abs(r.dotL - r.slL) < 1.5 && Math.abs(r.nameL - r.slL) < 1.5), `${tag}: each colour name starts exactly at the left edge of its slider (not centred)`, g.rows.map((r) => [r.nameL - r.slL, r.dotL - r.slL]));
        ok(g.rows.every((r) => !r.truncated && r.nameR <= r.rowR + 0.5), `${tag}: no colour name is cut off or runs out of the row`, g.rows.filter((r) => r.truncated || r.nameR > r.rowR + 0.5).length);
        ok(g.rows.every((r) => r.vL - r.slR > -1 && r.vL - r.slR < 20 && r.vR <= r.rowR + 0.5), `${tag}: the percentage sits right after the slider's right edge`, [r0.slR, r0.vL]);
        // nothing interactive lives in either margin
        const hits = await p2.evaluate(() => {
          const bad = [];
          document.querySelectorAll('#mixRows .mix-row').forEach((row, i) => {
            const r = row.getBoundingClientRect();
            [r.left + 10, r.right - 10].forEach((x) => {
              for (let y = r.top + 2; y < r.bottom - 2; y += 6) { const el = document.elementFromPoint(x, y); if (el && (el.closest('.slider-wrap') || el.tagName === 'INPUT')) bad.push([i, Math.round(x), Math.round(y)]); }
            });
          });
          return bad;
        });
        ok(hits.length === 0, `${tag}: no slider reaches into either margin (a touch there can only scroll)`, hits.slice(0, 3));
        const onSlider = await p2.evaluate((x, y) => { const el = document.elementFromPoint(x, y); return !!(el && el.closest('.slider-wrap')); }, (r0.slL + r0.slR) / 2, r0.slY);
        ok(onSlider || r0.slY < 0 || r0.slY > h, `${tag}: (sanity: the middle of a slider is a slider)`);
        // a real swipe that starts in a margin scrolls the page and moves no slider. (Each on a page of its own: a swipe leaves
        // scroll momentum running in the browser, which must not leak into the other checks that reuse this page.)
        for (const side of ['left', 'right']) {
          const p3 = await browser.newPage();
          await p3.setViewport({ width: w, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
          await p3.goto('file://' + path.join(root, 'paintmixer.html'));
          await p3.click('#shuffleBtn'); await p3.waitForSelector('#quiz:not([hidden])');
          const x = await p3.evaluate((side) => { const r = document.querySelector('.mix-row').getBoundingClientRect(); return Math.round(side === 'left' ? r.left + 12 : r.right - 12); }, side);
          const startY = Math.round(h * 0.75), before = await p3.evaluate(() => window.scrollY);
          await p3.touchscreen.touchStart(x, startY);
          for (let k = 1; k <= 6; k++) await p3.touchscreen.touchMove(x, startY - k * 40);
          await p3.touchscreen.touchEnd();
          const after = await p3.evaluate(() => ({ y: window.scrollY, w: PM.game.state.mix.getWeights().join() }));
          ok(after.y > before + 40 && after.w === '0,0,0,0,0,0,0,0', `${tag}: swiping in the ${side} margin scrolls the page (${Math.round(before)} -> ${Math.round(after.y)}px) and leaves every slider at 0`, after);
          await p3.close();
        }
      }

      // ---- Restart: straight back to page 1, picker on the colour last picked, no dialog
      await setS(p2, 3, 30); await setS(p2, 5, 70); await p2.click('#submitBtn');   // some history, mid-round
      await setS(p2, 2, 20);
      await p2.click('#restartBtn');
      ok(await p2.evaluate(() => !document.body.classList.contains('practice') && PM.game.state.round === null), `${tag}: Restart ends the round at once`);
      ok(log.dialogs.length === 0, `${tag}: with no confirmation dialog`, log.dialogs);
      ok(await shown(p2, '#sv') && await shown(p2, '#startBtn') && !(await shown(p2, '.right')) && !(await shown(p2, '#restartBtn')), `${tag}: page 1 is back`);
      ok((await hexOf(p2)) === picked && (await p2.evaluate(() => PM.picker.getRgb().join())) === '111,184,74', `${tag}: and the picker is still on the colour that was picked`, [await hexOf(p2), picked]);
      { const keep = { liveChecked: await p2.$eval('#livePreview', (e) => e.checked), scrollY: await p2.evaluate(() => window.scrollY) }; ok(keep.liveChecked && keep.scrollY === 0, `${tag}: options kept, page at the top`, keep); }
      // a fresh round afterwards is really fresh
      await p2.click('#startBtn'); await p2.waitForSelector('#quiz:not([hidden])');
      ok((await p2.evaluate(() => PM.game.state.mix.getWeights().every((v) => v === 0))) && (await p2.$$eval('#rows .row', (e) => e.length)) === 0, `${tag}: Start after Restart gives an empty round`);
      // Restart after the answer has been shown: same thing
      await p2.click('#answerBtn');
      ok(await p2.$eval('#restartBtn', (e) => e.textContent) === 'Restart (back to picker)', `${tag}: the label does not change after the answer is shown`);
      await p2.click('#restartBtn');
      ok(await shown(p2, '#sv') && (await hexOf(p2)) === picked && log.dialogs.length === 0, `${tag}: Restart after the answer works the same way`);

      // ---- Shuffle on page 1 goes to page 2 with the shuffled colour as target; restart returns to that colour
      await p2.click('#shuffleBtn'); await p2.waitForSelector('#quiz:not([hidden])');
      const shuffled = await hexOf(p2);
      ok(await p2.evaluate(() => document.body.classList.contains('practice')), `${tag}: Shuffle also goes to the practice page`);
      await p2.click('#restartBtn');
      ok((await hexOf(p2)) === shuffled && await shown(p2, '#sv'), `${tag}: Restart after Shuffle returns to the shuffled colour`);

      // ---- debug: picker and result together on one page
      await p2.click('#debugBtn');
      await p2.waitForFunction(() => /Full solve|Live preview/.test(document.getElementById('dbgStats').textContent), { timeout: 5000 });
      ok(await shown(p2, '#sv') && await shown(p2, '#debugPane') && await shown(p2, '#dbgRows') && !(await shown(p2, '#startBtn')) && !(await shown(p2, '#restartBtn')), `${tag}: debug mode shows the picker with the best mix under it, and no Start`);
      ok((await overflow(p2)) <= 0, `${tag}: debug page has no sideways scrolling`, await overflow(p2));
      { const c = await p2.evaluate(() => [...document.querySelectorAll('#dbgRows .slider-wrap')].map((e) => { const b = e.getBoundingClientRect(); return (b.left + b.right) / 2 - window.innerWidth / 2; })); ok(c.length === 8 && c.every((d) => Math.abs(d) < 1.5), `${tag}: the frozen debug sliders are centred the same way`, c); }
      await p2.click('#debugBtn');
      ok(log.errs.length === 0, `${tag}: no errors`, log.errs);
      await p2.close();
    }

    // ---- touch: the picker and the sliders can really be driven by finger
    {
      const { p2 } = await open(390, 844);
      ok(await p2.evaluate(() => matchMedia('(pointer: coarse)').matches), 'touch emulation: the page sees a coarse pointer');
      const before = await hexOf(p2);
      const sv = await box(p2, '#sv');
      await p2.touchscreen.touchStart(sv.x + sv.w * 0.2, sv.y + sv.h * 0.8);
      await p2.touchscreen.touchMove(sv.x + sv.w * 0.5, sv.y + sv.h * 0.5);
      await p2.touchscreen.touchMove(sv.x + sv.w * 0.8, sv.y + sv.h * 0.2);
      await p2.touchscreen.touchEnd();
      const afterSv = await p2.evaluate(() => ({ s: +document.getElementById('fS').value, v: +document.getElementById('fV').value }));
      ok((await hexOf(p2)) !== before && afterSv.s > 70 && afterSv.v > 70, 'touch: dragging a finger on the colour square picks that point', afterSv);
      await p2.click('#startBtn'); await p2.waitForSelector('#quiz:not([hidden])');
      const wrapH = await p2.$eval('.slider-wrap', (e) => e.getBoundingClientRect().height);
      ok(wrapH >= 36, 'touch: slider rows are tall enough for a finger', wrapH);
      await setS(p2, 0, 70);                                                             // leave 30% of the budget
      const sl = await box(p2, '.mix-row[data-i="4"] input.slider');
      await p2.touchscreen.touchStart(sl.x + 20, sl.y + sl.h / 2);
      await p2.touchscreen.touchMove(sl.x + sl.w * 0.6, sl.y + sl.h / 2);
      await p2.touchscreen.touchMove(sl.x + sl.w - 4, sl.y + sl.h / 2);
      await p2.touchscreen.touchEnd();
      const val = await p2.$eval('.mix-row[data-i="4"] input.slider', (e) => +e.value);
      ok(val === 30, 'touch: dragging a slider thumb to the far end stops at the budget cap (30)', val);
      await p2.close();
    }
  }

  section('no external requests, no errors');
  ok(requests.every((u) => u.startsWith('file://') || u.startsWith('data:')), 'every request is local', requests.filter((u) => !u.startsWith('file://') && !u.startsWith('data:')));
  ok(errors.length === 0, 'no console or page errors', errors);

  await browser.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed   (screenshots in ' + SHOTS + ')');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
