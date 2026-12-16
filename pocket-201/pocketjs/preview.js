const canvas = menuCanvas();
const performance = {now:()=>clock.second*1000};
const toast = {hidden:true};
const sheet = {open:false, top:0, body:""};
let language = clock.language, editor, pending, dummyLength = 0, pointer, zoom = 1;
let dirty = true, until = 0, voltage, box, message = "", top = 0;
function readStore(key, fallback) { return fallback; }
function store() { return true; }
function time() {
  return clock.minute<0 ? "--:--" : pad(Math.floor(clock.minute/60))+":"+pad(clock.minute%60);
}
function voltageText() { return clock.mv<0 ? "—" : (clock.mv/1000).toFixed(2)+" V"; }
function icon(name) { return '<icon class="'+name+'"></icon>'; }
function tileIcon(name) { return icon(name); }
function render(arrive) {
  if (arrive) top = stack.at(-1).top;
  dirty = true;
}
function notify(text) {
  message = text;
  toast.hidden = false;
  until = clock.second+1.6;
  render();
}
function $(name) {
  if (name==="#toast") return toast;
  if (name===".editor") return editor;
  if (name==="#view .scroll") return {get scrollTop(){return top;},set scrollTop(y){top=y;}};
  return {getBoundingClientRect:()=>box, clientWidth:box.width, clientHeight:box.height};
}
function closeSheet() {
  sheet.open = false;
  sheet.body = "";
  editor = pending = null;
  render();
}
function dialog(title, html, actions="") {
  sheet.open = true;
  sheet.top = 0;
  sheet.body = frame(title,html,actions,actionIcon("home","home","home"));
  render();
}
function inputSheet(key,label) {
  editor = {key,label,value:key==="secret"?"":s[key]||"",page:["x","y","motionAddress"].includes(key)?2:0};
  dialog(t(label),"");
}
function press(key) {
  if (key==="accept") return accept();
  if (key==="erase") editor.value=editor.value.slice(0,-1);
  else if (key==="shift") editor.page=editor.page===0?1:0;
  else if (key==="symbols") editor.page=editor.page===2?3:2;
  else if (editor.value.length<64) editor.value+=key;
  render();
}
function manual(text) {
  if (!text) return;
  s.history.push(text);
  if (s.history.length>32) s.history.shift();
  log(text,"sent");
  log(t("demoHelp"),"system");
  render();
}
function download(name) { info("export",note(name)+note(t("demoHelp"))); }
function csv(name, rows) {
  if (rows.length<2) return notify(t("empty"));
  info(name+".csv",note(t("demoHelp"))+rows.slice(0,32).map(row=>note(row.join(" · "))).join(""));
}
function sampleCapture() { info("sample.pcap",note(t("demoFile"))+readout("packets",s.captureData.count)); }
function scale() {}
function dispatch(action, x=0, y=0) {
  if (action.startsWith("type:")) press(action.slice(5));
  else {
    if (action==="home") return "home";
    if (action==="back" && !sheet.open && stack.length<=2) return "back";
    if (stack.length>=16 && action.startsWith("go:")) return notify(t("back"));
    act(action,{clientX:x,clientY:y});
    if (route()==="home") return "home";
  }
  render();
}
function tick(visible, held) {
  if (language!==clock.language) { language=clock.language; render(); }
  pointer = held;
  if (s.job) updateJob();
  if (!visible) return;
  if (!toast.hidden && clock.second>=until) { toast.hidden=true; render(); }
  if (route()==="device" && voltage!==voltageText()) { voltage=voltageText(); render(); }
  if (dirty) {
    const body = sheet.open ? sheet.body : drawView(route());
    canvas.layout(body, {
      editor, t, toast:toast.hidden?"":message, projectMap, sample:exampleMode() && (route()!=="plot" || s.mapZoom===1),
      series:route()==="motion"?s.motionSeries:s.signalSeries, sampleIndex:s.sampleIndex,
      motion:route()==="motion", font:s.font
    });
    if (!sheet.open && route()==="console" && s.auto) top=canvas.limit;
    dirty = false;
    return canvas.buffer;
  }
}
let initialized=false;
return {
  enter(id) {
    language = clock.language;
    if (!initialized) {
      log(t("demo"),"system");
      log("XIAO ESP32-C5 · 240 × 296");
      initialized=true;
    }
    stack=[{id:"home",top:0}];
    top=0;
    toast.hidden=true;
    go(id);
  },
  leave() { home(); },
  tap(x,y) {
    const pos=sheet.open?sheet.top:top;
    const hit=canvas.pick(x,y,pos);
    if (hit) {
      box = {left:hit.x,top:hit.y-296+48-pos,width:hit.w,height:hit.h};
      return dispatch(hit.action,x,y);
    }
  },
  back:()=>dispatch("back"), tick,
  get id(){return route();},
  get nested(){return sheet.open || stack.length>2;},
  get limit(){return canvas.limit;},
  get bottom(){return canvas.bottom;},
  get offset(){return sheet.open?sheet.top:top;},
  set offset(value){if(sheet.open) sheet.top=value; else top=value;},
  get remaining(){return s.job?s.job.duration-s.job.elapsed:0;},
  get task(){return s.job?.page;},
  get actions(){return canvas.hits;}
};
