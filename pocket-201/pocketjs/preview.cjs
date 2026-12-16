const fs = require("node:fs");
const path = require("node:path");

// Share the browser's offline state machine and view templates. Host I/O is
// supplied separately, so the preview only receives a clock and BAT readings.
function previewModule(root, bundle) {
  const source = name => fs.readFileSync(path.join(root, name + ".js"), "utf8");
  function part(code, start, end) {
    const a = code.indexOf(start), b = end ? code.indexOf(end, a + 1) : code.length;
    if (a < 0 || b <= a) throw new Error("Missing preview section " + start);
    return code.slice(a, b);
  }
  const app = source("app"), model = source("model"), maps = source("maps");
  const adapter = fs.readFileSync(path.join(__dirname, "preview.js"), "utf8");
  const views = source("views");
  return [
    'import { menuCanvas } from "./canvas.js";',
    'export function preview(clock, changeLanguage) {',
    part(bundle,"const groups = ","const aliases = "),
    part(bundle,"const sample = [","const paintField = "),
    'const tiles = '+JSON.stringify(require("node:vm").runInNewContext(source("icons")+";tiles.map(t=>t.slice(0,2))"))+';',
    part(model,"const t = ","const time = "),
    part(model,"const accessPoints = ","function download(").replace("s.logs.length > 5000","s.logs.length > 48")
      .replace("list.length > 80","list.length > 40"),
    part(views, "const btn = ", "function chargeIndicator()"),
    part(views, "function filtered()"),
    part(maps,"const mapChoices = ","function plotMap()"),
    'function projectMap(width,height) {',
    part(maps,'const latest = new Map(data.map(p => [p.x + \',\' + p.y,p]))', '  const power =').replace('const latest', 'const data = mapData(); const latest'),
    'return {points:points.map(project),marker:project(data[s.marker] || {x:Number(s.x),y:Number(s.y)}),scale}; }',
    part(maps,"function gridPick(").replace("points.push(", "if (points.length >= 48) points.shift(); points.push("),
    part(app,"function back()","function dialog("),
    part(app,"function confirmAction(","  const current = [...sheet.querySelectorAll"),
    'sheet.top = Math.max(0, choices(key).findIndex(([id])=>id===currentValue(key))*45-90); }',
    part(app,"function setOption(","function inputSheet("),
    part(app,"function accept(","function manual(").replace("new TextEncoder().encode(name).length","name.length"),
    part(app,"function act(","let ignoreClickUntil").replace("chromeLabels();","changeLanguage(language);"),
    adapter, '}'
  ].join("\n");
}

async function bakeMenu(page, source, labels, app, header, bundle) {
  // Bake the two fixed example backgrounds with the same browser interpolator.
  // Markers, taps, zoom and user measurements remain live on the device.
  const maps=await page.context().newPage();
  await maps.goto(page.url());
  await maps.setContent(bundle.replace("setInterval(updateJob,150);", `
    globalThis.mapBackground = id => {
      go(id);
      s.marker=-1;
      plotMap();
      const src=document.querySelector(".map canvas");
      const el=document.createElement("canvas");
      el.width=224;
      el.height=id==="map"?96:158;
      const ctx=el.getContext("2d");
      ctx.fillStyle="#202833";
      ctx.fillRect(0,0,el.width,el.height);
      ctx.drawImage(src,0,0,el.width,el.height);
      const pixels=ctx.getImageData(0,0,el.width,el.height).data;
      const words=[];
      for(let i=0;i<pixels.length;i+=4) {
        const rgb=(pixels[i]>>3)<<11 | (pixels[i+1]>>2)<<5 | (pixels[i+2]>>3);
        words.push((rgb>>8) | ((rgb&255)<<8));
      }
      return words;
    };`));
  await maps.waitForFunction(()=>!!globalThis.mapBackground,undefined,{timeout:4000});
  const example=await maps.evaluate(()=>["map","plot"].flatMap(globalThis.mapBackground));
  await maps.close();
  if(example.length!==224*(96+158)) throw new Error("Unexpected map size");
  const drawings = require("node:vm").runInNewContext(source +
    ';[...Object.keys(paths).map(k=>[k,icon(k,["next","down","search"].includes(k)?16:18)]),...tiles.map(([k])=>[k,tileIcon(k,20)])]');
  const letters = Array.from({length:95},(_,i)=>String.fromCharCode(i+32)).join("")+"—…≈·×−✓•±°›←";
  const chars = [...new Set(letters + Object.values(labels).flat().join(""))].join("");
  const result = await page.evaluate(async ({chars,letters,drawings})=>{
    const masks = [], index = [], widths = [], sets = [chars,chars,letters,letters];
    const icons = {};
    function save(canvas, ctx) {
      const {width:w,height:h} = canvas;
      const alpha = ctx.getImageData(0,0,w,h).data;
      index.push([masks.length,w,h]);
      for(let i=3;i<alpha.length;i+=8)
        masks.push((alpha[i]&240)|((alpha[i+4]||0)>>4));
    }
    for (const [face,set] of sets.entries()) {
      const size = [12,14,15,23][face], advances = [];
      for(const c of set) {
        const canvas=document.createElement("canvas");
        const ctx=canvas.getContext("2d",{willReadFrequently:true});
        const font=(face>=2?600:500)+" "+size+'px "PingFang SC",system-ui,sans-serif';
        ctx.font=font;
        const advance=Math.round(ctx.measureText(c).width);
        canvas.width=advance+2;
        canvas.height=size+4;
        ctx.font=font;
        ctx.fillText(c,1,Math.round(size*.87+2));
        advances.push(advance);
        save(canvas,ctx);
      }
      widths.push(advances);
    }
    for(const [name,svg] of drawings) {
      const img=new Image();
      img.src="data:image/svg+xml,"+encodeURIComponent(svg.replace("<svg ",'<svg xmlns="http://www.w3.org/2000/svg" '));
      await img.decode();
      const canvas=document.createElement("canvas");
      canvas.width=canvas.height=img.width;
      const ctx=canvas.getContext("2d");
      ctx.drawImage(img,0,0);
      icons[name]=index.length;
      save(canvas,ctx);
    }
    return {masks,index,icons,widths};
  },{chars,letters,drawings});
  const {masks,index,icons,widths}=result;
  const table = {chars,icons,widths};
  fs.writeFileSync(path.join(app,"glyphs.js"),"export const glyphs = "+JSON.stringify(table)+";\n");
  const rows = [];
  for(let i=0;i<masks.length;i+=128) rows.push(masks.slice(i,i+128).join(","));
  const mapRows=[];
  for(let i=0;i<example.length;i+=112) mapRows.push(example.slice(i,i+112).join(","));
  fs.writeFileSync(header,[
    "static const uint16_t example[] = {",mapRows.join(",\n"),"};",
    "static const struct { unsigned offset; unsigned char w, h; } glyphs[] = {",
    index.map(item=>"{"+item.join(",")+"}").join(",\n"), "};",
    "static const unsigned char masks[] = {",rows.join(",\n"),"};"
  ].join("\n"));
  console.log("Menu atlas",index.length,"glyphs,",masks.length,"bytes");
}

module.exports = {previewModule,bakeMenu};
