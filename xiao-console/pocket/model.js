const $ = selector => document.querySelector(selector);
const view = $('#view');
const sheet = $('#sheet');
const screenBox = $('#screen');
const readStore = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem('pocket.' + key)) ?? fallback; }
  catch { return fallback; }
};
function store(key, value) {
  try { localStorage.setItem('pocket.' + key, JSON.stringify(value)); return true; }
  catch { return false; }
}
let language = readStore('language', 1) === 0 ? 0 : 1;
const t = key => Object.hasOwn(labels,key) ? labels[key][language] : key;
const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2, '0');
const time = () => [new Date().getHours(), new Date().getMinutes()].map(pad).join(':');
let batteryMv = null, batteryPercent = null;
const voltageText = () => batteryMv === null ? '—' : (batteryMv / 1000).toFixed(2)+' V';
// Zephyr's default single-cell LiPo open-circuit curve, in mV at 10% intervals.
const chargeCurve = [3306,3687,3741,3775,3793,3821,3884,3945,4008,4086,4177];
function estimateCharge(mv, previous) {
  if (mv === null) return null;
  if (mv <= chargeCurve[0]) return 0;
  if (mv >= chargeCurve.at(-1)) return 100;
  const i = chargeCurve.findIndex(point => point >= mv);
  const low = chargeCurve[i-1];
  const percent = 10 * (i-1 + (mv-low)/(chargeCurve[i]-low));
  // Keep measurement noise near a rounding boundary from toggling the last digit.
  return previous !== null && Math.abs(percent-previous) < 0.8 ? previous : Math.round(percent);
}
const accessPoints = [
  ['Studio', 36, -42, 3], ['Studio', 6, -49, 2], ['Workshop', 149, -55, 1],
  ['Lab Guest', 1, -61, 0], ['Workshop', 11, -64, 2], ['Meeting Room', 44, -66, 1],
  ['Lab Guest', 157, -70, 0], ['Garden', 3, -79, 1],
].map(([name, channel, base, clients], index) => ({
  name, channel, base, clients, index, address: '02:00:00:10:00:' + pad(index + 1),
  band: channel > 14 ? '5' : '2.4', security: name === 'Lab Guest' ? 'Open' : index === 0 ? 'WPA3' : 'WPA2',
}));
const beacons = [
  ['Desk sensor', -46, 'BLE'], ['Gallery', -58, 'iBeacon'], ['Beacon 3', -64, 'BLE'], ['Studio tag', -77, 'BLE'],
].map(([name, base, type], i) => ({name, base, type, index: i, address:'02:00:00:20:00:' + pad(i + 1)}));
const demoHosts = [['Gateway','192.0.2.1'], ['Workstation','192.0.2.23'], ['Printer','192.0.2.40'], ['Sensor','192.0.2.61']];
const gpsFields = ['fix','sat','lat','lon','alt','accuracy','date','text','nmea'];
const observationIds = [...groups.wifiBasic, ...groups.detectors.slice(0, -1)];
const timedIds = [...observationIds, 'bleScan','lanArp','lanPing','dualScan','capture'];
const taskIds = [...timedIds, 'motionStart','signalFindWifi','gpsLive','gpsNmea','listen'];
const allTools = ['wifi','wifiBasic','wifiLists','radioControl','ble','deviceControl','dual','map','motion','lan','detectors','signal','capture','gps','device','console'];

