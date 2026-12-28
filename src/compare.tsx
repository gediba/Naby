import {useEffect,useMemo,useRef,useState} from 'react';
import * as echarts from 'echarts';
import {History} from './history';
import {read,type Item,type Library} from './library';
import {commonHeating,matchSteps,heating,sharedRanges,type Heating} from './heating';
import {atPower,type Point} from './ntlog';
import {Programs,ProgramTable} from './program';
import {cost,elapsedTime as time} from './format';

import {localError,useMessages} from './i18n';
function CompareNote({item}:{item:Item}){
  const {comparison:c,detail:d}=useMessages();
  const ref=useRef<HTMLDialogElement>(null);
  return <>
    <button className="compare-note" title={c.show} aria-label={d.comment+' – '+item.name} onClick={()=>ref.current?.showModal()}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h16v13l-5 5H4z M15 21v-5h5M8 8h8M8 12h5"/></svg>
    </button>
    <dialog ref={ref} className="preferences note-modal" onCancel={e=>e.stopPropagation()}>
      <h2>{item.name}</h2><p className="full-note">{item.comment}</p>
      <div className="labels"><button onClick={()=>ref.current?.close()}>{d.close}</button></div>
    </dialog>
  </>
}



export function Compare({lib,close}:{lib:Library;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [query,search]=useState('');
  const [filters,filter]=useState<string[]>([]);
  const [second,setSecond]=useState<{item:Item;data:Heating}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const base=lib.current!;
  const first=useMemo(()=>heating(lib.firing!),[lib.firing]);
  const key=first?.key;
  const types=base.tags.filter(t=>lib.typeTags.includes(t));
  const {comparison:c,detail:d}=useMessages();
  const {native,transfer}=useMessages();
  const pair=useMemo(()=>first&&second?commonHeating(first,second.data):null,[first,second]);
  const items=useMemo(()=>lib.items.flatMap(i=>{
    if(!key||!i.programKey||i.id===base.id||(!lib.mixedTypes&&!types.some(t=>i.tags.includes(t))))return [];
    const {count,total,target}=matchSteps(key,i.programKey);
    return [{...i,match:{count,total,target}}];
  }),[key,base.id,lib.items,lib.typeTags,lib.mixedTypes]);
  const used=new Set(items.flatMap(i=>i.tags));
  const tags=lib.tags.filter(tag=>used.has(tag));
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  const select=async(id:number)=>{
    setBusy(true);setError('');
    try{
      const data=heating(atPower(await read(lib.kiln,id,false,transfer.unnamed),lib.ratedKW));
      if(!data)throw Error(c.missing);
      setSecond({item:items.find(i=>i.id===id)!,data});
    }catch(e){setError(localError(e,native))}
    finally{setBusy(false)}
  };
  return <dialog ref={dialog} className="compare-dialog" aria-label={c.title} onCancel={e=>{e.preventDefault();close()}}>
    {first&&second?<Report colors={lib.palette} {...(pair??{a:first,b:second.data,fullA:first.recording,fullB:second.data.recording})} notice={pair?c.matches.replace('{count}',String(pair.count)).replace('{total}',String(pair.total)):c.none} matched={!!pair} left={base} right={second.item} cents={lib.cents} close={close}/>:
      <div className="compare-picker">
        <History total={lib.items.length} lib={{...lib,items,query,search,filters,filter,tags,select,busy}}/>
        <button className="compare-shade" onClick={close}>
          <strong>{!first?c.missing:!lib.mixedTypes&&!types.length?c.assign:items.length?c.choose:d.noCompatible}</strong>
          <span>{base.name} · {base.date.slice(0,10)}</span>
          <span>{error||(lib.mixedTypes?c.any:c.same)}</span>
          <b>{d.cancel} (Esc)</b>
        </button>
      </div>}
  </dialog>
}

function Curves({a,b,zeroA,zeroB,colors,ranges}:{ranges:ReturnType<typeof sharedRanges>;colors:string[];a:Point[];b:Point[];zeroA:number;zeroB:number}){
  const {comparison:c,locale}=useMessages();
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const chart=echarts.init(ref.current!);
    const clock=(x:number)=>(x<=-30000?'−':'')+time(x);
    const line=(h:Point[],key:'actual'|'target'|'power',name:string,color:string)=>({
      type:'line' as const,name,showSymbol:false,yAxisIndex:key==='power'?1:0,
      itemStyle:{color},lineStyle:{color,width:key==='actual'?2:1.5,type:key==='actual'?'solid' as const:'dashed' as const},
      data:h.map(p=>[p.time-(h===a?zeroA:zeroB),p[key]]),
      tooltip:{valueFormatter:(value:unknown)=>value==null?'–':Number(value).toLocaleString(locale)+(key==='power'?' %':' °C')}
    });
    chart.setOption({
      animation:false,grid:{left:55,right:54,top:65,bottom:64},
      legend:{top:4,textStyle:{color:'#203533'},selected:{['A '+c.power]:false,['B '+c.power]:false}},
      tooltip:{trigger:'axis',confine:true,borderColor:'#ccded9',textStyle:{color:'#203533'}},
      xAxis:{type:'value',min:'dataMin',max:'dataMax',axisLine:{onZero:false},axisLabel:{formatter:(x:number)=>clock(x)},axisPointer:{label:{formatter:({value}:{value:number})=>clock(value)}}},
      yAxis:[{type:'value',axisLine:{onZero:false},name:'°C'},{type:'value',name:'%',min:0,max:100,splitLine:{show:false}}],
      dataZoom:[{type:'inside',zoomOnMouseWheel:'ctrl'},{type:'slider',backgroundColor:'#e8f1ee',fillerColor:'rgba(22,125,120,.14)',handleStyle:{color:'#438680'},height:14,bottom:10,showDetail:false}],
      series:[{type:'line',silent:true,data:[],tooltip:{show:false},
        markArea:{silent:true,label:{show:false},itemStyle:{color:'rgba(53,165,104,0.12)'},
          data:ranges.map(({start,end})=>[{xAxis:start},{xAxis:end}])}},
        {...line(a,'actual','A '+c.temperature,colors[0]),markLine:{silent:true,symbol:'none',label:{show:false},lineStyle:{color:'#587873'},data:[{xAxis:0}]}},line(b,'actual','B '+c.temperature,colors[1]),
        line(a,'target','A '+c.target,colors[0]+'99'),line(b,'target','B '+c.target,colors[1]+'99'),line(a,'power','A '+c.power,colors[0]),line(b,'power','B '+c.power,colors[1])]
    });
    const observer=new ResizeObserver(()=>chart.resize());observer.observe(ref.current!);
    return ()=>{observer.disconnect();chart.dispose()};
  },[a,b,zeroA,zeroB,colors,ranges,c,locale]);
  return <div ref={ref} className="compare-chart"/>;
}

