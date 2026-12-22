'use strict';
const LAT=45.573,LON=0.999,TZ='Europe/Paris';
const MODELS=['meteofrance_seamless','ecmwf_ifs025','icon_seamless','gfs_seamless'];
// Rain is judged from eight models; temperature, cloud and wind from the four above.
const RAIN=[...MODELS,'ukmo_seamless','gem_seamless','knmi_seamless','dmi_seamless'];
// Logistic weights for the chance of >=0.5 mm in a part of the day, fitted to two years of
// these models' past forecasts against rain measured at Limoges (Dec 2024 - Dec 2026).
// Row: days ahead (0 = next few hours). Columns: constant, mean log rain, share of models
// over 0.1 / 0.5 / 2 mm, then mean log rain in the part before and the part after.
const WEIGHTS=[
  [-5.1566,1.4311,3.2157,1.7880,2.0472,.2548,-.1708],
  [-4.6296,1.0346,2.7581,1.6688,1.3112,.4842,.0111],
  [-4.8029,.4583,3.2338,1.2712,1.0108,.3562,.3984],
  [-4.1046,1.5426,2.2421,.2522,-.3925,.4387,.7931]];
const WET=.5;
// Open-Meteo rain is the total for the hour ENDING at the timestamp.
const PARTS=[['Morning',7,12],['Afternoon',13,18],['Evening',19,23]];
const $=id=>document.getElementById(id);
const pad=n=>String(n).padStart(2,'0');
const local=(d=new Date())=>d.toLocaleString('sv-SE',{timeZone:TZ}).slice(0,16).replace(' ','T');
const addDay=(s,n)=>{const d=new Date(s+'T12:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
const ok=x=>x!==null&&x!==undefined;
const share=(a,f)=>a.filter(f).length/a.length;
const quant=(a,q)=>{const s=[...a].sort((x,y)=>x-y),i=(s.length-1)*q,l=Math.floor(i);return s[l]+(s[Math.ceil(i)]-s[l])*(i-l)};

// Each argument is one rain total per model, null where a model has no data.
function chance(lead,cur,prev,next){
  const c=cur.filter(ok);
  if(c.length<4)return null;
  const wetness=a=>a.length?mean(a.map(Math.log1p)):null,g=wetness(c);
  const x=[1,g,share(c,v=>v>=.1),share(c,v=>v>=.5),share(c,v=>v>=2),wetness(prev.filter(ok))??g,wetness(next.filter(ok))??g];
  return 1/(1+Math.exp(-x.reduce((s,v,i)=>s+v*WEIGHTS[lead][i],0)));
}
// Rain per model over the hours from..to, which must all be present.
function totals(h,from,to){
  const idx=h.time.flatMap((t,i)=>t>=from&&t<=to?[i]:[]);
  return RAIN.map(m=>{const v=idx.map(i=>h['precipitation_'+m]?.[i]);return v.length&&v.every(ok)?v.reduce((a,b)=>a+b,0):null});
}

function part(h,idx,lead,around,evening){
  const cur=totals(h,h.time[idx[0]],h.time[idx.at(-1)]);
  const p=chance(lead,cur,...around);
  if(p===null)return null;
  const ms=MODELS.map(m=>{
    const g=v=>idx.map(i=>h[v+'_'+m]?.[i]).filter(ok);
    return{cloud:g('cloud_cover'),gust:g('wind_gusts_10m'),code:g('weather_code')};
  });
  const pct=100*p;
  const has=f=>ms.filter(m=>m.code.some(f)).length>=2;
  const clouds=ms.flatMap(m=>m.cloud),cl=clouds.length?mean(clouds):50;
  const sky=cl<30?(evening?'clear':'sunny'):cl<70?(evening?'some cloud':'sun and cloud'):'cloudy';
  const gusts=ms.filter(m=>m.gust.length).map(m=>Math.max(...m.gust));
  return{pct,sky,cl,wet:cur.filter(v=>ok(v)&&v>=WET),gust:gusts.length?mean(gusts):0,
    snow:has(c=>(c>=71&&c<=77)||c===85||c===86),thunder:has(c=>c>=95),fog:has(c=>c===45||c===48)};
}
const kind=p=>p.pct<7.5?'d':p.pct<=25.5?'pd':p.pct<=60.5?'u':p.pct<=75.5?'l':'r';
const WORD={d:'Dry',pd:'Probably dry',u:'Uncertain',l:'Rain likely',r:'Rain'};

function icon(p,evening){
  const k=kind(p),rain=k==='r'||k==='l',c='<path fill="#8fa3b0" d="M12 40a10 10 0 0 1 2-20 14 14 0 0 1 27-1 11 11 0 0 1-1 21z"/>';
  const orb=evening?'<path fill="#8ea6d8" d="M34 8a18 18 0 1 0 12 28A16 16 0 0 1 34 8z"/>':'<circle cx="26" cy="26" r="14" fill="var(--sun)"/>';
  const small=evening?'<circle cx="37" cy="16" r="9" fill="#8ea6d8"/>':'<circle cx="37" cy="16" r="10" fill="var(--sun)"/>';
  const drops='<path stroke="var(--rain)" stroke-width="3.5" stroke-linecap="round" d="M17 43l-2 7M27 43l-2 7M37 43l-2 7"/>';
  const q='<text x="26" y="37" text-anchor="middle" font-size="19" font-weight="700" fill="#fff">?</text>';
  const body=rain?c+drops:k==='u'?c+q:p.cl<30?orb:p.cl<70?small+c:c;
  return`<svg viewBox="0 0 52 52" aria-hidden="true">${body}</svg>`;
}
function amount(w){
  const lo=quant(w,.25),hi=quant(w,.75); // middle half of the wet models
  if(hi<1)return'under 1 mm';
  const a=Math.max(1,Math.round(lo)),b=Math.round(hi);
  return a===b?`about ${a} mm`:`${a} to ${b} mm`;
}
function partHtml(name,p,evening){
  const k=kind(p),t=[];
  t.push(p.pct<5?'Under 5% chance of rain':p.pct>95?'Over 95% chance of rain':`About ${Math.round(p.pct/5)*5}% chance of rain`);
  if(p.wet.length&&p.pct>25)t.push(`${amount(p.wet)} if it comes`);
  let s=t.join(', ')+'.';
  if(k==='d'||k==='pd')s=p.sky[0].toUpperCase()+p.sky.slice(1)+'. '+s;
  if(p.snow)s+=' Could fall as snow.';
  if(p.thunder)s+=' Thunder possible.';
  if(p.fog)s+=' Fog possible.';
  if(p.gust>=50)s+=` Gusts near ${Math.round(p.gust/5)*5} km/h.`;
  return`<div class="part ${k==='u'?'u':k==='r'||k==='l'?'r':''}">${icon(p,evening)}<h3>${name}</h3><strong>${WORD[k]}</strong><p>${s}</p></div>`;
}
function summary(ps){
  const ks=ps.map(x=>kind(x.p)),names=f=>ps.filter((_,i)=>f(ks[i])).map(x=>x.name.toLowerCase());
  const join=a=>a.length<2?a.join(''):a.slice(0,-1).join(', ')+' and '+a.at(-1);
  const wet=names(k=>k==='r'||k==='l'),un=names(k=>k==='u');
  if(!wet.length&&!un.length)return ks.every(k=>k==='d')?'Dry all through.':'Should stay dry.';
  const a=[];
  if(wet.length)a.push(wet.length===ps.length&&ps.length>1?'Expect rain on and off.':`Expect rain in the ${join(wet)}.`);
  if(un.length)a.push(`The ${join(un)} could go either way, so check again nearer the time.`);
  return a.join(' ');
}
function temps(h,from,to,fn){
  const idx=h.time.flatMap((t,i)=>t>=from&&t<=to?[i]:[]);
  const v=MODELS.map(m=>idx.map(i=>h['temperature_2m_'+m]?.[i]).filter(ok)).filter(a=>a.length&&a.length===idx.length).map(a=>fn(...a));
  return v.length?{v:Math.round(mean(v)),lo:Math.round(Math.min(...v)),hi:Math.round(Math.max(...v))}:null;
}
const deg=t=>`<b>${t.v}°</b>${t.hi-t.lo>=4?` (${t.lo}° to ${t.hi}°)`:''}`;

// One sentence from the radar, or null if it is missing or too old to trust.
let ahead2h=null;
function radarLine(fc,ms=Date.now()){
  const age=fc?(ms/1000-fc.time)/60:99;
  if(age>25||!fc.steps.length)return null;
  const s=fc.steps.filter(x=>x[0]>age),clock=m=>local(new Date(Math.round((fc.time+m*60)/300)*3e5)).slice(11); // to 5 minutes
  if(!s.length)return null;
  if(fc.wet){
    const end=s.find(x=>x[1]<.5);
    return{raining:true,text:end?`Rain over the village now, easing around ${clock(end[0])}.`:'Rain over the village now, set to last an hour or more.'};
  }
  const hit=s.find(x=>x[1]>=.5);
  if(hit){
    const m=Math.max(5,Math.round((hit[0]-age)/5)*5);
    return{text:hit[0]<=60?`Rain likely in about ${m} minutes, around ${clock(hit[0])}.`:'Rain likely to arrive in one to two hours.'};
  }
  if(s.some(x=>x[0]<=60&&x[1]>=.2))return{text:'Rain nearby. It could reach you in the next hour.'};
  return{clear:true,text:'No rain heading your way in the next hour.'};
}

function render(data,now=local()){
  const h=data.f.hourly,today=now.slice(0,10);let html='',first=null;
  for(let ahead=0;ahead<4;ahead++){
    const d=addDay(today,ahead),ps=[];
    for(const[name,a,b]of PARTS){
      const idx=h.time.flatMap((t,i)=>t>now&&t>=`${d}T${pad(a)}:00`&&t<=`${d}T${pad(b)}:00`?[i]:[]);
      if(!idx.length)continue;
      const lead=ahead||(a-1-now.slice(11,13)<=3?0:1),at=(x,n=0)=>`${addDay(d,n)}T${pad(x)}:00`;
      const around=name==='Morning'?[totals(h,at(0),at(6)),totals(h,at(13),at(18))]
        :name==='Afternoon'?[totals(h,at(7),at(12)),totals(h,at(19),at(23))]
        :[totals(h,at(13),at(18)),totals(h,at(0,1),at(6,1))];
      const p=part(h,idx,lead,around,name==='Evening');
      if(p)ps.push({name,p});
    }
    if(!ps.length)continue;
    first??=ps[0].p;
    const title=ahead===0?'Today':ahead===1?'Tomorrow':new Date(d+'T12:00Z').toLocaleDateString('en-GB',{weekday:'long',timeZone:'UTC'});
    const date=new Date(d+'T12:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'long',timeZone:'UTC'});
    const hi=ahead===0&&now.slice(11)>='17:00'?null:temps(h,`${d}T07:00`,`${d}T19:00`,Math.max);
    const lo=temps(h,`${d}T19:00`,`${addDay(d,1)}T09:00`,Math.min);
    const line=[hi&&`High ${deg(hi)}`,lo&&`overnight low ${deg(lo)}`].filter(Boolean).join(', ');
    html+=`<article><h2>${title}, ${date}</h2><p class="temps">${line[0].toUpperCase()+line.slice(1)}${lo&&(lo.v<=2||lo.lo<=0)?'. Frost possible':''}</p><p class="sum">${summary(ps)}</p><div class="parts">${ps.map(x=>partHtml(x.name,x.p,x.name==='Evening')).join('')}</div></article>`;
  }
  $('days').innerHTML=html||'<p>There isn’t enough forecast data to show right now. Check your connection, then try again later.</p>';

  const age=(Date.now()-data.at)/36e5,n=data.n,q=n?.minutely_15;
  $('now').className='';
  $('now').textContent=age<1&&ok(n?.current?.temperature_2m)?Math.round(n.current.temperature_2m)+'° now':'Forecast';
  let soon='',later='',raining=false;
  if(q&&age<1){
    const s=q.time.map((t,i)=>[t,q.precipitation[i]]).filter(x=>x[0]>now&&ok(x[1])).slice(0,12);
    if(s.length){
      const w=s.findIndex(x=>x[1]>=.1);raining=w===0;later=w>=4?`Rain possible from about ${s[w][0].slice(11)}.`:'';
      const dry=raining?s.findIndex(x=>x[1]<.1):-1;
      soon=w<0?'No rain expected in the next three hours.':!raining?`Rain possible from about ${s[w][0].slice(11)}.`:dry<0?'Rain around for the next three hours.':`Rain around now, easing from about ${s[dry][0].slice(11)}.`;
    }
  }
  const rl=radarLine(ahead2h);
  if(rl){soon=rl.text+(rl.clear&&later?' '+later:'');raining=!!rl.raining}
  $('soon').textContent=soon;
  const day=data.f.daily,i=day.time.indexOf(today),sr=day['sunrise_'+MODELS[0]]?.[i],ss=day['sunset_'+MODELS[0]]?.[i];
  const night=sr&&ss&&(now<sr||now>ss);
  $('hero').className=(night?'night':raining?'rain':first&&first.cl<50?'clear':'cloud')+(raining?' wet':'');
  const at=new Date(data.at).toLocaleString('en-GB',{timeZone:TZ,weekday:'long',hour:'2-digit',minute:'2-digit'});
  $('stamp').textContent=age>3?`Old forecast from ${at}. Check your connection.`:`Updated ${at}`;
}

const KEY='frugie-weather-2';
let last=null,busy=false;
async function get(u){const c=new AbortController(),t=setTimeout(()=>c.abort(),15000);try{const r=await fetch(u,{signal:c.signal});if(!r.ok)throw Error(r.status);return await r.json()}finally{clearTimeout(t)}}
async function load(){
  if(busy)return;busy=true;
  const base=`https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&timezone=${encodeURIComponent(TZ)}`;
  try{
    const[f,r,n]=await Promise.all([
      get(`${base}&models=${MODELS}&hourly=temperature_2m,cloud_cover,wind_gusts_10m,weather_code&daily=sunrise,sunset&forecast_days=5`),
      get(`${base}&models=${RAIN}&hourly=precipitation&forecast_days=5`),
      get(`${base}&models=meteofrance_arome_france_hd&current=temperature_2m&minutely_15=precipitation&forecast_minutely_15=16`).catch(()=>null)]);
    if(f.hourly.time[0]!==r.hourly.time[0])throw Error('forecasts cover different days');
    Object.assign(f.hourly,r.hourly);
    last={at:Date.now(),f,n};
    try{localStorage.setItem(KEY,JSON.stringify(last))}catch{}
    render(last);
  }catch(e){
    if(last)render(last);
    else{$('now').className='msg';$('now').textContent='Couldn’t get the forecast. Check your internet connection, then reopen this page.'}
  }finally{busy=false}
}

// Radar: OpenStreetMap at zoom 8 under RainViewer tiles at zoom 7 drawn double size.
// Predicted frames are the newest radar image slid along the path the rain has been taking.
// One hour only: checked against archived radar, longer pictures were little better than a still one.
const STEP=10,AHEAD=60;
let frames=[],future=0,timer=null,radarAt=0;
const kmPerPx=40075.017/(256*256)*Math.cos(LAT*Math.PI/180);
const slide=min=>[ahead2h.v.x,ahead2h.v.y].map(v=>v*NOW.KM*min/kmPerPx);
// (sx,sy): how far this layer will later be slid, so that tiles upwind are loaded too.
function tiles(box,z,size,src,sx=0,sy=0){
  const m=$('map'),n=2**z,r=LAT*Math.PI/180,w=m.clientWidth,h=m.clientHeight;
  const l=(LON+180)/360*n*size-w/2,t=(1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*n*size-h/2;
  const x0=l-Math.max(0,sx),x1=l+w-Math.min(0,sx),y0=t-Math.max(0,sy),y1=t+h-Math.min(0,sy);
  for(let i=Math.floor(x0/size);i*size<x1;i++)for(let j=Math.floor(y0/size);j*size<y1;j++){
    const im=new Image();im.alt='';im.width=im.height=size;im.style.left=i*size-l+'px';im.style.top=j*size-t+'px';im.src=src(i,j);box.append(im);
  }
}
const layer=cls=>{const d=document.createElement('div');d.className=cls;$('map').append(d);return d};
const radarSrc=f=>(x,y)=>`${f.host}${f.path}/512/7/${x}/${y}/2/1_1.png`;
function draw(){
  $('map').replaceChildren();
  tiles(layer('base'),8,256,(x,y)=>`https://tile.openstreetmap.org/8/${x}/${y}.png`);
  frames.forEach((f,k)=>tiles(layer('rad f'+k),7,512,radarSrc(f)));
  const newest=frames.at(-1),track=newest&&ahead2h&&ahead2h.time===newest.time?ahead2h.v.match:0;
  future=track?AHEAD/STEP:0;
  if(future)tiles(layer('rad next'),7,512,radarSrc(newest),...slide(AHEAD));
  $('frame').max=Math.max(0,frames.length-1+future);
  $('path').textContent=!newest||!ahead2h?'':!track?'There’s no rain close enough to track at the moment.'
    :track<.5?'The rain nearby is thin or patchy, so its predicted path is a rough guess.':'';
  layer('pin');layer('tag');show();
}
function show(){
  const k=+$('frame').value,n=frames.length,min=(k-n+1)*STEP,pred=min>0&&n>0;
  document.querySelectorAll('.rad').forEach(e=>e.classList.toggle('on',pred?e.classList.contains('next'):e.classList.contains('f'+k)));
  const next=document.querySelector('.next');
  if(next){const[x,y]=slide(pred?min:0);next.style.transform=`translate(${x}px,${y}px)`;next.style.opacity=pred?.75-.35*min/AHEAD:''}
  const t=n?local(new Date((pred?frames[n-1].time+min*60:frames[k].time)*1000)).slice(11):'';
  $('when').textContent=t;$('map').classList.toggle('pred',pred);
  const tag=document.querySelector('.tag');if(tag)tag.textContent=!n?'No radar':pred?`${t} predicted`:`${t} radar`;
  $('frame').setAttribute('aria-valuetext',tag?.textContent??'');
}
function stop(){clearInterval(timer);timer=null;$('play').textContent='Play'}
async function radar(){
  try{
    const d=await get('https://api.rainviewer.com/public/weather-maps.json');
    frames=d.radar.past.slice(-7).map(f=>({...f,host:d.host}));radarAt=Date.now();
    stop();draw();$('frame').value=frames.length-1;show();
    NOW.forecast(LAT,LON,d.host,d.radar.past).then(f=>{ahead2h=f;draw();if(last)render(last)}).catch(()=>{});
  }catch{if(!frames.length)draw()}
}
$('frame').oninput=()=>{stop();show()};
$('play').onclick=()=>{
  if(timer)return stop();
  if(!frames.length)return;
  $('play').textContent='Pause';
  timer=setInterval(()=>{$('frame').value=(+$('frame').value+1)%(frames.length+future);show()},600);
};
let width=innerWidth;
addEventListener('resize',()=>{if(innerWidth!==width){width=innerWidth;draw()}});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)return stop();
  if(!last||Date.now()-last.at>6e5)load();else render(last);
  if(Date.now()-radarAt>6e5)radar();
});
try{last=JSON.parse(localStorage.getItem(KEY));if(last)render(last)}catch{last=null}
load();radar();
// Phones keep a home-screen app open for days, so look for a new version whenever it comes
// back into view, and reload once when one has been installed.
if('serviceWorker'in navigator){
  const sw=navigator.serviceWorker;let had=!!sw.controller;
  sw.addEventListener('controllerchange',()=>{if(had)location.reload();had=true});
  sw.register('sw.js').then(r=>document.addEventListener('visibilitychange',()=>{if(!document.hidden)r.update().catch(()=>{})})).catch(()=>{});
}