function initialState() {
  return {
    page:0, linked:true, tick:0, speed:'1', job:null, logs:[], history:[], cursor:0,
    filter:'messages', auto:true, font:readStore('font',12), command:'',
    wifi:8, clients:true, probes:3, ble:4, selected:[], channel:'36', hop:'enabled', deviceList:'apClients',
    band:'all', sort:'strongest', search:'', target:'0', detail:0, events:{}, remote:[],
    baseline:null, durations:{lanArp:'60'}, packetMode:'packetcount', captureData:null,
    timeline:[], sampleIndex:null, motionMode:'passive', motionTarget:'0', motionName:'', motionAddress:'',
    motionChannel:'36', motionReading:null, motionStatus:'idle', motionLabel:'', movement:true, trackLabel:'',
    wifiName:'Studio', savedWifi:['Studio'], savedIndex:'0', joinTarget:'0', joinName:'', consent:false,
    hosts:[], bleType:'iBeacon', gpsState:'fixed', gpsField:'fix', gpsTime:0,
    mapMode:'example', radio:'wifi', position:'indoor', mapTarget:'0', x:'0', y:'0', marker:5,
    mapData:readStore('measurements',{}), mapZoom:1,
  };
}
let s = initialState();
let stack = [{id:'home', top:0}];
const route = () => stack.at(-1).id;
const active = id => s.job?.id === id;
const networks = () => accessPoints.slice(0, s.wifi);
const bluetooth = () => beacons.slice(0, s.ble);
const signal = (item, tick = s.tick) => item.base + Math.round(4 * Math.sin(tick * .63 + item.index * 2));
const seconds = id => s.durations[id] ?? '30';
const durationText = value => Number(value) ? value + ' ' + t('seconds') : t('forever');
const elapsedText = n => pad(Math.floor(n / 60)) + ':' + pad(n % 60);
function jobTime() {
  if (!s.job) return '';
  const {duration, elapsed, speed} = s.job;
  const clock = elapsedText(duration ? Math.max(0, duration - elapsed) : elapsed);
  return speed === 1 ? clock : clock + ' · ' + speed + '×';
}
const needLink = () => !s.linked && (notify(t('reconnect')), true);
const busy = () => !!s.job && (notify(t('busy')), true);
const gpsFix = () => s.gpsState === 'fixed';
const jobName = id => t(({wifiScan:'wifi',bleScan:'ble',signalFindWifi:'signal',motionStart:'motion',dualScan:'dual',listen:'map'})[id] || id);

function log(message, type = 'received') {
  s.logs.push({type, text:`${time()}  ${message}`});
  if (s.logs.length > 5000) s.logs.shift();
}

function gpsData() {
  const lat = 22.55 + Math.sin(s.gpsTime * .2) * .00012;
  const lon = 113.93 + Math.sin(s.gpsTime * .15) * .0001;
  const date = new Date().toISOString();
  const sentence = `GPGGA,${date.slice(11,19).replaceAll(':','')},${22}${((lat-22)*60).toFixed(4)},N,113${((lon-113)*60).toFixed(4)},E,1,12,0.9,21.0,M,0.0,M,,`;
  const checksum = Array.from(sentence).reduce((v, c) => v ^ c.charCodeAt(0), 0);
  return {fix:t(s.gpsState), sat:gpsFix() ? 12 : 0, lat:lat.toFixed(6), lon:lon.toFixed(6),
    alt:'21 m', accuracy:'±3 m', date:date.slice(0,10), text:`${lat.toFixed(5)} / ${lon.toFixed(5)}`,
    nmea:'$' + sentence + '*' + checksum.toString(16).toUpperCase().padStart(2,'0')};
}

function startTask(id, page = route()) {
  if (needLink() || busy()) return;
  if (['signalFindWifi','capture'].includes(id) && !networks()[s.target]) return notify(t('choose'));
  if (id.startsWith('lan') && (!s.consent || !s.wifiName)) return notify(t(s.consent ? 'needJoin' : 'needConsent'));
  if (id.startsWith('gps') && !gpsFix()) return notify(t('noGps'));
  if (id === 'motionStart' && !prepareMotion()) return;
  if (id === 'listen' && !mapChoices()[s.mapTarget]) {
    if (s.radio === 'wifi') s.wifi = 8;
    else s.ble = 4;
    s.mapTarget = '0';
  }
  const duration = timedIds.includes(id) ? Number(seconds(id)) : id === 'motionStart' && s.motionMode === 'selftest' ? 60 : 0;
  s.job = {id, page, duration, elapsed:0, speed:Number(s.speed), start:performance.now(), hop:s.hop, calibration:0};
  if (id === 'dualScan') s.hop = 'enabled';
  if (id === 'capture') s.captureData = {count:0, name:accessPoints[s.target].name, mode:s.packetMode, time:Date.now()};
  if (id.startsWith('lan')) s.hosts = [];
  if (id === 'remoteIdScan') s.remote = [];
  if (id === 'motionStart' || id === 'signalFindWifi') {
    s.sampleIndex = null;
    s.timeline = [];
    if (id === 'motionStart') s.motionSeries = s.timeline;
    else s.signalSeries = s.timeline;
    if (id === 'motionStart') {
      s.motionStatus = 'calibrating';
      s.motionReading = null;
    } else s.trackLabel = accessPoints[s.target].name;
  }
  s.events[id] = [];
  log(jobName(id),'sent');
  tickJob(0);
  render();
  const scroll = $('#view .scroll');
  if (scroll && route()!=='console') scroll.scrollTop = 0;
}

