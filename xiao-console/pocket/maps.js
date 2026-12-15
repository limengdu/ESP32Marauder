const mapChoices = () => s.radio === 'wifi' ? networks() : bluetooth();
const mapSource = () => mapChoices()[s.mapTarget] || (s.radio === 'wifi' ? accessPoints : beacons)[0];
const mapKey = () => [s.radio, mapSource().address, s.position].join('/');
const historyPoints = () => s.mapData[mapKey()] || [];
const exampleMode = () => s.mapMode === 'example';
const isGeo = () => !exampleMode() && s.position === 'geo';
const pointLabel = p => `${p.x}, ${p.y}${isGeo() ? '°' : ' m'}`;
const mapData = () => exampleMode() ? sample.map(([x, y, rssi]) => ({x,y,rssi})) : historyPoints();
let project, unproject;

function mapPage(id) {
  const live = active('listen');
  const items = historyPoints();
  if (id === 'mapSetup') {
    return frame(t('mapSetup'), group(
      field('radio','radio'), field('mapTarget','selected'), field('position','position'),
      entry('x',isGeo() ? 'lon' : 'east'), entry('y',isGeo() ? 'lat' : 'north'),
      isGeo() ? btn('useGps','useGps') : '', row('go:mapHistory','history',items.length + ' ' + t('records'))
    ), btn('back','ok','primary'));
  }
  if (id === 'mapHistory') {
    return frame(t('history'), items.length ? items.map((p,i) => row('point:' + i, pointLabel(p),
      new Date(p.time).toLocaleTimeString(), p.rssi + ' dBm')).reverse().join('') : empty(),
    btn('clearMap','clear','danger',!items.length) + btn('mapCsv','export','primary',!items.length));
  }
  const data = mapData();
  const point = data[s.marker];
  const full = id === 'plot';
  const name = exampleMode() ? t('example') : mapSource().name;
  const hint = point ? `${pointLabel(point)} · ${point.rssi} dBm` : `${s.x}, ${s.y} · ${t('mapHint')}`;
  const fieldView = `<button class="map ${full?'full':''}" data-do="grid" aria-label="${t('map')}"><canvas></canvas></button>`;
  if (full) {
    const levels = [...new Map(data.map(p => [p.x + ',' + p.y,p.rssi])).values()];
    const low = Math.min(...levels), high = Math.max(...levels);
    const legend = low < high ? `<div class="legend"><span>${low}</span><i></i><span>${high} dBm</span></div>` : '';
    return frame(name, group(fieldView,legend,note(hint)), '',
      actionIcon('zoomMap',s.mapZoom===1?'plus':'minus',s.mapZoom===1?'more':'less'),'map-view');
  }
  return frame(t('map'), group(
    tabs('mapMode', ['example','survey']),
    fieldView, `<div class="spread"><small>${esc(hint)}</small>${actionIcon('go:plot','fit','openMap')}</div>`,
    !exampleMode() ? row('go:mapSetup',name,t(s.position) + ' · ' + items.length + ' ' + t('records'), live ? signal(mapSource(),s.job.elapsed) + ' dBm' : '') : ''
  ), exampleMode() ? btn('survey','survey','primary') : taskButton('listen','listen') + btn('record','record','primary',!live),
  actionIcon('go:mapSetup','menu','mapSetup'),'map-view');
}
function plotMap() {
  const canvas = $('.map canvas');
  if (!canvas) return;
  const data = mapData();
  const width = canvas.parentElement.clientWidth, height = canvas.parentElement.clientHeight;
  const latest = new Map(data.map(p => [p.x + ',' + p.y,p]));
  const points = [...latest.values()];
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const factor = isGeo() ? 111320 : 1;
  const xScale = isGeo() ? factor * Math.max(.01, Math.cos(Number(s.y) * Math.PI / 180)) : 1;
  if (!exampleMode()) { xs.push(Number(s.x)); ys.push(Number(s.y)); }
  const span = Math.max((Math.max(...xs)-Math.min(...xs))*xScale/(width-28),
    (Math.max(...ys)-Math.min(...ys))*factor/(height-24), .034);
  const scale = (route() === 'plot' ? s.mapZoom : 1) / span;
  const originX = (Math.max(...xs)+Math.min(...xs))/2, originY = (Math.max(...ys)+Math.min(...ys))/2;
  const center = route() === 'plot' && s.mapZoom > 1 ? data[s.marker] : null;
  const cx = center?.x ?? originX, cy = center?.y ?? originY;
  project = p => ({x: width/2 + (p.x-cx)*xScale*scale,y:height/2 - (p.y-cy)*factor*scale,rssi:p.rssi});
  unproject = (x,y) => ({x:((x-width/2)/scale/xScale+cx).toFixed(isGeo()?6:1),
    y:((height/2-y)/scale/factor+cy).toFixed(isGeo()?6:1)});
  const power = points.map(p => p.rssi);
  const range = Math.min(...power) === Math.max(...power) ? [power[0]-1,power[0]+1] : [Math.min(...power),Math.max(...power)];
  paintField(canvas, points.map(project), width, height, range);
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / width, canvas.height / height);
  const color = key => getComputedStyle(screenBox).getPropertyValue('--'+key);
  ctx.lineWidth = .65;
  ctx.strokeStyle = 'rgba(230,250,255,.22)';
  const grid = 2 ** Math.ceil(Math.log2(16 / scale));
  const anchor = project({x:originX, y:originY});
  ctx.beginPath();
  for (let i = anchor.x % (grid*scale); i < width; i += grid*scale) {ctx.moveTo(i,0);ctx.lineTo(i,height);}
  for (let i = anchor.y % (grid*scale); i < height; i += grid*scale) {ctx.moveTo(0,i);ctx.lineTo(width,i);}
  ctx.stroke();
  if (exampleMode()) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(20,36,46,.65)';
    for (const [x,y,a,b] of [[5.1,6,5.1,2.5],[5.1,1.4,5.1,0],[9.1,6,9.1,4.4],[9.1,3.3,9.1,1.5],[9.1,1.5,12,1.5]]) {
      const p = project({x,y}), q = project({x:a,y:b});
      ctx.beginPath(); ctx.moveTo(p.x,p.y); ctx.lineTo(q.x,q.y); ctx.stroke();
    }
  }
  function dot(p, selected) {
    const {x,y} = project(p);
    ctx.beginPath(); ctx.arc(x,y,selected ? 5 : 3,0,Math.PI*2);
    ctx.fillStyle = color(selected ? 'orange' : 'bg'); ctx.fill();
    ctx.strokeStyle = color('white'); ctx.lineWidth = 1.4; ctx.stroke();
  }
  points.forEach(p => dot(p,false));
  if (data[s.marker]) dot(data[s.marker],true);
  else if (!exampleMode()) dot({x:Number(s.x),y:Number(s.y)},true);
  ctx.font = '10px system-ui';
  ctx.fillStyle = color('bg');
  const unit = grid + ' m';
  ctx.fillRect(0,height-10,ctx.measureText(unit).width+5,10);
  ctx.fillStyle = color('white');
  ctx.fillText(unit,2,height - 2);
}
function gridPick(event) {
  const rect = $('.map').getBoundingClientRect();
  const x = (event.clientX-rect.left) * $('.map').clientWidth / rect.width;
  const y = (event.clientY-rect.top) * $('.map').clientHeight / rect.height;
  const data = mapData();
  let distance = exampleMode() ? Infinity : 8;
  s.marker = -1;
  data.forEach((p,i) => {
    const pixel = project(p);
    const d = Math.hypot(pixel.x-x,pixel.y-y);
    if (d <= distance) {s.marker=i;distance=d;}
  });
  if (!exampleMode()) setPosition(data[s.marker] || unproject(x,y));
  render();
}
function setPosition({x,y}) {
  s.x = String(x);
  s.y = String(y);
}
function recordPoint() {
  if (!active('listen')) return;
  const x = Number(s.x), y = Number(s.y);
  if (!validCoordinate('x',s.x) || !validCoordinate('y',s.y)) return notify(t('invalid'));
  const source = mapSource();
  const rssi = Math.max(-98,Math.round(signal(source, s.job.elapsed) - (isGeo() ? 0 : 3 * Math.hypot(x,y))));
  const points = s.mapData[mapKey()] ??= [];
  points.push({x,y,rssi,time:new Date().toISOString()});
  s.marker = points.length-1;
  const saved = store('measurements',s.mapData);
  log(`${source.name} · ${x},${y} · ${rssi} dBm`);
  render();
  notify(t(saved ? 'recorded' : 'noSave'));
}
function validCoordinate(key, text) {
  const limit = s.position === 'geo' ? (key === 'x' ? 180 : 90) : 1000000;
  return !!text.trim() && Number.isFinite(Number(text)) && Math.abs(Number(text)) <= limit;
}
function mapAction(action, value, event) {
  switch (action) {
    case 'record': return recordPoint();
    case 'grid': return gridPick(event);
    case 'zoomMap': s.mapZoom = s.mapZoom === 1 ? 2 : 1; break;
    case 'point': s.marker=Number(value); setPosition(historyPoints()[s.marker]); back(); return back();
    case 'survey': setOption('mapMode','survey'); return;
    case 'useGps':
      if (!gpsFix()) return notify(t('noGps'));
      setPosition({x:gpsData().lon, y:gpsData().lat}); s.marker=-1; break;
    case 'clearMap': return confirmAction('mapClear', () => {
      delete s.mapData[mapKey()]; s.marker = -1;
      store('measurements',s.mapData); render(); notify(t('removed'));
    });
    case 'mapCsv': return csv('map', [['time','radio','target','address','position','x','y','dBm'],
      ...historyPoints().map(p=>[p.time,s.radio,mapSource().name,mapSource().address,s.position,p.x,p.y,p.rssi])]);
    default: return;
  }
  render();
}
