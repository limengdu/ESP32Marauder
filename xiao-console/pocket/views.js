const btn = (action, label, cls = '', disabled = false) =>
  `<button data-do="${action}" class="btn ${cls}" ${disabled?'disabled':''}>${esc(t(label))}</button>`;
const actionIcon = (action, name, label, cls = '', disabled = false) =>
  `<button data-do="${action}" class="${cls}" title="${esc(t(label))}" aria-label="${esc(t(label))}" ${disabled?'disabled':''}>${icon(name)}</button>`;
const group = (...items) => `<div class="stack">${items.join('')}</div>`;
const pair = (...items) => `<div class="pair">${items.join('')}</div>`;
const note = text => `<p class="note">${esc(text)}</p>`;
const empty = (key = 'empty') => `<p class="empty">${esc(t(key))}</p>`;
const caption = key => `<p class="caption">${esc(t(key))}</p>`;
const metric = (key, value, tone = 'green') => `<dl class="metric"><dt>${esc(t(key))}</dt><dd class="${tone}">${esc(value)}</dd></dl>`;
const readout = (key, value) => `<div class="readout"><span>${esc(t(key))}</span><b>${esc(value)}</b></div>`;
const check = (key, label) => `<button class="check" data-do="toggle:${key}" aria-pressed="${s[key]}">${icon(s[key] ? 'check' : 'box')}${t(label)}</button>`;
const row = (action, key, sub = '', right = '', prefix = '', disabled = false) =>
  `<button class="row" data-do="${action}" ${disabled?'disabled':''}>${prefix}<span>${esc(t(key))}${sub?`<small>${esc(sub)}</small>`:''}</span>${right ? `<b>${esc(right)}</b>` : ''}${icon('next',14)}</button>`;
