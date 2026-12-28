import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useMessages} from './i18n';
import {parseLabels,tagStyle} from './tags';
import type {Library} from './library';

export function FiringTitle({lib:l}:{lib:Library}){
  const {detail:d}=useMessages();
  const item=l.current!;
  const [draft,setDraft]=useState<string|null>(null);
  if(draft!==null)return <form className="rename labels" onKeyDown={e=>{if(e.key==='Escape')setDraft(null)}}
    onSubmit={async e=>{e.preventDefault();await l.edit(draft,item.tags.join(', '));setDraft(null)}}>
    <input aria-label={d.name} autoFocus onFocus={e=>e.target.select()} required value={draft} onChange={e=>setDraft(e.target.value)}/>
    <button className="save" disabled={l.busy||!draft.trim()}>{d.save}</button>
    <button type="button" onClick={()=>setDraft(null)}>{d.cancel}</button>
  </form>;
  return <div className="firing-title"><h1>{item.name}</h1>
    <button title={d.rename} aria-label={d.rename} onClick={()=>setDraft(item.name)}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 21l4.6-1 13-13a2.55 2.55 0 0 0-3.6-3.6l-13 13L3 21Z M14.5 5.9l3.6 3.6"/>
      </svg>
    </button>
  </div>
}
export function Editor({lib:l}:{lib:Library}){
  const {detail:d}=useMessages();
  const item=l.current!;
  const [editing,setEditing]=useState(false);


  const [labels,setLabels]=useState(item.tags.join(', '));
  const selected=parseLabels(labels,l.choices);
  if(!editing)return <div className="labels">{item.tags.map(t=><span key={t} style={tagStyle(l.colors,t)}>{t}</span>)}
    <button className="add-label" aria-label={d.editTags} title={d.editTags} onClick={()=>setEditing(true)}>{item.tags.length?'+/−':d.addTag}</button>
</div>;
  return <form className="editor" onSubmit={e=>{e.preventDefault();void l.edit(item.name,labels).then(()=>setEditing(false))}}>
    <label>{d.tagList}<input autoFocus value={labels} placeholder={d.tagExample} onChange={e=>setLabels(e.target.value)}/></label>
    <div className="labels">{l.choices.map(t=>
      <button type="button" key={t} style={tagStyle(l.colors,t)} aria-pressed={selected.includes(t)} onClick={()=>setLabels((selected.includes(t)?selected.filter(v=>v!==t):[...selected,t]).join(', '))}>{t}</button>)}</div>
    <div className="labels"><button disabled={l.busy} className="save">{d.save}</button>
    <button type="button" onClick={()=>{setLabels(item.tags.join(', '));setEditing(false)}}>{d.cancel}</button></div>
  </form>
}

export function DeleteFiring({lib:l}:{lib:Library}){
  const {detail:d}=useMessages();
  const dialog=useRef<HTMLDialogElement>(null);
  return <>
    <button className="trash" title={d.delete} aria-label={d.delete} disabled={l.busy} onClick={()=>dialog.current?.showModal()}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 6h18M9 6V3h6v3M5 6l1 14q0 1 1 1h10q1 0 1-1l1-14M10 10v7m4-7v7"/>
      </svg>
    </button>
    <dialog ref={dialog} className="preferences" aria-label={d.deleteTitle}>
      <h2>{d.confirm.replace('{name}',()=>l.current?.name??'')}</h2>
      <div className="labels">
        <button onClick={()=>dialog.current?.close()}>{d.cancel}</button>
        <button className="danger" disabled={l.busy} onClick={()=>{dialog.current?.close();void l.remove()}}>{d.yes}</button>
      </div>
    </dialog>
  </>
}

