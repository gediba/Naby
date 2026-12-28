import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {useVirtualizer} from '@tanstack/react-virtual';
import {useMessages} from './i18n';
import {tagStyle} from './tags';
import {timeFmt} from './format';
import type {Item,Library} from './library';

export function History({lib:l,total}:{lib:Library;total?:number}){
  const {detail:d}=useMessages();
  const [open,setOpen]=useState(false);
  const searchBox=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!open)return;
    function dismiss(e:Event){
      if(!searchBox.current?.contains(e.target as Node))setOpen(false);
    }
    document.addEventListener('pointerdown',dismiss);
    document.addEventListener('focusin',dismiss);
    return ()=>{
      document.removeEventListener('pointerdown',dismiss);
      document.removeEventListener('focusin',dismiss);
    };
  },[open]);
  const term=l.query.trim().toLowerCase();
  const shown=useMemo(()=>l.items.filter(i=>[i.name,i.date,i.comment?.replace(/\s+/g,' '),...i.tags].join(' ').toLowerCase().includes(term)&&l.filters.every(t=>i.tags.includes(t))),[l.items,term,l.filters]);
  return <aside className="library">
    <div className="lib-title">{total===undefined?d.history:d.pick} <small>{shown.length} / {total??l.items.length}</small></div>
    <div className="history-search" ref={searchBox} onKeyDown={e=>{
      if(open&&e.key==='Escape'){e.preventDefault();setOpen(false);trigger.current?.focus()}
    }}>
    <input type="search" aria-label={d.search} placeholder={d.placeholder} value={l.query} onChange={e=>l.search(e.target.value)}/>
    <button className="filter-icon" ref={trigger} title={d.filter} aria-label={d.filter+'. '+d.selected+': '+l.filters.length} aria-expanded={open} onClick={()=>setOpen(!open)}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg>
      {l.filters.length>0&&<b>{l.filters.length}</b>}
    </button>
    {open&&<div className="filter-menu" role="group" aria-label={d.tagFilter}>
    <strong>{d.filter}</strong>
    {!l.tags.length&&<p>{d.none}</p>}
    <div className="labels">{l.tags.map(t=><button key={t} style={tagStyle(l.colors,t)} aria-pressed={l.filters.includes(t)} onClick={()=>l.filter(l.filters.includes(t)?l.filters.filter(x=>x!==t):[...l.filters,t])}>{t}</button>)}</div>
    {l.filters.length>1&&<p>{d.all}</p>}
    <div className="labels">
      {l.filters.length>0&&<button onClick={()=>l.filter([])}>{d.clear}</button>}
      <button className="save" onClick={()=>{setOpen(false);trigger.current?.focus()}}>{d.close}</button>
    </div>
    </div>}
    </div>
    {!shown.length&&!l.busy&&<p>{l.items.length?d.noResults:total!==undefined?d.noCompatible:d.first}</p>}
    <Timeline lib={l} shown={shown} searchKey={JSON.stringify([term,l.filters])}/>
  </aside>
}

const yearHeight=38,monthHeight=32;
type Group={key:string;label:string;start:number;end:number;count:number};
type Year=Group;
type Row={key:string;height:number;item?:Item;year?:Year;month?:Group};

function timeline(items:Item[],closed:Set<string>,months:string[]){
  const rows:Row[]=[];
  let year:Year|undefined,month:Group|undefined;
  for(const item of items){
    const y=item.date.slice(0,4),m=item.date.slice(0,7);
    if(year?.key!==y){
      year={key:y,label:y,start:rows.length,end:rows.length,count:0};
      rows.push({key:y,height:yearHeight,year});
    }
    year.count++;
    if(closed.has(y))continue;
    if(month?.key!==m){
      month={key:m,label:months[Number(m.slice(5))-1],start:rows.length,end:rows.length,count:0};

      rows.push({key:m,height:monthHeight,year,month});
    }
    month.count++;
    if(!closed.has(m))rows.push({key:'f'+item.id,height:100,item,year,month});
    month.end=year.end=rows.length-1;
  }
  return rows;
}

