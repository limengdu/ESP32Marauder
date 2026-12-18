import { createSignal, For, Show } from "solid-js";
import { Image, Text, View } from "@pocketjs/framework/solid/components";
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import { createGesture } from "@pocketjs/framework/gesture";
import { createScroller } from "@pocketjs/framework/kinetics";
import { networkPanel } from "./network.tsx";
import { createSpring, estimate, pageTarget, panelCommit, panelHandle, rubberBand } from "./controls.ts";
import { preview } from "./preview.js";
import { tiles, words } from "./catalog.ts";

const W = 240, H = 296, TOP = 48;
const HOME_PAGES = Math.max(1, Math.ceil(tiles.length / 6));
const MAX_PAGE_X = (HOME_PAGES - 1) * W;
const white = "#f5f8fc", gray = "#afbdcd", blue = "#51c8ff", green = "#51e2af";
const scanDurations = [10, 15, 30, 60, 120, 300];
const labels: Record<string,string[]> = words;
const pad = (n:number) => n < 10 ? "0"+n : ""+n;
const board = { mv:-1, second:0, minute:-1, link:null, stats:null, language:1, screen:"home", x:0, y:0, slide:0, snap:0, route:0, parent:0, pressed:-1, slot:0, paint:null as ArrayBuffer|null,
  pull:0, shortSwipe:1, level:-1, networkAction:0, networkName:"", networkKey:"", networkState:0,
  savedLinks:null as any, savedSsids:[] as string[], mapPoints:[] as any[], mapSave:null as any,
  scanDuration:15, chanHop:1, fixedChannel:1, scanCmd:0, scanTarget:"", scanChannel:0, scan:null as any,
  csiCmd:0, csiTarget:"", csiSsid:"", csiChannel:0, csi:null as any,
  bleCmd:0, bleTarget:"", bleDuration:15, bleActive:1, ble:null as any, busy:0,
  capCmd:0, capMode:0, capDuration:30, capChannel:1, capTarget:"", capture:null as any,
  lanCmd:0, lanTarget:"", lan:null as any,
  detectCmd:0, detect:null as any,
  zbCmd:0, zb:null as any,
  consoleCmd:0, clockBase:-1,
  pressAmt:0, pressX:0, pressY:0, rippleX:0, rippleY:0, rippleP:0, scrollA:0, scrollOver:0, bootP:0, pulse:0 };
(globalThis as typeof globalThis & { pocketBoard: typeof board }).pocketBoard = board;

