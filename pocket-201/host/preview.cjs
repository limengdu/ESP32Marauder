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
const test = testClock || process.argv.includes('--test');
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
  await page.evaluate(preferences => {
    let changed = true;
    new MutationObserver(() => changed = true).observe(document.getElementById('screen'),
      { subtree:true, attributes:true, childList:true, characterData:true });
    document.addEventListener('scroll', () => changed = true, true);
    document.addEventListener('input', () => changed = true, true);
    window.takeChange = force => {
      if (!force && !changed) return null;
      changed = false;
      const values = {};
      for (const key of preferences) {
        const value = localStorage.getItem(key);
        if (value !== null) values[key] = value;
      }
      return {saved: JSON.stringify(values), language: document.documentElement.lang};
    };
  }, preferences);
  return page;
}

function controls(page) {
  let down = false, chain = Promise.resolve();
  return (type, x, y) => {
    chain = chain.then(async () => {
      if (type === 'cancel') {
        if (down) {
          await page.mouse.move(-1, -1);
          await page.mouse.up();
          down = false;
        }
        return;
      }
      if (!(x >= 0 && x < width && y >= 0 && y < height)) return;
      if (type === 'D') {
        if (down) await page.mouse.up();
        await page.mouse.move(x,y);
        await page.mouse.down();
        down = true;
      } else if (down) {
        await page.mouse.move(x,y);
        if (type === 'U') {
          await page.mouse.up();
          down = false;
          await page.mouse.move(-1,-1);
        }
      }
    }).catch(error => log('Input error', error.message));
    return chain;
  };
}

async function run() {
  if (!port) throw new Error('Pass the USB serial port as the first argument');
  fs.mkdirSync(local, {recursive:true});
  const { chromium, PNG } = browserTools();
  const browser = await chromium.launch({headless:true});
  let usb, closing = false;
  const close = () => { closing = true; };
  for (const signal of ['SIGTERM','SIGINT','SIGHUP']) process.on(signal, close);
  try {
    const page = await openPreview(browser);
    const session = await page.context().newCDPSession(page);
    const input = controls(page);
    let active = false, seq = 0, pending, previous, lastSend = 0, sent = 0, retries = 0, lastState = '';
    let lastLanguage = '';
    usb = spawn(process.env.PYTHON || 'python3', ['-u',path.join(__dirname,'usb.py'),port], {stdio:['pipe','pipe','inherit']});
    usb.on('error', e => { log(e.message); close(); });
    usb.on('exit', () => { if (!closing) {process.exitCode = 1; close();} });
    usb.stdin.on('error', close);
    const lines = createInterface({input:usb.stdout});
    lines.on('line', text => {
      if (text.startsWith('USB ')) {
        active = false;
        previous = pending = null;
        input('cancel');
        log(text);
        return;
      }
      const [prefix,kind,a,b,c] = text.split(' ');
      if (prefix !== 'P201') return;
      if (kind === 'READY' && +a === width && +b === height) {
        if (!active) {
          active = true;
          previous = pending = null;
          log('Device ready. Touch ACK:', c);
        }
      } else if (kind === 'RESYNC') {
        log('Retry requested');
        previous = pending = null;
        retries++;
      } else if (['OK','KEEP'].includes(kind) && pending && +a === pending.seq && +b === pending.crc) {
        previous = pending.pixels;
        if (kind === 'OK' && (++sent <= 5 || test || sent % 100 === 0))
          log('LCD frame', sent, 'CRC', b, 'bytes', pending.length, 'round trip ms', Date.now()-lastSend, 'paint ms', c);
        pending = null;
      } else if (['D','M','U'].includes(kind) && active && !test) {
        input(kind, +a, +b);
        if (kind === 'U') log('Touch completed');
      }
    });

    async function update(force = false) {
      if (!active || pending) return;
      const state = await page.evaluate(force => window.takeChange(force), force || !previous);
      if (state && state.language !== lastLanguage) {
        lastLanguage = state.language;
        log('Language', lastLanguage);
      }
      if (!test && state && state.saved !== lastState) {
        fs.writeFileSync(stateFile+'.tmp',state.saved,{mode:0o600});
        fs.renameSync(stateFile+'.tmp',stateFile);
        lastState = state.saved;
      }
      let pixels = previous;
      if (state || !pixels) {
        const { data } = await session.send('Page.captureScreenshot',{format:'png', optimizeForSpeed:true});
        const next = rgb565(PNG.sync.read(Buffer.from(data,'base64')));
        if (!previous || !next.equals(previous)) pixels = next;
      }
      if (!active || (pixels === previous && Date.now()-lastSend < 900)) return;
      const packet = encode(pixels,previous,++seq);
      pending = {seq,pixels,crc:packet.readUInt32LE(12),length:packet.length};
      lastSend = Date.now();
      usb.stdin.write(packet);
    }

    log('Waiting for display on',port);
    if (test) {
      async function check(selector, first = false) {
        const start = Date.now(), count = sent;
        await page.locator(selector).first().waitFor({timeout:2500});
        while (sent <= count && Date.now()-start < (first ? 12000 : 3200)) {
          await update(true);
          await delay(15);
        }
        if (sent === count) throw new Error('No LCD acknowledgement for '+selector);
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
      if (testClock) {
        await tap('go:ble');
        await check('[data-do="start:bleScan"]');
        const start = performance.now();
        await tap('start:bleScan');
        const stop = page.locator('#view [data-do="stop"]');
        if (!(await stop.innerText()).endsWith('00:30')) throw new Error('Expected a real-time 30 s timer');
        while (await stop.count()) {
          if (performance.now() - start > 33000) throw new Error('Timer exceeded 33 s');
          await update();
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
    while (!closing) {
      if (pending && Date.now()-lastSend > 1800) {
        previous = pending = null;
        retries++;
        log('Frame timeout', retries);
      }
      await update();
      await delay(28);
    }
  } finally {
    closing = true;
    usb?.stdin.end();
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode=1; });
