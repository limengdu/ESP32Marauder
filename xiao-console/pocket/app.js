let dummyLength = 0, pointer = null, zoom = 1, fitZoom = true, toastTimer;
let pending, editor, shift = false, symbols = false;
const params = new URLSearchParams(location.search);
window.addEventListener('pocket-voltage',event=>{
  const before = voltageText(), previous = batteryPercent;
  batteryMv = Number.isInteger(event.detail) ? event.detail : null;
  batteryPercent = estimateCharge(batteryMv,previous);
  const indicator = view.querySelector('.battery');
  if (indicator && previous !== batteryPercent) indicator.innerHTML = chargeIndicator();
  const text = voltageText();
  if (before !== text) view.querySelectorAll('[data-voltage]').forEach(node=>node.textContent=text);
});
function notify(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.hidden = true, 1700);
}
function scale(next) {
  const native = params.has('screen') || (innerWidth<=280 && innerHeight<=350);
  document.body.classList.toggle('native',native);
  const max = Math.min(2.5,Math.floor((innerWidth-28)/276*20)/20);
  if (next !== undefined) fitZoom = next === 'fit';
  const desired = fitZoom ? Math.min(2, Math.floor((innerHeight-276)/352*20)/20) : Number(next || zoom);
  zoom = native ? 1 : Math.min(max, Math.max(.75, desired));
  document.documentElement.style.setProperty('--zoom',zoom);
  $('.dock').innerHTML = actionIcon('back','back','back','',route()==='home'&&!sheet.open) + actionIcon('home','home','home') +
    '<i></i>'+actionIcon('less','minus','less','',zoom<=.75)+
    `<button class="scale" data-do="actual" title="${t('actual')}">${Math.round(zoom*100)}%</button>` +
    actionIcon('more','plus','more','',zoom>=max)+'<i></i>'+actionIcon('fit','fit','fit');
}
function chromeLabels() {
  document.documentElement.lang = language ? 'zh-CN' : 'en';
  document.title = 'XIAO ESP32-C5 · ' + t('preview');
  document.querySelectorAll('[data-label]').forEach(el=>el.textContent=t(el.dataset.label));
  $('#language').innerHTML = icon('language',17)+(language?'EN':labels.languageName[1]);
  $('#reset').innerHTML = icon('reset',16)+'<span>'+t('reset')+'</span>';
  $('#reset').setAttribute('aria-label',t('reset'));
  $('.side').setAttribute('aria-label',t('home'));
  $('#dimensions').innerHTML = icon('screen',16)+'2.01″ &nbsp;·&nbsp; 240 × 296 px';
  $('#guide').innerHTML = icon('swipe',18)+t('guide');
  scale();
}
function render(arrive = false) {
  const current = stack.at(-1);
  if (!arrive) current.top = $('#view .scroll')?.scrollTop || 0;
  const focus = view.contains(document.activeElement) ? document.activeElement.dataset.do : null;
  view.innerHTML = drawView(current.id);
  const scroll = $('#view .scroll');
  if (scroll) scroll.scrollTop = route()==='console' && s.auto ? scroll.scrollHeight : current.top;
  if (arrive) {
    view.classList.remove('arrive');
    void view.offsetWidth;
    view.classList.add('arrive');
    scale();
  } else if (focus) {
    [...view.querySelectorAll('button')].find(b => b.dataset.do===focus)?.focus({preventScroll:true});
  }
  plotMap();
  addScrollMark(view);
}
function addScrollMark(container) {
  const scroll=container.querySelector('.scroll');
  if (!scroll || scroll.scrollHeight<=scroll.clientHeight+2) return;
  const mark=document.createElement('i');
  mark.className='scroll-mark';
  const track = Math.min(scroll.clientHeight, 242 - scroll.offsetTop);
  const range = scroll.scrollHeight - scroll.clientHeight;
  const size = Math.max(16,track * scroll.clientHeight / scroll.scrollHeight);
  mark.style.height=size+'px';
  mark.style.top=scroll.offsetTop+'px';
  function sync() {
    const y=(track-size)*scroll.scrollTop/range;
    mark.style.transform='translateY('+y+'px)';
  }
  container.append(mark);
  scroll.addEventListener('scroll',sync,{passive:true});
  sync();
}
function closeSheet() {
  if (sheet.open) sheet.close();
  sheet.replaceChildren();
  editor = null;
  pending = null;
  view.inert = false;
  scale();
}
function back() {
  if (sheet.open) return closeSheet();
  if (stack.length>1) {
    const id = stack.pop().id;
    if (id==='channelSet'||id==='channelHop') restoreRadio();
    dummyLength = 0;
    render(true);
  }
}
function home() {
  closeSheet();
  restoreRadio();
  dummyLength=0;
  if (route()==='home') s.page=0;
  stack=[{id:'home',top:0}];
  render(true);
}
let radioOriginal;
function restoreRadio() {
  if (radioOriginal) Object.assign(s,radioOriginal);
  radioOriginal = null;
}
function go(id) {
  if (id==='stopTask') return stopTask();
  if (id==='resync') {
    s.linked=true; log(t('connected')); render(); return notify(t('connected'));
  }
  if (id==='wifiResults') { refreshWifi(); s.search=''; s.band='all'; id='wifi'; }
  if (id==='deviceInfo') id='device';
  if (id==='mapSetup' && exampleMode()) setOption('mapMode','survey');
  if (id==='plot') s.mapZoom=1;
  if (id==='channelSet'||id==='channelHop') {
    if (busy()) return;
    radioOriginal = {channel:s.channel,hop:s.hop};
  }
  stack.at(-1).top=$('#view .scroll')?.scrollTop || 0;
  if (route()!==id) stack.push({id,top:0});
  render(true);
}
function dialog(title, html, actions = '') {
  view.inert = true;
  sheet.innerHTML = heading(title,actionIcon('home','home','home'))+`<div class="scroll">${html}</div>`+foot(actions);
  if (!sheet.open) sheet.show();
  sheet.setAttribute('aria-label',title);
  addScrollMark(sheet);
  scale();
}
function confirmAction(key, fn) {
  pending = fn;
  dialog(t('confirm'),note(t(key)),btn('back','cancel')+btn('confirm','ok','danger'));
}
function info(title, html) {
  dialog(t(title),html,btn('back','ok','primary'));
}
function choose(key) {
  if ((key==='speed' || key==='gpsState' || key==='hop' || key==='channel' || key==='duration' ||
    (key==='target' && (active('capture')||active('signalFindWifi')))) && busy()) return;
  const items = choices(key).map(([id,label]) => row('set:'+key+':'+id,label,'',id===currentValue(key)?'✓':''));
  dialog(t(fieldLabels[key]),items.join('')||empty());
  const current = [...sheet.querySelectorAll('.row')].find(b=>b.querySelector('b'));
  if (current) sheet.querySelector('.scroll').scrollTop = Math.max(0,current.offsetTop-114);
}
function setOption(key, value) {
  if (sheet.open) closeSheet();
  if (key==='mapMode' && value==='example' && active('listen')) stopTask();
  if (key==='duration') s.durations[durationId()] = value;
  else s[key]=value;

  if (key==='motionMode' && value==='selftest' && ['current','join'].includes(s.motionTarget)) s.motionTarget='0';
  if (key==='joinTarget') s.joinName='';
  if (key==='radio') s.mapTarget='0';
  if (key==='position') setPosition(value==='geo'?{x:113.93,y:22.55}:{x:0,y:0});
  if (['mapMode','radio','mapTarget','position'].includes(key)) {
    s.marker=exampleMode()?5:historyPoints().length-1;
    if (!exampleMode() && s.marker>=0) setPosition(historyPoints()[s.marker]);
  }
  render();
}
function inputSheet(key,label) {
  editor={key,label};
  symbols=['x','y','motionAddress'].includes(key);
  shift=false;
  const value = key==='secret'?'':s[key];
  sheet.innerHTML = heading(t(label),actionIcon('accept','check','ok'))+
    `<input class="editor" type="${key==='secret'?'password':'text'}" aria-label="${t(label)}" autocomplete="off" inputmode="none" spellcheck="false" maxlength="${key==='command'?120:64}"><div class="keyboard"></div>`;
  view.inert=true;
  if (!sheet.open) sheet.show();
  sheet.setAttribute('aria-label',t(label));
  keys();
  const input=$('.editor');
  input.value=value || '';
  input.focus({preventScroll:true});
  input.select();
  scale();
}
function keys() {
  const key = (name, text, cls='')=>`<button class="${cls}" data-key="${esc(name)}">${text}</button>`;
  const rows = symbols ? ['1234567890','-/:;()$&@','.,?!#_+'] : ['qwertyuiop','asdfghjkl','zxcvbnm'];
  const html = rows.map((letters,i)=>{
    const buttons = [...(shift ? letters.toUpperCase() : letters)].map(c=>key(c,esc(c))).join('');
    return '<div>'+(i===2?key('shift',symbols?'ABC':icon('up'), 'wide'):'')+buttons+
      (i===2?key('erase',icon('erase'),'wide'):'')+'</div>';
  });
  $('.keyboard').innerHTML=html.join('')+'<div>'+key('symbols',symbols?'ABC':'123','wide')+
    key(' ',t('space'),'space')+key('accept',t(editor.key==='command'?'send':'ok'),'wide enter')+'</div>';
}
function press(key) {
  const input=$('.editor');
  if (!input) return;
  if (key==='accept') return accept();
  if (key==='shift') { if (symbols) symbols=false; else shift=!shift; return keys(); }
  if (key==='symbols') { symbols=!symbols; return keys(); }
  let start=input.selectionStart;
  if (key==='erase' && start===input.selectionEnd) start=Math.max(0,start-1);
  if (input.value.length < input.maxLength || key==='erase' || input.selectionEnd>start)
    input.setRangeText(key==='erase'?'':key,start,input.selectionEnd,'end');
  input.focus({preventScroll:true});
}
function accept() {
  if (!editor) return;
  const {key}=editor, text=$('.editor').value.trim();
  if (['x','y'].includes(key)) {
    if (!validCoordinate(key,text)) return notify(t('invalid'));
    s.marker=-1;
  }
  if (key==='secret') dummyLength=text.length;
  else if (key!=='command') s[key]=text;
  closeSheet();
  if (key==='command') return manual(text);
  render();
  if (key==='search') $('#view .scroll').scrollTop=0;
}
function refreshWifi() {
  if (needLink() || busy()) return;
  s.tick++;
  log(t('wifiResults') + ' · ' + s.wifi);
  render();notify(t('readDone'));
}
function selectTarget(index) {
  if (busy() || needLink()) return;
  if (s.selected.includes(index)) s.selected=s.selected.filter(i=>i!==index);
  else s.selected.push(index);
  log(t('picked')+' · '+s.selected.length);
  render();notify(t(s.selected.includes(index)?'picked':'unpick'));
}
function join(saved) {
  if (needLink()||busy()) return;
  if (!s.consent) return notify(t('needConsent'));
  const name=saved?s.savedWifi[s.savedIndex]:s.joinName.trim()||networks()[s.joinTarget]?.name;
  if (!name || new TextEncoder().encode(name).length>32) return notify(t('invalid'));
  s.wifiName=name;
  s.savedWifi=[name,...s.savedWifi.filter(n=>n!==name)].slice(0,5);
  s.savedIndex='0';
  s.hosts=[];
  log(t('connected')+' · '+name);
  back();notify(t('connected'));
}
function calibrate() {
  if (!active('motionStart')) return notify(t('noTask'));
  s.job.calibration=s.job.elapsed;
  s.timeline.length=0;
  s.motionStatus='calibrating';
  log(t('calibrating'));
  render();notify(t('calibrating'));
}
function manual(command) {
  if (!command || needLink()) return;
  const args = {
    wifiInfo:'target',wifiSelect:'target',channelSet:'channel',channelHop:'hop',signalFindWifi:'target',
    detectBluetooth:'bleType',gpsRead:'gpsField',motionStart:'motionTarget',
  };
  const valid = Object.entries(aliases).find(([id,prefix])=>{
    if (!args[id]) return command===prefix;
    if (!command.startsWith(prefix+' ')) return false;
    const arg=command.slice(prefix.length+1);
    return choices(args[id]).some(([key])=>key.toLowerCase()===arg.toLowerCase());
  });
  if (!valid) return notify(t('unsupported'));
  const [id,prefix]=valid;
  if (s.job && !['stopTask','motionStatus','motionRecalibrate','lanStop','dualStop'].includes(id)) return notify(t('busy'));
  if (args[id]) {
    const arg=command.slice(prefix.length+1).toLowerCase();
    s[args[id]]=choices(args[id]).find(([key])=>key.toLowerCase()===arg)[0];
  }
  s.history.push(command);
  if (s.history.length>100) s.history.shift();
  s.cursor=s.history.length;
  log(command,'sent');
  if (taskIds.includes(id)) return startTask(id,({signalFindWifi:'signal',motionStart:'motion',gpsLive:'gps',gpsNmea:'gps',bleScan:'ble'})[id]||id);
  if (id.endsWith('Stop')||id==='stopTask') return stopTask();
  if (id==='motionRecalibrate') return calibrate();
  if (id==='wifiSelect') return selectTarget(+s.target);
  const response = {
    channelRead:s.channel,channelSet:s.channel,channelHop:t(s.hop),deviceInfo:'XIAO ESP32-C5',
    deviceSettings:'CH '+s.channel+' · '+t(s.hop),wifiResults:networks().map(d=>d.name).join(', '),
    wifiInfo:networks()[s.target]?.address, wifiStations:s.clients ? networks().reduce((n,d)=>n+d.clients,0) : 0,
    wifiProbes:s.probes,lanList:s.hosts.map(d=>d[0]).join(', '),motionStatus:t(s.motionStatus),
    gpsRead:gpsFix()?gpsData()[s.gpsField]:t(s.gpsState),remoteIdList:s.remote.join(', '),bleResults:bluetooth().map(d=>d.name).join(', '),
  }[id];
  log(String(response??t('done'))||t('empty'));
  render();
}

