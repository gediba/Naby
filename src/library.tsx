import {localError,useMessages} from './i18n';
import type {Kilns} from './kilns';
import {defaultPalette,defaults,parseLabels,type Colors} from './tags';
import {type ImportFile} from './inbox';
import {useEffect,useRef,useState,useMemo,useCallback} from 'react';
import {invoke,isTauri} from '@tauri-apps/api/core';
import {atPower,referenceKW,parseNtlog,type Firing} from './ntlog';

import {settingsPlan,type TagRow} from './settings';
import {heating} from './heating';
export const desktop=isTauri();
type Info={hours:number;programKey?:string|null;comment?:string;name:string;date:string;temp:number;energy:number;tags:string[]};
export type Item=Info & {id:number;match?:{count:number;total:number;target:number}};
function summary(f:Firing):Info{
  const stamp=f.startedAt??f.points[0].timestamp;
  return {hours:f.durationHours,programKey:heating(f)?.key??null,name:f.name,date:stamp.replace(/^(\d+)\.(\d+)\.(\d+)/,'$3-$2-$1'),temp:f.maxTemp,energy:f.totalKWh,tags:[]};
}
function parse(bytes:Uint8Array,name:string,fallbackName?:string){
  return parseNtlog(new TextDecoder().decode(bytes),name,referenceKW,fallbackName);
}
export async function read(kiln:number,id:number,activate=false,fallbackName?:string){
  const [name,data]=await invoke<[string,number[]]>('read_firing',{kiln,id,activate});
  return parse(new Uint8Array(data),name,fallbackName);
}
function store(kiln:number,id:number,info:Info){
  return invoke('edit_firing',{kiln,id,info:JSON.stringify(info)});
}

