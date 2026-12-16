import { preview } from "./preview.js";
import assert from "node:assert/strict";
import { estimate, pageTarget, panelCommit, panelHandle } from "./controls.ts";
import { curve, keymap, tiles } from "./catalog.ts";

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

const actions:Record<string,string[]>={
  wifi:["go:wifiOptions","edit:search:search","set:band:5","detail:0"],
  dual:["band:2.4","baseline","choose:duration"],
  map:["grid","go:mapSetup","go:plot"], motion:["choose:motionMode","choose:motionTarget"],
  ble:["choose:duration","beacon:0"], tools:["go:wifiBasic","go:deviceControl","go:console"],
  signal:["choose:target","start:signalFindWifi"], lan:["toggle:consent","go:lanList"],
  gps:["choose:gpsState","start:gpsLive"], capture:["choose:packetMode","choose:duration"],
  console:["go:logSettings","history","edit:command:input"], device:["language","choose:speed","go:deviceControl"]
};
for (const language of [0,1]) {
  const clock={language,mv:4116,second:10,minute:850};
  const ui=preview(clock,()=>{clock.language=1-clock.language;});
  function paint() {
    const buffer=ui.tick(true,false);
    assert.ok(buffer,ui.id);
    const data=new Uint16Array(buffer);
    assert.ok(data[0]>3 && data[0]<data.length-7 && data[1]>=48 && data[1]<=296 && data[2]<=3200);
  }
  function tap(action:string) {
    const item=ui.actions.find(b=>b.action===action);
    assert.ok(item,ui.id+" "+action);
    const y=item.y+item.h/2;
    if (item.y>=296) ui.offset=Math.min(ui.limit,Math.max(0,item.y-296-30));
    ui.tap(item.x+item.w/2,item.y>=296?y-296+48-ui.offset:y);
    paint();
  }
  function open(id:string) { ui.enter(id); paint(); }
  assert.equal(tiles.length,12);
  for(const {key} of tiles) {
    open(key);
    assert.equal(ui.id,key);
    for(const expected of actions[key]) assert.ok(ui.actions.some(b=>b.action===expected),key+" "+expected);
    assert.equal(ui.back(),"back");
    ui.leave();
  }
  open("tools");
  const directory=ui.actions.filter(b=>b.action.startsWith("go:"));
  assert.equal(directory.length,16);
  for (const item of directory) {
    tap(item.action);
    assert.equal(ui.id,item.action.slice(3));
    if (["wifiBasic","wifiLists","radioControl","deviceControl","detectors"].includes(ui.id)) {
      const parent=ui.id;
      const children=ui.actions.filter(a=>a.action.startsWith("go:"));
      for(const child of children) {
        tap(child.action);
        if (ui.id!==parent) {ui.back();paint();}
        assert.equal(ui.id,parent);
      }
    }
    ui.back();paint();
    assert.equal(ui.id,"tools");
  }
  ui.leave();
  open("wifi");
  const toolbar=ui.actions.filter(a=>a.y<48);
  assert.deepEqual(toolbar.map(a=>a.action),["set:band:all","set:band:2.4","set:band:5","edit:search:search"]);
  const footer=ui.actions.filter(a=>a.y>=ui.bottom && a.y<296);
  assert.deepEqual(footer.map(a=>a.action),["start:wifiScan","go:wifiOptions"]);
  assert.ok(footer[0].x+footer[0].w<=footer[1].x);
  const visibleRows=()=>ui.actions.filter(a=>a.action.startsWith("detail:") && a.y+a.h<=296+ui.bottom-48);
  assert.equal(visibleRows().length,4);
  ui.offset=ui.limit;
  tap("set:band:2.4");
  assert.equal(ui.offset,0);
  assert.ok(!ui.actions.some(a=>a.action==="detail:0"));
  tap("set:band:5");
  assert.ok(!ui.actions.some(a=>a.action==="detail:1"));
  assert.equal(visibleRows().length,4);
  tap("detail:0");tap("select:0");ui.back();paint();
  tap("go:wifiOptions");
  assert.equal(ui.id,"wifiOptions");
  assert.ok(!ui.actions.some(a=>a.action==="wifiCsv"));
  tap("choose:duration");tap("set:duration:30");tap("back");
  tap("start:wifiScan");
  assert.deepEqual(ui.actions.filter(a=>a.y>=ui.bottom && a.y<296).map(a=>a.action),["stop","go:wifiOptions"]);
  assert.equal(ui.remaining,30);
  clock.second+=29.99;paint();assert.equal(ui.remaining,1);
  clock.second=40;paint();assert.equal(ui.remaining,0);
  tap("edit:search:search");tap("type:x");tap("accept");
  assert.ok(!ui.actions.some(a=>a.action.startsWith("detail:")));
  tap("edit:search:search");tap("type:erase");tap("accept");
  assert.equal(visibleRows().length,4);
  assert.equal(ui.back(),"back");
  ui.leave();
  open("device");tap("language");
  assert.equal(clock.language,1-language);
  ui.leave();
  open("map");tap("grid");tap("go:plot");tap("zoomMap");ui.back();paint();
  tap("survey");tap("start:listen");tap("record");tap("stop");
  ui.leave();
  open("motion");tap("start:motionStart");clock.second+=31;paint();tap("stop");
  ui.leave();
  open("gps");tap("start:gpsLive");tap("stop");
  ui.leave();
}
