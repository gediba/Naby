export function formatMinutes(minutes:number){
  const rounded=Math.round(Math.abs(minutes));
  return Math.floor(rounded/60)+':'+String(rounded%60).padStart(2,'0');
}

export const timeFmt=(hours:number)=>formatMinutes(hours*60);
export const elapsedTime=(ms:number)=>formatMinutes(ms/60000);

const euros=new Intl.NumberFormat('lt-LT',{minimumFractionDigits:2,maximumFractionDigits:2});
const englishEuros=new Intl.NumberFormat('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});

export function money(kWh:number,cents:number,locale:string){
  const value=kWh*cents/100;
  return locale==='en-GB'?'€'+englishEuros.format(value):euros.format(value)+' €';
}

export function cost(kWh:number,cents:number|null,locale:string){
  return cents===null?'':' ('+money(kWh,cents,locale)+')';
}
