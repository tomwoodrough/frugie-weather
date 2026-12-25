'use strict';
const LAT=45.573,LON=0.999,TZ='Europe/Paris';
const MODELS=['meteofrance_seamless','ecmwf_ifs025','icon_seamless','gfs_seamless'];
// Rain, cloud, drizzle and fog are judged from eight models; temperature from the four above.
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
// How many of the models ms pass test f in at least one of the hours idx.
const votes=(h,idx,f,ms=RAIN)=>ms.filter(m=>idx.some(i=>f(h['weather_code_'+m]?.[i],h['precipitation_'+m]?.[i]))).length;
const fogVotes=(h,idx)=>votes(h,idx,isFog,FOGGY),wetVotes=(h,idx)=>votes(h,idx,(c,mm)=>mm>=TRACE||isWet(c)),snowVotes=(h,idx)=>votes(h,idx,isSnow);
// Open-Meteo rain is the total for the hour ENDING at the timestamp.
// Name, first and last hour, and days after the one it is listed under. The night belongs to the
// evening before it.
const PARTS=[['Morning',7,12,0],['Afternoon',13,18,0],['Evening',19,23,0],['Overnight',0,6,1]];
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

// Cloud as it looks from the ground, 0 to 100, averaged over the models. High cloud is thin
// enough for the sun to shine through, so it counts for less than half.
function cloudAt(h,i){
  const v=RAIN.map(m=>{
    const g=x=>h[`cloud_cover${x}_${m}`]?.[i],lo=g('_low'),mid=g('_mid'),hi=g('_high');
    return[lo,mid,hi].every(ok)?Math.max(lo,mid,.4*hi):g('');
  }).filter(ok);
  return v.length?mean(v):null;
}
// The sky as the satellite sees it: sunshine reaching the ground over the last half hour, as a
// share of what a clear sky would give (Haurwitz formula). Null near sunrise and sunset, or
// if the last daylight picture is more than `old` minutes old.
function skyNow(s,old=75,ms=Date.now()){
  const q=s?.hourly,a=q?.time.flatMap((t,i)=>{
    const g=q.shortwave_radiation[i],top=q.terrestrial_radiation[i],age=ms/1000-t;
    if(!ok(g)||!ok(top)||top<100||age<0||age>old*60)return[];
    const c=top/1361;return[[t,g/(1098*c*Math.exp(-.057/c))]];
  }).slice(-3)??[];
  if(!a.length)return null;
  return{t:local(new Date(a.at(-1)[0]*1000)),cl:Math.min(100,Math.max(0,250*(1-mean(a.map(x=>x[1])))))};
}
const hoursFrom=(a,b)=>(Date.parse(b+'Z')-Date.parse(a+'Z'))/36e5;
// Fog is not forecast for the next hour under a sky that is clear now.
const sunnySoon=(seen,t)=>!!seen&&seen.cl<30&&hoursFrom(seen.t,t)<=1;
const skyWord=(cl,evening)=>cl<30?(evening?'clear':'sunny'):cl<70?(evening?'some cloud':'sun and cloud'):'cloudy';

// atLeast: a chance of rain already known from the radar, for the hours just ahead.
function part(h,idx,lead,around,evening,seen,atLeast=0){
  const cur=totals(h,h.time[idx[0]],h.time[idx.at(-1)]);
  const fitted=chance(lead,cur,...around);
  if(fitted===null)return null;
  const p=Math.max(fitted,atLeast);
  // Start from the sky the satellite sees now and hand over to the models across eight hours.
  const clouds=idx.map(i=>{
    const c=cloudAt(h,i),w=seen?Math.max(0,1-hoursFrom(seen.t,h.time[i])/8):0;
    return ok(c)?c*(1-w)+(w&&seen.cl*w):null;
  }).filter(ok),cl=clouds.length?mean(clouds):50,sky=skyWord(cl,evening);
  const foggy=idx.filter(i=>!sunnySoon(seen,h.time[i]));
  const each=(v,ms,f)=>ms.map(m=>idx.map(i=>h[v+'_'+m]?.[i]).filter(ok)).filter(a=>a.length).map(a=>f(...a));
  const gusts=each('wind_gusts_10m',RAIN,Math.max);
  const any=wetVotes(h,idx),flakes=any?Math.min(1,snowVotes(h,idx)/any):0;
  // One of dry, drizzle, rain and snow is the main story, so those four add up to 1. Rain and
  // snow split the fitted chance of half a millimetre. The rest can come with any of them.
  const light=(1-p)*ODDS.damp(any,lead),odds={drizzle:light*(1-flakes),rain:p*(1-flakes),snow:(p+light)*flakes};
  odds.dry=(1-p)-light;
  odds.flurry=light>p; // any snow is most likely under half a millimetre
  odds.fog=ODDS.fog(fogVotes(h,foggy),lead);
  odds.thunder=ODDS.thunder(votes(h,idx,c=>c>=95,THUNDERY),lead);
  // Ice: freezing rain in the models, or anything wet or foggy at or below freezing.
  const freezing=votes(h,idx,isIce),cold=each('temperature_2m',MODELS,Math.min);
  odds.ice=Math.max(freezing?ODDS.ice(freezing,lead):0,cold.length?share(cold,v=>v<=0)*(1-odds.dry*(1-odds.fog)):0);
  odds.wind=gusts.length?ODDS.wind(8*share(gusts,v=>v>=70),lead):0;
  return{odds,sky,cl,wet:cur.filter(v=>ok(v)&&v>=WET),gust:gusts.length?quant(gusts,.5):0,top:gusts.length?Math.max(...gusts):0};
}

