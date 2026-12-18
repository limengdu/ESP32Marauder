import { menuCanvas } from "./canvas.js";
import { captions, keys } from "./catalog.ts";

const states=["netOff","joining","online","failed","unavailable"];
const durations=[10,15,30,60,120,300];
const ch24=[1,2,3,4,5,6,7,8,9,10,11,12,13];
const ch5=[36,40,44,48,52,56,60,64,100,104,108,112,116,132,136,140,144,149,153,157,161,165];
const subTools=["apStations","apPackets","apRaw","apProbes","markedMonitor","clients","channel"];
const toolModes={apStations:4,apPackets:5,apRaw:6,apProbes:7,markedMonitor:9};
const escape=value=>String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const pad=n=>String(n).padStart(2,"0");
const time=seconds=>Math.floor(seconds/3600)+":"+pad(Math.floor(seconds/60)%60)+":"+pad(Math.floor(seconds)%60);
const db=link=>link?.rssi==null?"—":link.rssi+" dBm";
const same=(a,b)=>a && b && a.name===b.name && a.band===b.band;
const icon=key=>'<icon class="'+key+'"></icon>';
const button=(action,text,cls="primary",disabled=false)=>'<button class="btn '+cls+'" data-do="'+action+'"'+(disabled?" disabled":"")+'>'+text+'</button>';
const block=(cls,body)=>'<div class="'+cls+'">'+body+'</div>';
const panel=body=>block("panel",body);
const note=text=>block("note",text);
const row=(key,label,action)=>'<button class="row" data-do="'+action+'">'+icon(key)+'<span>'+label+'</span>'+icon("next")+'</button>';
const optRow=(key,label,value,action)=>'<button class="row" data-do="'+action+'">'+icon(key)+'<span>'+label+'</span><b>'+escape(value)+'</b>'+icon("next")+'</button>';
const name=link=>block("network-name",escape(link.name));
const read=(label,value,color="white")=>block("readout","<span>"+label+'</span><b class="'+color+'">'+(value??"—")+"</b>");
const compact=(label,value)=>block("spread","<small>"+label+"</small><b>"+(value??"—")+"</b>");
const metric=(title,value,color)=>block("metric","<span>"+title+'</span><b class="'+color+'">'+value+"</b>");
const header=title=>block("header",button("back",icon("back"),"")+"<b>"+title+"</b>"+button("home",icon("home"),""));
const frame=(title,body,actions="",view="")=>header(title)+block("scroll "+view,block("stack",body))+(actions?block("actions",actions):"");
const mapSample=[
  [0,0,-63],[4,0,-58],[8,0,-72],[12,0,-83],
  [0,3,-50],[3,3,-41],[6,3,-55],[9,3,-72],[12,3,-81],
  [0,6,-54],[3,6,-48],[6,6,-61],[9,6,-68],[12,6,-75],
].map(([x,y,rssi])=>({x,y,rssi}));
const mapSampleWalls=[[5.1,6,5.1,2.5],[5.1,1.4,5.1,0],[9.1,6,9.1,4.4],[9.1,3.3,9.1,1.5],[9.1,1.5,12,1.5]];
const bars=rssi=>{
  const tone=rssi>-60?"green":rssi>-72?"blue":"orange";
  return '<span class="bars '+tone+'">'+[0,1,2,3].map(i=>'<i'+(rssi>=-90+i*11?' class="on"':'')+'></i>').join("")+"</span>";
};

export function analyzeChannels(aps, curLink) {
  const ch5List=[36,40,44,48,52,56,60,64,149,153,157,161,165];
  const scoreFor=(ch, list, overlap)=>list.reduce((sum,ap)=>{
    if(!ap || !ap.channel) return sum;
    const d=Math.abs(ch-ap.channel);
    const w=d===0?1:overlap?(d===1?0.6:d===2?0.3:0):0;
    if(!w) return sum;
    return sum + Math.max(8, 105 + (ap.rssi ?? -95)) * w;
  }, 0);
  const raw24=[];
  for(let ch=1; ch<=13; ch++) raw24.push({ ch, score: scoreFor(ch, aps||[], true) });
  const raw5=ch5List.map(ch=>({ ch, score: scoreFor(ch, aps||[], false) }));
  const max24=Math.max(120, ...raw24.map(b=>b.score));
  const max5=Math.max(120, ...raw5.map(b=>b.score));
  const toTier=(s, norm)=>norm>=0.65 || s>=180?"busy":norm>=0.3 || s>=75?"mod":"clean";
  const bars24=raw24.map(b=>{ const load=Math.min(1,b.score/max24); return { ch:b.ch, load, score:b.score, tier:toTier(b.score,load) }; });
  const bars5=raw5.map(b=>{ const load=Math.min(1,b.score/max5); return { ch:b.ch, load, score:b.score, tier:toTier(b.score,load) }; });
  const nonOverlap=bars24.filter(b=>b.ch===1 || b.ch===6 || b.ch===11);
  const best24=nonOverlap.slice().sort((a,b)=>a.score-b.score)[0]?.ch ?? 1;
  const nonDfs=bars5.filter(b=>b.ch<=48 || b.ch>=149);
  const best5=(nonDfs.length?nonDfs:bars5).slice().sort((a,b)=>a.score-b.score)[0]?.ch ?? 149;
  let curEval=null;
  if(curLink?.channel) {
    const m=(curLink.channel>14?bars5:bars24).find(b=>b.ch===curLink.channel);
    if(m) curEval={ ch:m.ch, tier:m.tier };
  }
  return { best24, best5, curEval, bars24, bars5 };
}

