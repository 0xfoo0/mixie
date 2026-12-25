// Dev-time: renders a sheet of shuffled targets (target | best achievable mix | score) to
// /tmp/colorfle_shots/targets.png so you can see what the random-RGB shuffle gives and how close the paints get.
// usage: node tools/targets-sheet.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const { pathToFileURL } = require('url');
const root = path.join(__dirname, '..');
const sb = { window: {}, Math, console }; sb.window.window = sb.window; vm.createContext(sb);
for (const f of ['js/spectra', 'js/color', 'js/mix', 'js/solver', 'presets', 'js/palette']) vm.runInContext(fs.readFileSync(path.join(root, f + '.js'), 'utf8'), sb);
const PM = sb.window.PM, C = PM.color, M = PM.mix, S = PM.solver;
const MX = PM.paintSets[0].mixer; // the first paint group of presets.js
let seed = 2024; const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
let cells = '';
for (let i = 0; i < 80; i++) {
  const rgb = S.generateTarget(rng);
  const best = S.solve(MX, C.rgbToOklab(rgb));
  const mix = M.mixDisplay(MX, best.w);
  cells += `<div class="c"><div class="p"><i style="background:${C.rgbToHex(rgb)}"></i><i style="background:${mix.hex}"></i></div>` +
    `<div class="s">${S.score(best.dE).toFixed(0)}%</div></div>`;
}
const html = `<style>body{margin:12px;font:11px system-ui}.g{display:grid;grid-template-columns:repeat(10,1fr);gap:8px}.p{display:flex}.p i{flex:1;height:54px}.s{color:#666}</style>
<div>Cotman primary mixing set + white + black: left = target, right = best achievable mix, then score</div><div class="g">${cells}</div>`;
fs.mkdirSync('/tmp/colorfle_shots', { recursive: true });
const out = '/tmp/colorfle_shots/targets.html';
fs.writeFileSync(out, html);
(async () => {
  const mod = await import(pathToFileURL(path.join(root, 'bench/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js')).href);
  const b = await (mod.default || mod).launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new' });
  const pg = await b.newPage(); await pg.setViewport({ width: 1100, height: 760 });
  await pg.goto('file://' + out); await pg.screenshot({ path: out.replace('.html', '.png') }); await b.close();
  console.log('wrote', out.replace('.html', '.png'));
})();
