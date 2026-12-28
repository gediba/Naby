export type Point = {
  time: number; timestamp: string; elapsedHours: number; segment: number; target: number | null;
  actual: number; power: number; kWh: number;
};
export type Segment = { id: string; number: number | null; label: string; start: number; end: number; energy: number; durationHours: number; kind: 'program'|'cooling' };
type ProgramStep = { number:number; from:number; to:number; rate:number; minutes:number };
export type Firing = { program:ProgramStep[]; id: string; name: string; filename: string; controller: string; startedAt: string | null; endedAt: string | null; points: Point[]; segments: Segment[]; totalKWh: number; maxTemp: number; durationHours: number };
const toNum = (s?:string) => Number((s ?? '').replace(',','.'));
const parseDate = (str: string) => {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/.exec(str);
  if (!match) throw new Error(`ntvibe:date ${str}`);
  const [,d,m,y,h,min,s]= match;
  return new Date(+y,+m-1,+d,+h,+min,+s).getTime();
};
// Original SQLite summaries were computed at 9 kW. Keep this reference stable.
export const referenceKW=9;
export function atPower(f:Firing,ratedKW:number):Firing{
  if(ratedKW===referenceKW)return f;
  const ratio=ratedKW/referenceKW;
  return {...f,totalKWh:f.totalKWh*ratio,
    points:f.points.map(p=>({...p,kWh:p.kWh*ratio})),
    segments:f.segments.map(s=>({...s,energy:s.energy*ratio}))};
}
export function parseNtlog(content: string, filename: string, ratedKW=referenceKW, fallbackName='Degimas'): Firing {
  const lines=content.replace(/^\uFEFF/,'').split(/\r?\n/);
  let name=fallbackName; let id=filename.replace(/\.csv$/i,''); let controller='AC590';
  const program:ProgramStep[]=[];
  const points:Point[]=[];
  let first=0; let lastTime=0; let energy=0;
  for(const line of lines){
    const r=line.split(';');
    if(r[0]==='1' && r[1]==='Charge name') id=r[2]||id;
    if(r[0]==='3' && r[1]==='program number') name=r[3]?.trim()||name;
    if(r[0]==='4' && /^\d+$/.test(r[1]) && r.length>=7){
      const fields=r.slice(1,7);
      const [number,from,to,hours,minutes,rate]=fields.map(toNum);
      if(number>0 && fields.every(v=>v.trim() && Number.isFinite(toNum(v)))){
        program.push({number,from,to,rate,minutes:hours*60+minutes});
      }
    }
    if(r[0]==='82' && r[1]==='Controller') controller=r[2]||controller;
    if(r[0]!=='9') continue;
    if(r.length<8) continue;
    const time=parseDate(r[1]);
    if(!first) first=time;
    const segment=toNum(r[3]);
    const targetRaw=toNum(r[4]);
    const target=targetRaw===0 ? null : targetRaw;
    const actual=toNum(r[6]);
    const power=toNum(r[7]);
    if(!Number.isFinite(actual)||!Number.isFinite(power)) continue;
    const deltaHours=lastTime ? Math.max(0, Math.min((time-lastTime)/3600000,1)) : 0;
    // Data 4 is the controller's estimated output percentage, not metered watts.
    // Trapezoidal integration averages consecutive samples.
    if(points.length) energy+= ratedKW * (points[points.length-1].power + power)/200 * deltaHours;
    points.push({time,timestamp:r[1],elapsedHours:(time-first)/3600000,segment,target,actual,power,kWh:energy});
    lastTime=time;
  }
  if(points.length<2) throw new Error('ntvibe:points');
  const segments:Segment[]=[];
  let start=0;
  const key=(p:Point)=>p.target===null?'cooling':`segment-${p.segment}`;
  const add=(startIndex:number,endIndex:number)=>{
    const a=points[startIndex],b=points[endIndex];
    const kind=a.target===null?'cooling':'program';
    const num=kind==='cooling'?null:a.segment;
    segments.push({id:`${kind}-${num??'end'}-${startIndex}`,number:num,label:kind==='cooling'?'Aušimas':`S${num}`,start:a.time,end:b.time,energy:b.kWh-a.kWh,durationHours:(b.time-a.time)/3600000,kind});
  };
  for(let i=1;i<points.length;i++) if(key(points[i])!==key(points[i-1])){add(start,i-1);start=i;}
  add(start,points.length-1);
  const programStart = segments.find(s => s.kind === 'program')?.start;
  const last = segments[segments.length - 1];
  const programEnd = last.kind === 'cooling' ? last.start : last.end;
  const durationHours = programStart === undefined ? 0 : (programEnd - programStart) / 3600000;
  return {program,id,name,filename,controller,
    startedAt:points.find(p=>p.time===programStart)?.timestamp ?? null,
    endedAt:programStart!==undefined && last.kind==='cooling' ? points.find(p=>p.time===programEnd)?.timestamp ?? null : null,
    points,segments,totalKWh:energy,maxTemp:Math.max(...points.map(p=>p.actual)),durationHours};
}
