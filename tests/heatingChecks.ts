import type {Heating} from '../src/heating.ts';
import type {Point} from '../src/ntlog.ts';

export function metrics(h:Heating){
  let high=0,sum=0,maxLag=0,maxTemp=-Infinity;
  const ms=h.parts.reduce((n,p)=>n+p.ms,0);
  const kWh=h.parts.reduce((n,p)=>n+p.kWh,0);
  for(const part of h.parts)part.samples.forEach((p,i)=>{
    const dt=(part.samples[i+1]?.time??(part.samples[0].time+part.ms))-p.time;
    const lag=Math.max(0,(p.target??p.actual)-p.actual);
    sum+=lag*dt;
    maxLag=Math.max(maxLag,lag);
    maxTemp=Math.max(maxTemp,p.actual);
    if(p.power>=95)high+=dt;
  });
  return {ms,kWh,high,maxLag,avgLag:sum/ms,maxTemp};
}

function crossing(points:Point[],value:number){
  if(points[0].actual>value)return null;
  if(points[0].actual===value)return points[0];
  const i=points.findIndex(p=>p.actual>=value);
  if(i<1)return null;
  const a=points[i-1],b=points[i];
  const ratio=(value-a.actual)/(b.actual-a.actual);
  return {time:a.time+ratio*(b.time-a.time),kWh:a.kWh+ratio*(b.kWh-a.kWh)};
}
export function interval(h:Heating,from:number,to:number){
  if(!(from<to))return null;
  // Never interpolate across a segment excluded from the comparison.
  let run:Point[]=[];
  let end=0;
  for(const part of h.parts){
    if(part.samples[0].time!==end)run=[];
    run=run.concat(part.samples);
    end=part.samples[0].time+part.ms;
    const a=crossing(run,from),b=crossing(run,to);
    if(a&&b)return {ms:b.time-a.time,kWh:b.kWh-a.kWh};
  }
  return null;
}
