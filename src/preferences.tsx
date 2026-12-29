import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {localError,useMessages} from './i18n';
import {Restore} from './restore';
import {FolderSettings} from './inbox';
import {defaultPalette,shade} from './tags';
import type {TagRow} from './settings';
import type {Library} from './library';
import licenseText from '../LICENSE?raw';

function Contact(){
  const {app}=useMessages();
  const [result,setResult]=useState<'copied'|'manual'>();
  const email='keramika@laukys.lt';
  return <>
    <h3>{app.contact}</h3>
    <div className="about-contact">
      <code>{email}</code>
      <button type="button" className="toggle" onClick={async e=>{
        const address=e.currentTarget.previousElementSibling!;
        try{
          await navigator.clipboard.writeText(email);
          setResult('copied');
        }catch{
          window.getSelection()?.selectAllChildren(address);
          setResult('manual');
        }
      }}>{app.copy}</button>
      <span role="status">{result&&app[result]}</span>
    </div>
  </>;
}

const sections=[
  ['kiln','M5 3h14a2 2 0 0 1 2 2v15H3V5a2 2 0 0 1 2-2ZM3 8h18M7 5.5h2M7 20v-6a5 5 0 0 1 10 0v6'],
  ['tags','M3 3h9l10 10-9 9L3 12ZM9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0'],
  ['compare','M3 7h17l-4-4M21 17H4l4 4'],
  ['import','M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5'],
  ['backup','M3 6c0-5 18-5 18 0s-18 5-18 0v12c0 5 18 5 18 0V6M3 12c0 5 18 5 18 0'],
  ['about','M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v6M12 7v1']
] as const;

