const { crc32 } = require('node:zlib');

const width = 240, height = 296, pixels = width * height;

function rgb565(png) {
  if (png.width !== width || png.height !== height) throw new Error('Unexpected preview dimensions');
  const image = Buffer.allocUnsafe(pixels * 2);
  const rgba = png.data;
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 2) {
    image[j] = (rgba[i] & 0xf8) | (rgba[i+1] >> 5);
    image[j+1] = ((rgba[i+1] & 0x1c) << 3) | (rgba[i+2] >> 3);
  }
  return image;
}

function scrollMove(image, previous) {
  const stride = width * 2;
  const rowKey = (frame, y) => crc32(frame.subarray(y * stride, (y + 1) * stride - 12));
  const rows = new Map(), offsets = new Map();
  for (let y = 0; y < height; ++y) {
    const key = rowKey(previous, y);
    rows.set(key, rows.has(key) ? -1 : y);
  }
  // Unique scanlines vote for a vertical offset independently of the scroll thumb.
  let best;
  for (let y = 0; y < height; ++y) {
    const src = rows.get(rowKey(image, y));
    if (src == null || src === -1 || src === y) continue;
    const shift = src - y;
    if (!offsets.has(shift)) offsets.set(shift, { src, dst:y, count:0 });
    const move = offsets.get(shift);
    move.rows = y - move.dst + 1;
    if (++move.count > (best?.count || 0)) best = move;
  }
  return best?.count >= 8 && best.rows >= 24 ? best : null;
}

function encode(image, previous, seq, canMove = false) {
  const out = Buffer.allocUnsafe(16 + pixels * 4);
  let at = 16;
  out.write('PK21');
  out.writeUInt32LE(seq, 4);
  out.writeUInt32LE(crc32(image), 12);
  if (image !== previous) {
    const move = canMove && previous && scrollMove(image, previous);
    if (move) {
      const {src,dst,rows} = move;
      at = out.writeUInt16LE(0xc000 | rows, at);
      at = out.writeUInt16LE(src, at);
      at = out.writeUInt16LE(dst, at);
      previous = Buffer.from(previous);
      previous.copyWithin(dst * width * 2, src * width * 2, (src + rows) * width * 2);
    }
    const colors = new Uint16Array(image.buffer, image.byteOffset, pixels);
    const old = previous && new Uint16Array(previous.buffer, previous.byteOffset, pixels);
    const same = i => old && colors[i] === old[i];
    const run = i => i + 2 < pixels && colors[i] === colors[i+1] && colors[i] === colors[i+2];
    let i = 0;
    while (i < pixels) {
      const start = i, end = Math.min(i + 0x3fff, pixels);
      if (same(i)) {
        while (i < end && same(i)) i++;
        at = out.writeUInt16LE(i-start, at);
      } else if (run(i)) {
        while (i < end && colors[start] === colors[i]) i++;
        at = out.writeUInt16LE(0x4000 | (i-start), at);
        at = out.writeUInt16LE(colors[start], at);
      } else {
        while (i < end && !same(i) && !run(i)) i++;
        at = out.writeUInt16LE(0x8000 | (i-start), at);
        at += image.copy(out, at, start * 2, i * 2);
      }
    }
  }
  out.writeUInt32LE(at - 16, 8);
  return out.subarray(0, at);
}

module.exports = { width, height, rgb565, encode };