const heading = (title, right, close = 'back') => `<div class="heading">${actionIcon(close,'back','back')}<h1 class="${title.length>(language?8:18)?'long':''}">${esc(title)}</h1>${right}</div>`;
const foot = buttons => buttons ? `<div class="actions">${buttons}</div>` : '';
function frame(title, html, actions = '', right = '', cls = '') {
  return heading(title,right || (s.job && route()!==s.job.page ? actionIcon('resume','wait','resume','green') : actionIcon('home','home','home'))) +
    `<div class="scroll ${cls}">${html}</div>` + foot(actions);
}
function tabs(key, choices) {
  return `<div class="tabs">${choices.map(value => `<button data-do="set:${key}:${value}" aria-pressed="${s[key]===value}">${t(value)}${key==='band' && value!=='all'?'G':''}</button>`).join('')}</div>`;
}
const fieldLabels = {
  duration:'duration',band:'band',sort:'sort',target:'targets',channel:'channel',hop:'hop',deviceList:'deviceList',speed:'speed',
  motionMode:'mode',motionTarget:'selected',motionChannel:'channel',joinTarget:'targets',savedIndex:'savedWifi',bleType:'category',
  gpsState:'gpsState',gpsField:'gpsField', packetMode:'captureMode',filter:'filter',radio:'radio',position:'position',mapTarget:'selected',
};
function choices(key) {
  const network = item => [String(item.index), `${item.name} · ${item.band} GHz`];
  const names = keys => keys.map(k => [k,t(k)]);
  switch (key) {
    case 'duration': return (route()==='capture'? [30,60,300,0] : [15,30,60,120,300,0]).map(n => [String(n),durationText(n)]);
    case 'speed': return ['1','5','10'].map(v => [v,v+'×']);
    case 'band': return [['all',t('all')],['2.4','2.4 GHz'],['5','5 GHz']];
    case 'sort': return names(['strongest','weakest']);
    case 'target': return networks().map(network);
    case 'channel': case 'motionChannel': return channels.map(n => [String(n),String(n)]);
    case 'hop': return names(['enabled','disabled']);
    case 'deviceList': return names(['apClients','clients']);
    case 'motionMode': return names(['passive','selftest']);
    case 'motionTarget': return [...networks().map(network), ...names(s.motionMode==='selftest' ? ['manual'] : ['manual','current','join'])];
    case 'joinTarget': return [...networks().map(network), ...names(['manual'])];
    case 'savedIndex': return s.savedWifi.map((name, i) => [String(i),name]);
    case 'bleType': return names(['AirTag','iBeacon','Flock','Flipper','Meta']);
    case 'gpsField': return names(gpsFields);
    case 'gpsState': return names(['fixed','waiting','missing']);
    case 'packetMode': return names(['packetcount','wifiApScan','sniffprobe','sniffraw']);
    case 'filter': return names(['messages','received','sent']);
    case 'radio': return [['wifi','Wi-Fi'],['ble','BLE']];
    case 'position': return names(['indoor','geo']);
    case 'mapTarget': return mapChoices().map(d => s.radio==='wifi'?network(d):[String(d.index),d.name]);
  }
}
const durationId = () => ({wifi:'wifiScan',wifiOptions:'wifiScan',dual:'dualScan',ble:'bleScan'})[route()] || route();
const currentValue = key => key === 'duration' ? seconds(durationId()) : s[key];
function field(key, label = fieldLabels[key]) {
  const value = choices(key).find(([id])=> id === currentValue(key))?.[1] ?? t('choose');
  return `<div class="field">${t(label)}<button data-do="choose:${key}"><span>${esc(value)}</span>${icon('down',16)}</button></div>`;
}
function entry(key, label) {
  const value = key === 'secret' ? (dummyLength ? '••••••' : '') : s[key];
  return `<div class="field">${t(label)}<button data-do="edit:${key}:${label}"><span>${esc(value || t('inputHint'))}</span>${icon('edit',16)}</button></div>`;
}
function taskButton(id, label = 'start') {
  if (active(id)) return btn('stop', t('stop')+' '+jobTime(),'danger');
  if (s.job) return btn('resume',jobTime()+' · '+t('task'));
  return btn('start:'+id,label,'primary');
}
function bars(value) {
  return `<span class="bars ${value>-60?'green':value>-72?'blue':'orange'}">${[4,7,11,15].map((n,i) =>
    `<i class="${value>=-90+i*11?'on':''}" style="height:${n}px"></i>`).join('')}</span>`;
}
function chargeIndicator() {
  const text = batteryPercent === null ? '—' : '≈'+batteryPercent+'%';
  return `<b>${text}</b><i aria-hidden="true" style="--level:${batteryPercent??0}%"></i>`;
}
function homeView() {
  const status = s.job ? `<button class="running${s.job.speed>1?' fast':''}" data-do="resume">${icon('wait',13)}${jobTime()}</button>` :
    s.linked ? icon('bt',14)+(s.wifiName?bars(-40):'') : t('offlineShort');
  const tile = ([id,tone]) => `<button class="tile" style="--tone:var(--${tone});--tile-bg:var(--tile-${tone})" data-do="go:${id}">${tileIcon(id)}${t(id)}</button>`;
  return `<div class="status"><span class="time">${time()}</span>${status}<span class="battery" title="${t('battery')}">${chargeIndicator()}</span></div>
    <div class="launcher">${tiles.slice(s.page*6,s.page*6+6).map(tile).join('')}</div>
    <div class="pager">${[0,1].map(i => `<button data-do="page:${i}" aria-label="${t('page')} ${i+1}" aria-current="${s.page===i}"></button>`).join('')}</div>`;
}

