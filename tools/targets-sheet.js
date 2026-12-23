// Dev-time: renders a sheet of shuffled targets (target | best achievable mix | score) to
// /tmp/colorfle_shots/targets.png so the shuffle thresholds in js/solver.js can be judged by eye.
// usage: node tools/targets-sheet.js [vibrant]
const fs = require('fs'), path = require('path'), vm = require('vm');
const { pathToFileURL } = require('url');
const root = path.join(__dirname, '..');
const sb = { window: {}, Math }; sb.window.window = sb.window; vm.createContext(sb);
for (const f of ['paints', 'spectra', 'color', 'mix', 'solver']) vm.runInContext(fs.readFileSync(path.join(root, 'js', f + '.js'), 'utf8'), sb);
const PM = sb.window.PM, C = PM.color, M = PM.mix, S = PM.solver;
const vib = process.argv[2] === 'vibrant';
const pick = (f) => PM.PAINTS.filter((p) => p.family === f && (p.set === 'base' || (vib && p.set === 'vibrant')));
const pool = { red: pick('red'), yellow: pick('yellow'), blue: pick('blue'), white: PM.paintById['titanium-white'], black: PM.paintById['ivory-black'] };
let seed = 2024; const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
let cells = '';
for (let i = 0; i < 80; i++) {
  const t = S.generateTarget(pool, rng);
  const best = S.solveTriad(t.mixer, t.lab);
  const mix = M.mixDisplay(t.mixer, best.w);
  cells += `<div class="c"><div class="p"><i style="background:${C.rgbToHex(t.rgb)}"></i><i style="background:${mix.hex}"></i></div>` +
    `<div class="s">${S.score(best.dE).toFixed(0)}%${t.source.stretched ? ' stretched' : ''}</div></div>`;
}
const html = `<style>body{margin:12px;font:11px system-ui}.g{display:grid;grid-template-columns:repeat(10,1fr);gap:8px}.p{display:flex}.p i{flex:1;height:54px}.s{color:#666}</style>
<div>${vib ? 'vibrant allowed' : 'base paints only'}: left = target, right = best achievable mix, then score</div><div class="g">${cells}</div>`;
fs.mkdirSync('/tmp/colorfle_shots', { recursive: true });
const out = '/tmp/colorfle_shots/targets' + (vib ? '-vibrant' : '') + '.html';
fs.writeFileSync(out, html);
(async () => {
  const mod = await import(pathToFileURL(path.join(root, 'bench/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js')).href);
  const b = await (mod.default || mod).launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new' });
  const pg = await b.newPage(); await pg.setViewport({ width: 1100, height: 760 });
  await pg.goto('file://' + out); await pg.screenshot({ path: out.replace('.html', '.png') }); await b.close();
  console.log('wrote', out.replace('.html', '.png'));
})();
