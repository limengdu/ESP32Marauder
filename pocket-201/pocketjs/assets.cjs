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
const bundle = fs.readFileSync(path.join(root,'index.html'),'utf8');
const labels = JSON.parse(bundle.match(/const labels = (.*);/)[1]);
const keys = JSON.parse(bundle.match(/const allTools = (\[[^\]]+\]);/)[1].replaceAll("'",'"'));
const curve = JSON.parse(bundle.match(/const chargeCurve = (\[[^\]]+\]);/)[1]);

async function generate() {
  const browser = await cachedBrowser().launch();
  try {
    const context = await browser.newContext({ viewport:{width:240,height:296}, offline:true });
    const page = await context.newPage();
    await page.goto(require('node:url').pathToFileURL(path.join(root,'index.html')).href+'?screen');
    const source = fs.readFileSync(path.join(root,'icons.js'),'utf8');
    const {previewModule,bakeMenu} = require('./preview.cjs');
    fs.writeFileSync(path.join(app,'preview.js'),previewModule(root,bundle));
    await bakeMenu(page,source,labels,app,process.argv[3],bundle);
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
    tiles.splice(12);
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
    const words = Object.fromEntries([...keys,...tiles.map(t=>t.key),'batVoltage','language','start','stop']
      .map(k=>[k,labels[k]]));
    Object.assign(words,require('./app/labels.json'));
    const code = {tiles,keys,words,curve,keymap};
    fs.writeFileSync(path.join(app,'catalog.ts'),Object.entries(code)
      .map(([name,value])=>'export const '+name+' = '+JSON.stringify(value)+';').join('\n')+'\n');
    fs.writeFileSync(path.join(app,'fonts.json'),JSON.stringify({
      fallback:['cjk.otf'], characters:Object.values(words).flat().join('')+'≈—×·:0123456789%+-'
    }));
  } finally { await browser.close(); }
}
generate().catch(error=>{console.error(error);process.exitCode=1;});