function filtered() {
  const query = s.search.trim().toLowerCase();
  return networks().filter(d => (s.band==='all' || s.band===d.band) && (d.name+' '+d.address).toLowerCase().includes(query))
    .sort((a,b) => (s.sort==='strongest'?-1:1)*(signal(a)-signal(b)));
}
function wifiPage(id) {
  if (id === 'wifiOptions') return frame(t(id), group(field('duration'),field('band'),field('sort'),
    btn('refreshWifi','refresh'),btn('go:wifiBasic','wifiBasic')),btn('back','done','primary'));
  if (id === 'details') {
    const d = accessPoints[s.detail];
    const selected = s.selected.includes(d.index);
    return frame(t('details'), `<div class="panel">${esc(d.name)}<small>${d.address}</small></div>`+
      readout('strength',signal(d)+' dBm')+readout('band',d.band+' GHz')+readout('channel',d.channel)+readout('encryption',d.security)+
      readout('packets',120+d.index*9+s.tick*13)+readout('stations',s.clients?d.clients:0)+
      (s.clients ? Array.from({length:d.clients},(_,i)=>note(clientId(d.index,i))).join('') : ''),
      btn('select:'+d.index,selected?'unpick':'pick')+btn('track:'+d.index,'signal','primary'));
  }
  const rows = filtered().map(d => row('detail:'+d.index, d.name, `${d.band} GHz · CH ${d.channel}${s.selected.includes(d.index)?' ✓':''}`,signal(d)+'',bars(signal(d))));
  const search = actionIcon('edit:search:search','search','search',s.search?'search filtered':'search');
  const controls = `<div class="wifi-toolbar" role="group" aria-label="${esc(t('wifi'))}">${tabs('band',['all','2.4','5'])}${search}</div>`;
  const results = `<div class="scroll wifi-results">${rows.join('') || empty(s.wifi?'noMatch':'empty')}</div>`;
  return controls + results + foot(taskButton('wifiScan','scan') + actionIcon('go:wifiOptions','gear','wifiOptions','btn icon'));
}
const clientId = (i,j) => '02:00:00:30:'+pad(i)+':'+pad(j+1);

function dualPage() {
  const rows = [...new Set(networks().map(d=>d.name))].map(name => {
    const result = ['2.4','5'].map(b => networks().find(d=>d.band===b && d.name===name));
    const difference = result.every(Boolean) ? signal(result[1]) - signal(result[0]) : null;
    const winner = difference === null ? '' : difference === 0 ? t('same') : (difference>0?'5':'2.4')+' GHz +'+Math.abs(difference)+' dB';
    return `<div class="panel"><div class="spread"><strong>${name}</strong><small class="green">${winner}</small></div>${result.map((d,i)=>{
      if(!d) return '';
      const delta = signal(d) - s.baseline?.[d.index];
      return `<div class="spread"><small>${d.band}G · CH ${d.channel}</small><b class="${i?'green':'blue'}">${signal(d)}${Number.isFinite(delta)?' ('+(delta>0?'+':'')+delta+')':''} dBm</b></div>`;
    }).join('')}</div>`;
  });
  const counters = ['2.4','5'].map((b,i)=>`<button data-do="band:${b}" class="metric"><span class="${i?'green':'blue'}">${b}G</span>${networks().filter(d=>d.band===b).length}</button>`).join('');
  return frame(t('dual'), group(pair(counters),s.baseline?note(t('delta')):'',...rows, rows.length?'':empty(),
    btn('baseline','baseline','',!s.wifi),btn('removeBase','removeBase','',!s.baseline)), taskButton('dualScan','sweep')+
      actionIcon('choose:duration','wait','duration','btn icon',!!s.job),'','dual-view');
}
function blePage() {
  return frame(t('ble'), field('duration')+bluetooth().map(d=>row('beacon:'+d.index,d.name,d.address,signal(d)+'',bars(signal(d)))).join('')+
    (!s.ble ? empty() : '') + row('readBle','bleResults'),
    taskButton('bleScan','scan') + actionIcon('bleCsv','save','export','btn icon',!s.ble));
}
function networkList(id) {
  const records = id === 'wifiStations' ? (s.clients ? networks().flatMap(d=>Array.from({length:d.clients},(_,i)=>[clientId(d.index,i),d.name])) : [])
    : id === 'wifiProbes' ? accessPoints.slice(0,s.probes).map(d=>[d.name,d.band+' GHz'])
    : id === 'lanList' ? s.hosts : s.remote.map((name,i)=>[name,'RID-'+pad(i+1)]);
  return frame(t(id), records.map(([name,value])=>`<p class="row"><span>${esc(name)}<small>${esc(value)}</small></span></p>`).join('') || empty(),btn('back','back'));
}

