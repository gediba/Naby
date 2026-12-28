import assert from 'node:assert/strict';
import {cost,elapsedTime,formatMinutes,money,timeFmt} from '../src/format.ts';

for(const [seconds,expected] of [
  [0,'0:00'],[29,'0:00'],[30,'0:01'],[580,'0:10'],
  [3570,'1:00'],[14400,'4:00'],[90000,'25:00']
]){
  assert.equal(formatMinutes(seconds/60),expected);
  assert.equal(timeFmt(seconds/3600),expected);
  assert.equal(elapsedTime(seconds*1000),expected);
}
assert.equal(elapsedTime(-580000),'0:10');
for(const [locale,expected] of [['lt-LT','2,50\u00a0€'],['en-GB','€2.50']]){
  assert.equal(cost(10,null,locale),'');
  assert.equal(money(10,25,locale),expected);
  assert.equal(cost(10,25,locale),' ('+expected+')');
}
console.log('Duration and cost formatting OK');
