// Experiment (not a test, no pass/fail): how far do RGB-only mixing models and a "custom colour" pipeline without Mixbox / Spectral.js sit from
// the current Kubelka-Munk model and from Mixbox?  node gamutfilter/tests/experiments/rgb-vs-km.js   (needs bench/node_modules/mixbox, dev only;
// takes about a minute). Results are summarised in PLAN.md F15. Mixbox is used only as an independent reference, as in tools/calibrate-scatter.js.
const fs=require('fs'),path=require('path'),vm=require('vm');const root=path.join(__dirname,'..','..','..');
const sb={window:{},Math,console};sb.window.window=sb.window;vm.createContext(sb);
for(const f of ['js/spectra.js','js/color.js','js/mix.js','presets.js','js/palette.js'])vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),sb);
const PM=sb.window.PM,C=PM.color,M=PM.mix,S=PM.SPECTRA;
const mixbox=require(path.join(root,'bench/node_modules/mixbox'));
const colors=PM.paletteColors; const prim=colors.filter(c=>!c.role), white=colors.find(c=>c.role==='white'), black=colors.find(c=>c.role==='black');
let seed=11;const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296};
const lin=(v)=>{v/=255;return v<=0.04045?v/12.92:Math.pow((v+0.055)/1.055,2.4)}, enc=(v)=>255*(v<=0.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-0.055);
const ok=(rgb)=>C.rgbToOklab(rgb.map(v=>Math.max(0,Math.min(255,v))));
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
// ---- simple RGB-only mixes (weights = volume shares)
const avgLin=(cols,w)=>[0,1,2].map(k=>enc(cols.reduce((s,c,i)=>s+w[i]*lin(c[k]),0)));
const avgSrgb=(cols,w)=>[0,1,2].map(k=>cols.reduce((s,c,i)=>s+w[i]*c[k],0));
const avgOk=(cols,w)=>{const L=cols.map(c=>C.rgbToOklab(c));const m=[0,1,2].map(k=>L.reduce((s,l,i)=>s+w[i]*l[k],0));return C.oklabToDisplay(...m).rgb};
const mbMix=(cols,w)=>{const lat=cols.map(c=>mixbox.rgbToLatent(c));const z=new Array(lat[0].length).fill(0);lat.forEach((l,i)=>l.forEach((v,j)=>z[j]+=w[i]*v));return mixbox.latentToRgb(z)};
// ---- sigmoid-quadratic spectrum fit (Jakob & Hanika style), 3 parameters, Gauss-Newton on linear RGB under the shipped CMF x D65
const N=S.bands,CMF=S.CMF; const MX=[[3.2409699419,-1.5373831776,-0.4986107603],[-0.9692436363,1.8759675015,0.0415550574],[0.0556300797,-0.2039769589,1.0569715143]];
const lam=Array.from({length:N},(_,i)=>(i/(N-1))*2-1);
const sig=x=>0.5+x/(2*Math.sqrt(1+x*x));
function reflect(c){return lam.map(l=>sig(c[0]*l*l+c[1]*l+c[2]))}
function toLinRGB(R){const X=[0,0,0];for(let k=0;k<3;k++)for(let b=0;b<N;b++)X[k]+=CMF[k][b]*R[b];return MX.map(r=>r[0]*X[0]+r[1]*X[1]+r[2]*X[2])}
function solve3(A,b){const m=A.map((r,i)=>[...r,b[i]]);for(let i=0;i<3;i++){let p=i;for(let r=i+1;r<3;r++)if(Math.abs(m[r][i])>Math.abs(m[p][i]))p=r;[m[i],m[p]]=[m[p],m[i]];for(let r=i+1;r<3;r++){const f=m[r][i]/m[i][i];for(let c=i;c<4;c++)m[r][c]-=f*m[i][c]}}const x=[0,0,0];for(let i=2;i>=0;i--){let s=m[i][3];for(let c=i+1;c<3;c++)s-=m[i][c]*x[c];x[i]=s/m[i][i]}return x}
function fitSpectrum(rgb,floor=6){const tgt=rgb.map(v=>lin(Math.max(v,floor)));let c=[0,0,0],lamb=1e-3;let err=(c)=>{const f=toLinRGB(reflect(c));return Math.hypot(f[0]-tgt[0],f[1]-tgt[1],f[2]-tgt[2])};let e=err(c);
 for(let it=0;it<200&&e>1e-6;it++){const f=toLinRGB(reflect(c)),J=[[0,0,0],[0,0,0],[0,0,0]];for(let k=0;k<3;k++){const d=c.slice();d[k]+=1e-5;const g=toLinRGB(reflect(d));for(let r=0;r<3;r++)J[r][k]=(g[r]-f[r])/1e-5}
  const r=[0,1,2].map(i=>tgt[i]-f[i]);const A=[0,1,2].map(i=>[0,1,2].map(j=>J[0][i]*J[0][j]+J[1][i]*J[1][j]+J[2][i]*J[2][j]+(i===j?lamb:0)));const g=[0,1,2].map(i=>J[0][i]*r[0]+J[1][i]*r[1]+J[2][i]*r[2]);
  const step=solve3(A,g);const c2=c.map((v,i)=>v+step[i]);const e2=err(c2);if(e2<e){c=c2;e=e2;lamb=Math.max(1e-9,lamb/3)}else lamb*=4}
 const R=reflect(c).map(r=>Math.max(r,1e-6));return {R,ks:R.map(r=>(1-r)*(1-r)/(2*r)),err:e,c}}
