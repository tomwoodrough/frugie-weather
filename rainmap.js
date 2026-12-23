'use strict';
// Hour-by-hour rain map for the next 72 hours: eight models on a grid around the village,
// blended into a chance of rain and a typical rate for every point and hour.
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
  // json: Open-Meteo's answer, one entry per point. Returns chances and rates by hour.
  function build(json,models,at=Date.now()){
    const time=json[0].hourly.time,T=time.length,p=Array.from({length:T},()=>new Array(N*N).fill(0)),r=p.map(a=>[...a]);
    json.forEach((q,k)=>{
      const by=time.map((_,i)=>models.map(m=>q.hourly['precipitation_'+m]?.[i]).filter(v=>v!==null&&v!==undefined));
      for(let i=0;i<T;i++){
        if(by[i].length<4){p[i][k]=null;continue}
        p[i][k]=+chance((time[i]*1000-at)/36e5,by[i],by[i-1]??[],by[i+1]??[]).toFixed(3);
        const wet=by[i].filter(v=>v>=.1);
        r[i][k]=wet.length?+Math.expm1(mean(wet.map(Math.log1p))).toFixed(2):0;
      }
    });
    return{at,time,p,r};
  }
  // Of the rain drawn at this hour, how much is likely to be right (0 to 1)? Where hardly any
  // is drawn (kind 'dry' or 'slight'), how much of the map is likely to stay dry instead.
  // Null without data. Only counts points inside the circle, the part that is drawn.
  const H=(N-1)/2;
  function confidence(p){
    const a=p.filter((v,k)=>v!==null&&Math.hypot(k%N-H,Math.floor(k/N)-H)<=H);
    if(!a.length)return null;
    const max=Math.max(...a),sum=a.reduce((s,v)=>s+v,0);
    const right=sum?a.reduce((s,v)=>s+v*v,0)/sum:0;
    return max<.3||right<.2?{kind:max<.15?'dry':'slight',c:1-sum/a.length}:{kind:'rain',c:right};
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
  // Fainter means less likely. Fades out at the edge of the 300 km circle.
  function paint(canvas,p,r){
    const S=canvas.width=canvas.height=196,ctx=canvas.getContext('2d'),im=ctx.createImageData(S,S),c=v=>Math.min(N-1,Math.max(0,v));
    const lr=r.map(Math.log1p),ax=[...Array(S)].map((_,i)=>{const u=i/(S-1)*(N-1),b=Math.min(N-2,Math.floor(u));return[b,cubic(u-b)]});
    for(let y=0;y<S;y++)for(let x=0;x<S;x++){
      const d=Math.hypot(x/(S-1)-.5,y/(S-1)-.5)*2;if(d>1)continue;
      const[i,wy]=ax[y],[j,wx]=ax[x];let a=0,b=0;
      for(let m=0;m<4;m++)for(let n=0;n<4;n++){const k=c(i+m-1)*N+c(j+n-1),w=wy[m]*wx[n];a+=w*(p[k]??0);b+=w*lr[k]}
      if(a<.1)continue;
      const q=(y*S+x)*4,[R,G,B]=colour(Math.expm1(Math.max(0,b)));
      im.data[q]=R;im.data[q+1]=G;im.data[q+2]=B;im.data[q+3]=255*Math.min(.85,(a-.1)*1.05+.08)*Math.min(1,(1-d)*8);
    }
    ctx.putImageData(im,0,0);
  }
  return{N,REACH,HOURS,MID:(N*N-1)/2,chance,points,build,confidence,paint};
})();