function tickJob(elapsed) {
  const job = s.job;
  job.elapsed = elapsed;
  const {id} = job;
  if (['wifiScan','wifiApScan','dualScan'].includes(id)) {
    s.wifi = Math.min(accessPoints.length, 2 + elapsed);
    if (id !== 'wifiApScan') s.clients = true;
  }
  if (id === 'bleScan') s.ble = Math.min(4, 1 + elapsed);
  if (id.startsWith('lan')) s.hosts = demoHosts.slice(0, Math.min(id === 'lanArp' ? 4 : 3, elapsed + 1));
  if (id === 'capture') s.captureData.count = Math.min(12000, (elapsed + 1) * 6);
  if (id === 'signalFindWifi' || id === 'motionStart') {
    const age = elapsed - job.calibration;
    let value;
    if (id === 'motionStart') {
      const peak = s.movement ? Math.max(0, Math.sin(age * .38)) ** 6 : 0;
      value = age < 30 ? null : Math.round(5 + 3 * Math.sin(age * 1.7) + 82 * peak);
      s.motionReading = value;
      s.motionStatus = value === null ? 'calibrating' : value > 60 ? 'detected' : value > 25 ? 'possible' : 'still';
    } else value = signal(accessPoints[s.target], elapsed) - Math.round(6 + Math.sin(elapsed * .28) * 7);
    s.timeline.push({elapsed, value});
    if (s.timeline.length > 65) s.timeline.shift();
  }
  if (id.startsWith('gps')) s.gpsTime = elapsed;
  if (id === 'sniffprobe') s.probes = 3;
  if (observationIds.includes(id)) {
    const list = s.events[id];
    const count = (elapsed + 1) * (s.selected.length || 3) * 8;
    const name = accessPoints[elapsed % accessPoints.length].name;
    const message = ({
      wifiScan:name, wifiApScan:name, sniffprobe:name, sniffraw:`${count} · DATA ${count / 2} · MGMT ${count / 2}`,
      packetcount:`${count} · ${s.selected.map(i => accessPoints[i].name).join(', ') || t('all')}`,
      detectDisconnect:`${name} · ${t('eventResult')}`, detectSae:`Studio · SAE ${elapsed+1}`,
      detectPine:'Lab Guest · Demo AP', detectMulti:'Studio / Studio Guest', bleSkimmers:'BLE · Demo 02',
      detectBluetooth:`${s.bleType} · ${-52 - elapsed % 7} dBm`, remoteIdScan:`Demo RID ${pad(elapsed%4+1)}`,
    })[id];
    list.unshift(`${elapsedText(elapsed)}  ${message}`);
    if (list.length > 80) list.pop();
    if (id === 'remoteIdScan' && elapsed < 4) s.remote.push(message);
    if (elapsed % 3 === 0) log(message);
  } else if (elapsed % 3 === 0) {
    const metric = id === 'capture' ? s.captureData.count : id.startsWith('gps') ? gpsData()[id === 'gpsLive' ? 'text' : 'nmea']
      : id.startsWith('lan') ? s.hosts.length : id === 'bleScan' ? s.ble : id === 'dualScan' ? s.wifi
      : id === 'listen' ? signal(mapSource(),elapsed) : s.timeline.at(-1)?.value ?? t('calibrating');
    log(`${jobName(id)}  ${metric}`);
  }
}

