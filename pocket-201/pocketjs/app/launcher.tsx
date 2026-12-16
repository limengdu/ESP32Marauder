import { createSignal, For, Show } from "solid-js";
import { Image, Text, View } from "@pocketjs/framework/solid/components";
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import { createGesture } from "@pocketjs/framework/gesture";
import { createScroller } from "@pocketjs/framework/kinetics";
import { networkPanel } from "./network.tsx";
import { estimate, pageTarget, panelCommit, panelHandle } from "./controls.ts";
import { preview } from "./preview.js";
import { tiles, words } from "./catalog.ts";

const W = 240, H = 296, TOP = 48;
const white = "#f5f8fc", gray = "#afbdcd", blue = "#51c8ff", green = "#51e2af";
const labels: Record<string,string[]> = words;
const pad = (n:number) => n < 10 ? "0"+n : ""+n;
const board = { mv:-1, second:0, minute:-1, remaining:0, language:1, screen:"home", x:0, y:0, slide:0, route:0, parent:0, pressed:-1, slot:0, paint:null as ArrayBuffer|null,
  pull:0, shortSwipe:1, level:-1, networkAction:0, networkName:"", networkKey:"", networkState:0 };
(globalThis as typeof globalThis & { pocketBoard: typeof board }).pocketBoard = board;

