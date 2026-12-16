const { strict: assert } = require('node:assert');
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {width,height,encode,rgb565} = require('./frame.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(),'pocket-test-'));
const exe = path.join(dir,'test');
const src = path.resolve(__dirname,'../main');
const compile = spawnSync('cc', ['-Wall','-Wextra','-Werror','-I',src,path.join(src,'frame.c'),'-o',exe,'-x','c','-'], { input: `
#include "frame.h"
#include <stdio.h>
#include <string.h>
int main(void) {
    static uint16_t lcd[PIXELS], image[PIXELS], scratch[PIXELS];
    static uint8_t buffer[MAX_ENCODED];
    span_t dirty[STRIPS];
    bool valid = false;
    uint8_t move[32] = {1,192,0,0,1,0};
    size_t size = 6;
    for (unsigned left = PIXELS; left;) {
        unsigned count = left < 0x3fff ? left : 0x3fff;
        move[size++] = count & 255;
        move[size++] = count >> 8;
        left -= count;
    }
    if (!frame_decode(scratch,dirty,true,move,size)) return 5;
    if (frame_decode(scratch,dirty,false,move,size)) return 6;
    if (frame_decode(scratch,dirty,false,move+6,size-6)) return 7;
    move[4] = HEIGHT & 255;
    move[5] = HEIGHT >> 8;
    if (frame_decode(scratch,dirty,true,move,size)) return 8;
    uint32_t len;
    while (fread(&len, 4, 1, stdin)==1) {
        if (len > MAX_ENCODED || fread(buffer, 1, len, stdin) != len) return 1;
        if (frame_decode(scratch,dirty,valid,buffer,len-1)) return 2;
        if (!frame_decode(image,dirty,valid,buffer,len)) return 3;
        for (int y=0; y<HEIGHT; ++y) {
            span_t span = dirty[y / STRIP];
            for (int x=span.left; x<span.right; ++x)
                lcd[y*WIDTH+x] = image[y*WIDTH+x];
        }
        if (fwrite(lcd, 2, PIXELS, stdout)!=PIXELS) return 4;
        valid = true;
    }
    return 0;
}` });
assert.equal(compile.status,0,compile.stderr.toString());
const data = Buffer.alloc(width*height*4);
data.set([255,0,0,255,0,255,0,255,0,0,255,255]);
const rgb = rgb565({width,height,data});
assert.equal(rgb.subarray(0,6).toString('hex'),'f80007e0001f');
const frames = [rgb,randomBytes(rgb.length),Buffer.alloc(rgb.length,0x42),Buffer.from(rgb),Buffer.from(rgb)];
const list = randomBytes(rgb.length);
const stride = 2 * width;
const up = Buffer.from(list).copyWithin(48*stride,63*stride,260*stride);
const down = Buffer.from(up).copyWithin(80*stride,48*stride,210*stride);
const partial = Buffer.from(down);
partial.writeUInt16LE(0, width*13*2+28);
partial.writeUInt16LE(0xffff,partial.length-2);
frames.push(list,up,down,partial);
assert.ok(encode(up,list,0,true).length < 64);
assert.ok(encode(down,up,0,true).length < 64);
assert.ok(encode(up,list,0).length > 10000);
const packets = frames.map((frame,i)=>{
  const pkt = encode(frame,frames[i-1],i,true);
  assert.equal(pkt.readUInt32LE(8),pkt.length-16);
  return Buffer.concat([pkt.subarray(8,12),pkt.subarray(16)]);
});
const run = spawnSync(exe,[],{input:Buffer.concat(packets),maxBuffer:2000000});
assert.equal(run.status,0);
assert.deepEqual(run.stdout,Buffer.concat(frames));
assert.equal(encode(rgb,rgb,6).length,16);
console.log('RGB565, dirty spans, bidirectional scroll, truncated payloads and heartbeat passed');
