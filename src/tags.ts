export const defaults:Record<string,string>={bisque:'#e19775',glaze:'#d373d0',luster:'#f0e924',experiment:'#f24040'};
export type Colors=Record<string,string>;
export function shade(colors:Colors,tag:string){
  return Object.prototype.hasOwnProperty.call(colors,tag)?colors[tag]:tag==='glazūra'?defaults.glaze:'#64748b';
}
export const defaultPalette=['#236bb2','#c520b8'];

export function tagStyle(colors:Colors,t:string,history=false){
  const c=shade(colors,t);
  if(history)return {backgroundColor:'color-mix(in srgb, '+c+' 32%, white)',boxShadow:'inset 3px 0 '+c,color:'#11273b'};
  const accent=4;
  return {backgroundColor:c+'20',borderColor:c+'70',boxShadow:'inset '+accent+'px 0 '+c,color:'#142d43'};
}
export function parseLabels(text:string,choices:string[]){
  const known=new Map(choices.map(t=>[t.toLowerCase(),t]));
  return text.split(',').map(t=>t.trim().toLowerCase()).filter(Boolean).map(t=>known.get(t)??t);
}
