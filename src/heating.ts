import type {Firing} from './ntlog';

type Step=Firing['program'][number];
type StepKey=[number,number,number,number];
const stepKey=(s:Step):StepKey=>[s.from,s.to,s.rate,s.minutes];
const equalKeys=(a:StepKey,b:StepKey)=>a.every((v,i)=>v===b[i]);
export const sameStep=(a:Step,b:Step)=>equalKeys(stepKey(a),stepKey(b));

export function heating(f:Firing){
  const steps=f.program;
  if(!steps.length)return null;
  const start=f.points.findIndex(p=>p.target!==null);
  if(start<0)return null;
  let index=start;
  const parts=[];
  for(const step of steps){
    const segmentStart=index;
    const first=f.points[index];
    if(!first||first.target===null||first.segment!==step.number)return null;
    while(index<f.points.length&&f.points[index].segment===step.number&&f.points[index].target!==null)index++;
    const end=f.points[index]??f.points[index-1];
    if(end.time<=first.time)return null;
    parts.push({step,samples:f.points.slice(segmentStart,index),ms:end.time-first.time,kWh:end.kWh-first.kWh});
  }
  const key=JSON.stringify(steps.map(stepKey));
  const points=f.points.slice(start,index);
  return {key,points,firing:f,recording:f.points,parts,peak:Math.max(...steps.map(step=>step.to))};
}
export type Heating=NonNullable<ReturnType<typeof heating>>;

// Match each programmed step at most once, independently of its segment number.
export function matchSteps(left:string,right:string){
  const a:StepKey[]=JSON.parse(left),b:StepKey[]=JSON.parse(right);
  const pairs:[number,number][]=[];
  const used=new Set<number>();
  a.forEach((step,i)=>{
    const j=b.findIndex((other,k)=>!used.has(k)&&equalKeys(step,other));
    if(j>=0){used.add(j);pairs.push([i,j])}
  });
  return {pairs,target:Math.max(...b.map(step=>step[1])),count:pairs.length,total:Math.max(a.length,b.length)};
}

function section(h:Heating,indices:number[]){
  const parts=indices.map(i=>h.parts[i]);
  return {...h,parts,points:parts.flatMap(p=>p.samples),peak:Math.max(...parts.map(p=>p.step.to))};
}

export function commonHeating(a:Heating,b:Heating){
  const {pairs,count,total}=matchSteps(a.key,b.key);
  if(!count)return null;
  return {a:section(a,pairs.map(p=>p[0])),b:section(b,pairs.map(p=>p[1])),fullA:a.recording,fullB:b.recording,count,total};
}

// Both curves use the beginning of their first shared step as time zero.
export function sharedRanges(a:Heating,b:Heating){
  return a.parts.flatMap((part,i)=>{
    const other=b.parts[i];
    const startA=part.samples[0].time-a.points[0].time;
    const startB=other.samples[0].time-b.points[0].time;
    const start=Math.max(startA,startB);
    const end=Math.min(startA+part.ms,startB+other.ms);
    return end>start?[{start,end}]:[];
  });
}


export function align(a:Step[],b:Step[]){
  // Exact matches outweigh all partial matches. Pair changes only within the same phase.
  const weight=5*Math.min(a.length,b.length)+1;
  function score(x:Step,y:Step){
    if(sameStep(x,y))return weight;
    if(Math.sign(x.to-x.from)!==Math.sign(y.to-y.from))return 0;
    return 1+Number(x.from===y.from)+2*Number(x.to===y.to)+Number(x.rate===y.rate);
  }
  // Align common steps in program order even when a drying step shifts the numbering.
  const lengths=Array.from({length:a.length+1},()=>new Uint32Array(b.length+1));
  for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--){
    lengths[i][j]=Math.max(score(a[i],b[j])+lengths[i+1][j+1],lengths[i+1][j],lengths[i][j+1]);
  }
  const rows:{a?:Step;b?:Step}[]=[];
  let i=0,j=0;
  while(i<a.length||j<b.length){
    if(a[i]&&b[j]&&score(a[i],b[j])&&lengths[i][j]===score(a[i],b[j])+lengths[i+1][j+1])rows.push({a:a[i++],b:b[j++]});
    else if(!b[j]||(a[i]&&lengths[i+1][j]>=lengths[i][j+1]))rows.push({a:a[i++]});
    else rows.push({b:b[j++]});
  }
  return rows;
}
