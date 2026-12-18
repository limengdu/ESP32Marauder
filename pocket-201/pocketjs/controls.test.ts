import { analyzeChannels, preview } from "./preview.js";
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
// 3-page swiping bounds (0 <-> 240 <-> 480)
assert.equal(pageTarget(0,-80,0,true,480),240);
assert.equal(pageTarget(0,80,0,true,480),0);
assert.equal(pageTarget(240,-80,0,true,480),480);
assert.equal(pageTarget(240,80,0,true,480),0);
assert.equal(pageTarget(240,-30,-450,false,480),480);
assert.equal(pageTarget(240,30,450,false,480),0);
assert.equal(pageTarget(480,-80,0,true,480),480);
assert.equal(pageTarget(480,80,0,true,480),240);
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
    scanDuration:15,chanHop:1,fixedChannel:1,scanCmd:0,scanTarget:"",scanChannel:0,scan:null as any,
    csiCmd:0,csiTarget:"",csiSsid:"",csiChannel:0,csi:null as any,
    bleCmd:0,bleTarget:"",bleDuration:15,bleActive:1,ble:null as any,
    capCmd:0,capMode:0,capDuration:30,capChannel:1,capTarget:"",capture:null as any,
    link:null as null|{name:string,band:string,rssi:number,channel:number,ip:string,mask:string}};
  const ui=preview(board,()=>{ board.language=1-board.language; });
  function draw(idle=true) {
    const buffer=ui.tick(true,false,idle);
    assert.ok(buffer,ui.id);
    const words=new Uint16Array(buffer);
    assert.ok(words[0]<words.length && words[0]>3);
    assert.ok(words[1]>=48 && words[1]<=296 && words[2]<=3200);
    const sizes=[];
    for(let i=3;i<words[0];) {
      const op=words[i];
      assert.ok(op===1 || op===2 || op===3 || op===4 || op===5);
      if(op===3) {
        assert.ok(words[i+4]>0 && words[i+4]<=80);
        sizes.push(words[i+4]);
      }
      i+=op===3?8+2*words[i+4]:op===4?15+3*words[i+5]+4*words[i+14]:op===5?5:op===2?5:7;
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
  assert.equal(tiles.length,15);
  assert.ok(!tiles.some(t=>t.key==="gps"));
  assert.equal(tiles[0].key,"wifi");
  assert.equal(words.wifi[0],"Wi-Fi Scan");
  for(const tile of tiles) {
    ui.enter(tile.key);
    draw();
    if(tile.key!=="wifi" && tile.key!=="dual" && tile.key!=="clients") assert.ok(!actions().some(a=>/^(detail|start|beacon|cell|record)/.test(a)));
    if(tile.key==="capture") assert.ok(actions().includes("capStart") && actions().includes("capMode:0") && actions().includes("go:captureOptions"));
    if(tile.key==="ble") assert.deepEqual(actions(),["bleFilter:","bleFilter:named","bleFilter:alerts","bleFilter:sentinel","bleStart","go:bleOptions"]);
    if(tile.key==="motion") assert.ok(actions().includes("csiMode:passive") && actions().includes("csiMode:selftest") && actions().includes("go:motionTargets"));
    if(tile.key==="clients") assert.ok(actions().includes("clientsTab:sta") && actions().includes("clientsTab:probe") && actions().includes("startClientsSta"));
    if(tile.key==="channel") assert.ok(actions().includes("channelTab:lock") && actions().includes("channelTab:traffic") && actions().includes("channelTab:radar") && actions().includes("toggleHop"));
    if(tile.key==="detect") assert.ok(actions().includes("go:ble") && actions().includes("goCapEvents"));
    if(["lan","signal"].includes(tile.key)) assert.equal(tap("network"),"network");
    if(tile.key==="map") assert.ok(actions().includes("mapTap") && actions().includes("go:plot"));
    if(tile.key==="dual") assert.deepEqual(actions(),["back","home","dualBand:2.4G","dualBand:5G","startDual","cycleDuration"]);
    if(tile.key==="wifi") assert.deepEqual(actions(),["startScan","go:wifiOptions"]);
    ui.leave();
  }
  ui.enter("tools");draw();
  assert.ok(actions().includes("go:gps"));
  assert.equal(tap("go:gps"),"pushNested");draw();
  assert.equal(ui.id,"gps");
  assert.deepEqual(actions(),["back","home"]);
  ui.leave();
  ui.enter("wifi");
  draw();
  assert.equal(tap("go:wifiOptions"),"pushNested");draw();
  assert.equal(ui.id,"wifiOptions");
  assert.equal(ui.bottom,266);
  assert.ok(actions().includes("network"));
  tap("cycleDuration");
  assert.equal(board.scanDuration,30);
  assert.equal(tap("go:channelControl"),"pushNested");draw();
  assert.equal(ui.id,"channelControl");
  tap("chBand:5G");draw();
  tap("setCh:36");draw();
  assert.equal(board.fixedChannel,36);
  assert.equal(board.chanHop,0);
  tap("toggleHop");
  assert.equal(board.chanHop,1);
  tap("toggleHop");
  assert.equal(board.chanHop,0);
  ui.back();draw();
  assert.equal(ui.id,"wifiOptions");
  assert.equal(tap("back"),"popNested");
  assert.equal(ui.id,"wifiOptions");
  ui.back();draw();
  assert.equal(ui.id,"wifi");
  tap("startScan");
  assert.equal(board.scanCmd,1);
  board.scanCmd=0;
  board.scan={version:1,active:true,mode:1,elapsed:4,progress:0.13,duration:30,channel:36,apCount:2,pps:0,peakPps:0,totalPkts:0,mgmtPkts:0,ctrlPkts:0,dataPkts:0,targetPkts:0};
  const scanMarquee = draw();
  assert.ok(scanMarquee.length>=1);
  assert.ok(actions().includes("stopScan"));
  tap("stopScan");
  assert.equal(board.scanCmd,2);
  board.scanCmd=0;
  const manyAps = Array.from({length:12},(_,i)=>({
    bssid:`AA:BB:CC:DD:EE:${String(i).padStart(2,"0")}`,
    ssid:i===0?"Studio5G":`Net${i}`,
    channel:i%2?6:36,band:i%2?"2.4G":"5G",rssi:-45-i*2,auth:"WPA2",selected:false,frames:5,stations:i===0?1:0
  }));
  board.scan={version:2,active:false,mode:0,elapsed:0,progress:0,duration:30,channel:36,apCount:12,pps:0,peakPps:0,totalPkts:0,mgmtPkts:0,ctrlPkts:0,dataPkts:0,targetPkts:0,
    aps:manyAps,stations:[{ap:manyAps[0].bssid,mac:"11:22:33:44:55:66",rssi:-52,frames:4}],probes:[]};
  ui.enter("wifi");
  draw(false);
  assert.ok(actions().includes("ap:0") && actions().includes("ap:5") && !actions().includes("ap:6"));
  draw(true);
  assert.ok(actions().includes("ap:11"));
  tap("band:2.4G");draw();
  assert.ok(actions().includes("ap:0") && !actions().includes("ap:6"));
  tap("band:");draw();
  assert.equal(tap("ap:0"),"pushNested");draw();
  assert.equal(ui.id,"apDetail");
  tap("selectAp");
  assert.equal(board.scanCmd,8);
  assert.equal(board.scanTarget,manyAps[0].bssid);
  board.scanCmd=0;
  assert.deepEqual(tap("connectAp"),{reconnect:manyAps[0].ssid});
  assert.ok(!actions().includes("go:apPackets") && !actions().includes("go:apProbes"));
  for(const [toolAction,routeId,startAction,modeId] of [
    ["go:apStations","apStations","startStations",4],
    ["go:apRaw","apRaw","startRaw",6],
  ] as const) {
    assert.equal(tap(toolAction),"pushNested");
    assert.equal(board.scanCmd,modeId);
    board.scanCmd=0;
    draw();
    assert.equal(ui.id,routeId);
    if(routeId==="apRaw") assert.equal(ui.limit,0);
    assert.ok(actions().includes("stopScan"));
    tap("stopScan");
    assert.equal(board.scanCmd,2);
    board.scanCmd=0;
    board.scan={version:modeId+5,active:false,mode:0,elapsed:0,progress:0,duration:30,channel:36,apCount:12,pps:0,peakPps:0,totalPkts:0,mgmtPkts:0,ctrlPkts:0,dataPkts:0,targetPkts:0,targetPps:0,stations:[],probes:[]};
    draw();
    assert.ok(actions().includes(startAction));
    if(routeId==="apRaw") assert.ok(actions().includes("apRawChannel") && actions().includes("apRawCapture"));
    tap(startAction);
    assert.equal(board.scanCmd,modeId);
    board.scanCmd=0;
    board.scan={version:modeId+10,active:true,mode:modeId,elapsed:2,progress:0.1,duration:30,channel:36,apCount:12,pps:9,peakPps:9,totalPkts:18,mgmtPkts:10,ctrlPkts:3,dataPkts:5,targetPkts:7,targetPps:4,
      stations:[{ap:manyAps[0].bssid,mac:"11:22:33:44:55:66",rssi:-50,frames:6}],probes:[{ssid:"GuestWiFi",mac:"22:33:44:55:66:77",rssi:-62,count:2}]};
    draw();
    assert.ok(actions().includes("stopScan"));
    // Scroll updates are deferred while the user is dragging/flinging, then painted immediately once settled.
    board.scan={...board.scan,version:modeId+11,elapsed:3,pps:12,peakPps:12,totalPkts:25};
    assert.equal(ui.tick(true,true),undefined);
    assert.ok(ui.tick(true,false) instanceof ArrayBuffer);
    assert.equal(ui.consumeReset(),false);
    assert.equal(tap("back"),"popNested");
    assert.equal(board.scanCmd,0);
    ui.back();
    assert.equal(board.scanCmd,2);
    board.scanCmd=0;
    board.scan={...board.scan,active:false,mode:0};
    draw();
    assert.equal(ui.id,"apDetail");
  }
  assert.equal(tap("go:apRaw"),"pushNested");
  assert.equal(board.scanCmd,6);
  board.scanCmd=0;
  board.scan={...board.scan,version:99,active:false,mode:0,pps:0,peakPps:75,totalPkts:120,mgmtPkts:20,ctrlPkts:15,dataPkts:85,targetPkts:20,targetPps:0};
  draw();
  assert.equal(tap("apRawChannel"),"pushNested");
  draw();
  assert.equal(ui.id,"channel");
  assert.ok(actions().includes("toggleHop"));
  ui.back();draw();
  assert.equal(ui.id,"apRaw");
  assert.equal(tap("apRawCapture"),"pushNested");
  draw();
  assert.equal(ui.id,"capture");
  tap("capStart");
  assert.equal(board.capTarget,manyAps[0].bssid);
  assert.equal(board.capChannel,manyAps[0].channel);
  board.capCmd=0;
  board.capture={...board.capture,active:false};
  ui.back();draw();
  assert.equal(ui.id,"apRaw");
  ui.back();draw();
  assert.equal(ui.id,"apDetail");
  ui.back();draw();
  tap("go:wifiOptions");draw();
  tap("clearScan");
  assert.equal(board.scanCmd,3);
  board.scanCmd=0;
  ui.back();draw();
  board.second=30;
  assert.equal(ui.tick(true,false),undefined);
  assert.ok(!actions().includes("detail:0"));
  const link={name:"<>&"+"W".repeat(29),band:"5G",rssi:-50,channel:36,ip:"192.0.2.1",mask:"255.255.255.0"};
  board.link=link;
  board.networkState=1;
  draw();
  board.networkState=2;
  draw();
  assert.deepEqual(actions(),["startScan","go:wifiOptions"]);
  assert.equal(ui.tap(80,260),undefined);
  ui.enter("myWifi");
  assert.equal(ui.id,"myWifi");
  assert.ok(draw().includes(32));
  tap("band:2.4G");
  assert.equal(ui.consumeReset(),true);
  assert.equal(ui.consumeReset(),false);
  draw();
  tap("band:5G");
  assert.ok(draw().includes(32));
  assert.equal(tap("search"),"pushNested");draw();
  tap("type:x");draw();
  assert.equal(tap("type:accept"),"popNested");
  assert.equal(ui.consumeReset(),true);
  ui.back();draw();
  assert.ok(!actions().includes("detail:0"));
  tap("clearSearch");
  assert.equal(ui.consumeReset(),true);
  draw();
  assert.equal(tap("detail:0"),"pushNested");draw();
  assert.equal(ui.id,"detail");
  assert.ok(!actions().includes("reconnect"));
  assert.equal(tap("network"),"network");
  ui.back();draw();
  ui.enter("map");draw();
  assert.ok(actions().includes("mapTap"));
  assert.equal(tap("go:plot"),"pushNested");
  const plotWords=new Uint16Array(ui.tick(true,false)!);
  assert.ok(Array.from(plotWords).includes(5));
  assert.ok(actions().includes("zoomOut") && actions().includes("zoomIn"));
  tap("zoomOut");draw();
  tap("zoomIn");draw();
  ui.back();draw();
  tap("mapMode:survey");draw();
  board.link={...link,rssi:-42};
  tap("toggleListen");draw();
  assert.ok(actions().includes("record"));
  tap("record");draw();
  assert.equal((board as any).mapSave?.length,1);
  assert.equal(tap("go:mapSetup"),"pushNested");draw();
  assert.equal(ui.id,"mapSetup");
  tap("toggleMapPos");draw();
  tap("toggleMapPos");draw();
  assert.equal(tap("go:mapHistory"),"pushNested");draw();
  assert.equal(ui.id,"mapHistory");
  tap("clearMap");draw();
  ui.back();draw();
  ui.back();draw();
  ui.leave();
  ui.enter("motion");draw();
  assert.ok(actions().includes("csiMode:passive") && actions().includes("csiMode:selftest"));
  tap("csiMode:selftest");draw();
  assert.ok(actions().includes("csiStart"));
  tap("csiStart");draw();
  assert.equal(board.csiCmd,2);
  board.csiCmd=0;
  board.csi={version:1,active:true,mode:"selftest",state:5,score:64,amp:42,phase:58,corr:49,reliability:86,rate:12,calPct:100,elapsed:35,targetSsid:link.name,targetBssid:"AA:BB:CC:DD:EE:01",channel:36,rawCsi:320,targetCsi:240,legacy11b:0,targetOther:12,done:false,error:null,history:[4,8,null,15,48,64]};
  draw();
  assert.ok(actions().includes("csiStop") && actions().includes("csiRecal"));
  tap("csiRecal");
  assert.equal(board.csiCmd,4);
  board.csiCmd=0;
  tap("csiStop");
  assert.equal(board.csiCmd,3);
  board.csiCmd=0;
  board.csi={...board.csi,version:2,active:false,done:true};
  draw();
  assert.equal(tap("go:motionTargets"),"pushNested");draw();
  assert.equal(ui.id,"motionTargets");
  assert.ok(actions().includes("pickCsiTarget:current"));
  assert.equal(tap("pickCsiTarget:current"),"popNested");
  ui.back();draw();
  assert.equal(ui.id,"motion");
  tap("csiMode:passive");draw();
  tap("csiStart");
  assert.equal(board.csiCmd,1);
  board.csiCmd=0;
  board.csi={...board.csi,version:3,active:true,mode:"passive"};
  ui.leave();
  assert.equal(board.csiCmd,3);
  board.csiCmd=0;
  ui.enter("ble");draw();
  assert.deepEqual(actions(),["bleFilter:","bleFilter:named","bleFilter:alerts","bleFilter:sentinel","bleStart","go:bleOptions"]);
  assert.equal(tap("go:bleOptions"),"pushNested");draw();
  assert.equal(ui.id,"bleOptions");
  tap("cycleBleDur");
  assert.equal(board.bleDuration,30);
  tap("toggleBleActive");
  assert.equal(board.bleActive,0);
  ui.back();draw();
  tap("bleStart");
  assert.equal(board.bleCmd,1);
  board.bleCmd=0;
  draw();
  assert.ok(actions().includes("bleStop") && !actions().includes("bleStart"));
  tap("bleStop");
  assert.equal(board.bleCmd,2);
  board.bleCmd=0;
  board.ble={version:99,active:false,mode:0,elapsed:0,duration:30,progress:0,count:0,alertCount:0,targetRssi:null,targetFrames:0,error:"disc:2"};
  draw();
  assert.ok(actions().includes("bleStart"));
  tap("bleStart");
  assert.equal(board.bleCmd,1);
  board.bleCmd=0;
  board.ble={version:1,active:true,mode:1,elapsed:3,duration:30,progress:0.1,count:2,alertCount:1,targetRssi:null,targetFrames:0};
  draw();
  assert.ok(actions().includes("bleStop"));
  const sampleDevs=[
    {addr:"AA:BB:CC:11:22:33",addrType:1,name:"My AirTag",rssi:-48,tag:"airtag",vendor:"Apple",mfgId:0x004c,svcUuid:0,selected:false,frames:5},
    {addr:"AA:BB:CC:11:22:44",addrType:0,name:"",rssi:-68,tag:"",vendor:"Nordic",mfgId:0x0059,svcUuid:0,selected:false,frames:2},
  ];
  board.ble={version:2,active:false,mode:0,elapsed:0,duration:30,progress:0,count:2,alertCount:1,targetRssi:null,targetFrames:0,devices:sampleDevs};
  draw();
  assert.ok(actions().includes("bleDev:0") && actions().includes("bleDev:1"));
  tap("bleFilter:alerts");draw();
  assert.ok(actions().includes("bleDev:0") && !actions().includes("bleDev:1"));
  tap("bleFilter:");draw();
  assert.equal(tap("bleDev:0"),"pushNested");draw();
  assert.equal(ui.id,"bleDetail");
  tap("selectBle");
  assert.equal(board.bleCmd,5);
  board.bleCmd=0;
  assert.equal(tap("go:bleTrack"),"pushNested");draw();
  assert.equal(ui.id,"bleTrack");
  assert.equal(board.bleCmd,4);
  board.bleCmd=0;
  board.ble={version:3,active:true,mode:4,elapsed:2,duration:30,progress:0,count:2,alertCount:1,targetRssi:-44,targetFrames:4};
  draw();
  ui.back();
  assert.equal(board.bleCmd,2);
  board.bleCmd=0;
  board.ble={...board.ble,version:4,active:false,mode:0};
  draw();
  ui.back();draw();
  tap("go:bleOptions");draw();
  tap("clearBle");
  assert.equal(board.bleCmd,3);
  ui.leave();
  ui.enter("capture");draw();
  assert.ok(actions().includes("capMode:0") && actions().includes("capMode:3") && actions().includes("capStart"));
  tap("capMode:3");draw();
  assert.equal(tap("go:captureOptions"),"pushNested");draw();
  assert.equal(ui.id,"captureOptions");
  tap("cycleCapDur");
  assert.equal(tap("go:captureTargets"),"pushNested");draw();
  assert.equal(ui.id,"captureTargets");
  assert.equal(tap("pickCapTarget:all"),"popNested");ui.back();draw();
  assert.equal(ui.id,"captureOptions");
  ui.back();draw();
  assert.equal(ui.id,"capture");
  tap("capStart");
  assert.equal(board.capCmd,1);
  assert.equal(board.capMode,3);
  assert.equal(board.capDuration,60);
  board.capCmd=0;
  draw();
  assert.ok(actions().includes("capStop") && !actions().includes("capStart"));
  board.capture={version:1,active:true,mode:3,channel:36,target:"",duration:60,elapsed:5,progress:5/60,packets:42,mgmt:12,ctrl:8,data:22,beacon:10,probe:2,deauth:3,eapol:1,dropped:0,pps:9,bytes:4096,capacity:524288,full:false,exported:false,error:""};
  draw();
  assert.ok(actions().includes("capStop"));
  tap("capStop");
  assert.equal(board.capCmd,2);
  board.capCmd=0;
  const samplePkts=[
    {seq:42,tsMs:4120,len:64,kind:"Beacon",eapol:false,deauth:false,prot:false,addr1:"FF:FF:FF:FF:FF:FF",addr2:"AA:BB:CC:11:22:33",addr3:"AA:BB:CC:11:22:33",label:"SeeedLab",hex:"80 00 00 00"},
    {seq:41,tsMs:3800,len:48,kind:"EAPOL",eapol:true,deauth:false,prot:false,addr1:"DE:AD:BE:EF:00:01",addr2:"AA:BB:CC:11:22:33",addr3:"AA:BB:CC:11:22:33",label:"",hex:"88 02 00 00"},
  ];
  board.capture={...board.capture,version:2,active:false,packetsList:samplePkts};
  draw();
  assert.ok(actions().includes("go:captureBrowse") && actions().includes("capStart"));
  assert.equal(tap("go:captureBrowse"),"pushNested");draw();
  assert.equal(ui.id,"captureBrowse");
  assert.ok(actions().includes("capPkt:0") && actions().includes("capExport"));
  assert.equal(tap("capPkt:0"),"pushNested");draw();
  assert.equal(ui.id,"captureDetail");
  tap("capExport");
  assert.equal(board.capCmd,4);
  board.capCmd=0;
  ui.back();draw();
  ui.back();draw();
  board.capture={...board.capture,version:3,active:true};
  draw();
  ui.leave();
  assert.equal(board.capCmd,2);
  board.link={...link,name:"short"};
  ui.enter("signal");draw();
  for(let i=0;i<75;i++) {
    board.second++;
    board.link={...board.link!,rssi:-36-i%40};
    draw();
  }
  board.networkState=0;
  draw();
  assert.ok(!actions().includes("restart"));
  board.link=null;
  ui.enter("wifi");
  draw();
  assert.deepEqual(actions(),["startScan","go:wifiOptions"]);
  ui.enter("myWifi");
  assert.ok(draw().includes(32));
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
  assert.equal(tap("back"),"popNested");ui.back();draw();
  assert.equal(ui.id,"myWifi");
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

// 60-FPS scroll-during-scan state machine test (touch-down, drag, fling, cooldown, settle).
{
  const simBoard: any = {
    mv: 4100, language: 1, minute: 600, second: 10, level: 95,
    networkState: 0, link: null, stats: null,
    scanDuration: 30, chanHop: 1, scanCmd: 0, scanTarget: "", scanChannel: 0,
    scan: {
      version: 1, active: false, mode: 0, elapsed: 15, progress: 1, duration: 15, channel: 6, apCount: 1,
      pps: 0, peakPps: 0, totalPkts: 0, mgmtPkts: 0, ctrlPkts: 0, dataPkts: 0, targetPkts: 0,
      aps: [{ bssid: "AA:BB:CC:DD:EE:01", ssid: "TestRouter", channel: 6, band: "2.4G", rssi: -52, auth: "WPA2", selected: true, frames: 12, stations: 1 }],
      stations: [], probes: []
    }
  };
  const simUi = preview(simBoard, () => {});
  const simTap = (action: string) => {
    const h = simUi.actions.find(item => item.action === action);
    assert.ok(h, "missing " + action);
    return simUi.tap(h.x + h.w / 2, h.y + h.h / 2);
  };
  simUi.enter("wifi"); simUi.tick(true, false);
  simTap("ap:0"); simUi.tick(true, false);
  simTap("go:markedMonitor");
  assert.ok(simUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(simUi.limit > 80);

  let touching = false, axis = "", flinging = false, offset = 0, scrollHold = 0;
  let lastOffset = -1, paintedAfterSettle = false;
  const dt = 1 / 60;
  for (let frame = 0; frame < 60; frame++) {
    simBoard.second += dt;
    if (frame === 0) { touching = true; }
    else if (frame >= 1 && frame <= 10) { axis = "list"; offset += 8; scrollHold = 0.45; }
    else if (frame === 11) { touching = false; axis = ""; flinging = true; offset += 6; scrollHold = 0.45; }
    else if (frame >= 12 && frame <= 20) { offset += 4; scrollHold = 0.45; }
    else if (frame === 21) { flinging = false; }

    if (frame % 4 === 0) {
      simBoard.scan = { ...simBoard.scan, version: 2 + frame, active: true, mode: 9, elapsed: 2, pps: 20 + frame, totalPkts: 50 + frame * 3 };
    }
    if (!flinging && axis !== "list" && scrollHold > 0) scrollHold = Math.max(0, scrollHold - dt);

    const scrolling = touching || !!axis || flinging || scrollHold > 0.2;
    const paint = simUi.tick(true, scrolling, !scrolling);
    if (scrolling) {
      assert.equal(paint, undefined, "repaint occurred while scrolling at frame " + frame);
    } else if (paint) {
      paintedAfterSettle = true;
      assert.equal(simUi.consumeReset(), false);
      const clamped = Math.max(0, Math.min(offset, simUi.limit));
      offset = clamped;
    }
    assert.ok(offset >= lastOffset, "scroll offset moved backwards at frame " + frame);
    lastOffset = offset;
    simUi.offset = Math.round(offset);
  }
  assert.ok(paintedAfterSettle, "expected post-cooldown paint with latest scan metrics");
  assert.ok(offset > 100);

  // Returning from a shorter child page (limit === 0) must restore apDetail's scroll offset
  // AFTER apDetail re-lays out and updates simUi.limit.
  simUi.back();
  assert.ok(simUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.equal(simUi.id, "apDetail");
  const saved = Math.min(180, simUi.limit);
  assert.ok(saved > 60);
  simUi.offset = saved;
  assert.equal(simTap("go:apRaw"), "pushNested");
  assert.ok(simUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.equal(simUi.id, "apRaw");
  assert.equal(simUi.limit, 0);
  simUi.back();
  const restore = simUi.offset;
  assert.ok(simUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.equal(simUi.id, "apDetail");
  assert.equal(Math.max(0, Math.min(restore, simUi.limit)), saved);
}

// Restoring NVS scan results and saved connection history at boot works with zero active scan or link.
{
  const restoredBoard: any = {
    mv: 4100, language: 1, minute: 600, second: 1, level: 95,
    networkState: 0, networkAction: 0, link: null, stats: null,
    savedLinks: [
      { name: "Home-5G", band: "5G", channel: 36, rssi: -52, ip: "192.168.1.50", gateway: "192.168.1.1", mask: "255.255.255.0" },
      { name: "Home-24", band: "2.4G", channel: 6, rssi: -60, ip: "192.168.1.51", gateway: "192.168.1.1", mask: "255.255.255.0" },
    ],
    scanDuration: 15, chanHop: 1, scanCmd: 0, scanTarget: "", scanChannel: 0,
    scan: {
      version: 1, active: false, mode: 0, elapsed: 0, progress: 0, duration: 15, channel: 6, apCount: 1,
      pps: 0, peakPps: 0, totalPkts: 0, mgmtPkts: 0, ctrlPkts: 0, dataPkts: 0, targetPkts: 0,
      aps: [{ bssid: "10:20:30:40:50:60", ssid: "PersistedAP", channel: 6, band: "2.4G", rssi: -48, auth: "WPA2", selected: true, frames: 9, stations: 1 }],
      stations: [{ ap: "10:20:30:40:50:60", mac: "AA:BB:CC:DD:EE:FF", rssi: -55, frames: 4 }],
      probes: [{ ssid: "PhoneProbe", mac: "11:22:33:44:55:66", rssi: -61, count: 2 }],
    },
  };
  const rUi = preview(restoredBoard, () => {});
  const rTap = (action: string) => {
    const h = rUi.actions.find(item => item.action === action);
    assert.ok(h, "missing " + action);
    return rUi.tap(h.x + h.w / 2, h.y + h.h / 2);
  };
  rUi.enter("wifi");
  assert.ok(rUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(rUi.actions.some(a => a.action === "ap:0"));
  assert.equal(restoredBoard.scanCmd, 0);

  rUi.enter("myWifi");
  assert.ok(rUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(rUi.actions.some(a => a.action === "detail:0"));
  assert.equal(rTap("go:linkOptions"), "pushNested");
  rUi.tick(true, false);
  rTap("clearHistory");
  assert.equal(restoredBoard.networkAction, 4);
}

// Marked AP pinning to top, Marked-only filter, and Marked monitor batch mode.
{
  const markBoard: any = {
    mv: 4100, language: 1, minute: 600, second: 1, level: 95,
    networkState: 0, networkAction: 0, link: null, stats: null,
    scanDuration: 15, chanHop: 1, fixedChannel: 1, scanCmd: 0, scanTarget: "", scanChannel: 0,
    scan: {
      version: 1, active: false, mode: 0, elapsed: 0, progress: 0, duration: 15, channel: 6, apCount: 3,
      pps: 0, peakPps: 0, totalPkts: 0, mgmtPkts: 0, ctrlPkts: 0, dataPkts: 0, targetPkts: 0,
      aps: [
        { bssid: "10:00:00:00:00:01", ssid: "StrongUnmarked", channel: 1, band: "2.4G", rssi: -35, auth: "WPA2", selected: false, frames: 5, stations: 0 },
        { bssid: "10:00:00:00:00:02", ssid: "MidUnmarked", channel: 6, band: "2.4G", rssi: -50, auth: "WPA2", selected: false, frames: 5, stations: 0 },
        { bssid: "10:00:00:00:00:03", ssid: "WeakTarget", channel: 36, band: "5G", rssi: -75, auth: "WPA2", selected: false, frames: 3, stations: 1 },
      ],
      stations: [{ ap: "10:00:00:00:00:03", mac: "CC:CC:CC:00:00:01", rssi: -68, frames: 2 }],
      probes: [],
    },
  };
  const mUi = preview(markBoard, () => {});
  const mTap = (action: string) => {
    const h = mUi.actions.find(item => item.action === action);
    assert.ok(h, "missing " + action);
    return mUi.tap(h.x + h.w / 2, h.y + h.h / 2);
  };
  mUi.enter("wifi"); mUi.tick(true, false);
  // Tap WeakTarget (index 2 initially), mark it, and go back: it must now be pinned at ap:0.
  assert.equal(mTap("ap:2"), "pushNested"); mUi.tick(true, false);
  mTap("selectAp");
  assert.equal(markBoard.scanCmd, 8);
  assert.equal(markBoard.scanTarget, "10:00:00:00:00:03");
  markBoard.scanCmd = 0;
  mUi.back(); mUi.tick(true, false);
  assert.equal(mUi.id, "wifi");
  mTap("ap:0"); mUi.tick(true, false);
  assert.equal(markBoard.scanTarget, "10:00:00:00:00:03");
  // Wait: verify tapping connectAp on ap:0 is WeakTarget.
  assert.deepEqual(mTap("connectAp"), { reconnect: "WeakTarget" });
  // Launch Marked monitor right from apDetail -> auto-starts mode 9, stops on back().
  assert.equal(mTap("go:markedMonitor"), "pushNested");
  assert.equal(markBoard.scanCmd, 9);
  markBoard.scanCmd = 0;
  mUi.tick(true, false);
  assert.ok(mUi.actions.some(a => a.action === "stopScan"));
  mUi.back();
  assert.equal(markBoard.scanCmd, 2);
  markBoard.scanCmd = 0;
  mUi.back(); mUi.tick(true, false);
  // Toggle markedOnly in Scan settings -> only 1 row (ap:0, no ap:1) remains in wifi.
  assert.equal(mTap("go:wifiOptions"), "pushNested"); mUi.tick(true, false);
  mTap("toggleMarked");
  mUi.back(); mUi.tick(true, false);
  assert.ok(mUi.actions.some(a => a.action === "ap:0") && !mUi.actions.some(a => a.action === "ap:1"));
}

// 1-second live board.link updates must NOT trigger redundant repaints on non-link routes like wifi or apDetail.
{
  const linkBoard: any = {
    mv: 4100, language: 1, minute: 600, second: 1, level: 95,
    networkState: 2, networkAction: 0,
    link: { name: "citric_5G", band: "5G", channel: 153, rssi: -35, ip: "192.168.1.10", gateway: "192.168.1.1", mask: "255.255.255.0" },
    stats: null, scanDuration: 15, chanHop: 1, fixedChannel: 1, scanCmd: 0, scanTarget: "", scanChannel: 0,
    scan: {
      version: 1, active: false, mode: 0, elapsed: 0, progress: 0, duration: 15, channel: 6, apCount: 1,
      pps: 0, peakPps: 0, totalPkts: 0, mgmtPkts: 0, ctrlPkts: 0, dataPkts: 0, targetPkts: 0,
      aps: [{ bssid: "10:00:00:00:00:99", ssid: "citric_5G", channel: 153, band: "5G", rssi: -35, auth: "WPA3", selected: true, frames: 8, stations: 1 }],
      stations: [], probes: [],
    },
  };
  const lUi = preview(linkBoard, () => {});
  lUi.enter("wifi");
  assert.ok(lUi.tick(true, false) instanceof ArrayBuffer);
  linkBoard.link = { ...linkBoard.link, rssi: -38 };
  assert.equal(lUi.tick(true, false), undefined);
  const apHit = lUi.actions.find(a => a.action === "ap:0");
  assert.ok(apHit);
  lUi.tap(apHit.x + apHit.w / 2, apHit.y + apHit.h / 2);
  assert.ok(lUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(lUi.id, "apDetail");
  linkBoard.link = { ...linkBoard.link, rssi: -40 };
  assert.equal(lUi.tick(true, false), undefined);
  lUi.enter("signal");
  assert.ok(lUi.tick(true, false) instanceof ArrayBuffer);
  linkBoard.link = { ...linkBoard.link, rssi: -42 };
  assert.ok(lUi.tick(true, false) instanceof ArrayBuffer);
  lUi.enter("myWifi");
  assert.ok(lUi.tick(true, false) instanceof ArrayBuffer);
  linkBoard.link = { ...linkBoard.link, rssi: -44 };
  assert.ok(lUi.tick(true, false) instanceof ArrayBuffer);
}
for (let i = 0; i < 60; i++) spCoarse.step(0.04);
assert.equal(spCoarse.value, 240);
assert.equal(spCoarse.active, false);

// Dual-band survey page: groups APs by SSID, filters by band, tracks baseline delta, and runs SCAN_DUAL (mode 10).
{
  const dualBoard: any = {
    mv: 4100, language: 1, minute: 600, second: 1, level: 95,
    networkState: 0, networkAction: 0, link: null,
    stats: null, scanDuration: 15, chanHop: 0, fixedChannel: 1, scanCmd: 0, scanTarget: "", scanChannel: 0,
    scan: {
      version: 1, active: false, mode: 0, elapsed: 0, progress: 0, duration: 15, channel: 1, apCount: 4,
      pps: 0, peakPps: 0, totalPkts: 0, mgmtPkts: 0, ctrlPkts: 0, dataPkts: 0, targetPkts: 0,
      aps: [
        { bssid: "20:00:00:00:00:01", ssid: "Studio", channel: 153, band: "5G", rssi: -48, auth: "WPA2", selected: false, frames: 10, stations: 1 },
        { bssid: "20:00:00:00:00:02", ssid: "Studio", channel: 6, band: "2.4G", rssi: -55, auth: "WPA2", selected: false, frames: 12, stations: 2 },
        { bssid: "20:00:00:00:00:03", ssid: "Only24", channel: 11, band: "2.4G", rssi: -62, auth: "WPA2", selected: false, frames: 4, stations: 0 },
        { bssid: "20:00:00:00:00:04", ssid: "Only5", channel: 36, band: "5G", rssi: -68, auth: "WPA3", selected: false, frames: 5, stations: 0 },
      ],
      stations: [], probes: [],
    },
  };
  const dUi = preview(dualBoard, () => {});
  const dTap = (action: string) => {
    const hit = dUi.actions.find(item => item.action === action);
    assert.ok(hit, dUi.id + " " + action);
    if (hit.y >= 296) dUi.offset = Math.max(0, Math.min(dUi.limit, hit.y - 296));
    const y = hit.y < 296 ? hit.y : hit.y - 296 + 48 - dUi.offset;
    return dUi.tap(hit.x + hit.w / 2, y + hit.h / 2);
  };
  dUi.enter("dual");
  assert.ok(dUi.tick(true, false) instanceof ArrayBuffer);
  const fullLimit = dUi.limit;
  assert.ok(fullLimit > 0);
  dTap("dualBand:5G");
  assert.equal(dUi.consumeReset(), true);
  assert.ok(dUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(dUi.limit < fullLimit);
  dTap("dualBand:5G");
  assert.ok(dUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(dUi.limit, fullLimit);
  assert.ok(!dUi.actions.some(a => a.action === "clearBase"));
  dTap("saveBase");
  assert.ok(dUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(dUi.actions.some(a => a.action === "clearBase"));
  // Update RSSI delta from saved baseline and verify clearBase restores clean state.
  dualBoard.scan = {
    ...dualBoard.scan,
    version: 2,
    aps: dualBoard.scan.aps.map((a: any, i: number) => i === 0 ? { ...a, rssi: -43 } : a),
  };
  assert.ok(dUi.tick(true, false) instanceof ArrayBuffer);
  dTap("clearBase");
  assert.ok(dUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(!dUi.actions.some(a => a.action === "clearBase"));
  // Start dual-band survey (mode 10): lightweight single-screen frame (limit === 0), and back() stops it.
  dTap("startDual");
  assert.equal(dualBoard.scanCmd, 10);
  dualBoard.scanCmd = 0;
  assert.ok(dUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(dUi.limit, 0);
  assert.ok(dUi.actions.some(a => a.action === "stopScan"));
  assert.equal(dUi.back(), "back");
  assert.equal(dualBoard.scanCmd, 2);
}

// Regression checks: dual ignores board.link ticks, back/home never dirty, and 48-AP dual defers offscreen rows.
{
  const bigAps = Array.from({ length: 48 }, (_, i) => ({
    bssid: `30:00:00:00:00:${i.toString(16).padStart(2, "0")}`,
    ssid: `SurveyNet_${i}`,
    channel: i % 2 === 0 ? 6 : 149,
    band: i % 2 === 0 ? "2.4G" : "5G",
    rssi: -42 - (i % 40),
    auth: "WPA2",
    selected: false,
    frames: 5,
    stations: 0,
  }));
  const perfBoard: any = {
    mv: 4100, language: 1, minute: 600, second: 1, level: 95,
    networkState: 2, networkAction: 0,
    link: { name: "citric_5G", band: "5G", channel: 153, rssi: -35, ip: "192.168.1.10", gateway: "192.168.1.1", mask: "255.255.255.0" },
    stats: null, scanDuration: 15, chanHop: 1, fixedChannel: 1, scanCmd: 0, scanTarget: "", scanChannel: 0,
    scan: {
      version: 1, active: false, mode: 0, elapsed: 0, progress: 0, duration: 15, channel: 1, apCount: 48,
      pps: 0, peakPps: 0, totalPkts: 0, mgmtPkts: 0, ctrlPkts: 0, dataPkts: 0, targetPkts: 0,
      aps: bigAps, stations: [], probes: [],
    },
  };
  const pUi = preview(perfBoard, () => {});
  const pTap = (action: string) => {
    const hit = pUi.actions.find(item => item.action === action);
    assert.ok(hit, pUi.id + " " + action);
    const y = hit.y < 296 ? hit.y : hit.y - 296 + 48 - pUi.offset;
    return pUi.tap(hit.x + hit.w / 2, y + hit.h / 2);
  };
  pUi.enter("dual");
  assert.ok(pUi.tick(true, false, false) instanceof ArrayBuffer);
  const cappedLimit = pUi.limit;
  assert.ok(pUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.ok(pUi.limit > cappedLimit);
  perfBoard.link = { ...perfBoard.link, rssi: -39 };
  assert.equal(pUi.tick(true, false, true), undefined);
  assert.equal(pTap("back"), "back");
  assert.equal(pUi.tick(true, false, true), undefined);
  assert.equal(pTap("home"), "home");
  assert.equal(pUi.tick(true, false, true), undefined);
  pUi.enter("wifi");
  assert.ok(pUi.tick(true, false, true) instanceof ArrayBuffer);
  pTap("ap:0");
  assert.ok(pUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.equal(pTap("back"), "popNested");
  assert.equal(pUi.tick(true, false, true), undefined);
}

// Signal map: example ignores link ticks, mapTargets picks AP, SCAN_MAP_LISTEN (11) records to mapSave, back() stops.
{
  const mapBoard: any = {
    mv: 4100, language: 1, minute: 600, second: 100, level: 95,
    networkState: 2, networkAction: 0,
    link: { name: "HomeNet", band: "5G", channel: 153, rssi: -45, ip: "192.168.1.10", gateway: "192.168.1.1", mask: "255.255.255.0" },
    mapPoints: [], mapSave: null,
    stats: null, scanDuration: 15, chanHop: 1, fixedChannel: 1, scanCmd: 0, scanTarget: "", scanChannel: 0,
    scan: {
      version: 1, active: false, mode: 0, elapsed: 0, progress: 0, duration: 15, channel: 1, apCount: 2,
      pps: 0, peakPps: 0, totalPkts: 0, mgmtPkts: 0, ctrlPkts: 0, dataPkts: 0, targetPkts: 0, targetRssi: null,
      aps: [
        { bssid: "40:00:00:00:00:01", ssid: "HomeNet", channel: 153, band: "5G", rssi: -45, auth: "WPA3", selected: false, frames: 8, stations: 1 },
        { bssid: "40:00:00:00:00:02", ssid: "TargetB", channel: 6, band: "2.4G", rssi: -58, auth: "WPA2", selected: false, frames: 4, stations: 0 },
      ],
      stations: [], probes: [],
    },
  };
  const mUi = preview(mapBoard, () => {});
  const mTap = (action: string) => {
    const hit = mUi.actions.find(item => item.action === action);
    assert.ok(hit, mUi.id + " " + action);
    const y = hit.y < 296 ? hit.y : hit.y - 296 + 48 - mUi.offset;
    return mUi.tap(hit.x + hit.w / 2, y + hit.h / 2);
  };
  mUi.enter("map");
  const exBuf = mUi.tick(true, false);
  assert.ok(exBuf instanceof ArrayBuffer);
  const exWords = new Uint16Array(exBuf);
  let hasOp4 = false;
  for (let i = 3; i < exWords[0];) {
    const op = exWords[i];
    if (op === 4) hasOp4 = true;
    i += op === 3 ? 8 + 2 * exWords[i + 4] : op === 4 ? 15 + 3 * exWords[i + 5] + 4 * exWords[i + 14] : op === 5 ? 5 : op === 2 ? 5 : 7;
  }
  assert.ok(hasOp4);
  mapBoard.link = { ...mapBoard.link, rssi: -49 };
  assert.equal(mUi.tick(true, false), undefined);

  mTap("mapMode:survey");
  assert.ok(mUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(mTap("go:mapSetup"), "pushNested");
  assert.ok(mUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(mTap("go:mapTargets"), "pushNested");
  assert.ok(mUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(mTap("pickMapTarget:1"), "popNested");
  mUi.back();
  assert.ok(mUi.tick(true, false) instanceof ArrayBuffer);
  mUi.back();
  assert.ok(mUi.tick(true, false) instanceof ArrayBuffer);

  mTap("toggleListen");
  assert.equal(mapBoard.scanCmd, 11);
  assert.equal(mapBoard.scanTarget, "40:00:00:00:00:02");
  assert.equal(mapBoard.scanChannel, 6);
  mapBoard.scanCmd = 0;
  mapBoard.scan = { ...mapBoard.scan, version: 2, active: true, mode: 11, elapsed: 2, targetRssi: -52 };
  assert.ok(mUi.tick(true, false) instanceof ArrayBuffer);
  mTap("mapTap");
  const cursorBuf = mUi.tick(true, false)!;
  assert.ok(cursorBuf instanceof ArrayBuffer);
  // Check hint marquee only scrolls right portion (x > 50) while coordinate stays fixed on the left.
  const findHintMarqueeX = (buf: ArrayBuffer) => {
    const w = new Uint16Array(buf);
    for (let i = 3; i < w[0];) {
      const op = w[i];
      if (op === 3 && w[i + 2] >= 420 && w[i + 2] <= 440) return w[i + 1];
      i += op === 3 ? 8 + 2 * w[i + 4] : op === 4 ? 15 + 3 * w[i + 5] + 4 * w[i + 14] : op === 5 ? 5 : op === 2 ? 5 : 7;
    }
    return -1;
  };
  assert.ok(findHintMarqueeX(cursorBuf) > 50);
  mTap("record");
  assert.ok(mUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(Array.isArray(mapBoard.mapSave) && mapBoard.mapSave.length === 1);
  // Enter fullscreen plot, tap near bottom-right corner to place & record an edge point, and verify >=2 cells margin on all 4 sides.
  assert.equal(mTap("go:plot"), "pushNested");
  assert.ok(mUi.tick(true, false) instanceof ArrayBuffer);
  const mapHit = mUi.actions.find(item => item.action === "mapTap")!;
  assert.ok(mapHit);
  const edgeY = mapHit.y - 296 + 48 - mUi.offset + mapHit.h - 4;
  mUi.tap(mapHit.x + mapHit.w - 4, edgeY);
  assert.ok(mUi.tick(true, false) instanceof ArrayBuffer);
  mTap("record");
  const recBuf = mUi.tick(true, false)!;
  assert.ok(recBuf instanceof ArrayBuffer);
  const readOp4 = (buf: ArrayBuffer) => {
    const w = new Uint16Array(buf);
    for (let i = 3; i < w[0];) {
      const op = w[i];
      if (op === 4) {
        const count = w[i + 5];
        const pts: { px: number; py: number }[] = [];
        for (let k = 0; k < count; k++) pts.push({ px: w[i + 15 + k * 3], py: w[i + 15 + k * 3 + 1] });
        return { w: w[i + 3], h: w[i + 4], gridStep: w[i + 9], pts };
      }
      i += op === 3 ? 8 + 2 * w[i + 4] : op === 4 ? 15 + 3 * w[i + 5] + 4 * w[i + 14] : op === 5 ? 5 : op === 2 ? 5 : 7;
    }
    throw new Error("missing op 4");
  };
  const edgeField = readOp4(recBuf);
  assert.equal(edgeField.pts.length, 2);
  for (const pt of edgeField.pts) {
    assert.ok(pt.px >= 1.9 * edgeField.gridStep, `left margin ${pt.px} < 1.9 * ${edgeField.gridStep}`);
    assert.ok(edgeField.w - pt.px >= 1.9 * edgeField.gridStep, `right margin ${edgeField.w - pt.px} < 1.9 * ${edgeField.gridStep}`);
    assert.ok(pt.py >= 1.9 * edgeField.gridStep, `top margin ${pt.py} < 1.9 * ${edgeField.gridStep}`);
    assert.ok(edgeField.h - pt.py >= 1.9 * edgeField.gridStep, `bottom margin ${edgeField.h - pt.py} < 1.9 * ${edgeField.gridStep}`);
  }
  const p0 = edgeField.gridStep;
  mTap("zoomOut");
  const pOut1 = readOp4(mUi.tick(true, false)!).gridStep;
  mTap("zoomOut");
  const pOut2 = readOp4(mUi.tick(true, false)!).gridStep;
  assert.ok(pOut2 < pOut1 && pOut1 < p0);
  mTap("zoomIn");
  mTap("zoomIn");
  mTap("zoomIn");
  const pIn1 = readOp4(mUi.tick(true, false)!);
  assert.ok(pIn1.gridStep > p0);
  // Pan map inside fullscreen plot and verify points shift 1:1 in screen pixels.
  mUi.pan(24, -16);
  const pPan = readOp4(mUi.tick(true, false)!);
  for (let k = 0; k < pIn1.pts.length; k++) {
    const dx = Math.abs(((pPan.pts[k].px << 16) >> 16) - ((pIn1.pts[k].px << 16) >> 16) - 24);
    const dy = Math.abs(((pPan.pts[k].py << 16) >> 16) - ((pIn1.pts[k].py << 16) >> 16) + 16);
    assert.ok(dx <= 1 && dy <= 1, `pan delta mismatch dx=${dx} dy=${dy}`);
  }
  assert.equal(mTap("back"), "popNested");
  mUi.back();
  assert.ok(mUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(mUi.back(), "back");
  assert.equal(mapBoard.scanCmd, 2);
}

// Top-level elevated cards: clients (wildcard stations + probes), channel (lock + live traffic), detect (BLE/Wi-Fi alerts).
{
  const elevBoard: any = {
    mv: 4100, language: 1, minute: 600, second: 10, level: 95,
    networkState: 0, networkAction: 0, link: null, stats: null,
    scanDuration: 15, chanHop: 1, fixedChannel: 6, scanCmd: 0, scanTarget: "", scanChannel: 0,
    scan: {
      version: 1, active: false, mode: 0, elapsed: 0, progress: 0, duration: 15, channel: 6, apCount: 1,
      pps: 0, peakPps: 0, totalPkts: 0, mgmtPkts: 0, ctrlPkts: 0, dataPkts: 0, targetPkts: 0,
      aps: [{ bssid: "50:00:00:00:00:01", ssid: "Lab5G", channel: 149, band: "5G", rssi: -46, auth: "WPA3", selected: false, frames: 8, stations: 1 }],
      stations: [{ ap: "50:00:00:00:00:01", mac: "CC:11:22:33:44:55", rssi: -54, frames: 4 }],
      probes: [{ ssid: "MyPhoneProbe", mac: "DD:11:22:33:44:55", rssi: -60, count: 3 }],
    },
    bleCmd: 0, bleTarget: "", bleDuration: 15, bleActive: 1,
    ble: {
      version: 1, active: false, mode: 0, elapsed: 0, duration: 15, progress: 0, count: 1, alertCount: 1,
      targetRssi: null, targetFrames: 0,
      devices: [{ addr: "AA:BB:CC:00:11:22", addrType: 1, name: "Flipper Test", rssi: -55, tag: "flipper", vendor: "Flipper", mfgId: 0, svcUuid: 0x3081, selected: false, frames: 3 }],
    },
    capCmd: 0, capMode: 0, capDuration: 30, capChannel: 1, capTarget: "",
    capture: { version: 1, active: false, mode: 3, channel: 6, target: "", duration: 30, elapsed: 4, progress: 0.13, packets: 12, mgmt: 8, ctrl: 0, data: 4, beacon: 2, probe: 2, deauth: 5, eapol: 2, dropped: 0, pps: 0, bytes: 1024, capacity: 524288, full: false, exported: false, error: "" },
  };
  const eUi = preview(elevBoard, () => {});
  const eTap = (action: string) => {
    const hit = eUi.actions.find(item => item.action === action);
    assert.ok(hit, eUi.id + " " + action);
    if (hit.y >= 296) eUi.offset = Math.max(0, Math.min(eUi.limit, hit.y - 296));
    const y = hit.y < 296 ? hit.y : hit.y - 296 + 48 - eUi.offset;
    return eUi.tap(hit.x + hit.w / 2, y + hit.h / 2);
  };

  eUi.enter("clients");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.limit, 0);
  eTap("startClientsSta");
  assert.equal(elevBoard.scanCmd, 4);
  assert.equal(elevBoard.scanTarget, "");
  elevBoard.scanCmd = 0;
  elevBoard.scan = { ...elevBoard.scan, version: 2, active: true, mode: 4, staCount: 18 };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.limit, 0);
  assert.ok(eUi.actions.some(a => a.action === "stopScan"));
  eTap("stopScan");
  assert.equal(elevBoard.scanCmd, 2);
  elevBoard.scanCmd = 0;
  const manyStas = Array.from({ length: 20 }, (_, i) => ({
    ap: "50:00:00:00:00:01",
    mac: `CC:11:22:33:44:${i.toString(16).padStart(2, "0")}`,
    rssi: -45 - i,
    frames: 10 + i,
  }));
  elevBoard.scan = { ...elevBoard.scan, version: 3, active: false, mode: 0, stations: manyStas };
  assert.ok(eUi.tick(true, false, false) instanceof ArrayBuffer);
  const cappedStaLimit = eUi.limit;
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.ok(eUi.limit > cappedStaLimit);
  assert.equal(eTap("go:clientsTargets"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.id, "clientsTargets");
  assert.equal(eTap("pickClientsTarget:0"), "popNested");
  eUi.back();
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  eTap("clientsTab:probe");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  eTap("startClientsProbe");
  assert.equal(elevBoard.scanCmd, 7);
  assert.equal(elevBoard.scanTarget, "");
  elevBoard.scanCmd = 0;
  elevBoard.scan = { ...elevBoard.scan, version: 4, active: true, mode: 7, probeCount: 5 };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.limit, 0);
  assert.equal(eUi.back(), "back");
  assert.equal(elevBoard.scanCmd, 2);
  elevBoard.scanCmd = 0;
  elevBoard.scan = { ...elevBoard.scan, version: 5, active: false, mode: 0 };

  eUi.enter("channel");
  assert.ok(eUi.tick(true, false, false) instanceof ArrayBuffer);
  const cappedChLimit = eUi.limit;
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.ok(eUi.limit > cappedChLimit);
  eTap("chBand:5G");
  assert.ok(eUi.tick(true, false, false) instanceof ArrayBuffer);
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  eTap("setCh:36");
  assert.equal(elevBoard.fixedChannel, 36);
  assert.equal(elevBoard.chanHop, 0);
  eTap("channelTab:traffic");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.limit, 0);
  eTap("startChRaw");
  assert.equal(elevBoard.scanCmd, 6);
  assert.equal(elevBoard.scanTarget, "");
  assert.equal(elevBoard.scanChannel, 36);
  elevBoard.scanCmd = 0;
  elevBoard.scan = { ...elevBoard.scan, version: 6, active: true, mode: 6 };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.limit, 0);
  assert.equal(eUi.back(), "back");
  assert.equal(elevBoard.scanCmd, 2);
  elevBoard.scanCmd = 0;

  eUi.enter("detect");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(eUi.actions.some(a => a.action === "detectBle:0"));
  assert.equal(eTap("detectBle:0"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.id, "bleDetail");
  eUi.back();
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eTap("goCapEvents"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.id, "capture");

  // LAN discovery: ARP subnet scan + host detail + ICMP Ping.
  elevBoard.networkState = 2;
  elevBoard.link = { name: "citric_5G", band: "5G", channel: 153, rssi: -32, ip: "192.168.1.20", gateway: "192.168.1.1", mask: "255.255.255.0" };
  elevBoard.lanCmd = 0;
  elevBoard.lanTarget = "";
  elevBoard.lan = { version: 1, scanning: false, probed: 0, total: 0, progress: 0, hostCount: 0, pingActive: false, pingTarget: "", pingSent: 0, pingRecv: 0, pingLastMs: null, pingMinMs: null, pingMaxMs: null, pingAvgMs: null, pingDone: false, pingErr: "", hosts: [] };
  eUi.enter("lan");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.limit, 0);
  assert.ok(eUi.actions.some(a => a.action === "lanScan") && eUi.actions.some(a => a.action === "lanPingGw"));
  eTap("lanScan");
  assert.equal(elevBoard.lanCmd, 1);
  elevBoard.lanCmd = 0;
  elevBoard.lan = { ...elevBoard.lan, version: 2, scanning: true, probed: 64, total: 254, progress: 0.25, hostCount: 2, hosts: [{ ip: "192.168.1.1", mac: "BA:C5:99:68:2A:75", vendor: "Private", gw: true, self: false, rtt: null }] };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.limit, 0);
  assert.ok(eUi.actions.some(a => a.action === "lanStop"));
  const manyHosts = Array.from({ length: 12 }, (_, i) => ({
    ip: `192.168.1.${i + 1}`,
    mac: `D0:CF:13:00:00:${i.toString(16).padStart(2, "0")}`,
    vendor: "Espressif",
    gw: i === 0,
    self: i === 1,
    rtt: i === 0 ? 4 : null,
  }));
  elevBoard.lan = { ...elevBoard.lan, version: 3, scanning: false, probed: 254, total: 254, progress: 1, hostCount: 12, hosts: manyHosts };
  assert.ok(eUi.tick(true, false, false) instanceof ArrayBuffer);
  const cappedLanLimit = eUi.limit;
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.ok(eUi.limit > cappedLanLimit);
  assert.equal(eTap("lanHost:0"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.id, "lanHostDetail");
  assert.equal(eUi.limit, 0);
  eTap("lanPingStart");
  assert.equal(elevBoard.lanCmd, 4);
  assert.equal(elevBoard.lanTarget, "192.168.1.1");
  elevBoard.lanCmd = 0;
  elevBoard.lan = { ...elevBoard.lan, version: 4, pingActive: true, pingTarget: "192.168.1.1", pingSent: 2, pingRecv: 2, pingLastMs: 3, pingMinMs: 2, pingMaxMs: 4, pingAvgMs: 3, pingDone: false };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(eUi.actions.some(a => a.action === "lanStop"));
  eUi.back();
  assert.equal(elevBoard.lanCmd, 2);
  elevBoard.lanCmd = 0;
  eUi.leave();

  // Multi-target Signal Finder: pick scanned Wi-Fi AP (mode 11) and BLE device (mode 4) + live RSSI chart.
  eUi.enter("signal");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.limit, 0);
  assert.equal(eTap("go:signalTargets"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.id, "signalTargets");
  assert.equal(eTap("pickSigTarget:ap:0"), "popNested");
  eUi.back();
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  eTap("sigStart");
  assert.equal(elevBoard.scanCmd, 11);
  assert.equal(elevBoard.scanTarget, "50:00:00:00:00:01");
  elevBoard.scanCmd = 0;
  elevBoard.scan = { ...elevBoard.scan, version: 12, active: true, mode: 11, elapsed: 2, targetRssi: -41 };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(eUi.actions.some(a => a.action === "sigStop"));
  eTap("sigStop");
  assert.equal(elevBoard.scanCmd, 2);
  elevBoard.scanCmd = 0;
  elevBoard.scan = { ...elevBoard.scan, version: 13, active: false, mode: 0 };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eTap("go:signalTargets"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  eTap("sigTab:ble");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eTap("pickSigTarget:ble:0"), "popNested");
  eUi.back();
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  eTap("sigStart");
  assert.equal(elevBoard.bleCmd, 4);
  assert.equal(elevBoard.bleTarget, "AA:BB:CC:00:11:22");
  elevBoard.bleCmd = 0;
  elevBoard.ble = { ...elevBoard.ble, version: 2, active: true, mode: 4, elapsed: 3, targetRssi: -49 };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.back(), "back");
  assert.equal(elevBoard.bleCmd, 2);
  elevBoard.bleCmd = 0;

  // Upgraded Security Alerts: Wi-Fi patrol + Deauth/Pine/RemoteID events + BLE unified alerts.
  elevBoard.detectCmd = 0;
  elevBoard.detect = {
    version: 1, active: false, elapsed: 0, channel: 1, pkts: 0, deauth: 0, sae: 0, pine: 0, remoteId: 0, events: []
  };
  eUi.enter("detect");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  eTap("detectStart");
  assert.equal(elevBoard.detectCmd, 1);
  elevBoard.detectCmd = 0;
  elevBoard.detect = {
    version: 2, active: true, elapsed: 4, channel: 36, pkts: 120, deauth: 3, sae: 0, pine: 1, remoteId: 1,
    events: [
      { kind: "deauth", mac: "AA:BB:CC:11:22:33", channel: 6, rssi: -52, count: 3, label: "Deauth 11:22:33" },
      { kind: "remoteId", mac: "60:60:1F:12:34:56", channel: 6, rssi: -63, count: 1, label: "DJI-TEST-0042" },
    ]
  };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.limit, 0);
  assert.ok(eUi.actions.some(a => a.action === "detectStop"));
  eTap("detectStop");
  assert.equal(elevBoard.detectCmd, 2);
  elevBoard.detectCmd = 0;
  elevBoard.detect = { ...elevBoard.detect, version: 3, active: false };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(eUi.actions.some(a => a.action === "detectClear") && eUi.actions.some(a => a.action === "detectBle:0"));
  eTap("detectClear");
  assert.equal(elevBoard.detectCmd, 3);
  elevBoard.detectCmd = 0;

  // Humanized Associated Stations: clients & apStations -> stationDetail -> staTrack / staCapture.
  elevBoard.lan = {
    ...elevBoard.lan, version: 10, scanning: false, pingActive: false,
    hosts: [
      { ip: "192.168.1.42", mac: "D0:CF:13:01:02:03", vendor: "Espressif", flags: 0 },
    ]
  };
  elevBoard.scan = {
    ...elevBoard.scan,
    version: 20, active: false, mode: 0, channel: 36,
    aps: [
      { bssid: "50:00:00:00:00:01", ssid: "Lab5G", channel: 36, band: "5G", rssi: -48, auth: "WPA2", selected: false, frames: 20, stations: 2 }
    ],
    stations: [
      { ap: "50:00:00:00:00:01", mac: "D0:CF:13:01:02:03", rssi: -46, frames: 28, vendor: "Espressif", priv: false },
      { ap: "50:00:00:00:00:01", mac: "DA:11:22:33:44:55", rssi: -68, frames: 6, vendor: "", priv: true },
    ]
  };
  eUi.enter("clients");
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  eTap("clientsTab:sta");
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.ok(eUi.actions.some(a => a.action === "staRow:0") && eUi.actions.some(a => a.action === "staRow:1"));
  assert.equal(eTap("staRow:0"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.id, "stationDetail");
  assert.equal(eUi.limit, 0);
  assert.ok(eUi.actions.some(a => a.action === "staTrack") && eUi.actions.some(a => a.action === "staCapture"));
  assert.equal(eTap("staTrack"), "pushNested");
  assert.equal(eUi.id, "signal");
  assert.equal(elevBoard.scanCmd, 11);
  assert.equal(elevBoard.scanTarget, "D0:CF:13:01:02:03");
  assert.equal(elevBoard.scanChannel, 36);
  elevBoard.scanCmd = 0;
  elevBoard.scan = { ...elevBoard.scan, version: 21, active: true, mode: 11, elapsed: 2, targetRssi: -43 };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.back(), "popNested");
  assert.equal(elevBoard.scanCmd, 2);
  elevBoard.scanCmd = 0;
  elevBoard.scan = { ...elevBoard.scan, version: 22, active: false, mode: 0 };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.id, "stationDetail");
  assert.equal(eTap("staCapture"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.id, "capture");
  eTap("capStart");
  assert.equal(elevBoard.capCmd, 1);
  assert.equal(elevBoard.capTarget, "D0:CF:13:01:02:03");
  assert.equal(elevBoard.capChannel, 36);
  elevBoard.capCmd = 0;
  assert.equal(eUi.back(), "popNested");
  eUi.leave();

  // Direct AP -> apStations -> stationDetail path also exposes clickable staRow actions.
  eUi.enter("wifi");
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.equal(eTap("ap:0"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eTap("go:apStations"), "pushNested");
  assert.equal(elevBoard.scanCmd, 4);
  elevBoard.scanCmd = 0;
  elevBoard.scan = { ...elevBoard.scan, version: 23, active: false, mode: 0 };
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.ok(eUi.actions.some(a => a.action === "staRow:0"));
  assert.equal(eTap("staRow:0"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.id, "stationDetail");
  eUi.leave();

  // Humanized Probe Requests: wildcard vs directed classification, filter pills, probeDetail -> probeTrack / probeCapture.
  elevBoard.scan = {
    ...elevBoard.scan,
    version: 24, active: false, mode: 0, channel: 6,
    probes: [
      { ssid: "* AA:11:22:33:44:55", mac: "DA:11:22:33:44:55", rssi: -68, count: 4, wild: true, vendor: "", priv: true },
      { ssid: "Lab5G", mac: "D0:CF:13:01:02:03", rssi: -47, count: 3, wild: false, vendor: "Espressif", priv: false },
    ]
  };
  eUi.enter("clients");
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  eTap("clientsTab:probe");
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.ok(eUi.actions.some(a => a.action === "probeFilter:named") && eUi.actions.some(a => a.action === "probeRow:1"));
  eTap("probeFilter:named");
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.ok(eUi.actions.some(a => a.action === "probeRow:0") && !eUi.actions.some(a => a.action === "probeRow:1"));
  assert.equal(eTap("probeRow:0"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.id, "probeDetail");
  assert.equal(eUi.limit, 0);
  assert.ok(eUi.actions.some(a => a.action === "probeTrack") && eUi.actions.some(a => a.action === "probeCapture"));
  assert.equal(eTap("probeTrack"), "pushNested");
  assert.equal(eUi.id, "signal");
  assert.equal(elevBoard.scanCmd, 11);
  assert.equal(elevBoard.scanTarget, "D0:CF:13:01:02:03");
  elevBoard.scanCmd = 0;
  elevBoard.scan = { ...elevBoard.scan, version: 25, active: true, mode: 11, elapsed: 2, targetRssi: -44 };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.back(), "popNested");
  assert.equal(elevBoard.scanCmd, 2);
  elevBoard.scanCmd = 0;
  elevBoard.scan = { ...elevBoard.scan, version: 26, active: false, mode: 0 };
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eTap("probeCapture"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.id, "capture");
  eTap("capStart");
  assert.equal(elevBoard.capCmd, 1);
  assert.equal(elevBoard.capMode, 2);
  assert.equal(elevBoard.capTarget, "D0:CF:13:01:02:03");
  elevBoard.capCmd = 0;
  eUi.leave();

  // Upgraded Console: full activity events + USB serial log + interactive detail/send/clear + clockBase/uptime timestamps.
  elevBoard.clockBase = 13 * 3600 + 45 * 60;
  elevBoard.consoleCmd = 0;
  elevBoard.stats = {
    ...(elevBoard.stats || {}),
    ble: true, revision: 100, usb: true, rx: 128, tx: 256, syncs: 2,
    internal: 40000, psram: 1500000,
    serialLog: [
      { sec: 18, dir: "R", text: "PING" },
      { sec: 18, dir: "T", text: "C5 PONG" },
    ]
  };
  eUi.enter("console");
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.ok(eUi.actions.some(a => a.action === "consoleTab:usb") && eUi.actions.some(a => a.action === "logRow:0"));
  assert.equal(eTap("logRow:0"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.id, "consoleDetail");
  assert.equal(eUi.limit, 0);
  eUi.back();
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  eTap("consoleTab:usb");
  elevBoard.clockBase = -1;
  elevBoard.minute = -1;
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.ok(eUi.actions.some(a => a.action === "usbRow:0") && eUi.actions.some(a => a.action === "clearSerial"));
  assert.equal(eTap("usbRow:0"), "pushNested");
  assert.ok(eUi.tick(true, false) instanceof ArrayBuffer);
  assert.equal(eUi.id, "consoleDetail");
  eUi.back();
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  eTap("consoleSend");
  assert.equal(elevBoard.consoleCmd, 1);
  elevBoard.consoleCmd = 0;
  eTap("clearSerial");
  assert.equal(elevBoard.consoleCmd, 2);
  assert.ok(eUi.tick(true, false, true) instanceof ArrayBuffer);
  assert.ok(!eUi.actions.some(a => a.action === "clearSerial"));
  eUi.leave();
}

// New feature suite: Zigbee 15.4 scanner, Channel congestion radar, LAN Health & Room Audit, and BLE Sentinel.
{
  const fBoard: any = {
    mv: 4120, language: 1, minute: 620, second: 30, level: 96,
    networkState: 2, networkAction: 0,
    link: { name: "HomeNet", band: "2.4G", channel: 6, rssi: -45, ip: "192.168.1.50", gateway: "192.168.1.1", mask: "255.255.255.0" },
    stats: null, scanDuration: 15, chanHop: 1, fixedChannel: 6, scanCmd: 0, scanTarget: "", scanChannel: 0,
    scan: {
      version: 1, active: false, mode: 0, elapsed: 0, progress: 0, duration: 15, channel: 6, apCount: 3,
      pps: 0, peakPps: 0, totalPkts: 0, mgmtPkts: 0, ctrlPkts: 0, dataPkts: 0, targetPkts: 0,
      aps: [
        { bssid: "10:00:00:00:00:01", ssid: "Busy1", channel: 6, band: "2.4G", rssi: -38, auth: "WPA2", selected: false, frames: 20, stations: 1 },
        { bssid: "10:00:00:00:00:02", ssid: "Busy2", channel: 6, band: "2.4G", rssi: -42, auth: "WPA2", selected: false, frames: 18, stations: 1 },
        { bssid: "10:00:00:00:00:03", ssid: "Quiet5", channel: 36, band: "5G", rssi: -55, auth: "WPA2", selected: false, frames: 10, stations: 0 },
      ],
      stations: [], probes: [],
    },
    zbCmd: 0,
    zb: {
      version: 1, active: false, ch: 17, progress: 0, left: 0, totalFrames: 12, err: "",
      channels: Array.from({ length: 16 }, (_, i) => ({ ch: 11 + i, ed: -92, peak: -68, frames: i === 6 ? 12 : 0, beacons: 2, pans: i === 6 ? 1 : 0 })),
      pans: [{ pan: "0x1A2B", ch: 17, rssi: -60, lqi: 180, frames: 12, beacons: 2, kind: "Zigbee" }],
    },
    lanCmd: 0, lanTarget: "",
    lan: {
      version: 1, scanning: false, probed: 0, total: 0, progress: 0, hostCount: 2,
      pingActive: false, pingTarget: "", pingSent: 0, pingRecv: 0, pingDone: false, pingErr: "",
      health: { active: false, done: true, sent: 20, recv: 20, loss: 0, avgMs: 4, jitterMs: 1, minMs: 2, maxMs: 8, dnsState: 2, dnsMs: 18, rtts: [3, 4, 5, 4] },
      auditActive: false, auditDone: true, auditProbed: 1, auditTotal: 1, suspectCount: 1,
      hosts: [
        { ip: "192.168.1.99", mac: "C0:56:E3:11:22:33", vendor: "Hikvision", self: false, gw: false, rtt: 5, ports: 3, risk: 2 },
        { ip: "192.168.1.1", mac: "30:C5:99:00:00:01", vendor: "TP-Link", self: false, gw: true, rtt: 2, ports: 0, risk: 0 },
      ],
    },
    bleCmd: 0, bleTarget: "", bleDuration: 15, bleActive: 1,
    ble: {
      version: 1, active: false, mode: 0, elapsed: 0, duration: 15, progress: 0, count: 0, alertCount: 0, error: "",
      sentinelActive: false, sentinelSec: 0, followerCount: 1,
      trackers: [{ addr: "AA:BB:CC:11:22:33", name: "Apple", rssi: -58, maxRssi: -52, windows: 4, sightings: 12, span: 48, follower: true }],
      devices: [],
    },
  };

  // Channel analyzer unit test: CH 6 is busiest, so best24 should recommend CH 1 or CH 11 (not 6).
  const chAnalysis = analyzeChannels(fBoard.scan.aps, fBoard.link);
  assert.ok(chAnalysis.best24 === 1 || chAnalysis.best24 === 11);
  assert.equal(chAnalysis.curEval?.ch, 6);
  assert.equal(chAnalysis.curEval?.tier, "busy");

  const fUi = preview(fBoard, () => {});
  const fTap = (action: string) => {
    const h = fUi.actions.find(item => item.action === action);
    assert.ok(h, "missing " + action);
    return fUi.tap(h.x + h.w / 2, h.y + h.h / 2);
  };

  // Channel Radar UI + Lock recommended channel
  fUi.enter("channel");
  assert.ok(fUi.tick(true, false) instanceof ArrayBuffer);
  fTap("channelTab:radar");
  assert.ok(fUi.tick(true, false) instanceof ArrayBuffer);
  fTap("radarLockBest:" + chAnalysis.best24);
  assert.equal(fBoard.fixedChannel, chAnalysis.best24);
  assert.equal(fBoard.chanHop, 0);
  fUi.leave();

  // Zigbee UI flow
  fUi.enter("zigbee");
  assert.ok(fUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(fUi.actions.some(a => a.action === "zbStart") && fUi.actions.some(a => a.action === "zbClear"));
  fTap("zbStart");
  assert.equal(fBoard.zbCmd, 1);
  fBoard.zbCmd = 0;
  fBoard.zb = { ...fBoard.zb, version: 2, active: true, ch: 15, progress: 0.4, left: 7 };
  assert.ok(fUi.tick(true, false) instanceof ArrayBuffer);
  fTap("zbStop");
  assert.equal(fBoard.zbCmd, 2);
  fBoard.zbCmd = 0;
  fBoard.zb = {
    version: 3, active: false, ch: 26, progress: 0, left: 0, totalFrames: 0, probes: 16, err: "",
    channels: [{ ch: 13, ed: -52, peak: -52, frames: 0, beacons: 0, pans: 0 }],
    pans: [],
  };
  assert.ok(fUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(fUi.actions.some(a => a.action === "zbClear"));
  fUi.leave();

  // LAN Health & Room Audit UI flow
  fUi.enter("lan");
  assert.ok(fUi.tick(true, false) instanceof ArrayBuffer);
  fTap("lanTab:health");
  assert.ok(fUi.tick(true, false) instanceof ArrayBuffer);
  assert.ok(fUi.limit > 0);
  fTap("lanHealthStart");
  assert.equal(fBoard.lanCmd, 5);
  fBoard.lanCmd = 0;
  fTap("lanTab:audit");
  assert.ok(fUi.tick(true, false) instanceof ArrayBuffer);
  fTap("lanAuditStart");
  assert.equal(fBoard.lanCmd, 6);
  fBoard.lanCmd = 0;
  fUi.leave();

  // BLE Sentinel Guard tab + direct jump to bleTrack
  fUi.enter("ble");
  assert.ok(fUi.tick(true, false) instanceof ArrayBuffer);
  fTap("bleFilter:sentinel");
  assert.ok(fUi.tick(true, false) instanceof ArrayBuffer);
  fTap("bleSentinelStart");
  assert.equal(fBoard.bleCmd, 6);
  fBoard.bleCmd = 0;
  assert.equal(fTap("sentinelTrack:AA:BB:CC:11:22:33"), "pushNested");
  assert.equal(fUi.id, "bleTrack");
  assert.equal(fBoard.bleCmd, 4);
  assert.equal(fBoard.bleTarget, "AA:BB:CC:11:22:33");
  fUi.leave();
}

console.log("Controls and device data tests passed");
