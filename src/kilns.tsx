import {kilnLabel,useMessages,type messages} from './i18n';
import {invoke,isTauri} from '@tauri-apps/api/core';
import {useEffect,useRef,useState} from 'react';
import {settingsPlan} from './settings';
import {referenceKW} from './ntlog';
import {useInbox} from './inbox';

type Kiln={id:number,name:string,serial:string|null};
const empty:Kiln={id:0,name:'',serial:null};
type Prompt={edit:boolean,finish:(result?:Kiln)=>void};

export function useKilns(text:typeof messages.lt,languageReady:boolean){
  const s=text.preferences;
  const [info,setInfo]=useState<[string,string]>();
  const inbox=useInbox(text,languageReady&&!!info);
  const [list,setList]=useState<Kiln[]>([]);
  const [id,select]=useState(1);
  const [error,setError]=useState('');
  const [prompt,ask]=useState<Prompt>();
  const displayName=(name:string)=>kilnLabel(name,list,text.detail.kiln);
  const active=list.find(k=>k.id===id)??list[0]??empty;
  useEffect(()=>{
    if(isTauri())Promise.all([invoke<Kiln[]>('kilns'),invoke<[string,string,number|null]>('app_info')]).then(async ([profiles,app])=>{
      setInfo([app[0],app[1]]);
      const initial=profiles.find(k=>k.id===app[2])??profiles[0];
      select(initial?.id??0);
      if(profiles.length>1&&initial.name==='Krosnis 1'&&!initial.serial){
        const recent=await invoke<number|null>('populated_kiln',{kiln:initial.id});
        if(recent)select(recent);
      }
      setList(profiles);
    }).catch(e=>setError(String(e)));
    else setList([{...empty,id:1,name:'Krosnis 1'}]);
  },[]);
  const [notice,setNotice]=useState('');
  const [revision,setRevision]=useState(0);
  async function restored(saved:string|null,message?:string){
    if(!message)inbox.fresh.clear();
    try{
      const fresh=await invoke<Kiln[]>('kilns');
      setList(fresh);
      setRevision(n=>n+1);
      switchTo((message&&active.id)||fresh[0]?.id||0,(message??s.restored)+(saved?' '+s.previous+' '+saved:''));
    }catch{window.location.reload()}
  }
  const requested=useRef<number|undefined>(undefined);
  function switchTo(id:number,message='',firing?:number){
    requested.current=firing;
    setNotice(message);
    select(id);
    if(id&&isTauri())void invoke('remember_kiln',{kiln:id}).catch(e=>setNotice(String(e)));
  }
  function manage(edit:boolean){
    ask({edit,finish:k=>{if(k&&!edit)switchTo(k.id)}});
  }
  async function removeKiln(name:string,count:number){
    const next=await invoke<number>('delete_kiln',{kiln:active.id,name,count});
    const remaining=list.filter(k=>k.id!==active.id);
    setList(remaining);
    switchTo(next,s.removed.replace('{name}',()=>displayName(name)));
  }
  const modal=prompt&&<ProfileDialog {...{prompt,list,active}} close={k=>{
    if(k)setList(prev=>prev.some(v=>v.id===k.id)?prev.map(v=>v.id===k.id?k:v):[...prev,k]);
    ask(undefined);
    prompt.finish(k);
  }}/>;
  function serialAssigned(serial:string){
    setList(prev=>prev.map(k=>k.id===active.id?{...k,serial}:k));
  }
  function imported(profile:Kiln,selected:number,message:string){
    setList([profile]);
    switchTo(profile.id,message,selected);
  }
  return {imported,info,serialAssigned,requested,displayName,inbox,notice,setNotice,list,active,error,switchTo,manage,removeKiln,modal,restored,revision};
}
export type Kilns=ReturnType<typeof useKilns>;

function ProfileDialog({prompt,list,active,close}:{prompt:Prompt,list:Kiln[],active:Kiln,close:(k?:Kiln)=>void}){
  const {preferences:s,detail:d}=useMessages();
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal()},[]);
  const {edit}=prompt;
  const initial=edit?active:empty;
  const displayName=(name:string)=>kilnLabel(name,list,d.kiln);
  const initialName=displayName(initial.name);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  async function save(profile:Kiln,power=referenceKW,rate=''){
    if(list.some(k=>k.id!==profile.id&&[k.name,displayName(k.name)].some(n=>n.toLowerCase()===profile.name.toLowerCase())))
      return setError(s.used);
    if(profile.serial&&list.some(k=>k.id!==profile.id&&k.serial===profile.serial))
      return setError(s.serialUsed);
    setSaving(true);
    try{
      const id=await invoke<number>('save_kiln',{profile,power,cents:settingsPlan([],rate,s).cents});
      close({...profile,id});
    }catch(e){setError(String(e));setSaving(false)}
  }
  return <dialog className="preferences kiln-dialog" ref={dialog} onCancel={e=>{e.preventDefault();if(!saving)close()}}>
    <h2>{edit?s.profile:s.newKiln}</h2>
    {!edit&&<p>{s.switchHelp}</p>}
    <form onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      const value=(key:string)=>String(data.get(key)??'').trim();
      const power=edit?referenceKW:Number(value('power').replace(',','.'));
      if(!value('name'))return setError(s.required);
      if(!Number.isFinite(power)||power<=0)
        return setError(s.positive);
      void save({id:initial.id,name:value('name')===initialName?initial.name:value('name'),serial:value('serial').toUpperCase()||null},power,value('rate'));
    }}>
        <label>{s.name}<input type="text" name="name" required maxLength={150} defaultValue={initialName}/></label>
        <label>{s.serial}<input type="text" name="serial" placeholder="Furnace-SN" defaultValue={initial.serial??''}/></label>
        {!edit&&!active.id&&<label>{s.rate}<input type="text" name="rate" inputMode="decimal" placeholder={s.example}/></label>}
        {!edit&&<label>{s.kw}<input type="text" required name="power" inputMode="decimal" defaultValue={referenceKW}/></label>}
      {error&&<p role="alert">{error}</p>}
      <div className="labels"><button type="button" disabled={saving} onClick={()=>close()}>{d.cancel}</button>
        <button className="save" disabled={saving}>{edit?d.save:s.add}</button>
      </div>
    </form>
  </dialog>
}
