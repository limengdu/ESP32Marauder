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
  let cursor=3, bottom=233, limit=0, options, gap=8, view="", hits=[];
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
  function text(str,x,cy,w,color=white,f=1,align=0) {
    if (!str || w<=0) return;
    let len=width(str,f);
    if (len>w) {
      let k=0,sum=width("…",f);
      while(k<str.length && sum+advance(glyphIndex(str[k]),f)<=w) sum+=advance(glyphIndex(str[k++]),f);
      str=str.slice(0,k)+"…";
      len=sum;
    }
    x+=Math.round((w-len)*align);
    for (const c of str) {
      const i=glyphIndex(c), face=i<glyphs.widths[f].length?f:1;
      if(c!==" ") stamp(x-1,cy-(size[face]+4)/2,faceStart[face]+i,color);
      x+=advance(i,face);
    }
  }
  function networkName(str,x,cy,w,bg) {
    if(width(str)<=w) { text(str,x,cy,w); return; }
    if(str.length>32 || cursor+6+2*str.length>words.length) return;
    words[cursor++]=3; words[cursor++]=x; words[cursor++]=cy-9;
    words[cursor++]=w; words[cursor++]=str.length; words[cursor++]=bg;
    for(let i=0;i<str.length;i++) {
      const id=glyphIndex(str[i]);
      words[cursor++]=faceStart[1]+id;
      words[cursor++]=advance(id,1);
    }
  }
  function wrap(str,w,f=1) {
    const lines=[];
    while (width(str,f)>w) {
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
      lines.slice(0,2).forEach((str,i)=>text(str,x,y+h/2+(lines.length>1?i*16-8:0),w,color,f,.5));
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
    const avail=w-8-extra-tail-(right?width(right)+8:0);
    const compact=view==="wifi-results";
    const lines=compact?[label.text]:wrap(label?.text||"",avail);
    const h=compact?46:Math.max(45,lines.length*18+(meta?19:0)+15);
    const cy=y+Math.floor(h/2);
    if (prefix && left.tag==="icon") icon(left.cls,x+14,cy);
    else if (prefix) {
      const tone=colors[left.cls.split(" ")[1]];
      [4,7,11,15].forEach((height,i)=>box(x+4+5*i,cy+7-height,3,height,left.items[i]?.cls?tone:line));
    }
    if(compact) networkName(label.text,x+4+extra,cy-9,avail,black);
    else lines.forEach((str,i)=>text(str,x+4+extra,cy-(meta?(compact?9:10):0)+(i-(lines.length-1)/2)*18,avail));
    if(meta) text(meta,x+4+extra,cy+lines.length*9,avail,gray,0);
    if(right) text(right,x+w-tail-4-width(right),cy,width(right));
    if(arrow) icon("next",x+w-11,cy,gray);
    if(!last) box(x,y+h-1,w,1,line);
    hit(n,x,y,w,h);
    return h;
  }
  function series(x,y,w,h) {
    const data=options.series||[], count=Math.max(24,data.length-1);
    for(const k of [.05,.5,.95]) box(x,y+h*k,w,1,line);
    const barW=Math.max(2,Math.ceil((w-4)/count));
    for(let i=0;i<data.length;i++) {
      const p=data[i];
      if(p.value===null) continue;
      const a=2+Math.round(i*(w-4)/count);
      const b=Math.min(h-2,Math.max(0,Math.round(h*(.95-.009*(p.value+100)))));
      if(h-2-b-2>0) box(x+a,y+b+2,Math.min(barW,w-a),h-4-b,0x0165);
    }
    let previous=null;
    for(let i=0;i<data.length;i++) {
      const p=data[i], a=2+Math.round(i*(w-4)/count);
      if(p.value===null){previous=null;continue;}
      const b=Math.min(h-2,Math.max(0,Math.round(h*(.95-.009*(p.value+100)))));
      box(x+a,y+b,2,2,green);
      if(previous) {
        const distance=Math.max(a-previous.a,Math.abs(b-previous.b));
        for(let j=0;j<distance;j++) box(x+previous.a+(a-previous.a)*j/distance,y+previous.b+(b-previous.b)*j/distance,2,2,green);
      }
      previous={a,b};
    }
    if(previous) {
      box(x+previous.a-2,y+previous.b-2,6,6,0x038b,3);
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
      text(a.text,x,y+72,w,white,1,.5);
      const lines=wrap(b.text,w-20,0);
      lines.forEach((line,i)=>text(line,x+10,y+100+i*18,w-20,gray,0,.5));
      return 116+lines.length*18;
    }
    if (kind==="network-name") {
      networkName(n.text,x,y+14,w,panel);
      return 28;
    }
    if (kind==="row") return row(n,x,y,w,last);
    if (kind==="btn") {button(n,x,y,w);return 40;}
    if (kind==="map") return map(n,x,y,w);
    if (kind==="caption") {
      const h=y===304?20:29;
      text(n.text,x+4,y+h-11,w-8,blue,0);
      return h;
    }
    if (kind==="tabs") {
      box(x,y,w,38,panel,9);
      const span=(w-3)/items.length;
      items.forEach((tab,i)=>{
        const l=x+3+span*i;
        if(tab.selected) box(l,y+3,span-3,32,hover,6);
        text(tab.text,l,y+19,span-3,tab.selected?white:gray,0,.5);
        hit(tab,l,y,span,38);
      });
      return 38;
    }
    if (kind==="field") {
      text(n.text,x,y+8,w,gray,0);
      box(x,y+20,w,39,panel,8);
      text(a.items[0].text,x+9,y+40,w-40);
      icon(a.items[1].cls,x+w-17,y+40,gray);
      hit(a,x,y+20,w,39);
      return 59;
    }
    if(kind==="metric") {
      const h=b?66:32;
      box(x,y,w,h,panel,10);
      if(b) {
        text(a.text,x+9,y+17,w-18,gray,0);
        text(b.text,x+9,y+43,w-18,colors[b.cls],width(b.text,3)>w-15?1:3);
      } else {
        text(a.text,x+2,y+16,w/2+9,colors[a.cls],1,1);
        text(n.text,x+w/2+16,y+16,w/2-17);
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
        text(a.items[0].text,x,y+8,w-70,gray,0);
        text(a.items[1].text+" "+a.text.trim(),x,y+29,w-65,white,2);
        b.items.forEach((v,i)=>text(v.text,x+w-65,y+9+18*i,65,gray,0,1));
        return 44;
      }
      if(b?.tag==="button") {
        text(a.text,x,y+14,w-40,gray,0);
        icon(b.items[0].cls,x+w-19,y+14);
        hit(b,x+w-41,y,41,30);
        return 29;
      }
      const reading=kind==="readout", h=reading?32:cls.includes("battery")?21:view==="dual-view"?(a.tag==="strong"?19:17):21;
      const leftColor=reading || a.tag==="small"?gray:white;
      const rightColor=cls.includes("battery")?colors.aqua:colors[b?.cls]||white;
      const f=reading||a.tag==="small"?0:1;
      const left=Math.min(width(a.text,f),w*.65);
      text(a.text,x,y+h/2,left,leftColor,f);
      if(b) {
        const avail=w-left-5;
        text(b.text,x+left+5,y+h/2,avail,rightColor,b.tag==="small"||width(b.text)>avail||view==="dual-view"?0:1,1);
      }
      if(reading && !last) box(x,y+h-1,w,1,line);
      return h;
    }
    if(kind==="panel") {
      const start=cursor;
      box(x,y,w,1,panel,10);
      const pad=view==="dual-view"?6:view==="chart-box"?7:9;
      let pos=y+pad;
      if(n.text.trim()) {text(n.text.trim(),x+9,pos+10,w-18); pos+=20;}
      for(const child of items) pos+=widget(child,x+9,pos,w-18,child===items.at(-1));
      words[start+4]=pos+pad-y;
      return pos+pad-y;
    }
    if(kind==="check") {
      icon(a.cls,x+9,cy,blue);
      text(n.text,x+25,cy,w-25,white,width(n.text)>w-25?0:1);
      hit(n,x,y,w,40);
      return 40;
    }
    if(kind==="chart") {
      series(x,y+3,w,52);
      hit(n,x,y+3,w,52);
      return 58;
    }
    if(kind==="track") {
      box(x,y,w,5,hover,2);
      box(x,y,w*Math.min(1,(options.series?.length||0)/30),5,green,2);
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
    const height=size[f]+6, lines=wrap(n.text,w-4,f);
    const color=log?colors[kind]||white:colors[kind]||(tag==="b"?white:gray);
    lines.forEach((str,i)=>text(str,x+2,y+pad+height*(i+.5),w-4,color,f,kind==="empty"?.5:0));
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
      text(tab.text,x,28,46,tab.selected?ink:gray,0,.5);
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
    const f=width(title.text,2)>134?0:2;
    const lines=wrap(title.text,134,f);
    lines.slice(0,2).forEach((str,i)=>text(str,53,28+(lines.length>1?i*15-8:0),134,white,f,.5));
    hit(left,0,0,58,48);
    hit(editor?{action:"accept"}:right,182,0,58,48);
    box(0,47,240,1,line);
  }
  function layout(html,opts) {
    options=opts;
    cursor=3;
    hits=[];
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
  function pick(x,y,offset) {
    const py=y>=48 && y<bottom?296+y-48+offset:y;
    return hits.find(b=>x>=b.x && x<b.x+b.w && py>=b.y && py<b.y+b.h);
  }
  return {layout,pick,get buffer(){return words.buffer;},get limit(){return limit;},
    get hits(){return hits;},get bottom(){return bottom;}};
}
