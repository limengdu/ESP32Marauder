import { createSignal, For, Show } from "solid-js";
import { Image, Text, View } from "@pocketjs/framework/solid/components";
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import { createGesture } from "@pocketjs/framework/gesture";
import { createScroller } from "@pocketjs/framework/kinetics";
import { tiles, keys, words, curve } from "./catalog.ts";

const W = 240, TOP = 48, ROW = 45, LIST = 222;
const white = "#f5f8fc", gray = "#afbdcd", blue = "#51c8ff", green = "#51e2af";
const labels: Record<string,string[]> = words;
const pad = (n:number) => n < 10 ? "0"+n : ""+n;
const board = { mv:-1, second:0, minute:-1, remaining:0, language:1, screen:"home", x:0, y:0, slide:0, route:0, parent:0, pressed:-1, slot:0, offset:0 };
(globalThis as typeof globalThis & { pocketBoard: typeof board }).pocketBoard = board;

function estimate(mv:number, previous:number) {
  if (mv < 0) return -1;
  if (mv <= curve[0]) return 0;
  const i = curve.findIndex(v=>v>=mv);
  if (i < 0) return 100;
  const low = curve[i-1];
  const value = 10*(i-1+(mv-low)/(curve[i]-low));
  return Math.abs(value-previous)<0.8 ? previous : Math.round(value);
}

