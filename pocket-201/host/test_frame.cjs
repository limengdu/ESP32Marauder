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
    static uint16_t prior[PIXELS], next[PIXELS];
    static uint8_t buffer[MAX_ENCODED];
    uint32_t len;
    while (fread(&len, 4, 1, stdin)==1) {
        if (len > MAX_ENCODED || fread(buffer, 1, len, stdin) != len) return 1;
        if (frame_decode(next,prior,buffer,len-1)) return 2;
        if (!frame_decode(next,prior,buffer,len)) return 3;
        if (fwrite(next, 2, PIXELS, stdout)!=PIXELS) return 4;
        memcpy(prior,next,sizeof(next));
    }
    return 0;
}` });
assert.equal(compile.status,0,compile.stderr.toString());
const data = Buffer.alloc(width*height*4);
data.set([255,0,0,255,0,255,0,255,0,0,255,255]);
const rgb = rgb565({width,height,data});
assert.equal(rgb.subarray(0,6).toString('hex'),'f80007e0001f');
const frames = [rgb,randomBytes(rgb.length),Buffer.alloc(rgb.length,0x42),Buffer.from(rgb),Buffer.from(rgb)];
const packets = frames.map((frame,i)=>{
  const pkt = encode(frame,frames[i-1],i);
  assert.equal(pkt.readUInt32LE(8),pkt.length-16);
  return Buffer.concat([pkt.subarray(8,12),pkt.subarray(16)]);
});
const run = spawnSync(exe,[],{input:Buffer.concat(packets),maxBuffer:2000000});
assert.equal(run.status,0);
assert.deepEqual(run.stdout,Buffer.concat(frames));
assert.equal(encode(rgb,rgb,6).length,16);
console.log('RGB565, full and delta frames, incomplete payload rejection, heartbeat passed');
