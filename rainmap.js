'use strict';
// Hour-by-hour rain map for the next 72 hours: eight models on a grid around the village,
// blended into a chance of rain and a typical rate for every point and hour.
// The only models whose weather codes can report fog. KNMI and DMI are close relatives, so two
// votes only make fog possible; three make it likely.
const FOGGY=['icon_seamless','gfs_seamless','ukmo_seamless','knmi_seamless','dmi_seamless'];
const TRACE=.03,DAMP=3; // mm in an hour that counts as a trace, and models needed to warn of drizzle
const isFog=c=>c===45||c===48,isSnow=c=>(c>=71&&c<=77)||c===85||c===86,isIce=c=>c===56||c===57||c===66||c===67;
const isWet=c=>(c>=51&&c<=67)||(c>=80&&c<=82)||isSnow(c);
// Which models can report thunder. The others never do.
const THUNDERY=['meteofrance_seamless','ecmwf_ifs025','icon_seamless','gfs_seamless','dmi_seamless'];
// A chance from n of `of` models agreeing, `lead` days ahead. The plain share would be too sure of
// itself, since models share their mistakes, so it is pulled towards how often such weather
// comes at all (base), and further for later days. A rule of thumb: not fitted to measurements.
const lean=(of,trust,base)=>(n,lead=0)=>{const t=trust*(1-.12*Math.min(3,lead));return(t*n/of+1.5*base)/(t+1.5)};
const ODDS={damp:lean(8,4,.08),fog:lean(FOGGY.length,3,.08),thunder:lean(THUNDERY.length,3,.02),ice:lean(8,4,.01),wind:lean(8,4,.02)};
const RAINMAP=(()=>{
  const N=13,REACH=300,HOURS=72;             // 13 x 13 points, 300 km each way
  const rad=Math.PI/180,merc=la=>Math.log(Math.tan(Math.PI/4+la*rad/2)),back=y=>(2*Math.atan(Math.exp(y))-Math.PI/2)/rad;
  // Chance of at least 0.2 mm in an hour. Fitted to a year of these models' past forecasts at
  // five weather stations up to 190 km from the village. Row: days ahead, 0 to 3. Columns:
  // constant, mean log rain, share of models over 0.1 / 0.3 / 1 mm, log rain an hour before, after.
  const W=[
    [-4.0862,1.2148,4.8654,.1672,-.1716,.7672,.5805],
    [-3.8074,-.1704,4.2856,-.2817,-.7391,2.2934,1.5544],
    [-3.698,-.772,3.6086,.0779,-.0957,1.3722,1.6888],
    [-3.6041,-1.0916,3.1814,.2308,-.2397,1.2927,2.5583]];
  const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
  function chance(hoursAhead,cur,prev,next){
    const g=a=>mean(a.map(Math.log1p)),s=t=>cur.filter(v=>v>=t).length/cur.length;
    const x=[1,g(cur),s(.1),s(.3),s(1),prev.length?g(prev):g(cur),next.length?g(next):g(cur)];
    const d=Math.min(3,Math.max(0,hoursAhead/24)),lo=Math.min(2,Math.floor(d)),f=d-lo;
    const z=w=>x.reduce((t,v,i)=>t+v*w[i],0);
    return 1/(1+Math.exp(-(z(W[lo])*(1-f)+z(W[lo+1])*f)));
  }
  // Points run west to east, then north to south, evenly spaced on the map itself.
  function points(lat,lon){
    const dy=REACH/111.2,dx=REACH/(111.2*Math.cos(lat*rad)),n=merc(lat+dy),s=merc(lat-dy),p=[];
    for(let i=0;i<N;i++)for(let j=0;j<N;j++)p.push([back(n+(s-n)*i/(N-1)),lon-dx+2*dx*j/(N-1)]);
    return{p,bounds:[[lat-dy,lon-dx],[lat+dy,lon+dx]]};
  }
  // json: Open-Meteo's answer, one entry per point; codes: the same for weather codes, or null.
  // Returns by hour: rain chances p and rates r, and how many models have drizzle or light snow
  // (w), snow (s) or fog (f) within two hours either way, about as long as a day card covers.
  // An hour with half a millimetre or more is rain, not drizzle.
  function build(json,codes,models,at=Date.now()){
    const time=json[0].hourly.time,T=time.length,p=Array.from({length:T},()=>new Array(N*N).fill(0)),r=p.map(a=>[...a]),w=p.map(a=>[...a]),s=p.map(a=>[...a]),f=p.map(a=>[...a]);
    json.forEach((q,k)=>{
      const by=time.map((_,i)=>models.map(m=>q.hourly['precipitation_'+m]?.[i]).filter(v=>v!==null&&v!==undefined));
      const start=Math.max(0,codes?.[k]?.hourly.time.indexOf(time[0])??0),code=(m,i)=>codes?.[k]?.hourly['weather_code_'+m]?.[i+start];
      for(const m of models){
        const mm=q.hourly['precipitation_'+m]??[],wet=time.map((_,i)=>!(mm[i]>=.5)&&(mm[i]>=TRACE||isWet(code(m,i)))),snow=time.map((_,i)=>isSnow(code(m,i))),fog=time.map((_,i)=>FOGGY.includes(m)&&isFog(code(m,i)));
        for(let i=0;i<T;i++){const near=a=>a.slice(Math.max(0,i-2),i+3).some(Boolean);if(near(wet))w[i][k]++;if(near(snow))s[i][k]++;if(near(fog))f[i][k]++}
      }
      for(let i=0;i<T;i++){
        if(by[i].length<4){p[i][k]=null;continue}
        p[i][k]=+chance((time[i]*1000-at)/36e5,by[i],by[i-1]??[],by[i+1]??[]).toFixed(3);
        const wet=by[i].filter(v=>v>=.1);
        r[i][k]=wet.length?+Math.expm1(mean(wet.map(Math.log1p))).toFixed(2):0;
      }
    });
    return{at,time,p,r,w,s,f:codes?f:null};
  }
  // Of the rain drawn at this hour, how much is likely to be right (0 to 1)? Where hardly any
  // is drawn (kind 'dry' or 'slight'), the chance of the drizzle and fog drawn, or, with
  // neither, how far the models back a dry map. That part is a rule of thumb, not fitted to measurements,
  // so it is held to 85%, and lower for later days: all the models can miss drizzle and fog.
  // Null without data. Only counts points inside the circle, the part that is drawn.
  const H=(N-1)/2;
  function confidence({p,w,s,f},hoursAhead=0){
    const ks=p.flatMap((v,k)=>v!==null&&Math.hypot(k%N-H,Math.floor(k/N)-H)<=H?[k]:[]),a=ks.map(k=>p[k]);
    if(!a.length)return null;
    const max=Math.max(...a),sum=a.reduce((s,v)=>s+v,0);
    const right=sum?a.reduce((s,v)=>s+v*v,0)/sum:0;
    // Places where rain already covers the drizzle don't count.
    const wet=ks.filter(k=>w[k]>=DAMP&&p[k]<.25),murk=f?ks.filter(k=>f[k]>=2):[],damp=wet.length>0,fog=murk.length>0;
    const snow=damp&&wet.reduce((t,k)=>t+2*s[k]-w[k],0)>=0;
    if(max>=.3&&right>=.2)return{kind:'rain',c:right,damp,fog,snow};
    const c=damp||fog?mean([...wet.map(k=>ODDS.damp(w[k],hoursAhead/24)),...murk.map(k=>ODDS.fog(f[k],hoursAhead/24))])
      :mean(ks.map(k=>Math.min(1-p[k],1-w[k]/8,f?1-f[k]/FOGGY.length:1)));
    return{kind:max<.15?'dry':'slight',damp,fog,snow,c:Math.min(c,.85-.05*Math.min(3,hoursAhead/24))};
  }
  const STOPS=[[.1,206,192,135],[.3,136,221,238],[.8,54,186,229],[2.5,0,91,142],[7,255,170,0],[20,193,0,0]];
  function colour(r){
    if(r<=STOPS[0][0])return STOPS[0].slice(1);
    for(let i=1;i<STOPS.length;i++)if(r<=STOPS[i][0]){
      const a=STOPS[i-1],b=STOPS[i],f=Math.log(r/a[0])/Math.log(b[0]/a[0]);return[1,2,3].map(c=>a[c]+(b[c]-a[c])*f);
    }
    return STOPS.at(-1).slice(1);
  }
  const cubic=t=>[-.5*t**3+t*t-.5*t,1.5*t**3-2.5*t*t+1,-1.5*t**3+2*t*t+.5*t,.5*t**3-.5*t*t];
  // Fainter means less likely. Fades out at the edge of the 300 km circle. Drizzle (from w) is
  // drawn where it is the likelier of the two, and fog (from f) as stripes over the top. p may be null: no rain.
  const FOG=[158,58,120],DRIZZLE=[150,118,40];
  function paint(canvas,p,r,w,f){
    const S=canvas.width=canvas.height=196,ctx=canvas.getContext('2d'),im=ctx.createImageData(S,S),c=v=>Math.min(N-1,Math.max(0,v));
    const lr=p?r.map(Math.log1p):null,ax=[...Array(S)].map((_,i)=>{const u=i/(S-1)*(N-1),b=Math.min(N-2,Math.floor(u));return[b,cubic(u-b)]});
    for(let y=0;y<S;y++)for(let x=0;x<S;x++){
      const d=Math.hypot(x/(S-1)-.5,y/(S-1)-.5)*2;if(d>1)continue;
      const[i,wy]=ax[y],[j,wx]=ax[x];let a=0,b=0,dz=0,fg=0;
      for(let m=0;m<4;m++)for(let n=0;n<4;n++){const k=c(i+m-1)*N+c(j+n-1),v=wy[m]*wx[n];if(p){a+=v*(p[k]??0);b+=v*lr[k]}dz+=v*w[k]/8;if(f)fg+=v*f[k]/FOGGY.length}
      const q=(y*S+x)*4,edge=Math.min(1,(1-d)*8),set=([R,G,B],A)=>{im.data[q]=R;im.data[q+1]=G;im.data[q+2]=B;im.data[q+3]=255*A*edge};
      const rain=a<.1?0:Math.min(.85,(a-.1)*1.05+.08),damp=dz<.31?0:Math.min(.5,.1+dz*.4);
      if(fg>=.3&&y%5<1)set(FOG,Math.min(.75,.25+fg*.5));
      else if(rain>=damp&&rain)set(colour(Math.expm1(Math.max(0,b))),rain);
      else if(damp)set(DRIZZLE,damp);
    }
    ctx.putImageData(im,0,0);
  }
  return{N,REACH,HOURS,MID:(N*N-1)/2,chance,points,build,confidence,paint};
})();