function act(action, event) {
  const [name,key,value]=action.split(':');
  $('#toast').hidden=true;
  switch (name) {
    case 'go': return go(key);
    case 'back': return back();
    case 'home': return home();
    case 'page': s.page=+key; return render(true);
    case 'fit': return scale('fit');
    case 'less': return scale(zoom-.25);
    case 'more': return scale(zoom+.25);
    case 'actual': return scale(1);
    case 'language': closeSheet(); language=1-language; store('language',language); chromeLabels(); render(); return;
    case 'reset': return confirmAction('resetAsk',()=>{
      s=initialState(); radioOriginal=null; log(t('demo'),'system'); home(); scale('fit');
    });
    case 'confirm': { const fn=pending; closeSheet(); return fn(); }
    case 'edit': return inputSheet(key,value);
    case 'accept': return accept();
    case 'choose': return choose(key);
    case 'set': return setOption(key,value);
    case 'toggle': s[key]=!s[key]; break;
    case 'resume': if (s.job) return go(s.job.page); return;
    case 'start':
      if (key==='listen' && exampleMode()) setOption('mapMode','survey');
      return startTask(key);
    case 'stop': return stopTask();
    case 'band': s.band=key; s.search=''; return go('wifi');
    case 'refreshWifi': return refreshWifi();
    case 'scanNear':
      if (busy()||needLink()) return;
      go('wifi'); return startTask('wifiScan');
    case 'wifiCsv': return csv('wifi',[['SSID','address','GHz','channel','dBm','security','stations','selected'],
      ...filtered().map(d=>[d.name,d.address,d.band,d.channel,signal(d),d.security,s.clients?d.clients:0,s.selected.includes(d.index)])]);
    case 'detail': s.detail=+key; return go('details');
    case 'select': return selectTarget(+key);
    case 'track': if (busy()) return; s.target=key; go('signal'); return startTask('signalFindWifi');
    case 'clearResults':
      if (busy()||needLink()) return;
      return confirmAction('clearAsk',()=>{
        s.clients=false;
        if (s.deviceList==='apClients') {s.wifi=0; s.selected=[]; s.target='0'; s.motionTarget='0';}
        log(t('removed'));back();notify(t('removed'));
      });
    case 'applyRadio':
      if (needLink()||busy()) return;
      radioOriginal=null; log('CH '+s.channel+' · '+t(s.hop));back();notify(t('saved'));return;
    case 'channelRead': log('CH '+s.channel); return notify('CH '+s.channel);
    case 'baseline': s.baseline=networks().map(d=>signal(d)); notify(t('saved')); break;
    case 'removeBase': s.baseline=null; notify(t('removed')); break;
    case 'readBle': if (needLink()||busy()) return; s.tick++; log(t('bleResults')); notify(t('readDone')); break;
    case 'beacon': {
      const d=beacons[key];
      return info(d.name,readout('address',d.address)+readout('bleType',d.type)+readout('strength',signal(d)+' dBm'));
    }
    case 'bleCsv': return csv('bluetooth',[['name','address','type','dBm'],...bluetooth().map(d=>[d.name,d.address,d.type,signal(d)])]);
    case 'sample': {
      const el=$('.chart');
      const rect=el.getBoundingClientRect();
      const points=route()==='motion'?s.motionSeries:s.signalSeries;
      const i = Math.round(((event.clientX-rect.left)/rect.width *206-2)*Math.max(points.length-1,24)/202);
      s.sampleIndex=points[i]?.elapsed===s.sampleIndex?null:points[i]?.elapsed;
      break;
    }
    case 'calibrate':return calibrate();
    case 'motionStatus': return info('motion',readout('status',t(s.motionStatus))+readout('score',s.motionReading??'—')+readout('sampleRate',active('motionStart')?'5 Hz':'0 Hz'));
    case 'check': log(t(s.wifiName?'connected':'offline')); return notify(t(s.wifiName?'connected':'offline'));
    case 'disconnect': if (busy()) return; s.wifiName='';s.hosts=[];log(t('offline'));break;
    case 'join': case 'savedJoin': return join(name==='savedJoin');
    case 'gpsRead': {
      const value=gpsData()[s.gpsField];
      if (!gpsFix() && !['fix','sat'].includes(s.gpsField)) return notify(t('noGps'));
      log(t(s.gpsField)+' · '+value);return info(s.gpsField,note(value));
    }
    case 'pcap': return sampleCapture();
    case 'link': if (s.job) stopTask();s.linked=!s.linked;log(t(s.linked?'connected':'offline'),'system');break;
    case 'logSave':return download('monitor.txt',s.logs.map(l=>l.text).join('\n'),'text/plain');
    case 'logClear':s.logs=[];back();return;
    case 'smaller': case 'larger': s.font=Math.max(10,Math.min(20,s.font+(name==='larger'?1:-1)));store('font',s.font);break;
    case 'history':return dialog(t('history'),s.history.map((line,i)=>row('recall:'+i,line)).reverse().join('')||empty());
    case 'recall': closeSheet();s.command=s.history[key];inputSheet('command','input');s.command='';return;
    default: return mapAction(name,key,event);
  }
  render();
}
let ignoreClickUntil=0;
document.addEventListener('click',event=>{
  if (screenBox.contains(event.target) && event.detail && performance.now()<ignoreClickUntil) return;
  const key=event.target.closest('[data-key]');
  if (key) return press(key.dataset.key);
  const target=event.target.closest('[data-do]');
  if (target && !target.disabled) act(target.dataset.do,event);
});
screenBox.addEventListener('pointerdown',event=>{
  ignoreClickUntil = 0;
  if (!event.isPrimary || event.button!==0 || event.target.matches('input')) return;
  const scroll=event.target.closest('.scroll');
  pointer={x:event.clientX, y:event.clientY,scroll,top:scroll?.scrollTop,mouse:event.pointerType==='mouse'};
});
window.addEventListener('pointermove',event=>{
  if (!pointer?.mouse || !pointer.scroll) return;
  const dx=(event.clientX-pointer.x)/zoom, dy=(event.clientY-pointer.y)/zoom;
  if (!pointer.axis && Math.max(Math.abs(dx),Math.abs(dy))>6)
    pointer.axis=Math.abs(dx)>Math.abs(dy)*1.3?'x':'y';
  if (pointer.axis==='y') pointer.scroll.scrollTop=pointer.top-dy;
});
window.addEventListener('pointercancel',()=>pointer=null);
window.addEventListener('pointerup',event=>{
  if (!pointer) return;
  const dx=(event.clientX-pointer.x)/zoom, dy=(event.clientY-pointer.y)/zoom;
  const axis=pointer.axis;
  pointer=null;
  if (axis || Math.max(Math.abs(dx),Math.abs(dy))>10) ignoreClickUntil=performance.now()+250;
  if (axis==='y' || Math.abs(dx)<32 || Math.abs(dx)<Math.abs(dy)*1.3) return;
  if (route()==='home'&&!sheet.open) act('page:'+(1-s.page));
  else if (dx>0) back();
});
window.addEventListener('keydown',event=>{
  if (event.key==='Escape') {event.preventDefault();return back();}
  if (event.isComposing) return;
  if (editor) {
    if (event.key==='Enter') {event.preventDefault();accept();return;}
    if (editor.key==='command' && ['ArrowDown','ArrowUp'].includes(event.key)) {
      event.preventDefault();
      s.cursor=Math.max(0,Math.min(s.history.length,s.cursor+(event.key==='ArrowDown'?1:-1)));
      $('.editor').value=s.history[s.cursor]||'';
    }
    return;
  }
  if ((event.ctrlKey||event.metaKey) && event.code==='Backquote') {
    event.preventDefault();closeSheet();go('console');inputSheet('command','input');return;
  }
  if (sheet.open) return;
  if (route()==='home' && ['ArrowLeft','ArrowRight'].includes(event.key)) act('page:'+(1-s.page));
  else if (event.key==='ArrowLeft') back();
  if (event.key==='Home') home();
});
window.addEventListener('resize',()=>scale());
log(t('demo'),'system');
log('XIAO ESP32-C5 · 240 × 296');
chromeLabels();
render();
setInterval(updateJob,150);
setInterval(()=>{ if ($('.time')) $('.time').textContent=time(); },10000);
