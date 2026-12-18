import { renderSignalPlot } from './signal-plot.js?v=3';

// Display-only example coordinates (metres) and signal levels (dBm).
// 示例仅用于展示，坐标单位为米，信号强度单位为 dBm。
const EXAMPLE = [
  [0, 0, -63], [4, 0, -58], [8, 0, -72], [12, 0, -83],
  [0, 3, -50], [3, 3, -41], [6, 3, -55], [9, 3, -72], [12, 3, -81],
  [0, 6, -54], [3, 6, -48], [6, 6, -61], [9, 6, -68], [12, 6, -75],
].map(([x, y, rssi], index) => ({ x, y, rssi, time: new Date(Date.UTC(2000, 0, 1, 0, index)).toISOString() }));

const STORAGE_PREFIX = 'xiao.signal-map.v1.';
const ADDRESS = /^(?:[\da-f]{2}:){5}[\da-f]{2}$/i;
const byId = (id) => document.getElementById(`map-${id}`);

function validPosition(system, x, y) {
  return Number.isFinite(x) && Number.isFinite(y) &&
    (system === 'geo' ? Math.abs(x) <= 180 && Math.abs(y) <= 90
      : system === 'indoor' && Math.abs(x) <= 1000000 && Math.abs(y) <= 1000000);
}

function validSignal(radio, rssi) {
  return Number.isInteger(rssi) && rssi >= -127 && rssi <= (radio === 'ble' ? 20 : 0);
}

function validPoint(p) {
  return p && ['wifi', 'ble'].includes(p.radio) && typeof p.address === 'string' && ADDRESS.test(p.address) &&
    typeof p.name === 'string' && validSignal(p.radio, p.rssi) &&
    validPosition(p.system, p.x, p.y) && Number.isFinite(Date.parse(p.time));
}