export function preview(board,changeLanguage) {
  const canvas=menuCanvas();
  const t=id=>captions[id]?.[board.language]??id;
  let route="", top=0, paths=[], dirty=true, editor=null, language=-1;
  let band="", search="", selected, visibleRows=[];
  let current, history=[], chart=[], grid=[], cell=0;
  let stats, status, events=[], lastMv, lastMinute, lastClockBase=-2;
  let scanSort="strongest", activeAp=null, scanSnap=null, scanVersion=-1;
  let scanDur=15, scanHop=1, fixedCh=1, scannedAps=[], scannedStations=[], scannedProbes=[];
  let markedOnly=false, chBand="2.4G", dualBand="", dualBase=null;
  let mapMode="example", mapPos="indoor", mapTargetBssid="", mapX=0, mapY=0;
  let mapMarker=5, mapZoomDelta=0, mapListen=false, mapPoints=[], mapPointsRef=null, mapProj=null, mapCenter=null;
  let csiMode="passive", csiTargetBssid="", csiSnap=null, csiVersion=-1, csiPending=false, csiLocalErr="";
  let bleSnap=null, bleVersion=-1, bleDevs=[], bleFilter="", bleSort="strongest", bleSearch="", bleActiveAddr="";
  let bleCap=Infinity, blePending=0, bleTrackChart=[], lastBleElapsed=-1;
  let capSnap=null, capVersion=-1, capPending=false, capMode=0, capDuration=30, capTargetBssid="", capTargetLabel="", capTargetChannel=0, capPkts=[], capActivePkt=null, capModePicked=false;
  let lanSnap=null, lanVersion=-1, lanPendingMode="", lanHosts=[], lanActiveIp="", lanTab="hosts";
  let detectSnap=null, detectVersion=-1, detectPending=false, detectEvents=[];
  let zbSnap=null, zbVersion=-1, zbPending=false;
  let sigTab="wifi", sigMode="current", sigTargetId="", sigTargetName="", sigTargetChannel=1, sigChart=[], sigTracking=false, sigLastElapsed=-1, sigCap=Infinity;
  let clientsTab="sta", clientsTargetBssid="", channelTab="lock", activeStation=null, stationListRows=[], probeFilter="all", activeProbe=null, probeListRows=[];
  let consoleTab="events", serialLines=[], activeConsoleEntry=null, lastDetectEvCount=0;
  let pktChart=[], lastPktElapsed=-1, hasScanned=false, wifiCap=Infinity, dualCap=Infinity, clientsCap=Infinity, apStaCap=Infinity, chCap=Infinity, detectCap=Infinity, lanCap=Infinity, consoleCap=Infinity, pendingMode=0, resetTop=false, savedLinksRef=null;

  function logTime(sec) {
    const sSec=Math.floor(sec||0);
    let base=-1;
    if(typeof board.clockBase==="number" && board.clockBase>=0) base=board.clockBase;
    else if(typeof board.minute==="number" && board.minute>=0) {
      base=((board.minute*60-Math.floor(board.second||0))%86400+86400)%86400;
    }
    if(base>=0) {
      const s=((base+sSec)%86400+86400)%86400;
      return pad(Math.floor(s/3600))+":"+pad(Math.floor(s/60)%60)+":"+pad(s%60);
    }
    const u=Math.max(0,sSec);
    return u<3600?("+"+pad(Math.floor(u/60))+":"+pad(u%60)):("+"+Math.floor(u/3600)+":"+pad(Math.floor(u/60)%60)+":"+pad(u%60));
  }
  function event(label, detail="", cat="sys") {
    events.unshift({sec:Math.floor(board.second||0), label, detail:detail?String(detail):"", cat});
    if(events.length>40) events.pop();
    if(route==="console") dirty=true;
  }
  function update() {
    if(status!==board.networkState) {
      status=board.networkState;
      const ssid=(status===2 && board.link?.name)?board.link.name:"";
      event(states[status], ssid, "wifi");
      dirty=true;
    }
    const link=status===2?board.link:null;
    if(current!==link) {
      const linkChanged=!same(current,link);
      if(linkChanged) {
        chart=[];
        grid=[];
        cell=0;
      }
      current=link;
      if(current) {
        history=history.filter(item=>!same(item,current));
        history.unshift(current);
        if(history.length>12) history.pop();
        chart.push({value:current.rssi??null});
        if(chart.length>60) chart.shift();
      }
      if(["myWifi","detail","lan","lanHostDetail","signal","linkOptions","motionTargets"].includes(route) ||
         (linkChanged && route==="motion" && !csiSnap?.active && !csiPending) ||
         (linkChanged && route==="capture" && !capSnap?.active && !capPending) ||
         ((route==="map" || route==="plot") && mapMode==="survey" && mapListen && listeningCurrentLink())) dirty=true;
    }
    if(Array.isArray(board.mapPoints) && board.mapPoints!==mapPointsRef) {
      mapPointsRef=board.mapPoints;
      mapPoints=board.mapPoints.slice();
      if(["map","plot","mapSetup","mapHistory"].includes(route)) dirty=true;
    }
    if(Array.isArray(board.savedLinks) && board.savedLinks!==savedLinksRef) {
      savedLinksRef=board.savedLinks;
      const merged=current?[current]:[];
      for(const item of board.savedLinks) {
        if(!merged.some(v=>same(v,item))) merged.push(item);
      }
      history=merged.slice(0,12);
      dirty=true;
    }
    const nextScan=board.scan||null;
    const nextVersion=nextScan?.version??-1;
    if(nextVersion!==scanVersion || nextScan!==scanSnap) {
      const wasActive=scanSnap?.active && (scanSnap?.mode===1 || scanSnap?.mode===10);
      const wasClientActive=scanSnap?.active && (scanSnap?.mode===4 || scanSnap?.mode===7);
      const wasMapListen=scanSnap?.active && scanSnap?.mode===11;
      scanSnap=nextScan;
      scanVersion=nextVersion;
      pendingMode=0;
      if(Array.isArray(scanSnap?.aps)) scannedAps=scanSnap.aps;
      if(Array.isArray(scanSnap?.stations)) scannedStations=scanSnap.stations;
      if(Array.isArray(scanSnap?.probes)) scannedProbes=scanSnap.probes;
      if(wasActive && !scanSnap?.active) {
        hasScanned=true;
        event("evScanDone", scannedAps.length+" AP", "wifi");
      }
      if(wasClientActive && !scanSnap?.active) { clientsCap=6; apStaCap=6; }
      if(wasMapListen && !scanSnap?.active) mapListen=false;
      if(!wasActive && scanSnap?.active && (scanSnap.mode===1 || scanSnap.mode===10)) event("scan", "", "wifi");
      if((scanSnap?.mode===5 || scanSnap?.mode===6 || scanSnap?.mode===9) && scanSnap.active) {
        const el=scanSnap.elapsed??0;
        if(el!==lastPktElapsed) {
          lastPktElapsed=el;
          pktChart.push({value:scanSnap.pps??0});
          if(pktChart.length>60) pktChart.shift();
        }
      }
      if(route==="signal" && (sigMode==="ap" || sigMode==="sta") && sigTracking && scanSnap?.mode===11 && scanSnap.active) {
        const el=scanSnap.elapsed??0;
        if(el!==sigLastElapsed) {
          sigLastElapsed=el;
          if(scanSnap.targetRssi!=null) {
            sigChart.push({value:scanSnap.targetRssi});
            if(sigChart.length>60) sigChart.shift();
          }
        }
      }
      if(route==="signal" && (sigMode==="ap" || sigMode==="sta") && sigTracking && scanSnap?.mode!==11 && !pendingMode) {
        sigTracking=false;
      }
      if(["wifi","dual","wifiOptions","channelControl","channel","clients","clientsTargets","apDetail",
          "apStations","stationDetail","probeDetail","apPackets","apRaw","apProbes","markedMonitor","map","plot","mapSetup",
          "mapTargets","motionTargets","captureTargets","signal","signalTargets"].includes(route)) dirty=true;
    }
    const nextCsi=board.csi||null;
    const nextCsiVersion=nextCsi?.version??-1;
    if(nextCsiVersion!==csiVersion || nextCsi!==csiSnap) {
      const prevCsiState=csiSnap?.state??0;
      csiSnap=nextCsi;
      csiVersion=nextCsiVersion;
      csiPending=false;
      if(prevCsiState!==5 && csiSnap?.state===5) event("evMotionHit", csiSnap?.targetSsid||"", "csi");
      if(csiSnap?.error) csiLocalErr="";
      if(route==="motion" || route==="motionTargets") dirty=true;
    }
    const nextBle=board.ble||null;
    const nextBleVersion=nextBle?.version??-1;
    if(nextBleVersion!==bleVersion || nextBle!==bleSnap) {
      const wasBleActive=Boolean(bleSnap?.active && bleSnap.mode===1);
      bleSnap=nextBle;
      bleVersion=nextBleVersion;
      blePending=0;
      if(Array.isArray(bleSnap?.devices)) bleDevs=bleSnap.devices;
      if(!wasBleActive && bleSnap?.active && bleSnap.mode===1) event("evBleStart", "", "ble");
      else if(wasBleActive && !bleSnap?.active) {
        const cnt=bleSnap?.count??bleDevs.length;
        const al=bleSnap?.alertCount??0;
        event("evBleDone", cnt+" dev"+(al?" · "+al+"!":""), al?"alert":"ble");
      }
      if(bleSnap?.mode===4 && bleSnap.active) {
        const el=bleSnap.elapsed??0;
        if(el!==lastBleElapsed) {
          lastBleElapsed=el;
          if(bleSnap.targetRssi!=null) {
            bleTrackChart.push({value:bleSnap.targetRssi});
            if(bleTrackChart.length>60) bleTrackChart.shift();
          }
          if(route==="signal" && sigMode==="ble" && sigTracking && bleSnap.targetRssi!=null) {
            sigChart.push({value:bleSnap.targetRssi});
            if(sigChart.length>60) sigChart.shift();
          }
        }
      }
      if(route==="signal" && sigMode==="ble" && sigTracking && bleSnap?.mode!==4 && !blePending) {
        sigTracking=false;
      }
      if(["ble","bleDetail","bleTrack","bleOptions","detect","signal","signalTargets"].includes(route)) dirty=true;
    }
    const nextCap=board.capture||null;
    const nextCapVersion=nextCap?.version??-1;
    if(nextCapVersion!==capVersion || nextCap!==capSnap) {
      const wasCapActive=Boolean(capSnap?.active);
      const wasCapExp=Boolean(capSnap?.exported);
      capSnap=nextCap;
      capVersion=nextCapVersion;
      capPending=false;
      if(!wasCapActive && capSnap?.active) event("evCapStart", "CH "+(capSnap.channel||1), "cap");
      else if(wasCapActive && !capSnap?.active) event("evCapDone", (capSnap?.packets??0)+" pkts", "cap");
      if(!wasCapExp && capSnap?.exported) event("evCapExport", (capSnap?.packets??0)+" pkts", "cap");
      if(Array.isArray(capSnap?.packetsList)) { capPkts=capSnap.packetsList; capModePicked=false; }
      else if(capSnap?.active) { capPkts=[]; capActivePkt=null; capModePicked=false; }
      if(["capture","captureOptions","captureTargets","captureBrowse","detect"].includes(route)) dirty=true;
    }
    const nextLan=board.lan||null;
    const nextLanVersion=nextLan?.version??-1;
    if(nextLanVersion!==lanVersion || nextLan!==lanSnap) {
      const wasScanning=Boolean(lanSnap?.scanning);
      const wasPinging=Boolean(lanSnap?.pingActive);
      lanSnap=nextLan;
      lanVersion=nextLanVersion;
      lanPendingMode="";
      if(Array.isArray(lanSnap?.hosts)) lanHosts=lanSnap.hosts;
      if(wasScanning && !lanSnap?.scanning) {
        lanCap=6;
        event("evLanDone", (lanSnap?.hostCount??lanHosts.length)+" hosts", "lan");
      }
      if(wasPinging && !lanSnap?.pingActive) {
        const tgt=lanSnap?.pingTarget||lanActiveIp||"";
        const rtt=lanSnap?.pingAvgMs!=null?(" · "+lanSnap.pingAvgMs+" ms"):"";
        event("evPingDone", tgt+rtt, "lan");
      }
      if(route==="lan" || route==="lanHostDetail") dirty=true;
    }
    const nextZb=board.zb||null;
    const nextZbVersion=nextZb?.version??-1;
    if(nextZbVersion!==zbVersion || nextZb!==zbSnap) {
      const wasZb=Boolean(zbSnap?.active);
      zbSnap=nextZb;
      zbVersion=nextZbVersion;
      zbPending=false;
      if(!wasZb && zbSnap?.active) event("zbScan", "", "sys");
      else if(wasZb && !zbSnap?.active) event("zbPans", (zbSnap?.pans?.length??0)+" PAN", "sys");
      if(route==="zigbee") dirty=true;
    }
    const nextDet=board.detect||null;
    const nextDetVersion=nextDet?.version??-1;
    if(nextDetVersion!==detectVersion || nextDet!==detectSnap) {
      const wasDetActive=Boolean(detectSnap?.active);
      detectSnap=nextDet;
      detectVersion=nextDetVersion;
      detectPending=false;
      if(!wasDetActive && detectSnap?.active) event("evPatrolStart", "", "alert");
      if(Array.isArray(detectSnap?.events)) {
        detectEvents=detectSnap.events;
        if(detectEvents.length>lastDetectEvCount) {
          event("evPatrolAlert", detectEvents[0]?.label||detectEvents[0]?.kind||"", "alert");
        }
        lastDetectEvCount=detectEvents.length;
      }
      if(route==="detect") dirty=true;
    }
    if((board.scanDuration||15)!==scanDur || (board.chanHop??1)!==scanHop || (board.fixedChannel||1)!==fixedCh) {
      scanDur=board.scanDuration||15;
      scanHop=board.chanHop??1;
      fixedCh=board.fixedChannel||1;
      if(route==="wifi" || route==="dual" || route==="wifiOptions" || route==="channelControl" || route==="channel" || route==="clients") dirty=true;
    }
    if(stats!==board.stats) {
      const next=board.stats;
      if(next && next.usb!==stats?.usb) event(next.usb?"usbOn":"usbOff", "", "sys");
      if(next && next.syncs>(stats?.syncs??0)) event("sync", "", "sys");
      if(!!next?.fix!==!!stats?.fix) event(next?.fix?"fix":"usbFix", "", "sys");
      if(Array.isArray(next?.serialLog)) serialLines=next.serialLog.slice(0,32);
      stats=next;
      if(["device","gps","console"].includes(route)) dirty=true;
    }
    const curClockBase=typeof board.clockBase==="number"?board.clockBase:-2;
    if(lastMv!==board.mv || lastMinute!==board.minute || lastClockBase!==curClockBase) {
      const clockChanged=lastMinute!==board.minute || lastClockBase!==curClockBase;
      lastMv=board.mv;
      lastMinute=board.minute;
      lastClockBase=curClockBase;
      if(route==="device" || (clockChanged && (route==="console" || route==="consoleDetail"))) dirty=true;
    }
    if(language!==board.language) {
      language=board.language;
      dirty=true;
    }
  }

  const networkButton=()=>button("network",t("join"));
  const stateLabel=()=>t(status===2 && !current?"noReading":states[status]);
  const currentAp=()=>scannedAps.find(a=>a.bssid===activeAp)??null;
  const isScanning=(mode)=>Boolean((scanSnap?.active && scanSnap.mode===mode) || pendingMode===mode);
  function mapTarget() {
    if(mapTargetBssid) {
      const hit=scannedAps.find(a=>a.bssid===mapTargetBssid);
      if(hit) return hit;
    }
    if(current) {
      const matched=scannedAps.find(a=>(a.ssid||"")===current.name && a.band===current.band);
      if(matched) return matched;
    }
    if(scannedAps.length) return scannedAps[0];
    if(current) return {bssid:"00:00:00:00:00:00",ssid:current.name,band:current.band,channel:current.channel,rssi:current.rssi};
    return null;
  }
  function listeningCurrentLink() {
    const tgt=mapTarget();
    return Boolean(tgt && current && status===2 && ((tgt.ssid||"")===current.name && tgt.band===current.band || tgt.bssid==="00:00:00:00:00:00"));
  }
  function mapLiveRssi() {
    if(!mapListen) return null;
    if(listeningCurrentLink()) return current?.rssi??null;
    if(isScanning(11)) return scanSnap?.targetRssi ?? mapTarget()?.rssi ?? null;
    return null;
  }
  function mapSurveyPoints() {
    const tgt=mapTarget();
    return tgt?mapPoints.filter(p=>p.bssid===tgt.bssid && p.mode===mapPos):[];
  }
  function stopMapListen() {
    if(!mapListen) return;
    mapListen=false;
    if(isScanning(11)) { pendingMode=0; board.scanCmd=2; }
  }
  function startMapListen() {
    const tgt=mapTarget();
    if(!tgt) return;
    mapListen=true;
    if(listeningCurrentLink()) return;
    if(tgt.bssid==="00:00:00:00:00:00") return;
    pendingMode=11;
    board.scanTarget=tgt.bssid;
    board.scanChannel=tgt.channel||1;
    board.scanCmd=11;
  }
  function saveMapPoints() {
    board.mapPoints=mapPoints.slice();
    mapPointsRef=board.mapPoints;
    board.mapSave=mapPoints.slice();
  }
  function pointLabel(p) {
    return mapPos==="geo"?p.y.toFixed(5)+", "+p.x.toFixed(5):p.x.toFixed(1)+", "+p.y.toFixed(1)+" m";
  }
  function projectMapData(w,h,full) {
    const example=mapMode==="example";
    const data=example?mapSample:mapSurveyPoints();
    const geo=!example && mapPos==="geo";
    const factor=geo?111320:1;
    const xScale=geo?factor*Math.max(0.01,Math.cos(mapY*Math.PI/180)):1;
    const xs=data.map(p=>p.x), ys=data.map(p=>p.y);
    if(!example) { xs.push(mapX); ys.push(mapY); }
    const minX=xs.length?Math.min(...xs):0, maxX=xs.length?Math.max(...xs):0;
    const minY=ys.length?Math.min(...ys):0, maxY=ys.length?Math.max(...ys):0;
    const dataW=(maxX-minX)*xScale, dataH=(maxY-minY)*factor;
    let scale, grid, canZoomIn=false, canZoomOut=false;
    if(!full) {
      const padX=example?28:40, padY=example?22:28, minSpan=example?0.034:0.042;
      const span=Math.max(dataW/Math.max(1,w-padX),dataH/Math.max(1,h-padY),minSpan);
      scale=1/span;
      grid=2**Math.ceil(Math.log2(16/scale));
    } else {
      const baseSpan=Math.max(dataW/Math.max(1,w-(example?28:64)),dataH/Math.max(1,h-(example?24:48)),0.034);
      grid=2**Math.ceil(Math.log2(16*baseSpan));
      const padCells=(example?0.5:2)+mapZoomDelta;
      const rawW=dataW+2*padCells*grid, rawH=dataH+2*padCells*grid;
      scale=Math.min(w/Math.max(grid,rawW),h/Math.max(grid,rawH));
      canZoomIn=rawW>grid || rawH>grid;
      canZoomOut=Math.max(4,Math.round(grid*scale))>=6 && mapZoomDelta<16;
    }
    const originX=(minX+maxX)/2, originY=(minY+maxY)/2;
    const baseCenter=full && mapZoomDelta<0?(data[mapMarker]??(!example?{x:mapX,y:mapY}:null)):null;
    const cx=full && mapCenter?mapCenter.x:(baseCenter?.x??originX);
    const cy=full && mapCenter?mapCenter.y:(baseCenter?.y??originY);
    const project=p=>({px:w/2+(p.x-cx)*xScale*scale, py:h/2-(p.y-cy)*factor*scale});
    const unproject=(px,py)=>({
      x:Number(((px-w/2)/scale/xScale+cx).toFixed(geo?6:1)),
      y:Number(((h/2-py)/scale/factor+cy).toFixed(geo?6:1))
    });
    const gridStep=Math.max(4,Math.round(grid*scale));
    const anchor=project({x:originX,y:originY});
    const pts=data.map(p=>({...project(p),rssi:p.rssi}));
    const cur=project({x:mapX,y:mapY});
    const walls=example?mapSampleWalls.map(([x0,y0,x1,y1])=>{
      const a=project({x:x0,y:y0}), b=project({x:x1,y:y1});
      return [a.px,a.py,b.px,b.py];
    }):[];
    const rssis=data.map(p=>p.rssi);
    let minRssi=rssis.length?Math.min(...rssis):-100;
    let maxRssi=rssis.length?Math.max(...rssis):-20;
    if(minRssi===maxRssi) { minRssi-=1; maxRssi+=1; }
    const pt=data[mapMarker];
    const hintCoord=pt?pointLabel(pt):(!example?(geo?mapY.toFixed(4)+", "+mapX.toFixed(4):mapX.toFixed(1)+", "+mapY.toFixed(1)+" m"):"");
    const hintInfo=pt?pt.rssi+" dBm":t("mapHint");
    const hintTone=pt?"green":"gray";
    mapProj={x:8,y:full?302:327,w,h,scale,xScale,factor,cx,cy,project,unproject,data};
    return {pts,walls,minRssi,maxRssi,selected:pt?mapMarker:-1,showCursor:!example && !pt,
      gridStep,gridOx:anchor.px,gridOy:anchor.py,curX:cur.px,curY:cur.py,
      hintCoord,hintInfo,hintTone,canZoomIn,canZoomOut};
  }
  function resolveMotionTarget() {
    if(csiMode==="selftest") {
      return current ? {bssid:"",ssid:current.name,band:current.band,channel:current.channel,rssi:current.rssi,isCurrent:true} : null;
    }
    if(csiTargetBssid==="current" && current) {
      return {bssid:"",ssid:current.name,band:current.band,channel:current.channel,rssi:current.rssi,isCurrent:true};
    }
    if(csiTargetBssid) {
      const hit=scannedAps.find(a=>a.bssid===csiTargetBssid);
      if(hit) return {...hit,isCurrent:Boolean(current && hit.ssid===current.name && hit.band===current.band)};
    }
    if(current) return {bssid:"",ssid:current.name,band:current.band,channel:current.channel,rssi:current.rssi,isCurrent:true};
    if(scannedAps.length) {
      const best=[...scannedAps].sort((a,b)=>b.rssi-a.rssi)[0];
      return {...best,isCurrent:false};
    }
    return null;
  }
  function stopCsi() {
    if(csiSnap?.active || csiPending) {
      csiPending=false;
      board.csiCmd=3;
    }
  }
  function csiUiData() {
    const running=Boolean(csiSnap?.active || csiPending);
    const tgt=resolveMotionTarget();
    const targetLabel=(running && csiSnap?.targetSsid) ? csiSnap.targetSsid : (tgt ? (tgt.ssid||t("hiddenSsid")) : t("noTarget"));
    const rightLabel=running ? ("CH "+(csiSnap?.channel||tgt?.channel||1)) : (tgt ? (tgt.isCurrent?t("csiCurrent"):"CH "+(tgt.channel||1)) : "—");
    const rightTone=(!running && tgt?.isCurrent)?"green":tgt?"aqua":"gray";
    const hasHist=Boolean(csiSnap?.history?.length);
    const st=running ? (csiSnap?.state??1) : (csiSnap ? (csiSnap.state||0) : 0);
    const stateKeys=["csiIdle","csiCal","csiLowData","csiStill","csiPossible","csiDetected"];
    const stateTones=["gray","blue","gray","green","orange","pink"];
    const showScore=(running || hasHist || Boolean(csiSnap?.done)) && st!==1 && (csiSnap?.calPct??0)>=100;
    let hint=t("csiWaitHint"), hintTone="gray";
    if(csiLocalErr) { hint=t(csiLocalErr); hintTone="orange"; }
    else if(csiSnap?.error==="net") { hint=t("csiErrNet"); hintTone="orange"; }
    else if(csiSnap?.error==="gw") { hint=t("csiErrGw"); hintTone="orange"; }
    else if(csiSnap?.error) { hint=t("csiErrStart"); hintTone="pink"; }
    else if(!running && csiSnap?.done) { hint=t("csiDoneHint"); hintTone="green"; }
    else if(running && st===1) { hint=t("csiCalHint"); hintTone="aqua"; }
    else if(running && (csiSnap?.rate??0)===0) {
      if((csiSnap?.legacy11b??0)>0 && (csiSnap?.targetOther??0)===0) { hint=t("csi11bHint"); hintTone="orange"; }
      else if((csiSnap?.rawCsi??0)>0 && (csiSnap?.targetCsi??0)===0) { hint=t("csiOtherHint"); hintTone="orange"; }
      else { hint=t("csiNoDataHint"); hintTone="gray"; }
    } else if(running) {
      hint="A:"+(csiSnap?.amp??0)+" P:"+(csiSnap?.phase??0)+" C:"+(csiSnap?.corr??0)+" · "+t("csiActiveHint");
      hintTone=st===5?"pink":st===4?"orange":"green";
    } else if(hasHist) {
      hint="A:"+(csiSnap?.amp??0)+" P:"+(csiSnap?.phase??0)+" C:"+(csiSnap?.corr??0);
    }
    const el=csiSnap?.elapsed??0;
    const elapsedStr=pad(Math.floor(el/60))+":"+pad(el%60);
    return {
      title:t("motion"), mode:running?(csiSnap?.mode||csiMode):csiMode, active:running,
      targetLabel, rightLabel, rightTone, hasTarget:Boolean(tgt),
      canStart:csiMode==="selftest" || Boolean(tgt),
      score:csiSnap?.score??0, hasScore:showScore,
      stateText:t(stateKeys[st]||"csiIdle"), stateTone:stateTones[st]||"gray",
      calPct:running?(csiSnap?.calPct??0):100,
      rel:(running || hasHist)?(csiSnap?.reliability??null):null,
      rate:(running || hasHist)?(csiSnap?.rate??null):null,
      elapsedStr, history:csiSnap?.history||[], hint, hintTone, t
    };
  }
  const isBleScanning=m=>blePending===m || Boolean(bleSnap?.active && bleSnap.mode===m);
  function resolveCapTarget() {
    if(capTargetBssid==="current" && current) {
      return {bssid:"",label:current.name,channel:current.channel||board.fixedChannel||1,isCurrent:true};
    }
    if(capTargetBssid && capTargetBssid!=="current") {
      const hit=scannedAps.find(a=>a.bssid===capTargetBssid);
      if(hit) return {bssid:hit.bssid,label:hit.ssid||hit.bssid,channel:hit.channel||board.fixedChannel||1,isCurrent:false};
      return {bssid:capTargetBssid,label:capTargetLabel||capTargetBssid.slice(-8),channel:capTargetChannel||board.fixedChannel||1,isCurrent:false};
    }
    const ch=current?.channel||board.fixedChannel||1;
    return {bssid:"",label:t("capAllCh"),channel:ch,isCurrent:false};
  }
  function stopCapture() {
    if(capSnap?.active || capPending) {
      capPending=false;
      board.capCmd=2;
    }
  }
  function stopLan() {
    if(lanSnap?.scanning || lanSnap?.pingActive || lanSnap?.health?.active || lanSnap?.auditActive || lanPendingMode!=="") {
      lanPendingMode="";
      board.lanCmd=2;
    }
  }
  function stopDetect() {
    if(detectSnap?.active || detectPending) {
      detectPending=false;
      board.detectCmd=2;
    }
  }
  function stopZb() {
    if(zbSnap?.active || zbPending) {
      zbPending=false;
      board.zbCmd=2;
    }
  }
  function resolveSigTarget() {
    if(sigMode==="sta" && sigTargetId) {
      return {mode:"sta",id:sigTargetId,name:sigTargetName||sigTargetId.slice(-8),meta:"STA · CH "+sigTargetChannel,channel:sigTargetChannel};
    }
    if(sigMode==="ap") {
      const ap=scannedAps.find(a=>a.bssid===sigTargetId);
      if(ap) return {mode:"ap",id:ap.bssid,name:ap.ssid||t("hiddenSsid"),meta:ap.band+" · CH "+ap.channel,ap};
    }
    if(sigMode==="ble") {
      const dev=bleDevs.find(d=>d.addr===sigTargetId);
      if(dev) return {mode:"ble",id:dev.addr,name:dev.name||(dev.vendor?dev.vendor+" · "+dev.addr.slice(-5):dev.addr.slice(-8)),meta:"BLE",dev};
    }
    if(sigMode==="current" && current) {
      return {mode:"current",id:"current",name:current.name,meta:current.band+" · CH "+current.channel};
    }
    if(current) {
      sigMode="current";
      sigTargetId="";
      return {mode:"current",id:"current",name:current.name,meta:current.band+" · CH "+current.channel};
    }
    if(scannedAps.length) {
      const best=scannedAps.slice().sort((a,b)=>b.rssi-a.rssi)[0];
      sigMode="ap";
      sigTargetId=best.bssid;
      return {mode:"ap",id:best.bssid,name:best.ssid||t("hiddenSsid"),meta:best.band+" · CH "+best.channel,ap:best};
    }
    if(bleDevs.length) {
      const best=bleDevs.slice().sort((a,b)=>b.rssi-a.rssi)[0];
      sigMode="ble";
      sigTargetId=best.addr;
      return {mode:"ble",id:best.addr,name:best.name||(best.vendor?best.vendor+" · "+best.addr.slice(-5):best.addr.slice(-8)),meta:"BLE",dev:best};
    }
    return null;
  }
  function stopSigTrack() {
    if(sigTracking) {
      if((sigMode==="ap" || sigMode==="sta") && ((scanSnap?.active && scanSnap.mode===11) || pendingMode===11)) {
        pendingMode=0;
        board.scanCmd=2;
      } else if(sigMode==="ble" && (isBleScanning(4) || blePending===4)) {
        stopBle();
      }
      sigTracking=false;
    }
  }
  function startSigTrack() {
    const tgt=resolveSigTarget();
    if(!tgt || tgt.mode==="current") return;
    stopSigTrack();
    sigChart=[];
    sigLastElapsed=-1;
    sigTracking=true;
    if(tgt.mode==="ap" || tgt.mode==="sta") {
      pendingMode=11;
      board.scanTarget=tgt.mode==="ap"?tgt.ap.bssid:tgt.id;
      board.scanChannel=tgt.mode==="ap"?(tgt.ap.channel||1):(tgt.channel||1);
      board.scanCmd=11;
    } else if(tgt.mode==="ble") {
      blePending=4;
      lastBleElapsed=-1;
      board.bleTarget=tgt.dev.addr;
      board.bleCmd=4;
    }
  }
  function capUiData() {
    const active=Boolean(capSnap?.active || capPending);
    const tgt=resolveCapTarget();
    const pkts=capSnap?.packets??0;
    const dur=active?(capSnap?.duration??capDuration):capDuration;
    const el=capSnap?.elapsed??0;
    let timeStr="—";
    if(active || pkts>0) {
      const sec=dur>0&&active?Math.max(0,dur-el):el;
      timeStr=pad(Math.floor(sec/60))+":"+pad(sec%60);
    } else {
      timeStr=capDuration?capDuration+t("secUnit"):t("capManual");
    }
    let stateKey="capReady", stateTone="gray";
    if(active) { stateKey="capRec"; stateTone="pink"; }
    else if(capSnap?.full) { stateKey="capFull"; stateTone="orange"; }
    else if(capSnap?.exported) { stateKey="capExported"; stateTone="aqua"; }
    else if(pkts>0) { stateKey="capDone"; stateTone="green"; }
    let hint=t("capModeHint"+capMode), hintTone="gray";
    if(capSnap?.error==="usb") { hint=t("capErrUsb"); hintTone="orange"; }
    else if(capSnap?.error==="radio") { hint=t("capErrRadio"); hintTone="pink"; }
    else if(capSnap?.error==="mem") { hint=t("capErrMem"); hintTone="pink"; }
    else if(capSnap?.error==="empty") { hint=t("capErrEmpty"); hintTone="orange"; }
    else if(active) { hint=t("capHintRec"); hintTone="pink"; }
    else if(capSnap?.exported && !capModePicked) { hint=t("capHintExported"); hintTone="aqua"; }
    else if(pkts>0 && !capModePicked) { hint=t("capHintDone"); hintTone="green"; }
    return {
      title:t("capture"), active, mode:active?(capSnap?.mode??capMode):capMode,
      targetLabel:tgt.label, channel:active?(capSnap?.channel||tgt.channel):tgt.channel,
      packets:pkts, mgmt:capSnap?.mgmt??0, ctrl:capSnap?.ctrl??0, data:capSnap?.data??0,
      events:(capSnap?.deauth??0)+(capSnap?.eapol??0),
      pps:capSnap?.pps??0, bytes:capSnap?.bytes??0, capacity:capSnap?.capacity||(512*1024),
      progress:capSnap?.progress??0, full:Boolean(capSnap?.full),
      timeStr, stateText:t(stateKey), stateTone, hint, hintTone, t
    };
  }
  const bleProgress=()=>{
    if(bleSnap?.active && bleSnap.mode===1) {
      const dur=bleSnap.duration||board.bleDuration||15;
      return bleSnap.progress!=null?bleSnap.progress:Math.min(1,(bleSnap.elapsed||0)/Math.max(1,dur));
    }
    return blePending===1?0:null;
  };
  function currentBleDev() {
    return bleDevs.find(d=>d.addr===bleActiveAddr) || null;
  }
  function bleTagLabel(tag) {
    if(tag==="airtag") return t("bleAirTag");
    if(tag==="flipper") return t("bleFlipper");
    if(tag==="skimmer") return t("bleSkimmer");
    if(tag==="audio") return t("bleAudio");
    return t("bleNormal");
  }
  function filterBleDevs() {
    const q=bleSearch.toLowerCase();
    const isAlert=d=>d.tag==="airtag" || d.tag==="flipper" || d.tag==="skimmer";
    visibleRows=bleDevs
      .filter(d=>{
        if(bleFilter==="named" && !d.name) return false;
        if(bleFilter==="alerts" && !isAlert(d)) return false;
        if(q && !((d.name||"")+" "+d.addr+" "+(d.vendor||"")).toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a,b)=>(b.selected?1:0)-(a.selected?1:0) || (bleSort==="strongest"?b.rssi-a.rssi:a.rssi-b.rssi));
    return visibleRows;
  }
  function startBleScan() { blePending=1; top=0; resetTop=true; board.bleCmd=1; }
  function stopBle() {
    if(bleSnap?.active || blePending) {
      blePending=0;
      board.bleCmd=2;
    }
  }
  function startBleTrack(dev) {
    if(!dev) return;
    blePending=4;
    bleTrackChart=[];
    lastBleElapsed=-1;
    board.bleTarget=dev.addr;
    board.bleCmd=4;
  }
  const scanProgress=()=>{
    if(scanSnap?.active) {
      const dur=scanSnap.duration||board.scanDuration||15;
      return scanSnap.progress!=null?scanSnap.progress:Math.min(1,(scanSnap.elapsed||0)/Math.max(1,dur));
    }
    return pendingMode===1 || pendingMode===10?0:null;
  };
  function wifiToolbar(disabled) {
    const tabs=["","2.4G","5G"].map(v=>'<button '+(disabled?'disabled':'data-do="band:'+v+'" aria-pressed="'+(band===v)+'"')+'>'+(v||t("all"))+"</button>").join("");
    const filter=button("search","","search"+(!disabled && search?" filtered":""),disabled);
    return block("wifi-toolbar",block("tabs",tabs)+filter);
  }
  function filterAps() {
    const q=search.toLowerCase();
    visibleRows=scannedAps
      .filter(item=>(!markedOnly || item.selected) && (!band||item.band===band) && ((item.ssid||t("hiddenSsid"))+" "+item.bssid).toLowerCase().includes(q))
      .sort((a,b)=>(b.selected?1:0)-(a.selected?1:0) || (scanSort==="strongest"?b.rssi-a.rssi:a.rssi-b.rssi));
    return visibleRows;
  }
  function classifyStation(s) {
    const macUp=(s.mac||"").toUpperCase();
    const ap=scannedAps.find(a=>a.bssid===s.ap) || (currentAp()?.bssid===s.ap?currentAp():null);
    const lanHit=lanHosts.find(h=>(h.mac||"").toUpperCase()===macUp);
    const isPriv=s.priv!=null?Boolean(s.priv):((parseInt((s.mac||"00").slice(0,2),16)&0x02)!==0);
    const vendor=s.vendor||lanHit?.vendor||"";
    const identity=vendor||(isPriv?t("staPrivDev"):t("staUnknownDev"));
    const rssi=s.rssi??-90;
    const frames=s.frames??0;
    const [proxKey,proxTone]=rssi>=-50?["staProxNear","green"]:rssi>=-65?["staProxRoom","green"]:rssi>=-78?["staProxWall","blue"]:["staProxFar","orange"];
    const [actKey,actTone]=frames>=20?["staActHigh","aqua"]:frames>=5?["staActMed","green"]:["staActLow","gray"];
    const apLabel=ap?(ap.ssid||t("hiddenSsid")):(s.ap?s.ap.slice(-5):"—");
    const ch=ap?.channel||board.fixedChannel||1;
    return {
      s, identity, isPriv, addrLabel:t(isPriv?"staAddrPriv":"staAddrFixed"), mac:s.mac,
      vendor, lanIp:lanHit?.ip||"", apLabel, ch, rssi, frames,
      proximity:t(proxKey), proxTone, activity:t(actKey), actTone,
      isNear:rssi>=-65, isBusy:frames>=20
    };
  }
  function stationSummary(items) {
    if(!items.length) return "";
    const near=items.filter(x=>x.isNear).length;
    const busy=items.filter(x=>x.isBusy).length;
    let str=t("staSummaryFmt").replace("{n}",items.length).replace("{near}",near);
    if(busy>0) str+=t("staBusyFmt").replace("{busy}",busy);
    return str;
  }
  function stationRowItem(c, i, showAp) {
    return {
      main:c.lanIp?(c.identity+" · "+c.lanIp):c.identity,
      sub:c.proximity+" · "+c.activity+(showAp?" · "+c.apLabel:""),
      subTone:c.isBusy?"aqua":c.proxTone==="orange"?"gray":c.proxTone,
      rssi:c.rssi,
      action:"staRow:"+i
    };
  }
  function classifyProbe(p) {
    const isWild=p.wild!=null?Boolean(p.wild):(!p.ssid || p.ssid.startsWith("* "));
    const macUp=(p.mac||"").toUpperCase();
    const lanHit=lanHosts.find(h=>(h.mac||"").toUpperCase()===macUp);
    const isPriv=p.priv!=null?Boolean(p.priv):((parseInt((p.mac||"00").slice(0,2),16)&0x02)!==0);
    const vendor=p.vendor||lanHit?.vendor||"";
    const identity=vendor||(isPriv?t("staPrivDev"):t("staUnknownDev"));
    const matchedAp=!isWild?scannedAps.find(a=>a.ssid===p.ssid):null;
    const rssi=p.rssi??-90;
    const count=p.count??1;
    const [proxKey,proxTone]=rssi>=-50?["staProxNear","green"]:rssi>=-65?["staProxRoom","green"]:rssi>=-78?["staProxWall","blue"]:["staProxFar","orange"];
    const kindLabel=isWild?t("probeWildLbl"):t(matchedAp?"probeDirNearby":"probeDirSaved");
    const kindTone=isWild?"gray":(matchedAp?"green":"aqua");
    const ch=matchedAp?.channel||board.fixedChannel||1;
    return {
      p, isWild, ssid:isWild?"":p.ssid, identity, isPriv,
      addrLabel:t(isPriv?"staAddrPriv":"staAddrFixed"), mac:p.mac, lanIp:lanHit?.ip||"",
      kindLabel, kindTone, ch, rssi, count, proximity:t(proxKey), proxTone, isNear:rssi>=-65
    };
  }
  function clientRows() {
    if(clientsTab==="sta") {
      const pickedAp=clientsTargetBssid?scannedAps.find(a=>a.bssid===clientsTargetBssid):null;
      if(clientsTargetBssid && !pickedAp) clientsTargetBssid="";
      const stas=clientsTargetBssid?scannedStations.filter(s=>s.ap===clientsTargetBssid):scannedStations;
      const sorted=stas.slice().sort((a,b)=>b.rssi-a.rssi);
      const classified=sorted.map(classifyStation);
      stationListRows=classified;
      return {
        pickedAp,
        scopeLabel:pickedAp?(pickedAp.ssid||t("hiddenSsid"))+" · CH "+pickedAp.channel:t("clientsAll"),
        summaryText:stationSummary(classified),
        probeTotal:0, probeNamed:0,
        rows:classified.map((c,i)=>stationRowItem(c,i,!pickedAp)),
      };
    }
    const all=scannedProbes.map(classifyProbe).sort((a,b)=>(a.isWild?1:0)-(b.isWild?1:0) || b.rssi-a.rssi);
    const probeTotal=all.length;
    const probeNamed=all.filter(x=>!x.isWild).length;
    const near=all.filter(x=>x.isNear).length;
    const filtered=probeFilter==="named"?all.filter(x=>!x.isWild):all;
    probeListRows=filtered;
    const summaryText=probeTotal?t("probeSummaryFmt").replace("{n}",probeTotal).replace("{named}",probeNamed).replace("{near}",near):"";
    return {
      pickedAp:null,
      scopeLabel:t("clientsAll"),
      summaryText, probeTotal, probeNamed,
      rows:filtered.map((c,i)=>({
        main:c.isWild?c.identity:c.ssid,
        mainTone:c.isWild?"white":"aqua",
        sub:c.isWild
          ?(t("probeWildSub")+" · "+c.proximity+" · ×"+c.count)
          :(c.identity+" · "+c.proximity+" · "+c.kindLabel),
        subTone:c.isWild?(c.proxTone==="orange"?"gray":c.proxTone):c.kindTone,
        rssi:c.rssi,
        action:"probeRow:"+i
      })),
    };
  }
  function dualGroups() {
    const groups=new Map();
    for(const ap of scannedAps) {
      const key=ap.ssid||("hidden:"+ap.bssid);
      let g=groups.get(key);
      if(!g) { g={ssid:ap.ssid,bssid:ap.bssid,r24:null,r5:null,marked:false}; groups.set(key,g); }
      if(ap.selected) g.marked=true;
      if(ap.band==="2.4G" && (!g.r24 || ap.rssi>g.r24.rssi)) g.r24=ap;
      if(ap.band==="5G" && (!g.r5 || ap.rssi>g.r5.rssi)) g.r5=ap;
    }
    return [...groups.values()]
      .filter(g=>dualBand==="2.4G"?g.r24:dualBand==="5G"?g.r5:true)
      .sort((a,b)=>{
        const am=a.marked?1:0, bm=b.marked?1:0;
        if(am!==bm) return bm-am;
        const ad=a.r24 && a.r5?1:0, bd=b.r24 && b.r5?1:0;
        if(ad!==bd) return bd-ad;
        return Math.max(b.r24?.rssi??-127,b.r5?.rssi??-127)-Math.max(a.r24?.rssi??-127,a.r5?.rssi??-127);
      });
  }
  function formatDualGroup(g) {
    const winner=g.r24 && g.r5?(g.r5.rssi===g.r24.rssi?t("same"):(g.r5.rssi>g.r24.rssi?"5G +":"2.4G +")+Math.abs(g.r5.rssi-g.r24.rssi)+" dB"):"";
    const label=(g.ssid?g.ssid:t("hiddenSsid")+" · "+g.bssid.slice(-5))+(g.marked?" ✓":"");
    const bands=[];
    [g.r24,g.r5].forEach((d,i)=>{
      if(!d) return;
      const base=dualBase?.[d.bssid];
      const delta=base!=null?d.rssi-base:null;
      bands.push({
        band:d.band+" · CH "+d.channel,
        val:d.rssi+(delta!=null?" ("+(delta>0?"+":"")+delta+")":"")+" dBm",
        tone:i?"green":"blue"
      });
    });
    return {label,winner,bands};
  }
  function wifiScanPage() {
    if(isScanning(1)) {
      const dur=scanSnap.duration||board.scanDuration||15;
      const left=Math.max(0,dur-(scanSnap.elapsed||0));
      return wifiToolbar(true)+block("scroll",
        panel(read(t("scanning"),"CH "+(scanSnap.channel||1),"aqua")+block("track","")+
          block("pair",metric(t("remaining"),left+t("secUnit"),"blue")+metric(t("foundAps"),String(scanSnap.apCount??0),"green")))+
        block("note marquee",t("scanWaitNote")))+
        block("actions",button("stopScan",t("stopScan"),"danger")+button("go:wifiOptions",icon("gear"),"icon",true));
    }
    if(scannedAps.length) {
      filterAps();
      const list=visibleRows.map((item,i)=>{
        const label=escape(item.ssid||t("hiddenSsid"));
        const meta=item.band+" · CH "+item.channel+" · "+item.auth+(item.stations?" · "+item.stations+" STA":"")+(item.selected?" ✓":"");
        return '<button class="row" data-do="ap:'+i+'">'+bars(item.rssi)+'<span>'+label+"<small>"+meta+"</small></span><b>"+item.rssi+"</b>"+icon("next")+"</button>";
      }).join("");
      const action=search?button("clearSearch",t("clearSearch")):markedOnly && !visibleRows.length?button("toggleMarked",t("showAll")):button("startScan",t("rescan"),"primary");
      return wifiToolbar(false)+block("scroll wifi-results",list||block("empty",t("empty")))+
        block("actions",action+button("go:wifiOptions",icon("gear"),"icon"));
    }
    const ready=hasScanned?t("noAps"):t("scanDuration")+" "+(board.scanDuration||15)+t("secUnit")+" · "+t("scanReady");
    return wifiToolbar(true)+block("scroll",block("scan-status","<b>"+t("wifi")+"</b><span>"+ready+"</span>"))+
      block("actions",button("startScan",t("startScan"),"primary")+button("go:wifiOptions",icon("gear"),"icon"));
  }
  function apDetailPage() {
    const ap=currentAp();
    if(!ap) return frame(t("apDetail"),block("empty",t("noAps")),button("back",t("back")));
    const tone=ap.rssi>-60?"green":ap.rssi>-72?"blue":"orange";
    const markedCount=scannedAps.filter(a=>a.selected).length;
    return frame(t("apDetail"),
      panel(block("network-name",escape(ap.ssid||t("hiddenSsid")))+
        read("BSSID",ap.bssid)+
        read(t("band"),ap.band+" · CH "+ap.channel,"aqua")+
        read(t("strength"),ap.rssi+" dBm",tone)+
        read(t("security"),ap.auth)+
        read(t("frames"),ap.frames??0)+
        read(t("stations"),ap.stations??0))+
      block("caption",t("scanTools"))+
      row("lan",t("apStations"),"go:apStations")+
      row("dual",t("apRaw"),"go:apRaw")+
      (markedCount?optRow("lan",t("markedMonitor"),markedCount+" AP","go:markedMonitor"):""),
      button("selectAp",t(ap.selected?"unselectAp":"selectAp"),"")+
      button("connectAp",t("connect"),"primary",!ap.ssid || status===1 || status===2));
  }
  function apToolPage(modeId, titleKey, startAction, startLabelKey, bodyHtml, noteKey) {
    const running=isScanning(modeId);
    const ap=currentAp();
    const dur=(scanSnap?.active?scanSnap.duration:0)||board.scanDuration||15;
    const el=(scanSnap?.active && scanSnap.mode===modeId)?(scanSnap.elapsed||0):0;
    const left=Math.max(0,dur-el);
    const ch=(scanSnap?.active && scanSnap.mode===modeId && scanSnap.channel)?scanSnap.channel:(modeId===9?(board.fixedChannel||1):(ap?.channel||1));
    const head=running?panel(read(t("observing"),"CH "+ch+" · "+left+t("secUnit"),"aqua")+block("track","")):"";
    const action=running?button("stopScan",t("stopObserve"),"danger"):button(startAction,t(startLabelKey),"primary");
    return frame(t(titleKey),head+bodyHtml+note(t(noteKey)),action,modeId===5 || modeId===9?"chart-box":"");
  }
  function myWifi() {
    visibleRows=history.filter(item=>(!band||item.band===band) && item.name.toLowerCase().includes(search.toLowerCase()));
    const list=visibleRows.map((item,i)=>{
      const meta=t(item===current?"online":"saved")+" · "+item.band+" · CH "+item.channel;
      return '<button class="row" data-do="detail:'+i+'"><span>'+escape(item.name)+"<small>"+meta+"</small></span><b>"+db(item)+"</b></button>";
    }).join("");
    const empty=block("empty",history.length||search?t("empty"):stateLabel())+note(t("myLinks"));
    const action=search?button("clearSearch",t("clearSearch")):networkButton();
    return wifiToolbar(false)+block("scroll wifi-results",list||empty)+block("actions",action+button("go:linkOptions",icon("gear"),"icon"));
  }

  function view() {
    const title=t(route);
    if(editor) return frame(t("search"),"");
    if(route==="wifi") return wifiScanPage();
    if(route==="wifiOptions") {
      const markedCount=scannedAps.filter(a=>a.selected).length;
      const fixCh=board.fixedChannel||1;
      return frame(title,
        optRow("wait",t("scanDuration"),(board.scanDuration||15)+t("secUnit"),"cycleDuration")+
        optRow("dual",t("channelControl"),"CH "+fixCh+" · "+t(board.chanHop?"enabled":"disabled"),"go:channelControl")+
        optRow("search",t("markedOnly"),t(markedOnly?"enabled":"disabled"),"toggleMarked")+
        optRow("lan",t("markedMonitor"),markedCount+" AP","go:markedMonitor")+
        optRow("dual",t("sortOrder"),t(scanSort),"toggleSort")+
        row("wifi",t("join"),"network")+
        button("clearScan",t("clearScan"),"danger",!scannedAps.length));
    }
    if(route==="channelControl") {
      const fixCh=board.fixedChannel||1;
      const curCh=(scanSnap?.active && scanSnap.channel)?scanSnap.channel:fixCh;
      const tabs=["2.4G","5G"].map(b=>'<button data-do="chBand:'+b+'" aria-pressed="'+(chBand===b)+'">'+b+"</button>").join("");
      const list=(chBand==="5G"?ch5:ch24).map(ch=>optRow("dual","CH "+ch,ch===fixCh?"✓":"","setCh:"+ch)).join("");
      return frame(title,
        panel(read(t("currentChannel"),"CH "+curCh+" · "+(curCh>14?"5G":"2.4G"),"aqua")+
          read(t("chanHop"),t(board.chanHop?"enabled":"disabled"),board.chanHop?"green":"orange"))+
        block("tabs",tabs)+list+note(t("channelNote")),
        button("toggleHop",t(board.chanHop?"lockChannel":"enableHop"),"primary"));
    }
    if(route==="markedMonitor") {
      const targets=scannedAps.filter(a=>a.selected);
      if(!targets.length) return frame(title,block("empty",t("noMarked"))+note(t("markedNote")));
      const bssids=new Set(targets.map(a=>a.bssid));
      const wait=pendingMode===9;
      const pps=wait?0:(scanSnap?.pps??0), peak=wait?0:(scanSnap?.peakPps??0), total=wait?0:(scanSnap?.totalPkts??0);
      const mgmt=wait?0:(scanSnap?.mgmtPkts??0), ctrl=wait?0:(scanSnap?.ctrlPkts??0), data=wait?0:(scanSnap?.dataPkts??0);
      const stas=scannedStations.filter(s=>bssids.has(s.ap));
      const apRows=targets.map(a=>read(escape(a.ssid||t("hiddenSsid")),"CH "+a.channel+" · "+a.rssi+" dBm · "+(a.frames??0))).join("");
      const staRows=stas.map(s=>read(s.mac,s.rssi+" dBm · "+s.frames)).join("");
      return apToolPage(9,"markedMonitor","startMarked","startMarked",
        panel(block("pair",metric(t("pktRate"),pps+"/s","blue")+metric(t("peakRate"),peak+"/s","green"))+
          block("chart","")+read(t("totalPkts"),total+" · "+mgmt+"/"+ctrl+"/"+data))+
        block("caption",t("markedTargets"))+panel(apRows)+
        block("caption",t("stations"))+(staRows?panel(staRows):block("empty",t(isScanning(9)?"observing":"noStations"))),"markedNote");
    }
    if(route==="apDetail") return apDetailPage();
    if(route==="apStations") {
      const ap=currentAp();
      const list=scannedStations.filter(s=>s.ap===activeAp).map(s=>read(s.mac,s.rssi+" dBm · "+s.frames)).join("");
      return apToolPage(4,"apStations","startStations","scanStations",
        (ap?panel(block("network-name",escape(ap.ssid||t("hiddenSsid")))+read(t("channelLock"),"CH "+ap.channel,"aqua")):"")+
        (list?panel(list):block("empty",t(isScanning(4)?"observing":"noStations"))),"stationsNote");
    }
    if(route==="apPackets") {
      const ap=currentAp();
      const wait=pendingMode===5;
      const pps=wait?0:(scanSnap?.pps??0), peak=wait?0:(scanSnap?.peakPps??0), total=wait?0:(scanSnap?.totalPkts??0);
      return apToolPage(5,"apPackets","startPackets","startCount",
        panel((ap?block("network-name",escape(ap.ssid||t("hiddenSsid"))):"")+
          block("pair",metric(t("pktRate"),pps+"/s","blue")+metric(t("peakRate"),peak+"/s","green"))+
          block("chart","")+read(t("totalPkts"),total)),"packetsNote");
    }
    if(route==="apRaw") {
      const ap=currentAp();
      const wait=pendingMode===6;
      const pps=wait?0:(scanSnap?.pps??0), total=wait?0:(scanSnap?.totalPkts??0);
      return apToolPage(6,"apRaw","startRaw","startRaw",
        block("pair",metric(t("pktRate"),pps+"/s","blue")+metric(t("totalPkts"),total,"green"))+
        panel((ap?read(t("channelLock"),"CH "+ap.channel,"aqua"):"")+
          read(t("mgmtFrames"),wait?0:(scanSnap?.mgmtPkts??0))+
          read(t("ctrlFrames"),wait?0:(scanSnap?.ctrlPkts??0))+
          read(t("dataFrames"),wait?0:(scanSnap?.dataPkts??0))+
          read(t("targetFrames"),wait?0:(scanSnap?.targetPkts??0),"green")),"rawNote");
    }
    if(route==="apProbes") {
      const list=scannedProbes.map(p=>read(escape(p.ssid),p.rssi+" dBm · ×"+p.count)).join("");
      return apToolPage(7,"apProbes","startProbes","startProbes",
        list?panel(list):block("empty",t(isScanning(7)?"observing":"noProbes")),"probesNote");
    }
    if(route==="clients") {
      const tabs=["sta","probe"].map(k=>'<button data-do="clientsTab:'+k+'" aria-pressed="'+(clientsTab===k)+'">'+t(k==="sta"?"clientsTabSta":"clientsTabProbe")+"</button>").join("");
      if(clientsTab==="sta") {
        const pickedAp=clientsTargetBssid?scannedAps.find(a=>a.bssid===clientsTargetBssid):null;
        if(clientsTargetBssid && !pickedAp) clientsTargetBssid="";
        const scopeLabel=pickedAp?(pickedAp.ssid||t("hiddenSsid"))+" · CH "+pickedAp.channel:t("clientsAll");
        const stas=clientsTargetBssid?scannedStations.filter(s=>s.ap===clientsTargetBssid):scannedStations;
        const rows=stas.slice(0,40).map(s=>{
          const ap=scannedAps.find(a=>a.bssid===s.ap);
          const lbl=pickedAp?s.mac:s.mac+" · "+(ap?(ap.ssid||ap.bssid.slice(-5)):s.ap.slice(-5));
          return read(escape(lbl),s.rssi+" dBm · "+s.frames);
        }).join("");
        const running=isScanning(4);
        const dur=(scanSnap?.active?scanSnap.duration:0)||board.scanDuration||15;
        const el=(running && scanSnap?.active && scanSnap.mode===4)?(scanSnap.elapsed||0):0;
        const left=Math.max(0,dur-el);
        const ch=(running && scanSnap?.active && scanSnap.channel)?scanSnap.channel:(pickedAp?.channel||board.fixedChannel||1);
        const head=running?panel(read(t("observing"),"CH "+ch+" · "+left+t("secUnit"),"aqua")+block("track","")):"";
        const action=running?button("stopScan",t("stopObserve"),"danger"):button("startClientsSta",t("scanStations"),"primary");
        return frame(title,
          block("tabs",tabs)+
          optRow("wifi",t("capScope"),scopeLabel,"go:clientsTargets")+
          head+
          (rows?panel(rows):block("empty",t(running?"observing":"noStations")))+
          note(t("clientsAllNote")),
          action);
      }
      const running=isScanning(7);
      const dur=(scanSnap?.active?scanSnap.duration:0)||board.scanDuration||15;
      const el=(running && scanSnap?.active && scanSnap.mode===7)?(scanSnap.elapsed||0):0;
      const left=Math.max(0,dur-el);
      const ch=(running && scanSnap?.active && scanSnap.channel)?scanSnap.channel:(board.fixedChannel||1);
      const head=running?panel(read(t("observing"),"CH "+ch+" · "+left+t("secUnit"),"aqua")+block("track","")):"";
      const rows=scannedProbes.slice(0,40).map(p=>read(escape(p.ssid||t("hiddenSsid")),p.rssi+" dBm · ×"+p.count)).join("");
      const action=running?button("stopScan",t("stopObserve"),"danger"):button("startClientsProbe",t("startProbes"),"primary");
      return frame(title,
        block("tabs",tabs)+
        head+
        (rows?panel(rows):block("empty",t(running?"observing":"noProbes")))+
        note(t("probesNote")),
        action);
    }
    if(route==="clientsTargets") {
      const list=scannedAps.slice(0,24).sort((a,b)=>b.rssi-a.rssi);
      visibleRows=list;
      const allRow='<button class="row" data-do="pickClientsTarget:all">'+icon("clients")+"<span>"+t("clientsAll")+"<small>2.4G / 5G"+(!clientsTargetBssid?" ✓":"")+"</small></span>"+icon("next")+"</button>";
      const rows=list.map((ap,i)=>{
        const meta=ap.band+" · CH "+ap.channel+(ap.bssid===clientsTargetBssid?" ✓":"");
        return '<button class="row" data-do="pickClientsTarget:'+i+'">'+bars(ap.rssi)+"<span>"+escape(ap.ssid||t("hiddenSsid"))+"<small>"+meta+"</small></span><b>"+ap.rssi+"</b>"+icon("next")+"</button>";
      }).join("");
      return frame(t("clientsTargets"),allRow+rows,button("go:wifi",t("csiScanNear"),"primary"));
    }
    if(route==="channel") {
      const tabs=["lock","traffic"].map(k=>'<button data-do="channelTab:'+k+'" aria-pressed="'+(channelTab===k)+'">'+t(k==="lock"?"chTabLock":"chTabTraffic")+"</button>").join("");
      const fixCh=board.fixedChannel||1;
      const curCh=(scanSnap?.active && scanSnap.channel)?scanSnap.channel:fixCh;
      if(channelTab==="lock") {
        const bTabs=["2.4G","5G"].map(b=>'<button data-do="chBand:'+b+'" aria-pressed="'+(chBand===b)+'">'+b+"</button>").join("");
        const list=(chBand==="5G"?ch5:ch24).map(ch=>optRow("dual","CH "+ch,ch===fixCh?"✓":"","setCh:"+ch)).join("");
        return frame(title,
          block("tabs",tabs)+
          panel(read(t("currentChannel"),"CH "+curCh+" · "+(curCh>14?"5G":"2.4G"),"aqua")+
            read(t("chanHop"),t(board.chanHop?"enabled":"disabled"),board.chanHop?"green":"orange"))+
          block("tabs",bTabs)+list+note(t("channelNote")),
          button("toggleHop",t(board.chanHop?"lockChannel":"enableHop"),"primary"));
      }
      const running=isScanning(6);
      const wait=pendingMode===6;
      const pps=wait?0:(scanSnap?.pps??0), total=wait?0:(scanSnap?.totalPkts??0);
      const markedCount=scannedAps.filter(a=>a.selected).length;
      const dur=(scanSnap?.active?scanSnap.duration:0)||board.scanDuration||15;
      const el=(running && scanSnap?.active && scanSnap.mode===6)?(scanSnap.elapsed||0):0;
      const left=Math.max(0,dur-el);
      const head=running?panel(read(t("observing"),"CH "+curCh+" · "+left+t("secUnit"),"aqua")+block("track","")):"";
      const action=running?button("stopScan",t("stopObserve"),"danger"):button("startChRaw",t("startRaw"),"primary");
      return frame(title,
        block("tabs",tabs)+
        head+
        block("pair",metric(t("pktRate"),pps+"/s","blue")+metric(t("totalPkts"),total,"green"))+
        panel(read(t("channelLock"),"CH "+fixCh,"aqua")+
          read(t("mgmtFrames"),wait?0:(scanSnap?.mgmtPkts??0))+
          read(t("ctrlFrames"),wait?0:(scanSnap?.ctrlPkts??0))+
          read(t("dataFrames"),wait?0:(scanSnap?.dataPkts??0)))+
        (markedCount?optRow("lan",t("markedMonitor"),markedCount+" AP","go:markedMonitor"):"")+
        note(t("rawNote")),
        action);
    }
    if(route==="detect") {
      const alertDevs=bleDevs.filter(d=>d.tag==="airtag" || d.tag==="flipper" || d.tag==="skimmer");
      const wifiEv=(capSnap?.deauth||0)+(capSnap?.eapol||0);
      visibleRows=alertDevs;
      const rows=alertDevs.slice(0,20).map((d,i)=>{
        const lbl=d.name||(d.vendor?d.vendor+" · "+d.addr.slice(-5):d.addr.slice(-8));
        return '<button class="row" data-do="detectBle:'+i+'">'+bars(d.rssi)+"<span>"+escape(lbl)+"<small>"+bleTagLabel(d.tag)+"</small></span><b>"+d.rssi+"</b>"+icon("next")+"</button>";
      }).join("");
      return frame(title,
        block("pair",metric(t("detectBleAlerts"),alertDevs.length,alertDevs.length?"orange":"green")+
          metric(t("detectWifiEvents"),wifiEv,wifiEv?"pink":"blue"))+
        (rows||block("empty",t("detectNone")))+
        row("ble",t("detectPatrolBle"),"go:ble")+
        row("capture",t("detectPatrolCap"),"goCapEvents")+
        note(t("detectPhase2Note")));
    }
    if(route==="myWifi") return myWifi();
    if(route==="linkOptions") return frame(title,
      panel(read(t("link"),stateLabel())+read(t("linkCount"),history.length))+
      note(t("session"))+button("clearHistory",t("clearHistory"),"danger",history.length<=(current?1:0)),networkButton());
    if(route==="detail") {
      const item=same(selected,current)?current:selected;
      const action=status===0 || status===3?button("reconnect",t("reconnect")):networkButton();
      return frame(t(item===current?"online":"saved"),panel(name(item)+read(t("band"),item.band)+
        read(t("channel"),item.channel)+read(t("strength"),db(item),"green")),action);
    }
    if(route==="lan" || route==="signal") {
      if(!current) return frame(title,panel(read("Wi-Fi",stateLabel()))+note(t("connectFirst")),networkButton());
      if(route==="lan") return frame(title,panel(name(current)+read(t("local"),current.ip,"green")+
        read(t("gateway"),current.gateway)+read(t("mask"),current.mask)),networkButton());
      const values=chart.map(p=>p.value).filter(v=>v!=null);
      return frame(title,panel(name(current)+read(t("strength"),db(current),"green")+block("chart","")+
        read(t("samples"),values.length))+(values.length?block("pair",metric(t("low"),Math.min(...values),"orange")+
        metric(t("high"),Math.max(...values),"green")):note(t("noReading"))),button("restart",t("restart")),"chart-box");
    }
    if(route==="mapSetup") {
      const tgt=mapTarget();
      const items=mapSurveyPoints();
      const fix=stats?.fix;
      const targetName=tgt?(tgt.ssid||t("hiddenSsid"))+" · "+tgt.band:t("noTarget");
      return frame(t("mapSetup"),
        optRow("wifi",t("mapTargets"),targetName,"go:mapTargets")+
        optRow("map",t("position"),t(mapPos==="geo"?"outdoor":"indoor"),"toggleMapPos")+
        (mapPos==="geo"?button("useGps",t("useGps"),"",!fix):"")+
        optRow("wait",t("mapHistory"),items.length+t("pointsUnit"),"go:mapHistory")+
        note(t("savedPoints")),
        button("back",t("ok"),"primary"));
    }
    if(route==="mapTargets") {
      const list=scannedAps.slice(0,24);
      visibleRows=list;
      const rows=list.map((ap,i)=>{
        const meta=ap.band+" · CH "+ap.channel+(ap.bssid===mapTarget()?.bssid?" ✓":"");
        return '<button class="row" data-do="pickMapTarget:'+i+'">'+bars(ap.rssi)+"<span>"+escape(ap.ssid||t("hiddenSsid"))+"<small>"+meta+"</small></span><b>"+ap.rssi+"</b>"+icon("next")+"</button>";
      }).join("");
      return frame(t("mapTargets"),rows||block("empty",t("noTarget")),button("back",t("back")));
    }
    if(route==="mapHistory") {
      const items=mapSurveyPoints();
      const rows=items.map((p,i)=>'<button class="row" data-do="pickMapPt:'+i+'"><span>'+pointLabel(p)+"<small>"+(p.mode==="geo"?t("outdoor"):t("indoor"))+"</small></span><b>"+p.rssi+" dBm</b>"+icon("next")+"</button>").reverse().join("");
      return frame(t("mapHistory"),rows||block("empty",t("empty")),button("clearMap",t("clear"),"danger",!items.length));
    }
    if(route==="motionTargets") {
      const list=scannedAps.slice(0,24).sort((a,b)=>b.rssi-a.rssi);
      visibleRows=list;
      const tgt=resolveMotionTarget();
      const curRow=current ? '<button class="row" data-do="pickCsiTarget:current">'+icon("wifi")+"<span>"+escape(current.name)+"<small>"+current.band+" · CH "+current.channel+(tgt?.isCurrent?" ✓":"")+"</small></span><b>"+t("csiCurrent")+"</b>"+icon("next")+"</button>" : "";
      const rows=list.map((ap,i)=>{
        const meta=ap.band+" · CH "+ap.channel+(ap.bssid===tgt?.bssid?" ✓":"");
        return '<button class="row" data-do="pickCsiTarget:'+i+'">'+bars(ap.rssi)+"<span>"+escape(ap.ssid||t("hiddenSsid"))+"<small>"+meta+"</small></span><b>"+ap.rssi+"</b>"+icon("next")+"</button>";
      }).join("");
      const acts=(current?"":button("network",t("network"),""))+button("go:wifi",t("csiScanNear"),"primary");
      return frame(t("csiTargets"),curRow+rows||block("empty",t("noTarget")),acts);
    }
    if(route==="captureOptions") {
      const durLbl=capDuration?capDuration+t("secUnit"):t("capManual");
      const tgt=resolveCapTarget();
      return frame(t("capOptions"),
        optRow("wait",t("capDuration"),durLbl,"cycleCapDur")+
        optRow("dual",t("channel"),"CH "+tgt.channel,"go:channelControl")+
        optRow("wifi",t("capScope"),tgt.label,"go:captureTargets")+
        button("capExport",t("capExportUsb"),"",!(capSnap?.packets>0))+
        button("capClear",t("capClear"),"danger",!(capSnap?.packets>0)),
        button("back",t("ok"),"primary"));
    }
    if(route==="captureDetail") {
      const p=capActivePkt;
      if(!p) return frame(t("capDetailTitle"),block("empty",t("capNoFrames")),button("back",t("back")));
      const tone=(p.deauth?"pink":p.eapol?"orange":p.kind==="Beacon"?"blue":p.kind?.startsWith("Probe")?"aqua":"green");
      return frame(t("capDetailTitle"),
        panel(read(t("capKind"),p.kind+" #"+p.seq,tone)+
          read(t("capTime"),"+"+(p.tsMs/1000).toFixed(3)+t("secUnit"))+
          read(t("capLen"),p.len+" B")+
          (p.label?read("SSID",escape(p.label),"aqua"):"")+
          (p.addr1?read("DA / RA",p.addr1):"")+
          (p.addr2?read("SA / TA",p.addr2):"")+
          (p.addr3?read("BSSID",p.addr3):"")+
          (p.prot?read(t("security"),"Protected","orange"):""))+
        (p.hex?panel(note(p.hex)):""),
        button("capExport",t("capExportUsb"),"primary",!(capSnap?.packets>0)));
    }
    if(route==="captureTargets") {
      const list=scannedAps.slice(0,24).sort((a,b)=>b.rssi-a.rssi);
      visibleRows=list;
      const allRow='<button class="row" data-do="pickCapTarget:all">'+icon("capture")+"<span>"+t("capAllCh")+"<small>CH "+(current?.channel||board.fixedChannel||1)+(!capTargetBssid?" ✓":"")+"</small></span>"+icon("next")+"</button>";
      const curRow=current?'<button class="row" data-do="pickCapTarget:current">'+icon("wifi")+"<span>"+escape(current.name)+"<small>"+current.band+" · CH "+current.channel+(capTargetBssid==="current"?" ✓":"")+"</small></span><b>"+t("csiCurrent")+"</b>"+icon("next")+"</button>":"";
      const rows=list.map((ap,i)=>{
        const meta=ap.band+" · CH "+ap.channel+(ap.bssid===capTargetBssid?" ✓":"");
        return '<button class="row" data-do="pickCapTarget:'+i+'">'+bars(ap.rssi)+"<span>"+escape(ap.ssid||t("hiddenSsid"))+"<small>"+meta+"</small></span><b>"+ap.rssi+"</b>"+icon("next")+"</button>";
      }).join("");
      return frame(t("capTargets"),allRow+curRow+rows,button("go:wifi",t("csiScanNear"),"primary"));
    }
    if(route==="bleDetail") {
      const dev=currentBleDev();
      if(!dev) return frame(t("bleDetail"),block("empty",t("bleNoDevs")),button("back",t("back")));
      const tone=dev.rssi>-60?"green":dev.rssi>-75?"blue":"orange";
      const isAlert=dev.tag==="airtag" || dev.tag==="flipper" || dev.tag==="skimmer";
      const addrTypeLbl=t((dev.addrType&1)?"bleRandom":"blePublic");
      return frame(t("bleDetail"),
        panel(block("network-name",escape(dev.name||(dev.vendor?dev.vendor+" · "+dev.addr.slice(-5):t("bleUnnamed"))))+
          read(t("bleAddr"),dev.addr+" · "+addrTypeLbl)+
          read(t("strength"),dev.rssi+" dBm",tone)+
          read(t("bleTag"),bleTagLabel(dev.tag),isAlert?"orange":"white")+
          (dev.vendor?read(t("bleVendor"),dev.vendor,"aqua"):"")+
          read(t("frames"),dev.frames??0)+
          (dev.mfgId?read("Mfg ID","0x"+dev.mfgId.toString(16).padStart(4,"0").toUpperCase()):"")+
          (dev.svcUuid?read("UUID","0x"+dev.svcUuid.toString(16).padStart(4,"0").toUpperCase()):"")),
        button("selectBle",t(dev.selected?"unselectAp":"selectAp"),"")+button("go:bleTrack",t("bleTrack"),"primary"));
    }
    if(route==="bleTrack") {
      const dev=currentBleDev();
      const tracking=isBleScanning(4);
      const curRssi=(tracking && bleSnap?.targetRssi!=null)?bleSnap.targetRssi:dev?.rssi??null;
      const vals=bleTrackChart.map(p=>p.value);
      const tone=curRssi==null?"gray":curRssi>-60?"green":curRssi>-75?"blue":"orange";
      return frame(t("bleTrack"),
        panel((dev?block("network-name",escape(dev.name||dev.addr)):"")+
          read(t("strength"),curRssi==null?"—":curRssi+" dBm",tone)+
          block("chart","")+
          read(t("frames"),tracking?(bleSnap?.targetFrames??0):(dev?.frames??0)))+
        (vals.length?block("pair",metric(t("low"),Math.min(...vals),"orange")+metric(t("high"),Math.max(...vals),"green")):"")+
        note(t("bleTrackNote")),
        button(tracking?"bleStop":"bleStartTrack",t(tracking?"stopObserve":"bleTrack"),tracking?"danger":"primary"),"chart-box");
    }
    if(route==="bleOptions") return frame(t("bleOptions"),
      optRow("wait",t("scanDuration"),(board.bleDuration||15)+t("secUnit"),"cycleBleDur")+
      optRow("ble",t("bleScanMode"),t((board.bleActive??1)?"bleActiveScan":"blePassiveScan"),"toggleBleActive")+
      optRow("dual",t("sortOrder"),t(bleSort),"toggleBleSort")+
      button("clearBle",t("clearScan"),"danger",!bleDevs.length && !bleActiveAddr),
      button("back",t("ok"),"primary"));
    if(route==="tools") return frame(title,keys.map(key=>row(key==="network" || key==="myWifi"?"wifi":key==="clock"?"wait":key==="channelControl"?"dual":key==="markedMonitor"?"lan":key,t(key),["language","network","clock"].includes(key)?key:"go:"+key)).join(""));
    if(route==="gps") {
      const fix=stats?.fix;
      return frame(title,fix?panel(read("UTC",fix.utc,"green")+read(t("lat"),fix.lat.toFixed(6)+"°")+
        read(t("lon"),fix.lon.toFixed(6)+"°")+read(t("sat"),fix.sat)+
        read(t("alt"),fix.alt==null?"—":fix.alt.toFixed(1)+" m")):
        panel(read(t("input"),"USB · GGA","aqua")+read("GPS",t("usbFix"),"orange"))+note(t("gpsInfo")));
    }
    if(route==="console") return frame(title,panel(
      compact("USB",stats?t(stats.usb?"yes":"no"):"—")+
      compact(t("rx"),stats?stats.rx+" B":"—")+compact(t("syncs"),stats?.syncs))+
      block("caption",t("events"))+(events.length?events.map(e=>read(logTime(e.sec),t(e.label))).join(""):note(t("emptyLog"))),
      button("clearLog",t("clear"),"",!events.length));
    if(route==="device") {
      const memory=bytes=>bytes==null?"—":Math.floor(bytes/1024)+" KiB";
      return frame(title,block("pair",metric(t("batteryEstimate"),board.level<0?"—":"≈"+board.level+"%","green")+
        metric(t("batVoltage"),board.mv<0?"—":(board.mv/1000).toFixed(3)+" V","aqua"))+
        panel(read(t("chip"),"XIAO ESP32-C5")+read(t("uptime"),time(board.second))+
          read("USB",stats?t(stats.usb?"yes":"no"):"—")+read(t("internal"),memory(stats?.internal))+
          read(t("psram"),memory(stats?.psram))+read(t("screen"),"240 × 296")+
          read(t("rev"),stats?Math.floor(stats.revision/100)+"."+stats.revision%100:"—"))+
        row("dual",t("channelControl"),"go:channelControl")+
        row("language",t("switchLanguage"),"language")+row("wait",t("clock"),"clock"));
    }
    return frame(title,block("empty",t("inactive")));
  }

  function stopSubTool() {
    if((subTools.includes(route) && ((scanSnap?.active && scanSnap.mode>=4) || pendingMode>=4)) ||
       (route==="dual" && isScanning(10))) {
      pendingMode=0;
      board.scanCmd=2;
    }
    if(["map","plot","mapSetup","mapTargets","mapHistory"].includes(route)) stopMapListen();
    if(route==="motion" || route==="motionTargets") stopCsi();
    if(route==="capture" || route==="captureOptions" || route==="captureTargets") stopCapture();
    if(route==="ble" || route==="bleTrack") stopBle();
    if(route==="lan" || route==="lanHostDetail") stopLan();
    if(route==="detect") stopDetect();
    if(route==="zigbee") stopZb();
    if(route==="signal" || route==="signalTargets") stopSigTrack();
  }
  function go(id) {
    if(route) paths.push({route,top});
    route=id;
    top=0;
    resetTop=false;
    if(id==="channelControl" || id==="channel") chBand=(board.fixedChannel||1)>14?"5G":"2.4G";
    if(id==="apStations") apStaCap=6;
    if(id==="plot") mapCenter=null;
    dirty=true;
  }
  function back() {
    dirty=true;
    if(editor) { editor=null; return "popNested"; }
    if(!paths.length) stopSubTool();
    else if((subTools.includes(route) && ((scanSnap?.active && scanSnap.mode>=4) || pendingMode>=4)) ||
            (route==="bleTrack" && isBleScanning(4)) ||
            (route==="lanHostDetail" && (lanSnap?.pingActive || lanPendingMode==="ping")) ||
            (route==="signal" && sigTracking) ||
            (route==="capture" && (capSnap?.active || capPending))) {
      if(route==="bleTrack") stopBle();
      else if(route==="lanHostDetail") stopLan();
      else if(route==="signal") stopSigTrack();
      else if(route==="capture") stopCapture();
      else { pendingMode=0; board.scanCmd=2; }
    }
    resetTop=false;
    if(paths.length) {
      ({route,top}=paths.pop());
      if(route==="wifi" && top===0 && scannedAps.length>6) wifiCap=6;
      if(route==="ble" && top===0 && bleDevs.length>6) bleCap=6;
      if(route==="clients" && top===0 && clientRows().rows.length>6) clientsCap=6;
      if(route==="apStations" && top===0) apStaCap=6;
      if(route==="lan" && top===0 && lanHosts.length>6) lanCap=6;
      return "popNested";
    }
    return "back";
  }
  function startApTool(cmd) {
    if(cmd===9) {
      if(!scannedAps.some(a=>a.selected)) return;
      pendingMode=9;
      pktChart=[];
      lastPktElapsed=-1;
      board.scanCmd=9;
      return;
    }
    const ap=currentAp();
    if(!ap) return;
    pendingMode=cmd;
    if(cmd===5 || cmd===6) { pktChart=[]; lastPktElapsed=-1; }
    if(cmd===7) scannedProbes=[];
    board.scanTarget=ap.bssid;
    board.scanChannel=ap.channel||1;
    board.scanCmd=cmd;
  }
  function dispatch(action,tapX=0,tapY=0) {
    if(action==="home") { stopSubTool(); return "home"; }
    if(action==="network" || action==="clock") return action;
    if(action==="back") {
      if(editor || paths.length) return "popNested";
      stopSubTool();
      return "back";
    }
    dirty=true;
    if(action==="reconnect" && route==="detail" && (status===0 || status===3) && selected)
      return {reconnect:selected.name};
    if(action==="startScan") board.scanCmd=1;
    if(action==="startDual") { pendingMode=10; board.scanCmd=10; }
    if(action==="stopScan") { pendingMode=0; board.scanCmd=2; }
    if(action==="clearScan") {
      scannedAps=[]; scannedStations=[]; scannedProbes=[]; hasScanned=false; markedOnly=false; dualBand=""; dualBase=null;
      board.scanCmd=3;
    }
    if(action.startsWith("dualBand:")) { const b=action.slice(9); dualBand=dualBand===b?"":b; dualCap=Infinity; top=0; resetTop=true; }
    if(action==="saveBase") { dualBase={}; dualCap=Infinity; for(const a of scannedAps) dualBase[a.bssid]=a.rssi; }
    if(action==="clearBase") { dualBase=null; dualCap=Infinity; }
    if(action==="cycleDuration") {
      const idx=durations.indexOf(board.scanDuration||15);
      board.scanDuration=durations[(idx+1)%durations.length];
    }
    if(action==="toggleSort") scanSort=scanSort==="strongest"?"weakest":"strongest";
    if(action==="toggleMarked") { markedOnly=!markedOnly; top=0; resetTop=true; }
    if(action==="toggleHop") board.chanHop=board.chanHop?0:1;
    if(action.startsWith("chBand:")) { chBand=action.slice(7); chCap=6; top=0; resetTop=true; }
    if(action.startsWith("setCh:")) { board.fixedChannel=Number(action.slice(6)); board.chanHop=0; }
    if(action.startsWith("ap:")) {
      const picked=visibleRows[Number(action.slice(3))];
      if(picked) { activeAp=picked.bssid; go("apDetail"); return "pushNested"; }
    }
    if(action==="selectAp") {
      const ap=currentAp();
      if(ap) {
        ap.selected=!ap.selected;
        board.scanTarget=ap.bssid;
        board.scanCmd=8;
      }
    }
    if(action==="connectAp") {
      const ap=currentAp();
      if(ap?.ssid && (status===0 || status===3)) return {reconnect:ap.ssid};
    }
    if(action==="startStations") startApTool(4);
    if(action==="startPackets") startApTool(5);
    if(action==="startRaw") startApTool(6);
    if(action==="startProbes") startApTool(7);
    if(action==="startMarked") startApTool(9);
    if(action.startsWith("clientsTab:")) {
      const next=action.slice(11);
      if(next!==clientsTab && (next==="sta" || next==="probe")) {
        if(isScanning(4) || isScanning(7)) { pendingMode=0; board.scanCmd=2; }
        clientsTab=next;
        clientsCap=6;
        top=0;
        resetTop=true;
      }
    }
    if(action.startsWith("pickClientsTarget:")) {
      const key=action.slice(18);
      if(isScanning(4)) { pendingMode=0; board.scanCmd=2; }
      if(key==="all") { clientsTargetBssid=""; return "popNested"; }
      const picked=visibleRows[Number(key)];
      if(picked) { clientsTargetBssid=picked.bssid; return "popNested"; }
    }
    if(action==="startClientsSta") {
      const pickedAp=clientsTargetBssid?scannedAps.find(a=>a.bssid===clientsTargetBssid):null;
      pendingMode=4;
      board.scanTarget=pickedAp?pickedAp.bssid:"";
      board.scanChannel=pickedAp?(pickedAp.channel||board.fixedChannel||1):(board.fixedChannel||1);
      board.scanCmd=4;
    }
    if(action==="startClientsProbe") {
      pendingMode=7;
      scannedProbes=[];
      board.scanTarget="";
      board.scanChannel=board.fixedChannel||1;
      board.scanCmd=7;
    }
    if(action.startsWith("staRow:")) {
      const picked=stationListRows[Number(action.slice(7))];
      if(picked) { activeStation=picked.s; go("stationDetail"); return "pushNested"; }
    }
    if(action==="staTrack" && activeStation) {
      const info=classifyStation(activeStation);
      if(isScanning(4)) { pendingMode=0; board.scanCmd=2; }
      stopSigTrack();
      sigMode="sta";
      sigTargetId=info.mac;
      sigTargetName=info.identity;
      sigTargetChannel=info.ch;
      go("signal");
      startSigTrack();
      return "pushNested";
    }
    if(action==="staCapture" && activeStation) {
      const info=classifyStation(activeStation);
      if(isScanning(4)) { pendingMode=0; board.scanCmd=2; }
      stopCapture();
      capTargetBssid=info.mac;
      capTargetLabel=info.identity+" ("+info.mac.slice(-5)+")";
      capTargetChannel=info.ch;
      capMode=0;
      capModePicked=false;
      go("capture");
      return "pushNested";
    }
    if(action.startsWith("probeFilter:")) {
      const next=action.slice(12);
      if(next!==probeFilter && (next==="all" || next==="named")) {
        probeFilter=next;
        clientsCap=6;
        top=0;
        resetTop=true;
      }
    }
    if(action.startsWith("probeRow:")) {
      const picked=probeListRows[Number(action.slice(9))];
      if(picked) { activeProbe=picked.p; go("probeDetail"); return "pushNested"; }
    }
    if(action==="probeTrack" && activeProbe) {
      const info=classifyProbe(activeProbe);
      if(isScanning(7)) { pendingMode=0; board.scanCmd=2; }
      stopSigTrack();
      sigMode="sta";
      sigTargetId=info.mac;
      sigTargetName=info.isWild?info.identity:info.ssid;
      sigTargetChannel=info.ch;
      go("signal");
      startSigTrack();
      return "pushNested";
    }
    if(action==="probeCapture" && activeProbe) {
      const info=classifyProbe(activeProbe);
      if(isScanning(7)) { pendingMode=0; board.scanCmd=2; }
      stopCapture();
      capTargetBssid=info.mac;
      capTargetLabel=(info.isWild?info.identity:info.ssid)+" ("+info.mac.slice(-5)+")";
      capTargetChannel=info.ch;
      capMode=2;
      capModePicked=true;
      go("capture");
      return "pushNested";
    }
    if(action.startsWith("channelTab:")) {
      const next=action.slice(11);
      if(next!==channelTab && (next==="lock" || next==="traffic" || next==="radar")) {
        if(isScanning(6)) { pendingMode=0; board.scanCmd=2; }
        channelTab=next;
        if(next==="lock") chCap=6;
        top=0;
        resetTop=true;
      }
    }
    if(action.startsWith("radarLockBest:")) {
      const ch=Number(action.slice(14));
      if(ch>0) {
        board.fixedChannel=ch;
        board.chanHop=0;
        channelTab="lock";
        chBand=ch>14?"5G":"2.4G";
        chCap=6;
        top=0;
        resetTop=true;
      }
    }
    if(action==="zbStart") { zbPending=true; board.zbCmd=1; }
    if(action==="zbStop") stopZb();
    if(action==="zbClear") { zbPending=false; board.zbCmd=3; }
    if(action==="startChRaw") {
      pendingMode=6;
      pktChart=[];
      lastPktElapsed=-1;
      board.scanTarget="";
      board.scanChannel=board.fixedChannel||1;
      board.scanCmd=6;
    }
    if(action==="apRawChannel") {
      const ap=currentAp();
      if(isScanning(6)) { pendingMode=0; board.scanCmd=2; }
      channelTab="lock";
      chBand=((ap?.channel||board.fixedChannel||1)>14)?"5G":"2.4G";
      chCap=6;
      go("channel");
      return "pushNested";
    }
    if(action==="apRawCapture") {
      const ap=currentAp();
      if(ap) {
        if(isScanning(6)) { pendingMode=0; board.scanCmd=2; }
        stopCapture();
        capTargetBssid=ap.bssid;
        capTargetLabel="";
        capTargetChannel=ap.channel||1;
        capMode=0;
        capModePicked=false;
        go("capture");
        return "pushNested";
      }
    }
    if(action.startsWith("detectBle:")) {
      const picked=visibleRows[Number(action.slice(10))];
      if(picked) { bleActiveAddr=picked.addr; go("bleDetail"); return "pushNested"; }
    }
    if(action==="goCapEvents") {
      if(!capSnap?.active && !capPending) { capMode=3; capModePicked=true; }
      go("capture");
      return "pushNested";
    }
    if(action==="lanScan") {
      lanPendingMode="scan";
      lanCap=6;
      board.lanCmd=1;
    }
    if(action.startsWith("lanTab:")) {
      const next=action.slice(7);
      if(next!==lanTab && (next==="hosts" || next==="health" || next==="audit")) {
        if(lanSnap?.scanning || lanSnap?.pingActive || lanSnap?.health?.active || lanSnap?.auditActive) stopLan();
        lanTab=next;
        lanCap=6;
        top=0;
        resetTop=true;
      }
    }
    if(action==="lanHealthStart") {
      lanPendingMode="health";
      board.lanCmd=5;
    }
    if(action==="lanAuditStart") {
      lanPendingMode="audit";
      lanCap=6;
      board.lanCmd=6;
    }
    if(action==="lanStop") stopLan();
    if(action.startsWith("lanHost:")) {
      const picked=lanHosts[Number(action.slice(8))];
      if(picked) {
        lanActiveIp=picked.ip;
        go("lanHostDetail");
        return "pushNested";
      }
    }
    if(action==="lanPingGw" && current?.gateway) {
      lanActiveIp=current.gateway;
      lanPendingMode="ping";
      board.lanTarget=lanActiveIp;
      board.lanCmd=4;
      go("lanHostDetail");
      return "pushNested";
    }
    if(action==="lanPingStart" && lanActiveIp) {
      lanPendingMode="ping";
      board.lanTarget=lanActiveIp;
      board.lanCmd=4;
    }
    if(action==="detectStart") { detectPending=true; board.detectCmd=1; }
    if(action==="detectStop") stopDetect();
    if(action==="detectClear") { detectEvents=[]; board.detectCmd=3; }
    if(action.startsWith("sigTab:")) {
      const next=action.slice(7);
      if(next==="wifi" || next==="ble") { sigTab=next; sigCap=6; top=0; resetTop=true; }
    }
    if(action==="sigStart") startSigTrack();
    if(action==="sigStop") stopSigTrack();
    if(action.startsWith("pickSigTarget:")) {
      const key=action.slice(14);
      stopSigTrack();
      sigChart=[];
      sigLastElapsed=-1;
      if(key==="current") {
        sigMode="current";
        sigTargetId="";
        return "popNested";
      }
      const picked=visibleRows[Number(key.slice(key.indexOf(":")+1))];
      if(picked) {
        if(key.startsWith("ap:")) { sigMode="ap"; sigTargetId=picked.bssid; }
        else if(key.startsWith("ble:")) { sigMode="ble"; sigTargetId=picked.addr; }
        return "popNested";
      }
    }
    if(action==="language") changeLanguage();
    if(action.startsWith("go:")) {
      const next=action.slice(3);
      go(next);
      if(toolModes[next]) startApTool(toolModes[next]);
      if(next==="bleTrack") startBleTrack(currentBleDev());
      return "pushNested";
    }
    if(action.startsWith("band:")) { band=action.slice(5); top=0; resetTop=true; }
    if(action.startsWith("detail:")) {
      selected=visibleRows[Number(action.slice(7))];
      if(selected) { go("detail"); return "pushNested"; }
    }
    if(action==="clearHistory") { history=current?[current]:[]; board.networkAction=4; }
    if(action==="clearSearch") { if(route==="ble") bleSearch=""; else search=""; top=0; resetTop=true; }
    if(action==="search") { editor={value:route==="ble"?bleSearch:search,page:0}; return "pushNested"; }
    if(editor && (action==="accept" || action==="type:accept")) {
      if(route==="ble") { bleSearch=editor.value; bleCap=Infinity; }
      else { search=editor.value; wifiCap=Infinity; }
      top=0;
      resetTop=true;
      return "popNested";
    }
    if(editor && action.startsWith("type:")) {
      const ch=action.slice(5);
      if(ch==="shift") editor.page^=1;
      else if(ch==="symbols") editor.page=editor.page<2?2:0;
      else if(ch==="erase") editor.value=editor.value.slice(0,-1);
      else if(ch.length===1 && editor.value.length<32) editor.value+=ch;
    }
    if(action==="restart") {
      if(route==="signal" && sigMode!=="current") sigChart=[];
      else chart=[];
    }
    if(action==="clearLog") { events=[]; lastDetectEvCount=detectEvents.length; }
    if(action==="clearSerial") { serialLines=[]; board.consoleCmd=2; }
    if(action==="consoleSend") {
      board.consoleCmd=1;
      event("evStatusSent", stats?.usb?"USB":"Local", "sys");
    }
    if(action.startsWith("consoleTab:")) {
      const next=action.slice(11);
      if(next!==consoleTab && (next==="events" || next==="usb")) {
        consoleTab=next;
        consoleCap=8;
        top=0;
        resetTop=true;
      }
    }
    if(action.startsWith("logRow:")) {
      const ev=events[Number(action.slice(7))];
      if(ev) {
        activeConsoleEntry={badge:(ev.cat||"sys").toUpperCase(),badgeTone:ev.cat==="alert"?"orange":ev.cat==="wifi"?"blue":ev.cat==="ble"?"aqua":"green",sec:ev.sec,headline:t(ev.label),body:ev.detail||t(ev.label)};
        go("consoleDetail");
        return "pushNested";
      }
    }
    if(action.startsWith("usbRow:")) {
      const row=serialLines[Number(action.slice(7))];
      if(row) {
        activeConsoleEntry={badge:row.dir==="R"?"RX":"TX",badgeTone:row.dir==="R"?"green":"aqua",sec:row.sec||0,headline:row.dir==="R"?"USB RX":"USB TX",body:row.text};
        go("consoleDetail");
        return "pushNested";
      }
    }
    if(action.startsWith("cell:")) cell=Number(action.slice(5));
    if(action==="record") {
      const tgt=mapTarget(), rssi=mapLiveRssi();
      if(tgt && rssi!=null) {
        mapPoints.push({bssid:tgt.bssid,mode:mapPos,rssi,x:mapX,y:mapY,ts:Math.floor(board.second||0)});
        if(mapPoints.length>48) mapPoints.shift();
        const filtered=mapSurveyPoints();
        mapMarker=filtered.length-1;
        saveMapPoints();
      }
    }
    if(action.startsWith("mapMode:")) {
      const nextMode=action.slice(8);
      if(nextMode!==mapMode) {
        if(nextMode==="example") stopMapListen();
        mapMode=nextMode;
        mapMarker=nextMode==="example"?5:-1;
        mapZoomDelta=0;
        mapCenter=null;
      }
    }
    if(action==="mapTap" && mapProj) {
      const lx=tapX-mapProj.x, ly=(tapY<296?tapY+296-48+top:tapY)-mapProj.y;
      let best=-1, dist=mapMode==="example"?Infinity:8;
      mapProj.data.forEach((p,i)=>{
        const q=mapProj.project(p);
        const d=Math.hypot(q.px-lx,q.py-ly);
        if(d<=dist) { best=i; dist=d; }
      });
      mapMarker=best;
      if(mapMode==="survey") {
        const pt=best>=0?mapProj.data[best]:mapProj.unproject(lx,ly);
        mapX=pt.x; mapY=pt.y;
      }
    }
    if(action==="zoomIn") mapZoomDelta=Math.max(-16,mapZoomDelta-1);
    if(action==="zoomOut") mapZoomDelta=Math.min(16,mapZoomDelta+1);
    if(action==="toggleListen") {
      if(mapListen) stopMapListen();
      else startMapListen();
    }
    if(action==="toggleMapPos") {
      mapPos=mapPos==="indoor"?"geo":"indoor";
      mapMarker=-1;
      mapCenter=null;
      if(mapPos==="geo" && stats?.fix) {
        mapX=Number(stats.fix.lon.toFixed(6));
        mapY=Number(stats.fix.lat.toFixed(6));
      } else {
        mapX=0; mapY=0;
      }
    }
    if(action==="useGps" && stats?.fix) {
      mapX=Number(stats.fix.lon.toFixed(6));
      mapY=Number(stats.fix.lat.toFixed(6));
      mapMarker=-1;
    }
    if(action.startsWith("pickMapTarget:")) {
      const picked=visibleRows[Number(action.slice(14))];
      if(picked) {
        if(mapListen) stopMapListen();
        mapTargetBssid=picked.bssid;
        mapMarker=-1;
        mapCenter=null;
        return "popNested";
      }
    }
    if(action.startsWith("pickMapPt:")) {
      const pts=mapSurveyPoints();
      const pt=pts[Number(action.slice(10))];
      if(pt) {
        mapMarker=Number(action.slice(10));
        mapX=pt.x; mapY=pt.y;
        mapCenter=null;
        back();
        return "popNested";
      }
    }
    if(action==="clearMap") {
      const tgt=mapTarget();
      if(tgt) {
        mapPoints=mapPoints.filter(p=>!(p.bssid===tgt.bssid && p.mode===mapPos));
        mapMarker=-1;
        mapCenter=null;
        saveMapPoints();
      }
    }
    if(action.startsWith("csiMode:")) {
      const next=action.slice(8);
      if(!csiSnap?.active && !csiPending && (next==="passive" || next==="selftest")) {
        csiMode=next;
        csiLocalErr="";
      }
    }
    if(action==="csiStart") {
      csiLocalErr="";
      const tgt=resolveMotionTarget();
      if(csiMode==="selftest" && !tgt) {
        csiLocalErr="csiErrNet";
      } else if(tgt) {
        csiPending=true;
        board.csiTarget=tgt.bssid||"";
        board.csiSsid=tgt.ssid||"";
        board.csiChannel=tgt.channel||1;
        board.csiCmd=csiMode==="selftest"?2:1;
      }
    }
    if(action==="csiStop") stopCsi();
    if(action==="csiRecal" && (csiSnap?.active || csiPending)) { board.csiCmd=4; }
    if(action.startsWith("pickCsiTarget:")) {
      const key=action.slice(14);
      if(key==="current") {
        stopCsi();
        csiTargetBssid="current";
        csiLocalErr="";
        return "popNested";
      }
      const picked=visibleRows[Number(key)];
      if(picked) {
        stopCsi();
        csiTargetBssid=picked.bssid;
        csiLocalErr="";
        return "popNested";
      }
    }
    if(action.startsWith("capMode:") && !capSnap?.active && !capPending) {
      const m=Number(action.slice(8));
      if(m>=0 && m<=3) { capMode=m; capModePicked=true; }
    }
    if(action==="capStart") {
      const tgt=resolveCapTarget();
      capPending=true;
      capPkts=[];
      capActivePkt=null;
      board.capMode=capMode;
      board.capDuration=capDuration;
      board.capChannel=tgt.channel;
      board.capTarget=tgt.bssid;
      board.capCmd=1;
    }
    if(action==="capStop") stopCapture();
    if(action==="capExport" && !capSnap?.active && !capPending) { board.capCmd=4; }
    if(action==="capClear") { capPending=false; capPkts=[]; capActivePkt=null; board.capCmd=3; }
    if(action.startsWith("capPkt:")) {
      const picked=capPkts[Number(action.slice(7))];
      if(picked) { capActivePkt=picked; go("captureDetail"); return "pushNested"; }
    }
    if(action==="cycleCapDur") {
      const capDurs=[30,60,300,0];
      const idx=capDurs.indexOf(capDuration);
      capDuration=capDurs[(idx+1)%capDurs.length];
    }
    if(action.startsWith("pickCapTarget:")) {
      const key=action.slice(14);
      if(key==="all") { stopCapture(); capTargetBssid=""; capTargetLabel=""; capTargetChannel=0; return "popNested"; }
      if(key==="current") { stopCapture(); capTargetBssid="current"; capTargetLabel=""; capTargetChannel=0; return "popNested"; }
      const picked=visibleRows[Number(key)];
      if(picked) { stopCapture(); capTargetBssid=picked.bssid; capTargetLabel=""; capTargetChannel=0; return "popNested"; }
    }
    if(action==="bleStart") startBleScan();
    if(action==="bleSentinelStart") { blePending=6; board.bleCmd=6; }
    if(action==="bleStop") stopBle();
    if(action==="bleStartTrack") startBleTrack(currentBleDev());
    if(action.startsWith("sentinelTrack:")) {
      const addr=action.slice(14);
      if(addr) {
        stopBle();
        bleActiveAddr=addr;
        if(!bleDevs.some(d=>d.addr===addr)) {
          const tr=(bleSnap?.trackers||[]).find(x=>x.addr===addr);
          if(tr) bleDevs.push({ addr:tr.addr, addrType:1, name:tr.name||"", rssi:tr.rssi, tag:"airtag", vendor:"", mfgId:0, svcUuid:0, selected:false, frames:tr.sightings||1 });
        }
        go("bleTrack");
        startBleTrack({ addr });
        return "pushNested";
      }
    }
    if(action.startsWith("bleFilter:")) {
      const next=action.slice(10);
      if(bleSnap?.sentinelActive && next!=="sentinel") stopBle();
      bleFilter=next; bleCap=Infinity; top=0; resetTop=true;
    }
    if(action==="cycleBleDur") {
      const idx=durations.indexOf(board.bleDuration||15);
      board.bleDuration=durations[(idx+1)%durations.length];
    }
    if(action==="toggleBleActive") board.bleActive=(board.bleActive??1)?0:1;
    if(action==="toggleBleSort") bleSort=bleSort==="strongest"?"weakest":"strongest";
    if(action==="clearBle") { bleDevs=[]; bleActiveAddr=""; bleFilter=""; bleSearch=""; board.bleCmd=3; }
    if(action.startsWith("bleDev:")) {
      const picked=visibleRows[Number(action.slice(7))];
      if(picked) { bleActiveAddr=picked.addr; go("bleDetail"); return "pushNested"; }
    }
    if(action==="selectBle") {
      const dev=currentBleDev();
      if(dev) {
        dev.selected=!dev.selected;
        board.bleTarget=dev.addr;
        board.bleCmd=5;
      }
    }
    if(action==="clearGrid") grid=[];
  }
  return {
    enter(id) {
      update();
      paths=[];
      editor=null;
      route="";
      band=search="";
      dualBand="";
      activeAp=null;
      pendingMode=0;
      resetTop=false;
      wifiCap=(id==="wifi" && scannedAps.length>6)?6:Infinity;
      dualCap=(id==="dual" && scannedAps.length>4)?4:Infinity;
      bleCap=(id==="ble" && bleDevs.length>6)?6:Infinity;
      clientsCap=(id==="clients")?6:Infinity;
      apStaCap=(id==="apStations")?6:Infinity;
      chCap=(id==="channel")?6:Infinity;
      detectCap=(id==="detect")?6:Infinity;
      lanCap=(id==="lan" && lanHosts.length>6)?6:Infinity;
      consoleCap=(id==="console")?8:Infinity;
      if(id==="console") consoleTab="events";
      if(id==="lan") lanTab="hosts";
      sigCap=(id==="signalTargets")?6:Infinity;
      if(id==="map") { mapZoomDelta=0; mapCenter=null; mapMarker=mapMode==="example"?5:-1; }
      go(id);
    },
    leave() { stopSubTool(); pendingMode=0; resetTop=false; route=""; paths=[]; editor=null; wifiCap=Infinity; dualCap=Infinity; bleCap=Infinity; clientsCap=Infinity; apStaCap=Infinity; chCap=Infinity; detectCap=Infinity; lanCap=Infinity; consoleCap=Infinity; sigCap=Infinity; mapCenter=null; },
    tap(x,y) {
      update();
      const hit=canvas.pick(x,y,top);
      if(hit) return dispatch(hit.action,x,y);
    },
    pan(dx,dy) {
      if(route!=="plot" || !mapProj || (!dx && !dy)) return;
      if(!mapCenter) mapCenter={x:mapProj.cx,y:mapProj.cy};
      mapCenter.x-=dx/(mapProj.scale*mapProj.xScale);
      mapCenter.y+=dy/(mapProj.scale*mapProj.factor);
      dirty=true;
    },
    back,
    tick(visible,held,idle=true) {
      update();
      if(visible && idle && !held && !dirty && !editor) {
        if(route==="wifi" && !isScanning(1) && scannedAps.length>wifiCap) {
          wifiCap=Infinity;
          dirty=true;
        } else if(route==="dual" && !isScanning(10) && Math.min(dualGroups().length,20)>dualCap) {
          dualCap=Infinity;
          dirty=true;
        } else if(route==="ble" && !isBleScanning(1) && bleDevs.length>bleCap) {
          bleCap=Infinity;
          dirty=true;
        } else if(route==="clients" && !isScanning(4) && !isScanning(7) && clientRows().rows.length>clientsCap) {
          clientsCap=Infinity;
          dirty=true;
        } else if(route==="apStations" && !isScanning(4) && scannedStations.filter(s=>s.ap===activeAp).length>apStaCap) {
          apStaCap=Infinity;
          dirty=true;
        } else if(route==="channel" && channelTab==="lock" && (chBand==="5G"?ch5.length:ch24.length)>chCap) {
          chCap=Infinity;
          dirty=true;
        } else if(route==="detect" && (detectEvents.length+bleDevs.filter(d=>d.tag==="airtag" || d.tag==="flipper" || d.tag==="skimmer").length)>detectCap) {
          detectCap=Infinity;
          dirty=true;
        } else if(route==="lan" && !lanSnap?.scanning && lanHosts.length>lanCap) {
          lanCap=Infinity;
          dirty=true;
        } else if(route==="console" && ((consoleTab==="events"?events.length:serialLines.length)>consoleCap)) {
          consoleCap=Infinity;
          dirty=true;
        } else if(route==="signalTargets" && (sigTab==="wifi"?scannedAps.length:bleDevs.length)>sigCap) {
          sigCap=Infinity;
          dirty=true;
        }
      }
      if(!visible || !dirty || held) return;
      if(route==="signal" && !editor) {
        const tgt=resolveSigTarget();
        let seriesData=[], liveRssi=null;
        if(tgt?.mode==="current") {
          seriesData=chart;
          liveRssi=current?.rssi??null;
        } else if(tgt?.mode==="ap" || tgt?.mode==="sta") {
          seriesData=sigChart;
          liveRssi=(sigTracking && scanSnap?.mode===11 && scanSnap.targetRssi!=null)?scanSnap.targetRssi:(tgt.ap?.rssi??activeStation?.rssi??activeProbe?.rssi??null);
        } else if(tgt?.mode==="ble") {
          seriesData=sigChart;
          liveRssi=(sigTracking && bleSnap?.mode===4 && bleSnap.targetRssi!=null)?bleSnap.targetRssi:(tgt.dev?.rssi??null);
        }
        const vals=seriesData.map(p=>p.value).filter(v=>v!=null);
        canvas.layoutSignal({
          title:t("signal"),
          hasTarget:Boolean(tgt),
          mode:tgt?.mode||"",
          targetName:tgt?.name||"",
          targetMeta:tgt?.meta||"",
          liveRssi,
          tracking:sigTracking,
          samples:vals.length,
          minRssi:vals.length?Math.min(...vals):null,
          maxRssi:vals.length?Math.max(...vals):null,
          seriesData,
          statusLbl:stateLabel(),
          t
        });
        dirty=false;
        return canvas.buffer;
      }
      if(route==="signalTargets" && !editor) {
        const tgt=resolveSigTarget();
        const selectedKey=tgt?.mode==="current"?"current":(tgt?.id||"");
        if(sigTab==="wifi") {
          const all=scannedAps.slice().sort((a,b)=>b.rssi-a.rssi).slice(0,24);
          visibleRows=all;
          const rows=all.slice(0,sigCap).map((ap,i)=>({
            main:ap.ssid||t("hiddenSsid"),
            sub:ap.band+" · CH "+ap.channel,
            rssi:ap.rssi,
            picked:ap.bssid===selectedKey,
            action:"pickSigTarget:ap:"+i
          }));
          canvas.layoutSignalTargets({title:t("sigTargets"),tab:"wifi",current,rows,selectedKey,t});
        } else {
          const all=bleDevs.slice().sort((a,b)=>b.rssi-a.rssi).slice(0,24);
          visibleRows=all;
          const rows=all.slice(0,sigCap).map((d,i)=>({
            main:d.name||(d.vendor?d.vendor+" · "+d.addr.slice(-5):d.addr.slice(-8)),
            sub:(d.tag?bleTagLabel(d.tag)+" · ":"")+d.addr.slice(-8),
            rssi:d.rssi,
            picked:d.addr===selectedKey,
            action:"pickSigTarget:ble:"+i
          }));
          canvas.layoutSignalTargets({title:t("sigTargets"),tab:"ble",current,rows,selectedKey,t});
        }
        dirty=false;
        return canvas.buffer;
      }
      if(route==="lan" && !editor) {
        const scanning=Boolean(lanSnap?.scanning || lanPendingMode==="scan");
        const list=scanning?lanHosts.slice(0,2):(lanHosts.length>lanCap?lanHosts.slice(0,lanCap):lanHosts);
        canvas.layoutLan({
          title:t("lan"), tab:lanTab, current, statusLbl:stateLabel(),
          scanning,
          probed:lanSnap?.probed??0,
          total:lanSnap?.total??0,
          progress:lanSnap?.progress??0,
          hostCount:lanSnap?.hostCount??lanHosts.length,
          hosts:list,
          health:lanSnap?.health||null,
          auditActive:Boolean(lanSnap?.auditActive || lanPendingMode==="audit"),
          auditDone:Boolean(lanSnap?.auditDone),
          auditProbed:lanSnap?.auditProbed??0,
          auditTotal:lanSnap?.auditTotal??0,
          suspectCount:lanSnap?.suspectCount??0,
          t
        });
        dirty=false;
        return canvas.buffer;
      }
      if(route==="lanHostDetail" && !editor) {
        const host=lanHosts.find(h=>h.ip===lanActiveIp)??null;
        const matchTarget=lanSnap?.pingTarget===lanActiveIp;
        canvas.layoutLanHost({
          title:t("lanHostDetail"), host, targetIp:lanActiveIp,
          pingActive:Boolean((lanSnap?.pingActive && matchTarget) || lanPendingMode==="ping"),
          pingSent:matchTarget?(lanSnap?.pingSent??0):0,
          pingRecv:matchTarget?(lanSnap?.pingRecv??0):0,
          pingLastMs:matchTarget?lanSnap?.pingLastMs:null,
          pingMinMs:matchTarget?lanSnap?.pingMinMs:null,
          pingMaxMs:matchTarget?lanSnap?.pingMaxMs:null,
          pingAvgMs:matchTarget?lanSnap?.pingAvgMs:null,
          pingDone:matchTarget?Boolean(lanSnap?.pingDone):false,
          pingErr:matchTarget?(lanSnap?.pingErr||""):"",
          t
        });
        dirty=false;
        return canvas.buffer;
      }
      if(route==="detect" && !editor) {
        const patrolling=Boolean(detectSnap?.active || detectPending);
        const alertDevs=bleDevs.filter(d=>d.tag==="airtag" || d.tag==="flipper" || d.tag==="skimmer");
        visibleRows=alertDevs;
        const wifiRows=detectEvents.map(e=>({
          kind:e.kind||"deauth",
          main:e.label||e.mac,
          sub:"CH "+e.channel+" · ×"+e.count,
          rssi:e.rssi,
          bleIdx:null
        }));
        const bleRows=alertDevs.map((d,idx)=>({
          kind:"ble",
          main:d.name||(d.vendor?d.vendor+" · "+d.addr.slice(-5):d.addr.slice(-8)),
          sub:bleTagLabel(d.tag),
          rssi:d.rssi,
          bleIdx:idx
        }));
        const combined=[...wifiRows,...bleRows].slice(0,Math.min(20,detectCap));
        canvas.layoutDetect({
          title:t("detect"),
          patrolling,
          ch:detectSnap?.channel||1,
          elapsed:detectSnap?.elapsed??0,
          pkts:detectSnap?.pkts??0,
          deauth:detectSnap?.deauth??0,
          sae:detectSnap?.sae??0,
          pine:detectSnap?.pine??0,
          rid:detectSnap?.remoteId??0,
          bleAlerts:alertDevs.length,
          hasAlerts:detectEvents.length>0 || (detectSnap?.pkts??0)>0,
          rows:combined,
          t
        });
        dirty=false;
        return canvas.buffer;
      }
      if(route==="channel" && channelTab==="lock" && !editor) {
        const fixCh=board.fixedChannel||1;
        const curCh=(scanSnap?.active && scanSnap.channel)?scanSnap.channel:fixCh;
        const allCh=chBand==="5G"?ch5:ch24;
        const channels=allCh.length>chCap?allCh.slice(0,chCap):allCh;
        canvas.layoutChannelLock({
          title:t("channel"), curCh, fixCh, chanHop:!!board.chanHop, band:chBand, channels, t
        });
        dirty=false;
        return canvas.buffer;
      }
      if(route==="channel" && channelTab==="radar" && !editor) {
        const res=analyzeChannels(scannedAps, current);
        canvas.layoutChannelRadar({
          title:t("channel"), ...res, hasAps:scannedAps.length>0, t
        });
        dirty=false;
        return canvas.buffer;
      }
      if(route==="zigbee" && !editor) {
        const z=zbSnap||{};
        const active=Boolean(z.active || zbPending);
        const chans=z.channels||[];
        const pans=z.pans||[];
        let overlapCh=0;
        const wifi24=current && current.channel>=1 && current.channel<=13 ? current.channel
          : (scannedAps.filter(a=>a.channel>=1 && a.channel<=13).sort((a,b)=>b.rssi-a.rssi)[0]?.channel || 0);
        if(wifi24) {
          const zMid=11+(wifi24-1)*1.0;
          const hit=pans.some(p=>Math.abs(p.ch-zMid)<=2) || chans.some(c=>(c.frames>0 || c.pans>0) && Math.abs(c.ch-zMid)<=2);
          if(hit) overlapCh=wifi24;
        }
        canvas.layoutZigbee({
          title:t("zigbee"), active,
          ch:z.ch||11, progress:z.progress??0, left:z.left??0,
          totalFrames:z.totalFrames??0, probes:z.probes??0, err:z.err||"",
          channels:chans, pans, overlapCh, t
        });
        dirty=false;
        return canvas.buffer;
      }
      if(route==="clients" && !editor) {
        const modeId=clientsTab==="sta"?4:7;
        const running=isScanning(modeId);
        const {pickedAp,scopeLabel,summaryText,probeTotal,probeNamed,rows:all}=clientRows();
        const dur=(scanSnap?.active?scanSnap.duration:0)||board.scanDuration||15;
        const el=(running && scanSnap?.active && scanSnap.mode===modeId)?(scanSnap.elapsed||0):0;
        const left=Math.max(0,dur-el);
        const ch=(running && scanSnap?.active && scanSnap.channel)?scanSnap.channel:(pickedAp?.channel||board.fixedChannel||1);
        const totalCount=running?(clientsTab==="sta"?(scanSnap?.staCount??all.length):(scanSnap?.probeCount??all.length)):all.length;
        const rows=running?all.slice(0,2):(all.length>clientsCap?all.slice(0,clientsCap):all);
        canvas.layoutClients({
          title:t("clients"), tab:clientsTab, running, ch, left, secUnit:t("secUnit"),
          progress:scanProgress()??0, totalCount, scopeLabel, summaryText,
          probeFilter, probeTotal, probeNamed, rows, t
        });
        dirty=false;
        return canvas.buffer;
      }
      if(route==="probeDetail" && !editor && activeProbe) {
        canvas.layoutProbeDetail({title:t("probeDetail"), ...classifyProbe(activeProbe), t});
        dirty=false;
        return canvas.buffer;
      }
      if(route==="console" && !editor) {
        const toneMap={wifi:"blue",ble:"aqua",cap:"green",lan:"aqua",alert:"orange",csi:"green",sys:"gray"};
        const allRows=consoleTab==="usb"
          ? serialLines.map(r=>({dir:r.dir,at:logTime(r.sec||0),text:r.text||""}))
          : events.map(e=>({at:logTime(e.sec),title:t(e.label),detail:e.detail||"",tone:toneMap[e.cat]||"blue"}));
        const rows=allRows.length>consoleCap?allRows.slice(0,consoleCap):allRows;
        canvas.layoutConsole({
          title:t("console"),
          tab:consoleTab,
          usb:Boolean(stats?.usb),
          rx:stats?.rx??0,
          tx:stats?.tx??0,
          rows,
          canClear:allRows.length>0,
          t
        });
        dirty=false;
        return canvas.buffer;
      }
      if(route==="consoleDetail" && !editor && activeConsoleEntry) {
        canvas.layoutConsoleDetail({title:t("conDetail"), ...activeConsoleEntry, at:logTime(activeConsoleEntry.sec), t});
        dirty=false;
        return canvas.buffer;
      }
      if(route==="apStations" && !editor) {
        const running=isScanning(4);
        const ap=currentAp();
        const stas=scannedStations.filter(s=>s.ap===activeAp).slice().sort((a,b)=>b.rssi-a.rssi);
        const classified=stas.map(classifyStation);
        stationListRows=classified;
        const mapped=classified.map((c,i)=>stationRowItem(c,i,false));
        const rows=running?mapped.slice(0,2):(mapped.length>apStaCap?mapped.slice(0,apStaCap):mapped);
        const dur=(scanSnap?.active?scanSnap.duration:0)||board.scanDuration||15;
        const el=(running && scanSnap?.active && scanSnap.mode===4)?(scanSnap.elapsed||0):0;
        const left=Math.max(0,dur-el);
        const ch=(running && scanSnap?.active && scanSnap.mode===4 && scanSnap.channel)?scanSnap.channel:(ap?.channel||board.fixedChannel||1);
        const totalCount=running?(scanSnap?.staCount??classified.length):classified.length;
        canvas.layoutApStations({
          title:t("apStations"),
          apName:ap?(ap.ssid||t("hiddenSsid")):(activeAp||"—"),
          ch, running, left, secUnit:t("secUnit"),
          progress:scanProgress()??0,
          totalCount,
          summaryText:stationSummary(classified),
          rows, t
        });
        dirty=false;
        return canvas.buffer;
      }
  function channelVerdict({ total, pps, peak, mgmt, targetPkts, hasTarget, running }) {
    if(!total) return { verdict:t("rawReady"), verdictTone:"gray" };
    const effPps=running?pps:Math.max(pps,Math.round((peak||0)*0.6));
    const mgmtPct=Math.round(mgmt*100/total);
    const otherPct=hasTarget?Math.round((total-targetPkts)*100/total):0;
    if(total>=20 && mgmtPct>=75 && effPps>=25) return { verdict:t("rawVerdictMgmt"), verdictTone:"pink" };
    if(hasTarget && total>=30 && effPps>=60 && otherPct>=65) return { verdict:t("rawVerdictCrowded"), verdictTone:"orange" };
    if(!hasTarget && effPps>=80) return { verdict:t("rawVerdictCrowded"), verdictTone:"orange" };
    if(hasTarget && effPps>=60) return { verdict:t("rawVerdictTargetBusy"), verdictTone:"aqua" };
    if(effPps>=20) return { verdict:t("rawVerdictNormal"), verdictTone:"blue" };
    return { verdict:t("rawVerdictIdle"), verdictTone:"green" };
  }
      if(route==="stationDetail" && !editor && activeStation) {
        canvas.layoutStationDetail({title:t("staDetail"), ...classifyStation(activeStation), t});
        dirty=false;
        return canvas.buffer;
      }
      if(route==="apRaw" && !editor) {
        const running=isScanning(6);
        const wait=pendingMode===6;
        const ap=currentAp();
        const ch=(running && scanSnap?.active && scanSnap.channel)?scanSnap.channel:(ap?.channel||board.fixedChannel||1);
        const dur=(scanSnap?.active?scanSnap.duration:0)||board.scanDuration||15;
        const el=(running && scanSnap?.active && scanSnap.mode===6)?(scanSnap.elapsed||0):0;
        const left=Math.max(0,dur-el);
        const pps=wait?0:(scanSnap?.pps??0), peak=wait?0:(scanSnap?.peakPps??0), targetPps=wait?0:(scanSnap?.targetPps??0);
        const total=wait?0:(scanSnap?.totalPkts??0), mgmt=wait?0:(scanSnap?.mgmtPkts??0), ctrl=wait?0:(scanSnap?.ctrlPkts??0), data=wait?0:(scanSnap?.dataPkts??0), targetPkts=wait?0:(scanSnap?.targetPkts??0);
        const {verdict,verdictTone}=channelVerdict({total,pps,peak,mgmt,targetPkts,hasTarget:true,running});
        canvas.layoutApTraffic({
          title:t("apRaw"),
          apName:ap?(ap.ssid||t("hiddenSsid")):(activeAp||"—"),
          ch, running, left, secUnit:t("secUnit"),
          progress:scanProgress()??0,
          pps, peak, targetPps, total, mgmt, ctrl, data, targetPkts,
          verdict, verdictTone, seriesData:pktChart, t
        });
        dirty=false;
        return canvas.buffer;
      }
      if(route==="channel" && channelTab==="traffic" && !editor) {
        const running=isScanning(6);
        const wait=pendingMode===6;
        const fixCh=board.fixedChannel||1;
        const curCh=(running && scanSnap?.active && scanSnap.channel)?scanSnap.channel:fixCh;
        const dur=(scanSnap?.active?scanSnap.duration:0)||board.scanDuration||15;
        const el=(running && scanSnap?.active && scanSnap.mode===6)?(scanSnap.elapsed||0):0;
        const left=Math.max(0,dur-el);
        const pps=wait?0:(scanSnap?.pps??0), peak=wait?0:(scanSnap?.peakPps??0), total=wait?0:(scanSnap?.totalPkts??0);
        const mgmt=wait?0:(scanSnap?.mgmtPkts??0), ctrl=wait?0:(scanSnap?.ctrlPkts??0), data=wait?0:(scanSnap?.dataPkts??0);
        const {verdict,verdictTone}=channelVerdict({total,pps,peak,mgmt,targetPkts:0,hasTarget:false,running});
        const markedCount=scannedAps.filter(a=>a.selected).length;
        canvas.layoutChannelTraffic({
          title:t("channel"), running, ch:curCh, fixCh, left, secUnit:t("secUnit"),
          progress:scanProgress()??0,
          pps, peak, total, mgmt, ctrl, data, verdict, verdictTone,
          seriesData:pktChart, markedCount, t
        });
        dirty=false;
        return canvas.buffer;
      }
      if(route==="ble" && !editor) {
        const scanning=isBleScanning(1);
        const dur=(scanning && bleSnap?.active && bleSnap.duration)?bleSnap.duration:(board.bleDuration||15);
        const el=(scanning && bleSnap?.active && bleSnap.mode===1)?(bleSnap.elapsed||0):0;
        const left=Math.max(0,dur-el);
        const all=scanning || bleFilter==="sentinel" || !bleDevs.length ? [] : filterBleDevs();
        const rows=all.length>bleCap?all.slice(0,bleCap):all;
        canvas.layoutBle({
          scanning, dur, left,
          activeMode:(board.bleActive??1)!==0,
          progress:bleProgress()??0,
          count:bleSnap?.count??0,
          alertCount:bleSnap?.alertCount??0,
          err:bleSnap?.error||"",
          hasDevs:bleDevs.length>0,
          rows, filter:bleFilter, search:bleSearch,
          sentinelActive:Boolean(bleSnap?.sentinelActive || blePending===6),
          sentinelSec:bleSnap?.sentinelSec??0,
          followerCount:bleSnap?.followerCount??0,
          trackers:bleSnap?.trackers||[],
          t,
          primaryAction:bleSearch?"clearSearch":bleFilter && !all.length?"bleFilter:":"bleStart",
          primaryLabel:bleSearch?t("clearSearch"):bleFilter && !all.length?t("showAll"):t("bleScan")
        });
        dirty=false;
        return canvas.buffer;
      }
      if(route==="wifi" && !editor && !isScanning(1) && scannedAps.length) {
        const all=filterAps();
        const rows=all.length>wifiCap?all.slice(0,wifiCap):all;
        canvas.layoutWifi({rows,band,search,t,
          primaryAction:search?"clearSearch":markedOnly && !all.length?"toggleMarked":"startScan",
          primaryLabel:search?t("clearSearch"):markedOnly && !all.length?t("showAll"):t("rescan")});
        dirty=false;
        return canvas.buffer;
      }
      if(route==="dual" && !editor) {
        const all=dualGroups();
        const dur=scanSnap?.duration||board.scanDuration||15;
        const left=Math.max(0,dur-(scanSnap?.elapsed||0));
        canvas.layoutDual({
          title:t("dual"),
          scanning:isScanning(10),
          ch:scanSnap?.channel||1,
          left,
          secUnit:t("secUnit"),
          progress:scanProgress(),
          count24:scannedAps.filter(a=>a.band==="2.4G").length,
          count5:scannedAps.filter(a=>a.band==="5G").length,
          dualBand,
          hasBase:!!dualBase,
          hasAps:scannedAps.length>0,
          groups:all.slice(0,Math.min(dualCap,20)).map(formatDualGroup),
          t,
          duration:board.scanDuration||15
        });
        dirty=false;
        return canvas.buffer;
      }
      if((route==="map" || route==="plot") && !editor) {
        const full=route==="plot";
        const proj=projectMapData(224,full?136:94,full);
        const tgt=mapTarget();
        const liveRssi=mapLiveRssi();
        const pts=mapSurveyPoints();
        const targetLabel=tgt?(tgt.ssid||t("hiddenSsid"))+" · "+pts.length+t("pointsUnit"):t("noTarget");
        const rightLabel=liveRssi!=null?liveRssi+" dBm":t(mapPos==="geo"?"outdoor":"indoor");
        const title=full?(mapMode==="example"?t("example"):(tgt?.ssid||t("map"))):t("map");
        canvas.layoutMap({
          title,full,mapMode,
          ...proj,
          targetLabel,rightLabel,
          hasTarget:Boolean(tgt),
          listening:mapListen,
          liveRssi,
          t
        });
        dirty=false;
        return canvas.buffer;
      }
      if(route==="motion" && !editor) {
        canvas.layoutMotion(csiUiData());
        dirty=false;
        return canvas.buffer;
      }
      if(route==="capture" && !editor) {
        canvas.layoutCapture(capUiData());
        dirty=false;
        return canvas.buffer;
      }
      if(route==="captureBrowse" && !editor) {
        canvas.layoutCaptureList({title:t("capBrowseTitle")+" ("+capPkts.length+")",rows:capPkts,t});
        dirty=false;
        return canvas.buffer;
      }
      const isPkt=route==="apPackets" || route==="markedMonitor";
      const series=isPkt?pktChart:route==="bleTrack"?bleTrackChart:chart;
      const seriesMax=isPkt?Math.max(10,scanSnap?.peakPps??0,scanSnap?.pps??0):0;
      const progress=route==="ble"?bleProgress():scanProgress();
      canvas.layout(view(),{t,editor,series,seriesMax,progress,grid,cell});
      dirty=false;
      return canvas.buffer;
    },
    get id(){return route;},
    get nested(){return !!editor || paths.length>0;},
    get limit(){return canvas.limit;},
    get bottom(){return canvas.bottom;},
    get offset(){return top;},
    set offset(value){top=value;},
    consumeReset(){const r=resetTop; resetTop=false; return r;},
    get actions(){return canvas.hits;}
  };
}