export function DeletionResult({lib:l}:{lib:Library}){
  const {detail:d}=useMessages();
  const modal=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{modal.current?.showModal()},[]);
  return <dialog ref={modal} className="preferences deletion-result" aria-labelledby="deleted-title" onCancel={e=>e.preventDefault()}>
    <h2 id="deleted-title">{d.deletedTitle}</h2>
    <p>{l.deleted?.name} · {l.deleted?.date.slice(0,10)}</p>
    {l.error&&<p role="alert">{l.error}</p>}
    <div className="labels">
      <button disabled={l.busy} onClick={()=>void l.finishDeletion(true)}>{d.undoDeletion}</button>
      <button className="save" disabled={l.busy} onClick={()=>void l.finishDeletion(false)}>{d.ok}</button>
    </div>
  </dialog>
}

export function CommentField({lib:l}:{lib:Library}){
  const {detail:d}=useMessages();
  const item=l.current!;
  const saved=item.comment??'';
  const editing=l.drafts.has(item.id);
  const text=l.drafts.get(item.id)??saved;
  const modal=useRef<HTMLDialogElement>(null);
  const wasEditing=useRef(false);
  const preview=useRef<HTMLSpanElement>(null);
  const [clipped,setClipped]=useState(false);
  const firstLine=saved.trim().split(/[\r\n]/,1)[0];
  const multiline=firstLine!==saved.trim();
  useLayoutEffect(()=>{
    const el=preview.current!;
    const line=el.closest('.note-line')!;
    const measure=()=>{
      const more=el.nextElementSibling;
      const available=Math.min(parseFloat(getComputedStyle(el).maxWidth),el.clientWidth+(more?more.getBoundingClientRect().width+6:0));
      setClipped(el.scrollWidth>available+0.5);
    };
    const observer=new ResizeObserver(measure);
    observer.observe(line);
    measure();
    return ()=>observer.disconnect();
  },[saved,d]);
  useEffect(()=>{
    if(wasEditing.current&&!editing)modal.current?.close();
    wasEditing.current=editing;
  },[editing]);
  function open(edit=false){
    if(edit||!saved.trim())l.draft(item.id,saved);
    modal.current?.showModal();
  }
  function close(){
    if(l.busy)return;
    if(editing)l.draft(item.id);
    modal.current?.close();
  }
  return <>
    <div className="note-line">
      <button className="note-preview" disabled={l.busy} onClick={()=>open()}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h16v13l-5 5H4z M15 21v-5h5M8 8h8M8 12h5"/></svg>
        <span ref={preview}>{firstLine||d.addComment}{multiline&&'…'}</span>
        {firstLine&&(multiline||clipped)&&<b className="note-more">{d.more}</b>}
      </button>
      <button className="note-edit" aria-label={d.editComment} disabled={l.busy} onClick={()=>open(true)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21l4.6-1 13-13a2.55 2.55 0 0 0-3.6-3.6l-13 13L3 21Z M14.5 5.9l3.6 3.6"/></svg>
      </button>
    </div>
    <dialog ref={modal} className="preferences note-modal" aria-label={d.commentTitle} onCancel={e=>{e.preventDefault();close()}}>
      <h2>{d.commentTitle}</h2>
      {editing?<textarea autoFocus aria-label={d.comment} placeholder={d.write} value={text}
        readOnly={l.busy} onChange={e=>l.draft(item.id,e.target.value)}
        onKeyDown={e=>{if(e.key==='Enter'&&e.ctrlKey&&!l.busy&&text!==saved){e.preventDefault();void l.saveComment(text)}}}/>
        :<p className="full-note">{saved}</p>}
      {editing&&l.error&&<p role="alert">{l.error}</p>}
      <div className="labels">
        <button disabled={l.busy} onClick={close}>{editing?d.cancel:d.close}</button>
        {editing?text!==saved&&<button className="save commit" title="Ctrl + Enter" disabled={l.busy} onClick={()=>void l.saveComment(text)}>{d.save}</button>
          :<button className="save" onClick={()=>l.draft(item.id,saved)}>{d.edit}</button>}
      </div>
    </dialog>
  </>
}