export function useLibrary(profiles:Kilns){
  const {preferences:s,transfer:t,native,detail:d}=useMessages();
  const kiln=profiles.active.id;
  const [palette,setPalette]=useState(defaultPalette);
  const [types,setTypes]=useState<string[]|null>(null);
  const [colors,setColors]=useState<Colors>(defaults);
  const [cents,setCents]=useState<number|null>(null);
  const [ratedKW,setRatedKW]=useState(referenceKW);
  const [mixedTypes,setMixedTypes]=useState(false);
  const [autoTags,setAutoTags]=useState(true);
  async function saveSettings(rows:TagRow[],rate:string,palette:string[],power:string,automatic:boolean,mixed:boolean){
    const text=power.trim().replace(',','.');
    const ratedKw=Number(text);
    if(!/^\d+(?:\.\d+)?$/.test(text)||!Number.isFinite(ratedKw)||ratedKw<=0)
      throw Error(s.powerError);
    const plan=settingsPlan(rows,rate,s);
    const updates:[number,string][]=[];
    const next=items.map(item=>{
      const tags=plan.remap(item.tags);
      if(tags.length===item.tags.length&&tags.every((t,i)=>t===item.tags[i]))return item;
      const updated={...item,tags};
      updates.push([item.id,JSON.stringify(updated)]);
      return updated;
    });
    await invoke('save_settings',{kiln,colors:plan.colors,cents:plan.cents,updates,types:plan.types,palette,ratedKw,autoTags:automatic,mixedTypes:mixed});
    setMixedTypes(mixed);
    setAutoTags(automatic);
    setRatedKW(ratedKw);
    setPalette(palette);
    setTypes(plan.types);setColors(plan.colors);setCents(plan.cents);setItems(next);filter(plan.remap(filters));
  }
  const [items,setItems]=useState<Item[]>([]);
  const [id,setId]=useState<number>();
  const [firing,setFiring]=useState<Firing|null>(null);
  const [error,setError]=useState('');
  const [query,search]=useState('');
  const [filters,filter]=useState<string[]>([]);
  const [busy,setBusy]=useState(true);
  const lock=useRef(true);
  const current=items.find(i=>i.id===id);
  function reset(){search('');filter([])}
  async function run(action:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{await action()}catch(e){setError(localError(e,native))}
    finally{lock.current=false;setBusy(false)}
  }
  async function refresh(selected?:number){
    const rows=await invoke<[number,string|null][]>('history',{kiln});
    const list:Item[]=[];
    const next=selected??rows[0]?.[0];
    let opened:Firing|null=null;
    for(const [key,json] of rows){
      const data=key===next||!json ? await read(kiln,key,false,t.unnamed) : null;
      if(key===next)opened=data;
      const info:Info=json?JSON.parse(json):summary(data!);
      if(info.programKey===undefined||info.hours===undefined){
        const source=data??await read(kiln,key,false,t.unnamed);
        info.hours=source.durationHours;
        info.programKey=heating(source)?.key??null;
        await store(kiln,key,info);
      }else if(!json)await store(kiln,key,info);
      list.push({...info,id:key});
    }
    setItems(list.sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id));
    setId(next);setFiring(opened);
  }
  const started=useRef(false);
  useEffect(()=>{
    if(started.current)return;
    started.current=true;lock.current=false;
    void run(async()=>{
      if(desktop&&!kiln)return;
      if(desktop){await refresh(profiles.requested.current);profiles.requested.current=undefined;
        const [stored,initialized,rate,kindTags,savedPalette,kw,automatic=true,mixed=false]=await invoke<[Colors,boolean,number|null,string[],string[]|null,number,boolean,boolean]>('get_settings',{kiln});
        setMixedTypes(mixed);
        setAutoTags(automatic);
        setRatedKW(kw??referenceKW);
        if(savedPalette)setPalette(savedPalette);
        if(initialized)setTypes(kindTags);
        else if(Object.keys(stored).length)setTypes([...new Set(['bisque','glaze','luster','glazūra',...kindTags])]);
        setColors(initialized?stored:{...defaults,...stored});setCents(rate);
        return;}
      const response=await fetch('/sample.csv');
      if(response.ok)setFiring(parseNtlog(await response.text(),'20261026_99000001_0002.csv',referenceKW,t.unnamed));
    });
  },[]);
  const {notice,setNotice}=profiles;
  const [reimport,setReimport]=useState<{name:string;deleted:boolean;finish:(ok:boolean)=>void}>();
  const [mixed,setMixed]=useState<{counts:Map<string|null,number>;multiple:boolean;mismatch:string|null;owner?:string;assign:string|null;finish:(ok:boolean)=>void}>();
  const load=(files:ImportFile[],ignored:{key:string;name:string;date:string;serial:string|null}[]=[])=>run(async()=>{
    const errors:string[]=[];
    let added=0,duplicates=0,skipped=0;
    let saved:number|undefined;
    const pending:{sn:string|null;name:string;csv:Uint8Array;info:string}[]=[];
    const counts=new Map<string|null,number>();
    for(const [index,file] of files.entries()){
      try{
        setNotice(t.loading+' '+(index+1)+' / '+files.length);
        const csv=new Uint8Array(await file.arrayBuffer());
        const parsed=parse(csv,file.name,t.unnamed);
        if(!desktop){setFiring(parsed);continue}
        const [,deleted,sn]=await invoke<[string,boolean|null,string|null]>('csv_status',csv);
        if(deleted!==null){
          const proceed=await new Promise<boolean>(resolve=>setReimport({name:file.name,deleted,finish:ok=>{setReimport(undefined);resolve(ok)}}));
          if(!proceed){skipped++;continue}
        }
        pending.push({sn,name:file.name,csv,info:JSON.stringify(summary(parsed))});
        counts.set(sn,(counts.get(sn)??0)+1);
      }catch(e){errors.push(file.name+' – '+localError(e,native))}
    }
    const serials=[...counts.keys()].filter((sn):sn is string=>sn!==null);
    const currentSn=profiles.active.serial;
    const multiple=serials.length>1;
    const mismatch=currentSn&&serials.some(sn=>sn!==currentSn.toUpperCase())?currentSn:null;
    const candidate=!currentSn&&serials.length===1?serials[0]:null;
    const owner=candidate?profiles.list.find(k=>k.serial?.toUpperCase()===candidate):undefined;
    let assign=owner?null:candidate;
    if(multiple||mismatch||owner||counts.has(null)){
      setNotice('');
      const proceed=await new Promise<boolean>(resolve=>setMixed({counts,multiple,mismatch,owner:owner&&profiles.displayName(owner.name),assign,finish:ok=>{setMixed(undefined);resolve(ok)}}));
      if(!proceed)return;
    }
    if(ignored.length){
      await invoke('ignore_csv',{files:ignored});
      if(!files.length){setNotice(t.ignoredFiles+' '+ignored.length);return}
    }
    const firstName=assign?d.kiln+' '+assign:d.kiln;
    let target=kiln;
    let serial:string|null=null;
    for(const file of pending){
      try{
        const [key,isNew,bound,destination]=await invoke<[number,boolean,string|null,number]>('save_firing',{kiln:target,firstName:target?null:firstName,bindSn:file.sn===assign?assign:null,filename:file.name,csv:Array.from(file.csv),info:file.info});
        target=destination;
        if(bound){serial=bound;if(kiln)profiles.serialAssigned(bound);assign=null}
        saved=key;
        if(isNew){profiles.inbox.fresh.add(key);added++}else duplicates++;
      }catch(e){errors.push(file.name+' – '+localError(e,native))}
    }
    const extra=skipped?' · '+t.skipped+' '+skipped:'';
    const message=desktop?t.newFirings+' '+added+' · '+t.duplicates+' '+duplicates+' · '+t.errors+' '+errors.length+extra+(ignored.length?' · '+t.ignoredCount+' '+ignored.length:''):'';
    if(!kiln&&saved!==undefined){
      profiles.imported({id:target,name:firstName,serial},saved,message+(errors.length?' · '+errors.join(' • '):''));
      return;
    }
    setNotice(message);
    if(saved!==undefined){reset();await refresh(saved)}
    setError(errors.join(' • '));
  });
  const select=(key:number)=>run(async()=>{setFiring(await read(kiln,key,true,t.unnamed));setId(key)});
  const [drafts,setDrafts]=useState<Map<number,string>>(new Map());
  function draft(key:number,value?:string){
    setDrafts(previous=>{
      const next=new Map(previous);
      if(value===undefined)next.delete(key);else next.set(key,value);
      return next;
    });
  }
  const saveComment=(comment:string)=>run(async()=>{
    if(!current)return;
    const updated={...current,comment};
    await store(kiln,current.id,updated);
    setItems(items.map(i=>i.id===current.id?updated:i));
    draft(current.id);
  });
  const edit=(name:string,labels:string)=>run(async()=>{
    if(!current||!name.trim())return;
    const updated={...current,name:name.trim(),tags:[...new Set(parseLabels(labels,choices))]};
    await store(kiln,current.id,updated);
    setItems(items.map(i=>i.id===current.id?updated:i));reset();
  });
  const [deleted,setDeleted]=useState<Item|null>(null);
  const remove=()=>run(async()=>{
    if(!current)return;
    await invoke('delete_firing',{kiln,id});
    setDeleted(current);
    await refresh();
  });
  const finishDeletion=(undo:boolean)=>run(async()=>{
    if(!deleted)return;
    await invoke('finish_deletion',{kiln,id:deleted.id,undo});
    setDeleted(null);
    if(undo)await refresh(deleted.id);
    else {
      profiles.inbox.fresh.delete(deleted.id);
      draft(deleted.id);
      reset();
    }
  });
  const isType=useCallback((t:string)=>types?types.includes(t):['bisque','glaze','glazūra','luster'].includes(t.toLowerCase()),[types]);
  const typeFirst=useCallback((a:string,b:string)=>Number(isType(b))-Number(isType(a)),[isType]);
  const {tags,choices,typeTags}=useMemo(()=>{
    const tags=[...new Set(items.flatMap(i=>i.tags))].sort();
    const choices=[...new Set([...Object.keys(colors),...tags])];
    const typeTags=types??choices.filter(isType);
    return {tags:tags.sort(typeFirst),choices:choices.sort(typeFirst),typeTags};
  },[items,colors,types,isType,typeFirst]);
  // Scale only the displayed values so metadata edits never compound a power change.
  const displayItems=useMemo(()=>items.map(i=>({...i,tags:[...i.tags].sort(typeFirst),energy:i.energy*(ratedKW/referenceKW)})),[items,ratedKW,typeFirst]);
  const displayFiring=useMemo(()=>firing&&atPower(firing,ratedKW),[firing,ratedKW]);
  return {deleted,finishDeletion,mixedTypes,autoTags,reimport,mixed,profiles,kiln,ratedKW,palette,typeTags,drafts,draft,saveComment,notice,setNotice,colors,cents,saveSettings,choices,items:displayItems,current:displayItems.find(i=>i.id===id),firing:displayFiring,error,setError,load,select,edit,remove,query,search,filters,filter,tags,busy,reset};
}
export type Library=ReturnType<typeof useLibrary>;
