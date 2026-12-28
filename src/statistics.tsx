import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import {shade,tagStyle} from './tags';
import {type Item,type Library} from './library';
import {cost,timeFmt,money} from './format';

import {useMessages} from './i18n';

const energy=(items:Item[])=>items.reduce((sum,i)=>sum+i.energy,0);
const pad=(n:number)=>String(n).padStart(2,'0');
const dayKey=(i:Item)=>i.date.slice(0,10);

function groupBy(items:Item[],key:(item:Item)=>string){
  const groups=new Map<string,Item[]>();
  for(const item of items){
    const id=key(item);
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id)!.push(item);
  }
  return groups;
}
function fill(colors:string[]){
  if(colors.length===1)return colors[0];
  return 'linear-gradient(135deg,'+colors.map((c,i)=>c+' '+100*i/colors.length+'% '+100*(i+1)/colors.length+'%').join(',')+')';
}
const quarterOf=(date:string)=>Math.floor((Number(date.slice(5,7))-1)/3);
function calendar(year:string,quarter:number){
  return Array.from({length:3},(_,i)=>{
    const month=quarter*3+i;
    const offset=(new Date(Date.UTC(+year,month,1)).getUTCDay()+6)%7;
    const length=new Date(Date.UTC(+year,month+1,0)).getUTCDate();
    return {month,dates:Array.from({length},(_,index)=>({
      day:index+1,key:year+'-'+pad(month+1)+'-'+pad(index+1),column:(offset+index)%7+1
    }))};
  });
}