/** Pair the next matching radio observation with the position of an explicit recording request. */
export function setupSignalMap({ translate: t, exportCsv, scan, stop }) {
  const radio = byId('radio');
  const target = byId('target');
  const position = byId('position');
  const x = byId('x');
  const y = byId('y');
  const points = new Map();
  const live = { wifi: new Map(), ble: new Map() };
  let device = {};
  let pending = null;
  let message = '';
  let params = {};
  let optionsDirty = true;
  let plotDirty = true;
  let example = new URLSearchParams(location.search).get('map') === 'example';
  let setPlotPosition;
  let positionEdited = false;
  x.value = y.value = '0';
  let storageFailed = false;
  let lastReading = null;
  const system = () => position.value === 'indoor' ? 'indoor' : 'geo';
  const listening = () => device.ready && device.task === 'scanning' &&
    device.taskKind === (radio.value === 'wifi' ? 'beacon' : 'bleSurvey');
  const currentPoints = () => [...points.values()].filter((p) =>
    p.radio === radio.value && p.address === target.value && p.system === system()).sort((a, b) => a.time.localeCompare(b.time));

  function loadPoint(key, value) {
    if (!key?.startsWith(STORAGE_PREFIX)) return;
    if (value === null) points.delete(key);
    else {
      try {
        const point = JSON.parse(value);
        if (validPoint(point)) points.set(key, point);
      } catch { return; }
    }
    optionsDirty = plotDirty = true;
  }

  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(STORAGE_PREFIX)) loadPoint(key, localStorage.getItem(key));
    }
  } catch { storageFailed = true; }
  window.addEventListener('storage', (event) => {
    if (event.key === null) { points.clear(); optionsDirty = plotDirty = true; }
    else loadPoint(event.key, event.newValue);
    render();
  });

  function updateOptions() {
    const previous = target.value;
    const names = new Map(live[radio.value]);
    let latest;
    for (const p of points.values()) {
      if (p.radio !== radio.value) continue;
      if (!names.get(p.address)) names.set(p.address, p.name);
      if (p.system === system() && (!latest || latest.time < p.time)) latest = p;
    }
    const options = [...names].map(([address, name]) => [address, name ? `${name} · ${address}` : address]);
    options.sort((a, b) => a[1].localeCompare(b[1]));
    target.replaceChildren(new Option(t('mapPick'), ''), ...options.map(([address, label]) => new Option(label, address)));
    if (names.has(previous)) target.value = previous;
    else if (latest) target.value = latest.address;
    if (target.value !== previous) plotDirty = true;
    optionsDirty = false;
  }

  function renderPoints() {
    const visible = currentPoints();
    byId('count').textContent = t('mapCount', { count: visible.length });
    byId('export').disabled = byId('clear').disabled = !visible.length;
    const pngBtn = byId('export-png');
    if (pngBtn) pngBtn.disabled = !example && !visible.length;
    byId('details').hidden = example || !visible.length;
    byId('tools').hidden = byId('history').hidden = example;
    byId('view-live').setAttribute('aria-pressed', String(!example));
    byId('view-example').setAttribute('aria-pressed', String(example));
    const source = live[radio.value].get(target.value) || visible.findLast((point) => point.name)?.name || target.value;
    setPlotPosition = renderSignalPlot(byId('plot'), example ? EXAMPLE : visible, example ? 'indoor' : system(), t, {
      example,
      title: example ? t('mapExamplePlan') : source || t('mapViewLive'),
      onPick: !example && system() === 'indoor' ? (east, north) => {
        if (pending) return;
        x.value = east;
        y.value = north;
        finish();
        positionEdited = true;
        setPlotPosition?.(east, north, true);
        render();
      } : null,
    });
    setPlotPosition(x.valueAsNumber, y.valueAsNumber, positionEdited);
    const labelX = t(system() === 'indoor' ? 'mapX' : 'mapLon');
    const labelY = t(system() === 'indoor' ? 'mapY' : 'mapLat');
    byId('x-label').textContent = byId('col-x').textContent = labelX;
    byId('y-label').textContent = byId('col-y').textContent = labelY;
    byId('rows').replaceChildren(...visible.slice().reverse().map((p) => {
      const row = document.createElement('tr');
      for (const value of [new Date(p.time).toLocaleString(device.locale), p.x, p.y, p.rssi]) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      }
      return row;
    }));
    plotDirty = false;
  }

  function render() {
    if (optionsDirty) updateOptions();
    if (plotDirty) renderPoints();
    const active = listening();
    const idle = device.task === 'idle';
    const automatic = position.value === 'browser';
    const coordsValid = automatic || validPosition(system(), x.valueAsNumber, y.valueAsNumber);
    byId('coordinates').hidden = automatic;
    byId('scan').textContent = t(active ? 'mapStop' : 'mapListen');
    byId('scan').disabled = !device.ready || device.busy || (!active && !idle);
    byId('view-example').disabled = !!pending;
    byId('record').disabled = example || !active || device.busy || !target.value || !coordsValid || !!pending;
    radio.disabled = !!device.ready && !idle;
    target.disabled = position.disabled = x.disabled = y.disabled = !!pending;
    const hint = !device.ready ? 'mapConnect' : !active ? (idle ? 'mapStartHint' : 'mapOtherTask')
      : !target.value ? 'mapSelectHint' : !coordsValid ? 'mapCoordHint' : system() === 'indoor' ? 'mapReady' : 'mapReadyGeo';
    let text = t(message || hint, params);
    if (active && lastReading) text += ` · ${t('mapLatest', { rssi: lastReading.rssi, time: new Date(lastReading.time).toLocaleTimeString(device.locale) })}`;
    if (storageFailed) text += ` ${t('mapStorageFailed')}`;
    if (byId('status').textContent !== text) byId('status').textContent = text;
  }

  function finish(key = '', values = {}) {
    clearTimeout(pending?.timer);
    pending = null;
    message = key;
    params = values;
  }

  // Each saved point has its own key so simultaneous tabs can append independently.
  // 每个测点独立保存，多个标签页可同时追加。
  function save(sample) {
    const key = STORAGE_PREFIX + crypto.randomUUID();
    points.set(key, sample);
    try { localStorage.setItem(key, JSON.stringify(sample)); }
    catch { storageFailed = true; }
    plotDirty = true;
    finish('mapRecorded', { rssi: sample.rssi, x: sample.x, y: sample.y });
  }

  function observe(kind, mac, rawName, rssi, channel = null) {
    if (!ADDRESS.test(mac) || !validSignal(kind, rssi)) return;
    const address = mac.toLowerCase();
    const name = (rawName || '').trim().slice(0, 80);
    const sources = live[kind];
    if (!sources.has(address) || (name && sources.get(address) !== name)) {
      sources.set(address, name || sources.get(address) || '');
      if (radio.value === kind) optionsDirty = true;
    }
    if (radio.value !== kind || target.value !== address) return;
    const time = Date.now();
    lastReading = { rssi, time };
    if (!pending?.coords || !listening() || pending.address !== address || device.busy) return;
    const { coords, source } = pending;
    save({ radio: kind, address, name: sources.get(address), channel, rssi, time: new Date(time).toISOString(),
      system: system(), source, ...coords });
  }

  function record() {
    if (byId('record').disabled || pending) return;
    const request = { address: target.value, source: position.value, coords: null, timer: 0 };
    pending = request;
    const waitForSignal = (coords) => {
      if (pending !== request) return;
      if (!validPosition(system(), coords.x, coords.y)) { finish('mapLocationFailed'); render(); return; }
      request.coords = coords;
      message = 'mapWaiting';
      request.timer = setTimeout(() => { if (pending === request) { finish('mapTimeout'); render(); } }, 30000);
      render();
    };
    if (position.value !== 'browser') { waitForSignal({ x: x.valueAsNumber, y: y.valueAsNumber }); return; }
    message = 'mapLocating';
    render();
    const failed = () => { if (pending === request) { finish('mapLocationFailed'); render(); } };
    if (!navigator.geolocation) { failed(); return; }
    navigator.geolocation.getCurrentPosition((fix) => {
      if (Date.now() - fix.timestamp > 15000) { failed(); return; }
      waitForSignal({ x: fix.coords.longitude, y: fix.coords.latitude, accuracy: fix.coords.accuracy });
    }, failed, { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 });
  }

  for (const mode of ['live', 'example']) {
    byId(`view-${mode}`).addEventListener('click', () => {
      if (pending || example === (mode === 'example')) return;
      example = mode === 'example';
      plotDirty = true;
      render();
    });
  }
  byId('record').addEventListener('click', record);
  byId('scan').addEventListener('click', () => {
    finish();
    if (listening()) stop();
    else scan(radio.value);
    render();
  });
  for (const field of [radio, target, position, x, y]) {
    field.addEventListener(field === x || field === y ? 'input' : 'change', () => {
      finish();
      if (field === radio) { target.value = ''; optionsDirty = true; }
      if (field === position) x.value = y.value = system() === 'indoor' ? '0' : '';
      positionEdited = field === x || field === y;
      if (positionEdited) setPlotPosition?.(x.valueAsNumber, y.valueAsNumber, true);
      else plotDirty = true;
      if (field === radio || field === target) lastReading = null;
      render();
    });
  }
  byId('export').addEventListener('click', () => {
    const rows = currentPoints();
    if (!rows.length) return;
    const axes = system() === 'geo' ? ['Longitude', 'Latitude'] : ['X (m)', 'Y (m)'];
    exportCsv('xiao-signal-map', [['Time (UTC)', 'Radio', 'Address', 'Name', 'Channel', 'RSSI (dBm)', 'Coordinate system', ...axes, 'Source', 'Accuracy (m)'],
      ...rows.map((p) => [p.time, p.radio, p.address, p.name, p.channel, p.rssi, p.system, p.x, p.y, p.source, p.accuracy])]);
  });
  byId('export-png')?.addEventListener('click', () => {
    const stage = byId('plot')?.querySelector('.signal-plot-stage');
    const heat = stage?.querySelector('canvas');
    const svgEl = stage?.querySelector('svg');
    if (!stage || !svgEl) return;
    const rect = stage.getBoundingClientRect();
    const w = Math.max(480, Math.round(rect.width * 2));
    const h = Math.max(300, Math.round(rect.height * 2));
    const padTop = 56;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h + padTop;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#f8faf6';
    ctx.fillRect(0, 0, out.width, out.height);
    const titleEl = byId('plot')?.querySelector('.signal-plot-head strong');
    ctx.fillStyle = '#1b3124';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText(titleEl?.textContent || 'XIAO Signal Map', 20, 36);
    if (heat) ctx.drawImage(heat, 0, padTop, w, h);
    const clone = svgEl.cloneNode(true);
    clone.querySelectorAll('.field-cursor').forEach((n) => n.remove());
    const xml = new XMLSerializer().serializeToString(clone);
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, padTop, w, h);
      const url = out.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `xiao-signal-map-${new Date().toISOString().slice(0, 10)}.png`;
      document.body.append(a);
      a.click();
      a.remove();
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  });
  byId('clear').addEventListener('click', () => {
    if (!window.confirm(t('mapConfirmClear', { target: target.value }))) return;
    for (const [key, p] of points) {
      if (p.address !== target.value || p.radio !== radio.value || p.system !== system()) continue;
      try { localStorage.removeItem(key); } catch { storageFailed = true; }
      points.delete(key);
    }
    finish();
    optionsDirty = plotDirty = true;
    render();
  });

  return {
    observe,
    update(next) {
      if (device.locale !== next.locale || device.translations !== next.translations) optionsDirty = plotDirty = true;
      device = next;
      if (!listening()) {
        if (pending) finish('mapCancelled');
        lastReading = null;
      }
      render();
    },
    scanFailed(key) { finish(key); render(); },
    resetLive() {
      live.wifi.clear(); live.ble.clear(); lastReading = null;
      finish();
      optionsDirty = true;
    },
    importHandheldPoints(items) {
      if (!Array.isArray(items) || !items.length) return 0;
      let added = 0;
      let firstTarget = '';
      let firstSys = '';
      const baseMs = Date.now() - 60000;
      items.forEach((it, idx) => {
        const address = String(it?.bssid || '').toLowerCase();
        const sys = it?.mode === 'geo' ? 'geo' : 'indoor';
        const rssi = Number(it?.rssi);
        const xVal = Number(it?.x);
        const yVal = Number(it?.y);
        if (!ADDRESS.test(address) || !validSignal('wifi', rssi) || !validPosition(sys, xVal, yVal)) return;
        const time = new Date(baseMs + (Number(it?.ts) || idx) * 1000).toISOString();
        const point = {
          radio: 'wifi',
          address,
          name: String(it?.ssid || ''),
          channel: Number(it?.channel) || 0,
          rssi,
          system: sys,
          x: xVal,
          y: yVal,
          source: 'handheld',
          time,
        };
        const key = `${STORAGE_PREFIX}hh.${address}.${sys}.${xVal}.${yVal}`;
        points.set(key, point);
        try { localStorage.setItem(key, JSON.stringify(point)); } catch { storageFailed = true; }
        if (!firstTarget) {
          firstTarget = address;
          firstSys = sys;
        }
        added++;
      });
      if (added > 0) {
        example = false;
        radio.value = 'wifi';
        if (firstSys) position.value = firstSys;
        optionsDirty = true;
        updateOptions();
        if (firstTarget && !currentPoints().length) target.value = firstTarget;
        plotDirty = true;
        render();
      }
      return added;
    },
    allPoints() {
      return [...points.values()].sort((a, b) => a.time.localeCompare(b.time));
    },
  };
}
