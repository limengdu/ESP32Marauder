const fs = require("node:fs");
const path = require("node:path");

async function bakeMenu(page, source, labels, app, header) {
  const drawings = require("node:vm").runInNewContext(source +
    ';[...Object.keys(paths).map(k=>[k,icon(k,["next","down"].includes(k)?16:18)]),...tiles.map(([k])=>[k,tileIcon(k,20)])]');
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
  fs.writeFileSync(header,[
    "static const struct { unsigned offset; unsigned char w, h; } glyphs[] = {",
    index.map(item=>"{"+item.join(",")+"}").join(",\n"), "};",
    "static const unsigned char masks[] = {",rows.join(",\n"),"};"
  ].join("\n"));
  console.log("Menu atlas",index.length,"glyphs,",masks.length,"bytes");
}

module.exports = {bakeMenu};
