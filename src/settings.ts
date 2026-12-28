import lt from './locales/lt.json';
export type TagRow={original?:string;name:string;color:string;deleted?:boolean;isType?:boolean};
export function settingsPlan(rows:TagRow[],rate:string,s=lt.preferences){
  const text=rate.trim().replace(',','.');
  const cents=text===''?null:Number(text);
  if(text&&(!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)||!Number.isFinite(cents)))
    throw Error(s.rateError);
  const names=new Set<string>();
  const colors=new Map<string,string>();
  const changes=new Map<string,string>();
  for(const row of rows){
    if(row.deleted)continue;
    const name=row.name.trim();
    if(!name||name.includes(','))throw Error(s.tagError);
    const key=name.toLowerCase();
    if(names.has(key))throw Error(s.duplicate.replace('{name}',()=>name));
    names.add(key);
    colors.set(name,row.color);
    if(row.original)changes.set(row.original,name);
  }
  return {types:rows.filter(r=>r.isType&&!r.deleted).map(r=>r.name.trim()),cents,colors:Object.fromEntries(colors),remap:(tags:string[])=>tags.map(t=>changes.get(t)).filter((t):t is string=>!!t)};
}
