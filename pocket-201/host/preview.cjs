const fs = require('node:fs');
const path = require('node:path');
const { homedir } = require('node:os');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const { width, height, rgb565, encode } = require('./frame.cjs');

const root = path.resolve(__dirname, '..');
const preview = path.resolve(root, '../xiao-console/pocket/index.html');
const local = path.join(root, '.local');
const port = process.argv[2];
const testClock = process.argv.includes('--test-clock');
const testPerf = process.argv.includes('--test-perf');
const testBattery = process.argv.includes('--test-battery');
const test = testClock || testPerf || testBattery || process.argv.includes('--test');
const stateFile = path.join(local, 'preferences.json');
const preferences = ['pocket.language', 'pocket.font', 'pocket.measurements'];
const log = (...args) => console.log(new Date().toISOString(), ...args);

function browserTools() {
  const npx = path.join(homedir(), '.npm', '_npx');
  const roots = [root];
  if (fs.existsSync(npx)) roots.push(...fs.readdirSync(npx).map(dir => path.join(npx, dir)));
  for (const dir of roots) {
    try {
      const { chromium } = require(require.resolve('playwright', { paths: [dir] }));
      const core = path.dirname(require.resolve('playwright-core/package.json', { paths: [dir] }));
      const { PNG } = require(path.join(core,'lib/utilsBundle.js'));
      if (PNG?.sync && fs.existsSync(chromium.executablePath())) return { chromium, PNG };
    } catch (e) {
      if (e.code !== 'MODULE_NOT_FOUND') throw e;
    }
  }
  throw new Error('Could not locate Playwright with cached Chromium');
}

async function openPreview(browser) {
  const page = await browser.newPage({
    viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce', offline: true,
  });
  const initial = !test && fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile,'utf8')) : {};
  await page.addInitScript(({ initial, preferences }) => {
    for (const key of preferences) if (key in initial) localStorage.setItem(key, initial[key]);
  }, { initial, preferences });
  page.on('download', async item => {
    const dir = path.join(root, 'exports');
    const name = path.basename(item.suggestedFilename());
    if (!/^demo-[a-z-]+\.(?:csv|pcap|txt)$/.test(name)) return;
    fs.mkdirSync(dir, { recursive:true });
    await item.saveAs(path.join(dir, Date.now()+'-'+name));
    log('Saved',name);
  });
  page.on('pageerror', error => console.error(error));
  await page.goto(pathToFileURL(preview).href+'?screen');
  await page.waitForSelector('.tile', { timeout:5000 });
  return page;
}

function controls(session) {
  let down = false, last, move, chain = Promise.resolve();
  const mouse = (type, x, y) => session.send('Input.dispatchMouseEvent', {
    type, x, y, button:'left', buttons:type === 'mouseReleased' ? 0 : 1,
    clickCount:type === 'mouseMoved' ? 0 : 1,
  });
  return (type, x, y) => {
    if (type !== 'cancel' && !(x >= 0 && x < width && y >= 0 && y < height)) return;
    if (type === 'M' && move) {
      move.x = x;
      move.y = y;
      return chain;
    }
    const point = { x, y };
    move = type === 'M' ? point : null;
    chain = chain.then(async () => {
      if (move === point) move = null;
      if (type === 'cancel' || type === 'D') {
        if (down) {
          await session.send('Runtime.evaluate', { expression:"window.dispatchEvent(new PointerEvent('pointercancel'))" });
          await mouse('mouseReleased',-1,-1);
          down = false;
        }
        if (type === 'cancel') return;
        await mouse('mousePressed',x,y);
        down = true;
      } else if (down) {
        if (last.x !== point.x || last.y !== point.y) await mouse('mouseMoved',point.x,point.y);
        if (type === 'U') {
          await mouse('mouseReleased',x,y);
          down = false;
        }
      }
      last = point;
    }).catch(error => log('Input error', error.message));
    return chain;
  };
}

async function observe(page, invalidate) {
  await page.exposeFunction('screenChanged',invalidate);
  await page.evaluate(preferences => {
    let last = '';
    function changed() {
      const values = {};
      for (const key of preferences) {
        const value = localStorage.getItem(key);
        if (value !== null) values[key] = value;
      }
      const saved = JSON.stringify(values);
      window.screenChanged(saved === last ? null : saved, document.documentElement.lang);
      last = saved;
    }
    new MutationObserver(entries => {
      if (entries.some(entry => !entry.target.classList?.contains('scroll-mark'))) changed();
    }).observe(document.getElementById('screen'),
      { subtree:true, attributes:true, childList:true, characterData:true });
    for (const name of ['scroll','input','pointerdown','pointerup','pointercancel'])
      window.addEventListener(name,changed,true);
    changed();
  }, preferences);
}