// ---- scatter estimate from the other presets (inverse-distance kNN in Oklab, geometric mean)
function estScatter(target,pool,k=3){const lt=C.rgbToOklab(C.hexToRgb(target.hex));const d=pool.map(p=>({p,d:dist(lt,C.rgbToOklab(C.hexToRgb(p.hex)))+1e-3})).sort((a,b)=>a.d-b.d).slice(0,k);let sw=0,sl=0;for(const x of d){const w=1/x.d;sw+=w;sl+=w*Math.log(x.p.scatter)}return Math.exp(sl/sw)}
// spectrum-fit quality against the shipped (Spectral.js) spectra
console.log('--- spectrum from hex: sigmoid fit (3 numbers) vs the shipped Spectral.js spectra');
const fits={};for(const p of colors){const f=fitSpectrum(C.hexToRgb(p.hex));fits[p.hex]=f;const ship=S.KS[p.hex];const Rship=ship.map(k=>1+k-Math.sqrt(k*k+2*k));let rms=0;for(let b=0;b<N;b++)rms+=(Rship[b]-f.R[b])**2;rms=Math.sqrt(rms/N);
 const own=toLinRGB(Rship);console.log(p.name.padEnd(22),'fit residual (lin RGB)',f.err.toExponential(1),' spectrum RMS diff vs shipped',rms.toFixed(3),' shipped spectrum reproduces hex to dE',dist(ok(own.map(enc)),C.rgbToOklab(C.hexToRgb(p.hex))).toFixed(4))}
