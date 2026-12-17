import { preview } from "./preview.js";
import assert from "node:assert/strict";
import { createSpring, estimate, pageTarget, panelCommit, panelHandle, rubberBand } from "./controls.ts";
import { curve, keymap, tiles, words } from "./catalog.ts";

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

for (const [id,handle,opposite] of [["settings",9,278],["quick",278,9]] as const) {
  assert.ok(panelHandle(id,handle,true));
  assert.ok(!panelHandle(id,opposite,true));
  assert.ok(panelCommit(false,10,0,panelHandle(id,handle)));
  assert.ok(!panelCommit(false,10,0,panelHandle(id,opposite)));
  assert.ok(!panelCommit(false,-10,0,panelHandle(id,handle)));
}
assert.ok(!panelHandle("settings",30,true));
assert.ok(!panelHandle("quick",255,true));
assert.ok(!panelHandle("network",9,true));
assert.equal(panelCommit(false,18,0,false),true);
assert.equal(panelCommit(false,17,0,false),false);
assert.equal(panelCommit(false,10,0,true),true);
assert.equal(panelCommit(false,10,250,false),true);
assert.equal(panelCommit(false,8,600,false),false);
assert.equal(panelCommit(false,-50,600,true),false);
assert.equal(panelCommit(true,18,600,false),false);

