import assert from "node:assert/strict";
import { estimate, pageTarget } from "./controls.ts";
import { curve, keymap } from "./catalog.ts";

let last = 0;
for (let mv=3200; mv<=4350; mv++) {
  const level = estimate(mv,-1);
  assert.ok(Number.isInteger(level) && level>=last && level<=100);
  last=level;
}
for (const [i,mv] of curve.slice(0,8).entries()) assert.equal(estimate(mv,-1),i*10);
for (const mv of [4111,4115,4116,4119,4177]) assert.equal(estimate(mv,93),100);
assert.equal(estimate(-1,100),-1);
assert.equal(estimate(4105,100),100);
assert.ok(estimate(4103,100)<100);

for (const start of [0,240]) {
  const sign=start===0?-1:1;
  function check(distance:number, speed:number, short:boolean, turn:boolean) {
    assert.equal(pageTarget(start,sign*distance,sign*speed,short),turn?240-start:start);
  }
  check(72,12,true,true);
  check(71,24,true,false);
  check(110,0,false,false);
  check(120,0,false,true);
  check(27,450,true,true);
  check(20,600,true,false);
  check(-80,-400,true,false);
}
const available=keymap.flat().join("")+" ";
for (let code=32; code<127; code++) assert.ok(available.includes(String.fromCharCode(code)));
for (const page of keymap) for (const row of page) assert.equal(row.length,10);