function plotChart(motion) {
  const series = motion ? s.motionSeries : s.signalSeries;
  const data = series || [];
  const offset = motion ? 0 : 100;
  const x = i => 2 + i*202/Math.max(data.length-1,24);
  const y = value => 67 - (value+offset)*.63;
  const cursor = data.findIndex(d=>d.elapsed===s.sampleIndex);
  const point = data[cursor] || data.at(-1);
  const value = point?.value;
  const path = data.map((d,i) => d.value===null ? '' : `${data[i-1]?.value==null?'M':'L'}${x(i)} ${y(d.value)}`).join('');
  const tone = motion ? 'purple' : 'green';
  const status = motion ? s.motionStatus : 'strength';
  return `<div class="panel"><div class="spread"><div><small>${t(status)}</small><strong class="big">${value??'—'}</strong> ${motion?'/ 100':'dBm'}</div>
    <div>${motion?'<small>5 Hz</small>':''}<small>${point?elapsedText(point.elapsed):'00:00'}</small></div></div>
    <svg data-do="sample" class="chart" role="img" aria-label="${t(motion?'score':'strength')}" viewBox="0 0 206 70" preserveAspectRatio="none">
    <path d="M0 4h206M0 35h206M0 67h206" stroke="var(--line)"/>
    <path d="${path}" stroke="var(--${tone})" fill="none" stroke-linejoin="round" stroke-width="2"/>
    ${cursor>=0?`<path d="M${x(cursor)} 0v70" stroke="var(--gray)" stroke-dasharray="3 3"/>`:''}
    ${value!=null?`<circle cx="${x(cursor>=0?cursor:data.length-1)}" cy="${y(value)}" r="3" fill="var(--white)"/>`:''}</svg></div>`;
}
function chartPage(motion) {
  const id = motion ? 'motionStart' : 'signalFindWifi';
  const running = active(id);
  const history = motion ? s.motionSeries : s.signalSeries;
  const setup = [];
  if (!motion && !history && networks()[s.target]) {
    const dbm = signal(networks()[s.target]);
    setup.push(`<div class="panel"><div class="spread"><span>${t('strength')}</span><b class="green">${dbm} dBm</b></div>
      <div class="meter">${Array.from({length:20},(_,i)=>`<i class="${dbm > -100+i*4?'on':''}" style="height:${10+i*1.35}px"></i>`).join('')}</div></div>`);
  }
  if (!running) {
    if (motion) {
      setup.push(field('motionMode'),field('motionTarget'));
      if (['manual','join'].includes(s.motionTarget)) {
        const manual = s.motionTarget==='manual', test = s.motionMode==='selftest';
        setup.push(entry('motionName',manual&&!test?'named':'ssid'));
        if (manual && test) setup.push(entry('motionAddress','BSSID'));
        if (manual) setup.push(field('motionChannel'));
        else setup.push(entry('secret','secret'));
      }
      setup.push(btn('scanNear','scanNear'),note(t('selfHint')));
    } else setup.push(field('target'),btn('scanNear','scanNear'));
  }
  const elapsed = running ? s.job.elapsed-s.job.calibration : 0;
  const visual = history?.length ? group(
    note((motion?s.motionLabel:s.trackLabel)+' · '+(motion && running && elapsed<30 ? Math.round(elapsed/30*100)+'%' : t(running?'live':'last'))),plotChart(motion),
    motion && running && elapsed<30 ? `<div class="track"><i style="width:${100*elapsed/30}%"></i></div>` : '',
    motion && running ? check('movement','move') : ''
  ) : '';
  return frame(t(motion?'motion':'signal'), group(visual,...setup,
    motion ? btn('motionStatus','motionStatus') : ''),
    taskButton(id,motion?'sense':'find')+(running&&motion?btn('calibrate','calibrate'):''),'','chart-box');
}

