import { createSignal, For, Show } from "solid-js";
import { Image, Text, View } from "@pocketjs/framework/solid/components";
import { getOps } from "@pocketjs/framework/host";
import { keymap } from "./catalog.ts";

type NetworkPort = {
  second:number, networkState:number, networkAction:number, networkName:string, networkKey:string, savedSsids?:string[]
};

export function networkPanel(board:NetworkPort, t:(id:string)=>string) {
  const [state,setState] = createSignal(0);
  const [name,setName] = createSignal("");
  const [password,setPassword] = createSignal("");
  const [field,select] = createSignal(0);
  const [layout,setLayout] = createSignal(0);
  const [invalid,setInvalid] = createSignal(false);
  const active = ()=>state()===1 || state()===2;
  const hasSavedKey = ()=>!active() && !password() && !!name() && !!board.savedSsids?.includes(name());
  const status = ()=>t(invalid()?"badKey":["netOff","joining","online","failed","unavailable"][state()]);
  const [offset,setOffset] = createSignal(0);
  let previous="", start=0, overflow=0, seededSaved=false;
  function update(visible:boolean) {
    setState(board.networkState);
    if(!seededSaved && !name() && board.savedSsids?.length) {
      setName(board.savedSsids[0]);
      seededSaved=true;
    }
    if(!visible || field()) {
      previous="";
      setOffset(0);
      return;
    }
    if(previous!==name()) {
      previous=name();
      start=board.second;
      overflow=Math.max(0,Math.ceil(getOps().measureText(previous,2))-178);
    }
    if(!previous || !overflow) { setOffset(0); return; }
    const half=1+overflow/25;
    const phase=(board.second-start)%(2*half);
    const shift=Math.max(0,Math.round((phase%half-1)*25));
    setOffset(phase<half?shift:overflow-shift);
  }
  function inputTail() {
    let text=name();
    while(text && getOps().measureText(text,1)>140) text=text.slice(1);
    return text;
  }
  const masked = ()=>"*".repeat(Math.min(password().length,12));
  function edit(id:number) {
    setInvalid(false);
    select(id);
    setLayout(0);
  }
  function reconnect(previousName:string) {
    if (!previousName || (board.networkState!==0 && board.networkState!==3)) return false;
    setName(previousName);
    setPassword("");
    edit(2);
    return true;
  }
  function preset(previousName:string) {
    if (!previousName) return;
    setName(previousName);
    setPassword("");
    edit(0);
  }
  function clear() {
    edit(0);
    setPassword("");
  }
  function tap(x:number,y:number) {
    if (field()) {
      if (y<96) {
        if (x>=162) edit(field()===1?2:0);
        return;
      }
      if (y>=268) return;
      const row = Math.floor((y-96)/43);
      if (row===3 && x<105) {
        setLayout(x<56?layout()^1:layout()<2?2:0);
        return;
      }
      const text = field()===1?name():password();
      const next = row===3 && x>=184 ? text.slice(0,-1) :
        text+(row===3?" ":keymap[layout()][row][Math.floor(x/24)]);
      if (field()===1) setName(next.slice(0,32));
      else setPassword(next.slice(0,63));
    } else if (y>=92 && y<191 && !active()) {
      edit(y<142?1:2);
    } else if (y>=201 && y<256) {
      if (active()) {
        board.networkAction=2;
      } else if (!name()) {
        edit(1);
      } else if (hasSavedKey()) {
        board.networkName=name();
        board.networkAction=3;
      } else if (password().length<8) {
        setInvalid(true);
      } else {
        board.networkName=name();
        board.networkKey=password();
        board.networkAction=1;
        setPassword("");
      }
    }
  }
  function Panel() {
    return (
      <View class="absolute left-0 top-0 w-full h-full">
        <Show when={!field()}>
          <View class="absolute left-0 top-[51] w-full h-[32] items-center justify-center">
            <Text class="text-sm font-bold" style={{textColor:state()===2?"#51e2af":invalid()||state()>=3?"#ffb455":"#afbdcd"}}>{status()}</Text>
          </View>
          <View class="absolute left-[8] top-[92] w-[224] h-[45] rounded-xl items-center px-3 justify-between" style={{bgColor:"#10151c"}}>
            <View class="relative w-[178] h-[26] overflow-hidden items-center">
              <Text class="absolute left-0 w-[640] text-base text-white" style={{translateX:-offset()}}>{name()||t("networkName")}</Text>
            </View>
            <Text class="text-lg" style={{textColor:"#51c8ff"}}>{active()?"":"›"}</Text>
          </View>
          <View class="absolute left-[8] top-[143] w-[224] h-[45] rounded-xl items-center px-3 justify-between" style={{bgColor:"#10151c"}}>
            <Text class="text-base text-white">{active() || hasSavedKey()?"********":password()?masked():t("password")}</Text>
            <Text class="text-lg" style={{textColor:"#51c8ff"}}>{active()?"":"›"}</Text>
          </View>
          <View class="absolute left-[16] top-[202] w-[208] h-[49] rounded-xl items-center justify-center" style={{bgColor:active()?"#ff849a":"#51c8ff"}}>
            <Text class="text-base font-bold text-black">{t(state()===2?"disconnect":state()===1?"cancel":"connect")}</Text>
          </View>
        </Show>
        <Show when={!!field()}>
          <View class="absolute left-[6] top-[48] w-[228] h-[44] items-center justify-between rounded-xl px-2" style={{bgColor:"#10151c"}}>
            <Text class="text-sm text-white">{field()===1?inputTail()+"|":masked()+"|"}</Text>
            <Text class="text-sm font-bold" style={{textColor:"#51c8ff"}}>{field()===1?t("next"):t("done")}</Text>
          </View>
          <Image class="absolute left-0 top-[96] w-[256] h-[128]" src={["keys0.png","keys1.png","keys2.png","keys3.png"][layout()]}/>
          <For each={[4,56,105,184]}>{(left,i)=>
            <View class="absolute top-[227] h-[39] rounded-md items-center justify-center"
              style={{insetL:left+1,width:[50,47,77,50][i()],bgColor:i()===2?"#171f29":"#002339"}}>
              <Text class="text-sm font-bold" style={{textColor:i()===2?"#f5f8fc":"#51c8ff"}}>
                {i()===0?["ABC","abc","#+=","123"][layout()]:i()===1?(layout()<2?"123":"abc"):t(i()===2?"space":"delete")}
              </Text>
            </View>
          }</For>
        </Show>
      </View>
    );
  }
  return { Panel, tap, field, clear, edit, preset, status, active, reconnect,
    summary: ()=>t(["netOff","joining","online","failed","unavailable"][state()]),
    title: ()=>t(["network","networkName","password"][field()]),
    update };
}
