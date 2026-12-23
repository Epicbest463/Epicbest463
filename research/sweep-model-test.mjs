// Mechanical version of the public description of TJR's model. Rules fixed before running.
// Levels: previous NY-day high/low, Asia (20:00-00:00) and London (02:00-05:00) high/low. Window 9:30-11:00 NY, 5m candles.
// 1 sweep a level by wick  2 close beyond last 3-bar swing the other way  3 limit at near edge of the newest FVG  4 stop past sweep  5 target 2R, flat by 16:00.
// Data: Binance 5-minute candles saved as m5/<COIN>-<n>.json in the current folder (first argument not needed).
import { readFileSync, readdirSync } from "node:fs";
const fmt=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",hour12:false,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",weekday:"short"});
let seed=9;const rnd=()=>(seed=seed*16807%2147483647)/2147483647;
const stat=(t)=>{const n=t.length,m=t.reduce((a,x)=>a+x.r,0)/n,sd=Math.sqrt(t.reduce((a,x)=>a+(x.r-m)**2,0)/(n-1));const fee=f=>t.reduce((a,x)=>a+x.r-f/x.risk,0)/n;return {n,win:(t.filter(x=>x.r>0).length/n*100).toFixed(1)+"%",avgR:m.toFixed(3),t:(m/(sd/Math.sqrt(n))).toFixed(2),medStop:(t.map(x=>x.risk).sort((a,b)=>a-b)[n>>1]*100).toFixed(2)+"%",afterFee_0_1pct:fee(.001).toFixed(2),afterFee_0_2pct:fee(.002).toFixed(2),afterFee_3_9pct:fee(.039).toFixed(1)}};
const all=[],base=[],half=[[],[]];
for(const c of ["BTC","ETH","SOL"]){
 const m=new Map();for(const f of readdirSync("m5").filter(f=>f.startsWith(c)))for(const r of JSON.parse(readFileSync("m5/"+f)))m.set(r[0],r);
 const b=[...m.values()].sort((x,y)=>x[0]-y[0]).map(r=>{const p=Object.fromEntries(fmt.formatToParts(r[0]).map(q=>[q.type,q.value]));return{t:r[0],o:+r[1],h:+r[2],l:+r[3],c:+r[4],d:p.year+p.month+p.day,wd:p.weekday,m:(+p.hour%24)*60+ +p.minute}});
 const days=new Map();b.forEach((x,i)=>{if(!days.has(x.d))days.set(x.d,[]);days.get(x.d).push(i)});const ks=[...days.keys()];
 const exit=(i,dir,e,stop)=>{const R=Math.abs(e-stop),tp=e+dir*2*R;for(let j=i;j<b.length;j++){const x=b[j];if(dir>0?x.l<=stop:x.h>=stop)return -1;if(j>i&&(dir>0?x.h>=tp:x.l<=tp))return 2;if(x.m>=960||x.d!==b[i].d)return dir*(x.c-e)/R}return 0};
 const T=[],B=[];
 for(let k=1;k<ks.length;k++){const id=days.get(ks[k]),pd=days.get(ks[k-1]);if(["Sat","Sun"].includes(b[id[0]].wd))continue;
  const H=[],L=[],add=a=>{if(a.length){H.push(Math.max(...a.map(i=>b[i].h)));L.push(Math.min(...a.map(i=>b[i].l)))}};add(pd);add(pd.filter(i=>b[i].m>=1200));add(id.filter(i=>b[i].m>=120&&b[i].m<300));
  let done=false,sw=null;
  for(const i of id){if(b[i].m<570||b[i].m>=660||done)continue;
   if(!sw){const hh=H.find(x=>b[i].h>x&&b[i].c<x&&b[i-1].c<x),ll=L.find(x=>b[i].l<x&&b[i].c>x&&b[i-1].c>x);if(ll)sw={dir:1,i,ex:b[i].l};else if(hh)sw={dir:-1,i,ex:b[i].h};continue}
   const s=sw.dir;sw.ex=s>0?Math.min(sw.ex,b[i].l):Math.max(sw.ex,b[i].h);
   let piv=null;for(let j=i-2;j>i-40;j--){if(s>0?b[j].h>b[j-1].h&&b[j].h>b[j+1].h:b[j].l<b[j-1].l&&b[j].l<b[j+1].l){piv=s>0?b[j].h:b[j].l;break}}
   if(piv===null||!(s>0?b[i].c>piv:b[i].c<piv))continue;
   let gap=null;for(let j=i;j>=sw.i+1;j--){if(s>0?b[j].l>b[j-2].h:b[j].h<b[j-2].l){gap=s>0?b[j].l:b[j].h;break}}if(gap===null)continue;
   for(let j=i+1;j<b.length&&b[j].d===b[i].d&&b[j].m<720;j++){if(s>0?b[j].l<=gap:b[j].h>=gap){const risk=Math.abs(gap-sw.ex)/gap;if(risk>0){T.push({r:exit(j,s,gap,sw.ex),risk,k});
      for(let q=0;q<20;q++){const w=id.filter(z=>b[z].m>=570&&b[z].m<720),z=w[Math.floor(rnd()*w.length)],e=b[z].o,dr=rnd()<.5?1:-1;B.push({r:exit(z,dr,e,e*(1-dr*risk)),risk})}}break}}
   done=true}}
 console.log(c,b.length,"candles",b[0].d,"-",b.at(-1).d,stat(T));all.push(...T);base.push(...B);T.forEach(x=>half[x.k<ks.length/2?0:1].push(x))}
console.log("ALL",stat(all));console.log("random entry, same stops/targets",stat(base));console.log("first half",stat(half[0]).avgR,"second half",stat(half[1]).avgR);