function lanPage() {
  const scanning = active('lanArp') || active('lanPing');
  return frame(t('lan'),group(
    `<div class="panel">${esc(s.wifiName||t('offline'))}<small class="green">${s.wifiName?'192.0.2.10 · '+t('connected'):''}</small>
    ${s.wifiName?readout('gateway','192.0.2.1')+readout('mask','255.255.255.0'):''}</div>`,
    check('consent','consent'),pair(btn('check','check'),btn('disconnect','disconnect','',!s.wifiName)),
    `<div>${groups.lan.slice(0,-1).map(id=>row('go:'+id,id)).join('')}</div>`
  ),scanning ? taskButton(s.job.id)+btn('go:lanList','hosts') : btn('go:lanJoinPassword','saveJoin','primary')+btn('go:lanList','hosts'));
}
function gpsPage() {
  const data = gpsData();
  if (active('gpsNmea')) return frame('GPS · NMEA',group(note(data.nmea),readout('sat',data.sat),
    readout('accuracy',data.accuracy)),taskButton('gpsNmea'));
  if (active('gpsLive')) return frame(t('gps'),group(readout('fix',data.fix),readout('sat',data.sat),
    ...['lat','lon','alt','accuracy'].map(key=>readout(key,data[key]))),taskButton('gpsLive'));
  return frame(t('gps'),group(
    field('gpsState'),pair(metric('fix',data.fix),metric('sat',data.sat,'blue')),
    gpsFix() ? ['lat','lon','alt','accuracy','date'].map(k=>readout(k,data[k])).join('') : '',
    field('gpsField'),btn('gpsRead','gpsRead')
  ), btn('start:gpsLive','live','primary')+btn('start:gpsNmea','NMEA'));
}
function capturePage() {
  const file = s.captureData;
  return frame(t('capture'), group(
    file ? `<div class="panel">${esc(file.name)}<small>${t(file.mode)}</small>${readout('packets',file.count)}
    ${readout('PCAP',((file.count*80+24)/1024).toFixed(1)+' KiB')}</div>` : '',
    active('capture')?'':group(field('target'),field('packetMode'),field('duration'),btn('scanNear','scanNear')),
    note(t('demoFile'))
  ),taskButton('capture','captureStart') + btn('pcap','download','',!file?.count||active('capture')));
}
function devicePage(id) {
  if (id === 'deviceSettings') return frame(t(id),group(field('speed'),readout('channel',s.channel),
    readout('hop',t(s.hop)),readout('screen','240 × 296'),readout('storage',t('local')),btn('go:radioControl','radioControl')),
    btn('language','language','primary'));
  return frame(t('device'),group(
    `<div class="panel"><b>XIAO ESP32-C5</b><div class="spread battery-detail"><span>${t('batVoltage')}</span><b data-voltage>${voltageText()}</b></div></div>`,
    s.job?row('resume','task',jobName(s.job.id),jobTime()):readout('task',t('idle')),
    pair(btn('choose:speed',t('speed')+' '+s.speed+'×'),btn('language',language?'English':labels.languageName[1])),
    readout('demoLink',t(s.linked?'connected':'offline')),
    readout('firmware','C5 · '+t('version')),readout('gps',t(s.gpsState)),readout('networkCount',s.wifi),
    readout('Wi-Fi',s.wifiName||t('offline')),readout('BLE',s.ble),btn('go:deviceSettings','deviceSettings'),
    btn('link',s.linked?'disconnect':'connect'),note(t('simulated'))
  ),s.job?btn('stop','stopTask','danger'):btn('go:deviceControl','deviceControl','primary'));
}
function monitorPage(id) {
  if (id === 'logSettings') return frame(t('settings'),group(
    field('filter'),check('auto','auto'),pair(btn('smaller','A−'),note(s.font+' px'),btn('larger','A+')),
    btn('logSave','logSave'),btn('logClear','logClear','danger'),btn('history','history')
  ),btn('back','done','primary'));
  const lines = s.logs.filter(line=>s.filter==='messages'||s.filter===line.type);
  const html = lines.map(line=>`<div class="${line.type}">${line.type==='sent'?'› ':''}${esc(line.text)}</div>`).join('');
  return frame(t('console'),`<div style="font-size:${s.font}px">${html||empty()}</div>`,
    actionIcon('history','history','history','btn icon')+btn('edit:command:input','input','primary')+
    (s.job?actionIcon('stop','stop','stopTask','btn icon danger'):''),
    actionIcon('go:logSettings','more','settings'),'log');
}
function directory(id) {
  const list = id === 'tools' ? allTools : groups[id];
  return frame(t(id),list.map((key,i) => {
    const prefix = tiles.some(([k])=>k===key)?tileIcon(key,20):'';
    const section = id!=='tools'?'':i===0?caption('basic'):i===6?caption('advanced'):i===14?caption('device'):'';
    return section + row('go:'+key,key,'','',prefix);
  }).join(''),s.job ? btn('stop','stopTask','danger'):'');
}
function operationPage(id) {
  let items = [], actions = '';
  if (timedIds.includes(id)) {
    const running = active(id);
    if (running) items.push(pair(metric('running',jobTime()),metric('records',id.startsWith('lan')?s.hosts.length:s.events[id]?.length||0,'blue')));
    if (!running && id==='detectBluetooth') items.push(field('bleType'));
    if (!running) items.push(field('duration'));
    if (id.startsWith('lan')) {
      items.push(check('consent','consent'), row('go:lanList','lanList','',String(s.hosts.length)),...s.hosts.map(([name,ip])=>readout(name,ip)));
    } else {
      if (id==='packetcount') items.push(note(t('picked')+' · '+(s.selected.map(i=>accessPoints[i].name).join(', ')||t('all'))));
      if (id==='remoteIdScan') items.push(row('go:remoteIdList','remoteIdList'));
      if (id==='wifiApScan'||id==='wifiScan') items.push(row('go:wifi','reveal','',String(s.wifi)));
      items.push(...(s.events[id]||[]).map(note));
    }
    actions = taskButton(id,id.startsWith('lan')?'scan':'observe');
  } else {
    switch(id) {
      case 'wifiInfo': case 'wifiSelect':
        items.push(field('target'),btn('scanNear','scanNear'));
        if (networks()[s.target]) items.push(readout('address',accessPoints[s.target].address),readout('picked',t(s.selected.includes(+s.target)?'enabled':'disabled')));
        actions = id==='wifiInfo'?btn('detail:'+s.target,'details','primary',!networks()[s.target]):
          btn('select:'+s.target,s.selected.includes(+s.target)?'unpick':'pick','primary',!networks()[s.target]);
        break;
      case 'wifiClear': items.push(field('deviceList')); actions=btn('clearResults','clear','danger'); break;
      case 'channelRead': items.push(metric('channel',s.channel),readout('hop',t(s.hop)));actions=btn('channelRead','read','primary'); break;
      case 'channelSet': case 'channelHop': items.push(field(id==='channelSet'?'channel':'hop'));actions=btn('applyRadio','apply','primary'); break;
      case 'lanJoinPassword':
        items.push(field('joinTarget'),entry('joinName','ssid'),entry('secret','secret'),check('consent','consent'));
        actions=btn('join','saveJoin','primary'); break;
      case 'lanJoin': items.push(field('savedIndex'),check('consent','consent'));actions=btn('savedJoin','join','primary'); break;
    }
  }
  const title = {lanArp:'arpTitle',lanPing:'pingTitle'}[id] || id;
  return frame(t(title),group(...items),actions);
}
function drawView(id) {
  switch(id) {
    case 'home': return homeView();
    case 'tools': case 'wifiBasic': case 'radioControl': case 'wifiLists': case 'deviceControl': case 'detectors': return directory(id);
    case 'wifi': case 'wifiOptions': case 'details': return wifiPage(id);
    case 'dual': return dualPage();
    case 'ble': return blePage();
    case 'wifiStations': case 'wifiProbes': case 'lanList': case 'remoteIdList': return networkList(id);
    case 'motion': case 'signal': return chartPage(id==='motion');
    case 'map': case 'mapSetup': case 'mapHistory': case 'plot': return mapPage(id);
    case 'capture': return capturePage();
    case 'gps': return gpsPage();
    case 'lan': return lanPage();
    case 'device': case 'deviceSettings': return devicePage(id);
    case 'console': case 'logSettings': return monitorPage(id);
    default: return operationPage(id);
  }
}
