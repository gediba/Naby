import {align,sameStep} from './heating';
import {useMessages} from './i18n';
import type {Firing,Segment} from './ntlog';

import {cost,timeFmt,formatMinutes} from './format';


function actuals(segments:Segment[],cents:number|null,locale='lt-LT'){
  if(!segments.length)return ['—','—'];
  const hours=segments.reduce((sum,s)=>sum+s.durationHours,0);
  const energy=segments.reduce((sum,s)=>sum+s.energy,0);
  return [timeFmt(hours),energy.toLocaleString(locale,{maximumFractionDigits:1})+' kWh'+cost(energy,cents,locale)];
}

type Props={firing:Firing;cents:number|null;caption?:string;onHighlight?:(segments:Segment[])=>void};
export function ProgramTable({firing,cents,caption,onHighlight}:Props){
  const {detail:d,locale}=useMessages();
  const hover=(segments:Segment[])=>onHighlight&&segments.length ? {
    className:'segment-preview',
    onMouseEnter:()=>onHighlight(segments),
    onMouseLeave:()=>onHighlight([])
  } : {};
  return <section className="program">
    <table aria-label={caption??d.program}>
      {caption&&<caption>{caption}</caption>}
      <thead><tr><th>{d.segment}</th><th>{d.ramp}</th><th>{d.planned}</th><th>{d.actual}</th><th>{d.used}</th></tr></thead>
      <tbody>{firing.program.map((step,index)=>{
        const segments=firing.segments.filter(s=>s.number===step.number);
        const a=actuals(segments,cents,locale);
        return <tr key={index} {...hover(segments)}>
          <th scope="row">Seg {step.number}</th>
          <td>{step.from===step.to ? d.hold+' ' : step.rate
            ? (step.from>step.to?'−':'')+Math.abs(step.rate)+'°C/hr'+(caption?' · '+step.from:'')+' → ' : ''}
            <strong>{step.to}°C</strong></td>
          <td>{step.minutes ? formatMinutes(step.minutes) : '—'}</td>
          {a.map((value,i)=><td key={i}>{value}</td>)}
        </tr>
      })}
      {firing.segments.filter(s=>s.kind==='program'&&!firing.program.some(step=>step.number===s.number)).map(s=>
        <tr key={s.id} {...hover([s])}><th scope="row">{s.label}</th><td>—</td><td>—</td>
          {actuals([s],cents,locale).map((value,i)=><td key={i}>{value}</td>)}
        </tr>)}
      </tbody>
    </table>
  </section>
}


type Step=Firing['program'][number];
export function Programs({a,b,cents}:{a:Firing;b:Firing;cents:number|null}){
  const {comparison:c,detail:d,locale}=useMessages();
  const values=(f:Firing,step?:Step)=>{
    if(!step)return '—';
    const [duration,energy]=actuals(f.segments.filter(s=>s.number===step.number),cents,locale);
    return <span className={cents===null?"step-values":"step-values priced"}><span>{duration}</span><span>{energy}</span></span>;
  };
  return <section className="program">
    <table aria-label={c.programs}>
      <thead><tr><th colSpan={2}>{d.segment}</th><th>{d.ramp}</th><th>{d.planned}</th><th className="value-a">{c.a}</th><th className="value-b">{c.b}</th></tr></thead>
      <tbody>{align(a.program,b.program).map(({a:x,b:y},index)=>{
        const step=x??y!;
        const label=x&&y&&x.number!==y.number?'A S'+x.number+' / B S'+y.number:'Seg '+step.number;
        const split=x&&y&&!sameStep(x,y);
        const shared=x&&y&&!split;
        const variants=split?[x!,y!]:[step];
        return variants.map((variant,k)=>{
          const side=shared?'':variant===x?'A:':'B:';
          const minutes=variant.minutes;
          return <tr data-side={side?side[0]:undefined} key={index+'-'+k} className={shared?undefined:split?'different-step step-variant':'different-step'}>
            {k===0&&<th rowSpan={variants.length}>{label}</th>}
            <td className="step-side">{side}</td>
            <td className="step-target">{variant.from===variant.to?d.hold+' ':
              (variant.from>variant.to?'−':'')+Math.abs(variant.rate)+'°C/hr · '+variant.from+' → '}<strong>{variant.to}°C</strong></td>
            <td>{minutes ? formatMinutes(minutes) : '—'}</td>
            <td>{values(a,side==='B:'?undefined:x)}</td>
            <td>{values(b,side==='A:'?undefined:y)}</td>
          </tr>;
        });
      })}</tbody>
    </table>
  </section>
}
