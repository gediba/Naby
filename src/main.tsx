import {LanguageContext,messages,useMessages,type Language} from './i18n';
import {invoke} from '@tauri-apps/api/core';
import {useKilns,type Kilns} from './kilns';
import {ImportDialog,InboxResult} from './inbox';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {createRoot} from 'react-dom/client';
import * as echarts from 'echarts';
import type {EChartsOption} from 'echarts';
import {type Firing, type Point} from './ntlog';
import './style.css';
import logo from './naby.svg';
import {Statistics} from './statistics';
import {Compare} from './compare';
import {cost,timeFmt} from './format';
import {desktop,useLibrary} from './library';
import {exportCurve} from './exportCurve';
import {Restore} from './restore';
import {Settings} from './preferences';
import {History} from './history';
import {CommentField,DeleteFiring,DeletionResult,FiringTitle,Editor} from './firingEditor';
const format = (locale:string)=>(v:number, digits=1)=>new Intl.NumberFormat(locale,{maximumFractionDigits:digits}).format(v);
import {ProgramTable} from './program';
function DayBadge({date}:{date:string}){
  const {shortMonths}=useMessages();
  return <time className="day-badge" dateTime={date.slice(0,10)}><b>{date.slice(8,10)}</b>{shortMonths[Number(date.slice(5,7))-1]}</time>
}
function MetricLabel({path,children}:{path:string;children:string}){
  return <><svg viewBox="0 0 24 24" aria-hidden="true"><path d={path}/></svg><small>{children}</small></>
}
const dateFmt=(time:number|string)=>{
  if(typeof time==='string') return time.slice(0,16).replace(' 0',' ').replace(/^(\d{2})\.(\d{2})\.(\d{4})/, '$3-$2-$1');
  return new Date(time).toLocaleString('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).replace(' 0',' ');
};
const findSegment=(f:Firing,t:number)=>f.segments.find(s=>t>=s.start&&t<=s.end)??f.segments.find(s=>s.start<=t&&s.end>=t-10000);

const powerAxisInset=65;
type SegmentPreview=React.MutableRefObject<((segments:Firing['segments'])=>void)|null>;
function Graph({title,comment,firing,cents,preview}:{title:string;comment?:string;firing:Firing;cents:number|null;preview:SegmentPreview}){
  const {graph:t,locale,app,detail:d}=useMessages();
  const [exporting,setExporting]=useState(false);
  const [result,setResult]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  async function saveChart(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    const settings=new FormData(e.currentTarget);
    dialog.current?.close();
    setExporting(true);setResult('');
    try{
      const ok=await exportCurve(el.current!,title,settings.has('dates')?dateFmt(firing.startedAt??firing.points[0].timestamp):null,
        settings.has('comment')?comment:undefined,app.png);
      if(ok)setResult(app.saved);
    }catch(error){console.error(error);setResult(app.failed)}
    finally{setExporting(false)}
  }
  const el=useRef<HTMLDivElement>(null);
  const [hidden,setHidden]=useState<string[]>([]);
  function toggle(name:string){
    const chart=el.current&&echarts.getInstanceByDom(el.current);
    if(!chart)return;
    chart.dispatchAction({type:'legendToggleSelect',name});
    setHidden(prev=>prev.includes(name)?prev.filter(n=>n!==name):[...prev,name]);
  }
  const options=useMemo<EChartsOption>(()=>{
    const fmt=format(locale);
    const data=firing.points;
    const boundaries = firing.segments.slice(1).map(s=>({xAxis:s.start}));
    const pointsToSeries=(pick:(p:Point)=>number|null)=>data.map(p=>[p.time,pick(p)]);
    return {
      backgroundColor:'transparent',animation:false,
      grid:{left:64,right:powerAxisInset,top:52,bottom:67,containLabel:false},
      legend:{show:false,data:[t.actual,t.setpoint,t.power]},
      tooltip:{trigger:'axis',confine:true,axisPointer:{type:'cross',crossStyle:{color:'#829995',type:'dashed'},label:{backgroundColor:'#203533'}},
        backgroundColor:'#192d2b',borderColor:'#304d49',borderWidth:1,padding:[13,16],textStyle:{color:'#f4f9f8'},
        formatter:(params:unknown)=>{
          const items=params as Array<{dataIndex:number}>;
          const point=data[items?.[0]?.dataIndex]; if(!point) return '';
          const segment=findSegment(firing,point.time);
          const delta=point.target==null?null:point.actual-point.target;
          const deviation=delta===null?'':` <span class="tip-delta">(${delta<0?'−':delta>0?'+':''}${fmt(Math.abs(delta))} °C)</span>`;
          const label=segment?.kind==='cooling'?t.cooling:segment?.label??'–';
          return `<div class="graph-tip"><div class="tip-header"><b>${echarts.format.encodeHTML(label)}</b><span>${echarts.format.encodeHTML(dateFmt(point.timestamp))}</span></div>`+
            `<div class="tipline"><span class="tip-actual">${t.actual}</span><strong>${fmt(point.actual)} °C${deviation}</strong></div>`+
            `<div class="tipline"><span class="tip-power">${t.power}</span><strong>${fmt(point.power,0)} %</strong></div>`+
            `<div class="tipline"><span>${t.elapsed}</span><strong>${timeFmt(point.elapsedHours)}</strong></div>`+
            `<div class="tipline"><span>${t.energy}</span><strong>${fmt(point.kWh,2)} kWh${cost(point.kWh,cents,locale)}</strong></div></div>`;
        }},
      xAxis:{type:'time',axisPointer:{label:{formatter:({value}:{value:unknown})=>dateFmt(Number(value))}},min:data[0].time,max:data[data.length-1].time,axisLabel:{fontSize:13,color:'#4b6864',formatter:(v:number)=>new Date(v).toLocaleTimeString(locale,{hourCycle:'h23',hour:'2-digit',minute:'2-digit'}).replace(/^0/,''),hideOverlap:true},axisTick:{show:false},axisLine:{lineStyle:{color:'#dbe7e2'}},splitLine:{show:false}},
      yAxis:[{type:'value',min:0,max:Math.ceil(firing.maxTemp/100)*100+50,name:'°C',nameTextStyle:{fontSize:14,color:'#607d78',padding:[0,0,0,-38]},axisLabel:{fontSize:13,color:'#4b6864'},axisLine:{show:false},axisTick:{show:false},splitLine:{lineStyle:{color:'#e9f0ee'}}},
        {type:'value',min:0,max:100,name:'%',nameTextStyle:{fontSize:14,color:'#607d78',padding:[0,-36,0,0]},axisLabel:{fontSize:13,color:'#4b6864'},splitLine:{show:false}}],
      dataZoom:[{type:'inside',filterMode:'none',zoomOnMouseWheel:'ctrl',moveOnMouseWheel:false},{type:'slider',bottom:18,height:15,borderColor:'transparent',backgroundColor:'#e8f1ee',fillerColor:'rgba(22,125,120,.14)',handleStyle:{color:'#438680'},showDetail:false,brushSelect:false}],
      series:[
        {id:'segment-preview',type:'line',silent:true,data:[],tooltip:{show:false},
          markArea:{silent:true,label:{show:false},itemStyle:{color:'rgba(22,125,120,.13)'},data:[]}},
        {name:t.power,type:'line',cursor:'default',emphasis:{disabled:true},yAxisIndex:1,data:pointsToSeries(p=>p.power),showSymbol:false,smooth:false,lineStyle:{width:1,color:'#93c8bc',opacity:.28},areaStyle:{color:'#cfe9e3',opacity:.5},z:1,silent:false},
        {name:t.setpoint,type:'line',cursor:'default',emphasis:{disabled:true},data:pointsToSeries(p=>p.target),showSymbol:false,connectNulls:false,lineStyle:{color:'#c48c58',width:2,type:'dashed'},z:4},
        {name:t.actual,type:'line',cursor:'default',emphasis:{disabled:true},data:pointsToSeries(p=>p.actual),showSymbol:false,lineStyle:{color:'#167d78',width:3},z:5,
        markLine:{symbol:['none','none'],silent:true,animation:false,label:{show:false},lineStyle:{type:'dashed',width:1,color:'#aecbc6'},data:boundaries}},
      ]
    };
  },[firing,cents,t,locale]);
  useEffect(()=>{
    if(!el.current) return;
    const chart=echarts.init(el.current,undefined,{renderer:'canvas'});chart.setOption(options);setHidden([]);
    const resize=new ResizeObserver(()=>chart.resize());resize.observe(el.current);
    preview.current=segments=>chart.setOption({series:[{id:'segment-preview',markArea:{
      data:segments.map(s=>[{xAxis:s.start},{xAxis:s.end}])
    }}]});
    return ()=>{preview.current=null;resize.disconnect();chart.dispose()};
  },[options,firing,preview]);
  return <><div className="panel-title">
    <div><h2>{t.title}</h2><p>{t.subtitle}</p></div>
    <div className="curve-legend" style={{marginRight:powerAxisInset}} role="group" aria-label={t.legend}>
      {[t.actual,t.setpoint,t.power].map(name=><button key={name} type="button" aria-pressed={!hidden.includes(name)} onClick={()=>toggle(name)}>{name}</button>)}
    </div>
  </div><div className="graph" ref={el}/><div className="graph-foot" style={{paddingRight:powerAxisInset}}><span>{t.hover}</span><span>{t.zoom}</span>
    <div role="status">{result} <button type="button" className="export-png" disabled={exporting} onClick={()=>dialog.current?.showModal()} aria-label={app.png} title={app.png}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>PNG
    </button></div></div>
    <dialog className="preferences png-options" ref={dialog} aria-labelledby="png-title">
      <form onSubmit={saveChart}>
        <h2 id="png-title">{app.png}</h2>
        <label><input type="checkbox" name="dates" defaultChecked/>{app.dates}</label>
        <label><input type="checkbox" name="comment" disabled={!comment?.trim()}/>{app.includeComment}</label>
        <div className="labels"><button type="button" onClick={()=>dialog.current?.close()}>{d.cancel}</button>
          <button type="submit" className="save">{d.save}</button></div>
      </form>
    </dialog>
  </>;
}
function App(){
  const [language,setLanguage]=useState<Language>('lt');
  const [pending,setPending]=useState(true);
  const profiles=useKilns(messages[language],!pending);
  useEffect(()=>{
    let active=true;
    const saved=desktop?invoke<Language>('language',{value:null}):Promise.resolve(localStorage.getItem('language'));
    saved.then(v=>{if(active&&v&&Object.hasOwn(messages,v))setLanguage(v as Language)}).catch(console.error).finally(()=>{if(active)setPending(false)});
    return ()=>{active=false};
  },[]);
  useEffect(()=>{document.documentElement.lang=language},[language]);
  async function change(next:Language){
    if(pending||next===language)return;
    setPending(true);
    try{
      if(desktop)await invoke('language',{value:next});
      else localStorage.setItem('language',next);
      setLanguage(next);
    }catch(e){profiles.setNotice(String(e))}
    finally{setPending(false)}
  }
  const picker=<select className="language-picker" aria-label={messages[language].language} disabled={pending}
    value={language} onChange={e=>void change(e.target.value as Language)}>
    {Object.entries(messages).map(([code,text])=><option key={code} lang={code} value={code} title={text.languageName}>{code.toUpperCase()}</option>)}
  </select>;
  if(profiles.error)return <p role="alert">{profiles.error}</p>;
  if(desktop&&!profiles.info)return null;
  return <LanguageContext.Provider value={language}><Workspace key={profiles.revision+'-'+profiles.active.id} profiles={profiles} picker={picker}/>{profiles.modal}</LanguageContext.Provider>;
}
function Workspace({profiles,picker}:{profiles:Kilns;picker:React.ReactNode}){
  const {detail:d,locale,app}=useMessages();
  const fmt=format(locale);
  const lib=useLibrary(profiles);
  const preview=useRef<SegmentPreview['current']>(null);
  const [stats,showStats]=useState<'closed'|'open'|'detail'>('closed');
  const [comparing,compare]=useState(false);
  const {firing,error,setError,load}=lib;

  const fileInput=useRef<HTMLInputElement>(null);
  const [importing,setImporting]=useState(false);
  const [drag,setDrag]=useState(false);
  useEffect(()=>{
    const allowed=()=>!lib.busy&&!profiles.inbox.working&&!document.querySelector('dialog[open]:not(.csv-home),form.rename');
    function over(e:DragEvent){
      if(!e.dataTransfer?.types.includes('Files'))return;
      e.preventDefault();
      const ready=allowed();
      e.dataTransfer.dropEffect=ready?'copy':'none';
      setDrag(ready);
    }
    function clear(){setDrag(false)}
    function leave(e:DragEvent){if(!e.relatedTarget)clear()}
    function drop(e:DragEvent){
      clear();
      if(!e.dataTransfer?.types.includes('Files'))return;
      e.preventDefault();
      if(!allowed())return;
      setImporting(false);
      const files=Array.from(e.dataTransfer.files);
      if(!files.length||files.some(file=>!file.name.toLowerCase().endsWith('.csv'))){
        setError(d.csvOnly);
        return;
      }
      void load(files);
    }
    window.addEventListener('dragenter',over);
    window.addEventListener('dragover',over);
    window.addEventListener('dragleave',leave);
    window.addEventListener('dragend',clear);
    window.addEventListener('drop',drop);
    return ()=>{
      window.removeEventListener('dragenter',over);
      window.removeEventListener('dragover',over);
      window.removeEventListener('dragleave',leave);
      window.removeEventListener('dragend',clear);
      window.removeEventListener('drop',drop);
    };
  },[lib.busy,profiles.inbox.working,load,setError,d.csvOnly]);
  return <main>
    {drag&&!importing&&<div className="csv-drop" role="status">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 16V3m-5 5 5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/>
      </svg>
      {d.dropNow}
    </div>}
    <header><div className="brand"><div className="brand-title"><img className="brand-icon" src={logo} width="210" height="57" alt="Naby"/></div>
      {desktop&&!!profiles.active.id&&<div className="kiln-controls"><select className="kiln-picker" aria-label={d.kiln} disabled={lib.busy} value={profiles.active.id} onChange={e=>profiles.switchTo(Number(e.target.value))}>
        {profiles.list.map(k=><option key={k.id} value={k.id}>{profiles.displayName(k.name)}</option>)}
      </select><Settings lib={lib}/></div>}
    </div><div className="header-actions">{picker}{desktop&&!!profiles.active.id&&<button className="stats-open" disabled={lib.busy} aria-label={d.stats} title={d.stats} onClick={()=>showStats('open')}>
      <svg width="23" height="23" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <rect x="2" y="13" width="4" height="9" rx="1" opacity=".55"/>
        <rect x="10" y="10" width="4" height="12" rx="1" opacity=".76"/>
        <rect x="18" y="7" width="4" height="15" rx="1"/>
        <path d="M2 9 9 4.5 13 6 21 1.8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
      </svg><span>{d.stats}</span>
    </button>}<input multiple={desktop} type="file" accept=".csv,text/csv" hidden ref={fileInput} onChange={e=>{setImporting(false);void load(Array.from(e.target.files??[]));e.target.value=''}}/><button className="primary" disabled={lib.busy||profiles.inbox.working} title={d.multiple} onClick={()=>desktop?setImporting(true):fileInput.current?.click()}>{d.upload}</button></div></header>
    {importing&&<ImportDialog lib={lib} drag={drag} close={()=>setImporting(false)} pick={()=>fileInput.current?.click()} open={(kiln,id)=>{
      setImporting(false);compare(false);showStats('closed');
      if(kiln===profiles.active.id)void lib.select(id);
      else profiles.switchTo(kiln,'',id);
      window.scrollTo(0,0);
    }}/>}
    <InboxResult lib={lib}/>
    {lib.deleted&&<DeletionResult lib={lib}/>}
    <div className="workspace">
    {desktop&&!!profiles.active.id&&<History lib={lib}/>}
    <div className="analysis">
    {stats==='detail'&&<button className="stats-return" disabled={lib.busy} onClick={()=>showStats('open')}>{d.back}</button>}
    {desktop&&!profiles.active.id?<section className="first-kiln">
      <div className="panel">
        <h1>{app.welcome}</h1>
        <p>{app.intro}</p>
        <div className="first-options">
          <button type="button" disabled={lib.busy} onClick={()=>profiles.manage(false)}>
            <svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 7v10M7 12h10"/></svg>
            {app.create}
          </button>
          <button type="button" disabled={lib.busy} onClick={()=>fileInput.current?.click()}>
            <svg viewBox="0 0 24 24"><path d="M12 16V3m-5 5 5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/></svg>
            {app.firstCsv}
          </button>
        </div>
        <p>{app.dropHint}</p>
        <Restore disabled={lib.busy} restored={profiles.restored}/>
      </div>
    </section>:firing ? <div className="content"><div className="overview-layout">
    <section className="firing-overview">
      <div className="identity">
        <DayBadge date={dateFmt(firing.startedAt??firing.points[0].timestamp)}/>
        <div className="identity-body">
          <div className="identity-title">{lib.current?<FiringTitle key={lib.current.id} lib={lib}/>:<h1>{firing.name}</h1>}
            {lib.current&&<Editor key={JSON.stringify([lib.current.id,lib.current.tags])} lib={lib}/>}
          </div>
          {lib.current&&<CommentField key={lib.current.id} lib={lib}/>}
        </div>
      </div>
      <div className="overview-right">
      <dl className="overview-times">
        <div><dt>{d.start}</dt><dd>{firing.startedAt ? dateFmt(firing.startedAt) : d.unknown}</dd></div>
        <div><dt>{d.end}</dt><dd>{firing.endedAt ? dateFmt(firing.endedAt) : d.missing}</dd></div>
      </dl>
      {lib.current&&<div className="overview-actions">
        <button className="compare-start" aria-label={d.compareLabel} disabled={lib.busy} onClick={()=>compare(true)}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 7h17l-4-4m4 14H3l4 4"/></svg>{d.compare}
        </button>
        <DeleteFiring key={lib.current.id} lib={lib}/>
      </div>}
      </div>
    </section>
      <div className="summary overview-summary">
      <section className="metrics">
        <div><MetricLabel path="M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0M12 10v8">{d.max}</MetricLabel><strong>{fmt(firing.maxTemp,0)} <em>°C</em></strong></div>
        <div><MetricLabel path="M14 2 4 14h7l-1 8 10-12h-7z">{d.energy}</MetricLabel><strong>{fmt(firing.totalKWh,2)} <em>kWh</em></strong>{lib.cents!==null&&<span className="total-cost">{cost(firing.totalKWh,lib.cents,locale)}</span>}</div>
        <div><MetricLabel path="M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2">{d.duration}</MetricLabel><strong>{timeFmt(firing.durationHours)}</strong></div>
      </section>
      <ProgramTable firing={firing} cents={lib.cents} onHighlight={segments=>preview.current?.(segments)}/>
      </div>
      </div>
      <section className="panel"><Graph comment={lib.current?.comment} title={lib.current?.name??firing.name} cents={lib.cents} key={lib.current?.id} firing={firing} preview={preview}/></section>
      </div> : <section className="empty" aria-labelledby="empty-title">
        <img src={logo} width="188" height="51" alt="Naby"/>
        <h2 id="empty-title">{d.empty}</h2>
        <p>{d.description}</p>
        <button type="button" className="empty-import" disabled={lib.busy} onClick={()=>fileInput.current?.click()}>
          <svg aria-hidden="true" viewBox="0 0 240 64" fill="none" strokeLinecap="round" strokeLinejoin="round">
            <path stroke="var(--line)" d="M4 54h232M4 33h232M4 12h232M52 6v52M120 6v52M188 6v52"/>
            <path stroke="var(--accent)" strokeWidth="2.6" d="M5 54h20l47-18 40-24h32c13 20 38 34 91 40"/>
            <path stroke="#c520b8" strokeWidth="2.8" d="M112 12h32"/>
            <circle cx="144" cy="12" r="4" fill="white" stroke="#c520b8" strokeWidth="2"/>
          </svg>
          <span>{d.drop}</span>
          <span className="primary"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/></svg>{d.choose}</span>
        </button>
      </section>}
    </div></div>
    {lib.notice&&<div className="import-result" role="status">{lib.notice}{!lib.busy&&<button aria-label={d.close} onClick={()=>lib.setNotice('')}>×</button>}</div>}
    {error&&<div className="error" role="alert">{error}<button onClick={()=>setError('')}>×</button></div>}
    {stats!=='closed'&&<Statistics lib={lib} visible={stats==='open'} close={()=>showStats('closed')} onDetail={()=>{showStats('detail');window.scrollTo(0,0)}}/>}
    {comparing&&lib.current&&firing&&<Compare lib={lib} close={()=>compare(false)}/>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