for (const language of [0,1]) {
  const stats={usb:true,rx:0,syncs:0,internal:4096,psram:8192,revision:101,ble:true};
  const board={language,mv:-1,level:-1,second:0,minute:-1,networkState:0,stats,
    link:null as null|{name:string,band:string,rssi:number,channel:number,ip:string,mask:string}};
  const ui=preview(board,()=>{ board.language=1-board.language; });
  function draw() {
    const buffer=ui.tick(true,false);
    assert.ok(buffer,ui.id);
    const words=new Uint16Array(buffer);
    assert.ok(words[0]<words.length && words[0]>3);
    assert.ok(words[1]>=48 && words[1]<=296 && words[2]<=3200);
    const sizes=[];
    for(let i=3;i<words[0];) {
      const op=words[i];
      assert.ok(op===1 || op===2 || op===3);
      if(op===3) sizes.push(words[i+4]);
      i+=op===3?6+2*words[i+4]:op===2?5:7;
      assert.ok(i<=words[0]);
    }
    return sizes;
  }
  const actions=()=>ui.actions.map(item=>item.action);
  function tap(action:string) {
    const hit=ui.actions.find(item=>item.action===action);
    assert.ok(hit,ui.id+" "+action);
    if(hit.y>=296) ui.offset=Math.max(0,Math.min(ui.limit,hit.y-296));
    const y=hit.y<296?hit.y:hit.y-296+48-ui.offset;
    return ui.tap(hit.x+hit.w/2,y+hit.h/2);
  }
  assert.equal(tiles.length,12);
  assert.equal(tiles[0].key,"wifi");
  assert.equal(words.wifi[0],"Wi-Fi Scan");
  for(const tile of tiles) {
    ui.enter(tile.key);
    assert.deepEqual(draw(),[]);
    assert.ok(!actions().some(a=>/^(detail|start|beacon|cell|record)/.test(a)));
    if(["ble","motion","capture","gps"].includes(tile.key)) assert.deepEqual(actions(),["back","home"]);
    if(["wifi","lan","map","signal","dual"].includes(tile.key)) assert.equal(tap("network"),"network");
    ui.leave();
  }
  ui.enter("wifi");
  draw();
  board.second=30;
  assert.equal(ui.tick(true,false),undefined);
  assert.ok(!actions().includes("detail:0"));
  const link={name:"<>&"+"W".repeat(29),band:"5G",rssi:-50,channel:36,ip:"192.0.2.1",mask:"255.255.255.0"};
  board.link=link;
  board.networkState=1;
  assert.deepEqual(draw(),[]);
  board.networkState=2;
  assert.deepEqual(draw(),[]);
  assert.deepEqual(actions(),["network"]);
  assert.equal(ui.tap(80,260),undefined);
  ui.enter("tools"); draw();
  tap("go:myWifi");
  assert.equal(ui.id,"myWifi");
  assert.deepEqual(draw(),[32]);
  tap("band:2.4G");
  assert.deepEqual(draw(),[]);
  tap("band:5G");
  assert.deepEqual(draw(),[32]);
  tap("search");draw();
  tap("type:x");draw();
  tap("type:accept");draw();
  assert.ok(!actions().includes("detail:0"));
  tap("clearSearch");draw();
  tap("detail:0");draw();
  assert.equal(ui.id,"detail");
  assert.ok(!actions().includes("reconnect"));
  assert.equal(tap("network"),"network");
  ui.back();draw();
  ui.enter("map");draw();
  assert.ok(!actions().includes("clearGrid"));
  tap("cell:7");draw();
  tap("record");draw();
  assert.ok(actions().includes("clearGrid"));
  board.link={...link,rssi:-42};
  draw();
  assert.ok(actions().includes("clearGrid"));
  board.link={...link,name:"short"};
  draw();
  assert.ok(!actions().includes("clearGrid"));
  ui.enter("signal");draw();
  for(let i=0;i<75;i++) {
    board.second++;
    board.link={...board.link!,rssi:-36-i%40};
    draw();
  }
  board.networkState=0;
  assert.deepEqual(draw(),[]);
  assert.ok(!actions().includes("restart"));
  board.link=null;
  ui.enter("wifi");
  assert.deepEqual(draw(),[]);
  assert.deepEqual(actions(),["network"]);
  ui.enter("myWifi");
  assert.deepEqual(draw(),[32]);
  tap("detail:1");draw();
  assert.deepEqual(tap("reconnect"),{reconnect:link.name});
  board.networkState=1;
  assert.equal(tap("reconnect"),undefined);
  draw();
  assert.ok(!actions().includes("reconnect"));
  board.networkState=3;
  draw();
  assert.deepEqual(tap("reconnect"),{reconnect:link.name});
  ui.back();draw();
  tap("go:linkOptions");draw();
  tap("clearHistory");draw();
  tap("back");draw();
  assert.ok(!actions().includes("detail:0"));
  ui.enter("console");draw();
  tap("clearLog");draw();
  assert.ok(!actions().includes("clearLog"));
  ui.enter("device");draw();
  tap("language");draw();
  assert.equal(board.language,1-language);
}

assert.equal(rubberBand(0, 240, 28), 0);
assert.equal(rubberBand(-10, 240, 28), 0);
const rb1 = rubberBand(20, 240, 28);
const rb2 = rubberBand(80, 240, 28);
const rb3 = rubberBand(500, 240, 28);
assert.ok(rb1 > 0 && rb2 > rb1 && rb3 <= 28);

const sp = createSpring({ stiffness: 340, damping: 32, initial: 0, precision: 0.35, vPrecision: 8 });
sp.set(240, 600);
assert.ok(sp.active);
let firstStep = 0;
for (let i = 0; i < 120; i++) {
  sp.step(1 / 60);
  if (i === 0) firstStep = sp.value;
}
assert.ok(firstStep > 0);
assert.equal(sp.value, 240);
assert.equal(sp.active, false);

const spCoarse = createSpring({ stiffness: 380, damping: 36, initial: 0, precision: 0.35, vPrecision: 10 });
spCoarse.set(240, -2500);
assert.ok(spCoarse.active);
spCoarse.step(0.01);
assert.ok(spCoarse.value < 0);
for (let i = 0; i < 60; i++) spCoarse.step(0.04);
assert.equal(spCoarse.value, 240);
assert.equal(spCoarse.active, false);

console.log("Controls and device data tests passed");
