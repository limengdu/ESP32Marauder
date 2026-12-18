const fs = require('node:fs');
const path = require('node:path');
const { homedir } = require('node:os');
const app = process.argv[2];
const root = path.resolve(__dirname,'../../xiao-console/pocket');
const npx = path.join(homedir(),'.npm','_npx');
const paths = [__dirname];
if (fs.existsSync(npx)) paths.push(...fs.readdirSync(npx).map(dir=>path.join(npx,dir)));
function cachedBrowser() {
  for (const dir of paths) {
    try {
      const { chromium } = require(require.resolve('playwright',{paths:[dir]}));
      if (fs.existsSync(chromium.executablePath())) return chromium;
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
    }
  }
  throw new Error('No cached Chromium for Playwright');
}
const words = require('./app/labels.json');
const captions = {...words,...require('./cards.json')};
const keys = ['wifi','myWifi','channelControl','markedMonitor','clients','channel','detect','dual','zigbee','map','motion','ble','capture','signal','lan','gps','console','device','network','clock','language'];
const curve = [3306,3687,3741,3775,3793,3821,3884,3945,4008,4086,4177];
const pocketTiles = [
  ['clients','purple','<circle cx="13" cy="12" r="4.5"/><path d="M5 29c0-4.4 3.6-8 8-8s8 3.6 8 8"/><circle cx="25" cy="14" r="3.5" opacity=".75"/><path d="M22 29c1.2-3.2 4-5.4 7-5.4 2.2 0 4 .9 5 2.4" opacity=".75"/>'],
  ['detect','orange','<path d="M18 3L5 8v10c0 8.5 5.6 13.5 13 15 7.4-1.5 13-6.5 13-15V8z" fill="currentColor" opacity=".2"/><path d="M18 3L5 8v10c0 8.5 5.6 13.5 13 15 7.4-1.5 13-6.5 13-15V8z"/><path d="M18 11v8" stroke-width="3.2"/><circle cx="18" cy="24" r="1.8" fill="currentColor" stroke="none"/>'],
  ['channel','aqua','<path d="M8 6v24M18 6v24M28 6v24" opacity=".45"/><circle cx="8" cy="13" r="3.5" fill="currentColor"/><circle cx="18" cy="23" r="3.5" fill="currentColor"/><circle cx="28" cy="11" r="3.5" fill="currentColor"/>'],
  ['myWifi','green','<path d="M4 13Q18 2 32 13M9 19q9-7 18 0M14 25q4-3 8 0" stroke-width="3.4"/><circle cx="18" cy="30" r="2.3" fill="currentColor" stroke="none"/><path d="M24 5l2.2 2.2L31 3" stroke-width="2.6"/>'],
  ['zigbee','aqua','<polygon points="18,4 29,10.5 29,23.5 18,30 7,23.5 7,10.5" fill="currentColor" opacity=".18"/><polygon points="18,4 29,10.5 29,23.5 18,30 7,23.5 7,10.5"/><path d="M12 12h12l-12 10h12" stroke-width="2.4"/>'],
];
const tileOrder = ['wifi','dual','clients','ble','map','signal','lan','capture','motion','detect','channel','zigbee','myWifi','console','device'];

async function generate() {
  const browser = await cachedBrowser().launch();
  try {
    const context = await browser.newContext({ viewport:{width:240,height:296}, offline:true });
    const page = await context.newPage();
    await page.addStyleTag({content:fs.readFileSync(path.join(root,'pocket.css'),'utf8')});
    const rawSource = fs.readFileSync(path.join(root,'icons.js'),'utf8');
    const menuSource = rawSource + `\n;(() => { const extra = ${JSON.stringify(pocketTiles)}; for (const item of extra) { const idx = tiles.findIndex(t => t[0] === item[0]); if (idx >= 0) tiles[idx] = item; else tiles.push(item); } })();\n`;
    const source = menuSource + `\n;(() => { const order = ${JSON.stringify(tileOrder)}; const ordered = order.map(id => tiles.find(t => t[0] === id)).filter(Boolean); tiles.length = 0; tiles.push(...ordered); })();\n`;
    const {bakeMenu} = require('./preview.cjs');
    fs.copyFileSync(path.join(__dirname,'preview.js'),path.join(app,'preview.js'));
    await bakeMenu(page,menuSource,captions,app,process.argv[3]);
    const drawings = require('node:vm').runInNewContext(source+'; [...tiles.map(([key,tone])=>[key,tone,tileIcon(key)]),["home","white",icon("home",18)],["language","purple",icon("language",24)],["clock","orange",icon("wait",24)],["swipe","aqua",icon("swipe",24)]]');
    const icons = await page.evaluate(async tiles => {
      const styles = getComputedStyle(document.documentElement);
      const results = [];
      for (const [key,tone,drawing] of tiles) {
        const color = styles.getPropertyValue('--'+tone).trim();
        const svg = drawing.replace('<svg ','<svg xmlns="http://www.w3.org/2000/svg" ')
          .replaceAll('currentColor',color).replaceAll('var(--'+tone+')',color).replaceAll('var(--panel)',styles.getPropertyValue('--panel'));
        const image = new Image();
        image.src = 'data:image/svg+xml,'+encodeURIComponent(svg);
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        canvas.getContext('2d').drawImage(image,0,0,32,32);
        results.push({key,color,bg:styles.getPropertyValue('--tile-'+tone).trim(),data:canvas.toDataURL().split(',')[1]});
      }
      return results;
    },drawings);
    const tiles = icons.map(({key,color,bg,data})=>{
      const file = key+'.png';
      fs.writeFileSync(path.join(app,file),Buffer.from(data,'base64'));
      return {key,color,bg,file};
    });
    tiles.splice(tileOrder.length);
    const keymap = require('./app/keymap.json');
    const keyboards = await page.evaluate(layouts => layouts.map(layout=>{
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 128;
      const ctx = canvas.getContext('2d');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      layout.forEach((row,y)=>[...row].forEach((letter,x)=>{
        ctx.fillStyle = '#171f29';
        ctx.beginPath();
        ctx.roundRect(24*x+1,43*y+2,22,39,6);
        ctx.fill();
        ctx.fillStyle = '#f5f8fc';
        ctx.font = '600 17px sans-serif';
        ctx.fillText(letter,x*24+12,y*43+22);
      }));
      return canvas.toDataURL().split(',')[1];
    }),keymap);
    keyboards.forEach((data,i)=>fs.writeFileSync(path.join(app,'keys'+i+'.png'),Buffer.from(data,'base64')));
    const code = {tiles,keys,words,curve,keymap,captions};
    fs.writeFileSync(path.join(app,'catalog.ts'),Object.entries(code)
      .map(([name,value])=>'export const '+name+' = '+JSON.stringify(value)+';').join('\n')+'\n');
    fs.writeFileSync(path.join(app,'fonts.json'),JSON.stringify({
      fallback:['cjk.otf'], characters:Object.values(words).flat().join('')+'≈—×·:0123456789%+-'
    }));
  } finally { await browser.close(); }
}
generate().catch(error=>{console.error(error);process.exitCode=1;});