// build mixers
const sc=(p)=>p.scatter;
function mixerFor(list,useFit){return M.makeMixer(list.map(p=>{if(useFit){const key='#FIT'+p.hex.slice(1);S.KS[key]=fits[p.hex].ks;return {hex:key,scatter:p.scatterUsed!==undefined?p.scatterUsed:p.scatter}}return {hex:p.hex,scatter:p.scatterUsed!==undefined?p.scatterUsed:p.scatter}}))}
const T=4000;const rows={};const add=(k,v)=>{(rows[k]=rows[k]||[]).push(v)};
const gam={};
for(let t=0;t<T;t++){
 const idx=[0,1,2,3,4,5].sort(()=>rnd()-0.5).slice(0,3),tri=idx.map(i=>prim[i]);
 const lst=[...tri,white,black];const alpha=rnd()<0.5?1:0.3;let w=lst.map(()=>Math.pow(-Math.log(1-rnd()),1/alpha));const s=w.reduce((a,b)=>a+b,0);w=w.map(x=>x/s);
 const cols=lst.map(p=>C.hexToRgb(p.hex));
 const mA=M.mixDisplay(mixerFor(lst,false),w).rgb;                       // current: shipped spectra + fitted scatter
 // custom pipeline: sigmoid spectra + scatter estimated WITHOUT the colour itself (leave-one-out among presets)
 const pool=prim.filter(p=>!tri.includes(p));
 const est=tri.map(p=>({...p,scatterUsed:estScatter(p,prim.filter(q=>q!==p).concat([white,black]))}));
 const lstEst=[...est,white,black];
 const mB=M.mixDisplay(mixerFor(lst,true),w).rgb;                         // sigmoid spectra, fitted scatter
 const mD=M.mixDisplay(mixerFor(lstEst,false),w).rgb;                     // shipped spectra, estimated scatter
 const mC=M.mixDisplay(mixerFor(lstEst,true),w).rgb;                      // sigmoid spectra + estimated scatter (custom-colour pipeline)
 const mE=mbMix(cols,w);
 const simple={ 'linear-RGB average':avgLin(cols,w),'sRGB average':avgSrgb(cols,w),'Oklab average':avgOk(cols,w)};
 const ref={A:ok(mA),E:ok(mE)};
 const models={'KM, sigmoid spectra, fitted scatter':mB,'KM, shipped spectra, estimated scatter':mD,'KM, sigmoid spectra + estimated scatter (custom pipeline)':mC,...simple};
 add('current vs Mixbox',dist(ref.A,ref.E));
 for(const [k,v] of Object.entries(models)){add(k+' | vs current',dist(ok(v),ref.A));add(k+' | vs Mixbox',dist(ok(v),ref.E))}
}
const stat=a=>{a=a.slice().sort((x,y)=>x-y);return {mean:a.reduce((x,y)=>x+y,0)/a.length,med:a[a.length>>1],p95:a[Math.floor(a.length*.95)]}};
console.log('\n--- colour error of a mix (Oklab distance; ~0.02 is just visible), '+T+' random mixes of 3 presets + white + black');
const base=stat(rows['current vs Mixbox']);console.log('current model vs Mixbox (the calibration reference): mean',base.mean.toFixed(3),'median',base.med.toFixed(3),'p95',base.p95.toFixed(3));
const names=[...new Set(Object.keys(rows).filter(k=>k.includes('|')).map(k=>k.split(' | ')[0]))];
console.log('model'.padEnd(62),'vs current (mean / p95)   vs Mixbox (mean / p95)');
for(const n of names){const a=stat(rows[n+' | vs current']),b=stat(rows[n+' | vs Mixbox']);console.log(n.padEnd(62),(a.mean.toFixed(3)+' / '+a.p95.toFixed(3)).padEnd(24),b.mean.toFixed(3)+' / '+b.p95.toFixed(3))}


const pick=(n)=>[...prim].sort(()=>rnd()-0.5).slice(0,n);
// ---------- a cheap family: power mean of the sRGB codes, optionally weighted by paint strength
const pm=(cols,w,g,str)=>{const ww=str?w.map((x,i)=>x*str[i]):w;const s=ww.reduce((a,b)=>a+b,0);return [0,1,2].map(k=>255*Math.pow(cols.reduce((a,c,i)=>a+ww[i]/s*Math.pow(c[k]/255,g),0),1/g))};
console.log('\n--- power mean of sRGB codes (gamma g; g=1 is the plain sRGB average, g=2.2 about linear light) against Mixbox, all kinds of mix pooled (4000 mixes, mean / p95)');
const sets=[];for(let t=0;t<4000;t++){const kindN=t%4;let lst,w;const t1=0.1+0.8*rnd();
 if(kindN===0){lst=pick(2);w=[t1,1-t1]}else if(kindN===1){lst=[pick(1)[0],white];w=[t1,1-t1]}else if(kindN===2){lst=[...pick(2),white];const u=0.3*rnd(),tt=0.2+0.6*rnd();w=[(1-u)*tt,(1-u)*(1-tt),u]}else{const tri=pick(3);lst=[...tri,white,black];const a=rnd()<0.5?1:0.3;w=lst.map(()=>Math.pow(-Math.log(1-rnd()),1/a));const sm=w.reduce((x,y)=>x+y,0);w=w.map(x=>x/sm)}
 sets.push({lst,w})}