export function Settings({lib:l}:{lib:Library}){
  const {app,detail:d,preferences:s,comparison,locale,transfer:t,native}=useMessages();
  const decimal=new Intl.NumberFormat(locale,{useGrouping:false,maximumFractionDigits:20});
  const dialog=useRef<HTMLDialogElement>(null);
  const licenseDialog=useRef<HTMLDialogElement>(null);
  const confirmation=useRef<HTMLDialogElement>(null);
  const tagDialog=useRef<HTMLDialogElement>(null);
  const [pendingTag,setPendingTag]=useState<{index:number;name:string;count:number}>();
  const [typed,setTyped]=useState('');
  const [deleteError,setDeleteError]=useState('');
  const kilnName=l.profiles.displayName(l.profiles.active.name);
  const confirmationName=kilnName.replace(/\s+·\s+/g,' ');
  const canDelete=(typed===kilnName||typed===confirmationName)&&!l.busy;
  const [rows,setRows]=useState<TagRow[]>([]);
  const [mixed,setMixed]=useState(l.mixedTypes);
  const [automatic,setAutomatic]=useState(l.autoTags);
  const [draftPalette,setDraftPalette]=useState(l.palette);
  const [power,setPower]=useState('');
  const [rate,setRate]=useState('');
  const [backup,setBackup]=useState('');
  const [copying,setCopying]=useState(false);
  async function createBackup(){
    setCopying(true);setBackup('');
    try{
      const path=await invoke<string|null>('backup_database',{title:t.saveTitle});
      setBackup(path?s.saved+' '+path:s.cancelled);
    }
    catch(e){setBackup(s.failed+' '+localError(e,native))}
    finally{setCopying(false)}
  }
  const [saving,setSaving]=useState(false);
  const [saved,setSaved]=useState(false);
  useEffect(()=>{
    if(!saved)return;
    const timer=setTimeout(()=>setSaved(false),2500);
    return ()=>clearTimeout(timer);
  },[saved]);
  const [error,setError]=useState('');
  const [section,selectSection]=useState<typeof sections[number][0]>('kiln');
  function readSettings(){
    setRows(l.choices.map(t=>({original:t,name:t,isType:l.typeTags.includes(t),color:shade(l.colors,t)})));
    setMixed(l.mixedTypes);
    setAutomatic(l.autoTags);
    setDraftPalette(l.palette);
    setPower(decimal.format(l.ratedKW));
    setRate(l.cents===null?'':decimal.format(l.cents));
  }
  useEffect(()=>{if(saved)readSettings()},[saved]);
  function open(){
    selectSection('kiln');
    setSaved(false);
    readSettings();
    setBackup('');setError('');dialog.current?.showModal();
  }
  function change(index:number,patch:Partial<TagRow>){
    setSaved(false);
    setRows(rows.map((row,i)=>i===index?{...row,...patch}:row));setError('');
  }
  function toggleTag(index:number){
    const {original,deleted}=rows[index];
    if(original&&!deleted){
      const count=l.items.filter(item=>item.tags.includes(original)).length;
      if(count){
        setPendingTag({index,name:original,count});
        tagDialog.current?.showModal();
        return;
      }
    }
    change(index,{deleted:!deleted});
  }
  return <>
    <button className="settings" title={d.settings} aria-label={d.settings} disabled={l.busy} onClick={open}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 2h4l.6 2.5 1.8.8 2.3-1.4 2.8 2.9-1.3 2.2.7 1.8 2.1.5v3.4l-2.1.5-.7 1.8 1.3 2.2-2.8 2.9-2.3-1.4-1.8.8L14 24h-4l-.6-2.5-1.8-.8-2.3 1.4-2.8-2.9L3.8 17l-.7-1.8L1 14.7v-3.4l2.1-.5.7-1.8-1.3-2.2 2.8-2.9 2.3 1.4 1.8-.8Z" transform="translate(1.2 .3) scale(.9)"/>
        <circle cx="12" cy="12" r="3.6"/>
      </svg>
    </button>
    <dialog ref={dialog} className="preferences settings-panel" aria-label={d.settings} onCancel={e=>{if(saving||copying)e.preventDefault()}}>
      <h2>{d.settings}</h2>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label={d.settings}>
          {sections.map(([key,path])=><button type="button" key={key} data-section={key}
            aria-current={section===key} onClick={()=>selectSection(key)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path}/></svg>
            {s.sections[key]}
          </button>)}
        </nav>
        <div className="settings-content">
      <form hidden={section==='import'||section==='backup'||section==='about'} id="kiln-settings" inert={saving} onChange={()=>setSaved(false)} onSubmit={async e=>{
        e.preventDefault();
        if(saving||copying||saved)return;
        setSaving(true);setError('');
        try{await l.saveSettings(rows,rate,draftPalette,power,automatic,mixed);setSaved(true)}catch(err){setError(err instanceof Error?err.message:String(err))}
        finally{setSaving(false)}
      }}>
      <div hidden={section!=='kiln'}>
      <div className="kiln-tools"><strong>{kilnName}</strong>
        <button type="button" className="add-tag" disabled={saving||copying} onClick={()=>l.profiles.manage(true)}>{d.edit}</button>
        <button type="button" className="add-tag" disabled={saving||copying} onClick={()=>l.profiles.manage(false)}>{s.addKiln}</button>
      </div>
      {l.profiles.active.serial&&<p>SN {l.profiles.active.serial}</p>}
        <label>{s.power}
          <input type="text" inputMode="decimal" value={power} onChange={e=>{setPower(e.target.value);setError('')}}/>
        </label>
        <p>{s.powerHelp}</p>
        <label>{s.rate}
          <input type="text" inputMode="decimal" placeholder={s.example} value={rate} onChange={e=>{setRate(e.target.value);setError('')}}/>
        </label>
        <p>{s.rateHelp}</p>
      </div>
      <div hidden={section!=='compare'}>
        <h3>{comparison.title}</h3>
        <label className="kind-check"><input type="checkbox" checked={mixed} onChange={e=>setMixed(e.target.checked)}/>{s.mixed}</label>
        <div className="palette">{draftPalette.map((color,i)=><label key={i}>{i?comparison.b:comparison.a}
          <input type="color" value={color} onChange={e=>setDraftPalette(draftPalette.map((v,k)=>i===k?e.target.value:v))}/>
        </label>)}
        <button type="button" className="add-tag" onClick={()=>{setSaved(false);setDraftPalette(defaultPalette)}}>{s.reset}</button></div>
        </div><div hidden={section!=='tags'} className="settings-tags">
        <h3>{s.tags}</h3><p>{s.mark}{!mixed&&' '+s.require}</p>
        <p>{s.renameHelp}</p>
        <label className="kind-check" title={s.autoHelp}>
          <input type="checkbox" checked={automatic} onChange={e=>setAutomatic(e.target.checked)}/>
          {s.auto}
        </label>
        <div className="tag-rows">{rows.map((r,i)=><div className="tag-row" key={i}>
          <input type="color" aria-label={s.colour+' – '+r.name} disabled={r.deleted} value={r.color} onChange={e=>change(i,{color:e.target.value})}/>
          <input type="text" aria-label={s.tagName+' '+(i+1)} disabled={r.deleted} placeholder={s.newTag} value={r.name} onChange={e=>change(i,{name:e.target.value})}/>
          <label className="kind-check"><input type="checkbox" checked={!!r.isType} disabled={r.deleted} onChange={e=>change(i,{isType:e.target.checked})}/>{s.type}</label>
          <button type="button" onClick={()=>toggleTag(i)}>{r.deleted?s.undo:s.delete}</button>
        </div>)}</div>
        <button type="button" className="add-tag" onClick={()=>{
          setSaved(false);setRows([...rows,{name:'',color:'#397ba5'}]);
          requestAnimationFrame(()=>dialog.current?.querySelector<HTMLInputElement>('.tag-row:last-child input[type=text]')?.focus());
        }}>{s.addTag}</button>
        {rows.some(r=>r.deleted&&r.original)&&<p>{s.pending}</p>}
        </div>
      </form>
      {section==='about'&&<section className="about-naby">
        <h2>Naby</h2>
        <p>{app.version} {l.profiles.info?.[0]} <button type="button" className="add-tag" onClick={()=>{
          const modal=licenseDialog.current!;
          modal.showModal();
          modal.querySelector('pre')!.scrollTop=0;
        }}>{app.license}</button></p>
        <Contact/>
        <h3>{app.controllers}</h3><p>{app.support}</p>
        <h3>{app.database}</h3><code>{l.profiles.info?.[1]}</code>
        <h3>{app.calculation}</h3><p>{app.estimate}</p>
      </section>}
      <div hidden={section!=='import'}><FolderSettings inbox={l.profiles.inbox}/></div>
      <div className="backup" hidden={section!=='backup'}>
        <div>
        <h3>{s.backups}</h3>
        <p>{s.backupHelp}</p>
        </div>
        <button type="button" className="toggle" disabled={saving||copying} onClick={createBackup}>{copying?s.creating:s.backup}</button>
        <Restore disabled={saving||copying||l.busy} restored={l.profiles.restored}/>
        {backup&&<p role="status">{backup}</p>}
      </div>
        </div>
      </div>
      {error&&<p role="alert">{error}</p>}
      <div className="settings-actions">
      <button type="button" hidden={section!=='kiln'} className="remove-kiln" disabled={saving||copying||l.busy} onClick={()=>{
        setTyped('');setDeleteError('');setBackup('');confirmation.current?.showModal();
      }}>{s.remove}</button>
      <div className="labels">
        <button type="button" disabled={saving||copying} onClick={()=>dialog.current?.close()}>{saved||section==='about'?d.close:d.cancel}</button>
        <button hidden={section==='about'} form="kiln-settings" disabled={saving||copying||saved} className="save" data-saved={saved} aria-live="polite">
          {saved&&<svg aria-hidden="true" viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m3 10 5 5 9-10"/></svg>}
          {saved?s.savedSettings:d.save}
        </button>
      </div>
      </div>
    </dialog>
    <dialog ref={licenseDialog} className="preferences license-dialog" aria-labelledby="license-title">
      <h2 id="license-title">{app.license}</h2>
      <pre tabIndex={0}>{licenseText}</pre>
      <div className="labels"><button type="button" onClick={()=>licenseDialog.current?.close()}>{d.close}</button></div>
    </dialog>
    <dialog ref={tagDialog} className="preferences confirm-tag" aria-labelledby="delete-tag-title">
      <h2 id="delete-tag-title">{s.confirmTag.replace('{name}',()=>pendingTag?.name??'')}</h2>
      <p>{s.tagCount} <strong>{pendingTag?.count}</strong>.</p>
      <p>{s.deleteHelp}</p>
      <div className="labels">
        <button type="button" onClick={()=>tagDialog.current?.close()}>{d.cancel}</button>
        <button type="button" className="erase" onClick={()=>{
          if(pendingTag)change(pendingTag.index,{deleted:true});
          tagDialog.current?.close();
        }}>{s.deleteTag}</button>
      </div>
    </dialog>
    <dialog ref={confirmation} className="preferences confirm-kiln" aria-labelledby="remove-title"
      onCancel={e=>{if(saving||copying)e.preventDefault()}}>
      <h2 id="remove-title">{s.confirmKiln.replace('{name}',()=>kilnName)}</h2>
      <strong>{s.count} {l.items.length}.</strong>
      <p>{s.warning}</p>
      {l.profiles.list.length===1&&<p>{s.last}</p>}
      <div className="backup-offer">
        <p>{s.recommend}</p>
        <button type="button" className="toggle" disabled={saving||copying} onClick={createBackup}>
          {copying?s.creating:s.backup}
        </button>
        {backup&&<p role="status">{backup}</p>}
      </div>
      <label>{s.typeName.replace('{name}',()=>confirmationName)}
        <input type="text" autoComplete="off" disabled={saving||copying} value={typed} onChange={e=>setTyped(e.target.value)}/>
      </label>
      {deleteError&&<p role="alert">{deleteError}</p>}
      <div className="labels">
        <button type="button" disabled={saving||copying} onClick={()=>confirmation.current?.close()}>{d.cancel}</button>
        <button type="button" className="erase" disabled={!canDelete||saving||copying} onClick={async()=>{
          if(!canDelete||saving||copying)return;
          setSaving(true);
          try{await l.profiles.removeKiln(l.profiles.active.name,l.items.length)}
          catch(e){setDeleteError(s.deleteError+' '+String(e));setSaving(false)}
        }}>{saving?s.deleting:s.forever}</button>
      </div>
    </dialog>
  </>
}
