import {chromium} from 'playwright-core';
import {build} from 'esbuild';
import assert from 'node:assert/strict';
import {styles} from './styles.mjs';
const app=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
import {createRoot} from 'react-dom/client';
import {useState} from 'react';
import {History} from './src/history';
function Test(){
 const [query,search]=useState(''),[filters,filter]=useState([]);
 return <History lib={{profiles:{active:{name:"Test"},inbox:{fresh:new Set()}},items:window.data,colors:{},tags:['odd','last'],query,search,filters,filter,cents:25,select:()=>{}}}/>;
}
createRoot(document.querySelector('#root')).render(<Test/>);`},jsx:'automatic',write:false,bundle:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 page.setDefaultTimeout(4000);
 page.on('pageerror',e=>console.error(e.message));
 await page.setContent('<div id="root"></div>');
 await page.addStyleTag({content:styles});
 for(const n of [50,1000,5000]){
 await page.evaluate(n=>window.data=Array.from({length:n},(_,i)=>({id:i,name:'Firing '+i,date:new Date(Date.UTC(2026,11,30-i)).toISOString(),temp:1225,hours:13+34/60,energy:64.8,tags:i===n-1?['odd','last']:i%2?['odd','extra long sample tag','another']:[]})),n);
 await page.evaluate(()=>window.data[0].tags=['bisque','experiment']);
 await page.evaluate(()=>window.data[1].tags=['bisque','luster','experiment']);
 if(n!==50)await page.evaluate(()=>document.querySelector('#root').replaceWith(Object.assign(document.createElement('div'),{id:'root'})));
 await page.addScriptTag({content:app.outputFiles[0].text});
 const cards=page.locator('.entry');
 await cards.first().waitFor();
 assert.ok(!(await cards.first().innerText()).includes('€'));
 const metrics=cards.first().locator('.entry-metrics');
 assert.equal(await metrics.locator(':scope > span').last().textContent(),'13:34');
 assert.ok(await metrics.evaluate(el=>el.offsetHeight<30&&el.scrollWidth<=el.clientWidth));
 assert.ok(await page.locator('.library').evaluate(el=>el.clientWidth>=310));
 assert.ok(await cards.first().locator('time').evaluate(el=>{
   const day=el.firstChild,original=day.textContent;
   const range=document.createRange();
   let fits=true;
   for(let i=1;i<=31;i++){
     day.textContent=String(i).padStart(2,'0');
     range.selectNodeContents(day);
     fits&&=range.getClientRects().length===1&&range.getBoundingClientRect().right<=el.getBoundingClientRect().right-5;
   }
   day.textContent=original;
   return fits;
 }));
 const aligned=await cards.first().evaluate(card=>{
   card.style.width='245px';
   const [date,a,b]=[...card.querySelectorAll('time,.labels span')].map(e=>e.getBoundingClientRect());
   card.style.width='';
   return a.left>date.right&&a.top===b.top&&a.height===16&&b.height===16;
 });
 assert.ok(aligned);
 assert.ok(await cards.nth(1).evaluate(card=>{
   card.style.width='245px';
   const [date,a,b,c]=[...card.querySelectorAll('time,.labels span')].map(e=>e.getBoundingClientRect());
   card.style.width='';
   return a.left>date.right&&b.top===a.top&&(c.top===a.top||c.left===a.left);
 }));
 const count=await cards.count();
 assert(count>1&&count<30);
 console.log(n,count);
 const month=page.locator('.month button').first();
 await month.click();
 assert.equal(await month.getAttribute('aria-expanded'),'false');
 await page.locator('.year button').first().click();
 await page.locator('input[type=search]').fill('Firing 0');
 await page.getByText('Firing 0',{exact:true}).waitFor();
 await page.locator('input[type=search]').fill('');
 await page.locator('.year button').first().click();
 await month.click();
 const list=page.locator('.timeline');
 await list.evaluate(e=>e.scrollTop=950);
 await page.waitForTimeout(200);
 const y=(await list.boundingBox()).y;
 assert(Math.abs((await page.locator('.year button').first().boundingBox()).y-y)<2);
 assert(Math.abs((await month.boundingBox()).y-y-38)<2);
 if(n===5000){
   for(const offset of [4100,54000,190000,399000]){
     await list.evaluate((e,y)=>e.scrollTop=y,offset);
     await page.waitForTimeout(180);
     const state=await list.evaluate(e=>{
       const bounds=e.getBoundingClientRect();
       const at=d=>document.elementFromPoint(bounds.left+55,bounds.top+d);
       const date=at(90).closest('.entry')?.querySelector('time')?.dateTime;
       return [at(15).closest('button')?.innerText,at(52).closest('button')?.innerText,date];
     });
     console.log(offset,state);
     if(state[2]){
       assert(state[0].includes(state[2].slice(0,4)));
       const m=new Date(state[2]).toLocaleString('lt-LT',{month:'long',timeZone:'UTC'});
       assert(state[1].toLowerCase().includes(m));
     }
   }
 }
 await list.evaluate(e=>e.scrollTop=e.scrollHeight);
 await page.getByText('Firing '+(n-1),{exact:true}).waitFor();
 await page.locator('.filter-icon').click();
 for(const t of ['odd','last'])await page.locator('.filter-menu').getByText(t,{exact:true}).click();
 await page.waitForTimeout(120);
 assert.equal(await cards.count(),1);
 assert.equal(await cards.locator('b').textContent(),'Firing '+(n-1));
 }
}finally{await browser.close()}