function evalModel(fn){const e=sets.map(({lst,w})=>{const cols=lst.map(p=>C.hexToRgb(p.hex));return dist(ok(fn(lst,cols,w)),ok(mbMix(cols,w)))});return stat(e)}
const fmt=x=>x.mean.toFixed(3)+' / '+x.p95.toFixed(3);
console.log('current KM'.padEnd(46),fmt(evalModel((lst,cols,w)=>M.mixDisplay(mixerFor(lst,false),w).rgb)));
console.log('custom-colour KM (sigmoid spectra, est. scatter)'.padEnd(46),fmt(evalModel((lst,cols,w)=>M.mixDisplay(mixerFor(lst.map(p=>p.role?p:({...p,scatterUsed:estScatter(p,prim.filter(q=>q!==p).concat([white,black]))})),true),w).rgb)));
for(const g of [0.6,0.8,1,1.2,1.5,1.8,2.2])console.log(('power mean g='+g).padEnd(46),fmt(evalModel((lst,cols,w)=>pm(cols,w,g))));
console.log('with strength weights (true fitted scatter, upper bound; g=1 / g=1.5):');
for(const g of [1,1.5])console.log(('  g='+g+', weights x scatter^0.5').padEnd(46),fmt(evalModel((lst,cols,w)=>pm(cols,w,g,lst.map(p=>Math.sqrt(p.scatter))))),'| weights x scatter^1:',fmt(evalModel((lst,cols,w)=>pm(cols,w,g,lst.map(p=>p.scatter)))));
console.log('with strength weights from ESTIMATED scatter (leave-one-out), g=1, weights x scatter^0.5:',fmt(evalModel((lst,cols,w)=>pm(cols,w,1,lst.map(p=>Math.sqrt(p.role?p.scatter:estScatter(p,prim.filter(q=>q!==p).concat([white,black]))))))));

// ---------- calibrate the scatter of each colour AT RUN TIME against the plain sRGB average instead of Mixbox (no Mixbox needed)
function calibrate(p,g,partnersPool,N=400){ // 1D search of this colour's scatter so that KM mixes of it with other paints agree with the power-mean mix
 const rr=(()=>{let sd=777;return()=>{sd=(sd*1664525+1013904223)>>>0;return sd/4294967296}})();
 const cases=[];for(let t=0;t<N;t++){const k=1+Math.floor(rr()*2),partners=[];for(let i=0;i<k;i++)partners.push(partnersPool[Math.floor(rr()*partnersPool.length)]);const lst=[p,...partners];let w=lst.map(()=>0.05+rr());const sm=w.reduce((a,b)=>a+b,0);w=w.map(x=>x/sm);cases.push({lst,w,ref:ok(pm(lst.map(q=>C.hexToRgb(q.hex)),w,g))})}
 let best=null;for(let e=-2.5;e<=0.5;e+=0.05){const sc=Math.pow(10,e);let tot=0;for(const c of cases){const lst=c.lst.map((q,i)=>i===0?{...q,scatterUsed:sc}:q);tot+=dist(ok(M.mixDisplay(mixerFor(lst,true),c.w).rgb),c.ref)}tot/=cases.length;if(!best||tot<best.err)best={sc,err:tot}}
 return best}
