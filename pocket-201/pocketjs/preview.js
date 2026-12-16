import { menuCanvas } from "./canvas.js";
import { captions, keys } from "./catalog.ts";

const states=["netOff","joining","online","failed","unavailable"];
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
const name=link=>block("network-name",escape(link.name));
const read=(label,value,color="white")=>block("readout","<span>"+label+'</span><b class="'+color+'">'+(value??"—")+"</b>");
const compact=(label,value)=>block("spread","<small>"+label+"</small><b>"+(value??"—")+"</b>");
const metric=(title,value,color)=>block("metric","<span>"+title+'</span><b class="'+color+'">'+value+"</b>");
const header=title=>block("header",button("back",icon("back"),"")+"<b>"+title+"</b>"+button("home",icon("home"),""));
const frame=(title,body,actions="",view="")=>header(title)+block("scroll "+view,block("stack",body))+(actions?block("actions",actions):"");

export function preview(board,changeLanguage) {
  const canvas=menuCanvas();
  const t=id=>captions[id]?.[board.language]??id;
  let route="", top=0, paths=[], dirty=true, editor=null, language=-1;
  let band="", search="", selected, visibleRows=[];
  let current, history=[], chart=[], grid=[], cell=0;
  let stats, status, events=[], lastMv, lastMinute;
  function event(label) {
    events.unshift({at:time(board.second),label});
    if(events.length>30) events.pop();
  }
  function update() {
    if(status!==board.networkState) {
      status=board.networkState;
      event(states[status]);
      dirty=true;
    }
    const link=status===2?board.link:null;
    if(current!==link) {
      if(!same(current,link)) {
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
      dirty=true;
    }
    if(stats!==board.stats) {
      const next=board.stats;
      if(next && next.usb!==stats?.usb) event(next.usb?"usbOn":"usbOff");
      if(next && next.syncs>(stats?.syncs??0)) event("sync");
      if(!!next?.fix!==!!stats?.fix) event(next?.fix?"fix":"usbFix");
      stats=next;
      if(["device","gps","console","ble"].includes(route)) dirty=true;
    }
    if(lastMv!==board.mv || lastMinute!==board.minute) {
      lastMv=board.mv;
      lastMinute=board.minute;
      if(route==="device") dirty=true;
    }
    if(language!==board.language) {
      language=board.language;
      dirty=true;
    }
  }

  const networkButton=()=>button("network",t("join"));
  const stateLabel=()=>t(status===2 && !current?"noReading":states[status]);
  function wifiToolbar(disabled) {
    const tabs=["","2.4G","5G"].map(v=>'<button '+(disabled?'disabled':'data-do="band:'+v+'" aria-pressed="'+(band===v)+'"')+'>'+(v||t("all"))+"</button>").join("");
    const filter=button("search","","search"+(!disabled && search?" filtered":""),disabled);
    return block("wifi-toolbar",block("tabs",tabs)+filter);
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
    if(route==="wifi") return wifiToolbar(true)+
      block("scroll",block("scan-status","<b>"+title+"</b><span>"+t("scanUnavailable")+"</span>"))+
      block("actions",button("",t("startScan"),"primary",true)+button("network",icon("gear"),"icon"));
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
    if(route==="dual") {
      const last=["2.4G","5G"].map(b=>{
        const item=history.find(v=>v.band===b);
        return panel(read(b,item?t(item===current?"online":"saved"):t("noBand"),item===current?"green":"gray")+
          (item?name(item)+read(t("strength"),db(item)):""));
      });
      return frame(title,last.join("")+note(t("dualInfo")),networkButton(),"dual-view");
    }
    if(route==="lan" || route==="signal" || route==="map") {
      if(!current) return frame(title,panel(read("Wi-Fi",stateLabel()))+note(t("connectFirst")),networkButton());
      if(route==="lan") return frame(title,panel(name(current)+read(t("local"),current.ip,"green")+
        read(t("gateway"),current.gateway)+read(t("mask"),current.mask)),networkButton());
      if(route==="signal") {
        const values=chart.map(p=>p.value).filter(v=>v!=null);
        return frame(title,panel(name(current)+read(t("strength"),db(current),"green")+block("chart","")+
          read(t("samples"),values.length))+(values.length?block("pair",metric(t("low"),Math.min(...values),"orange")+
          metric(t("high"),Math.max(...values),"green")):note(t("noReading"))),button("restart",t("restart")),"chart-box");
      }
      return frame(title,read(t("strength"),db(current),"green")+block("map","")+note(t("gridInfo")),
        button("record",t("record"),"primary",current.rssi==null)+button("clearGrid",t("clear"),"",!grid.length),"map-view");
    }
    if(route==="motion" || route==="capture")
      return frame(title,block("empty",t("inactive"))+panel(note(t(route+"Info"))));
    if(route==="ble") return frame(title,panel(read(t("chip"),"ESP32-C5")+
      read("BLE",stats?t(stats.ble?"supported":"unsupported"):"—","aqua"))+note(t("bleInfo")));
    if(route==="tools") return frame(title,keys.map(key=>row(key==="network" || key==="myWifi"?"wifi":key==="clock"?"wait":key,t(key),["language","network","clock"].includes(key)?key:"go:"+key)).join(""));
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
      block("caption",t("events"))+(events.length?events.map(e=>read(e.at,t(e.label))).join(""):note(t("emptyLog"))),
      button("clearLog",t("clear"),"",!events.length));
    if(route==="device") {
      const memory=bytes=>bytes==null?"—":Math.floor(bytes/1024)+" KiB";
      return frame(title,block("pair",metric(t("batteryEstimate"),board.level<0?"—":"≈"+board.level+"%","green")+
        metric(t("batVoltage"),board.mv<0?"—":(board.mv/1000).toFixed(3)+" V","aqua"))+
        panel(read(t("chip"),"XIAO ESP32-C5")+read(t("uptime"),time(board.second))+
          read("USB",stats?t(stats.usb?"yes":"no"):"—")+read(t("internal"),memory(stats?.internal))+
          read(t("psram"),memory(stats?.psram))+read(t("screen"),"240 × 296")+
          read(t("rev"),stats?Math.floor(stats.revision/100)+"."+stats.revision%100:"—"))+
        row("language",t("switchLanguage"),"language")+row("wait",t("clock"),"clock"));
    }
    return frame(title,block("empty",t("inactive")));
  }

  function go(id) {
    if(route) paths.push({route,top});
    route=id;
    top=0;
    dirty=true;
  }
  function back() {
    dirty=true;
    if(editor) editor=null;
    else if(paths.length) ({route,top}=paths.pop());
    else return "back";
  }
  function dispatch(action) {
    dirty=true;
    if(action==="home" || action==="network" || action==="clock") return action;
    if(action==="back") return back();
    if(action==="reconnect" && route==="detail" && (status===0 || status===3) && selected)
      return {reconnect:selected.name};
    if(action==="language") changeLanguage();
    if(action.startsWith("go:")) go(action.slice(3));
    if(action.startsWith("band:")) { band=action.slice(5); top=0; }
    if(action.startsWith("detail:")) {
      selected=visibleRows[Number(action.slice(7))];
      if(selected) go("detail");
    }
    if(action==="clearHistory") history=current?[current]:[];
    if(action==="clearSearch") { search=""; top=0; }
    if(action==="search") editor={value:search,page:0};
    if(editor && (action==="accept" || action==="type:accept")) {
      search=editor.value;
      editor=null;
      top=0;
    }
    if(editor && action.startsWith("type:")) {
      const ch=action.slice(5);
      if(ch==="shift") editor.page^=1;
      else if(ch==="symbols") editor.page=editor.page<2?2:0;
      else if(ch==="erase") editor.value=editor.value.slice(0,-1);
      else if(ch.length===1 && editor.value.length<32) editor.value+=ch;
    }
    if(action==="restart") chart=[];
    if(action==="clearLog") events=[];
    if(action.startsWith("cell:")) cell=Number(action.slice(5));
    if(action==="record" && current?.rssi!=null && current===board.link && board.networkState===2) grid[cell]=current.rssi;
    if(action==="clearGrid") grid=[];
  }
  return {
    enter(id) {
      paths=[];
      editor=null;
      route="";
      band=search="";
      go(id);
    },
    leave() { route=""; paths=[]; editor=null; },
    tap(x,y) {
      update();
      const hit=canvas.pick(x,y,top);
      if(hit) return dispatch(hit.action);
    },
    back,
    tick(visible,held) {
      update();
      if(!visible || !dirty || (held && !["gps","signal","map","lan","myWifi","detail","dual"].includes(route))) return;
      canvas.layout(view(),{t,editor,series:chart,grid,cell});
      dirty=false;
      return canvas.buffer;
    },
    get id(){return route;},
    get nested(){return !!editor || paths.length>0;},
    get limit(){return canvas.limit;},
    get bottom(){return canvas.bottom;},
    get offset(){return top;},
    set offset(value){top=value;},
    get actions(){return canvas.hits;}
  };
}
