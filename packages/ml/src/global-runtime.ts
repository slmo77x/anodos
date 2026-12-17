// On-device CatBoost inference. A null result always routes to the existing engine.
export type Snapshot={r:number;d:number;sends:number;n:number;wins:number;mean_d:number;
  recent_n:number;recent_wins:number;idle:number;drift:number};
export type State={bias:number;curvature:number};
type Tree=[number[],number[]];
export type Model={version:string;trees:Tree[]};
const clip=(x:number,a:number,b:number)=>Math.min(b,Math.max(a,x));
export function compile(model:Model){
  if(model.version!=='g1-cb24'||model.trees.length!==130)throw Error('Unsupported model');
  const trees=model.trees.map(([splits,values])=>{
    if(splits.length%2||splits.length>12||values.length!==2**(splits.length/2)||
      !values.every(v=>Number.isSafeInteger(v)&&Math.abs(v)<=1e7)||
      !splits.every((x,i)=>Number.isFinite(x)&&(i%2===1||Number.isInteger(x)&&x>=0&&x<13)))throw Error('Corrupt model');
    return [new Float32Array(splits),new Int32Array(values)] as const;
  });
  return function predict(a:Snapshot,state?:State){
    const d=a.d,r=a.r||1000,md=a.mean_d||r,sr=(a.wins+4)/(a.n+5);
    if(d<800||d>3500||a.r<0||a.wins>a.n||a.recent_wins>a.recent_n||a.n<0||a.sends<a.n||
       a.recent_n<0||a.recent_n>a.n||a.recent_wins<0||a.wins<0||a.idle<0||a.mean_d<0)return null;
    const x=new Float32Array([(d-r)/400,(d-1500)/500,(r-1500)/500,Number(a.r===0),
      Math.log1p(a.n)/4,(sr-.8)*5,((a.recent_wins+5*sr)/(a.recent_n+5)-sr)*5,a.drift/400,
      (md-1500)/500,(d-md)/400,Math.log1p(a.idle)/4,Math.log1p(a.recent_n)/3,Math.log1p(a.sends)/4]);
    if(!x.every(Number.isFinite)||!Number.isFinite(a.r+a.mean_d))return null;
    let sum=0;
    for(const [tests,leaves] of trees){
      let index=0;
      for(let i=0;i<tests.length;i+=2)if(x[tests[i]!]!>tests[i+1]!)index|=1<<(i/2);
      sum+=leaves[index]!;
    }
    const shift=state?clip(state.bias/(8+state.curvature),-.6,.6):0;
    return Number.isFinite(shift)?1/(1+Math.exp(-sum/1e6-shift)):null;
  };
}