function Timeline({lib:l,shown,searchKey}:{lib:Library;shown:Item[];searchKey:string}){
  const {detail:d,months,shortMonths,locale}=useMessages();
  const viewport=useRef<HTMLDivElement>(null);
  const [folded,setFolded]=useState(new Set<string>());
  const [filtered,setFiltered]=useState(new Set<string>());
  const searching=!!(l.query.trim()||l.filters.length);
  const closed=searching?filtered:folded;
  const rows=useMemo(()=>timeline(shown,closed,months),[shown,closed,months]);
  const list=useVirtualizer({
    count:rows.length,getScrollElement:()=>viewport.current,
    getItemKey:useCallback((index:number)=>rows[index].key,[rows]),
    estimateSize:index=>rows[index].height,overscan:5,scrollPaddingStart:yearHeight+monthHeight
  });
  useEffect(()=>{
    if(viewport.current?.closest('dialog'))return;
    function navigate(e:KeyboardEvent){
      if(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
      if(e.key!=='ArrowUp'&&e.key!=='ArrowDown')return;
      if(document.querySelector('dialog[open],form.rename,.filter-icon[aria-expanded=true]'))return;
      if(e.target instanceof HTMLElement&&(e.target.isContentEditable||e.target.closest('input,textarea,select,[role=slider]')))return;
      e.preventDefault();
      if(l.busy)return;
      const direction=e.key==='ArrowDown'?1:-1;
      let index=rows.findIndex(row=>row.item&&row.item.id===l.current?.id);
      if(index<0&&direction<0)index=rows.length;
      for(index+=direction;index>=0&&index<rows.length;index+=direction){
        const next=rows[index].item;
        if(!next)continue;
        list.scrollToIndex(index,{align:'auto'});
        if(e.target instanceof Element&&e.target.closest('.entry'))viewport.current?.focus({preventScroll:true});
        void l.select(next.id);
        break;
      }
    }
    window.addEventListener('keydown',navigate);
    return ()=>window.removeEventListener('keydown',navigate);
  },[l,rows,list]);
  useLayoutEffect(()=>{
    setFiltered(new Set());
    list.scrollToOffset(0);
  },[searchKey,list]);
  const visible=list.getVirtualItems();
  const total=list.getTotalSize();
  const measurements=list.measurementsCache;
  const years=new Set<Year>(), monthGroups=new Set<Group>();
  for(const v of visible){
    const {year,month}=rows[v.index];
    if(year)years.add(year);
    if(month)monthGroups.add(month);
  }
  function heading(group:Group,isYear:boolean){
    const top=measurements[group.start].start;
    const height=measurements[group.end].end-top;
    const expanded=!closed.has(group.key);
    function toggle(){
      const next=new Set(closed);
      if(expanded)next.add(group.key);else next.delete(group.key);
      if(viewport.current && viewport.current.scrollTop>top-(isYear?0:yearHeight)){
        viewport.current.scrollTop=Math.max(0,top-(isYear?0:yearHeight));
      }
      (searching?setFiltered:setFolded)(next);
    }
    return <div key={group.key} className={isYear?'period year':'period month'} style={{top,height}}>
      <button style={{top:isYear?0:yearHeight,height:isYear?yearHeight:monthHeight}} aria-expanded={expanded} onClick={toggle}>
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2"/></svg>
        {group.label}{isYear&&<small>{group.count}</small>}
      </button>
    </div>
  }
  return <div ref={viewport} className="timeline" aria-label={d.byDate} role="region" tabIndex={0}>
    <div style={{position:'relative',height:total}}>
      {[...years].map(y=>heading(y,true))}
      {[...monthGroups].map(m=>heading(m,false))}
      {visible.map(v=>{
        const i=rows[v.index].item;
        if(!i)return null;
        return <div key={v.key} ref={list.measureElement} data-index={v.index} className="history-row" style={{top:v.start}}>
          <button className="entry" key={i.id} data-new={l.profiles?.inbox?.fresh.has(i.id)||undefined} disabled={l.busy} aria-current={l.current?.id===i.id} onClick={()=>l.select(i.id)}>
      <time dateTime={i.date.slice(0,10)} title={i.date.slice(0,16)} aria-label={i.date.slice(0,10)}>
        {i.date.slice(8,10)}<span>{shortMonths[Number(i.date.slice(5,7))-1]}</span>
      </time>
      <span className="entry-body">
      <b>{i.comment?.trim()&&<span className="entry-comment" title={i.comment}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M4 3h16v13l-5 5H4zM15 21v-6h5M8 8h8M8 12h5"/></svg>
      </span>}{i.name}</b>{i.match&&<small>{d.target} {i.match.target} °C</small>}
      {i.match&&<span className="match-score" title={d.matchHint}>
        <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="7" stroke="#e0e6eb" fill="none" strokeWidth="4"/>
          <circle cx="10" cy="10" r="7" fill="none" strokeWidth="4" pathLength="100" strokeDasharray={100*i.match.count/i.match.total+' 100'} transform="rotate(-90 10 10)" stroke={'hsl('+(28+114*Math.max(0,(i.match.count/i.match.total-0.33)/0.67))+' 85% 40%)'}/>
        </svg>
        {d.matches} {i.match.count}/{i.match.total} · {Math.round(100*i.match.count/i.match.total)} %
      </span>}
      <span className="entry-metrics">
        <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0 M12 10v8"/></svg>{i.temp} °C</span>
        <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2 4 14h7l-1 8 10-12h-7z"/></svg>{i.energy.toLocaleString(locale,{maximumFractionDigits:1})} kWh</span>
        <span title={d.duration}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 6v6l4 2"/></svg>{timeFmt(i.hours)}</span>
      </span>
      {!!i.tags.length&&<span className="labels">{i.tags.map(t=><span key={t} style={tagStyle(l.colors,t,true)}>{t}</span>)}</span>}
      </span>
    </button>
        </div>
      })}
    </div>
  </div>
}