export default function Launcher() {
  const [language,setLanguage] = createSignal(1);
  const t = (id:string)=>labels[id]?.[language()] ?? id;
  const [screen,setScreen] = createSignal("home");
  const [scene,setScene] = createSignal("idle");
  const [renderX,setRenderX] = createSignal(0);
  const [renderY,setRenderY] = createSignal(0);
  const setPressed = (id:number)=>{ board.pressed=id; };
  let prime=0;
  const listOffsets = [0, LIST, LIST*2, keys.length*ROW-LIST];
  const layer = (id:string)=>id==="home"?0:id==="tools"?1:2;
  const [volts,setVolts] = createSignal("—");
  const [level,setLevel] = createSignal(-1);
  const [clock,setClock] = createSignal("--:--");
  const [remaining,setRemaining] = createSignal(0);
  const [timerKey,setTimerKey] = createSignal("");
  const current = ()=>tiles.find(item=>item.key===scene()) ?? tiles[5];
  const page = createScroller({ max:()=>W, extent:()=>W, overscroll:18, decay:"fast",
    snap:pos=>pos>W/2?W:0 });
  const list = createScroller({ max:()=>keys.length*ROW-LIST, extent:()=>LIST, overscroll:42 });
  const slide = createScroller({ max:()=>W, extent:()=>W, overscroll:0 });
  const routes:string[] = [];
  let closing = false, axis = "", deadline = 0, lastMv = -1, lastMinute = -2;

  function open(id:string) {
    routes.push(screen());
    if (id==="tools") list.scrollTo(0,{immediate:true});
    setScreen(id);
    slide.scrollTo(W,{immediate:true});
    slide.scrollTo(0,{durMs:165});
  }
  function back() {
    if (!routes.length) return;
    closing = true;
    slide.scrollTo(W,{durMs:150});
  }
  function tileAt(x:number,y:number) {
    const col = x>=120 ? 1 : 0, row = Math.floor((y-40)/78);
    if (row<0 || row>2 || x<8 || x>=232 || Math.abs(120-x)<3 || (y-40)%78>=73) return -1;
    return (page.offset()>120?6:0)+row*2+col;
  }
  function tap(x:number,y:number) {
    if (closing) return;
    if (screen()==="home") {
      if (y>=270) { page.scrollTo(x<120?0:W); return; }
      const id = tileAt(x,y);
      if (id>=0) open(tiles[id].key);
    } else if (y<TOP) {
      if (x<76) back();
      else if (x>164) { routes.length=1; back(); }
    } else if (screen()==="tools") {
      const key = keys[Math.floor((y-TOP+list.offset())/ROW)];
      if (key && y<TOP+LIST) open(key);
    } else if (screen()==="device") {
      if (y>=124 && y<177) {
        board.language = 1-language();
        setLanguage(board.language);
        prime=-1;
      } else if (y>=182 && y<232 && x>=100) {
        const time = Math.max(0,board.minute);
        board.minute = x<167 ? (time+60)%1440 : Math.floor(time/60)*60+(time+1)%60;
      }
    } else if (y>=184 && y<243) {
      if (timerKey()===screen() && remaining()) {
        deadline = 0;
        setRemaining(0);
      } else {
        setTimerKey(screen());
        deadline = board.second+30;
        setRemaining(30);
      }
    }
  }

  createGesture({
    tapSlop:8, panSlop:8,
    onDown(c) {
      axis = "";
      if (screen()==="home") setPressed(tileAt(c.x,c.y));
      if (screen()==="tools") list.stop();
    },
    onUp() { setPressed(-1); },
    onTap(c) { tap(c.startX,c.startY); },
    onPanStart(c) {
      setPressed(-1);
      if (closing) return;
      if (Math.abs(c.dx)>Math.abs(c.dy)) {
        if (screen()==="home") { axis="page"; page.beginDrag(); }
        else if (c.dx>0) { axis="back"; slide.beginDrag(); }
      } else if (screen()==="tools" && c.startY>=TOP) {
        axis="list"; list.beginDrag();
      }
    },
    onPanMove(c) {
      if (axis==="page") page.drag(-c.fdx);
      if (axis==="back") slide.drag(c.fdx);
      if (axis==="list") list.drag(-c.fdy);
    },
    onPanEnd(c) {
      if (axis==="page") page.endDrag(-c.vx);
      if (axis==="list") list.endDrag(-c.vy);
      if (axis==="back") {
        if (c.dx>65 || c.vx>450) back();
        else slide.scrollTo(0,{durMs:140});
      }
      axis="";
    },
    onCancel() {
      setPressed(-1);
      if (axis==="page") page.endDrag(0);
      if (axis==="list") list.endDrag(0);
      if (axis==="back") slide.scrollTo(0);
      axis="";
    },
  });
  onFrame(()=>{
    page.step(); list.step(); slide.step();
    if (closing && slide.offset()>=W-0.5) {
      closing=false;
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
    if (deadline) {
      const seconds = Math.max(0,Math.ceil(deadline-board.second));
      setRemaining(seconds);
      if (!seconds) deadline=0;
    }
    board.remaining=remaining();
    board.screen=screen();
    board.route=layer(screen());
    board.parent=layer(routes[routes.length-1] ?? "home");
    board.slide=Math.round(slide.offset());
    // The display driver reuses both pages and four list strips during motion.
    if (prime<0) {
      board.slot=3;
      setScene(screen());
      prime=0;
    } else if (prime<2) {
      board.slot=prime;
      setScene("home");
      setRenderX(prime++*W);
    } else if (prime<2+listOffsets.length) {
      board.slot=2;
      board.offset=listOffsets[prime++-2];
      setScene("tools");
      setRenderY(board.offset);
    } else if (screen()==="home" || screen()==="tools") {
      board.slot=4;
      setScene("idle");
    } else {
      board.slot=3;
      setScene(screen());
    }
    board.x=Math.round(page.offset());
    board.y=Math.round(list.offset());
  });

  return (
    <View class="w-full h-full overflow-hidden bg-black">
      <View class="absolute top-0 left-0 w-[240] h-[40]">
        <Text class="absolute left-[42] top-[16] text-xs font-bold text-white">{clock()}</Text>
        <View class="absolute right-[42] top-[15] h-[17] flex-row items-center gap-1">
          <Text class="text-xs font-bold text-white">{level()<0?"—":"≈"+level()+"%"}</Text>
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
              <Text class="text-sm text-white">{t(tile.key)}</Text>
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
          <View class="absolute left-0 top-[9] w-full h-[34] items-center justify-center">
            <Text class="absolute left-[30] text-lg text-white">‹</Text>
            <Text class="text-sm font-bold text-white">{t(scene())}</Text>
            <Image class="absolute right-[27] top-[8] w-[18] h-[18]" src="home.png"/>
          </View>
          <Show when={scene()==="tools"}>
            <View class="absolute left-[8] top-[48] w-[224] h-[222] overflow-hidden">
              <View class="absolute top-0 left-0 w-full" style={{height:ROW*keys.length,translateY:-Math.round(renderY())}}>
                <For each={keys}>{(key,i)=>
                  <View class="absolute left-0 w-full h-[41] flex-row items-center rounded-xl" style={{insetT:i()*ROW,bgColor:"#10151c"}}>
                    <Text class="absolute left-[14] text-sm text-white">{t(key)}</Text>
                    <Text class="absolute right-[12] text-lg" style={{textColor:gray}}>›</Text>
                  </View>
                }</For>
              </View>
            </View>
          </Show>
          <Show when={scene()==="device"}>
            <View class="absolute left-[8] top-[54] w-[224] h-[62] rounded-xl flex-col justify-center px-3" style={{bgColor:"#202833"}}>
              <Text class="text-sm font-bold text-white">XIAO ESP32-C5</Text>
              <View class="flex-row justify-between w-full">
                <Text class="text-xs" style={{textColor:gray}}>{t("batVoltage")}</Text>
                <Text class="text-sm" style={{textColor:"#50e0e1"}}>{volts()}</Text>
              </View>
            </View>
            <View class="absolute left-[8] top-[124] w-[224] h-[49] rounded-xl flex-row items-center justify-between px-3" style={{bgColor:"#10151c"}}>
              <Text class="text-sm text-white">{t("language")}</Text>
              <Text class="text-sm font-bold" style={{textColor:blue}}>{t("switchLanguage")}</Text>
            </View>
            <View class="absolute left-[8] top-[181] w-[224] h-[46] rounded-xl flex-row items-center justify-between px-3" style={{bgColor:"#10151c"}}>
              <Text class="text-sm text-white">{clock()}</Text>
              <Text class="text-sm" style={{textColor:blue}}>+ 1 h</Text>
              <Text class="text-sm" style={{textColor:blue}}>+ 1 m</Text>
            </View>
            <View class="absolute left-0 top-[240] w-full items-center justify-center">
              <Text class="text-xs" style={{textColor:gray}}>PocketJS · 240 × 296</Text>
            </View>
          </Show>
          <Show when={scene()!=="device" && scene()!=="tools"}>
            <View class="absolute left-[10] top-[58] w-[220] h-[112] rounded-[16px] flex-col items-center justify-center gap-2" style={{bgColor:current().bg}}>
              <Image class="w-[32] h-[32]" src={current().file}/>
              <Text class="text-sm text-white">{t("prototype")}</Text>
            </View>
            <View class="absolute left-[20] top-[188] w-[200] h-[48] rounded-xl items-center justify-center" style={{bgColor:blue}}>
              <Text class="text-sm font-bold text-black">{timerKey()===scene() && remaining()?t("stop")+"  00:"+pad(remaining()):t("timer")}</Text>
            </View>
            <View class="absolute left-0 top-[250] w-full items-center justify-center">
              <Text class="text-xs" style={{textColor:gray}}>{t("return")}</Text>
            </View>
          </Show>
        </View>
      </Show>
    </View>
  );
}
