import {localError,useMessages,type messages} from './i18n';
import {invoke,isTauri} from '@tauri-apps/api/core';
import {useEffect,useRef,useState} from 'react';
import type {Library} from './library';

type Location={path:string|null;auto:boolean};
type Candidate={key:string;name:string;path:string;program:string;date:string;serial:string|null};
type Report={files:Candidate[];unreadable:number};
export type ImportFile=Pick<File,'name'|'arrayBuffer'>;

export function useInbox({transfer:t,native}:typeof messages.lt,languageReady:boolean){
  const [location,setLocation]=useState<Location>();
  const [report,setReport]=useState<Report>();
  const [working,setWorking]=useState(false);
  const [warning,warn]=useState('');
  const [message,setMessage]=useState('');
  const fresh=useRef(new Set<number>());
  const started=useRef(false);
  async function check(manual=true,choose=false){
    setWorking(true);warn('');setMessage('');
    try{
      const data=await invoke<Report|null>('scan_csv',{choose});
      if(!data)return false;
      if(data.files.length)setReport(data);
      else if(manual||data.unreadable)setMessage(t.foundNone+(data.unreadable?' '+t.unreadable+' '+data.unreadable:''));
      return true;
    }catch(e){warn(localError(e,native))}
    finally{setWorking(false)}
  }
  useEffect(()=>{
    if(!languageReady||started.current||!isTauri())return;
    started.current=true;
    invoke<Location>('csv_location').then(loc=>{
      setLocation(loc);
      if(loc.auto&&loc.path)void check(false);
    }).catch(e=>warn(localError(e,native)));
  },[languageReady]);
  async function configure(enabled?:boolean){
    setWorking(true);warn('');setMessage('');
    try{
      const next=enabled===undefined?await invoke<Location>('choose_csv_folder'):await invoke<Location>('auto_csv',{enabled});
      setLocation(next);
    }catch(e){warn(localError(e,native))}
    finally{setWorking(false)}
  }
  return {location,report,working,warning,message,warn,setMessage,configure,check,fresh:fresh.current,close:()=>setReport(undefined)};
}
type Inbox=ReturnType<typeof useInbox>;

export function FolderSettings({inbox}:{inbox:Inbox}){
  const {preferences:s}=useMessages();
  const {location,working,configure}=inbox;
  return <div className="folder-config">
    <div><h3>{s.folder}</h3><p title={location?.path??''}>{location?.path||s.notSet}</p></div>
    <label><input type="checkbox" checked={!!location?.auto} disabled={working||!location?.path}
      onChange={e=>void configure(e.target.checked)}/>{s.startup}</label>
    <button type="button" disabled={working} onClick={()=>void configure()}>{s.choose}</button>
    <small>{s.folderHelp}</small>
    {inbox.warning&&<p role="alert">{inbox.warning}</p>}
  </div>;
}

export function InboxResult({lib}:{lib:Library}){
  const {transfer:t}=useMessages();
  const {report,warning,warn,message,setMessage,working,location}=lib.profiles.inbox;
  if(lib.mixed)return <MixedKilns {...lib.mixed} profiles={lib.profiles}/>;
  if(lib.reimport)return <Reimport {...lib.reimport}/>;
  if(report&&!lib.busy)return <Selection lib={lib} report={report}/>;
  if(warning)return <div className="error" role="alert">{warning}<button onClick={()=>warn('')}>×</button></div>;
  if(message||working&&location?.path)return <div className="import-result" role="status">{message||t.scanning}{message&&<button onClick={()=>setMessage('')}>×</button>}</div>;
  return null;
}
type Profiles=Library['profiles'];
function sourceKiln(profiles:Profiles,sn:string|null,unknown:string){
  if(!sn)return unknown;
  const kiln=profiles.list.find(k=>k.serial?.toUpperCase()===sn);
  return kiln?profiles.displayName(kiln.name)+' · SN '+sn:'SN '+sn;
}
function SelectedKiln({profiles}:{profiles:Profiles}){
  const {preferences:s,app}=useMessages();
  const {active,displayName}=profiles;
  if(!active.id)return <div className="import-kiln">{app.automatic}</div>;
  return <div className="import-kiln">{s.selected} <strong>{displayName(active.name)}</strong>
    {active.serial&&<span> · SN {active.serial}</span>}</div>
}
function MixedKilns({counts,finish,profiles,multiple,mismatch,owner,assign}:NonNullable<Library['mixed']>&{profiles:Profiles}){
  const {preferences:s,detail:d}=useMessages();
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal()},[]);
  const single=[...counts.values()].reduce((a,b)=>a+b,0)===1;
  return <dialog ref={dialog} className="preferences kiln-dialog mixed-kilns" aria-labelledby="mixed-title" onCancel={()=>finish(false)}>
    <h2 id="mixed-title">{multiple?s.mixedTitle:s.checkSerial}</h2>
    <SelectedKiln profiles={profiles}/>
    <table>
      <thead><tr><th>{s.importFrom}</th><th>{s.filesCount}</th></tr></thead>
      <tbody>{Array.from(counts,([sn,count])=><tr key={sn??''}><td>{sourceKiln(profiles,sn,s.noSerial)}</td><td>{count}</td></tr>)}</tbody>
    </table>
    {mismatch&&<p>{s.serialMismatch}</p>}
    {owner&&<p>{s.serialOwner}</p>}
    {counts.has(null)&&<p>{single?s.missingOne:s.missingSome}</p>}
    {assign&&<p>{s.willAssign.replace('{sn}',assign)}</p>}
    <p className="import-question">{profiles.active.id?s.proceedQuestion:s.firstQuestion}</p>
    <div className="labels">
      <button onClick={()=>finish(false)}>{d.cancel}</button>
      <button className="save" onClick={()=>finish(true)}>{s.proceed}</button>
    </div>
  </dialog>
}

