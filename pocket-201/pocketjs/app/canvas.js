import { glyphs } from "./glyphs.js";
import { keymap, tiles } from "./catalog.ts";

const black=0, ink=0x10a3, panel=0x2146, hover=0x29a8, line=0x31e9;
const white=0xf7df, gray=0xadd9, blue=0x565f, green=0x5715, pink=0xfc33, orange=0xfdaa, purple=0xbcff;
const colors={white,gray,blue,green,pink,orange,purple,aqua:0x571c,sent:blue,system:orange};
const symbols={"&lt;":"<","&gt;":">","&amp;":"&","&quot;":'"',"&#39;":"'"};
const faceStart=[0,glyphs.widths[0].length,glyphs.widths[0].length*2,glyphs.widths[0].length*2+glyphs.widths[2].length];
const size=[12,14,15,23];
const index=Object.create(null);
for (let i=0;i<glyphs.chars.length;i++) index[glyphs.chars[i]]=i;
const glyphIndex=c=>index[c]??index["?"];
const advance=(i,f)=>glyphs.widths[f][i]??glyphs.widths[1][i];
function width(str,f=1) {
  let w=0;
  for(let i=0;i<str.length;i++) w+=advance(glyphIndex(str[i]),f);
  return w;
}

// Decode text after tokenization so user input always remains plain text.
function tree(html) {
  const root={items:[],text:""}, stack=[root];
  const tags=/<[^>]*>|[^<]+/g;
  let match;
  while((match=tags.exec(html))) {
    const token=match[0], parent=stack.at(-1);
    if (token[0]!=="<") {
      parent.text+=token.replace(/&(?:lt|gt|amp|quot|#39);/g,m=>symbols[m]);
    } else if (token[1]==="/") stack.pop();
    else {
      const node={tag:token.slice(1).split(/[ />]/)[0], cls:(token.match(/class="([^"]*)"/)?.[1]||"").trim(),
        action:token.match(/data-do="([^"]*)"/)?.[1], disabled:token.includes(" disabled"),
        selected:token.includes('aria-pressed="true"'), text:"", items:[]};
      parent.items.push(node);
      if (!token.endsWith("/>") && node.tag!=="input") stack.push(node);
    }
  }
  return root.items;
}

export function menuCanvas() {
  const words=new Uint16Array(24576);
  let cursor=3, bottom=233, limit=0, options, gap=8, view="", hits=[], curBg=black;
  function box(x,y,w,h,color,r=0) {
    if (w<=0 || h<=0 || cursor+7>words.length) return;
    words[cursor++]=1; words[cursor++]=Math.round(x); words[cursor++]=Math.round(y);
    words[cursor++]=Math.round(w); words[cursor++]=Math.round(h);
    words[cursor++]=r; words[cursor++]=color;
  }
  function stamp(x,y,id,color) {
    if (cursor+5>words.length) return;
    words[cursor++]=2; words[cursor++]=Math.round(x); words[cursor++]=Math.round(y);
    words[cursor++]=id; words[cursor++]=color;
  }
  function emitMarquee(str,x,cy,w,color=white,f=1,bg=curBg) {
    const txt=str.slice(0,80);
    const h=size[f]+4;
    let topY=Math.round(cy-h/2);
    if (cy>=296 && topY<296) topY=296;
    else if (cy<296 && topY+h>296) topY=296-h;
    if (topY<0) topY=0;
    const rx=Math.max(0,Math.round(x));
    const rw=Math.min(240-rx,Math.round(w));
    if (rw<=0 || cursor+8+2*txt.length>words.length) return;
    words[cursor++]=3; words[cursor++]=rx; words[cursor++]=topY;
    words[cursor++]=rw; words[cursor++]=txt.length; words[cursor++]=bg;
    words[cursor++]=color; words[cursor++]=h;
    for(let i=0;i<txt.length;i++) {
      const id=glyphIndex(txt[i]), face=id<glyphs.widths[f].length?f:1;
      words[cursor++]=faceStart[face]+id;
      words[cursor++]=advance(id,face);
    }
  }
  function marquee(str,x,cy,w,color=white,f=1,bg=curBg) {
    if (!str || w<=0) return;
    if (width(str,f)<=w) { text(str,x,cy,w,color,f,0); return; }
    emitMarquee(str,x,cy,w,color,f,bg);
  }
  function text(str,x,cy,w,color=white,f=1,align=0,bg=-1) {
    if (!str || w<=0) return;
    let len=width(str,f);
    if (len>w) {
      if (bg>=0) { emitMarquee(str,x,cy,w,color,f,bg); return; }
      let k=0,sum=width("…",f);
      while(k<str.length && sum+advance(glyphIndex(str[k]),f)<=w) sum+=advance(glyphIndex(str[k++]),f);
      str=str.slice(0,k)+"…";
      len=sum;
    }
    x+=Math.round((w-len)*align);
    for (let k=0;k<str.length;k++) {
      const c=str[k];
      const i=glyphIndex(c), face=i<glyphs.widths[f].length?f:1;
      if(c!==" ") stamp(x-1,cy-(size[face]+4)/2,faceStart[face]+i,color);
      x+=advance(i,face);
    }
  }
  function networkName(str,x,cy,w,bg=curBg) {
    marquee(str,x,cy,w,white,1,bg);
  }
  function wrap(str,w,f=1) {
    const lines=[];
    if (!str || w<=0) return str?[str]:lines;
    while (str && width(str,f)>w) {
      let i=0,k=0,len=0;
      while(i<str.length && (len+=advance(glyphIndex(str[i]),f))<=w) {
        if (str[i]===" ") k=i;
        i++;
      }
      const cut=k>i/2?k:Math.max(1,i);
      lines.push(str.slice(0,cut));
      str=str.slice(cut).trimStart();
    }
    lines.push(str);
    return lines;
  }
  function icon(key,x,y,color=white) {
    const tile=tiles.find(t=>t.key===key);
    if(tile) {
      const rgb=parseInt(tile.color.slice(1),16);
      color=((rgb>>8)&0xf800)|((rgb>>5)&0x7e0)|((rgb>>3)&31);
    }
    const half=tile?10:["next","down"].includes(key)?8:9;
    stamp(x-half,y-half,glyphs.icons[key],color);
  }
  function hit(n,x,y,w,h) {
    if (n.action && !n.disabled) hits.push({action:n.action,x,y,w,h});
  }
  function button(n,x,y,w,h=40) {
    const primary=n.cls.includes("primary"), danger=n.cls.includes("danger");
    const paper=n.disabled?0x18e4:primary?blue:danger?0x4106:hover;
    const color=n.disabled?gray:primary?ink:danger?pink:white;
    const corners=y===240?(x<=20?64:0)|(x+w>=220?128:0):0;
    box(x,y,w,h,paper,10|corners);
    if(n.items.length) icon(n.items[0].cls,x+w/2,y+h/2,color);
    else {
      const f=width(n.text)>w-12?0:1;
      const lines=wrap(n.text,w-8,f);
      if (lines.length>2 || (lines.length===1 && width(n.text,f)>w-8)) {
        marquee(n.text,x+4,y+h/2,w-8,color,f,paper);
      } else {
        lines.forEach((str,i)=>text(str,x,y+h/2+(lines.length>1?i*16-8:0),w,color,f,.5,paper));
      }
    }
    hit(n,x,y,w,h);
  }
  function buttons(items,x,y,w) {
    const fixed=items.filter(n=>n.cls.includes("icon")).length;
    const flex=(w-6*(items.length-1)-fixed*40)/Math.max(1,items.length-fixed);
    for(const n of items) {
      const size=n.cls.includes("icon")?40:flex;
      button(n,x,y,size);
      x+=size+6;
    }
  }
  function row(n,x,y,w,last) {
    const label=n.items.find(c=>c.tag==="span" && !c.cls.startsWith("bars"));
    const meta=label?.items[0]?.text, right=n.items.find(c=>c.tag==="b")?.text;
    const left=n.items[0], arrow=n.items.at(-1)?.cls==="next";
    const prefix=left!==label, extra=prefix?28:0, tail=arrow?22:0;
    const rightMax=Math.max(40,Math.floor((w-8-extra-tail)*0.48));
    const rightW=right?Math.min(width(right),rightMax):0;
    const avail=Math.max(40,w-8-extra-tail-(right?rightW+8:0));
    const compact=view==="wifi-results";
    const lines=compact?[label.text]:wrap(label?.text||"",avail);
    const h=compact?46:Math.max(45,lines.length*18+(meta?19:0)+15);
    const cy=y+Math.floor(h/2);
    if (prefix && left.tag==="icon") icon(left.cls,x+14,cy);
    else if (prefix) {
      const tone=colors[left.cls.split(" ")[1]];
      [4,7,11,15].forEach((height,i)=>box(x+4+5*i,cy+7-height,3,height,left.items[i]?.cls?tone:line));
    }
    if(compact) networkName(label.text,x+4+extra,cy-9,avail,curBg);
    else lines.forEach((str,i)=>text(str,x+4+extra,cy-(meta?(compact?9:10):0)+(i-(lines.length-1)/2)*18,avail,white,1,0,curBg));
    if(meta) text(meta,x+4+extra,cy+lines.length*9,avail,gray,0,0,curBg);
    if(right) text(right,x+w-tail-4-rightW,cy,rightW,white,1,1);
    if(arrow) icon("next",x+w-11,cy,gray);
    if(!last) box(x,y+h-1,w,1,line);
    hit(n,x,y,w,h);
    return h;
  }
  function series(x,y,w,h) {
    const data=options.series||[], count=Math.max(24,data.length-1);
    const maxVal=options.seriesMax||0;
    const stroke=maxVal?blue:green, fill=maxVal?0x024b:0x0165, halo=maxVal?0x0391:0x038b;
    const yAt=v=>maxVal
      ? Math.min(h-2,Math.max(1,Math.round(h*(0.94-0.86*Math.min(1,Math.max(0,v)/maxVal)))))
      : Math.min(h-2,Math.max(0,Math.round(h*(.95-.009*(v+100)))));
    for(const k of [.05,.5,.95]) box(x,y+h*k,w,1,line);
    const barW=Math.max(2,Math.ceil((w-4)/count));
    for(let i=0;i<data.length;i++) {
      const p=data[i];
      if(p.value===null) continue;
      const a=2+Math.round(i*(w-4)/count);
      const b=yAt(p.value);
      if(h-2-b-2>0) box(x+a,y+b+2,Math.min(barW,w-a),h-4-b,fill);
    }
    let previous=null;
    for(let i=0;i<data.length;i++) {
      const p=data[i], a=2+Math.round(i*(w-4)/count);
      if(p.value===null){previous=null;continue;}
      const b=yAt(p.value);
      box(x+a,y+b,2,2,stroke);
      if(previous) {
        const distance=Math.max(a-previous.a,Math.abs(b-previous.b));
        for(let j=0;j<distance;j++) box(x+previous.a+(a-previous.a)*j/distance,y+previous.b+(b-previous.b)*j/distance,2,2,stroke);
      }
      previous={a,b};
    }
    if(previous) {
      box(x+previous.a-2,y+previous.b-2,6,6,halo,3);
      box(x+previous.a,y+previous.b,2,2,white,1);
    }
  }
  function map(n,x,y,w) {
    const span=(w+4)/5;
    for(let i=0;i<15;i++) {
      const left=x+i%5*span, top=y+Math.floor(i/5)*34;
      const value=options.grid[i], chosen=options.cell===i;
      const color=value==null?panel:value>=-60?0x020b:value>=-75?0x01ad:0x4160;
      if(chosen) box(left,top,span-4,30,blue,7);
      box(left+2,top+2,span-8,26,color,5);
      text(String(value??"—"),left,top+15,span-4,value==null?gray:white,0,.5);
      hit({action:"cell:"+i},left,top,span-4,30);
    }
    return 100;
  }
  function widget(n,x,y,w,last=false) {
    const {items,cls,tag}=n, a=items[0], b=items[1], cy=y+20;
    const kind=cls.split(" ")[0];
    if (kind==="scan-status") {
      icon("wifi",x+w/2,y+42);
      text(a.text,x,y+72,w,white,1,.5,curBg);
      const lines=wrap(b.text,w-20,0);
      lines.forEach((line,i)=>text(line,x+10,y+100+i*18,w-20,gray,0,.5,curBg));
      return 116+lines.length*18;
    }
    if (kind==="network-name") {
      networkName(n.text,x,y+14,w,curBg);
      return 28;
    }
    if (kind==="row") return row(n,x,y,w,last);
    if (kind==="btn") {button(n,x,y,w);return 40;}
    if (kind==="map") return map(n,x,y,w);
    if (kind==="caption") {
      const h=y===304?20:29;
      text(n.text,x+4,y+h-11,w-8,blue,0,0,curBg);
      return h;
    }
    if (kind==="tabs") {
      box(x,y,w,38,panel,9);
      const span=(w-3)/items.length;
      items.forEach((tab,i)=>{
        const l=x+3+span*i;
        if(tab.selected) box(l,y+3,span-3,32,hover,6);
        text(tab.text,l,y+19,span-3,tab.selected?white:gray,0,.5,tab.selected?hover:panel);
        hit(tab,l,y,span,38);
      });
      return 38;
    }
    if (kind==="field") {
      text(n.text,x,y+8,w,gray,0,0,curBg);
      box(x,y+20,w,39,panel,8);
      text(a.items[0].text,x+9,y+40,w-40,white,1,0,panel);
      icon(a.items[1].cls,x+w-17,y+40,gray);
      hit(a,x,y+20,w,39);
      return 59;
    }
    if(kind==="metric") {
      const h=b?66:32;
      box(x,y,w,h,panel,10);
      if(b) {
        text(a.text,x+9,y+17,w-18,gray,0,0,panel);
        text(b.text,x+9,y+43,w-18,colors[b.cls],width(b.text,3)>w-15?1:3,0,panel);
      } else {
        text(a.text,x+2,y+16,w/2+9,colors[a.cls],1,1,panel);
        text(n.text,x+w/2+16,y+16,w/2-17,white,1,0,panel);
      }
      hit(n,x,y,w,h);
      return h;
    }
    if(kind==="pair") {
      const span=(w+6)/items.length;
      return Math.max(...items.map((item,i)=>widget(item,x+i*span,y,span-6,true)));
    }
    if(kind==="readout" || kind==="spread") {
      if(a.tag==="div" && a.items.length) {
        text(a.items[0].text,x,y+8,w-70,gray,0,0,curBg);
        text(a.items[1].text+" "+a.text.trim(),x,y+29,w-65,white,2,0,curBg);
        b.items.forEach((v,i)=>text(v.text,x+w-65,y+9+18*i,65,gray,0,1,curBg));
        return 44;
      }
      if(b?.tag==="button") {
        text(a.text,x,y+14,w-40,gray,0,0,curBg);
        icon(b.items[0].cls,x+w-19,y+14);
        hit(b,x+w-41,y,41,30);
        return 29;
      }
      const reading=kind==="readout", h=reading?32:cls.includes("battery")?21:view==="dual-view"?(a.tag==="strong"?19:17):21;
      const leftColor=reading || a.tag==="small"?gray:white;
      const rightColor=cls.includes("battery")?colors.aqua:colors[b?.cls]||white;
      const f=reading||a.tag==="small"?0:1;
      const left=Math.min(width(a.text,f),w*.65);
      text(a.text,x,y+h/2,left,leftColor,f,0,curBg);
      if(b) {
        const avail=w-left-5;
        text(b.text,x+left+5,y+h/2,avail,rightColor,b.tag==="small"||width(b.text)>avail||view==="dual-view"?0:1,1,curBg);
      }
      if(reading && !last) box(x,y+h-1,w,1,line);
      return h;
    }
    if(kind==="panel") {
      const start=cursor, prevBg=curBg;
      curBg=panel;
      box(x,y,w,1,panel,10);
      const pad=view==="dual-view"?6:view==="chart-box"?7:9;
      let pos=y+pad;
      if(n.text.trim()) {text(n.text.trim(),x+9,pos+10,w-18,white,1,0,panel); pos+=20;}
      for(const child of items) pos+=widget(child,x+9,pos,w-18,child===items.at(-1));
      words[start+4]=pos+pad-y;
      curBg=prevBg;
      return pos+pad-y;
    }
    if(kind==="check") {
      icon(a.cls,x+9,cy,blue);
      text(n.text,x+25,cy,w-25,white,width(n.text)>w-25?0:1,0,curBg);
      hit(n,x,y,w,40);
      return 40;
    }
    if(kind==="chart") {
      series(x,y+3,w,52);
      hit(n,x,y+3,w,52);
      return 58;
    }
    if(kind==="track") {
      const ratio=options.progress!=null?options.progress:(options.series?.length||0)/30;
      box(x,y,w,5,hover,2);
      box(x,y,w*Math.max(0,Math.min(1,ratio)),5,options.progress!=null?blue:green,2);
      return 5;
    }
    if(kind==="meter") {
      items.forEach((p,i)=>box(x+i*(w+3)/20,y+28-i*1.35,(w-57)/20,10+i*1.35,p.cls?green:line,2));
      return 38;
    }
    if(kind==="legend") {
      text(a.text,x+4,y+8,36,gray,0);
      box(x+39,y+5,w-110,6,green,2);
      text(items.at(-1).text,x+w-70,y+8,66,gray,0,1);
      return 16;
    }
    if(kind==="stack" || kind==="scroll" || (!kind && !n.text && items.length)) {
      let pos=y;
      for(let i=0;i<items.length && pos<3380;i++) {
        if(i && kind==="stack") pos+=gap;
        pos+=widget(items[i],x,pos,w,i===items.length-1);
      }
      return pos-y;
    }
    if(!n.text.trim()) return 0;
    const pad=kind==="empty"?20:kind==="note" && view!=="chart-box"?5:0;
    const log=view==="log", f=log?(options.font<=12?0:options.font<15?1:options.font<19?2:3):tag==="b"?1:0;
    const color=log?colors[kind]||white:colors[kind]||(tag==="b"?white:gray);
    if (kind==="note" && cls.includes("marquee")) {
      text(n.text,x+2,y+pad+8,w-4,color,f,0,curBg);
      return size[f]+4+2*pad;
    }
    const height=size[f]+6, lines=wrap(n.text,w-4,f);
    lines.forEach((str,i)=>text(str,x+2,y+pad+height*(i+.5),w-4,color,f,kind==="empty"?.5:0,curBg));
    return height*lines.length+2*pad;
  }

  function keyboard(editor) {
    let value=editor.value;
    while(width(value)>224) value=value.slice(1);
    box(0,48,240,38,panel);
    text(value,8,67,224);
    box(0,84,240,2,blue);
    function key(action,label,x,y,w) {
      box(x,y,w,43,action==="accept"?blue:hover,6);
      text(label,x,y+21,w,action==="accept"?ink:white,1,.5);
      hit({action:"type:"+action},x-1,y-1,w+2,45);
    }
    keymap[editor.page].forEach((row,j)=>[...row].forEach((c,i)=>key(c,c,1+i*24,90+j*48,22)));
    key("shift","ABC",10,234,40);
    key("symbols",editor.page===2?"#+=":"123",53,234,40);
    key(" ",options.t("space"),96,234,53);
    key("erase","←",152,234,33);
    key("accept",options.t("ok"),188,234,42);
  }
  function wifiToolbar(header) {
    const [bands,search]=header.items;
    box(24,10,150,36,panel,12);
    bands.items.forEach((tab,i)=>{
      const x=27+i*49;
      if(tab.selected) box(x,13,46,30,blue,9);
      text(tab.text,x,28,46,tab.selected?ink:gray,0,.5,tab.selected?blue:panel);
      hit(tab,x-2,4,49,44);
    });
    const active=search.cls.includes("filtered");
    box(180,10,36,36,active?blue:panel,12);
    icon("search",198,28,search.disabled?gray:active?ink:white);
    hit(search,177,4,44,44);
  }

  function heading(header,editor) {
    const [left,title,right]=header.items;
    icon(left.items[0].cls,36,28);
    icon(editor?"check":right.items[0].cls,204,28,right.cls==="green"?green:white);
    if (width(title.text,2)>134) {
      marquee(title.text,53,28,134,white,2,black);
    } else {
      text(title.text,53,28,134,white,2,.5,black);
    }
    hit(left,0,0,58,48);
    hit(editor?{action:"accept"}:right,182,0,58,48);
    box(0,47,240,1,line);
  }
  function layout(html,opts) {
    options=opts;
    cursor=3;
    hits=[];
    curBg=black;
    const [header,body,footer]=tree(html);
    view=body.cls.split(" ")[1]||"";
    if(header.cls==="wifi-toolbar") wifiToolbar(header);
    else heading(header,opts.editor);
    bottom=footer?233:view==="map-view"?296:266;
    gap=view==="dual-view"?6:view==="chart-box"?5:view==="map-view"?3:8;
    let height=0;
    if(opts.editor) {
      keyboard(opts.editor);
      bottom=48;
    } else {
      const pad=view==="map-view"?6:view==="wifi-results"?0:8;
      const top=view==="wifi-results"?1:pad;
      height=widget(body,8,296+top,224,true)+top+pad;
      if(footer) {
        box(0,233,240,1,line);
        buttons(footer.items,20,240,200);
      }
    }
    if(opts.toast) {
      box(8,10,224,36,white,9);
      const lines=wrap(opts.toast,216,0);
      lines.slice(0,2).forEach((str,i)=>text(str,12,28+(lines.length>1?i*16-8:0),216,ink,0,.5));
    }
    height=Math.min(3200,Math.max(bottom-48,Math.ceil(height)));
    limit=Math.max(0,height-bottom+48);
    words[0]=cursor;
    words[1]=bottom;
    words[2]=height;
  }
  function layoutWifi({ rows, band, search, t, primaryAction, primaryLabel }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "wifi-results";
    bottom = 233;
    box(24, 10, 150, 36, panel, 12);
    ["", "2.4G", "5G"].forEach((v, i) => {
      const tx = 27 + i * 49;
      const sel = band === v;
      if (sel) box(tx, 13, 46, 30, blue, 9);
      text(v || t("all"), tx, 28, 46, sel ? ink : gray, 0, 0.5, sel ? blue : panel);
      hits.push({ action: "band:" + v, x: tx - 2, y: 4, w: 49, h: 44 });
    });
    const activeSearch = !!search;
    box(180, 10, 36, 36, activeSearch ? blue : panel, 12);
    icon("search", 198, 28, activeSearch ? ink : white);
    hits.push({ action: "search", x: 177, y: 4, w: 44, h: 44 });

    let height = 0;
    const x = 8, w = 224;
    if (!rows.length) {
      text(t("empty"), x + 2, 325, w - 4, gray, 0, 0.5, black);
      height = 60;
    } else {
      let drawn = 0;
      for (let i = 0; i < rows.length; i++) {
        const ry = 297 + i * 46;
        if (ry + 46 > 3380) break;
        const item = rows[i];
        const cy = ry + 23;
        const tone = item.rssi > -60 ? green : item.rssi > -72 ? blue : orange;
        for (let b = 0; b < 4; b++) {
          const bh = [4, 7, 11, 15][b];
          box(12 + 5 * b, cy + 7 - bh, 3, bh, item.rssi >= -90 + b * 11 ? tone : line);
        }
        const rssiStr = String(item.rssi);
        const rw = width(rssiStr);
        text(rssiStr, x + w - 26 - rw, cy, rw, white, 1, 0);
        icon("next", x + w - 11, cy, gray);
        const avail = w - 8 - 28 - 22 - (rw + 8);
        networkName(item.ssid || t("hiddenSsid"), x + 32, cy - 9, avail, black);
        const meta = item.band + " · CH " + item.channel + " · " + item.auth +
          (item.stations ? " · " + item.stations + " STA" : "") + (item.selected ? " ✓" : "");
        text(meta, x + 32, cy + 9, avail, item.selected ? colors.aqua : gray, 0, 0, black);
        if (i < rows.length - 1) box(x, ry + 45, w, 1, line);
        hits.push({ action: "ap:" + i, x, y: ry, w, h: 46 });
        drawn++;
      }
      height = drawn * 46 + 1;
    }
    box(0, 233, 240, 1, line);
    box(20, 240, 154, 40, blue, 10 | 64);
    const f = width(primaryLabel) > 142 ? 0 : 1;
    if (width(primaryLabel, f) > 146) marquee(primaryLabel, 24, 260, 146, ink, f, blue);
    else text(primaryLabel, 20, 260, 154, ink, f, 0.5, blue);
    hits.push({ action: primaryAction, x: 20, y: 240, w: 154, h: 40 });
    box(180, 240, 40, 40, hover, 10 | 128);
    icon("gear", 200, 260, white);
    hits.push({ action: "go:wifiOptions", x: 180, y: 240, w: 40, h: 40 });

    height = Math.min(3200, Math.max(bottom - 48, Math.ceil(height)));
    limit = Math.max(0, height - bottom + 48);
    words[0] = cursor;
    words[1] = bottom;
    words[2] = height;
  }
  function layoutDual({ title, scanning, ch, left, secUnit, progress, count24, count5, dualBand, hasBase, hasAps, groups, t, duration }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "dual-view";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224, gap = 6;
    let pos = 304;
    if (scanning) {
      const sh = 49, rX = x + 9, rW = w - 18;
      box(x, pos, w, sh, panel, 10);
      const swText = t("sweeping");
      const swW = Math.min(width(swText, 0), rW * 0.65);
      text(swText, rX, pos + 22, swW, gray, 0, 0, panel);
      text("CH " + ch + " · " + left + secUnit, rX + swW + 5, pos + 22, rW - swW - 5, colors.aqua, 0, 1, panel);
      box(rX, pos + 37, rW, 1, line);
      box(rX, pos + 38, rW, 5, hover, 2);
      box(rX, pos + 38, rW * Math.max(0, Math.min(1, progress ?? 0)), 5, blue, 2);
      pos += sh + gap;
    }

    const span = (w + gap) / 2, mw = span - gap;
    ["2.4G", "5G"].forEach((b, i) => {
      const mx = x + i * span, on = dualBand === b, cnt = i ? count5 : count24;
      box(mx, pos, mw, 32, panel, 10);
      text((on ? "✓ " : "") + b, mx + 2, pos + 16, mw / 2 + 9, on ? colors.aqua : (i ? green : blue), 1, 1, panel);
      text(String(cnt), mx + mw / 2 + 16, pos + 16, mw / 2 - 17, white, 1, 0, panel);
      hits.push({ action: "dualBand:" + b, x: mx, y: pos, w: mw, h: 32 });
    });
    pos += 32;

    if (!scanning) {
      if (hasBase) {
        pos += gap;
        const lines = wrap(t("deltaNote"), w - 4, 0);
        lines.forEach((str, i) => text(str, x + 2, pos + 5 + 18 * (i + 0.5), w - 4, gray, 0, 0, black));
        pos += 18 * lines.length + 10;
      }

      pos += gap;
      if (!groups.length) {
        const lines = wrap(t("dualEmpty"), w - 4, 0);
        lines.forEach((str, i) => text(str, x + 2, pos + 20 + 18 * (i + 0.5), w - 4, gray, 0, 0.5, black));
        pos += 18 * lines.length + 40;
      } else {
        const innerX = x + 9, innerW = w - 18;
        for (let gi = 0; gi < groups.length; gi++) {
          const g = groups[gi];
          const ph = 31 + g.bands.length * 17;
          if (pos + ph > 3380) break;
          box(x, pos, w, ph, panel, 10);
          const lw = Math.min(width(g.label, 1), innerW * 0.65);
          text(g.label, innerX, pos + 15.5, lw, white, 1, 0, panel);
          if (g.winner) text(g.winner, innerX + lw + 5, pos + 15.5, innerW - lw - 5, green, 0, 1, panel);
          for (let bi = 0; bi < g.bands.length; bi++) {
            const d = g.bands[bi], ry = pos + 25 + bi * 17;
            const blw = Math.min(width(d.band, 0), innerW * 0.65);
            text(d.band, innerX, ry + 8.5, blw, gray, 0, 0, panel);
            text(d.val, innerX + blw + 5, ry + 8.5, innerW - blw - 5, d.tone === "green" ? green : blue, 0, 1, panel);
          }
          pos += ph + (gi < groups.length - 1 ? gap : 0);
        }
      }

      if ((hasAps || hasBase) && pos + gap + 40 <= 3380) {
        pos += gap;
        const sPaper = hasAps ? hover : 0x18e4, sCol = hasAps ? white : gray;
        const sLabel = t("saveBase"), sf = width(sLabel) > w - 12 ? 0 : 1;
        box(x, pos, w, 40, sPaper, 10);
        text(sLabel, x, pos + 20, w, sCol, sf, 0.5, sPaper);
        if (hasAps) hits.push({ action: "saveBase", x, y: pos, w, h: 40 });
        pos += 40;
        if (hasBase && pos + gap + 40 <= 3380) {
          pos += gap;
          const cLabel = t("clearBase"), cf = width(cLabel) > w - 12 ? 0 : 1;
          box(x, pos, w, 40, hover, 10);
          text(cLabel, x, pos + 20, w, white, cf, 0.5, hover);
          hits.push({ action: "clearBase", x, y: pos, w, h: 40 });
          pos += 40;
        }
      }
    }

    box(0, 233, 240, 1, line);
    const pPaper = scanning ? 0x4106 : blue, pCol = scanning ? pink : ink;
    const pLabel = scanning ? t("stopSweep") : t("sweep");
    const pf = width(pLabel) > 142 ? 0 : 1;
    box(20, 240, 154, 40, pPaper, 10 | 64);
    if (width(pLabel, pf) > 146) marquee(pLabel, 24, 260, 146, pCol, pf, pPaper);
    else text(pLabel, 20, 260, 154, pCol, pf, 0.5, pPaper);
    hits.push({ action: scanning ? "stopScan" : "startDual", x: 20, y: 240, w: 154, h: 40 });

    const dPaper = scanning ? 0x18e4 : hover, dCol = scanning ? gray : white;
    const dLabel = duration + "s";
    box(180, 240, 40, 40, dPaper, 10 | 128);
    text(dLabel, 180, 260, 40, dCol, width(dLabel) > 28 ? 0 : 1, 0.5, dPaper);
    if (!scanning) hits.push({ action: "cycleDuration", x: 180, y: 240, w: 40, h: 40 });

    const height = Math.min(3200, Math.max(bottom - 48, Math.ceil(pos - 296 + 8)));
    limit = Math.max(0, height - bottom + 48);
    words[0] = cursor;
    words[1] = bottom;
    words[2] = height;
  }
  function heatmap({ x, y, w, h, pts, minRssi, maxRssi, selected, showCursor, gridStep, gridOx, gridOy, curX, curY, walls }) {
    const count = Math.min(48, pts.length);
    const wc = Math.min(16, walls.length);
    if (cursor + 15 + 3 * count + 4 * wc > words.length) return;
    const selField = selected >= 0 && selected < count ? selected : 63;
    const flags = (showCursor ? 1 : 0) | ((selField & 63) << 2);
    words[cursor++] = 4;
    words[cursor++] = Math.round(x);
    words[cursor++] = Math.round(y);
    words[cursor++] = Math.round(w);
    words[cursor++] = Math.round(h);
    words[cursor++] = count;
    words[cursor++] = Math.round(minRssi);
    words[cursor++] = Math.round(maxRssi);
    words[cursor++] = flags;
    words[cursor++] = Math.round(gridStep);
    words[cursor++] = Math.round(gridOx);
    words[cursor++] = Math.round(gridOy);
    words[cursor++] = Math.round(curX);
    words[cursor++] = Math.round(curY);
    words[cursor++] = wc;
    for (let i = 0; i < count; i++) {
      words[cursor++] = Math.round(pts[i].px);
      words[cursor++] = Math.round(pts[i].py);
      words[cursor++] = Math.round(pts[i].rssi);
    }
    for (let i = 0; i < wc; i++) {
      words[cursor++] = Math.round(walls[i][0]);
      words[cursor++] = Math.round(walls[i][1]);
      words[cursor++] = Math.round(walls[i][2]);
      words[cursor++] = Math.round(walls[i][3]);
    }
  }
  function rampBar(x, y, w, h) {
    if (cursor + 5 > words.length) return;
    words[cursor++] = 5;
    words[cursor++] = Math.round(x);
    words[cursor++] = Math.round(y);
    words[cursor++] = Math.round(w);
    words[cursor++] = Math.round(h);
  }
  function layoutMap({ title, full, mapMode, pts, minRssi, maxRssi, selected, showCursor, gridStep, gridOx, gridOy,
    curX, curY, walls, hintCoord, hintInfo, hintTone, targetLabel, rightLabel, hasTarget, listening, liveRssi, canZoomIn, canZoomOut, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "map-view";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) emitMarquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    function drawHint(hx, hcy, hw) {
      let rx = hx, rw = hw;
      if (hintCoord) {
        const cw = Math.min(width(hintCoord, 0), full ? 108 : 94);
        text(hintCoord, hx, hcy, cw, white, 0, 0);
        rx = hx + cw + 6;
        rw = hw - (cw + 6);
      }
      if (rw > 0 && hintInfo) {
        const col = hintTone === "green" ? green : gray;
        const align = hintTone === "green" || !hintCoord ? (hintCoord ? 1 : 0.5) : 0;
        text(hintInfo, rx, hcy, rw, col, 0, align, black);
      }
    }

    const low = Math.round(minRssi), high = Math.round(maxRssi);
    const canRecord = listening && liveRssi != null;
    if (!full) {
      box(8, 298, 224, 26, panel, 8);
      ["example", "survey"].forEach((m, i) => {
        const tx = 11 + i * 109, sel = mapMode === m;
        if (sel) box(tx, 301, 109, 20, blue, 6);
        text(t(m), tx, 311, 109, sel ? ink : gray, 0, 0.5, sel ? blue : panel);
        hits.push({ action: "mapMode:" + m, x: i ? 120 : 8, y: 296, w: 112, h: 30 });
      });
      heatmap({ x: 8, y: 327, w: 224, h: 94, pts, minRssi: low, maxRssi: high, selected, showCursor, gridStep, gridOx, gridOy, curX, curY, walls });
      hits.push({ action: "mapTap", x: 8, y: 327, w: 224, h: 94 });

      drawHint(10, 435, 186);
      box(200, 423, 32, 24, hover, 6);
      icon("fit", 216, 435, white);
      hits.push({ action: "go:plot", x: 196, y: 421, w: 38, h: 28 });

      if (mapMode === "survey") {
        box(8, 449, 224, 30, panel, 8);
        text(targetLabel, 16, 464, 130, hasTarget ? white : orange, 0, 0, panel);
        text(rightLabel, 148, 464, 62, liveRssi != null ? green : colors.aqua, 0, 1, panel);
        icon("next", 221, 464, gray);
        hits.push({ action: "go:mapSetup", x: 8, y: 449, w: 224, h: 30 });
      } else {
        text(String(low), 10, 464, 34, gray, 0, 0);
        rampBar(46, 461, 106, 6);
        text(high + " dBm", 156, 464, 74, gray, 0, 1);
      }

      box(0, 233, 240, 1, line);
      if (mapMode === "example") {
        const sLbl = t("survey");
        box(20, 240, 200, 40, blue, 10 | 64 | 128);
        text(sLbl, 20, 260, 200, ink, width(sLbl) > 188 ? 0 : 1, 0.5, blue);
        hits.push({ action: "mapMode:survey", x: 20, y: 240, w: 200, h: 40 });
      } else if (!hasTarget) {
        const mLbl = t("mapSetup");
        box(20, 240, 154, 40, blue, 10 | 64);
        text(mLbl, 20, 260, 154, ink, width(mLbl) > 142 ? 0 : 1, 0.5, blue);
        hits.push({ action: "go:mapSetup", x: 20, y: 240, w: 154, h: 40 });
        box(180, 240, 40, 40, hover, 10 | 128);
        icon("gear", 200, 260, white);
        hits.push({ action: "go:mapSetup", x: 180, y: 240, w: 40, h: 40 });
      } else {
        const lPaper = listening ? 0x4106 : blue, lCol = listening ? pink : ink;
        const lLbl = t(listening ? "stopListen" : "listen");
        box(20, 240, 74, 40, lPaper, 10 | 64);
        text(lLbl, 20, 260, 74, lCol, width(lLbl) > 64 ? 0 : 1, 0.5, lPaper);
        hits.push({ action: "toggleListen", x: 20, y: 240, w: 74, h: 40 });

        const rPaper = canRecord ? green : 0x18e4, rCol = canRecord ? ink : gray;
        const rLbl = t("record");
        box(100, 240, 74, 40, rPaper, 10);
        text(rLbl, 100, 260, 74, rCol, width(rLbl) > 64 ? 0 : 1, 0.5, rPaper);
        if (canRecord) hits.push({ action: "record", x: 100, y: 240, w: 74, h: 40 });

        box(180, 240, 40, 40, hover, 10 | 128);
        icon("gear", 200, 260, white);
        hits.push({ action: "go:mapSetup", x: 180, y: 240, w: 40, h: 40 });
      }
    } else {
      heatmap({ x: 8, y: 302, w: 224, h: 136, pts, minRssi: low, maxRssi: high, selected, showCursor, gridStep, gridOx, gridOy, curX, curY, walls });
      hits.push({ action: "mapTap", x: 8, y: 302, w: 224, h: 136 });
      text(String(low), 10, 452, 36, gray, 0, 0);
      rampBar(48, 449, 120, 6);
      text(high + " dBm", 172, 452, 58, gray, 0, 1);
      drawHint(10, 472, 220);

      box(0, 233, 240, 1, line);
      if (mapMode === "example") {
        const sLbl = t("survey");
        box(20, 240, 108, 40, blue, 10 | 64);
        text(sLbl, 20, 260, 108, ink, width(sLbl) > 96 ? 0 : 1, 0.5, blue);
        hits.push({ action: "mapMode:survey", x: 20, y: 240, w: 108, h: 40 });
      } else {
        const rPaper = canRecord ? blue : 0x18e4, rCol = canRecord ? ink : gray;
        const rLbl = t("record");
        box(20, 240, 108, 40, rPaper, 10 | 64);
        text(rLbl, 20, 260, 108, rCol, width(rLbl) > 96 ? 0 : 1, 0.5, rPaper);
        if (canRecord) hits.push({ action: "record", x: 20, y: 240, w: 108, h: 40 });
      }

      const outPaper = canZoomOut ? hover : 0x18e4, outCol = canZoomOut ? white : gray;
      box(134, 240, 40, 40, outPaper, 10);
      icon("minus", 154, 260, outCol);
      if (canZoomOut) hits.push({ action: "zoomOut", x: 134, y: 240, w: 40, h: 40 });

      const inPaper = canZoomIn ? hover : 0x18e4, inCol = canZoomIn ? white : gray;
      box(180, 240, 40, 40, inPaper, 10 | 128);
      icon("plus", 200, 260, inCol);
      if (canZoomIn) hits.push({ action: "zoomIn", x: 180, y: 240, w: 40, h: 40 });
    }

    limit = 0;
    words[0] = cursor;
    words[1] = bottom;
    words[2] = 185;
  }
  function layoutMotion({ title, mode, active, targetLabel, rightLabel, rightTone, hasTarget, canStart,
    score, hasScore, stateText, stateTone, calPct, rel, rate, elapsedStr, history, hint, hintTone, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "motion-view";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) emitMarquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    box(8, 298, 224, 26, panel, 8);
    ["passive", "selftest"].forEach((m, i) => {
      const tx = 11 + i * 109, sel = mode === m;
      const bg = sel ? (active ? hover : blue) : panel;
      const fg = sel ? (active ? white : ink) : gray;
      if (sel) box(tx, 301, 109, 20, bg, 6);
      text(t(m === "passive" ? "csiPassive" : "csiSelfTest"), tx, 311, 109, fg, 0, 0.5, bg);
      if (!active) hits.push({ action: "csiMode:" + m, x: i ? 120 : 8, y: 296, w: 112, h: 30 });
    });

    box(8, 328, 224, 26, panel, 8);
    text(targetLabel, 16, 341, 138, hasTarget ? white : orange, 0, 0, panel);
    text(rightLabel, 156, 341, active ? 66 : 54, colors[rightTone] ?? colors.aqua, 0, 1, panel);
    if (!active) {
      icon("next", 221, 341, gray);
      hits.push({ action: "go:motionTargets", x: 8, y: 326, w: 224, h: 30 });
    }

    box(8, 358, 224, 94, panel, 10);
    const sText = hasScore ? String(score) : "—";
    const sw = width(sText, 2);
    text(sText, 16, 369, sw + 4, white, 2, 0, panel);
    text("/ 100", 18 + sw, 370, 44, gray, 0, 0, panel);
    text(stateText, 114, 369, 110, colors[stateTone] ?? gray, 0, 1, panel);

    const cx = 16, cy = 381, cw = 208, ch = 50;
    box(cx, cy + 1, cw, 1, line);
    box(cx, cy + Math.round(ch * 0.5), cw, 1, line);
    box(cx, cy + ch - 2, cw, 1, line);
    const thrY = cy + ch - 2 - Math.round(28 * (ch - 4) / 100);
    for (let tx = cx; tx < cx + cw; tx += 8) box(tx, thrY, 4, 1, 0x6280);

    const data = history || [];
    const span = Math.max(data.length - 1, 29);
    const xAt = i => cx + 2 + Math.round(i * (cw - 6) / span);
    const yAt = v => cy + ch - 2 - Math.round(Math.min(100, Math.max(0, v)) * (ch - 4) / 100);
    const barW = Math.max(2, Math.ceil((cw - 4) / span));
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      if (v == null || v < 0) continue;
      const ax = xAt(i), py = yAt(v), bh = cy + ch - 3 - py;
      if (bh > 0) box(ax, py + 1, Math.min(barW, cx + cw - ax), bh, v >= 28 ? 0x4106 : 0x2867);
    }
    let prev = null, lastValid = null;
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      if (v == null || v < 0) { prev = null; continue; }
      const ax = xAt(i), py = yAt(v), col = v >= 28 ? pink : purple;
      box(ax, py, 2, 2, col);
      if (prev) {
        const dist = Math.max(ax - prev.ax, Math.abs(py - prev.py));
        const step = Math.max(2, Math.ceil(dist / 5));
        for (let j = step; j < dist; j += step) {
          box(prev.ax + (ax - prev.ax) * j / dist, prev.py + (py - prev.py) * j / dist, 2, 2, col);
        }
      }
      prev = lastValid = { ax, py };
    }
    if (lastValid) {
      box(lastValid.ax - 2, lastValid.py - 2, 6, 6, 0x498d, 3);
      box(lastValid.ax, lastValid.py, 2, 2, white, 1);
    }

    if (active && calPct < 100) {
      box(16, 439, 168, 4, hover, 2);
      if (calPct > 0) box(16, 439, Math.round(168 * Math.min(100, calPct) / 100), 4, blue, 2);
      text(calPct + "%", 188, 441, 36, colors.aqua, 0, 1, panel);
    } else {
      text(t("csiRel") + " " + (rel != null ? rel + "%" : "—"), 16, 441, 74, rel != null && rel >= 50 ? green : gray, 0, 0, panel);
      text((rate != null ? rate : "—") + "/s", 92, 441, 62, colors.aqua, 0, 0.5, panel);
      text(elapsedStr, 156, 441, 68, white, 0, 1, panel);
    }

    marquee(hint, 10, 467, 220, colors[hintTone] ?? gray, 0, black);

    box(0, 233, 240, 1, line);
    if (active) {
      const sPaper = 0x4106, sCol = pink, sLbl = t("stopScan");
      box(20, 240, 97, 40, sPaper, 10 | 64);
      text(sLbl, 20, 260, 97, sCol, width(sLbl) > 85 ? 0 : 1, 0.5, sPaper);
      hits.push({ action: "csiStop", x: 20, y: 240, w: 97, h: 40 });

      const rPaper = hover, rCol = white, rLbl = t("csiRecal");
      box(123, 240, 97, 40, rPaper, 10 | 128);
      text(rLbl, 123, 260, 97, rCol, width(rLbl) > 85 ? 0 : 1, 0.5, rPaper);
      hits.push({ action: "csiRecal", x: 123, y: 240, w: 97, h: 40 });
    } else {
      const sPaper = canStart ? blue : 0x18e4, sCol = canStart ? ink : gray, sLbl = t("csiStart");
      box(20, 240, 154, 40, sPaper, 10 | 64);
      text(sLbl, 20, 260, 154, sCol, width(sLbl) > 142 ? 0 : 1, 0.5, sPaper);
      if (canStart) hits.push({ action: "csiStart", x: 20, y: 240, w: 154, h: 40 });

      box(180, 240, 40, 40, hover, 10 | 128);
      icon("gear", 200, 260, white);
      hits.push({ action: "go:motionTargets", x: 180, y: 240, w: 40, h: 40 });
    }

    limit = 0;
    words[0] = cursor;
    words[1] = bottom;
    words[2] = 185;
  }
  function layoutBle({ scanning, dur, left, activeMode, progress, count, alertCount, err, hasDevs, rows, filter, search, sentinelActive, sentinelSec, followerCount, trackers, t, primaryAction, primaryLabel }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "wifi-results";
    bottom = 233;
    const isSentinel = filter === "sentinel";
    const interactiveTop = !scanning && !sentinelActive && (hasDevs || isSentinel || true);
    box(8, 10, 180, 36, panel, 12);
    [
      ["", t("all")],
      ["named", t("bleNamed")],
      ["alerts", t("bleAlerts")],
      ["sentinel", t("bleTabSentinel")]
    ].forEach(([v, label], i) => {
      const tx = 11 + i * 44;
      const sel = filter === v;
      if (sel) box(tx, 13, 42, 30, v === "sentinel" && followerCount > 0 ? pink : blue, 9);
      text(label, tx, 28, 42, sel ? ink : gray, 0, 0.5, sel ? (v === "sentinel" && followerCount > 0 ? pink : blue) : panel);
      if (!scanning && !sentinelActive) hits.push({ action: "bleFilter:" + v, x: tx - 1, y: 4, w: 44, h: 44 });
    });
    const canSearch = !scanning && !isSentinel && hasDevs;
    const activeSearch = canSearch && !!search;
    box(194, 10, 38, 36, !canSearch ? 0x18e4 : activeSearch ? blue : panel, 12);
    icon("search", 213, 28, !canSearch ? gray : activeSearch ? ink : white);
    if (canSearch) hits.push({ action: "search", x: 191, y: 4, w: 44, h: 44 });

    let height = 0;
    const x = 8, w = 224;
    if (isSentinel) {
      let pos = 300;
      const hitCol = followerCount > 0 ? pink : sentinelActive ? green : gray;
      const stTxt = followerCount > 0 ? t("bleSentinelHit") : sentinelActive ? t("bleSentinelClear") : t("bleTabSentinel");
      box(x, pos, w, 52, panel, 10);
      text(stTxt, x + 9, pos + 16, 150, hitCol, 1, 0, panel);
      text(sentinelActive ? (sentinelSec + t("secUnit")) : t("idle"), x + 162, pos + 16, 53, sentinelActive ? colors.aqua : gray, 0, 1, panel);
      text(t("bleAlertsCount") + ": " + (trackers?.length ?? 0) + " · " + (followerCount || 0) + "!", x + 9, pos + 37, w - 18, followerCount > 0 ? orange : gray, 0, 0, panel);
      pos += 58;
      if (!trackers || !trackers.length) {
        const lines = wrap(t("bleSentinelIdle"), w - 16, 0);
        lines.slice(0, 3).forEach((ln, i) => text(ln, x + 8, pos + 20 + i * 16, w - 16, gray, 0, 0.5, black));
        height = bottom - 48;
      } else {
        for (let i = 0; i < trackers.length && i < 16; i++) {
          if (pos + 46 > 3380) break;
          const tr = trackers[i];
          const cy = pos + 23;
          const tc = tr.follower ? pink : orange;
          box(x, cy - 10, 30, 20, panel, 6);
          text(tr.follower ? "!!" : "TAG", x, cy, 30, tc, 0, 0.5, panel);
          const lbl = tr.name || ("AirTag · " + tr.addr.slice(-5));
          const locLbl = t("bleLocate");
          box(x + w - 44, cy - 11, 44, 22, tr.follower ? 0x4106 : hover, 7);
          text(locLbl, x + w - 44, cy, 44, tr.follower ? pink : colors.aqua, 0, 0.5, tr.follower ? 0x4106 : hover);
          hits.push({ action: "sentinelTrack:" + tr.addr, x: x + w - 48, y: pos, w: 48, h: 46 });
          const avail = w - 36 - 48;
          text(lbl, x + 36, cy - 8, avail, white, 1, 0);
          text(tr.rssi + "dBm · " + t("bleSeenSpan") + " " + tr.span + t("secUnit") + " ×" + tr.sightings, x + 36, cy + 9, avail, tc, 0, 0);
          if (i < trackers.length - 1) box(x, pos + 45, w, 1, line);
          pos += 46;
        }
        height = pos - 296 + 4;
      }
      box(0, 233, 240, 1, line);
      if (sentinelActive) {
        const sLbl = t("bleSentinelStop");
        box(20, 240, 200, 40, 0x4106, 10 | 64 | 128);
        text(sLbl, 20, 260, 200, pink, width(sLbl) > 180 ? 0 : 1, 0.5, 0x4106);
        hits.push({ action: "bleStop", x: 20, y: 240, w: 200, h: 40 });
      } else {
        const bLbl = t("bleSentinelStart");
        box(20, 240, 200, 40, blue, 10 | 64 | 128);
        text(bLbl, 20, 260, 200, ink, width(bLbl) > 180 ? 0 : 1, 0.5, blue);
        hits.push({ action: "bleSentinelStart", x: 20, y: 240, w: 200, h: 40 });
      }
      height = Math.min(3200, Math.max(bottom - 48, Math.ceil(height)));
      limit = Math.max(0, height - bottom + 48);
      words[0] = cursor;
      words[1] = bottom;
      words[2] = height;
      return;
    }
    if (scanning) {
      const alerts = alertCount || 0;
      const ph = alerts > 0 ? 134 : 112;
      box(x, 300, w, ph, panel, 10);
      const scanLbl = t("bleScanning");
      const sw = Math.min(width(scanLbl, 1), 128);
      text(scanLbl, 17, 316, sw, white, 1, 0, panel);
      text(t(activeMode ? "bleActiveScan" : "blePassiveScan"), 17 + sw + 4, 316, 206 - sw - 4, colors.aqua, 0, 1, panel);
      box(17, 332, 206, 5, hover, 2);
      const pw = Math.round(206 * Math.max(0, Math.min(1, progress ?? 0)));
      if (pw > 0) box(17, 332, pw, 5, blue, 2);
      box(17, 346, 100, 56, hover, 8);
      text(t("remaining"), 17, 360, 100, gray, 0, 0.5, hover);
      text(left + t("secUnit"), 17, 384, 100, blue, 2, 0.5, hover);
      box(123, 346, 100, 56, hover, 8);
      text(t("bleFound"), 123, 360, 100, gray, 0, 0.5, hover);
      text(String(count ?? 0), 123, 384, 100, green, 2, 0.5, hover);
      if (alerts > 0) {
        text(t("bleAlertsCount"), 17, 418, 120, gray, 0, 0, panel);
        text(String(alerts), 140, 418, 83, orange, 1, 1, panel);
      }
      marquee(t("bleWaitNote"), 10, 300 + ph + 16, 220, gray, 0, black);
      box(0, 233, 240, 1, line);
      const sLbl = t("stopScan"), sf = width(sLbl) > 142 ? 0 : 1;
      box(20, 240, 154, 40, 0x4106, 10 | 64);
      if (width(sLbl, sf) > 146) marquee(sLbl, 24, 260, 146, pink, sf, 0x4106);
      else text(sLbl, 20, 260, 154, pink, sf, 0.5, 0x4106);
      hits.push({ action: "bleStop", x: 20, y: 240, w: 154, h: 40 });
      box(180, 240, 40, 40, 0x18e4, 10 | 128);
      icon("gear", 200, 260, gray);
      height = bottom - 48;
    } else if (!hasDevs) {
      box(x, 322, w, 92, panel, 12);
      text(t("ble"), 16, 352, 208, white, 2, 0.5, panel);
      const sub = err ? ("BLE " + err) : (t("scanDuration") + " " + dur + t("secUnit") + " · " + t("bleReady"));
      const subCol = err ? orange : gray;
      if (width(sub, 0) > 204) marquee(sub, 18, 384, 204, subCol, 0, panel);
      else text(sub, 18, 384, 204, subCol, 0, 0.5, panel);
      box(0, 233, 240, 1, line);
      box(20, 240, 154, 40, blue, 10 | 64);
      const f = width(primaryLabel) > 142 ? 0 : 1;
      if (width(primaryLabel, f) > 146) marquee(primaryLabel, 24, 260, 146, ink, f, blue);
      else text(primaryLabel, 20, 260, 154, ink, f, 0.5, blue);
      hits.push({ action: primaryAction, x: 20, y: 240, w: 154, h: 40 });
      box(180, 240, 40, 40, hover, 10 | 128);
      icon("gear", 200, 260, white);
      hits.push({ action: "go:bleOptions", x: 180, y: 240, w: 40, h: 40 });
      height = bottom - 48;
    } else {
      if (!rows.length) {
        text(t("empty"), x + 2, 325, w - 4, gray, 0, 0.5, black);
        height = 60;
      } else {
        let drawn = 0;
        for (let i = 0; i < rows.length; i++) {
          const ry = 297 + i * 46;
          if (ry + 46 > 3380) break;
          const item = rows[i];
          const cy = ry + 23;
          const tone = item.rssi > -60 ? green : item.rssi > -75 ? blue : orange;
          for (let b = 0; b < 4; b++) {
            const bh = [4, 7, 11, 15][b];
            box(12 + 5 * b, cy + 7 - bh, 3, bh, item.rssi >= -92 + b * 11 ? tone : line);
          }
          const rssiStr = String(item.rssi);
          const rw = width(rssiStr);
          text(rssiStr, x + w - 26 - rw, cy, rw, white, 1, 0);
          icon("next", x + w - 11, cy, gray);
          const avail = w - 8 - 28 - 22 - (rw + 8);
          const isAlert = item.tag === "airtag" || item.tag === "flipper" || item.tag === "skimmer";
          const label = item.name || (item.vendor ? item.vendor + " · " + item.addr.slice(-5) : t("bleUnnamed") + " · " + item.addr.slice(-5));
          networkName(label, x + 32, cy - 9, avail, black);
          const tagLbl = item.tag === "airtag" ? t("bleAirTag")
            : item.tag === "flipper" ? t("bleFlipper")
            : item.tag === "skimmer" ? t("bleSkimmer")
            : item.tag === "audio" ? t("bleAudio")
            : item.vendor || item.addr;
          const meta = tagLbl + (item.frames ? " · " + item.frames : "") + (item.selected ? " ✓" : "");
          const subCol = isAlert ? orange : item.selected ? colors.aqua : gray;
          text(meta, x + 32, cy + 9, avail, subCol, 0, 0, black);
          if (i < rows.length - 1) box(x, ry + 45, w, 1, line);
          hits.push({ action: "bleDev:" + i, x, y: ry, w, h: 46 });
          drawn++;
        }
        height = drawn * 46 + 1;
      }
      box(0, 233, 240, 1, line);
      box(20, 240, 154, 40, blue, 10 | 64);
      const f = width(primaryLabel) > 142 ? 0 : 1;
      if (width(primaryLabel, f) > 146) marquee(primaryLabel, 24, 260, 146, ink, f, blue);
      else text(primaryLabel, 20, 260, 154, ink, f, 0.5, blue);
      hits.push({ action: primaryAction, x: 20, y: 240, w: 154, h: 40 });
      box(180, 240, 40, 40, hover, 10 | 128);
      icon("gear", 200, 260, white);
      hits.push({ action: "go:bleOptions", x: 180, y: 240, w: 40, h: 40 });
    }

    height = Math.min(3200, Math.max(bottom - 48, Math.ceil(height)));
    limit = Math.max(0, height - bottom + 48);
    words[0] = cursor;
    words[1] = bottom;
    words[2] = height;
  }
  function layoutCapture({ title, active, mode, targetLabel, channel, packets, mgmt, ctrl, data, events, pps, bytes, capacity, progress, full, timeStr, stateText, stateTone, hint, hintTone, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "capture-view";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const modeKeys = ["capRaw", "capBeacon", "capProbe", "capEvents"];
    box(8, 300, 224, 30, panel, 10);
    for (let i = 0; i < 4; i++) {
      const tx = 11 + i * 55;
      const sel = mode === i;
      const bg = sel ? (active ? hover : blue) : panel;
      const fg = sel ? (active ? white : ink) : gray;
      if (sel) box(tx, 303, 53, 24, bg, 8);
      text(t(modeKeys[i]), tx, 315, 53, fg, 0, 0.5, bg);
      if (!active) hits.push({ action: "capMode:" + i, x: tx, y: 300, w: 55, h: 30 });
    }

    box(8, 334, 224, 30, panel, 10);
    text(targetLabel, 17, 349, 134, white, 0, 0, panel);
    text("CH " + channel, 152, 349, 58, colors.aqua, 0, 1, panel);
    if (!active) {
      icon("next", 221, 349, gray);
      hits.push({ action: "go:captureTargets", x: 8, y: 334, w: 224, h: 30 });
    }

    box(8, 368, 224, 90, panel, 10);
    const pStr = String(packets);
    const pw0 = Math.min(100, width(pStr, 2) + 2);
    text(pStr, 16, 383, pw0, white, 2, 0, panel);
    text(t("capPkts"), 20 + pw0, 384, 42, gray, 0, 0, panel);
    text(stateText, 128, 384, 95, colors[stateTone] ?? gray, 0, 1, panel);

    box(16, 400, 208, 5, hover, 2);
    const fillRatio = Math.max(0, Math.min(1, progress));
    const barW = Math.round(208 * fillRatio);
    const barCol = active ? blue : full ? orange : green;
    if (barW > 0) box(16, 400, barW, 5, barCol, 2);

    const kbStr = bytes >= 1024 ? Math.round(bytes / 1024) + " KB" : bytes + " B";
    text(kbStr, 16, 421, 70, colors.aqua, 0, 0, panel);
    text(pps + "/s", 88, 421, 64, green, 0, 0.5, panel);
    text(timeStr, 154, 421, 70, white, 0, 1, panel);

    const famStr = "M:" + mgmt + " C:" + ctrl + " D:" + data;
    text(famStr, 16, 444, 146, gray, 0, 0, panel);
    const bufPct = capacity > 0 ? Math.min(100, Math.round(bytes * 100 / capacity)) : 0;
    if (events > 0) {
      text("!" + events, 164, 444, 60, orange, 0, 1, panel);
    } else {
      text(bufPct + "%", 164, 444, 60, gray, 0, 1, panel);
    }

    marquee(hint, 10, 470, 220, colors[hintTone] ?? gray, 0, black);

    box(0, 233, 240, 1, line);
    if (active) {
      const sLbl = t("stopScan");
      box(20, 240, 200, 40, 0x4106, 10 | 64 | 128);
      text(sLbl, 20, 260, 200, pink, width(sLbl) > 180 ? 0 : 1, 0.5, 0x4106);
      hits.push({ action: "capStop", x: 20, y: 240, w: 200, h: 40 });
    } else if (packets > 0) {
      const bLbl = t("capBrowse");
      box(20, 240, 88, 40, blue, 10 | 64);
      text(bLbl, 20, 260, 88, ink, width(bLbl) > 78 ? 0 : 1, 0.5, blue);
      hits.push({ action: "go:captureBrowse", x: 20, y: 240, w: 88, h: 40 });

      const rLbl = t("capRestart");
      box(114, 240, 60, 40, hover, 10);
      text(rLbl, 114, 260, 60, white, width(rLbl) > 52 ? 0 : 1, 0.5, hover);
      hits.push({ action: "capStart", x: 114, y: 240, w: 60, h: 40 });

      box(180, 240, 40, 40, hover, 10 | 128);
      icon("gear", 200, 260, white);
      hits.push({ action: "go:captureOptions", x: 180, y: 240, w: 40, h: 40 });
    } else {
      const sLbl = t("capStart");
      box(20, 240, 154, 40, blue, 10 | 64);
      text(sLbl, 20, 260, 154, ink, width(sLbl) > 142 ? 0 : 1, 0.5, blue);
      hits.push({ action: "capStart", x: 20, y: 240, w: 154, h: 40 });

      box(180, 240, 40, 40, hover, 10 | 128);
      icon("gear", 200, 260, white);
      hits.push({ action: "go:captureOptions", x: 180, y: 240, w: 40, h: 40 });
    }

    limit = 0;
    words[0] = cursor;
    words[1] = bottom;
    words[2] = 185;
  }
  function layoutCaptureList({ title, rows, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "capture-list";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    let height = 0;
    const x = 8, w = 224;
    if (!rows.length) {
      text(t("capNoFrames"), x + 2, 330, w - 4, gray, 0, 0.5, black);
      height = bottom - 48;
    } else {
      let drawn = 0;
      for (let i = 0; i < rows.length; i++) {
        const ry = 297 + i * 46;
        if (ry + 46 > 3380) break;
        const p = rows[i];
        const cy = ry + 23;
        const tagCol = p.deauth ? pink : p.eapol ? orange : p.kind === "Beacon" ? blue :
          p.kind.startsWith("Probe") ? colors.aqua : p.kind === "Data" ? green : gray;
        box(x, cy - 11, 56, 22, panel, 6);
        text(p.kind, x, cy, 56, tagCol, 0, 0.5, panel);
        const topLbl = p.label || p.addr2 || p.addr1 || ("#" + p.seq);
        const avail = w - 62 - 18;
        marquee(topLbl, x + 62, cy - 9, avail, white, 1, black);
        const sub = "#" + p.seq + " · " + (p.tsMs / 1000).toFixed(2) + "s · " + p.len + "B" +
          (p.label && p.addr2 ? " · " + p.addr2.slice(-8) : "");
        text(sub, x + 62, cy + 9, avail, gray, 0, 0, black);
        icon("next", x + w - 11, cy, gray);
        if (i < rows.length - 1) box(x, ry + 45, w, 1, line);
        hits.push({ action: "capPkt:" + i, x, y: ry, w, h: 46 });
        drawn++;
      }
      height = drawn * 46 + 1;
    }

    box(0, 233, 240, 1, line);
    const hasRows = rows.length > 0;
    const ePaper = hasRows ? blue : 0x18e4, eCol = hasRows ? ink : gray;
    const eLbl = t("capExportUsb");
    box(20, 240, 154, 40, ePaper, 10 | 64);
    text(eLbl, 20, 260, 154, eCol, width(eLbl) > 142 ? 0 : 1, 0.5, ePaper);
    if (hasRows) hits.push({ action: "capExport", x: 20, y: 240, w: 154, h: 40 });
    box(180, 240, 40, 40, hover, 10 | 128);
    icon("gear", 200, 260, white);
    hits.push({ action: "go:captureOptions", x: 180, y: 240, w: 40, h: 40 });

    height = Math.min(3200, Math.max(bottom - 48, Math.ceil(height)));
    limit = Math.max(0, height - bottom + 48);
    words[0] = cursor;
    words[1] = bottom;
    words[2] = height;
  }
  function layoutClients({ title, tab, running, ch, left, secUnit, progress, totalCount, scopeLabel, summaryText, probeFilter, probeTotal, probeNamed, rows, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "clients-view";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    let pos = 300;
    box(x, pos, w, 34, panel, 9);
    const tabs = [["sta", t("clientsTabSta")], ["probe", t("clientsTabProbe")]];
    const tabW = (w - 3) / 2;
    for (let i = 0; i < 2; i++) {
      const tx = x + 3 + tabW * i;
      const sel = tab === tabs[i][0];
      if (sel) box(tx, pos + 3, tabW - 3, 28, hover, 6);
      text(tabs[i][1], tx, pos + 17, tabW - 3, sel ? white : gray, 0, 0.5, sel ? hover : panel);
      hits.push({ action: "clientsTab:" + tabs[i][0], x: tx, y: pos, w: tabW, h: 34 });
    }
    pos += 40;

    if (tab === "sta") {
      box(x, pos, w, 30, panel, 9);
      text(scopeLabel, 17, pos + 15, running ? 206 : 190, white, 0, 0, panel);
      if (!running) {
        icon("next", 221, pos + 15, gray);
        hits.push({ action: "go:clientsTargets", x, y: pos, w, h: 30 });
      }
      pos += 35;
    } else {
      box(x, pos, w, 26, panel, 8);
      const pTabs = [
        ["all", t("probeFilterAll") + (probeTotal ? " " + probeTotal : "")],
        ["named", t("probeFilterNamed") + (probeNamed ? " " + probeNamed : "")],
      ];
      for (let i = 0; i < 2; i++) {
        const tx = x + 3 + tabW * i;
        const sel = (probeFilter || "all") === pTabs[i][0];
        if (sel) box(tx, pos + 2, tabW - 3, 22, hover, 6);
        text(pTabs[i][1], tx, pos + 13, tabW - 3, sel ? (i ? colors.aqua : white) : gray, 0, 0.5, sel ? hover : panel);
        hits.push({ action: "probeFilter:" + pTabs[i][0], x: tx, y: pos, w: tabW, h: 26 });
      }
      pos += 30;
    }
    if (summaryText) {
      box(x, pos, w, 22, panel, 7);
      text(summaryText, x + 8, pos + 11, w - 16, colors.aqua, 0, 0, panel);
      pos += 26;
    }

    const drawCompactRow = (item, ry, drawLine) => {
      const cy = ry + 22;
      const rssi = item.rssi ?? -90;
      const tone = rssi > -60 ? green : rssi > -72 ? blue : orange;
      for (let b = 0; b < 4; b++) {
        const bh = [4, 7, 11, 15][b];
        box(12 + 5 * b, cy + 7 - bh, 3, bh, rssi >= -90 + b * 11 ? tone : line);
      }
      const rssiStr = String(rssi);
      const rw = width(rssiStr);
      const hasArrow = Boolean(item.action);
      const rightPad = hasArrow ? 20 : 4;
      text(rssiStr, x + w - rightPad - rw, cy, rw, white, 1, 0);
      if (hasArrow) {
        icon("next", x + w - 8, cy, gray);
        hits.push({ action: item.action, x, y: ry, w, h: 44 });
      }
      const avail = w - 32 - rw - rightPad - 8;
      const mainFont = width(item.main, 1) > avail ? 0 : 1;
      const mainCol = item.mainTone ? (colors[item.mainTone] || white) : white;
      text(item.main, x + 32, cy - 8, avail, mainCol, mainFont, 0);
      text(item.sub, x + 32, cy + 9, avail, item.subTone ? (colors[item.subTone] || gray) : gray, 0, 0);
      if (drawLine) box(x, ry + 43, w, 1, line);
    };

    let height = bottom - 48;
    if (running) {
      box(x, pos, w, 54, panel, 10);
      text(t("observing"), 17, pos + 14, 90, white, 0, 0, panel);
      text("CH " + ch + " · " + left + secUnit, 110, pos + 14, 113, colors.aqua, 0, 1, panel);
      box(17, pos + 25, 206, 5, hover, 2);
      const pw = Math.round(206 * Math.max(0, Math.min(1, progress ?? 0)));
      if (pw > 0) box(17, pos + 25, pw, 5, blue, 2);
      text(t("foundAps"), 17, pos + 41, 110, gray, 0, 0, panel);
      text(String(totalCount ?? 0), 130, pos + 41, 93, green, 1, 1, panel);
      pos += 58;
      const maxPrev = Math.min(rows.length, Math.max(0, Math.floor((481 - pos) / 44)));
      for (let i = 0; i < maxPrev; i++) {
        drawCompactRow(rows[i], pos, i < maxPrev - 1);
        pos += 44;
      }
    } else if (!rows.length) {
      if (tab === "probe" && probeFilter === "named" && probeTotal > 0) {
        const info = wrap(t("probeNoNamed"), w - 12, 0);
        info.slice(0, 3).forEach((ln, i) => text(ln, x + 6, pos + 32 + i * 16, w - 12, gray, 0, 0.5, black));
      } else {
        text(t(tab === "sta" ? "noStations" : "noProbes"), x + 4, pos + 22, w - 8, gray, 0, 0.5, black);
        const info = wrap(t(tab === "sta" ? "staEmptyHint" : "probeEmptyHint"), w - 12, 0);
        info.slice(0, 3).forEach((ln, i) => text(ln, x + 6, pos + 48 + i * 16, w - 12, gray, 0, 0.5, black));
      }
    } else {
      for (let i = 0; i < rows.length; i++) {
        if (pos + 44 > 3380) break;
        drawCompactRow(rows[i], pos, i < rows.length - 1);
        pos += 44;
      }
      height = pos - 296 + 4;
    }

    box(0, 233, 240, 1, line);
    const btnAction = running ? "stopScan" : (tab === "sta" ? "startClientsSta" : "startClientsProbe");
    const btnLbl = t(running ? "stopObserve" : (tab === "sta" ? "scanStations" : "startProbes"));
    const bPaper = running ? 0x4106 : blue, bCol = running ? pink : ink;
    box(20, 240, 200, 40, bPaper, 10 | 64 | 128);
    text(btnLbl, 20, 260, 200, bCol, width(btnLbl) > 180 ? 0 : 1, 0.5, bPaper);
    hits.push({ action: btnAction, x: 20, y: 240, w: 200, h: 40 });

    height = Math.min(3200, Math.max(bottom - 48, Math.ceil(height)));
    limit = Math.max(0, height - bottom + 48);
    words[0] = cursor;
    words[1] = bottom;
    words[2] = height;
  }
  function layoutApStations({ title, apName, ch, running, left, secUnit, progress, totalCount, summaryText, rows, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "ap-stations";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    let pos = 300;
    box(x, pos, w, 30, panel, 9);
    const apFont = width(apName, 1) > 148 ? 0 : 1;
    text(apName, x + 9, pos + 15, 148, white, apFont, 0, panel);
    text("CH " + ch, x + 160, pos + 15, 56, colors.aqua, 0, 1, panel);
    pos += 35;

    if (running) {
      box(x, pos, w, 54, panel, 10);
      text(t("observing"), 17, pos + 14, 96, white, 0, 0, panel);
      text("CH " + ch + " · " + left + secUnit, 114, pos + 14, 109, colors.aqua, 0, 1, panel);
      box(17, pos + 25, 206, 5, hover, 2);
      const pw = Math.round(206 * Math.max(0, Math.min(1, progress ?? 0)));
      if (pw > 0) box(17, pos + 25, pw, 5, blue, 2);
      text(t("stations"), 17, pos + 41, 110, gray, 0, 0, panel);
      text(String(totalCount ?? 0), 130, pos + 41, 93, green, 1, 1, panel);
      pos += 58;
    }

    if (summaryText) {
      box(x, pos, w, 22, panel, 7);
      text(summaryText, x + 8, pos + 11, w - 16, colors.aqua, 0, 0, panel);
      pos += 26;
    }

    const drawStaRow = (item, ry, drawLine) => {
      const cy = ry + 22;
      const rssi = item.rssi ?? -90;
      const tone = rssi > -60 ? green : rssi > -72 ? blue : orange;
      for (let b = 0; b < 4; b++) {
        const bh = [4, 7, 11, 15][b];
        box(12 + 5 * b, cy + 7 - bh, 3, bh, rssi >= -90 + b * 11 ? tone : line);
      }
      const rssiStr = String(rssi);
      const rw = width(rssiStr);
      text(rssiStr, x + w - 20 - rw, cy, rw, white, 1, 0);
      icon("next", x + w - 8, cy, gray);
      const avail = w - 32 - rw - 28;
      const mainFont = width(item.main, 1) > avail ? 0 : 1;
      text(item.main, x + 32, cy - 8, avail, white, mainFont, 0);
      text(item.sub, x + 32, cy + 9, avail, item.subTone ? (colors[item.subTone] || gray) : gray, 0, 0);
      if (item.action) hits.push({ action: item.action, x, y: ry, w, h: 44 });
      if (drawLine) box(x, ry + 43, w, 1, line);
    };

    let height = bottom - 48;
    if (running) {
      const maxPrev = Math.min(rows.length, Math.max(0, Math.floor((481 - pos) / 44)));
      for (let i = 0; i < maxPrev; i++) {
        drawStaRow(rows[i], pos, i < maxPrev - 1);
        pos += 44;
      }
    } else if (!rows.length) {
      text(t("noStations"), x + 4, pos + 24, w - 8, gray, 0, 0.5, black);
      const info = wrap(t("staEmptyHint"), w - 12, 0);
      info.slice(0, 3).forEach((ln, i) => text(ln, x + 6, pos + 52 + i * 16, w - 12, gray, 0, 0.5, black));
    } else {
      for (let i = 0; i < rows.length; i++) {
        if (pos + 44 > 3380) break;
        drawStaRow(rows[i], pos, i < rows.length - 1);
        pos += 44;
      }
      height = pos - 296 + 4;
    }

    box(0, 233, 240, 1, line);
    const btnAction = running ? "stopScan" : "startStations";
    const btnLbl = t(running ? "stopObserve" : "scanStations");
    const bPaper = running ? 0x4106 : blue, bCol = running ? pink : ink;
    box(20, 240, 200, 40, bPaper, 10 | 64 | 128);
    text(btnLbl, 20, 260, 200, bCol, width(btnLbl) > 180 ? 0 : 1, 0.5, bPaper);
    hits.push({ action: btnAction, x: 20, y: 240, w: 200, h: 40 });

    height = Math.min(3200, Math.max(bottom - 48, Math.ceil(height)));
    limit = Math.max(0, height - bottom + 48);
    words[0] = cursor;
    words[1] = bottom;
    words[2] = height;
  }
  function layoutStationDetail({ title, identity, isPriv, addrLabel, mac, apLabel, ch, lanIp, rssi, proximity, proxTone, activity, actTone, frames, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "station-detail";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    let pos = 300;
    box(x, pos, w, 106, panel, 10);
    const rssiStr = rssi + " dBm";
    const rw = width(rssiStr, 1);
    const idFont = width(identity, 1) > (w - 24 - rw) ? 0 : 1;
    text(identity, x + 9, pos + 16, w - 24 - rw, white, idFont, 0, panel);
    text(rssiStr, x + w - 9 - rw, pos + 16, rw, colors[proxTone] || green, 1, 1, panel);
    text(addrLabel, x + 9, pos + 36, 94, isPriv ? orange : colors.aqua, 0, 0, panel);
    text(mac, x + 106, pos + 36, w - 115, gray, 0, 1, panel);
    box(x + 8, pos + 51, w - 16, 1, line);
    text(t("staBelongsTo"), x + 9, pos + 68, 72, gray, 0, 0, panel);
    const apTxt = apLabel + " · CH " + ch;
    text(apTxt, x + 84, pos + 68, w - 93, white, 0, 1, panel);
    if (lanIp) {
      text(t("staLanIp"), x + 9, pos + 90, 72, gray, 0, 0, panel);
      text(lanIp, x + 84, pos + 90, w - 93, colors.aqua, 1, 1, panel);
    } else {
      text(t("frames"), x + 9, pos + 90, 72, gray, 0, 0, panel);
      text(String(frames ?? 0), x + 84, pos + 90, w - 93, white, 1, 1, panel);
    }
    pos += 112;

    const halfW = 109;
    box(x, pos, halfW, 64, panel, 10);
    text(t("staProximity"), x + 9, pos + 14, halfW - 18, gray, 0, 0, panel);
    const proxFont = width(proximity, 1) > (halfW - 18) ? 0 : 1;
    text(proximity, x + 9, pos + 38, halfW - 18, colors[proxTone] || green, proxFont, 0, panel);

    box(x + 115, pos, halfW, 64, panel, 10);
    text(t("staActivity"), x + 124, pos + 14, halfW - 18, gray, 0, 0, panel);
    const actFont = width(activity, 1) > (halfW - 18) ? 0 : 1;
    text(activity, x + 124, pos + 36, halfW - 18, colors[actTone] || white, actFont, 0, panel);
    text((frames ?? 0) + " pkts", x + 124, pos + 53, halfW - 18, gray, 0, 0, panel);

    box(0, 233, 240, 1, line);
    const tLbl = t("staTrackBtn");
    box(20, 240, 104, 40, blue, 10 | 64);
    text(tLbl, 20, 260, 104, ink, width(tLbl) > 94 ? 0 : 1, 0.5, blue);
    hits.push({ action: "staTrack", x: 20, y: 240, w: 104, h: 40 });

    const cLbl = t("staCapBtn");
    box(130, 240, 90, 40, hover, 10 | 128);
    text(cLbl, 130, 260, 90, white, width(cLbl) > 80 ? 0 : 1, 0.5, hover);
    hits.push({ action: "staCapture", x: 130, y: 240, w: 90, h: 40 });

    limit = 0;
    words[0] = cursor;
    words[1] = bottom;
    words[2] = bottom - 48;
  }
  function layoutProbeDetail({ title, isWild, ssid, identity, isPriv, addrLabel, mac, kindLabel, kindTone, lanIp, rssi, proximity, proxTone, count, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "probe-detail";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    let pos = 300;
    box(x, pos, w, 106, panel, 10);
    const rssiStr = rssi + " dBm";
    const rw = width(rssiStr, 1);
    const headTxt = isWild ? identity : ssid;
    const idFont = width(headTxt, 1) > (w - 24 - rw) ? 0 : 1;
    text(headTxt, x + 9, pos + 16, w - 24 - rw, isWild ? white : colors.aqua, idFont, 0, panel);
    text(rssiStr, x + w - 9 - rw, pos + 16, rw, colors[proxTone] || green, 1, 1, panel);
    text(addrLabel, x + 9, pos + 36, 94, isPriv ? orange : colors.aqua, 0, 0, panel);
    text(mac, x + 106, pos + 36, w - 115, gray, 0, 1, panel);
    box(x + 8, pos + 51, w - 16, 1, line);
    text(t("probeKindLbl"), x + 9, pos + 68, 72, gray, 0, 0, panel);
    text(kindLabel, x + 84, pos + 68, w - 93, colors[kindTone] || white, 0, 1, panel);
    text(lanIp ? t("staLanIp") : t("probeDevLbl"), x + 9, pos + 90, 72, gray, 0, 0, panel);
    const devTxt = lanIp ? lanIp : identity;
    text(devTxt, x + 84, pos + 90, w - 93, lanIp ? colors.aqua : white, width(devTxt, 1) > (w - 93) ? 0 : 1, 1, panel);
    pos += 112;

    const halfW = 109;
    box(x, pos, halfW, 64, panel, 10);
    text(t("staProximity"), x + 9, pos + 14, halfW - 18, gray, 0, 0, panel);
    const proxFont = width(proximity, 1) > (halfW - 18) ? 0 : 1;
    text(proximity, x + 9, pos + 38, halfW - 18, colors[proxTone] || green, proxFont, 0, panel);

    box(x + 115, pos, halfW, 64, panel, 10);
    text(t("probeHitsLbl"), x + 124, pos + 14, halfW - 18, gray, 0, 0, panel);
    text(count + t("probeHitsUnit"), x + 124, pos + 38, halfW - 18, colors.aqua, 1, 0, panel);

    box(0, 233, 240, 1, line);
    const tLbl = t("staTrackBtn");
    box(20, 240, 104, 40, blue, 10 | 64);
    text(tLbl, 20, 260, 104, ink, width(tLbl) > 94 ? 0 : 1, 0.5, blue);
    hits.push({ action: "probeTrack", x: 20, y: 240, w: 104, h: 40 });

    const cLbl = t("staCapBtn");
    box(130, 240, 90, 40, hover, 10 | 128);
    text(cLbl, 130, 260, 90, white, width(cLbl) > 80 ? 0 : 1, 0.5, hover);
    hits.push({ action: "probeCapture", x: 130, y: 240, w: 90, h: 40 });

    limit = 0;
    words[0] = cursor;
    words[1] = bottom;
    words[2] = bottom - 48;
  }
  function drawFrameMixBar(bx, by, bw, mgmt, ctrl, data, total, t) {
    text(t("rawFrameMix"), bx, by + 11, bw - 74, gray, 0, 0, panel);
    text(total + " " + t("capPkts"), bx + bw - 72, by + 11, 72, white, 0, 1, panel);
    const barY = by + 20;
    if (total > 0) {
      const mw = Math.round(bw * mgmt / total);
      const cw = Math.round(bw * ctrl / total);
      const dw = Math.max(0, bw - mw - cw);
      if (mw > 0) box(bx, barY, mw, 7, orange, 2);
      if (cw > 0) box(bx + mw, barY, cw, 7, blue, 2);
      if (dw > 0) box(bx + mw + cw, barY, dw, 7, green, 2);
    } else {
      box(bx, barY, bw, 7, hover, 3);
    }
    const mp = total ? Math.round(mgmt * 100 / total) : 0;
    const cp = total ? Math.round(ctrl * 100 / total) : 0;
    const dp = total ? Math.max(0, 100 - mp - cp) : 0;
    const colW = Math.floor(bw / 3);
    text(t("rawMgmtShort") + " " + mp + "%", bx, by + 36, colW, orange, 0, 0, panel);
    text(t("rawCtrlShort") + " " + cp + "%", bx + colW, by + 36, colW, blue, 0, 0.5, panel);
    text(t("rawDataShort") + " " + dp + "%", bx + colW * 2, by + 36, bw - colW * 2, green, 0, 1, panel);
  }
  function layoutApTraffic({ title, apName, ch, running, left, secUnit, progress, pps, peak, targetPps, total, mgmt, ctrl, data, targetPkts, verdict, verdictTone, seriesData, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "ap-traffic";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    let pos = 300;
    box(x, pos, w, 30, panel, 9);
    text(verdict, x + 9, pos + 15, 92, colors[verdictTone] || gray, 0, 0, panel);
    const rightTxt = running ? ("CH " + ch + " · " + left + secUnit) : (apName + " · CH " + ch);
    text(rightTxt, x + 102, pos + 15, w - 111, colors.aqua, 0, 1, panel);
    if (running) {
      box(x + 8, pos + 26, w - 16, 2, hover, 1);
      const pw = Math.round((w - 16) * Math.max(0, Math.min(1, progress ?? 0)));
      if (pw > 0) box(x + 8, pos + 26, pw, 2, colors.aqua, 1);
    }
    pos += 34;

    box(x, pos, w, 68, panel, 10);
    text(pps + "/s", x + 9, pos + 13, 62, blue, 1, 0, panel);
    text(t("rawTargetRate") + " " + targetPps + "/s", x + 74, pos + 13, 76, green, 0, 0.5, panel);
    text(t("peakRate") + " " + peak + "/s", x + 152, pos + 13, 63, gray, 0, 1, panel);
    options = { series: seriesData || [], seriesMax: Math.max(20, peak || 0, pps || 0) };
    series(x + 8, pos + 25, w - 16, 36);
    pos += 72;

    box(x, pos, w, 74, panel, 10);
    drawFrameMixBar(x + 8, pos, w - 16, mgmt, ctrl, data, total, t);
    box(x + 8, pos + 44, w - 16, 1, line);
    const tgtPct = total ? Math.min(100, Math.round(targetPkts * 100 / total)) : 0;
    const othPct = total ? Math.max(0, 100 - tgtPct) : 0;
    text(t("rawThisAp") + " " + tgtPct + "%", x + 8, pos + 54, 102, colors.aqua, 0, 0, panel);
    const othTone = (total >= 30 && othPct >= 65) ? orange : gray;
    text(t("rawOthers") + " " + othPct + "%", x + 112, pos + 54, 104, othTone, 0, 1, panel);
    const shareW = w - 16;
    box(x + 8, pos + 63, shareW, 6, hover, 3);
    if (total > 0) {
      const tw = Math.round(shareW * tgtPct / 100);
      if (tw > 0) box(x + 8, pos + 63, tw, 6, colors.aqua, 2);
      if (shareW - tw > 0) box(x + 8 + tw, pos + 63, shareW - tw, 6, (total >= 30 && othPct >= 65) ? orange : line, 2);
    }

    box(0, 233, 240, 1, line);
    if (running) {
      const bLbl = t("stopObserve");
      box(20, 240, 200, 40, 0x4106, 10 | 64 | 128);
      text(bLbl, 20, 260, 200, pink, width(bLbl) > 180 ? 0 : 1, 0.5, 0x4106);
      hits.push({ action: "stopScan", x: 20, y: 240, w: 200, h: 40 });
    } else {
      const sLbl = t("startRaw");
      box(20, 240, 94, 40, blue, 10 | 64);
      text(sLbl, 20, 260, 94, ink, width(sLbl) > 84 ? 0 : 1, 0.5, blue);
      hits.push({ action: "startRaw", x: 20, y: 240, w: 94, h: 40 });

      const chLbl = t("rawSwitchCh");
      box(118, 240, 48, 40, hover, 10);
      text(chLbl, 118, 260, 48, white, width(chLbl) > 42 ? 0 : 1, 0.5, hover);
      hits.push({ action: "apRawChannel", x: 118, y: 240, w: 48, h: 40 });

      const cLbl = t("staCapBtn");
      box(170, 240, 50, 40, hover, 10 | 128);
      text(cLbl, 170, 260, 50, white, width(cLbl) > 44 ? 0 : 1, 0.5, hover);
      hits.push({ action: "apRawCapture", x: 170, y: 240, w: 50, h: 40 });
    }

    limit = 0;
    words[0] = cursor;
    words[1] = bottom;
    words[2] = bottom - 48;
  }
  function layoutChannelTraffic({ title, running, ch, fixCh, left, secUnit, progress, pps, peak, total, mgmt, ctrl, data, verdict, verdictTone, seriesData, markedCount, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "channel-traffic";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    let pos = 300;
    box(x, pos, w, 34, panel, 9);
    const tabs = [["lock", t("chTabLock")], ["traffic", t("chTabTraffic")], ["radar", t("chTabRadar")]];
    const tabW = (w - 3) / 3;
    for (let i = 0; i < 3; i++) {
      const tx = x + 3 + tabW * i;
      const sel = i === 1;
      if (sel) box(tx, pos + 3, tabW - 3, 28, hover, 6);
      text(tabs[i][1], tx, pos + 17, tabW - 3, sel ? white : gray, 0, 0.5, sel ? hover : panel);
      hits.push({ action: "channelTab:" + tabs[i][0], x: tx, y: pos, w: tabW, h: 34 });
    }
    pos += 38;

    box(x, pos, w, 26, panel, 8);
    text(verdict, x + 9, pos + 13, 108, colors[verdictTone] || gray, 0, 0, panel);
    const chTxt = running ? ("CH " + ch + " · " + left + secUnit) : ("CH " + fixCh + " · " + (fixCh > 14 ? "5G" : "2.4G"));
    text(chTxt, x + 120, pos + 13, w - 129, colors.aqua, 0, 1, panel);
    if (running) {
      box(x + 8, pos + 22, w - 16, 2, hover, 1);
      const pw = Math.round((w - 16) * Math.max(0, Math.min(1, progress ?? 0)));
      if (pw > 0) box(x + 8, pos + 22, pw, 2, colors.aqua, 1);
    }
    pos += 30;

    box(x, pos, w, 60, panel, 10);
    text(pps + "/s", x + 9, pos + 12, 90, blue, 1, 0, panel);
    text(t("peakRate") + " " + peak + "/s", x + 102, pos + 12, w - 111, gray, 0, 1, panel);
    options = { series: seriesData || [], seriesMax: Math.max(20, peak || 0, pps || 0) };
    series(x + 8, pos + 22, w - 16, 32);
    pos += 64;

    box(x, pos, w, 46, panel, 10);
    drawFrameMixBar(x + 8, pos, w - 16, mgmt, ctrl, data, total, t);

    box(0, 233, 240, 1, line);
    if (running) {
      const bLbl = t("stopObserve");
      box(20, 240, 200, 40, 0x4106, 10 | 64 | 128);
      text(bLbl, 20, 260, 200, pink, width(bLbl) > 180 ? 0 : 1, 0.5, 0x4106);
      hits.push({ action: "stopScan", x: 20, y: 240, w: 200, h: 40 });
    } else if (markedCount > 0) {
      const sLbl = t("startRaw");
      box(20, 240, 126, 40, blue, 10 | 64);
      text(sLbl, 20, 260, 126, ink, width(sLbl) > 116 ? 0 : 1, 0.5, blue);
      hits.push({ action: "startChRaw", x: 20, y: 240, w: 126, h: 40 });

      const mLbl = t("rawMarkedBtn") + " " + markedCount;
      box(152, 240, 68, 40, hover, 10 | 128);
      text(mLbl, 152, 260, 68, white, width(mLbl) > 60 ? 0 : 1, 0.5, hover);
      hits.push({ action: "go:markedMonitor", x: 152, y: 240, w: 68, h: 40 });
    } else {
      const sLbl = t("startRaw");
      box(20, 240, 200, 40, blue, 10 | 64 | 128);
      text(sLbl, 20, 260, 200, ink, width(sLbl) > 180 ? 0 : 1, 0.5, blue);
      hits.push({ action: "startChRaw", x: 20, y: 240, w: 200, h: 40 });
    }

    limit = 0;
    words[0] = cursor;
    words[1] = bottom;
    words[2] = bottom - 48;
  }
  function layoutChannelLock({ title, curCh, fixCh, chanHop, band, channels, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "channel-lock";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    let pos = 300;
    box(x, pos, w, 34, panel, 9);
    const tabs = [["lock", t("chTabLock")], ["traffic", t("chTabTraffic")], ["radar", t("chTabRadar")]];
    const tabW = (w - 3) / 3;
    for (let i = 0; i < 3; i++) {
      const tx = x + 3 + tabW * i;
      const sel = i === 0;
      if (sel) box(tx, pos + 3, tabW - 3, 28, hover, 6);
      text(tabs[i][1], tx, pos + 17, tabW - 3, sel ? white : gray, 0, 0.5, sel ? hover : panel);
      hits.push({ action: "channelTab:" + tabs[i][0], x: tx, y: pos, w: tabW, h: 34 });
    }
    pos += 40;
    const bandTabW = (w - 3) / 2;

    box(x, pos, w, 50, panel, 10);
    text(t("currentChannel"), x + 9, pos + 14, 110, gray, 0, 0, panel);
    text("CH " + curCh + " · " + (curCh > 14 ? "5G" : "2.4G"), x + 120, pos + 14, 95, colors.aqua, 0, 1, panel);
    box(x + 9, pos + 25, w - 18, 1, line);
    text(t("chanHop"), x + 9, pos + 37, 110, gray, 0, 0, panel);
    text(t(chanHop ? "enabled" : "disabled"), x + 120, pos + 37, 95, chanHop ? green : orange, 0, 1, panel);
    pos += 56;

    box(x, pos, w, 32, panel, 9);
    const bands = ["2.4G", "5G"];
    for (let i = 0; i < 2; i++) {
      const tx = x + 3 + bandTabW * i;
      const sel = band === bands[i];
      if (sel) box(tx, pos + 3, bandTabW - 3, 26, hover, 6);
      text(bands[i], tx, pos + 16, bandTabW - 3, sel ? white : gray, 0, 0.5, sel ? hover : panel);
      hits.push({ action: "chBand:" + bands[i], x: tx, y: pos, w: bandTabW, h: 32 });
    }
    pos += 38;

    for (let i = 0; i < channels.length; i++) {
      if (pos + 40 > 3380) break;
      const ch = channels[i];
      const cy = pos + 20;
      icon("dual", x + 14, cy, colors.aqua);
      text("CH " + ch, x + 32, cy, 116, white, 1, 0, black);
      if (ch === fixCh) text("✓", x + 150, cy, 48, green, 1, 1, black);
      icon("next", x + w - 11, cy, gray);
      if (i < channels.length - 1) box(x, pos + 39, w, 1, line);
      hits.push({ action: "setCh:" + ch, x, y: pos, w, h: 40 });
      pos += 40;
    }

    box(0, 233, 240, 1, line);
    const bLbl = t(chanHop ? "lockChannel" : "enableHop");
    box(20, 240, 200, 40, blue, 10 | 64 | 128);
    text(bLbl, 20, 260, 200, ink, width(bLbl) > 180 ? 0 : 1, 0.5, blue);
    hits.push({ action: "toggleHop", x: 20, y: 240, w: 200, h: 40 });

    const height = Math.min(3200, Math.max(bottom - 48, Math.ceil(pos - 296 + 4)));
    limit = Math.max(0, height - bottom + 48);
    words[0] = cursor;
    words[1] = bottom;
    words[2] = height;
  }
  function layoutDetect({ title, patrolling, ch, elapsed, pkts, deauth, sae, pine, rid, bleAlerts, hasAlerts, rows, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "detect-view";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    let pos = 300;
    const cols = [
      [t("detectDeauth"), deauth, deauth > 0 ? pink : blue],
      [t("detectPine"), pine + sae, pine + sae > 0 ? orange : blue],
      [t("detectRid"), rid, rid > 0 ? colors.aqua : blue],
      ["BLE", bleAlerts, bleAlerts > 0 ? orange : green],
    ];
    const cw = 53;
    cols.forEach(([lbl, val, col], i) => {
      const bx = x + i * 57;
      box(bx, pos, cw, 44, panel, 8);
      text(lbl, bx + 2, pos + 12, cw - 4, gray, 0, 0.5, panel);
      text(String(val), bx + 2, pos + 31, cw - 4, col, 1, 0.5, panel);
    });
    pos += 50;

    if (patrolling) {
      box(x, pos, w, 28, panel, 8);
      text(t("detectPatrolling"), x + 9, pos + 14, 102, colors.aqua, 0, 0, panel);
      text("CH " + ch + " · " + elapsed + t("secUnit") + " · " + pkts, x + 114, pos + 14, 101, white, 0, 1, panel);
      pos += 34;
    }

    let height = bottom - 48;
    if (!rows.length) {
      text(t("detectNone"), x + 4, pos + 16, w - 8, gray, 0, 0.5, black);
      pos += 34;
    } else {
      const limitRows = patrolling ? Math.min(rows.length, 2) : rows.length;
      for (let i = 0; i < limitRows; i++) {
        if (pos + 42 > 3380) break;
        const item = rows[i];
        const cy = pos + 21;
        const bCol = item.kind === "deauth" ? pink : item.kind === "remoteId" ? colors.aqua : item.kind === "tracker" ? pink : orange;
        const bTxt = item.kind === "ble" ? "BLE" : item.kind === "deauth" ? "DE" : item.kind === "remoteId" ? "RID" : item.kind === "sae" ? "SAE" : item.kind === "tracker" ? "TRK" : "PIN";
        box(x, cy - 10, 28, 20, panel, 6);
        text(bTxt, x, cy, 28, bCol, 0, 0.5, panel);
        const rightTxt = item.rssi != null ? String(item.rssi) : "";
        const rw = rightTxt ? width(rightTxt, 0) + 4 : 0;
        if (rightTxt) text(rightTxt, x + w - (item.bleIdx != null ? 24 : 8) - rw, cy, rw, white, 0, 1);
        if (item.bleIdx != null) icon("next", x + w - 10, cy, gray);
        const avail = w - 34 - (item.bleIdx != null ? 20 : 6) - (rw ? rw + 4 : 0);
        text(item.main, x + 34, cy - 8, avail, white, 1, 0);
        text(item.sub, x + 34, cy + 9, avail, bCol, 0, 0);
        if (i < limitRows - 1) box(x, pos + 41, w, 1, line);
        if (!patrolling && item.bleIdx != null) hits.push({ action: "detectBle:" + item.bleIdx, x, y: pos, w, h: 42 });
        pos += 42;
      }
      pos += 4;
    }

    if (!patrolling) {
      const links = [
        ["ble", t("detectPatrolBle"), "go:ble", colors.aqua],
        ["capture", t("detectPatrolCap"), "goCapEvents", pink],
      ];
      links.forEach(([ic, lbl, act, icCol], idx) => {
        if (pos + 40 > 3380) return;
        const cy = pos + 20;
        icon(ic, x + 14, cy, icCol);
        text(lbl, x + 32, cy, w - 58, white, 1, 0, black);
        icon("next", x + w - 11, cy, gray);
        if (idx === 0) box(x, pos + 39, w, 1, line);
        hits.push({ action: act, x, y: pos, w, h: 40 });
        pos += 40;
      });
      height = pos - 296 + 4;
    }

    box(0, 233, 240, 1, line);
    if (patrolling) {
      const sLbl = t("stopObserve");
      box(20, 240, 200, 40, 0x4106, 10 | 64 | 128);
      text(sLbl, 20, 260, 200, pink, width(sLbl) > 180 ? 0 : 1, 0.5, 0x4106);
      hits.push({ action: "detectStop", x: 20, y: 240, w: 200, h: 40 });
    } else {
      const pLbl = t("detectStart");
      box(20, 240, 132, 40, blue, 10 | 64);
      text(pLbl, 20, 260, 132, ink, width(pLbl) > 122 ? 0 : 1, 0.5, blue);
      hits.push({ action: "detectStart", x: 20, y: 240, w: 132, h: 40 });
      const cPaper = hasAlerts ? hover : 0x18e4, cCol = hasAlerts ? white : gray;
      const cLbl = t("detectClear");
      box(158, 240, 62, 40, cPaper, 10 | 128);
      text(cLbl, 158, 260, 62, cCol, width(cLbl) > 54 ? 0 : 1, 0.5, cPaper);
      if (hasAlerts) hits.push({ action: "detectClear", x: 158, y: 240, w: 62, h: 40 });
    }

    height = Math.min(3200, Math.max(bottom - 48, Math.ceil(height)));
    limit = Math.max(0, height - bottom + 48);
    words[0] = cursor;
    words[1] = bottom;
    words[2] = height;
  }
  function layoutLan({ title, tab, current, statusLbl, scanning, probed, total, progress, hostCount, hosts, health, auditActive, auditDone, auditProbed, auditTotal, suspectCount, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "lan-view";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    let pos = 300;
    if (!current) {
      box(x, 316, w, 92, panel, 12);
      text("Wi-Fi", 18, 342, 70, gray, 0, 0, panel);
      text(statusLbl, 90, 342, 132, orange, 0, 1, panel);
      const lines = wrap(t("connectFirst"), w - 20, 0);
      lines.slice(0, 2).forEach((ln, i) => text(ln, 18, 368 + i * 16, w - 20, gray, 0, 0, panel));

      box(0, 233, 240, 1, line);
      const jLbl = t("join");
      box(20, 240, 200, 40, blue, 10 | 64 | 128);
      text(jLbl, 20, 260, 200, ink, width(jLbl) > 180 ? 0 : 1, 0.5, blue);
      hits.push({ action: "network", x: 20, y: 240, w: 200, h: 40 });
      limit = 0;
      words[0] = cursor;
      words[1] = bottom;
      words[2] = bottom - 48;
      return;
    }

    box(x, pos, w, 32, panel, 9);
    const lanTabs = [["hosts", t("lanTabHosts")], ["health", t("lanTabHealth")], ["audit", t("lanTabAudit")]];
    const tabW = (w - 3) / 3;
    for (let i = 0; i < 3; i++) {
      const tx = x + 3 + tabW * i;
      const sel = tab === lanTabs[i][0];
      if (sel) box(tx, pos + 3, tabW - 3, 26, hover, 6);
      text(lanTabs[i][1], tx, pos + 16, tabW - 3, sel ? white : gray, 0, 0.5, sel ? hover : panel);
      hits.push({ action: "lanTab:" + lanTabs[i][0], x: tx, y: pos, w: tabW, h: 32 });
    }
    pos += 36;

    if (tab === "health") {
      const h = health || {};
      const hAct = Boolean(h.active);
      const loss = h.loss ?? 0;
      const dnsSt = h.dnsState ?? 0;
      const jit = h.jitterMs;
      let vKey = "lanHealthIdle", vCol = gray;
      if (hAct) { vKey = "lanHealthChecking"; vCol = colors.aqua; }
      else if ((h.sent ?? 0) > 0) {
        if (loss >= 20 || (h.recv ?? 0) === 0) { vKey = "lanHealthDown"; vCol = pink; }
        else if (dnsSt === 3) { vKey = "lanHealthNoDns"; vCol = orange; }
        else if (jit != null && jit >= 25) { vKey = "lanHealthJitter"; vCol = orange; }
        else { vKey = "lanHealthOk"; vCol = green; }
      }
      box(x, pos, w, 30, panel, 9);
      text(t(vKey), x + 9, pos + 15, 160, vCol, 0, 0, panel);
      text((h.sent ?? 0) + "/20", x + 170, pos + 15, 45, colors.aqua, 0, 1, panel);
      pos += 34;

      const rttSeries = (h.rtts || []).filter(v => v >= -1).map(v => ({ value: v > 0 ? v : 0 }));
      box(x, pos, w, 58, panel, 10);
      const maxRtt = Math.max(30, h.maxMs ?? 0, 10);
      options = { series: rttSeries, seriesMax: maxRtt };
      series(x + 8, pos + 10, w - 16, 40);
      pos += 62;

      const halfW = 109;
      box(x, pos, halfW, 38, panel, 8);
      text(t("lanRttAvg"), x + 8, pos + 11, halfW - 16, gray, 0, 0, panel);
      text(h.avgMs != null ? (h.avgMs + " ms") : "—", x + 8, pos + 27, halfW - 16, h.avgMs != null ? green : gray, 1, 0, panel);
      box(x + 115, pos, halfW, 38, panel, 8);
      text(t("lanJitter"), x + 123, pos + 11, halfW - 16, gray, 0, 0, panel);
      text(jit != null ? (jit + " ms") : "—", x + 123, pos + 27, halfW - 16, jit != null && jit >= 25 ? orange : colors.aqua, 1, 0, panel);
      pos += 42;

      box(x, pos, halfW, 38, panel, 8);
      text(t("lanLoss"), x + 8, pos + 11, halfW - 16, gray, 0, 0, panel);
      text((h.sent ?? 0) > 0 ? (loss + "%") : "—", x + 8, pos + 27, halfW - 16, loss > 0 ? orange : blue, 1, 0, panel);
      box(x + 115, pos, halfW, 38, panel, 8);
      text(t("lanDns"), x + 123, pos + 11, halfW - 16, gray, 0, 0, panel);
      const dnsTxt = dnsSt === 2 ? ((h.dnsMs ?? 1) + " ms") : dnsSt === 1 ? t("lanDnsTesting") : dnsSt === 3 ? t("lanDnsFail") : "—";
      const dnsCol = dnsSt === 2 ? green : dnsSt === 3 ? pink : dnsSt === 1 ? colors.aqua : gray;
      text(dnsTxt, x + 123, pos + 27, halfW - 16, dnsCol, 1, 0, panel);
      pos += 42;

      box(0, 233, 240, 1, line);
      const act = hAct ? "lanStop" : "lanHealthStart";
      const lbl = t(hAct ? "stopScan" : "lanHealthStart");
      const paper = hAct ? 0x4106 : blue, col = hAct ? pink : ink;
      box(20, 240, 200, 40, paper, 10 | 64 | 128);
      text(lbl, 20, 260, 200, col, width(lbl) > 180 ? 0 : 1, 0.5, paper);
      hits.push({ action: act, x: 20, y: 240, w: 200, h: 40 });
      const height = Math.min(3200, Math.max(bottom - 48, Math.ceil(pos - 296 + 4)));
      limit = Math.max(0, height - bottom + 48);
      words[0] = cursor;
      words[1] = bottom;
      words[2] = height;
      return;
    }

    if (tab === "audit") {
      let height = bottom - 48;
      const aRunning = auditActive || scanning;
      const vTxt = aRunning ? t("lanAuditRunning")
        : auditDone ? (suspectCount > 0 ? (suspectCount + " " + t("lanAuditAlert")) : t("lanAuditSafe"))
        : t("lanTabAudit");
      const vCol = aRunning ? colors.aqua : !auditDone ? gray : suspectCount > 0 ? pink : green;
      box(x, pos, w, 34, panel, 9);
      text(vTxt, x + 9, pos + 17, 154, vCol, 0, 0, panel);
      text(auditTotal > 0 ? (auditProbed + "/" + auditTotal) : (hosts.length + " IP"), x + 165, pos + 17, 50, white, 0, 1, panel);
      pos += 38;

      if (!hosts.length && !aRunning) {
        const lines = wrap(t("lanAuditIdle"), w - 12, 0);
        lines.slice(0, 3).forEach((ln, i) => text(ln, x + 6, pos + 20 + i * 16, w - 12, gray, 0, 0.5, black));
      } else {
        const portNames = [[1, "554"], [2, "80"], [4, "8080"], [8, "8000"], [16, "37777"]];
        for (let i = 0; i < hosts.length; i++) {
          if (pos + 44 > 3380) break;
          const h = hosts[i];
          const cy = pos + 22;
          const risk = h.risk || 0;
          const rCol = risk === 2 ? pink : risk === 1 ? orange : green;
          const badge = risk === 2 ? "CAM" : risk === 1 ? "CHK" : "OK";
          box(x, cy - 10, 30, 20, panel, 6);
          text(badge, x, cy, 30, rCol, 0, 0.5, panel);
          icon("next", x + w - 10, cy, gray);
          const openList = portNames.filter(([m]) => (h.ports || 0) & m).map(([, n]) => n).join(",");
          const sub = openList ? (t("lanPortOpen") + " " + openList + (h.vendor ? " · " + h.vendor : ""))
            : (h.vendor || h.mac || "ARP");
          text(h.ip, x + 36, cy - 8, w - 58, white, 1, 0);
          text(sub, x + 36, cy + 9, w - 58, risk > 0 ? rCol : gray, 0, 0);
          if (i < hosts.length - 1) box(x, pos + 43, w, 1, line);
          hits.push({ action: "lanHost:" + i, x, y: pos, w, h: 44 });
          pos += 44;
        }
        height = pos - 296 + 4;
      }
      box(0, 233, 240, 1, line);
      const act = aRunning ? "lanStop" : "lanAuditStart";
      const lbl = t(aRunning ? "stopScan" : "lanAuditStart");
      const paper = aRunning ? 0x4106 : blue, col = aRunning ? pink : ink;
      box(20, 240, 200, 40, paper, 10 | 64 | 128);
      text(lbl, 20, 260, 200, col, width(lbl) > 180 ? 0 : 1, 0.5, paper);
      hits.push({ action: act, x: 20, y: 240, w: 200, h: 40 });
      height = Math.min(3200, Math.max(bottom - 48, Math.ceil(height)));
      limit = Math.max(0, height - bottom + 48);
      words[0] = cursor;
      words[1] = bottom;
      words[2] = height;
      return;
    }

    box(x, pos, w, 40, panel, 10);
    text(current.name, x + 9, pos + 12, 136, white, 1, 0, panel);
    text(current.band + " · CH " + current.channel, x + 148, pos + 12, 67, colors.aqua, 0, 1, panel);
    text(current.ip + "  GW " + (current.gateway || "—"), x + 9, pos + 29, w - 18, green, 0, 0, panel);
    pos += 44;

    const drawHostRow = (h, ry, drawLine, clickable) => {
      const cy = ry + 22;
      const badge = h.gw ? "GW" : h.self ? "ME" : "IP";
      const bCol = h.gw ? colors.aqua : h.self ? green : gray;
      box(x, cy - 10, 26, 20, panel, 6);
      text(badge, x, cy, 26, bCol, 0, 0.5, panel);
      const rttStr = h.rtt != null ? h.rtt + " ms" : "";
      const rw = rttStr ? width(rttStr, 0) + 4 : 0;
      if (rttStr) text(rttStr, x + w - 18 - rw, cy, rw, green, 0, 1);
      if (clickable) icon("next", x + w - 10, cy, gray);
      const avail = w - 32 - (clickable ? 18 : 6) - (rw ? rw + 4 : 0);
      text(h.ip, x + 32, cy - 8, avail, white, 1, 0);
      const sub = (h.mac || "ARP …") + (h.vendor ? " · " + h.vendor : "");
      text(sub, x + 32, cy + 9, avail, gray, 0, 0);
      if (drawLine) box(x, ry + 43, w, 1, line);
    };

    let height = bottom - 48;
    if (scanning) {
      box(x, pos, w, 54, panel, 10);
      text(t("lanScanning"), x + 9, pos + 14, 130, white, 0, 0, panel);
      text(probed + "/" + total, x + 140, pos + 14, 75, colors.aqua, 0, 1, panel);
      box(x + 9, pos + 26, w - 18, 5, hover, 2);
      const pw = Math.round((w - 18) * Math.max(0, Math.min(1, progress ?? 0)));
      if (pw > 0) box(x + 9, pos + 26, pw, 5, blue, 2);
      text(t("lanHosts"), x + 9, pos + 42, 110, gray, 0, 0, panel);
      text(String(hostCount ?? 0), x + 120, pos + 42, 95, green, 1, 1, panel);
      pos += 60;
      const maxPrev = Math.min(hosts.length, Math.floor((481 - pos) / 44));
      for (let i = 0; i < maxPrev; i++) {
        drawHostRow(hosts[i], pos, i < maxPrev - 1, false);
        pos += 44;
      }
      box(0, 233, 240, 1, line);
      const sLbl = t("stopScan");
      box(20, 240, 200, 40, 0x4106, 10 | 64 | 128);
      text(sLbl, 20, 260, 200, pink, width(sLbl) > 180 ? 0 : 1, 0.5, 0x4106);
      hits.push({ action: "lanStop", x: 20, y: 240, w: 200, h: 40 });
    } else {
      if (!hosts.length) {
        const lines = wrap(t("lanReadyHint"), w - 12, 0);
        lines.slice(0, 3).forEach((ln, i) => text(ln, x + 6, pos + 24 + i * 17, w - 12, gray, 0, 0.5, black));
      } else {
        for (let i = 0; i < hosts.length; i++) {
          if (pos + 44 > 3380) break;
          drawHostRow(hosts[i], pos, i < hosts.length - 1, true);
          hits.push({ action: "lanHost:" + i, x, y: pos, w, h: 44 });
          pos += 44;
        }
        height = pos - 296 + 4;
      }
      box(0, 233, 240, 1, line);
      const hasGw = Boolean(current.gateway);
      const scanW = hasGw ? 128 : 200;
      const sLbl = t("lanScan");
      box(20, 240, scanW, 40, blue, hasGw ? (10 | 64) : (10 | 64 | 128));
      text(sLbl, 20, 260, scanW, ink, width(sLbl) > scanW - 10 ? 0 : 1, 0.5, blue);
      hits.push({ action: "lanScan", x: 20, y: 240, w: scanW, h: 40 });
      if (hasGw) {
        const gLbl = t("lanPingGw");
        box(154, 240, 66, 40, hover, 10 | 128);
        text(gLbl, 154, 260, 66, white, width(gLbl) > 58 ? 0 : 1, 0.5, hover);
        hits.push({ action: "lanPingGw", x: 154, y: 240, w: 66, h: 40 });
      }
    }

    height = Math.min(3200, Math.max(bottom - 48, Math.ceil(height)));
    limit = Math.max(0, height - bottom + 48);
    words[0] = cursor;
    words[1] = bottom;
    words[2] = height;
  }
  function layoutLanHost({ title, host, targetIp, pingActive, pingSent, pingRecv, pingLastMs, pingMinMs, pingMaxMs, pingAvgMs, pingDone, pingErr, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "lan-host";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224, halfW = 109;
    let pos = 300;
    const roleLbl = host?.gw ? t("lanRoleGw") : host?.self ? t("lanRoleSelf") : t("lanRoleHost");
    const roleCol = host?.gw ? colors.aqua : host?.self ? green : white;
    box(x, pos, w, 74, panel, 10);
    text(targetIp || host?.ip || "—", x + 9, pos + 14, 135, white, 1, 0, panel);
    text(roleLbl, x + 146, pos + 14, 69, roleCol, 0, 1, panel);
    box(x + 9, pos + 26, w - 18, 1, line);
    text("MAC", x + 9, pos + 38, 42, gray, 0, 0, panel);
    text(host?.mac || "—", x + 54, pos + 38, 161, white, 0, 1, panel);
    box(x + 9, pos + 49, w - 18, 1, line);
    text(t("lanVendor"), x + 9, pos + 61, 64, gray, 0, 0, panel);
    text(host?.vendor || "—", x + 76, pos + 61, 139, colors.aqua, 0, 1, panel);
    pos += 80;

    box(x, pos, halfW, 54, panel, 10);
    text(t("lanRttAvg"), x + 9, pos + 14, halfW - 18, gray, 0, 0, panel);
    const avgTxt = pingAvgMs != null ? pingAvgMs + " ms" : "—";
    text(avgTxt, x + 9, pos + 37, halfW - 18, pingAvgMs != null ? green : gray, 2, 0, panel);
    box(x + 115, pos, halfW, 54, panel, 10);
    text(t("lanLoss"), x + 124, pos + 14, halfW - 18, gray, 0, 0, panel);
    const rxTxt = pingSent > 0 ? (pingRecv + "/" + pingSent) : "—";
    const rxCol = !pingSent ? gray : pingRecv > 0 ? blue : orange;
    text(rxTxt, x + 124, pos + 37, halfW - 18, rxCol, 2, 0, panel);
    pos += 60;

    box(x, pos, w, 34, panel, 10);
    const stTxt = pingActive ? t("lanPinging")
      : pingErr ? ("Ping " + pingErr)
      : pingDone ? (pingRecv > 0 ? t("lanReachable") : t("lanTimeout"))
      : t("lanPing");
    const stCol = pingActive ? colors.aqua : (pingErr || (pingDone && pingRecv === 0)) ? orange : pingDone ? green : gray;
    const rangeTxt = pingMinMs != null ? (pingMinMs + "/" + pingMaxMs + "/" + pingLastMs + " ms") : "";
    text(stTxt, x + 9, pos + 17, rangeTxt ? 96 : w - 18, stCol, 0, 0, panel);
    if (rangeTxt) text(rangeTxt, x + 108, pos + 17, 107, white, 0, 1, panel);

    box(0, 233, 240, 1, line);
    const bAction = pingActive ? "lanStop" : "lanPingStart";
    const bLbl = t(pingActive ? "stopScan" : "lanPing");
    const bPaper = pingActive ? 0x4106 : blue, bCol = pingActive ? pink : ink;
    box(20, 240, 200, 40, bPaper, 10 | 64 | 128);
    text(bLbl, 20, 260, 200, bCol, width(bLbl) > 180 ? 0 : 1, 0.5, bPaper);
    hits.push({ action: bAction, x: 20, y: 240, w: 200, h: 40 });

    limit = 0;
    words[0] = cursor;
    words[1] = bottom;
    words[2] = bottom - 48;
  }
  function layoutConsole({ title, tab, usb, rx, tx, rows, canClear, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "console-view";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    let pos = 300;
    box(x, pos, w, 34, panel, 9);
    const tabs = [["events", t("conTabEvents")], ["usb", t("conTabUsb")]];
    const tabW = (w - 3) / 2;
    for (let i = 0; i < 2; i++) {
      const txPos = x + 3 + tabW * i;
      const sel = tab === tabs[i][0];
      if (sel) box(txPos, pos + 3, tabW - 3, 28, hover, 6);
      text(tabs[i][1], txPos, pos + 17, tabW - 3, sel ? white : gray, 0, 0.5, sel ? hover : panel);
      hits.push({ action: "consoleTab:" + tabs[i][0], x: txPos, y: pos, w: tabW, h: 34 });
    }
    pos += 38;

    box(x, pos, w, 24, panel, 8);
    box(x + 9, pos + 9, 6, 6, usb ? green : orange, 3);
    text("USB " + t(usb ? "yes" : "no"), x + 19, pos + 12, 88, usb ? green : orange, 0, 0, panel);
    text("RX " + (rx ?? 0) + "B · TX " + (tx ?? 0) + "B", x + 109, pos + 12, w - 118, usb ? colors.aqua : gray, 0, 1, panel);
    pos += 28;

    let height = bottom - 48;
    if (!rows.length) {
      if (tab === "usb") {
        text(t("conUsbEmpty"), x + 4, pos + 26, w - 8, gray, 0, 0.5, black);
        const info = wrap(t("conUsbHint"), w - 12, 0);
        info.slice(0, 3).forEach((ln, i) => text(ln, x + 6, pos + 54 + i * 16, w - 12, gray, 0, 0.5, black));
      } else {
        text(t("emptyLog"), x + 4, pos + 44, w - 8, gray, 0, 0.5, black);
      }
    } else {
      for (let i = 0; i < rows.length; i++) {
        if (pos + 38 > 3380) break;
        const item = rows[i];
        if (tab === "usb") {
          const isRx = item.dir === "R";
          const bCol = isRx ? green : colors.aqua;
          box(x + 2, pos + 5, 22, 13, hover, 4);
          text(isRx ? "RX" : "TX", x + 2, pos + 11, 22, bCol, 0, 0.5, hover);
          text(item.at, x + 28, pos + 11, w - 34, gray, 0, 1);
          text(item.text, x + 2, pos + 27, w - 6, white, 0, 0);
          hits.push({ action: "usbRow:" + i, x, y: pos, w, h: 38 });
        } else {
          box(x + 2, pos + 6, 3, 25, colors[item.tone] || blue, 1);
          text(item.title, x + 10, pos + 11, w - 68, white, width(item.title, 0) > w - 68 ? 0 : 0, 0);
          text(item.at, x + w - 56, pos + 11, 52, gray, 0, 1);
          if (item.detail) text(item.detail, x + 10, pos + 27, w - 14, colors[item.tone] || colors.aqua, 0, 0);
          hits.push({ action: "logRow:" + i, x, y: pos, w, h: 38 });
        }
        if (i < rows.length - 1) box(x, pos + 37, w, 1, line);
        pos += 38;
      }
      height = pos - 296 + 4;
    }

    box(0, 233, 240, 1, line);
    const sLbl = t("conSendStatus");
    const sBg = usb ? blue : hover, sFg = usb ? ink : white;
    box(20, 240, 122, 40, sBg, 10 | 64);
    text(sLbl, 20, 260, 122, sFg, width(sLbl) > 112 ? 0 : 1, 0.5, sBg);
    hits.push({ action: "consoleSend", x: 20, y: 240, w: 122, h: 40 });

    const cLbl = t("clear");
    const cAct = tab === "usb" ? "clearSerial" : "clearLog";
    const cBg = canClear ? hover : 0x18e4, cFg = canClear ? white : gray;
    box(148, 240, 72, 40, cBg, 10 | 128);
    text(cLbl, 148, 260, 72, cFg, width(cLbl) > 64 ? 0 : 1, 0.5, cBg);
    if (canClear) hits.push({ action: cAct, x: 148, y: 240, w: 72, h: 40 });

    height = Math.min(3200, Math.max(bottom - 48, Math.ceil(height)));
    limit = Math.max(0, height - bottom + 48);
    words[0] = cursor;
    words[1] = bottom;
    words[2] = height;
  }
  function layoutConsoleDetail({ title, badge, badgeTone, at, headline, body, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "console-detail";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    const pos = 300;
    box(x, pos, w, 176, panel, 10);
    box(x + 9, pos + 9, 44, 18, hover, 5);
    text(badge, x + 9, pos + 18, 44, colors[badgeTone] || colors.aqua, 0, 0.5, hover);
    text(at, x + 58, pos + 18, w - 67, gray, 0, 1, panel);
    box(x + 8, pos + 33, w - 16, 1, line);
    text(headline, x + 9, pos + 49, w - 18, white, width(headline, 1) > w - 18 ? 0 : 1, 0, panel);
    const lines = wrap(body || "—", w - 18, 0);
    lines.slice(0, 6).forEach((ln, i) => text(ln, x + 9, pos + 70 + i * 16, w - 18, colors.aqua, 0, 0, panel));

    box(0, 233, 240, 1, line);
    const okLbl = t("ok");
    box(20, 240, 200, 40, blue, 10 | 64 | 128);
    text(okLbl, 20, 260, 200, ink, width(okLbl) > 180 ? 0 : 1, 0.5, blue);
    hits.push({ action: "back", x: 20, y: 240, w: 200, h: 40 });

    limit = 0;
    words[0] = cursor;
    words[1] = bottom;
    words[2] = bottom - 48;
  }
  function layoutSignal({ title, hasTarget, mode, targetName, targetMeta, liveRssi, tracking, samples, minRssi, maxRssi, seriesData, statusLbl, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "signal-view";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    if (!hasTarget) {
      box(x, 316, w, 94, panel, 12);
      text("Wi-Fi", 18, 340, 70, gray, 0, 0, panel);
      text(statusLbl, 90, 340, 132, orange, 0, 1, panel);
      const lines = wrap(t("sigNoTargets"), w - 20, 0);
      lines.slice(0, 3).forEach((ln, i) => text(ln, 18, 366 + i * 16, w - 20, gray, 0, 0, panel));

      box(0, 233, 240, 1, line);
      const jLbl = t("join");
      box(20, 240, 126, 40, blue, 10 | 64);
      text(jLbl, 20, 260, 126, ink, width(jLbl) > 116 ? 0 : 1, 0.5, blue);
      hits.push({ action: "network", x: 20, y: 240, w: 126, h: 40 });
      const pLbl = t("sigPick");
      box(152, 240, 68, 40, hover, 10 | 128);
      text(pLbl, 152, 260, 68, white, width(pLbl) > 60 ? 0 : 1, 0.5, hover);
      hits.push({ action: "go:signalTargets", x: 152, y: 240, w: 68, h: 40 });
      limit = 0;
      words[0] = cursor;
      words[1] = bottom;
      words[2] = bottom - 48;
      return;
    }

    let pos = 300;
    box(x, pos, w, 30, panel, 9);
    const kindLbl = mode === "ble" ? "BLE" : "Wi-Fi";
    const kindCol = mode === "ble" ? colors.aqua : blue;
    box(x + 4, pos + 4, 34, 22, hover, 6);
    text(kindLbl, x + 4, pos + 15, 34, kindCol, 0, 0.5, hover);
    text(targetName, x + 44, pos + 15, 112, white, 1, 0, panel);
    text(targetMeta, x + 158, pos + 15, tracking ? 56 : 46, colors.aqua, 0, 1, panel);
    if (!tracking) {
      icon("next", x + w - 10, pos + 15, gray);
      hits.push({ action: "go:signalTargets", x, y: pos, w, h: 30 });
    }
    pos += 34;

    box(x, pos, w, 138, panel, 10);
    const rssiTone = liveRssi == null ? gray : liveRssi >= -55 ? green : liveRssi >= -72 ? blue : orange;
    const rssiStr = liveRssi == null ? "—" : liveRssi + " dBm";
    text(rssiStr, x + 10, pos + 19, 132, rssiTone, 3, 0, panel);
    const proxKey = liveRssi == null ? "noReading" : liveRssi >= -48 ? "sigVeryClose" : liveRssi >= -62 ? "sigClose" : liveRssi >= -76 ? "sigMid" : "sigFar";
    text(t(proxKey), x + 144, pos + 19, 70, rssiTone, 0, 1, panel);

    const strength01 = liveRssi == null ? 0 : Math.max(0.05, Math.min(1, (liveRssi + 95) / 60));
    const litSegs = liveRssi == null ? 0 : Math.round(strength01 * 10);
    for (let s = 0; s < 10; s++) {
      const sx = x + 10 + s * 20;
      const on = s < litSegs;
      const sc = s >= 7 ? green : s >= 4 ? blue : orange;
      box(sx, pos + 39, 17, 7, on ? sc : hover, 2);
    }

    options = { series: seriesData || [], seriesMax: 0 };
    series(x + 10, pos + 52, w - 20, 50);

    box(x + 9, pos + 110, w - 18, 1, line);
    const loStr = minRssi != null ? String(minRssi) : "—";
    const hiStr = maxRssi != null ? String(maxRssi) : "—";
    text(t("low") + " " + loStr, x + 10, pos + 125, 70, orange, 0, 0, panel);
    text(t("high") + " " + hiStr, x + 82, pos + 125, 70, green, 0, 0.5, panel);
    text(samples + " pts", x + 154, pos + 125, 60, gray, 0, 1, panel);

    box(0, 233, 240, 1, line);
    if (mode === "current") {
      const rLbl = t("restart");
      box(20, 240, 132, 40, blue, 10 | 64);
      text(rLbl, 20, 260, 132, ink, width(rLbl) > 122 ? 0 : 1, 0.5, blue);
      hits.push({ action: "restart", x: 20, y: 240, w: 132, h: 40 });
      const pLbl = t("sigPick");
      box(158, 240, 62, 40, hover, 10 | 128);
      text(pLbl, 158, 260, 62, white, width(pLbl) > 54 ? 0 : 1, 0.5, hover);
      hits.push({ action: "go:signalTargets", x: 158, y: 240, w: 62, h: 40 });
    } else if (tracking) {
      const sLbl = t("stopObserve");
      box(20, 240, 200, 40, 0x4106, 10 | 64 | 128);
      text(sLbl, 20, 260, 200, pink, width(sLbl) > 180 ? 0 : 1, 0.5, 0x4106);
      hits.push({ action: "sigStop", x: 20, y: 240, w: 200, h: 40 });
    } else {
      const sLbl = t("sigTrack");
      box(20, 240, 132, 40, blue, 10 | 64);
      text(sLbl, 20, 260, 132, ink, width(sLbl) > 122 ? 0 : 1, 0.5, blue);
      hits.push({ action: "sigStart", x: 20, y: 240, w: 132, h: 40 });
      const pLbl = t("sigPick");
      box(158, 240, 62, 40, hover, 10 | 128);
      text(pLbl, 158, 260, 62, white, width(pLbl) > 54 ? 0 : 1, 0.5, hover);
      hits.push({ action: "go:signalTargets", x: 158, y: 240, w: 62, h: 40 });
    }

    limit = 0;
    words[0] = cursor;
    words[1] = bottom;
    words[2] = bottom - 48;
  }
  function layoutChannelRadar({ title, best24, best5, curEval, bars24, bars5, hasAps, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "channel-radar";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    let pos = 300;
    box(x, pos, w, 34, panel, 9);
    const tabs = [["lock", t("chTabLock")], ["traffic", t("chTabTraffic")], ["radar", t("chTabRadar")]];
    const tabW = (w - 3) / 3;
    for (let i = 0; i < 3; i++) {
      const tx = x + 3 + tabW * i;
      const sel = i === 2;
      if (sel) box(tx, pos + 3, tabW - 3, 28, hover, 6);
      text(tabs[i][1], tx, pos + 17, tabW - 3, sel ? white : gray, 0, 0.5, sel ? hover : panel);
      hits.push({ action: "channelTab:" + tabs[i][0], x: tx, y: pos, w: tabW, h: 34 });
    }
    pos += 38;

    if (!hasAps) {
      box(x, pos, w, 68, panel, 10);
      const lines = wrap(t("chRadarEmpty"), w - 18, 0);
      lines.slice(0, 2).forEach((ln, i) => text(ln, x + 9, pos + 22 + i * 18, w - 18, gray, 0, 0.5, panel));
      box(0, 233, 240, 1, line);
      const sLbl = t("csiScanNear");
      box(20, 240, 200, 40, blue, 10 | 64 | 128);
      text(sLbl, 20, 260, 200, ink, width(sLbl) > 180 ? 0 : 1, 0.5, blue);
      hits.push({ action: "go:wifi", x: 20, y: 240, w: 200, h: 40 });
      limit = 0;
      words[0] = cursor;
      words[1] = bottom;
      words[2] = bottom - 48;
      return;
    }

    box(x, pos, w, 34, panel, 9);
    text(t("chRadarBest") + ": 2.4G CH " + best24 + " · 5G CH " + best5, x + 9, pos + 11, w - 18, green, 0, 0, panel);
    if (curEval) {
      const eCol = curEval.tier === "clean" ? green : curEval.tier === "mod" ? orange : pink;
      text(t("chRadarCur") + " CH " + curEval.ch + " · " + t("chRadar" + (curEval.tier === "clean" ? "Clean" : curEval.tier === "mod" ? "Mod" : "Busy")), x + 9, pos + 25, w - 18, eCol, 0, 0, panel);
    }
    pos += 38;

    box(x, pos, w, 52, panel, 10);
    text("2.4G (CH 1–13)", x + 8, pos + 10, w - 16, colors.aqua, 0, 0, panel);
    bars24.forEach((b, i) => {
      const bx = x + 12 + i * 16;
      const bh = Math.max(3, Math.round(b.load * 24));
      const col = b.tier === "clean" ? green : b.tier === "mod" ? orange : pink;
      box(bx, pos + 40 - bh, 11, bh, col, 2);
      if (b.ch === 1 || b.ch === 6 || b.ch === 11) {
        text(String(b.ch), bx - 1, pos + 46, 13, b.ch === best24 ? green : gray, 0, 0.5, panel);
      }
    });
    pos += 56;

    box(x, pos, w, 46, panel, 10);
    text("5G (CH 36–165)", x + 8, pos + 10, w - 16, colors.aqua, 0, 0, panel);
    bars5.forEach((b, i) => {
      const bx = x + 10 + i * 16;
      const bh = Math.max(3, Math.round(b.load * 20));
      const col = b.tier === "clean" ? green : b.tier === "mod" ? orange : pink;
      box(bx, pos + 36 - bh, 11, bh, col, 2);
    });
    pos += 50;

    box(0, 233, 240, 1, line);
    const bLbl = t("lockChannel") + " CH " + best24;
    box(20, 240, 200, 40, blue, 10 | 64 | 128);
    text(bLbl, 20, 260, 200, ink, width(bLbl) > 180 ? 0 : 1, 0.5, blue);
    hits.push({ action: "radarLockBest:" + best24, x: 20, y: 240, w: 200, h: 40 });
    const height = Math.min(3200, Math.max(bottom - 48, Math.ceil(pos - 296 + 4)));
    limit = Math.max(0, height - bottom + 48);
    words[0] = cursor;
    words[1] = bottom;
    words[2] = height;
  }

  function layoutZigbee({ title, active, ch, progress, left, totalFrames, probes, err, channels, pans, overlapCh, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "zigbee-view";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224, halfW = 109;
    let pos = 300;
    box(x, pos, halfW, 38, panel, 8);
    text(t("zbFrames"), x + 8, pos + 11, halfW - 16, gray, 0, 0, panel);
    text(String(totalFrames || 0), x + 8, pos + 27, halfW - 16, blue, 1, 0, panel);
    box(x + 115, pos, halfW, 38, panel, 8);
    text(t("zbPans"), x + 123, pos + 11, halfW - 16, gray, 0, 0, panel);
    text(String(pans?.length ?? 0), x + 123, pos + 27, halfW - 16, (pans?.length ?? 0) > 0 ? green : gray, 1, 0, panel);
    pos += 42;

    if (active) {
      box(x, pos, w, 26, panel, 8);
      text(t("zbSweeping"), x + 9, pos + 11, 140, colors.aqua, 0, 0, panel);
      text("CH " + ch + " · " + left + t("secUnit"), x + 150, pos + 11, 65, white, 0, 1, panel);
      box(x + 8, pos + 20, w - 16, 3, hover, 1);
      const pw = Math.round((w - 16) * Math.max(0, Math.min(1, progress ?? 0)));
      if (pw > 0) box(x + 8, pos + 20, pw, 3, colors.aqua, 1);
      pos += 30;
    }

    let peakCh = 0, peakEd = -127;
    (channels || []).forEach(c => {
      if (c.peak > -120 && c.peak > peakEd) { peakEd = c.peak; peakCh = c.ch; }
    });
    const hasScanned = peakCh > 0 || (totalFrames || 0) > 0 || (probes || 0) > 0;

    box(x, pos, w, 62, panel, 10);
    const ovTxt = err ? ("15.4 " + err) : overlapCh ? (t("zbWifiHit") + overlapCh) : t("zbWifiClear");
    if (peakCh > 0) {
      text(ovTxt, x + 8, pos + 11, w - 96, err ? pink : overlapCh ? orange : green, 0, 0, panel);
      text("CH" + peakCh + " " + peakEd + "dBm", x + w - 84, pos + 11, 76, colors.aqua, 0, 1, panel);
    } else {
      text(ovTxt, x + 8, pos + 11, w - 16, err ? pink : overlapCh ? orange : green, 0, 0, panel);
    }
    (channels || []).forEach((c, i) => {
      const bx = x + 10 + i * 13;
      const edNorm = Math.max(0, Math.min(1, ((c.peak > -120 ? c.peak : -105) + 105) / 60));
      const bh = Math.max(3, Math.round(Math.max(edNorm, Math.min(1, (c.frames || 0) / 10)) * 32));
      const col = c.pans > 0 ? green : c.frames > 0 ? colors.aqua : edNorm > 0.5 ? orange : line;
      box(bx, pos + 52 - bh, 9, bh, col, 2);
      if (i % 5 === 0) text(String(c.ch), bx - 3, pos + 57, 15, gray, 0, 0.5, panel);
    });
    pos += 66;

    let height = bottom - 48;
    if (!pans || !pans.length) {
      if (!active) {
        const lines = wrap(t(hasScanned ? "zbNoneFound" : "zbEmpty"), w - 12, 0);
        const shown = lines.slice(0, 3);
        shown.forEach((ln, i) => text(ln, x + 6, pos + 10 + i * 15, w - 12, gray, 0, 0.5, black));
        height = Math.max(height, pos + 10 + shown.length * 15 - 296 + 6);
      }
    } else {
      for (let i = 0; i < pans.length; i++) {
        if (pos + 42 > 3380) break;
        const p = pans[i];
        const cy = pos + 21;
        const kCol = p.kind === "Thread" ? colors.aqua : green;
        box(x, cy - 10, 32, 20, panel, 6);
        text(p.kind === "Thread" ? "THD" : p.kind === "Zigbee" ? "ZB" : "15.4", x, cy, 32, kCol, 0, 0.5, panel);
        text(p.rssi + " dBm", x + 158, cy, 62, p.rssi > -65 ? green : blue, 0, 1);
        text("PAN " + p.pan, x + 38, cy - 8, 118, white, 1, 0);
        text("CH " + p.ch + " · " + p.frames + "f · LQI " + p.lqi, x + 38, cy + 9, 118, gray, 0, 0);
        if (i < pans.length - 1) box(x, pos + 41, w, 1, line);
        pos += 42;
      }
      height = pos - 296 + 4;
    }

    box(0, 233, 240, 1, line);
    if (active) {
      const sLbl = t("stopScan");
      box(20, 240, 200, 40, 0x4106, 10 | 64 | 128);
      text(sLbl, 20, 260, 200, pink, width(sLbl) > 180 ? 0 : 1, 0.5, 0x4106);
      hits.push({ action: "zbStop", x: 20, y: 240, w: 200, h: 40 });
    } else {
      const hasData = (pans?.length ?? 0) > 0 || (totalFrames || 0) > 0 || hasScanned;
      const bw = hasData ? 132 : 200;
      const sLbl = t("zbScan");
      box(20, 240, bw, 40, blue, hasData ? (10 | 64) : (10 | 64 | 128));
      text(sLbl, 20, 260, bw, ink, width(sLbl) > bw - 10 ? 0 : 1, 0.5, blue);
      hits.push({ action: "zbStart", x: 20, y: 240, w: bw, h: 40 });
      if (hasData) {
        const cLbl = t("clear");
        box(158, 240, 62, 40, hover, 10 | 128);
        text(cLbl, 158, 260, 62, white, width(cLbl) > 54 ? 0 : 1, 0.5, hover);
        hits.push({ action: "zbClear", x: 158, y: 240, w: 62, h: 40 });
      }
    }

    height = Math.min(3200, Math.max(bottom - 48, Math.ceil(height)));
    limit = Math.max(0, height - bottom + 48);
    words[0] = cursor;
    words[1] = bottom;
    words[2] = height;
  }

  function layoutSignalTargets({ title, tab, current, rows, selectedKey, t }) {
    cursor = 3;
    hits = [];
    curBg = black;
    view = "signal-targets";
    bottom = 233;
    icon("back", 36, 28);
    icon("home", 204, 28, white);
    if (width(title, 2) > 134) marquee(title, 53, 28, 134, white, 2, black);
    else text(title, 53, 28, 134, white, 2, 0.5, black);
    hits.push({ action: "back", x: 0, y: 0, w: 58, h: 48 });
    hits.push({ action: "home", x: 182, y: 0, w: 58, h: 48 });
    box(0, 47, 240, 1, line);

    const x = 8, w = 224;
    let pos = 300;
    box(x, pos, w, 34, panel, 9);
    const tabs = [["wifi", t("sigTabWifi")], ["ble", t("sigTabBle")]];
    const tabW = (w - 3) / 2;
    for (let i = 0; i < 2; i++) {
      const tx = x + 3 + tabW * i;
      const sel = tab === tabs[i][0];
      if (sel) box(tx, pos + 3, tabW - 3, 28, hover, 6);
      text(tabs[i][1], tx, pos + 17, tabW - 3, sel ? white : gray, 0, 0.5, sel ? hover : panel);
      hits.push({ action: "sigTab:" + tabs[i][0], x: tx, y: pos, w: tabW, h: 34 });
    }
    pos += 40;

    if (tab === "wifi" && current) {
      const cy = pos + 21;
      icon("wifi", x + 14, cy, green);
      const rssiStr = current.rssi != null ? String(current.rssi) : "";
      const rw = rssiStr ? width(rssiStr, 0) + 4 : 0;
      if (rssiStr) text(rssiStr, x + w - 24 - rw, cy, rw, green, 0, 1);
      icon("next", x + w - 10, cy, gray);
      const avail = w - 34 - 20 - (rw ? rw + 4 : 0);
      text(current.name, x + 32, cy - 8, avail, white, 1, 0);
      text(t("csiCurrent") + " · " + current.band + (selectedKey === "current" ? " ✓" : ""), x + 32, cy + 9, avail, colors.aqua, 0, 0);
      if (rows.length > 0) box(x, pos + 41, w, 1, line);
      hits.push({ action: "pickSigTarget:current", x, y: pos, w, h: 42 });
      pos += 42;
    }

    let height = bottom - 48;
    if (!rows.length && !(tab === "wifi" && current)) {
      text(t(tab === "wifi" ? "noAps" : "bleNoDevs"), x + 4, pos + 28, w - 8, gray, 0, 0.5, black);
      const info = wrap(t("sigHint"), w - 12, 0);
      info.slice(0, 2).forEach((ln, i) => text(ln, x + 6, pos + 58 + i * 16, w - 12, gray, 0, 0.5, black));
    } else {
      for (let i = 0; i < rows.length; i++) {
        if (pos + 44 > 3380) break;
        const item = rows[i];
        const cy = pos + 22;
        const rssi = item.rssi ?? -90;
        const tone = rssi > -60 ? green : rssi > -75 ? blue : orange;
        for (let b = 0; b < 4; b++) {
          const bh = [4, 7, 11, 15][b];
          box(12 + 5 * b, cy + 7 - bh, 3, bh, rssi >= -92 + b * 11 ? tone : line);
        }
        const rssiStr = String(rssi);
        const rw = width(rssiStr);
        text(rssiStr, x + w - 26 - rw, cy, rw, white, 1, 0);
        icon("next", x + w - 11, cy, gray);
        const avail = w - 32 - 22 - (rw + 8);
        text(item.main, x + 32, cy - 8, avail, white, 1, 0);
        text(item.sub + (item.picked ? " ✓" : ""), x + 32, cy + 9, avail, item.picked ? colors.aqua : gray, 0, 0);
        if (i < rows.length - 1) box(x, pos + 43, w, 1, line);
        hits.push({ action: item.action, x, y: pos, w, h: 44 });
        pos += 44;
      }
      height = pos - 296 + 4;
    }

    box(0, 233, 240, 1, line);
    const goAct = tab === "wifi" ? "go:wifi" : "go:ble";
    const goLbl = t(tab === "wifi" ? "csiScanNear" : "bleScan");
    box(20, 240, 200, 40, blue, 10 | 64 | 128);
    text(goLbl, 20, 260, 200, ink, width(goLbl) > 180 ? 0 : 1, 0.5, blue);
    hits.push({ action: goAct, x: 20, y: 240, w: 200, h: 40 });

    height = Math.min(3200, Math.max(bottom - 48, Math.ceil(height)));
    limit = Math.max(0, height - bottom + 48);
    words[0] = cursor;
    words[1] = bottom;
    words[2] = height;
  }
  function pick(x,y,offset) {
    const py=y>=48 && y<bottom?296+y-48+offset:y;
    return hits.find(b=>x>=b.x && x<b.x+b.w && py>=b.y && py<b.y+b.h);
  }
  return {layout,layoutWifi,layoutDual,layoutMap,layoutMotion,layoutBle,layoutCapture,layoutCaptureList,layoutClients,layoutApStations,layoutStationDetail,layoutProbeDetail,layoutApTraffic,layoutChannelTraffic,layoutChannelLock,layoutChannelRadar,layoutZigbee,layoutDetect,layoutLan,layoutLanHost,layoutConsole,layoutConsoleDetail,layoutSignal,layoutSignalTargets,pick,get buffer(){return words.buffer;},get limit(){return limit;},
    get hits(){return hits;},get bottom(){return bottom;}};
}