export default function Launcher() {
  const [language,setLanguage] = createSignal(1);
  const t = (id:string)=>labels[id]?.[language()] ?? id;
  const wifi = networkPanel(board,t);
  const Network = wifi.Panel;
  const [shortSwipe,setShortSwipe] = createSignal(true);
  const [scanDur,setScanDur] = createSignal(15);
  const [chanHop,setChanHop] = createSignal(true);
  const [screen,setScreen] = createSignal("home");
  const [scene,setScene] = createSignal("idle");
  const [renderX,setRenderX] = createSignal(0);
  const setPressed = (id:number)=>{ board.pressed=id; };
  let prime=0, menuKey="", quickKey="", wasQuickOpen=false;
  const layer = (id:string)=>id==="home"?0:id==="preview"?1:id==="quick"?3:id==="settings"?4:2;
  const [level,setLevel] = createSignal(-1);
  const [clock,setClock] = createSignal("--:--");
  const [quickSnap,setQuickSnap] = createSignal({
    ssid:"Wi-Fi", sig:"", wifiCol:blue, ipLine:"IP —", gwLine:"",
    usbHead:"USB", usbCol:"#fdaa5c", usbRx:"RX 0 B", usbTx:"TX 0 B",
    ramLine:"RAM —", psramLine:"PSRAM —", upLine:"Up 00m", batLine:"—",
  });
  function buildQuickSnap() {
    const l = board.networkState===2 ? (board.link as any) : null;
    const rawSsid = l?.name || "Wi-Fi";
    const ssid = rawSsid.length>14 ? rawSsid.slice(0,13)+"…" : rawSsid;
    const bandShort = l?.band ? (String(l.band).includes("5") ? "5G" : "2.4G") : "";
    const sig = l && l.rssi ? l.rssi+"dBm"+(bandShort ? " "+bandShort : "") : wifi.summary();
    const ipLine = l?.ip ? "IP "+l.ip+(l.channel ? " · CH "+l.channel : "") : "IP —";
    const gwLine = l?.gateway ? "GW "+l.gateway : t("netOff");
    const st = board.stats as any;
    const usb = Boolean(st?.usb);
    const usbHead = usb ? (language() ? "USB 已连" : "USB On") : (language() ? "USB 未连" : "USB Off");
    const upMinTotal = Math.max(0, Math.floor((board.second||0)/60));
    const upMin = upMinTotal<60 ? pad(upMinTotal)+"m" : Math.floor(upMinTotal/60)+"h"+pad(upMinTotal%60)+"m";
    return {
      ssid, sig, wifiCol: l ? green : blue, ipLine, gwLine,
      usbHead, usbCol: usb ? green : "#fdaa5c",
      usbRx: "RX "+(st?.rx??0)+" B", usbTx: "TX "+(st?.tx??0)+" B",
      ramLine: "RAM "+(st?.internal!=null ? Math.floor(st.internal/1024)+"K" : "—"),
      psramLine: "PSRAM "+(st?.psram!=null ? (st.psram/1048576).toFixed(1)+"M" : "—"),
      upLine: t("uptimeShort")+" "+upMin,
      batLine: (lastMv>=0 ? (lastMv/1000).toFixed(2)+"V · " : "")+(level()<0 ? "—" : "≈"+level()+"%"),
    };
  }
  const [settingsSnap,setSettingsSnap] = createSignal({
    langLbl:"Language", langVal:"简体中文",
    flowLbl:"Page swipe", flowVal:"Short",
    durLbl:"Scan duration", durVal:"15s",
    hopLbl:"Channel hop", hopVal:"On", hopCol:green,
    clkLbl:"Clock", clkVal:"--:--",
  });
  function buildSettingsSnap() {
    const hop = chanHop();
    return {
      langLbl: t("language"), langVal: t("switchLanguage"),
      flowLbl: t("flow"), flowVal: t(shortSwipe() ? "short" : "normal"),
      durLbl: t("scanDuration"), durVal: scanDur() + t("secUnit"),
      hopLbl: t("chanHop"), hopVal: t(hop ? "enabled" : "disabled"), hopCol: hop ? green : gray,
      clkLbl: t("clock"), clkVal: clock(),
    };
  }
  const panels=preview({
    get language(){return board.language;}, get mv(){return board.mv;},
    get second(){return board.second;}, get minute(){return board.minute;},
    get level(){return board.level;}, get stats(){return board.stats;},
    get networkState(){return board.networkState;},
    get networkAction(){return board.networkAction;}, set networkAction(v:number){board.networkAction=v;},
    get link(){return board.link;}, get savedLinks(){return board.savedLinks;}, get savedSsids(){return board.savedSsids;},
    get mapPoints(){return board.mapPoints;}, get mapSave(){return board.mapSave;}, set mapSave(v:any){board.mapSave=v;},
    get scanDuration(){return board.scanDuration;}, set scanDuration(v:number){board.scanDuration=v;},
    get chanHop(){return board.chanHop;}, set chanHop(v:number){board.chanHop=v;},
    get fixedChannel(){return board.fixedChannel;}, set fixedChannel(v:number){board.fixedChannel=v;},
    get scanCmd(){return board.scanCmd;}, set scanCmd(v:number){board.scanCmd=v;},
    get scanTarget(){return board.scanTarget;}, set scanTarget(v:string){board.scanTarget=v;},
    get scanChannel(){return board.scanChannel;}, set scanChannel(v:number){board.scanChannel=v;},
    get scan(){return board.scan;},
    get csiCmd(){return board.csiCmd;}, set csiCmd(v:number){board.csiCmd=v;},
    get csiTarget(){return board.csiTarget;}, set csiTarget(v:string){board.csiTarget=v;},
    get csiSsid(){return board.csiSsid;}, set csiSsid(v:string){board.csiSsid=v;},
    get csiChannel(){return board.csiChannel;}, set csiChannel(v:number){board.csiChannel=v;},
    get csi(){return board.csi;},
    get bleCmd(){return board.bleCmd;}, set bleCmd(v:number){board.bleCmd=v;},
    get bleTarget(){return board.bleTarget;}, set bleTarget(v:string){board.bleTarget=v;},
    get bleDuration(){return board.bleDuration;}, set bleDuration(v:number){board.bleDuration=v;},
    get bleActive(){return board.bleActive;}, set bleActive(v:number){board.bleActive=v;},
    get ble(){return board.ble;},
    get capCmd(){return board.capCmd;}, set capCmd(v:number){board.capCmd=v;},
    get capMode(){return board.capMode;}, set capMode(v:number){board.capMode=v;},
    get capDuration(){return board.capDuration;}, set capDuration(v:number){board.capDuration=v;},
    get capChannel(){return board.capChannel;}, set capChannel(v:number){board.capChannel=v;},
    get capTarget(){return board.capTarget;}, set capTarget(v:string){board.capTarget=v;},
    get capture(){return board.capture;},
    get lanCmd(){return board.lanCmd;}, set lanCmd(v:number){board.lanCmd=v;},
    get lanTarget(){return board.lanTarget;}, set lanTarget(v:string){board.lanTarget=v;},
    get lan(){return board.lan;},
    get detectCmd(){return board.detectCmd;}, set detectCmd(v:number){board.detectCmd=v;},
    get detect(){return board.detect;},
    get zbCmd(){return board.zbCmd;}, set zbCmd(v:number){board.zbCmd=v;},
    get zb(){return board.zb;},
    get consoleCmd(){return board.consoleCmd;}, set consoleCmd(v:number){board.consoleCmd=v;},
    get clockBase(){return board.clockBase;}
  },toggleLanguage);
  const pageSpring = createSpring({ stiffness: 460, damping: 38, precision: 0.4, vPrecision: 10 });
  const pullSpring = createSpring({ stiffness: 560, damping: 45, precision: 0.5, vPrecision: 14 });
  const slideSpring = createSpring({ stiffness: 760, damping: 54, precision: 0.6, vPrecision: 18 });
  const pressSpring = createSpring({ stiffness: 920, damping: 46, precision: 1, vPrecision: 20 });
  const bootSpring = createSpring({ stiffness: 260, damping: 29, initial: 0, precision: 1, vPrecision: 12 });
  const isMenu = ()=>layer(screen())>=3;
  let startPage=0, hiding=false, blocked=false, tapReady=false, touching=false, cooldown=0;
  let pageDragRaw=0, pullDragStart=0, slideDragStart=0, pressedTile=-1, panLastX=0, panLastY=0;
  let bootStarted=false, prevSecond=0, rippleAge=-1, scrollHold=0;
  function triggerRipple(x:number,y:number) {
    board.rippleX=Math.round(x);
    board.rippleY=Math.round(y);
    rippleAge=0;
  }
  function settle(open:boolean, vy=0) {
    hiding=!open;
    const clampedV=Math.max(-2200,Math.min(2200,vy));
    pullSpring.set(open?H:0, clampedV);
  }
  function toggleLanguage() {
    board.language=1-language();
    setLanguage(board.language);
    prime=-1;
  }
  const list = createScroller({ max:()=>panels.limit, extent:()=>Math.max(1,panels.bottom-TOP), overscroll:28 });
  const routes:string[] = [];
  let closing = false, axis = "", lastMv = -1, lastMinute = -2;
  let navMode: "" | "push" | "pop" | "drag" | "cancel" = "", pendingSlide = false, restoreOffset: number | null = null;

  function open(id:string) {
    routes.push(screen());
    if (id!=="network" && id!=="clock") {
      panels.enter(id);
      id="preview";
      restoreOffset=null;
      scrollHold=0;
      list.scrollTo(0,{immediate:true});
      board.snap=3;
    }
    navMode="";
    setScreen(id);
    slideSpring.snap(W);
    pendingSlide=true;
  }
  function back(vx=0) {
    if (isMenu()) { settle(false); return; }
    if (!routes.length) return;
    if (screen()==="network") wifi.clear();
    pendingSlide=false;
    navMode="";
    closing = true;
    slideSpring.set(W, Math.max(0, Math.min(2200, vx)));
  }
  function tileAt(x:number,y:number) {
    const col = x>=120 ? 1 : 0, row = Math.floor((y-40)/78);
    if (row<0 || row>2 || x<8 || x>=232 || Math.abs(120-x)<3 || (y-40)%78>=73) return -1;
    const page = Math.max(0, Math.min(HOME_PAGES - 1, Math.round(pageSpring.value / W)));
    const id = page * 6 + row * 2 + col;
    return id < tiles.length ? id : -1;
  }
  function tap(x:number,y:number) {
    if (closing || hiding || blocked || !tapReady) return;
    if (screen()==="home") {
      if (y>=270) {
        const idx = Math.max(0, Math.min(HOME_PAGES - 1, Math.floor((x * HOME_PAGES) / W)));
        pageSpring.set(idx * W, 0);
        triggerRipple(x,y);
        return;
      }
      const id = tileAt(x,y);
      if (id>=0) open(tiles[id].key);
    } else if (screen()==="preview") {
      const result=panels.tap(x,y);
      if (result!==undefined) triggerRipple(x,y);
      if (result==="pushNested") {
        restoreOffset=null;
        scrollHold=0;
        list.scrollTo(0,{immediate:true});
        board.snap=1;
        navMode="push";
        slideSpring.snap(W);
        pendingSlide=true;
        return;
      }
      if (result==="popNested") {
        navMode="pop";
        slideSpring.snap(0);
        slideSpring.set(W,0);
        return;
      }
      if (typeof result==="object") {
        if (board.savedSsids?.includes(result.reconnect) && (board.networkState===0 || board.networkState===3)) {
          wifi.preset(result.reconnect);
          board.networkName=result.reconnect;
          board.networkAction=3;
          open("network");
        } else if (wifi.reconnect(result.reconnect)) {
          open("network");
        }
        return;
      }
      if (result==="network" || result==="clock") { open(result); return; }
      if (result==="home") routes.length=1;
      if (result==="home" || result==="back") back();
    } else if (panelHandle(screen(),y,true)) {
      triggerRipple(x,y);
      settle(false);
    } else if (y<TOP) {
      triggerRipple(x,y);
      if (x<76 && screen()==="network" && wifi.field()) wifi.edit(0);
      else if (x<76) back();
      else if (x>164) { routes.length=1; back(); }
    } else if (screen()==="network") {
      triggerRipple(x,y);
      wifi.tap(x,y);
    } else if (isMenu()) {
      if (screen()==="quick") return;
      if ((y-TOP)%47>=43) return;
      const row=Math.floor((y-TOP)/47);
      if (row<0 || row>4) return;
      if (row===0) { triggerRipple(x,y); toggleLanguage(); }
      if (row===1) {
        triggerRipple(x,y);
        board.shortSwipe=shortSwipe()?0:1;
        setShortSwipe(!!board.shortSwipe);
      }
      if (row===2) {
        triggerRipple(x,y);
        const idx=scanDurations.indexOf(board.scanDuration);
        board.scanDuration=scanDurations[(idx+1)%scanDurations.length];
        setScanDur(board.scanDuration);
      }
      if (row===3) {
        triggerRipple(x,y);
        board.chanHop=chanHop()?0:1;
        setChanHop(!!board.chanHop);
      }
      if (row===4 && x>=136) {
        triggerRipple(x,y);
        const cur = Math.max(0,board.minute);
        board.minute = x<182 ? (cur+60)%1440 : Math.floor(cur/60)*60+(cur+1)%60;
      }
    } else if (screen()==="clock") {
      if (y>=124 && y<177) {
        triggerRipple(x,y);
        toggleLanguage();
      } else if (y>=182 && y<232 && x>=100) {
        triggerRipple(x,y);
        const time = Math.max(0,board.minute);
        board.minute = x<167 ? (time+60)%1440 : Math.floor(time/60)*60+(time+1)%60;
      }
    }
  }

  createGesture({
    tapSlop:5, panSlop:5,
    onDown(c) {
      axis = "";
      touching = true;
      if (bootSpring.active) bootSpring.snap(255);
      if ((navMode==="push" || navMode==="cancel") && !pendingSlide && slideSpring.value<=16) {
        slideSpring.snap(0);
        navMode="";
      }
      blocked=closing || hiding || navMode!=="" || pendingSlide || board.second<cooldown || slideSpring.value>16;
      tapReady=!isMenu() || pullSpring.value>=H-4;
      if (blocked) return;
      if (screen()==="home") {
        const id=tileAt(c.x,c.y);
        if (id>=0) {
          pressedTile=id;
          board.pressX=Math.round(c.x);
          board.pressY=Math.round(c.y);
          pressSpring.set(255);
        }
      }
      if (screen()==="preview") list.stop();
    },
    onMove(c) {
      if (pressedTile>=0 && !axis) {
        board.pressX=Math.round(c.x);
        board.pressY=Math.round(c.y);
      }
    },
    onUp() { touching = false; pressSpring.set(0); },
    onTap(c) { tap(c.startX,c.startY); },
    onPanStart(c) {
      pressSpring.set(0);
      if (closing || hiding || blocked) return;
      if (screen()==="preview" && panels.id==="plot") {
        if (c.startY>=TOP && c.startY<panels.bottom) {
          axis="mapPan";
          panLastX=c.dx;
          panLastY=c.dy;
          panels.pan(c.dx,c.dy);
        }
        return;
      }
      const leftEdgeBack = screen()!=="home" && !isMenu() && c.startX<=56 && c.dx>0 && c.dx>Math.abs(c.dy)*0.55;
      if (isMenu()) {
        axis="hide";
        pullDragStart=pullSpring.value;
        pullSpring.snap(pullDragStart);
      } else if (leftEdgeBack || Math.abs(c.dx)>Math.abs(c.dy)*1.15) {
        if (screen()==="home") {
          axis="page";
          startPage=Math.max(0,Math.min(HOME_PAGES-1,Math.round(pageSpring.value/W)))*W;
          pageDragRaw=pageSpring.value;
          pageSpring.snap(pageSpring.value);
        } else if (c.dx>0) {
          if(screen()==="preview" && panels.nested) {
            navMode="drag";
            axis="nested";
            slideDragStart=0;
            slideSpring.snap(0);
          } else {
            axis="back";
            slideDragStart=slideSpring.value;
            slideSpring.snap(slideDragStart);
          }
        }
      } else if (screen()==="preview" && c.startY>=TOP) {
        axis="list"; list.beginDrag();
      } else if (screen()==="home") {
        routes.length=0;
        setScreen(c.dy>0?"quick":"settings");
        axis="reveal";
        pullDragStart=0;
        pullSpring.snap(0);
      }
    },
    onPanMove(c) {
      if (axis==="page") {
        pageDragRaw-=c.fdx;
        const displayed=pageDragRaw<0?-rubberBand(-pageDragRaw,W,28)
          :pageDragRaw>MAX_PAGE_X?MAX_PAGE_X+rubberBand(pageDragRaw-MAX_PAGE_X,W,28)
          :pageDragRaw;
        pageSpring.snap(displayed);
      }
      if (axis==="back" || axis==="nested") slideSpring.snap(Math.min(W,Math.max(0,slideDragStart+c.dx)));
      if (axis==="list") list.drag(-c.fdy);
      if (axis==="mapPan") {
        panels.pan(c.dx-panLastX,c.dy-panLastY);
        panLastX=c.dx;
        panLastY=c.dy;
      }
      if (axis==="reveal" || axis==="hide") {
        const quick=screen()==="quick";
        const delta=(quick?1:-1)*c.dy;
        let anchor=0;
        if (axis==="reveal" && delta>0) {
          const edge=quick?c.startY:H-c.startY;
          if (edge<=60) anchor=Math.min(edge,delta);
        }
        const raw=pullDragStart+delta+anchor;
        pullSpring.snap(Math.min(H,Math.max(0,raw)));
      }
    },
    onPanEnd(c) {
      if (axis==="page") {
        const target=pageTarget(startPage,c.dx,c.vx,shortSwipe(),MAX_PAGE_X);
        pageSpring.set(target,Math.max(-1800,Math.min(1800,-c.vx)));
      }
      if (axis==="list") list.endDrag(-c.vy);
      if (axis==="reveal" || axis==="hide") {
        const sign=(screen()==="quick"?1:-1)*(axis==="reveal"?1:-1);
        const opening=axis==="reveal";
        const commit=panelCommit(opening,sign*c.dy,sign*c.vy,panelHandle(screen(),c.startY));
        const sideways=!opening && c.dx>=54 && c.dx>Math.abs(c.dy)*1.5;
        settle(opening?commit:!(commit || sideways),(screen()==="quick"?1:-1)*c.vy);
      }
      if (axis==="back" || axis==="nested") {
        if (c.dx>=34 || (c.dx>=14 && c.vx>240)) {
          if (axis==="nested") {
            navMode="pop";
            slideSpring.set(W,Math.max(0,Math.min(2200,c.vx)));
          } else {
            back(c.vx);
          }
        } else {
          if (axis==="nested") navMode="cancel";
          slideSpring.set(0,Math.max(-1800,Math.min(1800,c.vx)));
        }
      }
      axis="";
    },
    onCancel() {
      touching = false;
      pressSpring.set(0);
      if (axis==="page") pageSpring.set(startPage,0);
      if (axis==="list") list.endDrag(0);
      if (axis==="back") slideSpring.set(0,0);
      if (axis==="nested") { navMode="cancel"; slideSpring.set(0,0); }
      if (axis==="reveal" || axis==="hide") settle(axis==="hide",0);
      axis="";
    },
  });
  onFrame(()=>{
    const now=board.second;
    const dt=prevSecond>0?Math.min(0.05,Math.max(0.004,now-prevSecond)):1/60;
    prevSecond=now;
    if (prime>=HOME_PAGES+2 && !bootStarted) {
      bootStarted=true;
      bootSpring.snap(0);
      bootSpring.set(255,0);
    }
    pageSpring.step(dt); list.step(); slideSpring.step(dt); pullSpring.step(dt); pressSpring.step(dt); bootSpring.step(dt);
    wifi.update(screen()==="network");
    setShortSwipe(!!board.shortSwipe);
    if (scanDur()!==board.scanDuration) setScanDur(board.scanDuration);
    if (chanHop()!==(board.chanHop!==0)) setChanHop(board.chanHop!==0);
    if (hiding && pullSpring.value<=0.5) {
      hiding=false;
      cooldown=board.second+.04;
      routes.length=0;
      setScreen("home");
    }
    if (closing && slideSpring.value>=W-2) {
      closing=false;
      restoreOffset=null;
      if(screen()==="preview") { panels.leave(); board.snap=3; }
      setScreen(routes.pop() ?? "home");
      slideSpring.snap(0);
    }
    if (navMode==="push" && !pendingSlide && slideSpring.value<=1.5) {
      navMode="";
      slideSpring.snap(0);
    }
    if (navMode==="pop" && slideSpring.value>=W-2) {
      panels.back();
      restoreOffset=panels.offset;
      scrollHold=0;
      list.stop();
      board.snap=2;
      navMode="";
      slideSpring.snap(0);
    }
    if (navMode==="cancel" && slideSpring.value<=1.5) {
      navMode="";
      slideSpring.snap(0);
    }
    if (pressedTile>=0 && ((pressSpring.value<=2 && !pressSpring.active) || screen()!=="home" || Math.round(pageSpring.value)!==Math.floor(pressedTile/6)*W)) {
      if (screen()!=="home" || Math.round(pageSpring.value)!==Math.floor(pressedTile/6)*W) pressSpring.snap(0);
      pressedTile=-1;
    }
    if (rippleAge>=0) {
      rippleAge+=dt;
      const u=rippleAge/0.18;
      if (u>=1) {
        rippleAge=-1;
        board.rippleP=0;
      } else {
        board.rippleP=Math.max(1,Math.round((1-(1-u)*(1-u))*254));
      }
    }
    if (lastMv!==board.mv) {
      lastMv=board.mv;
      setLevel(estimate(lastMv,level()));
    }
    if (lastMinute!==board.minute) {
      lastMinute=board.minute;
      setClock(lastMinute<0?"--:--":pad(Math.floor(lastMinute/60))+":"+pad(lastMinute%60));
    }
    if (language()!==board.language) { setLanguage(board.language); prime=-1; }
    board.level=level();
    const active=screen()==="preview";
    const scrolling = touching || !!axis || (active && (list.state()!=="idle" || scrollHold>0.2));
    const uiBusy = scrolling || closing || hiding || pendingSlide || navMode!=="" ||
      pageSpring.active || pullSpring.active || slideSpring.active;
    board.busy = uiBusy ? 1 : 0;
    const idle=!axis && !closing && !pendingSlide && navMode==="" && slideSpring.value<=1;
    const holdPaint = restoreOffset===null && axis!=="mapPan" && (scrolling || closing || navMode==="pop");
    board.paint=panels.tick(active,holdPaint,idle) || null;
    if (active) {
      if (panels.consumeReset()) {
        restoreOffset=null;
        list.scrollTo(0,{immediate:true});
      } else if (restoreOffset!==null) {
        const target=Math.max(0,Math.min(restoreOffset,panels.limit));
        restoreOffset=null;
        list.scrollTo(target,{immediate:true});
      } else if (board.paint && !scrolling) {
        const cur=list.offset();
        const clamped=Math.max(0,Math.min(cur,panels.limit));
        if (cur!==clamped) list.scrollTo(clamped,{immediate:true});
      }
      panels.offset=Math.round(list.offset());
      if (list.state()!=="idle" || axis==="list") scrollHold=0.45;
      else if (scrollHold>0) scrollHold=Math.max(0,scrollHold-dt);
      board.scrollA=Math.round(Math.min(1,scrollHold/0.35)*255);
      const rawY=list.offset();
      board.scrollOver=rawY<0?Math.round(rawY):rawY>panels.limit?Math.round(rawY-panels.limit):0;
    } else {
      scrollHold=0;
      board.scrollA=0;
      board.scrollOver=0;
    }
    board.pull=Math.round(pullSpring.value);
    board.screen=active?panels.id:screen();
    if (active && navMode!=="") {
      board.route=1;
      board.parent=5;
    } else {
      board.route=layer(screen());
      board.parent=layer(routes[routes.length-1] ?? "home");
    }
    board.slide=Math.round(slideSpring.value);
    board.pressed=pressedTile;
    board.pressAmt=Math.round(pressSpring.value);
    board.bootP=bootStarted?Math.round(bootSpring.value):0;
    board.pulse=board.networkState===1 && (screen()==="quick" || screen()==="network")
      ? Math.round((0.5-0.5*Math.cos(now*5.0))*255) : 0;
    const quickReady = screen()==="quick" && board.pull===H && !axis && !hiding;
    const discreteQuickKey = language()+"|"+level()+"|"+board.networkState+"|"+((board.link as any)?.ip||"");
    const curSettingsKey = "settings|"+language()+"|"+clock()+"|"+(shortSwipe()?1:0)+"|"+scanDur()+"|"+(chanHop()?1:0);
    if (prime<0) {
      setQuickSnap(buildQuickSnap());
      quickKey=discreteQuickKey;
      setSettingsSnap(buildSettingsSnap());
      menuKey=curSettingsKey;
      board.slot=isMenu()?board.route+2:active?4:3;
      setScene(active?"idle":screen());
      prime=0;
    } else if (prime<HOME_PAGES) {
      board.slot=prime;
      setScene("home");
      setRenderX(prime++*W);
    } else if (prime<HOME_PAGES+2) {
      if (prime===HOME_PAGES) {
        setQuickSnap(buildQuickSnap());
        quickKey=discreteQuickKey;
      } else {
        setSettingsSnap(buildSettingsSnap());
        menuKey=curSettingsKey;
      }
      board.slot=prime++===HOME_PAGES?5:6;
      setScene(board.slot===5?"quick":"settings");
    } else if (quickReady && (!wasQuickOpen || discreteQuickKey!==quickKey)) {
      setQuickSnap(buildQuickSnap());
      quickKey=discreteQuickKey;
      board.slot=5;
      setScene("quick");
    } else if (screen()==="settings" && board.pull===H && !axis && !hiding && curSettingsKey!==menuKey) {
      setSettingsSnap(buildSettingsSnap());
      menuKey=curSettingsKey;
      board.slot=6;
      setScene("settings");
    } else if (screen()==="home" || active || isMenu()) {
      board.slot=4;
      setScene("idle");
    } else {
      board.slot=3;
      setScene(screen());
    }
    wasQuickOpen=quickReady;
    board.x=Math.round(pageSpring.value);
    board.y=active?Math.round(list.offset()):0;
    if (pendingSlide) {
      pendingSlide=false;
      slideSpring.set(0,0);
    }
  });

  return (
    <View class="w-full h-full overflow-hidden bg-black">
      <View class="absolute top-0 left-0 w-[240] h-[40]">
        <Text class="absolute left-[42] top-[13] text-sm font-bold text-white">{clock()}</Text>
        <View class="absolute right-[42] top-[13] h-[20] flex-row items-center gap-1">
          <Text class="text-sm font-bold text-white">{level()<0?"—":"≈"+level()+"%"}</Text>
          <View class="w-[18] h-[10] rounded-[3px]" style={{borderWidth:1,borderColor:gray}}>
            <View class="absolute left-[1] top-[1] h-[6] rounded-[1px]" style={{width:Math.round(Math.max(0,level())*0.14),bgColor:green}} />
          </View>
        </View>
      </View>
      <Show when={scene()==="home"}>
        <View class="absolute left-0 top-[40] h-[230]" style={{width:HOME_PAGES*W,translateX:-Math.round(renderX())}}>
          <For each={tiles}>{(tile,i)=>
            <View class="absolute w-[109] h-[73] flex-col items-center justify-center gap-1"
              style={{insetL:8+i()%2*115+Math.floor(i()/6)*W,insetT:Math.floor(i()%6/2)*78,
                radius:i()%6>=4?20:14,bgColor:tile.bg}}>
              <Image class="w-[32] h-[32]" src={tile.file}/>
              <Text class="text-base" style={{textColor:white}}>{t(tile.key)}</Text>
            </View>
          }</For>
        </View>
      </Show>
      <Show when={scene()!=="home" && scene()!=="idle"}>
        <View class="absolute left-0 top-0 w-full h-full overflow-hidden bg-black">
          <View class="absolute left-0 w-full h-[34] items-center justify-center" style={{insetT:scene()==="settings"?13:9}}>
            <Text class="absolute left-[30] text-lg text-white">‹</Text>
            <Text class="text-base font-bold text-white">{scene()==="network"?wifi.title():t(scene())}</Text>
            <Image class="absolute right-[27] top-[8] w-[18] h-[18]" src="home.png"/>
          </View>
          <Show when={scene()==="quick"}>
            <View class="absolute left-[8] top-[48] w-[224] h-[78] rounded-[16px] flex-col justify-center px-3 gap-1" style={{bgColor:"#00182b"}}>
              <View class="flex-row justify-between items-center w-full">
                <Text class="text-sm font-bold text-white">{quickSnap().ssid}</Text>
                <Text class="text-xs" style={{textColor:quickSnap().wifiCol}}>{quickSnap().sig}</Text>
              </View>
              <Text class="text-xs text-white">{quickSnap().ipLine}</Text>
              <Text class="text-xs" style={{textColor:gray}}>{quickSnap().gwLine}</Text>
            </View>
            <View class="absolute left-[8] top-[132] w-[109] h-[64] rounded-[16px] flex-col justify-center px-3 gap-1" style={{bgColor:"#101924"}}>
              <Text class="text-sm font-bold" style={{textColor:quickSnap().usbCol}}>{quickSnap().usbHead}</Text>
              <Text class="text-xs" style={{textColor:gray}}>{quickSnap().usbRx}</Text>
              <Text class="text-xs" style={{textColor:gray}}>{quickSnap().usbTx}</Text>
            </View>
            <View class="absolute left-[123] top-[132] w-[109] h-[64] rounded-[16px] flex-col justify-center px-3 gap-1" style={{bgColor:"#101924"}}>
              <Text class="text-sm font-bold text-white">{quickSnap().ramLine}</Text>
              <Text class="text-xs" style={{textColor:blue}}>{quickSnap().psramLine}</Text>
              <Text class="text-xs" style={{textColor:"#50e0e1"}}>{quickSnap().upLine}</Text>
            </View>
            <View class="absolute left-[8] top-[202] w-[224] h-[58] rounded-[16px] flex-col justify-center px-3 gap-1" style={{bgColor:"#001810"}}>
              <View class="flex-row w-full justify-between items-center">
                <Text class="text-base text-white">{t("power")}</Text>
                <Text class="text-sm font-bold" style={{textColor:green}}>{quickSnap().batLine}</Text>
              </View>
              <View class="w-[200] h-[5] rounded-[3px]" style={{bgColor:"#113b31"}}>
                <View class="h-[5] rounded-[3px]" style={{width:Math.max(0,level())*2,bgColor:green}}/>
              </View>
            </View>
          </Show>
          <Show when={scene()==="settings"}>
            <View class="absolute left-[8] w-[224] h-[43] rounded-xl items-center px-3 gap-2" style={{insetT:TOP,bgColor:"#10151c"}}>
              <Image class="w-[21] h-[21]" src="language.png"/>
              <Text class="text-sm font-bold text-white">{settingsSnap().langLbl}</Text>
              <Text class="absolute right-[12] text-sm" style={{textColor:blue}}>{settingsSnap().langVal}</Text>
            </View>
            <View class="absolute left-[8] w-[224] h-[43] rounded-xl items-center px-3 gap-2" style={{insetT:TOP+47,bgColor:"#10151c"}}>
              <Image class="w-[21] h-[21]" src="swipe.png"/>
              <Text class="text-sm font-bold text-white">{settingsSnap().flowLbl}</Text>
              <Text class="absolute right-[12] text-sm" style={{textColor:blue}}>{settingsSnap().flowVal}</Text>
            </View>
            <View class="absolute left-[8] w-[224] h-[43] rounded-xl items-center px-3 gap-2" style={{insetT:TOP+94,bgColor:"#10151c"}}>
              <Image class="w-[21] h-[21]" src="dual.png"/>
              <Text class="text-sm font-bold text-white">{settingsSnap().durLbl}</Text>
              <Text class="absolute right-[12] text-sm" style={{textColor:blue}}>{settingsSnap().durVal}</Text>
            </View>
            <View class="absolute left-[8] w-[224] h-[43] rounded-xl items-center px-3 gap-2" style={{insetT:TOP+141,bgColor:"#10151c"}}>
              <Image class="w-[21] h-[21]" src="channel.png"/>
              <Text class="text-sm font-bold text-white">{settingsSnap().hopLbl}</Text>
              <Text class="absolute right-[12] text-sm" style={{textColor:settingsSnap().hopCol}}>{settingsSnap().hopVal}</Text>
            </View>
            <View class="absolute left-[8] w-[224] h-[43] rounded-xl items-center px-3 gap-2" style={{insetT:TOP+188,bgColor:"#10151c"}}>
              <Image class="w-[21] h-[21]" src="clock.png"/>
              <Text class="text-sm font-bold text-white">{settingsSnap().clkLbl}</Text>
              <Text class="absolute right-[94] text-sm" style={{textColor:"#50e0e1"}}>{settingsSnap().clkVal}</Text>
              <View class="absolute right-[52] w-[38] h-[24] rounded-[6px] items-center justify-center" style={{bgColor:"#182230"}}>
                <Text class="text-sm" style={{textColor:blue}}>+1h</Text>
              </View>
              <View class="absolute right-[10] w-[38] h-[24] rounded-[6px] items-center justify-center" style={{bgColor:"#182230"}}>
                <Text class="text-sm" style={{textColor:blue}}>+1m</Text>
              </View>
            </View>
          </Show>
          <Show when={scene()==="settings" || scene()==="quick"}>
            <View class="absolute left-[98] w-[44] h-[4] rounded-[2px]" style={{insetT:scene()==="settings"?7:276,bgColor:gray}}/>
          </Show>
          <Show when={scene()==="network"}><Network/></Show>
          <Show when={scene()==="clock"}>
            <View class="absolute left-[8] top-[54] w-[224] h-[62] rounded-xl flex-col justify-center px-3" style={{bgColor:"#202833"}}>
              <Text class="text-sm font-bold text-white">XIAO ESP32-C5</Text>
              <View class="flex-row justify-between w-full">
                <Text class="text-sm" style={{textColor:gray}}>{t("clock")}</Text>
                <Text class="text-sm" style={{textColor:"#50e0e1"}}>{clock()}</Text>
              </View>
            </View>
            <View class="absolute left-[8] top-[124] w-[224] h-[49] rounded-xl flex-row items-center justify-between px-3" style={{bgColor:"#10151c"}}>
              <Text class="text-base text-white">{t("language")}</Text>
              <Text class="text-sm font-bold" style={{textColor:blue}}>{t("switchLanguage")}</Text>
            </View>
            <View class="absolute left-[8] top-[181] w-[224] h-[46] rounded-xl flex-row items-center justify-between px-3" style={{bgColor:"#10151c"}}>
              <Text class="text-base text-white">{clock()}</Text>
              <Text class="text-sm" style={{textColor:blue}}>+ 1 h</Text>
              <Text class="text-sm" style={{textColor:blue}}>+ 1 m</Text>
            </View>
            <View class="absolute left-0 top-[240] w-full items-center justify-center">
              <Text class="text-xs" style={{textColor:gray}}>PocketJS · 240 × 296</Text>
            </View>
          </Show>
        </View>
      </Show>
    </View>
  );
}