function Reimport({name,deleted,finish}:NonNullable<Library['reimport']>){
  const {transfer:t}=useMessages();
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal()},[]);
  return <dialog ref={dialog} className="preferences confirm-tag" onCancel={()=>finish(false)}>
    <h2>{t.again}</h2>
    <p>{(deleted?t.deleted:t.ignored).replace('{name}',()=>name)}</p>
    <div className="labels"><button onClick={()=>finish(false)}>{t.skip}</button>
      <button className="save" onClick={()=>finish(true)}>{t.yes}</button></div>
  </dialog>
}
function Selection({lib,report}:{lib:Library,report:Report}){
  const {transfer:t,preferences:s,detail:d}=useMessages();
  const dialog=useRef<HTMLDialogElement>(null);
  const {close}=lib.profiles.inbox;
  const files=report.files;
  const [selected,setSelected]=useState(()=>new Set(files.map(f=>f.key)));
  useEffect(()=>{dialog.current?.showModal()},[]);
  const sources=[...new Set(files.filter(f=>selected.has(f.key)).map(f=>f.serial??null))];
  function submit(){
    const chosen=files.filter(f=>selected.has(f.key)).map(f=>({
      name:f.name,arrayBuffer:()=>invoke<ArrayBuffer>('read_candidate',{key:f.key})
    }));
    close();
    void lib.load(chosen,files.filter(f=>!selected.has(f.key)));
  }
  return <dialog className="preferences csv-inbox" ref={dialog} onCancel={close} aria-label={t.files}>
    <h2>{t.files} ({files.length})</h2>
    <SelectedKiln profiles={lib.profiles}/>
    {!!sources.length&&<div className="import-sources">{s.importFrom} <b>{sources.map(sn=>sourceKiln(lib.profiles,sn,s.noSerial)).join(', ')}</b></div>}
    <p>{t.hint}</p>
    <div className="csv-controls"><button className="add-tag" onClick={()=>setSelected(new Set(files.map(f=>f.key)))}>{t.all}</button>
      <button className="add-tag" onClick={()=>setSelected(new Set())}>{t.none}</button></div>
    <div className="csv-files">{files.map(f=><label key={f.key}>
      <input type="checkbox" checked={selected.has(f.key)} onChange={()=>setSelected(prev=>{
        const next=new Set(prev);
        if(next.has(f.key))next.delete(f.key);else next.add(f.key);
        return next;
      })}/>
      <span>{f.program||f.name}<small>{f.path}{f.serial?' · SN '+f.serial:''}</small></span><time>{f.date}</time>
    </label>)}</div>
    {!!report.unreadable&&<p>{t.readError} {report.unreadable}.</p>}
    <div className="labels"><button onClick={close}>{d.cancel}</button>
      <button className="save" onClick={submit}>{selected.size?t.import+' ('+selected.size+')':t.ignoreAll}</button></div>
  </dialog>
}
type ImportRow={key:string;name:string;date:string;serial:string|null;deleted:boolean|null;kiln:number|null;id:number|null};
type ImportProps={lib:Library;open:(kiln:number,id:number)=>void};