const near5=v=>Math.round(v/5)*5;
const NAMES={dry:'Dry',drizzle:'Drizzle',rain:'Rain',snow:'Snow',fog:'Fog',ice:'Ice',thunder:'Thunder',wind:'Strong wind'};
const called=(o,k)=>k==='snow'&&o.flurry?'Light snow':NAMES[k];
// The chances as labelled bars, to the nearest 5%, leaving out anything under 5%.
function oddsHtml(o){
  const main=['dry','drizzle','rain','snow'].filter(k=>o[k]>=.05),top=main.reduce((a,k)=>o[k]>o[a]?k:a),show={};
  for(const k of main)show[k]=Math.max(5,near5(100*o[k]));
  // The biggest of the four takes up the rounding, so that they still add up to 100.
  show[top]=Math.min(95,100-main.reduce((t,k)=>k===top?t:t+show[k],0));
  const row=(k,v,text)=>`<li class="o-${k}"><span>${called(o,k)}</span><i><b style="width:${v}%"></b></i><em>${text}</em></li>`;
  const extra=['fog','ice','thunder','wind'].filter(k=>o[k]>=.05);
  return`<ul class="odds">${main.map(k=>row(k,show[k],main.length===1&&o[k]>=.95?'&gt;95%':show[k]+'%')).join('')}</ul>`
    +(extra.length?`<ul class="odds also">${extra.map(k=>{const v=Math.min(95,Math.max(5,near5(100*o[k])));return row(k,v,v+'%')}).join('')}</ul>`:'');
}
// The same chances in a few words. Something wet is mentioned from 25%.
const likely=v=>v>=.5?'likely':'possible';
function word(o){
  const wet=o.drizzle+o.rain+o.snow,heavy=o.rain>=o.snow?'rain':'snow';
  if(o[heavy]>=.75&&!(heavy==='snow'&&o.flurry))return NAMES[heavy];
  if(o[heavy]>=.5)return called(o,heavy)+' likely';
  if(wet<.25)return o.dry>=.93?'Dry':'Probably dry';
  const kinds=['rain','snow','drizzle'].filter(k=>o[k]>=.15).sort((a,b)=>o[b]-o[a]).slice(0,2);
  const t=(kinds.length?kinds:['drizzle']).map(k=>called(o,k).toLowerCase()).join(' or ');
  return t[0].toUpperCase()+t.slice(1)+' '+likely(wet);
}