async function run() {
  if (!port) throw new Error('Pass the USB serial port as the first argument');
  fs.mkdirSync(local, {recursive:true});
  const { chromium, PNG } = browserTools();
  const browser = await chromium.launch({headless:true});
  let usb, timer, closing = false;
  const close = () => { closing = true; };
  for (const signal of ['SIGTERM','SIGINT','SIGHUP']) process.on(signal, close);
  try {
    const page = await openPreview(browser);
    const session = await page.context().newCDPSession(page);
    const input = controls(session);
    let active = false, seq = 0, pending, previous, latest, lastSend = 0, sent = 0, lastAck = 0;
    let canMove = false, dirty = true, capturing = false, lastLanguage = '';
    let lastBattery = 0, voltage = null;

    function setBattery(mv) {
      if (voltage === mv) return;
      voltage = mv;
      page.evaluate(value => {
        window.dispatchEvent(new CustomEvent('pocket-voltage',{detail:value}));
      },mv).catch(error => { if (!closing) log('Voltage update error',error.message); });
    }

    function send() {
      if (!active || closing || pending || !latest) return;
      const pixels = previous && previous.equals(latest) ? previous : latest;
      if (pixels === previous && Date.now()-lastSend < 900) return;
      const packet = encode(pixels,previous,++seq,canMove);
      pending = {seq,pixels,crc:packet.readUInt32LE(12),length:packet.length};
      lastSend = Date.now();
      usb.stdin.write(packet);
    }

    // The browser can prepare a newer image while the panel paints the one in flight.
    async function capture() {
      if (capturing || !active || closing) return;
      capturing = true;
      try {
        while (dirty && active && !closing) {
          dirty = false;
          const { data } = await session.send('Page.captureScreenshot',{format:'png', optimizeForSpeed:true});
          latest = rgb565(PNG.sync.read(Buffer.from(data,'base64')));
          send();
        }
      } catch (error) {
        if (!closing) {
          log('Capture error', error.message);
          dirty = true;
        }
      } finally {
        capturing = false;
      }
    }

    await observe(page,(saved,language) => {
      if (language !== lastLanguage) {
        lastLanguage = language;
        log('Language', language);
      }
      if (!test && saved) {
        fs.writeFileSync(stateFile+'.tmp',saved,{mode:0o600});
        fs.renameSync(stateFile+'.tmp',stateFile);
      }
      dirty = true;
      capture();
    });
    usb = spawn(process.env.PYTHON || 'python3', ['-u',path.join(__dirname,'usb.py'),port], {stdio:['pipe','pipe','inherit']});
    usb.on('error', e => { log(e.message); close(); });
    usb.on('exit', () => { if (!closing) {process.exitCode = 1; close();} });
    usb.stdin.on('error', close);
    const lines = createInterface({input:usb.stdout});
    lines.on('line', text => {
      if (text.startsWith('USB ')) {
        active = false;
        previous = pending = latest = null;
        setBattery(null);
        input('cancel');
        log(text);
        return;
      }
      const [prefix,kind,a,b,c,d] = text.split(' ');
      if (prefix !== 'P201') return;
      if (kind === 'READY' && +a === width && +b === height) {
        if (!active) {
          active = dirty = true;
          canMove = d === 'MOVE';
          previous = pending = null;
          capture();
          log('Device ready. Touch ACK:', c);
        }
      } else if (kind === 'BAT' && active && previous) {
        // The first frame acknowledgement separates live data from the USB backlog.
        const mv = Number(a), spread = Number(b);
        const valid = /^\d{4}$/.test(a) && mv >= 2000 && mv <= 4400 &&
                      /^\d{1,3}$/.test(b) && spread <= 100 && c === undefined;
        if (!lastBattery || test || valid !== (voltage !== null))
          log('BAT mV',mv,'spread mV',spread,'valid',valid);
        lastBattery = performance.now();
        setBattery(valid ? mv : null);
      } else if (kind === 'RESYNC') {
        log('Retry requested');
        previous = pending = null;
        send();
      } else if (['OK','KEEP'].includes(kind) && pending && +a === pending.seq && +b === pending.crc) {
        previous = pending.pixels;
        if (kind === 'OK') lastAck = performance.now();
        if (kind === 'OK' && (++sent <= 5 || test || sent % 100 === 0))
          log('LCD frame', sent, 'CRC', b, 'bytes', pending.length, 'round trip ms', Date.now()-lastSend, 'paint ms', c, 'decode ms', d);
        pending = null;
        send();
      } else if (['D','M','U'].includes(kind) && active && !test) {
        input(kind, +a, +b);
        if (kind === 'U') log('Touch completed');
      }
    });

    timer = setInterval(() => {
      if (voltage !== null && performance.now()-lastBattery > 7000) setBattery(null);
      if (pending && Date.now()-lastSend > 1800) {
        previous = pending = null;
        log('Frame timeout');
      }
      if (dirty) capture();
      else send();
    },250);

    log('Waiting for display on',port);
    if (test) {
      const settled = () => !dirty && !capturing && !pending && latest && previous?.equals(latest);
      async function check(selector, first = false) {
        await page.locator(selector).first().waitFor({timeout:2500});
        const limit = Date.now() + (first ? 12000 : 3200);
        dirty = true;
        await capture();
        while (Date.now() < limit) {
          if (settled()) return;
          await delay(5);
        }
        throw new Error('No LCD acknowledgement for '+selector);
      }
      async function tap(action) {
        const button = page.locator('#view [data-do="'+action+'"]').first();
        await button.scrollIntoViewIfNeeded({timeout:2000});
        const box = await button.boundingBox();
        const xy = [Math.floor(box.x+box.width/2),Math.floor(box.y+box.height/2)];
        await input('D',...xy);
        await input('U',...xy);
      }
      await check('.tile',true);
      if (testBattery) {
        const limit = Date.now()+7000;
        while (voltage === null && Date.now()<limit) await delay(25);
        if (voltage === null) throw new Error('No stable BAT reading');
        async function verifyBattery(selector) {
          await check(selector);
          const reading = await page.locator(selector).innerText();
          const valid = selector === '.status .battery'
            ? /^≈(100|[1-9]?\d)%$/.test(reading)
            : reading === (voltage/1000).toFixed(2)+' V';
          if (voltage === null || !valid)
            throw new Error('Unexpected BAT reading: '+reading);
          log('LCD BAT',selector,reading,'from mV',voltage);
        }
        await verifyBattery('.status .battery');
        await tap('page:1');
        await check('[data-do="go:device"]');
        await tap('go:device');
        await verifyBattery('.battery-detail [data-voltage]');
        await tap('language');
        await verifyBattery('.battery-detail [data-voltage]');
        await tap('back');
        await verifyBattery('.status .battery');
        return;
      }
      if (testPerf) {
        await require('./test_perf.cjs')(page,input,settled,()=>({sent,lastAck}));
        return;
      }
      if (testClock) {
        await tap('go:ble');
        await check('[data-do="start:bleScan"]');
        const start = performance.now();
        await tap('start:bleScan');
        const stop = page.locator('#view [data-do="stop"]');
        if (!(await stop.innerText()).endsWith('00:30')) throw new Error('Expected a real-time 30 s timer');
        while (await stop.count()) {
          if (performance.now() - start > 33000) throw new Error('Timer exceeded 33 s');
          await delay(20);
        }
        const elapsed = performance.now() - start;
        if (pending) {
          const limit = performance.now() + 2000;
          while (pending && performance.now() < limit) await delay(15);
        }
        await check('[data-do="start:bleScan"]');
        log('30 s timer completed in ms', Math.round(elapsed), 'LCD update confirmed in ms', Math.round(performance.now()-start));
        if (elapsed < 30000 || elapsed > 31000) throw new Error('Timer drift exceeds tolerance');
        return;
      }
      await tap('go:map');
      await check('.map canvas');
      await tap('back');
      await check('.tile');
      await input('D',207,130);
      await input('M',126,130);
      await input('U',44,130);
      await check('[data-do="go:device"]');
      await tap('go:device');
      await check('#view [data-do="language"]');
      await tap('language');
      await check('html[lang="en"] #view h1');
      await tap('language');
      await check('html[lang="zh-CN"] #view h1');
      await tap('back');
      await check('[data-do="go:gps"]');
      await tap('page:0');
      await check('[data-do="go:wifi"]');
      log('USB display verification complete:',sent,'frames');
      return;
    }
    while (!closing) await delay(100);
  } finally {
    clearInterval(timer);
    closing = true;
    usb?.stdin.end();
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });
