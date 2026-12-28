import * as echarts from 'echarts';
import {invoke,isTauri} from '@tauri-apps/api/core';

// SVG images cannot load external resources. Embed the local application fonts.
async function imageStyles(){
  const rules=Array.from(document.styleSheets).flatMap(sheet=>Array.from(sheet.cssRules));
  const css=await Promise.all(rules.map(async rule=>{
    if(rule instanceof CSSMediaRule)return matchMedia(rule.conditionText).matches?
      Array.from(rule.cssRules,r=>r.cssText).join('\n'):'';
    if(!(rule instanceof CSSFontFaceRule))return rule.cssText;
    const url=rule.cssText.match(/url\("([^"]+)"\)/)?.[1];
    if(!url||url.startsWith('data:'))return rule.cssText;
    const response=await fetch(new URL(url,rule.parentStyleSheet?.href??document.baseURI));
    if(!response.ok)throw Error('Font');
    const blob=await response.blob();
    const data=await new Promise<string>((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result));
      reader.onerror=reject;
      reader.readAsDataURL(blob);
    });
    return rule.cssText.replace(url,data);
  }));
  return css.join('\n');
}

export async function exportCurve(el:HTMLElement,title:string,date:string|null,comment:string|undefined,label:string){
  const source=el.closest<HTMLElement>('.content')!;
  const chart=echarts.getInstanceByDom(el)!;
  const width=source.offsetWidth;
  const copy=source.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('dialog,.overview-actions,.graph-foot,.note-edit,.note-more').forEach(n=>n.remove());
  const heading=document.createElement('h1');
  heading.textContent=title;
  copy.querySelector('.identity-title')!.replaceChildren(heading);
  if(!date)copy.querySelectorAll('.day-badge,.overview-right').forEach(n=>n.remove());
  if(comment?.trim())copy.querySelector('.note-preview span')!.textContent=comment;
  else copy.querySelector('.note-line')?.remove();
  copy.querySelectorAll<HTMLElement>('.curve-legend [aria-pressed=false]').forEach(n=>n.style.display='none');
  const graph=copy.querySelector<HTMLElement>('.graph')!;
  const plot=new Image();
  plot.src=chart.getDataURL({type:'png',pixelRatio:2,backgroundColor:'#fff'});
  graph.replaceChildren(plot);
  graph.style.height=el.offsetHeight+'px';
  const frame=document.createElement('div');
  frame.className='analysis png-details';
  frame.style.width=width+'px';
  frame.append(copy);
  const css=await imageStyles();
  await document.fonts.ready;
  const outer=document.createElement('div');
  outer.style.cssText='position:fixed;left:-100000px;top:0;pointer-events:none';
  outer.inert=true;
  outer.append(frame);
  document.body.append(outer);
  let height:number;
  try{
    height=frame.offsetHeight;
  }finally{outer.remove()}
  const style=document.createElement('style');
  style.textContent=css;
  frame.prepend(style);
  const html=new XMLSerializer().serializeToString(frame);
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width*2+'" height="'+height*2+'" viewBox="0 0 '+width+' '+height+'"><foreignObject width="100%" height="100%">'+html+'</foreignObject></svg>';
  const picture=new Image();
  picture.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  await picture.decode();
  const image=document.createElement('canvas');
  image.width=width*2;
  image.height=height*2;
  const ctx=image.getContext('2d')!;
  ctx.fillStyle=getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim();
  ctx.fillRect(0,0,image.width,image.height);
  ctx.drawImage(picture,0,0);
  const filename=date?'Naby-'+date.replace(/[: ]/g,'-')+'.png':'Naby.png';
  const blob=await new Promise<Blob>((resolve,reject)=>image.toBlob(b=>b?resolve(b):reject(Error('PNG')),'image/png'));
  if(isTauri())return invoke<boolean>('export_png',{title:label,filename,bytes:Array.from(new Uint8Array(await blob.arrayBuffer()))});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);
  link.download=filename;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  return true;
}