function icon(p,evening){
  const o=p.odds,c='<path fill="#8fa3b0" d="M12 40a10 10 0 0 1 2-20 14 14 0 0 1 27-1 11 11 0 0 1-1 21z"/>';
  const orb=evening?'<path fill="#8ea6d8" d="M34 8a18 18 0 1 0 12 28A16 16 0 0 1 34 8z"/>':'<circle cx="26" cy="26" r="14" fill="var(--sun)"/>';
  const small=evening?'<circle cx="37" cy="16" r="9" fill="#8ea6d8"/>':'<circle cx="37" cy="16" r="10" fill="var(--sun)"/>';
  const drops='<path stroke="var(--rain)" stroke-width="3.5" stroke-linecap="round" d="M17 43l-2 7M27 43l-2 7M37 43l-2 7"/>';
  const mist='<path stroke="#8fa3b0" stroke-width="4" stroke-linecap="round" d="M9 17h30M14 26h30M8 35h28M16 44h24"/>';
  const spots='<path stroke="var(--rain)" stroke-width="3" stroke-linecap="round" d="M19 45v1M28 45v1M37 45v1"/>';
  const body=o.rain+o.snow>=.5?c+drops:o.dry<=.75?c+spots:o.fog>=.4?mist:p.cl<30?orb:p.cl<70?small+c:c;
  return`<svg viewBox="0 0 52 52" aria-hidden="true">${body}</svg>`;
}
function amount(w){
  const lo=quant(w,.25),hi=quant(w,.75); // middle half of the wet models
  if(hi<1)return'Under 1 mm';
  const a=Math.max(1,Math.round(lo)),b=Math.round(hi);
  return a===b?`About ${a} mm`:`${a} to ${b} mm`;
}
// Wind worth a mention: the middle of the models, and the highest if it is well above that.
function wind(p){
  const up=p.top>=Math.max(65,p.gust+15);
  if(p.gust>=50)return` Gusts near ${near5(p.gust)} km/h${up?`, possibly ${near5(p.top)}`:''}.`;
  return up?` Most models have little wind, but one shows gusts of ${near5(p.top)} km/h.`:'';
}
const FOGWORTH=.4; // fog needs a higher chance than the rest before the words mention it
function headline(o){
  const extra=[o.ice>=.25&&'ice risk',o.thunder>=.25&&'thunder '+likely(o.thunder),o.wind>=.25&&'very windy',o.fog>=FOGWORTH&&'fog '+likely(o.fog)].filter(Boolean);
  // 'Drizzle possible, fog possible' reads better as 'Drizzle and fog possible'.
  return[word(o),...extra].join(', ').replace(/^([^,]+) (possible|likely), fog \2$/,'$1 and fog $2');
}
function partHtml(name,p,evening){
  const o=p.odds,title=headline(o),cap=x=>x[0].toUpperCase()+x.slice(1);
  let s=cap(p.sky)+'.';
  if(p.wet.length&&o.rain>=.25)s+=` ${amount(p.wet)} if it rains.`;
  if(o.ice>=.25)s+=' Ice could form on roads and paths.';
  s+=wind(p);
  const tone=o.rain+o.snow>=.5?'r':o.dry<=.75||title.includes(',')?'u':'';
  return`<div class="part ${tone}">${icon(p,evening)}<h3>${name}</h3><strong>${title}</strong>${oddsHtml(o)}<p>${s}</p></div>`;
}
function summary(ps){
  const join=a=>a.length<2?a.join(''):a.slice(0,-1).join(', ')+' and '+a.at(-1);
  // When: 'in the morning and evening', 'overnight', 'in the evening and overnight'. Null if never.
  const when=f=>{
    const n=ps.filter(x=>f(x.p.odds)).map(x=>x.name),day=n.filter(x=>!/night/.test(x)).map(x=>x.toLowerCase());
    if(!n.length)return null;
    const words=[n[0]==='Rest of the night'&&'before 7 this morning',day.length&&`in the ${join(day)}`,n.includes('Overnight')&&'overnight'].filter(Boolean);
    return words.length>2?words.slice(0,-1).join(', ')+', and '+words.at(-1):words.join(day.length>1?', and ':' and ');
  };
  const a=[],add=(t,f)=>{const w=when(f);if(w)a.push(`${t} ${w}.`)};
  const both=(k,from=.25)=>{add(NAMES[k]+' likely',o=>o[k]>=.5);add(NAMES[k]+' possible',o=>o[k]>=from&&o[k]<.5)};
  both('rain');both('snow');both('drizzle');
  if(!a.length)a.push(ps.every(x=>x.p.odds.dry>=.93)?'Dry all through.':ps.every(x=>x.p.odds.dry>.75)?'Should stay dry.':'Mostly dry, but it could turn damp.');
  add('Ice risk',o=>o.ice>=.25);both('thunder');add('Very windy',o=>o.wind>=.25);both('fog',FOGWORTH);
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
// Beyond an hour the radar is blended with the eight models, which cut the error by about 10%
// on archived radar. x: the radar part of the formula, from nowcast.js.
const LATE=[-4.5349,.8245,.5886,1.0217,2.0715,.1807,-.3691,-.3456,-.2818,.6133,.9684,1.2223,1.514,-1.1304,.9283];
function blend([m,p,x],time){
  const h=last?.f.hourly,i=m<75||!h||!x?-1:h.time.indexOf(local(new Date(Math.ceil((time+m*60)/3600)*36e5)));
  if(i<1)return[m,p];
  const at=k=>RAIN.map(q=>h['precipitation_'+q]?.[k]).filter(ok),[a,b,c]=[at(i-1),at(i),at(i+1)];
  if(Math.min(a.length,b.length,c.length)<5)return[m,p];
  const g=v=>mean(v.map(Math.log1p)),z=[...x,g(b),share(b,v=>v>=.1),share(b,v=>v>=.5),g(a),g(c)];
  return[m,1/(1+Math.exp(-z.reduce((s,v,k)=>s+v*LATE[k],0)))];
}
function radarLine(fc,ms=Date.now()){
  const age=fc?(ms/1000-fc.time)/60:99;
  if(age>25||!fc.steps.length)return null;
  const s=fc.steps.filter(x=>x[0]>age).map(x=>blend(x,fc.time)),clock=m=>local(new Date(Math.round((fc.time+m*60)/300)*3e5)).slice(11); // to 5 minutes
  if(!s.length)return null;
  if(fc.wet){
    const end=s.find(x=>x[1]<.5);
    return{raining:true,hour:.96,text:end?`Rain over the village now, easing around ${clock(end[0])}.`:'Rain over the village now, set to last an hour or more.'};
  }
  const hour=Math.max(0,...s.filter(x=>x[0]<=60).map(x=>x[1])),hit=s.find(x=>x[1]>=.5);
  if(hit){
    const m=Math.max(5,Math.round((hit[0]-age)/5)*5);
    return{hour,text:hit[0]<=60?`Rain likely in about ${m} minutes, around ${clock(hit[0])}.`:'Rain likely to arrive in one to two hours.'};
  }
  if(s.some(x=>x[0]<=60&&x[1]>=.2))return{hour,text:'Rain nearby. It could reach you in the next hour.'};
  return{clear:true,hour,text:fc.faint?'Faint echoes on the radar over the village could be drizzle.':'No rain on the radar for the next hour.'};
}

// Sunrise and sunset on date d, from whichever model has them.
function sunTimes(day,d){
  const i=day.time.indexOf(d),g=v=>MODELS.map(m=>day[`${v}_${m}`]?.[i]).find(ok);
  const up=g('sunrise'),down=g('sunset');
  return up&&down?{up,down}:null;
}

function render(data,now=local()){
  const h=data.f.hourly,today=now.slice(0,10),seen=skyNow(data.s),steer=skyNow(data.s,480);let html='',first=null;
  for(let ahead=0;ahead<4;ahead++){
    const d=addDay(today,ahead),ps=[];
    // Before 7 in the morning, today starts with what is left of the night.
    const parts=ahead?PARTS:[['Rest of the night',0,6,0],...PARTS];
    for(const[name,a,b,late]of parts){
      const on=addDay(d,late),at=(x,n=0)=>`${addDay(on,n)}T${pad(x)}:00`,idx=h.time.flatMap((t,i)=>t>now&&t>=at(a)&&t<=at(b)?[i]:[]);
      if(!idx.length)continue;
      const lead=ahead||(a+24*late-1-now.slice(11,13)<=3?0:1);
      const around=name==='Morning'?[totals(h,at(0),at(6)),totals(h,at(13),at(18))]
        :name==='Afternoon'?[totals(h,at(7),at(12)),totals(h,at(19),at(23))]
        :name==='Evening'?[totals(h,at(13),at(18)),totals(h,at(0,1),at(6,1))]
        :[totals(h,at(19,-1),at(23,-1)),totals(h,at(7),at(12))];
      const p=part(h,idx,lead,around,a>=19||b<=6,steer);
      if(p)ps.push({name,p,dark:a>=19||b<=6});
    }
    if(!ps.length)continue;
    first??=ps[0].p;
    const title=ahead===0?'Today':ahead===1?'Tomorrow':new Date(d+'T12:00Z').toLocaleDateString('en-GB',{weekday:'long',timeZone:'UTC'});
    const date=new Date(d+'T12:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'long',timeZone:'UTC'});
    const hi=ahead===0&&now.slice(11)>='17:00'?null:temps(h,`${d}T07:00`,`${d}T19:00`,Math.max);
    const lo=temps(h,`${d}T19:00`,`${addDay(d,1)}T09:00`,Math.min);
    const sun=ahead?sunTimes(data.f.daily,d):null; // today's is at the top of the page
    const line=[hi&&`High ${deg(hi)}`,lo&&`overnight low ${deg(lo)}`].filter(Boolean).join(', ');
    html+=`<article><h2>${title}, ${date}</h2><p class="temps">${line[0].toUpperCase()+line.slice(1)}${lo&&(lo.v<=2||lo.lo<=0)?'. Frost possible':''}</p>${sun?`<p class="sunline">Sunrise ${sun.up.slice(11)}, sunset ${sun.down.slice(11)}</p>`:''}<p class="sum">${summary(ps)}</p><div class="parts">${ps.map(x=>partHtml(x.name,x.p,x.dark)).join('')}</div></article>`;
  }
  $('days').innerHTML=html||'<p>There isn’t enough forecast data to show right now. Check your connection, then try again later.</p>';

  const age=(Date.now()-data.at)/36e5,n=data.n,q=n?.minutely_15;
  $('now').className='';
  $('now').textContent=age<1&&ok(n?.current?.temperature_2m)?`About ${Math.round(n.current.temperature_2m)}°`:'Forecast';
  let soon='',later='',raining=false;
  if(q&&age<1){
    const s=q.time.map((t,i)=>[t,q.precipitation[i]]).filter(x=>x[0]>now&&ok(x[1])).slice(0,12);
    if(s.length){
      const w=s.findIndex(x=>x[1]>=.1);raining=w===0;later=w>=4?`Rain possible from about ${s[w][0].slice(11)}.`:'';
      const dry=raining?s.findIndex(x=>x[1]<.1):-1;
      soon=w<0?'':!raining?`Rain possible from about ${s[w][0].slice(11)}.`:dry<0?'Rain around for the next three hours.':`Rain around now, easing from about ${s[dry][0].slice(11)}.`;
    }
  }
  const rl=radarLine(ahead2h),sun=sunTimes(data.f.daily,today);
  if(rl){soon=rl.text+(rl.clear&&later?' '+later:'');raining=!!rl.raining}
  // The chances for the next six hours, about as long as the spells the rain formula was fitted to.
  const near=h.time.flatMap((t,i)=>t>now&&hoursFrom(now,t)<=6?[i]:[]);let next=null;
  if(near.length>=5&&age<=3){
    const[a,b]=[near[0],near.at(-1)],T=i=>h.time[Math.min(h.time.length-1,Math.max(0,i))];
    next=part(h,near,0,[a?totals(h,T(a-6),T(a-1)):[],totals(h,T(b+1),T(b+6))],!!sun&&(now<sun.up||now>sun.down),steer,rl?.hour);
  }
  $('next').innerHTML=next?`<h2>Next six hours: ${headline(next.odds).replace(/^./,c=>c.toLowerCase())}</h2>${oddsHtml(next.odds)}`:'';
  if(seen&&!raining){const w=skyWord(seen.cl);soon=`${w[0].toUpperCase()+w.slice(1)} at the moment. ${soon}`.trim()}
  $('soon').textContent=soon;
  const night=sun&&(now<sun.up||now>sun.down);
  $('sun').textContent=sun?`Sunrise ${sun.up.slice(11)}, sunset ${sun.down.slice(11)}`:'';
  $('hero').className=(night?'night':raining?'rain':(seen??first)?.cl<50?'clear':'cloud')+(raining?' wet':'');
  const at=new Date(data.at).toLocaleString('en-GB',{timeZone:TZ,weekday:'long',hour:'2-digit',minute:'2-digit'});
  $('stamp').textContent=age>3?`Old forecast from ${at}. Check your connection.`:`Updated ${at}`;
}

const KEY='frugie-weather-4',DAYKEY='frugie-map-3';
let last=null,busy=false;
async function get(u){const c=new AbortController(),t=setTimeout(()=>c.abort(),15000);try{const r=await fetch(u,{signal:c.signal});if(!r.ok)throw Error(r.status);return await r.json()}finally{clearTimeout(t)}}
async function load(){
  if(busy)return;busy=true;
  const day=local().slice(0,10),base=`https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&timezone=${encodeURIComponent(TZ)}`;
  try{
    const[f,r,n,s]=await Promise.all([
      get(`${base}&models=${MODELS}&hourly=temperature_2m&daily=sunrise,sunset&forecast_days=5`),
      get(`${base}&models=${RAIN}&hourly=precipitation,weather_code,wind_gusts_10m,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high&forecast_days=5`),
      get(`${base}&models=meteofrance_arome_france_hd&current=temperature_2m&minutely_15=precipitation&forecast_minutely_15=16`).catch(()=>null),
      get(`https://satellite-api.open-meteo.com/v1/archive?latitude=${LAT}&longitude=${LON}&timezone=${encodeURIComponent(TZ)}&models=satellite_radiation_seamless&hourly=shortwave_radiation,terrestrial_radiation&temporal_resolution=native&timeformat=unixtime&start_date=${day}&end_date=${day}`).catch(()=>null)]);
    if(f.hourly.time[0]!==r.hourly.time[0])throw Error('forecasts cover different days');
    Object.assign(f.hourly,r.hourly);
    last={at:Date.now(),f,n,s};
    try{localStorage.setItem(KEY,JSON.stringify(last))}catch{}
    render(last);
  }catch(e){
    if(last)render(last);
    else{$('now').className='msg';$('now').textContent='Couldn’t get the forecast. Check your internet connection, then reopen this page.'}
  }finally{busy=false}
}

// Rain map: Leaflet, OpenStreetMap underneath, rain on top. One slider covers three stages:
// two hours of measured radar, one hour of that radar slid along the path the rain has been
// taking, then the eight models hour by hour up to 72 hours ahead.
// The slid radar is limited to one hour and 150 km: that is where it clearly beat a still
// picture on archived radar.
const STEP=10,AHEAD=60,REACH=150;
const LEAFLET='https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet';
let days=null,noDays=false,noRadar=false,cloud=null,frames=[],timer=null,radarAt=0,map=null,next=null,veil=null,waited=0;
const drawn=new Map(); // radar layers on the map, by frame path
const coarsePointer=matchMedia('(pointer:coarse)').matches;
const kmPerPx=z=>40075.017/(256*2**z)*Math.cos(LAT*Math.PI/180);
const slide=(min,z)=>[ahead2h.v.x,ahead2h.v.y].map(v=>v*NOW.KM*min/kmPerPx(z));
// The slider's steps, oldest first: {t, k} is radar frame k, {t, min} the newest frame slid
// min minutes on, {t, i} the models' hour i. `now` is the step of the newest radar frame.
let line=[],now=0,follow=true,nextKey=''; // follow: stay on the newest radar as time passes
const step=()=>line[+$('frame').value];

function loadLeaflet(){
  const add=(tag,props)=>new Promise((ok,no)=>{const e=Object.assign(document.createElement(tag),props,{crossOrigin:'anonymous',onload:ok,onerror:no});document.head.append(e)});
  return Promise.all([
    add('link',{rel:'stylesheet',integrity:'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=',href:LEAFLET+'.css'}),
    add('script',{integrity:'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=',src:LEAFLET+'.js'})]);
}
function radarLayer(f,pane='radar',Type=L.TileLayer){
  const l=new Type(`${f.host}${f.path}/512/{z}/{x}/{y}/2/1_1.png`,{tileSize:512,zoomOffset:-1,maxNativeZoom:8,opacity:0,pane});
  l.ready=false;l.on('loading',()=>{l.ready=false}).on('load',()=>{l.ready=true});
  return l.addTo(map);
}
// Greys out everything further than km from the village, where the prediction does not reach.
function veilShape(km){
  const ring=[...Array(72)].map((_,i)=>{const t=i*Math.PI/36;return[LAT+km/111.2*Math.cos(t),LON+km/(111.2*Math.cos(LAT*Math.PI/180))*Math.sin(t)]});
  return[[[-80,-179],[80,-179],[80,179],[-80,179]],ring];
}
function startMap(){
  $('map').replaceChildren();
  map=L.map('map',{center:[LAT,LON],zoom:7,minZoom:5,maxZoom:12,maxBounds:[[34,-20],[64,30]],zoomControl:false,dragging:!coarsePointer,scrollWheelZoom:false});
  L.control.zoom({position:'topright'}).addTo(map);
  map.attributionControl.setPrefix(false).addAttribution('© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, radar <a href="https://www.rainviewer.com/">RainViewer</a>');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png').addTo(map);
  for(const[p,z]of[['radar',300],['cloud',305],['next',310],['veil',320]]){const e=map.createPane(p);e.style.zIndex=z;e.style.pointerEvents='none'}
  L.marker([LAT,LON],{icon:L.divIcon({className:'pin',iconSize:[18,18]}),interactive:false,keyboard:false}).addTo(map);
  veil=L.polygon(veilShape(REACH),{pane:'veil',interactive:false,color:'#14232d',weight:2,fillColor:'#14232d',fillOpacity:.45});
  map.on('zoomanim',e=>place(e.zoom)).on('zoomend',()=>place());
  // Other times are fetched again when wanted, not on every move.
  map.on('movestart',()=>{if(!timer)trim()});
  cloud=L.svgOverlay(document.createElement('canvas'),RAINMAP.points(LAT,LON).bounds,{pane:'cloud'});
  build();
}
// Drop every radar layer except the one on show.
function trim(){
  const keep=frames[step()?.k]?.path;
  for(const[p,l]of drawn)if(p!==keep){l.remove();drawn.delete(p)}
}
const ensure=k=>{const f=frames[k];if(!drawn.has(f.path))drawn.set(f.path,radarLayer(f));return drawn.get(f.path)};
function place(z=map.getZoom()){
  if(!next)return;
  const[x,y]=slide(step()?.min??0,z);map.getPane('next').style.transform=`translate(${x}px,${y}px)`;
}
const tracked=()=>{const f=frames.at(-1);return f&&ahead2h&&ahead2h.time===f.time?ahead2h.v.match:0};
// Called when the radar, the tracked path or the models change.
function build(){
  const f=frames.at(-1),future=tracked()?AHEAD/STEP:0,was=step()?.t;
  const from=Math.max(f?f.time+future*STEP*60:0,Date.now()/1000);
  line=frames.map((q,k)=>({t:q.time,k}));now=Math.max(0,line.length-1);
  for(let n=1;n<=future;n++)line.push({t:f.time+n*STEP*60,min:n*STEP});
  if(days)days.time.forEach((t,i)=>{if(t>from&&t<=Date.now()/1000+RAINMAP.HOURS*3600)line.push({t,i})});
  $('frame').max=Math.max(0,line.length-1);
  // Same moment as before, or the newest radar if that is what was on show.
  let at=now;
  if(!follow&&was)line.forEach((q,k)=>{if(Math.abs(q.t-was)<Math.abs(line[at].t-was))at=k});
  $('frame').value=at;
  // Name each day at its midnight, leaving out any squashed against another label.
  const n=line.length;
  ticks(n?[[now,'Now'],...line.flatMap((q,k)=>q.i!==undefined&&k>now+15&&k<n-6&&local(new Date(q.t*1000)).slice(11)==='00:00'?[[k,new Date(q.t*1000+36e5).toLocaleDateString('en-GB',{timeZone:TZ,weekday:'short'})]]:[])]:[]);
  if(map){
    for(const[p,l]of drawn)if(!frames.some(q=>q.path===p)){l.remove();drawn.delete(p)}
    const key=future?f.path+ahead2h.v.x+ahead2h.v.y:'';
    if(key!==nextKey){next?.remove();next=null}
    if(key&&!next){
      // Also load the tiles upwind that will slide into view.
      const Slid=L.TileLayer.extend({_getTiledPixelBounds(c){
        const b=L.TileLayer.prototype._getTiledPixelBounds.call(this,c),[x,y]=slide(AHEAD,this._tileZoom);
        return L.bounds(b.min.subtract([Math.max(0,x),Math.max(0,y)]),b.max.subtract([Math.min(0,x),Math.min(0,y)]));
      }});
      next=radarLayer(f,'next',Slid);
    }
    nextKey=key;
  }
  show();
}
// Labels under the slider: [position, text].
function ticks(a){
  const max=Math.max(1,+$('frame').max);
  $('ends').replaceChildren(...a.map(([k,t])=>{const e=document.createElement('span'),x=k/max;e.textContent=t;e.style.left=100*x+'%';e.style.transform=`translateX(${-100*x}%)`;return e}));
}
const hourName=t=>{const d=new Date(t*1000);return d.toLocaleDateString('en-GB',{timeZone:TZ,weekday:'short'})+' '+local(d).slice(11)};
// How much of the rain in a predicted radar picture was right, on 465 archived ones: columns
// are how well the rain could be tracked (match), rows are 30 and 60 minutes ahead.
const TRACK=[.4,.6,.78,.9],RIGHT=[[.21,.56,.77,.87],[.18,.44,.71,.82]];
function radarSure(match,min){
  const m=Math.min(.9,Math.max(.4,match)),i=m<.6?0:m<.78?1:2,f=(m-TRACK[i])/(TRACK[i+1]-TRACK[i]);
  const[a,b]=RIGHT.map(r=>r[i]+(r[i+1]-r[i])*f);
  return a+(b-a)*Math.max(0,min-30)/30;
}
const level=c=>(c=Math.round(20*c)/20)>=.65?'high':c>=.45?'medium':'low';
const rainRight=c=>`about ${Math.round(20*c)*5}% of the rain shown is likely to be right`;
function sure(c,text){
  // The bar keeps its place for measured rain, so the buttons don't jump while playing.
  if(c===null){$('sure').className='';$('meter').style.width=0;$('suretext').textContent=text;return}
  $('sure').className=level(c);$('meter').style.width=Math.round(100*c)+'%';$('suretext').textContent=`${level(c)[0].toUpperCase()+level(c).slice(1)} confidence: ${text[0].toLowerCase()+text.slice(1)}`;
}
// Open-Meteo counts every point as a request, so this is fetched at most once an hour.
let fetching=null;
const loadDays=()=>days&&Date.now()-days.at<36e5?Promise.resolve():fetching??=fetchDays().finally(()=>{fetching=null});
async function fetchDays(){
  const g=RAINMAP.points(LAT,LON),q=i=>g.p.map(x=>x[i].toFixed(3)).join();
  const ask=v=>get(`https://api.open-meteo.com/v1/forecast?latitude=${q(0)}&longitude=${q(1)}&models=${RAIN}&hourly=${v}&forecast_hours=76&timeformat=unixtime`);
  // Without the weather codes the map still has rain and most drizzle, just no fog.
  const[json,codes]=await Promise.all([ask('precipitation'),ask('weather_code').catch(()=>null)]);
  days=RAINMAP.build(json,codes,RAIN);
  try{localStorage.setItem(DAYKEY,JSON.stringify(days))}catch{}
}
// The village at the models' hour i: every chance of 5% or more, in words.
function village(i,rain=true){
  const m=RAINMAP.MID,p=days.p[i][m],w=days.w[i][m],lead=Math.max(0,(days.time[i]-Date.now()/1000)/86400),flakes=w?Math.min(1,days.s[i][m]/w):0;
  const light=(1-p)*ODDS.damp(w,lead),a=[['drizzle',light*(1-flakes)],['light snow',light*flakes],['fog',days.f?ODDS.fog(days.f[i][m],lead):0]];
  if(rain)a.unshift(['rain',p]);
  return a.filter(x=>x[1]>=.05).map(([k,v])=>`${k} ${Math.min(95,near5(100*v))}%`).join(', ')||(rain?'over 95% chance of staying dry':'');
}
const hourOf=i=>({p:days.p[i],w:days.w[i],s:days.s[i],f:days.f?.[i]});
const extras=c=>[c.damp&&(c.snow?'light snow':'drizzle'),c.fog&&'fog'].filter(Boolean).join(' and ');
function drawModels(i,rain){
  if(map){RAINMAP.paint(cloud.getElement()??cloud._url,rain?days.p[i]:null,days.r[i],days.w[i],days.f?.[i]);cloud.addTo(map)}
}
// A model hour: rain chances and amounts on a grid, with drizzle and fog.
function showHour({t,i}){
  const c=RAINMAP.confidence(hourOf(i),(t-Date.now()/1000)/3600),name=hourName(t),x=c&&extras(c);
  sure(c?.c??null,!c?'':c.kind==='rain'?rainRight(c.c)+(x?`. Also ${x} in places`:'')
    :x?`${x[0].toUpperCase()+x.slice(1)} possible in places, with ${c.kind==='dry'?'little or no':'a slight chance of'} rain`
    :c.kind==='dry'?`Dry, with no sign of drizzle${days.f?' or fog':''}`:'Mostly dry, with a slight chance of rain in places');
  $('path').textContent=ok(days.p[i][RAINMAP.MID])?`At the village around ${name.slice(4)}: ${village(i)}.`:'';
  drawModels(i,true);
  return`${name} forecast`;
}
// The models' hour nearest to t, for drizzle and fog on the newest radar and the hour after it.
// -1 if they have neither anywhere on the map.
function hazeAt(t){
  const i=days?days.time.findIndex(x=>Math.abs(x-t)<=1800):-1;
  if(i<0||!ok(days.p[i][RAINMAP.MID]))return-1;
  const c=RAINMAP.confidence(hourOf(i));
  return c?.damp||c?.fog?i:-1;
}
// A radar picture, measured or slid ahead.
function showRadar({t,min}){
  const m=tracked(),c=min?radarSure(m,min):null,time=local(new Date(t*1000)).slice(11);
  const i=min||t===frames.at(-1)?.time?hazeAt(t):-1,here=i<0?'':village(i,false);
  sure(c,min?rainRight(c):i<0?'Measured by radar, which can miss drizzle and never shows fog':'Rain is measured by radar. Drizzle and fog are predicted, because radar misses them');
  if(i<0)cloud?.remove();else drawModels(i,false);
  const track=noDays&&!days?'The 3-day forecast couldn’t load. It will try again in a minute.'
    :!ahead2h?'':!m?'There’s no rain close enough to track at the moment.'
    :m<.5?'The rain nearby is thin or patchy, so its predicted path is a rough guess.':'';
  $('path').textContent=[here&&`At the village: ${here}.`,track].filter(Boolean).join(' ');
  return`${time} ${min?'predicted':'radar'}`;
}
let circle=0;
function show(){
  const s=step(),pred=!!s&&s.k===undefined,hour=s?.i!==undefined;
  let text=noRadar?'No radar':'';
  if(s)text=hour?showHour(s):showRadar(s);else sure(null,'');
  $('tag').textContent=text;$('frame').setAttribute('aria-valuetext',text);$('radar').classList.toggle('pred',pred);
  if(!map)return;
  const past=s?.k!==undefined?ensure(s.k):null;
  for(const l of drawn.values())l.setOpacity(l===past?.75:0);
  next?.setOpacity(s?.min?.8-.35*s.min/AHEAD:0);
  map.getPane('next').classList.toggle('glide',!!timer&&s?.min>STEP);place();
  if(!pred)return veil.remove();
  const km=hour?RAINMAP.REACH:REACH;
  if(km!==circle){circle=km;veil.setLatLngs(veilShape(km))}
  veil.addTo(map);
}
function stop(){clearTimeout(timer);timer=null;follow=+$('frame').value===now;$('play').textContent='Play'}
function play(){
  if(!map||!line.length)return;
  $('play').textContent='Pause';waited=0;
  const tick=()=>{
    const k=(+$('frame').value+1)%line.length,q=line[k];
    // Fetch the measured pictures shortly before the loop comes back round to them.
    if(k<=now||k>line.length-6)frames.forEach((_,j)=>ensure(j));
    const l=q.k!==undefined?ensure(q.k):q.min?next:null;
    // Give a slow connection time to fetch the picture.
    if(!l||l.ready||waited++>=8){waited=0;$('frame').value=k;follow=false;show()}
    timer=setTimeout(tick,q.i===undefined?600:400);
  };
  timer=setTimeout(tick,300);
}
async function radar(){
  try{
    const d=await get('https://api.rainviewer.com/public/weather-maps.json');
    const past=d.radar.past.map(f=>({...f,host:d.host})),use=()=>{frames=past;radarAt=Date.now();noRadar=false;build()};
    if(!frames.length)use();
    // On a refresh, swap the pictures and their predicted path together so the slider stays put.
    ahead2h=await NOW.forecast(LAT,LON,d.host,d.radar.past).catch(()=>ahead2h);
    use();if(last)render(last);
  }catch{noRadar=true;if(!line.length)show()}
}
async function models(){
  const was=days,failed=noDays;
  try{await loadDays();noDays=false}catch{noDays=true}
  if(days!==was||noDays!==failed)build();
}
$('frame').oninput=()=>{stop();show()};
$('play').onclick=()=>timer?stop():play();
$('home').onclick=()=>map?.setView([LAT,LON],7);
// Full screen is done in the page itself, because iPhones only allow the real thing for video.
function full(on){
  $('radar').classList.toggle('full',on);document.body.classList.toggle('locked',on);
  $('full').textContent=on?'Close':'Full screen';
  if(!map)return;
  map.invalidateSize();
  if(coarsePointer)map.dragging[on?'enable':'disable']();
  map.scrollWheelZoom[on?'enable':'disable']();
}
const isFull=()=>$('radar').classList.contains('full');
$('full').onclick=()=>{if(isFull())history.back();else{history.pushState({map:1},'');full(true)}};
addEventListener('popstate',()=>{if(isFull())full(false)}); // the phone's Back button closes the map
addEventListener('keydown',e=>{if(e.key==='Escape'&&isFull())history.back()});
function refresh(){
  if(document.hidden)return;
  if(!last||Date.now()-last.at>6e5)load();
  if(Date.now()-radarAt>3e5)radar();
  models();
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)return stop();
  if(last)render(last);
  refresh();
});
setInterval(refresh,6e4);
loadLeaflet().then(startMap).catch(()=>{document.querySelector('.wait').textContent='The map couldn’t load. Check your connection, then reopen this page.'});
try{last=JSON.parse(localStorage.getItem(KEY));if(last)render(last)}catch{last=null}
try{days=JSON.parse(localStorage.getItem(DAYKEY))}catch{}
load();radar();models();
// Phones keep a home-screen app open for days, so look for a new version whenever it comes
// back into view, and reload once when one has been installed.
if('serviceWorker'in navigator){
  const sw=navigator.serviceWorker;let had=!!sw.controller;
  sw.addEventListener('controllerchange',()=>{if(had)location.reload();had=true});
  sw.register('sw.js').then(r=>document.addEventListener('visibilitychange',()=>{if(!document.hidden)r.update().catch(()=>{})})).catch(()=>{});
}