function Report({colors,a,b,fullA,fullB,left,right,cents,close,notice,matched}:{colors:string[];matched:boolean;fullA:Point[];fullB:Point[];notice:string;a:Heating;b:Heating;left:Item;right:Item;cents:number|null;close:()=>void}){
  const {comparison:c,locale}=useMessages();
  const number=(n:number)=>n.toLocaleString(locale,{maximumFractionDigits:2});
  const ranges=useMemo(()=>matched?sharedRanges(a,b):[],[matched,a,b]);
  const stats=[a.firing,b.firing].map(f=>({maxTemp:f.maxTemp,ms:Math.round(f.durationHours*60)*60000,kWh:f.totalKWh}));
  const temp=(n:number)=>number(n)+' °C';
  const cards=[
    {title:c.max,path:'M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0M12 10v8',values:stats.map(s=>temp(s.maxTemp))},
    {title:c.duration,path:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',values:stats.map(s=>time(s.ms))},
    {title:c.energy,path:'M14 2 4 14h7l-1 8 10-12h-7z',values:stats.map(s=>number(s.kWh)+' kWh')}
  ];
  return <div className="compare-report" style={{'--color-a':colors[0],'--color-b':colors[1]} as React.CSSProperties}>
    <div className="compare-top"><h1>{c.title}</h1><button className="toggle" onClick={close}>✕ {c.end}</button></div>
    <p>{notice}</p>
    <div className="compare-pair"><div className="panel compare-cards">
      <div className="compare-identities">{[left,right].map((item,i)=><section key={item.id}>
        <span className="letter" style={{color:colors[i]}}>{i?'B':'A'}</span>
        <div><h2>{item.name}</h2>
          <p>{item.date.slice(0,16).replace(' 0',' ')} · {(i?b:a).firing.program.reduce((max,s)=>Math.max(max,s.to),-Infinity)} °C{item.tags.length?' · '+item.tags.join(' · '):''}</p>
        </div>
        {item.comment?.trim()&&<CompareNote item={item}/>}
      </section>)}</div>
      <h3 className="scope-title">{c.all}</h3>
      <dl className="compare-metrics">{cards.map(({title,path,values},index)=><div key={title}>
        <dt><svg viewBox="0 0 24 24" aria-hidden="true"><path d={path}/></svg>{title}</dt>
        <dd>{values.map((v,i)=><span key={i} style={{color:colors[i]}} aria-label={(i?'B ':'A ')+v}>{v}
          {index===2&&cents!==null&&<small>{cost(stats[i].kWh,cents,locale)}</small>}
        </span>)}</dd>
      </div>)}</dl>
    </div>
    <div className="compare-programs"><Programs a={a.firing} b={b.firing} cents={cents}/></div>
    </div>
    <section className="panel"><h2>{c.curves}</h2><p>{c.full} {matched?c.aligned:c.start} {c.dashed}{ranges.length>0&&<span className="match-legend">{c.shared}</span>}</p>
      <Curves ranges={ranges} colors={colors} a={fullA} b={fullB} zeroA={a.points[0].time} zeroB={b.points[0].time}/></section>
    <div className="program-pair">
      <ProgramTable firing={a.firing} cents={cents} caption={c.a+' · '+left.name}/>
      <ProgramTable firing={b.firing} cents={cents} caption={c.b+' · '+right.name}/>
    </div>
  </div>
}
