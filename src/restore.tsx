import {kilnLabel,localError,useMessages} from './i18n';
import {invoke} from '@tauri-apps/api/core';
import {useRef,useState} from 'react';

type Counts={id:number,name:string,serial:string|null,hashes:string[]}[];
type Targets=Record<number,string>;
type Summary={added:number,skipped:number,created:number};
function match(k:Counts[number],current:Counts){
  return k.serial?current.find(c=>c.serial?.toUpperCase()===k.serial?.toUpperCase()):undefined;
}
function initialTargets({profiles,current}:Preview){
  return Object.fromEntries(profiles.map(k=>{
    const found=match(k,current);
    const manual=current.some(c=>!c.serial||!k.serial);
    return [k.id,found?String(found.id):manual?'':'new'];
  }));
}
function estimate({profiles,current}:Preview,targets:Targets){
  const seen=new Map(current.map(k=>[String(k.id),new Set(k.hashes)]));
  let added=0,skipped=0,created=0;
  for(const k of profiles){
    const target=targets[k.id];
    if(!target)return null;
    if(target==='new'){created++;added+=k.hashes.length;continue}
    const hashes=seen.get(target)!;
    for(const hash of k.hashes){
      if(hashes.has(hash))skipped++;
      else{hashes.add(hash);added++}
    }
  }
  return {added,skipped,created};
}
type Preview={current:Counts,profiles:Counts,path:string};

function Inventory({title,entries}:{title:string,entries:Counts}){
  const {transfer:t,detail:d}=useMessages();
  return <section><h3>{title}</h3>
    <p>{t.kilns} {entries.length} · {t.firings} {entries.reduce((sum,k)=>sum+k.hashes.length,0)}</p>
    <ul>{entries.map(k=><li key={k.id}><span>{kilnLabel(k.name,entries,d.kiln)}</span><b>{k.hashes.length}</b></li>)}</ul>
  </section>;
}

export function Restore({disabled,restored}:{disabled:boolean,restored:(path:string|null,message?:string)=>Promise<void>}){
  const {preferences:s,transfer:t,detail:d,native}=useMessages();
  const dialog=useRef<HTMLDialogElement>(null);
  const [preview,setPreview]=useState<Preview>();
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [keep,setKeep]=useState(true);
  const [confirmed,confirm]=useState(false);
  const [merge,setMerge]=useState(true);
  const [targets,setTargets]=useState<Targets>({});
  const totals=preview&&merge?estimate(preview,targets):null;
  const ready=merge?!!totals&&(totals.created+totals.added>0):confirmed;
  async function choose(){
    setBusy(t.choose);
    setError('');setPreview(undefined);setKeep(true);confirm(false);
    dialog.current?.showModal();
    try{
      const data=await invoke<Preview|null>('preview_backup',{title:t.openTitle});
      if(data){setMerge(true);setTargets(initialTargets(data));setPreview(data)}
      else dialog.current?.close();
    }catch(e){setError(localError(e,native))}
    finally{setBusy('')}
  }
  async function cancel(){
    if(busy)return;
    setBusy(t.closing);
    try{await invoke('cancel_restore');dialog.current?.close();setPreview(undefined)}
    catch(e){setError(localError(e,native))}
    finally{setBusy('')}
  }
  async function apply(){
    if(!preview||!ready||busy)return;
    setError('');setBusy(merge?t.merging:t.restoring);
    const action=merge?{mode:'merge',targets:preview.profiles.map(k=>[k.id,targets[k.id]==='new'?null:Number(targets[k.id])])}:{mode:'replace'};
    try{
      const [path,result]=await invoke<[string|null,Summary|null]>('restore_database',{title:t.saveTitle,keepCurrent:keep,action});
      await restored(path,result?t.added+' '+result.added+' · '+t.skippedDuplicates+' '+result.skipped+' · '+t.created+' '+result.created:undefined);
    }
    catch(e){setError(localError(e,native));confirm(false);setBusy('')}
  }
  return <>
    <button type="button" className="choose-backup" disabled={disabled||!!busy} onClick={choose}>{s.restore}</button>
    <dialog ref={dialog} className="preferences restore" aria-labelledby="restore-title"
      onCancel={e=>{e.preventDefault();void cancel()}}>
      <h2 id="restore-title">{t.title}</h2>
      {preview&&<>
        <p>{t.checked} · {preview.path}</p>
        <div className="restore-mode">{[true,false].map(m=><button type="button" key={String(m)} aria-pressed={merge===m} disabled={!!busy}
          onClick={()=>{setMerge(m);confirm(false);setError('')}}>{m?t.merge:t.replace}</button>)}</div>
        <div className="restore-counts">
          <Inventory title={t.now} entries={preview.current}/>
          <Inventory title={merge?t.backup:t.after} entries={preview.profiles}/>
        </div>
        {merge?<div className="merge-plan">
          <p>{t.keep}</p>
          {preview.profiles.map(k=>{
            const found=match(k,preview.current);
            const label=kilnLabel(k.name,preview.profiles,d.kiln);
            return <label key={k.id}><span>{label}<small>{k.serial?'SN '+k.serial:t.noSerial}</small></span>
              {found?<b>→ {kilnLabel(found.name,preview.current,d.kiln)}</b>:<select disabled={!!busy} aria-label={t.destination+' '+label} value={targets[k.id]}
                onChange={e=>setTargets({...targets,[k.id]:e.target.value})}>
                <option value="" disabled>{t.select}</option>
                <option value="new">{t.newProfile}</option>
                {preview.current.filter(c=>!c.serial||!k.serial).map(c=><option key={c.id} value={c.id}>{kilnLabel(c.name,preview.current,d.kiln)}</option>)}
              </select>}
            </label>
          })}
          {totals&&<p role="status">{t.newCount} {totals.added} · {t.duplicateCount} {totals.skipped} · {t.created} {totals.created}
            {!ready&&<><br/>{t.noNew}</>}</p>}
        </div>:<p className="restore-warning">{t.warning}</p>}
        <label><input type="checkbox" checked={keep} disabled={!!busy} onChange={e=>{setKeep(e.target.checked);confirm(false)}}/>
          {t.saveFirst}</label>
        {!merge&&<label><input type="checkbox" checked={confirmed} disabled={!!busy} onChange={e=>confirm(e.target.checked)}/>
          {keep?t.confirm:t.noCopy}</label>}
      </>}
      {busy&&<p role="status">{busy}</p>}
      {error&&<p role="alert">{error}</p>}
      <div className="labels">
        <button type="button" disabled={!!busy} onClick={cancel}>{d.cancel}</button>
        {preview&&<button type="button" className={merge?"apply-merge":"apply-restore"} disabled={!ready||!!busy} onClick={apply}>{merge?t.apply:t.restore}</button>}
      </div>
    </dialog>
  </>;
}