function stopTask(completed = false) {
  if (!s.job) return notify(t('noTask'));
  const {id, hop} = s.job;
  if (id === 'dualScan') s.hop = hop;
  if (!networks()[s.target]) s.target='0';
  if (Number.isInteger(+s.motionTarget) && !networks()[s.motionTarget]) s.motionTarget='0';
  if (Number.isInteger(+s.joinTarget) && !networks()[s.joinTarget]) s.joinTarget='0';
  if (!mapChoices()[s.mapTarget]) s.mapTarget='0';
  s.selected = s.selected.filter(i=>i<s.wifi);
  s.tick++;
  s.job = null;
  const status = t(completed ? 'done' : 'stopped');
  log(jobName(id) + ' · ' + status, 'system');
  render();
  notify(status);
}

function updateJob() {
  if (!s.job) return;
  const {start, elapsed, duration, speed} = s.job;
  const now = Math.floor((performance.now() - start) * speed / 1000);
  const end = duration ? Math.min(duration, now) : now;
  if (end <= elapsed) return;
  for (let i = Math.max(elapsed + 1, end - 80); i <= end; i++) tickJob(i);
  if (duration && end === duration) return stopTask(true);
  if (!pointer && [s.job.page, 'console', 'device', 'home','wifi','ble','lan','dual','signal','motion','capture','gps','map','plot','lanList','remoteIdList'].includes(route())) render();
}

function prepareMotion() {
  const choice = s.motionTarget;
  let name = networks()[choice]?.name;
  if (choice === 'current') {
    if (!s.wifiName) return notify(t('needJoin'));
    name = s.wifiName;
  } else if (choice === 'manual' || choice === 'join') {
    const text = s.motionName.trim();
    const mac = /^(?:[a-f0-9]{2}:){5}[a-f0-9]{2}$/i;
    if (s.motionMode === 'selftest' && (!text || !mac.test(s.motionAddress))) return notify(t('invalid'));
    if (choice === 'manual' && s.motionMode === 'passive' && !mac.test(text)) {
      const matches = networks().filter(ap => ap.name === text);
      if (matches.length > 1) return notify(t('ambiguous'));
      if (!matches.length) return notify(t('choose'));
    }
    name = text;
    if (choice === 'join' && text) s.wifiName = text;
  }
  if (!name) return notify(t('choose'));
  s.motionLabel = name;
  return true;
}

function download(name, data, type) {
  const href = URL.createObjectURL(new Blob([data], {type}));
  const a = document.createElement('a');
  a.href = href;
  a.download = 'demo-' + name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 30000);
  notify(t('downloaded'));
}
function csv(name, rows) {
  if (rows.length < 2) return notify(t('empty'));
  const line = row => row.map(value => {
    const clean = typeof value === 'string' && /^[=+@\-\t\r]/.test(value) ? "'" + value : value;
    return '"' + String(clean).replaceAll('"','""') + '"';
  }).join(',');
  download(name + '.csv', '\ufeff' + rows.map(line).join('\r\n'), 'text/csv;charset=utf-8');
}

// LINKTYPE_USER0 keeps the preview payload separate from real radio traffic.
function sampleCapture() {
  const {count, time, name, mode} = s.captureData;
  const bytes = new Uint8Array(24 + count * 80);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, 0xa1b2c3d4, true);
  header.setUint16(4, 2, true);
  header.setUint16(6, 4, true);
  header.setUint32(16, 65535, true);
  header.setUint32(20, 147, true);
  for (let i = 0; i < count; i++) {
    const offset = 24 + 80 * i;
    header.setUint32(offset, Math.floor(time / 1000) + Math.floor(i / 6), true);
    header.setUint32(offset + 4, (i % 6) * 160000, true);
    header.setUint32(offset + 8, 64, true);
    header.setUint32(offset + 12, 64, true);
    bytes.set(new TextEncoder().encode(`SIMULATED · ${name} · ${mode} · ${i}`).slice(0,64), offset + 16);
  }
  download('sample.pcap', bytes, 'application/vnd.tcpdump.pcap');
}
