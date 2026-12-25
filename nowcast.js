'use strict';
// Rain arrival from radar: read rain rates from the radar image, find how the rain has been
// moving over the last 40 minutes, then slide it along that path for the next hour.
const NOW=(()=>{
  const KM=2,HALF=112,N=2*HALF;          // 2 km grid, 224 km each way from the village
  const S=16,HW=40;                      // biggest shift (4 km cells in 30 min), half window
  const WET=.2;                          // mm per hour that counts as rain
  // RainViewer "Universal blue". Faint shades are told apart by opacity, the rest by colour.
  const FAINT={0x6e:6,0x78:7,0x82:8,0x8c:9,0x96:10,0xa0:11,0xaa:12,0xb4:13,0xbe:14};
  const SOLID='88ddee 6cd1eb 51c5e8 36bae5 1baee2 00a3e0 009ad5 0091ca 0088bf 007fb4 0077aa 0070a3 00699c 006295 005b8e 005588 005180 004e78 004a70 004768 ffee00 ffe000 ffd200 ffc500 ffb700 ffaa00 ff9f00 ff9500 ff8b00 ff8100 ff4400 f23600 e62800 d91b00 cd0d00 c10000 a80000 8f0000 760000 5d0000 ffaaff ff9fff ff95ff ff8bff ff81ff ff77ff'.split(' ');
  const DBZ=new Map(SOLID.map((c,i)=>[parseInt(c,16),15+i]));
  const rate=z=>(10**(z/10)/200)**(1/1.6);
  const pixel=(r,g,b,a)=>{
    if(a<100)return 0;
    const z=a<255?FAINT[a]:DBZ.get(r<<16|g<<8|b);
    return z===undefined?0:rate(z);
  };
  // RGBA pixels (width w, m km each, village at px,py) averaged onto the 2 km grid.
  function grid(px4,w,h,cx,cy,m){
    const sum=new Float32Array(N*N),n=new Uint16Array(N*N);
    for(let y=0;y<h;y++){
      const r=Math.floor((y+.5-cy)*m/KM+HALF);if(r<0||r>=N)continue;
      for(let x=0;x<w;x++){
        const c=Math.floor((x+.5-cx)*m/KM+HALF);if(c<0||c>=N)continue;
        const i=(y*w+x)*4,k=r*N+c;n[k]++;if(px4[i+3])sum[k]+=pixel(px4[i],px4[i+1],px4[i+2],px4[i+3]);
      }
    }
    return sum.map((v,k)=>n[k]?v/n[k]:0);
  }
  function coarse(g){
    const M=N/2,o=new Float32Array(M*M);
    for(let r=0;r<N;r++)for(let c=0;c<N;c++)o[(r>>1)*M+(c>>1)]+=Math.log1p(Math.min(g[r*N+c],20))/4;
    return o;
  }
  // pairs: [older, newer] coarse grids 30 minutes apart. Returns 2 km pixels per minute.
  function motion(pairs){
    const M=N/2,D=2*S+1,tot=new Float64Array(D*D),lo=M/2-HW,hi=M/2+HW;let used=0;
    for(const[old,nw]of pairs){
      const pts=[];let nn=0,wet=0;
      for(let r=lo;r<hi;r++)for(let c=lo;c<hi;c++){const v=nw[r*M+c];if(v){pts.push(r,c,v);nn+=v*v;if(v>.1)wet++}}
      if(wet<.004*(2*HW)**2)continue;
      used++;
      for(let i=-S;i<=S;i++)for(let j=-S;j<=S;j++){
        let no=0,oo=0;
        for(let k=0;k<pts.length;k+=3){const r=pts[k]-i,c=pts[k+1]-j;if(r>=0&&c>=0&&r<M&&c<M)no+=pts[k+2]*old[r*M+c]}
        for(let r=Math.max(0,lo-i);r<Math.min(M,hi-i);r++)for(let c=Math.max(0,lo-j);c<Math.min(M,hi-j);c++){const v=old[r*M+c];oo+=v*v}
        tot[(i+S)*D+j+S]+=no/(Math.sqrt(nn*oo)+1e-3);
      }
    }
    if(!used)return null;
    let b=0;for(let k=1;k<tot.length;k++)if(tot[k]>tot[b])b=k;
    const i=Math.floor(b/D),j=b%D;
    const sub=(q,a,z)=>{const d=a-2*tot[b]+z;return q>0&&q<2*S&&d<0?.5*(a-z)/d:0};
    const y=i-S+sub(i,tot[b-D],tot[b+D]),x=j-S+sub(j,tot[b-1],tot[b+1]);
    return{y:y*2/30,x:x*2/30,match:tot[b]/pairs.length};
  }
  // Share of wet grid squares within R squares of the point (row, col).
  function share(g,row,col,R){
    const r0=Math.round(row),c0=Math.round(col);let n=0,w=0,all=0;
    for(let y=-R;y<=R;y++)for(let x=-R;x<=R;x++)if(y*y+x*x<=R*R){
      all++;const r=r0+y,c=c0+x;if(r<0||c<0||r>=N||c>=N)continue;n++;if(g[r*N+c]>=WET)w++;
    }
    return n>all/2?w/n:null;
  }
  // Chance of rain at the centre, minutes from the newest frame. Fitted to 23 rainy days of
  // archived European radar in 2025 (five places around Limoges, 15 to 120 minutes ahead).
  const B=[-4.8833,1.663,-.2511,2.4332,3.75,.9312,-1.2232,.42,-1.4298,.5457];
  function chance(g,v,min){
    const at=R=>share(g,HALF-v.y*min,HALF-v.x*min,R),a=at(4),b=at(12);
    if(a===null||b===null)return null;
    const h=min/60,f=[a,b,Math.sqrt(a),Math.sqrt(b)],x=[1,...f,h,...f.map(q=>q*h)];
    return{p:1/(1+Math.exp(-x.reduce((s,q,i)=>s+q*B[i],0))),x};
  }
  // grids: the newest, then 10, 30 and 40 minutes older.
  function predict(grids){
    const c=grids.map(coarse),v=motion([[c[2],c[0]],[c[3],c[1]]])??{y:0,x:0,match:0};
    const steps=[];
    for(let m=15;m<=120;m+=15){const c=chance(grids[0],v,m);if(!c)break;steps.push([m,c.p,c.x])}
    // Echoes too weak to count as rain can still be drizzle: the average within 6 km.
    let faint=0,n=0;
    for(let y=-3;y<=3;y++)for(let x=-3;x<=3;x++)if(y*y+x*x<=9){faint+=grids[0][(HALF+y)*N+HALF+x];n++}
    return{wet:grids[0][HALF*N+HALF]>=WET,faint:faint/n>=.05,steps,v};
  }
  // Radar tiles at zoom 6, 512 px, unsmoothed: the exact colours are needed.
  async function fetchGrid(lat,lon,host,path){
    const Z=6,T=512,n=2**Z,r=lat*Math.PI/180,m=40075.017/(n*T)*Math.cos(r),half=(HALF+1)*KM/m;
    const x=(lon+180)/360*n*T,y=(1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*n*T;
    const x0=Math.floor(x-half),y0=Math.floor(y-half),w=Math.ceil(2*half);
    const cv=document.createElement('canvas');cv.width=cv.height=w;
    const ctx=cv.getContext('2d',{willReadFrequently:true}),jobs=[];
    for(let i=Math.floor(x0/T);i*T<x0+w;i++)for(let j=Math.floor(y0/T);j*T<y0+w;j++)jobs.push((async()=>{
      const res=await fetch(`${host}${path}/${T}/${Z}/${i}/${j}/2/0_0.png`);
      if(!res.ok)throw Error('radar '+res.status);
      ctx.drawImage(await createImageBitmap(await res.blob(),{colorSpaceConversion:'none'}),i*T-x0,j*T-y0);
    })());
    await Promise.all(jobs);
    return grid(ctx.getImageData(0,0,w,w).data,w,w,x-x0,y-y0,m);
  }
  // past: RainViewer's list of frames, oldest first. Uses frame k (default newest).
  async function forecast(lat,lon,host,past,k=past.length-1){
    const f=[0,1,3,4].map(b=>past[k-b]);
    if(f.some((q,i)=>!q||Math.abs(past[k].time-q.time-[0,600,1800,2400][i])>60))return null;
    return{time:past[k].time,...predict(await Promise.all(f.map(q=>fetchGrid(lat,lon,host,q.path))))};
  }
  return{KM,HALF,N,WET,coarse,motion,share,predict,fetchGrid,forecast};
})();