export default function Launcher() {
  const [language,setLanguage] = createSignal(1);
  const t = (id:string)=>labels[id]?.[language()] ?? id;
  const wifi = networkPanel(board,t);
  const Network = wifi.Panel;
  const [shortSwipe,setShortSwipe] = createSignal(true);
  const [screen,setScreen] = createSignal("home");
  const [scene,setScene] = createSignal("idle");
  const [renderX,setRenderX] = createSignal(0);
  const setPressed = (id:number)=>{ board.pressed=id; };
  let prime=0;
  const layer = (id:string)=>id==="home"?0:id==="preview"?1:id==="quick"?3:id==="settings"?4:2;
  const [volts,setVolts] = createSignal("—");
  const [level,setLevel] = createSignal(-1);
  const [clock,setClock] = createSignal("--:--");
  const [taskTime,setTaskTime]=createSignal("");
  const panels=preview({
    get language(){return board.language;}, get mv(){return board.mv;},
    get second(){return board.second;}, get minute(){return board.minute;}
  },toggleLanguage);
  const page = createScroller({ max:()=>W, extent:()=>W, overscroll:18 });
  const pull = createScroller({ max:()=>H, extent:()=>H, overscroll:0 });
  const isMenu = ()=>layer(screen())>=3;
  let startPage=0, hiding=false, blocked=false, tapReady=false, cooldown=0;
  function settle(open:boolean) {
    hiding=!open;
    pull.scrollTo(open?H:0,{durMs:open?155:115});
  }
  function toggleLanguage() {
    board.language=1-language();
    setLanguage(board.language);
    prime=-1;
  }
  const list = createScroller({ max:()=>panels.limit, extent:()=>Math.max(1,panels.bottom-TOP), overscroll:18 });
  const slide = createScroller({ max:()=>W, extent:()=>W, overscroll:0 });
  const routes:string[] = [];
  let closing = false, axis = "", lastMv = -1, lastMinute = -2;

  function open(id:string) {
    routes.push(screen());
    if (id!=="network" && id!=="clock") {
      panels.enter(id);
      id="preview";
      list.scrollTo(0,{immediate:true});
    }
    setScreen(id);
    slide.scrollTo(W,{immediate:true});
    slide.scrollTo(0,{durMs:165});
  }
  function back() {
    if (isMenu()) { settle(false); return; }
    if (!routes.length) return;
    if (screen()==="network") wifi.clear();
    closing = true;
    slide.scrollTo(W,{durMs:150});
  }
  function tileAt(x:number,y:number) {
    const col = x>=120 ? 1 : 0, row = Math.floor((y-40)/78);
    if (row<0 || row>2 || x<8 || x>=232 || Math.abs(120-x)<3 || (y-40)%78>=73) return -1;
    return (page.offset()>120?6:0)+row*2+col;
  }
  function tap(x:number,y:number) {
    if (closing || hiding || blocked || !tapReady) return;
    if (screen()==="home") {
      if (y<TOP-8 && panels.task) {open(panels.task);return;}
      if (y>=270) { page.scrollTo(x<120?0:W); return; }
      const id = tileAt(x,y);
      if (id>=0) open(tiles[id].key);
    } else if (screen()==="preview") {
      const result=panels.tap(x,y);
      if (result==="home") routes.length=1;
      if (result==="home" || result==="back") back();
    } else if (panelHandle(screen(),y,true)) {
      settle(false);
    } else if (y<TOP) {
      if (x<76 && screen()==="network" && wifi.field()) wifi.edit(0);
      else if (x<76) back();
      else if (x>164) { routes.length=1; back(); }
    } else if (screen()==="network") {
      wifi.tap(x,y);
    } else if (isMenu()) {
      if (screen()==="quick") {
        if (x<8 || x>=232) return;
        if (y<104) open("network");
        else if (y>=110 && y<196) {
          if (x<117) toggleLanguage();
          else if (x>=123) open("tools");
        } else if (y>=202 && y<258) open("device");
      } else {
        if ((y-TOP)%54>=49) return;
        const row=Math.floor((y-TOP)/54);
        if (row===0) open("network");
        if (row===1) toggleLanguage();
        if (row===2) {
          board.shortSwipe=shortSwipe()?0:1;
          setShortSwipe(!!board.shortSwipe);
        }
        if (row===3) open("clock");
      }
    } else if (screen()==="clock") {
      if (y>=124 && y<177) {
        toggleLanguage();
      } else if (y>=182 && y<232 && x>=100) {
        const time = Math.max(0,board.minute);
        board.minute = x<167 ? (time+60)%1440 : Math.floor(time/60)*60+(time+1)%60;
      }
    }
  }

  createGesture({
    tapSlop:5, panSlop:5,
    onDown(c) {
      axis = "";
      blocked=closing || hiding || board.second<cooldown || slide.offset()>1;
      tapReady=!isMenu() || pull.offset()>=H-1;
      if (blocked) return;
      if (screen()==="home") setPressed(tileAt(c.x,c.y));
      if (screen()==="preview") list.stop();
    },
    onUp() { setPressed(-1); },
    onTap(c) { tap(c.startX,c.startY); },
    onPanStart(c) {
      setPressed(-1);
      if (closing || hiding || blocked) return;
      if (isMenu()) {
        axis="hide";
      } else if (Math.abs(c.dx)>Math.abs(c.dy)*1.15) {
        if (screen()==="home") {
          axis="page";
          startPage=page.offset()>=W/2?W:0;
          page.beginDrag();
        } else if (c.dx>0) {
          if(screen()==="preview" && panels.nested) axis="nested";
          else { axis="back"; slide.beginDrag(); }
        }
      } else if (screen()==="preview" && c.startY>=TOP) {
        axis="list"; list.beginDrag();
      } else if (screen()==="home") {
        routes.length=0;
        setScreen(c.dy>0?"quick":"settings");
        axis="reveal";
      }
    },
    onPanMove(c) {
      if (axis==="page") page.drag(-c.fdx);
      if (axis==="back") slide.drag(c.fdx);
      if (axis==="list") list.drag(-c.fdy);
      if (axis==="reveal" || axis==="hide") {
        const distance=(screen()==="quick"?1:-1)*c.dy;
        pull.scrollTo(Math.min(H,Math.max(0,axis==="reveal"?distance:H+distance*2)),{immediate:true});
      }
    },
    onPanEnd(c) {
      if (axis==="page") page.scrollTo(pageTarget(startPage,c.dx,c.vx,shortSwipe()),{durMs:160});
      if (axis==="list") list.endDrag(-c.vy);
      if (axis==="reveal" || axis==="hide") {
        const sign=(screen()==="quick"?1:-1)*(axis==="reveal"?1:-1);
        const opening=axis==="reveal";
        const commit=panelCommit(opening,sign*c.dy,sign*c.vy,panelHandle(screen(),c.startY));
        const sideways=!opening && c.dx>=54 && c.dx>Math.abs(c.dy)*1.5;
        settle(opening?commit:!(commit || sideways));
      }
      if (axis==="back" || axis==="nested") {
        if (c.dx>=46 || (c.dx>=20 && c.vx>430)) {
          if (axis==="nested") panels.back();
          else back();
        } else slide.scrollTo(0,{durMs:140});
      }
      axis="";
    },
    onCancel() {
      setPressed(-1);
      if (axis==="page") page.scrollTo(startPage,{durMs:140});
      if (axis==="list") list.endDrag(0);
      if (axis==="back") slide.scrollTo(0);
      if (axis==="reveal" || axis==="hide") settle(axis==="hide");
      axis="";
    },
  });
  onFrame(()=>{
    page.step(); list.step(); slide.step(); pull.step();
    wifi.update();
    setShortSwipe(!!board.shortSwipe);
    if (hiding && pull.offset()<=0.5) {
      hiding=false;
      cooldown=board.second+.075;
      routes.length=0;
      setScreen("home");
    }
    if (closing && slide.offset()>=W-0.5) {
      closing=false;
      if(screen()==="preview") panels.leave();
      setScreen(routes.pop() ?? "home");
      slide.scrollTo(0,{immediate:true});
    }
    if (lastMv!==board.mv) {
      lastMv=board.mv;
      setLevel(estimate(lastMv,level()));
      setVolts(lastMv<0?"—":(lastMv/1000).toFixed(2)+" V");
    }
    if (lastMinute!==board.minute) {
      lastMinute=board.minute;
      setClock(lastMinute<0?"--:--":pad(Math.floor(lastMinute/60))+":"+pad(lastMinute%60));
    }
    if (language()!==board.language) setLanguage(board.language);
    const active=screen()==="preview";
    board.paint=panels.tick(active,!!axis) || null;
    if (active) {
      if (board.paint && !axis) {
        const target=Math.max(0,Math.min(panels.offset,panels.limit));
        if (Math.round(list.offset())!==target) list.scrollTo(target,{immediate:true});
      }
      panels.offset=Math.round(list.offset());
    }
    board.remaining=Math.max(0,panels.remaining);
    const left=board.remaining;
    setTaskTime(panels.task?(left?pad(Math.floor(left/60))+":"+pad(left%60):"·"):"");
    board.level=level();
    board.pull=Math.round(pull.offset());
    board.screen=active?panels.id:screen();
    board.route=layer(screen());
    board.parent=layer(routes[routes.length-1] ?? "home");
    board.slide=Math.round(slide.offset());
    if (prime<0) {
      board.slot=isMenu()?board.route+2:active?4:3;
      setScene(active?"idle":screen());
      prime=0;
    } else if (prime<2) {
      board.slot=prime;
      setScene("home");
      setRenderX(prime++*W);
    } else if (prime<4) {
      board.slot=prime++===2?5:6;
      setScene(board.slot===5?"quick":"settings");
    } else if (isMenu() && board.pull===H && !axis && !hiding) {
      board.slot=board.route+2;
      setScene(screen());
    } else if (screen()==="home" || active || isMenu()) {
      board.slot=4;
      setScene("idle");
    } else {
      board.slot=3;
      setScene(screen());
    }
    board.x=Math.round(page.offset());
    board.y=active?Math.round(list.offset()):0;
  });

  return (
    <View class="w-full h-full overflow-hidden bg-black">
      <View class="absolute top-0 left-0 w-[240] h-[40]">
        <Text class="absolute left-[42] top-[13] text-sm font-bold text-white">{clock()}</Text>
        <Text class="absolute left-[89] top-[15] text-xs" style={{textColor:green}}>{taskTime()}</Text>
        <View class="absolute right-[42] top-[13] h-[20] flex-row items-center gap-1">
          <Text class="text-sm font-bold text-white">{level()<0?"—":"≈"+level()+"%"}</Text>
          <View class="w-[18] h-[10] rounded-[3px]" style={{borderWidth:1,borderColor:gray}}>
            <View class="absolute left-[1] top-[1] h-[6] rounded-[1px]" style={{width:Math.round(Math.max(0,level())*0.14),bgColor:green}} />
          </View>
        </View>
      </View>
      <Show when={scene()==="home"}>
        <View class="absolute left-0 top-[40] w-[480] h-[230]" style={{translateX:-Math.round(renderX())}}>
          <For each={tiles}>{(tile,i)=>
            <View class="absolute w-[109] h-[73] flex-col items-center justify-center gap-1"
              style={{insetL:8+i()%2*115+Math.floor(i()/6)*W,insetT:Math.floor(i()%6/2)*78,
                radius:i()%6>=4?20:14,bgColor:tile.bg}}>
              <Image class="w-[32] h-[32]" src={tile.file}/>
              <Text class="text-base text-white">{t(tile.key)}</Text>
            </View>
          }</For>
        </View>
        <For each={[0,1]}>{i=>
          <View class="absolute top-[282] h-[4] rounded-[2px]" style={{insetL:108+i*15,
            width:(renderX()>=120?1:0)===i?10:5,bgColor:(renderX()>=120?1:0)===i?white:gray}}/>
        }</For>
      </Show>
      <Show when={scene()!=="home" && scene()!=="idle"}>
        <View class="absolute left-0 top-0 w-full h-full overflow-hidden bg-black">
          <View class="absolute left-0 w-full h-[34] items-center justify-center" style={{insetT:scene()==="settings"?13:9}}>
            <Text class="absolute left-[30] text-lg text-white">‹</Text>
            <Text class="text-base font-bold text-white">{scene()==="network"?wifi.title():t(scene())}</Text>
            <Image class="absolute right-[27] top-[8] w-[18] h-[18]" src="home.png"/>
          </View>
          <Show when={scene()==="quick"}>
            <View class="absolute left-[8] top-[48] w-[224] h-[56] rounded-[16px] items-center px-3 gap-3" style={{bgColor:"#00182b"}}>
              <Image class="w-[30] h-[30]" src="wifi.png"/>
              <View class="flex-col">
                <Text class="text-base font-bold text-white">Wi-Fi</Text>
                <Text class="text-sm" style={{textColor:blue}}>{wifi.summary()}</Text>
              </View>
            </View>
            <View class="absolute left-[8] top-[110] w-[109] h-[86] rounded-[16px] flex-col items-center justify-center gap-1" style={{bgColor:"#130c25"}}>
              <Image class="w-[30] h-[30]" src="language.png"/>
              <Text class="text-base text-white">{t("switchLanguage")}</Text>
            </View>
            <View class="absolute left-[123] top-[110] w-[109] h-[86] rounded-[16px] flex-col items-center justify-center gap-1" style={{bgColor:"#10151c"}}>
              <Image class="w-[30] h-[30]" src="tools.png"/>
              <Text class="text-base text-white">{t("tools")}</Text>
            </View>
            <View class="absolute left-[8] top-[202] w-[224] h-[56] rounded-[16px] flex-col justify-center px-3 gap-1" style={{bgColor:"#001810"}}>
              <View class="w-full justify-between items-center">
                <Text class="text-base text-white">{t("power")}</Text>
                <Text class="text-base font-bold" style={{textColor:green}}>{level()<0?"—":level()+"%"}</Text>
              </View>
              <View class="w-[200] h-[5] rounded-[3px]" style={{bgColor:"#113b31"}}>
                <View class="h-[5] rounded-[3px]" style={{width:Math.max(0,level())*2,bgColor:green}}/>
              </View>
            </View>
          </Show>
          <Show when={scene()==="settings"}>
            <For each={["network","language","flow","clock"]}>{(key,i)=>
              <View class="absolute left-[8] w-[224] h-[49] rounded-xl items-center px-3 gap-2" style={{insetT:TOP+i()*54,bgColor:"#10151c"}}>
                <Image class="w-[23] h-[23]" src={["wifi.png","language.png","swipe.png","clock.png"][i()]}/>
                <Text class="text-sm font-bold text-white">{t(key)}</Text>
                <Text class="absolute right-[12] text-sm" style={{textColor:blue}}>{i()===0?"›":i()===1?t("switchLanguage"):i()===2?t(shortSwipe()?"short":"normal"):clock()}</Text>
              </View>
            }</For>
          </Show>
          <Show when={scene()==="settings" || scene()==="quick"}>
            <View class="absolute left-[98] w-[44] h-[4] rounded-[2px]" style={{insetT:scene()==="settings"?7:276,bgColor:gray}}/>
          </Show>
          <Show when={scene()==="network"}><Network/></Show>
          <Show when={scene()==="clock"}>
            <View class="absolute left-[8] top-[54] w-[224] h-[62] rounded-xl flex-col justify-center px-3" style={{bgColor:"#202833"}}>
              <Text class="text-sm font-bold text-white">XIAO ESP32-C5</Text>
              <View class="flex-row justify-between w-full">
                <Text class="text-sm" style={{textColor:gray}}>{t("batVoltage")}</Text>
                <Text class="text-sm" style={{textColor:"#50e0e1"}}>{volts()}</Text>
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