export function ImportDialog({lib,open,pick,close,drag}:ImportProps&{pick:()=>void;close:()=>void;drag:boolean}){
  const {detail:d,transfer:t}=useMessages();
  const dialog=useRef<HTMLDialogElement>(null);
  const [history,setHistory]=useState(false);
  const inbox=lib.profiles.inbox;
  useEffect(()=>{dialog.current?.showModal()},[]);
  async function scan(choose:boolean){
    if(await inbox.check(true,choose)||!choose)close();
  }
  return <dialog ref={dialog} className={'preferences import-modal '+(history?'csv-log':'csv-home')}
    aria-label={history?d.importLog:d.upload} onCancel={e=>{if(inbox.working)e.preventDefault();else close()}}>
    <div className="import-heading">
      {history&&<button aria-label={d.upload} onClick={()=>setHistory(false)}>←</button>}
      <h2>{history?d.importLog:d.upload}</h2>
      {!history&&<button disabled={inbox.working} onClick={()=>setHistory(true)}>
        <svg viewBox="0 0 24 24"><path d="M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l3 2"/></svg>{d.importLog}
      </button>}
      <button aria-label={d.closeCsv} disabled={inbox.working} onClick={close}>×</button>
    </div>
    {history?<ImportHistory lib={lib} open={open}/>:<>
      <div className="import-zone" data-drag={drag}>
        <svg viewBox="0 0 24 24"><path d="M12 15V3m-5 5 5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/></svg>
        <strong>{inbox.working?t.scanning:drag?d.dropNow:d.drop}</strong>
        <div>
          <button className="save" disabled={inbox.working} onClick={pick}>{d.pickFiles}</button>
          <button disabled={inbox.working} onClick={()=>void scan(true)}>{d.pickFolder}</button>
        </div>
        <small>{d.scanHelp}</small>
      </div>
      {inbox.location?.path&&<div className="import-path"><span title={inbox.location.path}>{inbox.location.path}</span>
        <button disabled={inbox.working} onClick={()=>void scan(false)}>{d.check}</button></div>}
      {inbox.warning&&<p role="alert">{inbox.warning}</p>}
    </>}
  </dialog>
}

function ImportHistory({lib,open}:ImportProps){
  const {detail:d,native}=useMessages();
  const [rows,setRows]=useState<ImportRow[]>([]);
  const [filter,setFilter]=useState(0);
  const [query,search]=useState('');
  const [chosen,select]=useState<string[]>([]);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [done,setDone]=useState(false);
  useEffect(()=>{
    invoke<ImportRow[]>('import_history').then(setRows).catch(e=>setError(localError(e,native))).finally(()=>setBusy(false));
  },[]);
  const names=new Map(lib.profiles.list.map(k=>[k.id,lib.profiles.displayName(k.name)]));
  const status=(r:ImportRow)=>r.deleted===null?1:r.deleted?3:2;
  const filtered=rows.filter(r=>(!filter||status(r)===filter)&&
    [r.name,r.serial,names.get(r.kiln??0),r.key,r.date].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const keys=filtered.filter(r=>r.deleted!==null).map(r=>r.key);
  async function allow(){
    setBusy(true);setError('');setDone(false);
    try{
      await invoke('allow_csv',{keys:chosen});
      setRows(rows.filter(r=>r.deleted===null||!chosen.includes(r.key)));
      select([]);setDone(true);
    }catch(e){setError(localError(e,native))}
    finally{setBusy(false)}
  }
  return <>
    <div className="import-filters">{[d.allCsv,d.loadedCsv,d.ignoredCsv,d.deletedCsv].map((name,i)=>
      <button key={i} aria-pressed={filter===i} disabled={busy} onClick={()=>{setFilter(i);select([]);setDone(false)}}>{name}</button>)}</div>
    <input type="search" aria-label={d.findCsv} placeholder={d.findCsv} disabled={busy} value={query} onChange={e=>{search(e.target.value);select([]);setDone(false)}}/>
    <div className="import-rows">
      {filtered.map(r=>{
        const title=r.name||'#'+r.key.slice(0,14);
        const info=<><span title={r.name||r.key}><b>{title}</b><small>{[r.date?.slice(0,16),r.serial&&'SN '+r.serial,names.get(r.kiln??0)].filter(Boolean).join(' · ')}</small></span>
          <em data-state={status(r)}>{['',d.loadedOne,d.ignoredOne,d.deletedOne][status(r)]}</em></>;
        return r.id!==null&&r.kiln!==null?
          <button key={r.id} disabled={busy} onClick={()=>open(r.kiln!,r.id!)}>{info}</button>:
          <label key={r.key}><input type="checkbox" disabled={busy} checked={chosen.includes(r.key)}
            onChange={e=>select(e.target.checked?[...chosen,r.key]:chosen.filter(k=>k!==r.key))}/>{info}</label>
      })}
      {!filtered.length&&!busy&&!error&&!done&&<p>{d.noCsv}</p>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {done&&<p role="status">{d.allowedCsv}</p>}
    {!!keys.length&&<div className="import-path"><label><input type="checkbox" disabled={busy} checked={chosen.length===keys.length}
      onChange={e=>select(e.target.checked?keys:[])}/>{d.selectCsv}</label>
      <button className="save" disabled={!chosen.length||busy} onClick={()=>void allow()}>{d.allowCsv} ({chosen.length})</button></div>}
  </>
}