export function Statistics({lib,close,visible,onDetail}:{lib:Library;close:()=>void;visible:boolean;onDetail:()=>void}){
  const {statistics:s,detail,months,shortMonths,locale}=useMessages();
  const amount=useMemo(()=>new Intl.NumberFormat(locale,{minimumFractionDigits:1,maximumFractionDigits:1}),[locale]);
  const kWh=(n:number)=>amount.format(n)+' kWh';
  const dialog=useRef<HTMLDialogElement>(null);
  const position=useRef(0);
  useLayoutEffect(()=>{
    if(!visible)return;
    const node=dialog.current!;
    node.showModal();
    node.scrollTop=position.current;
    return ()=>{
      position.current=node.scrollTop;
      node.close();
    };
  },[visible]);
  const years=[...new Set(lib.items.map(i=>i.date.slice(0,4)))];
  const initial=years[0]??String(new Date().getFullYear());
  const [year,setYear]=useState(initial);
  const [chosenQuarter,setQuarter]=useState<number|null>(null);
  const [from,setFrom]=useState(initial+'-01-01');
  const [to,setTo]=useState(initial+'-12-31');
  const [tags,setTags]=useState<string[]>([]);
  const [selected,pick]=useState('');
  const [mode,setMode]=useState<'count'|'energy'>('count');
  const {cents}=lib;
  const items=useMemo(()=>lib.items.filter(i=>dayKey(i)>=from&&dayKey(i)<=to&&
    (!tags.length||tags.some(t=>i.tags.includes(t)))),[lib.items,from,to,tags]);
  const byDay=useMemo(()=>groupBy(items,dayKey),[items]);
  const byMonth=useMemo(()=>groupBy(items,i=>i.date.slice(0,7)),[items]);
  const typeNames=(i:Item)=>i.tags.filter(t=>lib.typeTags.includes(t)).sort();
  const types=groupBy(items,i=>JSON.stringify(typeNames(i)));
  function dayColors(entries:Item[]){
    const colors=new Set<string>();
    for(const entry of entries){
      const names=typeNames(entry);
      if(!names.length)colors.add('#8797aa');
      for(const name of names)colors.add(shade(lib.colors,name));
    }
    return fill([...colors]);
  }
  const total=energy(items);
  const latest=items.find(i=>i.date.startsWith(year+'-'));
  const quarter=chosenQuarter??(latest?quarterOf(latest.date):to.startsWith(year+'-')?quarterOf(to):0);
  const dates=useMemo(()=>calendar(year,quarter),[year,quarter]);
  function showYear(y:string){setYear(y);setQuarter(null);pick('')}
  const monthly=months.map((label,i)=>{
    const records=byMonth.get(year+'-'+pad(i+1))??[];
    return {label,count:records.length,energy:energy(records)};
  });
  const max=Math.max(0,...monthly.map(m=>m[mode]))||1;
  const firstYear=from.slice(0,4),lastYear=to.slice(0,4);
  const valid=!!from&&!!to&&from<=to;
  const dayItems=byDay.get(selected)??[];
  function period(start:string,end:string,focus:string){
    setFrom(start);setTo(end);pick('');
    if(focus)showYear(focus);
  }
  function chooseYear(y:string){
    if(y==='all')period(years.at(-1)!+'-01-01',initial+'-12-31',initial);
    else period(y+'-01-01',y+'-12-31',y);
  }
  const fullYear=from===year+'-01-01'&&to===year+'-12-31';
  const unit=(amount:number)=>kWh(amount)+cost(amount,cents,locale);
  return <dialog ref={dialog} aria-label={s.label} className="statistics" onCancel={e=>{e.preventDefault();close()}}>
    <div className="stats-body">
      <div className="stats-heading"><h1>{s.title}</h1>
        <button className="toggle" onClick={close}>✕ {detail.close}</button></div>
      {!lib.items.length?<section className="panel">{s.empty}</section>:<>
      <section className="stats-filters">
        <select aria-label={s.period} value={fullYear?year:from===years.at(-1)+'-01-01'&&to===initial+'-12-31'?'all':'custom'} onChange={e=>chooseYear(e.target.value)}>
          {years.map(y=><option key={y} value={y}>{s.year.replace('{year}',y)}</option>)}
          <option value="all">{s.all}</option><option value="custom" disabled>{s.custom}</option>
        </select>
        <label>{s.from} <input type="date" min="1000-01-01" max="9999-12-31" value={from} onChange={e=>period(e.target.value,to,e.target.value.slice(0,4))}/></label>
        <label>{s.to} <input type="date" min="1000-01-01" max="9999-12-31" value={to} onChange={e=>period(from,e.target.value,e.target.value.slice(0,4))}/></label>
        <button className="clear" onClick={()=>{chooseYear(initial);setTags([])}}>{s.reset}</button>
      </section>
      {!!lib.tags.length&&<div className="labels stats-tags">{lib.tags.map(t=><button key={t} style={tagStyle(lib.colors,t)} aria-pressed={tags.includes(t)} onClick={()=>{
        pick('');setQuarter(null);setTags(tags.includes(t)?tags.filter(v=>v!==t):[...tags,t]);
      }}>{t}</button>)}{tags.length>1&&<small>{s.any}</small>}</div>}
      {!valid?<p role="alert">{s.invalid}</p>:<>
      <section className="stats-totals panel">
        <div>{s.firings}<strong>{items.length}</strong></div>
        <div>{s.runtime}<strong>{timeFmt(items.reduce((sum,i)=>sum+i.hours,0))}</strong><small>{s.cooling}</small></div>
        <div>{s.energy}<strong>{kWh(total)}</strong>{cents!==null&&<small>{cost(total,cents,locale)}</small>}</div>
        <div>{s.average}<strong>{items.length?kWh(total/items.length):'—'}</strong>{cents!==null&&!!items.length&&<small>{cost(total/items.length,cents,locale)}</small>}</div>
        {cents!==null&&<div>{s.cost}<strong>{money(total,cents,locale)}</strong><small>{cents.toLocaleString(locale,{maximumFractionDigits:2})} {s.rate}</small></div>}
      </section>
      {!items.length&&<p role="status">{s.none}</p>}
      <section className="panel">
        <div className="stats-heading"><h2>{s.calendar}</h2>
          <div className="year-nav">
            <div className="quarter-nav" role="group" aria-label={s.quarter}>
              {['I','II','III','IV'].map((q,i)=><button key={q} aria-pressed={quarter===i}
                disabled={year+'-'+pad(i*3+3)<from.slice(0,7)||year+'-'+pad(i*3+1)>to.slice(0,7)}
                onClick={()=>{setQuarter(i);pick('')}}>{q}</button>)}
            </div>
            <button aria-label={s.previous} disabled={year<=firstYear} onClick={()=>showYear(String(+year-1))}>‹</button>
            <strong>{year}</strong><button aria-label={s.next} disabled={year>=lastYear} onClick={()=>showYear(String(+year+1))}>›</button></div>
        </div>
        <div className="quarter-calendar">
          {dates.map(({month,dates})=><div key={month} className="calendar-month">
            <h3>{months[month]}</h3>
            <div className="calendar">
              {s.days.map(d=><span key={d}>{d}</span>)}
              {dates.map(d=>{
                const entries=byDay.get(d.key);
                const style={gridColumn:d.column};
                if(!entries)return <i key={d.key} style={style} className={d.key<from||d.key>to?'outside':''} title={d.key}>{d.day}</i>;
                const title=d.key+' · '+s.count.replace('{count}',String(entries.length))+' · '+entries.map(i=>i.name).join(', ')+' · '+unit(energy(entries));
                return <button key={d.key} aria-label={title} title={title} aria-pressed={selected===d.key}
                  style={{...style,background:dayColors(entries)}} onClick={()=>pick(selected===d.key?'':d.key)}>
                  {d.day}{entries.length>1&&<sup>{entries.length}</sup>}
                </button>;
              })}
            </div>
          </div>)}
        </div>
        <div className="stats-key">{[...types].map(([key,entries])=><span key={key}><i style={{background:dayColors(entries)}}/>{JSON.parse(key).join(' + ')||s.untyped}</span>)}</div>
        {dayItems.length>0?<div className="day-list">
          {dayItems.map(i=><button className="day-entry" key={i.id} onClick={()=>{lib.reset();void lib.select(i.id);onDetail()}}>
            <time dateTime={selected} aria-label={selected}>{selected.slice(8)}<span>{shortMonths[Number(selected.slice(5,7))-1]}</span></time>
            <span className="day-name"><b>{i.name}</b>
              {!!i.tags.length&&<span className="labels">{i.tags.map(tag=><span key={tag} style={tagStyle(lib.colors,tag,true)}>{tag}</span>)}</span>}
            </span>
            <span className="day-values">
              <span title={detail.start}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4v16M6 5l13 5-13 5"/></svg>{i.date.slice(11,16).replace(/^0/,'')}</span>
              <span title={detail.max}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0M12 10v8"/></svg>{i.temp} °C</span>
              <span title={detail.duration}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 6v6l4 2"/></svg>{timeFmt(i.hours)}</span>
              <span title={detail.energy}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2 4 14h7l-1 8 10-12h-7z"/></svg>{unit(i.energy)}</span>
            </span>
            <span className="day-note" data-empty={!i.comment?.trim()||undefined} aria-label={i.comment?.trim()?detail.commentTitle:undefined} aria-hidden={!i.comment?.trim()}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h16v13l-5 5H4z M15 21v-5h5M8 8h8M8 12h5"/></svg>
              {!!i.comment?.trim()&&<span role="tooltip">{i.comment}</span>}
            </span>
          </button>)}
        </div>:<p>{s.hint}</p>}
      </section>
      <div className="stats-bottom">
        <section className="panel">
          <div className="stats-heading"><h2>{s.monthly.replace('{year}',year)}</h2>
            <div className="labels"><button aria-pressed={mode==='count'} onClick={()=>setMode('count')}>{s.firings}</button><button aria-pressed={mode==='energy'} onClick={()=>setMode('energy')}>kWh</button></div>
          </div>
          <div className="month-bars">{monthly.map((m,i)=><div key={m.label} title={m.label+' · '+m.count+' · '+unit(m.energy)}>
            <div style={{height:100*m[mode]/max+'%'}}><b>{m[mode]>0?(mode==='energy'?amount.format(m.energy):m.count):''}</b></div><span>{shortMonths[i]}</span>
          </div>)}</div>
        </section>
        <section className="panel"><h2>{s.byType}</h2>
          <table><thead><tr><th>{s.type}</th><th>{s.firings}</th><th>kWh</th>{cents!==null&&<th>{s.expenses}</th>}</tr></thead>
          <tbody>{[...types].sort((a,b)=>energy(b[1])-energy(a[1])).map(([key,entries])=>
            <tr key={key}><th><i style={{background:dayColors(entries)}}/>{JSON.parse(key).join(' + ')||s.untyped}</th><td>{entries.length}</td><td>{amount.format(energy(entries))}</td>
            {cents!==null&&<td>{money(energy(entries),cents,locale)}</td>}</tr>)}</tbody></table>
        </section>
      </div>
      {cents!==null&&<p>{s.estimate}</p>}
      </>}
      </>}
    </div>
  </dialog>;
}