for(const g of [1,0.8]){
 const cal={};const pool=prim.concat([white,black]);
 for(const p of prim){const r=calibrate(p,g,pool.filter(q=>q!==p));cal[p.hex]=r.sc}
 console.log('\nscatter calibrated at run time against the power mean g='+g+' (no Mixbox): '+prim.map(p=>p.name.split(' ')[0]+' '+cal[p.hex].toFixed(3)+' (fitted to Mixbox: '+p.scatter.toFixed(3)+')').join(', '));
 const e=evalModel((lst,cols,w)=>M.mixDisplay(mixerFor(lst.map(p=>p.role?p:({...p,scatterUsed:cal[p.hex]})),true),w).rgb);
 console.log('  KM with sigmoid spectra + that scatter, against Mixbox (mean / p95):',fmt(e));
 const e2=evalModel((lst,cols,w)=>M.mixDisplay(mixerFor(lst.map(p=>p.role?p:({...p,scatterUsed:cal[p.hex]})),false),w).rgb);
 console.log('  same with the shipped (Spectral.js) spectra, for comparison               :',fmt(e2));
}

// ---------- hold-out: arbitrary new colours (not presets), partners are presets + white + black
console.log('\n=== arbitrary new colours: 40 random pigment-like hexes, scatter calibrated at run time against the sRGB power mean (g=0.8), partners = the six presets + white + black');
const pool2=prim.concat([white,black]);const customs=[];
for(let i=0;i<40;i++){const hex=C.rgbToHex(C.oklabToDisplay(0.25+0.65*rnd(),0.02+0.2*rnd(),0).rgb); // placeholder replaced below
 const L=0.25+0.6*rnd(),c=0.03+0.2*rnd(),h=360*rnd(),rgb=C.oklabToDisplay(L,c*Math.cos(h*Math.PI/180),c*Math.sin(h*Math.PI/180)).rgb.map(Math.round);const hx=C.rgbToHex(rgb);
 const f=fitSpectrum(rgb);fits[hx]=f;const cal=calibrate({name:'custom',hex:hx,scatter:0.1},0.8,pool2,300);customs.push({name:'custom '+hx,hex:hx,scatter:cal.sc,calErr:cal.err})}
console.log('calibrated scatters (log10 range):',Math.min(...customs.map(c=>Math.log10(c.scatter))).toFixed(2),'..',Math.max(...customs.map(c=>Math.log10(c.scatter))).toFixed(2),'; mean calibration residual vs the RGB reference',(customs.reduce((a,c)=>a+c.calErr,0)/customs.length).toFixed(3));
const E={'KM, sigmoid spectrum + run-time calibrated scatter':[],'sRGB average (g=1)':[],'power mean g=0.8':[],'linear-RGB average':[]};
const Ekind={};
for(let t=0;t<3000;t++){const cu=customs[Math.floor(rnd()*customs.length)],kindN=t%3;let lst,w;const t1=0.15+0.7*rnd();
 if(kindN===0){lst=[cu,pick(1)[0]];w=[t1,1-t1]}else if(kindN===1){lst=[cu,white];w=[t1,1-t1]}else{lst=[cu,...pick(1),white];const u=0.3*rnd(),tt=0.2+0.6*rnd();w=[(1-u)*tt,(1-u)*(1-tt),u]}
 const cols=lst.map(p=>C.hexToRgb(p.hex)),ref=ok(mbMix(cols,w));
 const m={'KM, sigmoid spectrum + run-time calibrated scatter':M.mixDisplay(mixerFor(lst,true),w).rgb,'sRGB average (g=1)':pm(cols,w,1),'power mean g=0.8':pm(cols,w,0.8),'linear-RGB average':avgLin(cols,w)};
 for(const [k,v] of Object.entries(m)){E[k].push(dist(ok(v),ref));(Ekind[kindN+k]=Ekind[kindN+k]||[]).push(dist(ok(v),ref))}}
for(const [k,a] of Object.entries(E)){const x=stat(a);console.log('   '+k.padEnd(56),'vs Mixbox mean / p95',fmt(x))}
console.log('   (for scale: the current model on the presets: mean 0.047 / p95 0.105)');
for(const [kn,lab] of [[0,'custom + preset'],[1,'custom + white'],[2,'custom + preset + white']]){console.log('   by kind - '+lab+':',Object.keys(E).map(k=>k.split(',')[0].slice(0,18)+' '+stat(Ekind[kn+k]).mean.toFixed(3)).join(' | '))}
