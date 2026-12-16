#include "frame.h"
#include <string.h>

static void mark(span_t *dirty, unsigned at, unsigned count)
{
    unsigned first = at / WIDTH, last = (at + count - 1) / WIDTH;
    unsigned left = first == last ? at % WIDTH : 0;
    unsigned right = first == last ? left + count : WIDTH;
    for (unsigned i = first / STRIP; i <= last / STRIP; ++i) {
        if (left < dirty[i].left) dirty[i].left = left;
        if (right > dirty[i].right) dirty[i].right = right;
    }
}

static unsigned word(const uint8_t *p)
{
    return p[0] | (p[1] << 8);
}

// A vertical move precedes the normal skip, fill and literal stream.
bool frame_decode(uint16_t *image, span_t dirty[STRIPS], bool delta, const uint8_t *data, size_t size)
{
    for (int i = 0; i < STRIPS; ++i) dirty[i] = (span_t){WIDTH, 0};
    if (size >= 6 && word(data) >> 14 == 3) {
        unsigned rows = word(data) & 0x3fff, src = word(data + 2), dst = word(data + 4);
        if (!delta || !rows || src + rows > HEIGHT || dst + rows > HEIGHT) return false;
        memmove(image + dst * WIDTH, image + src * WIDTH, rows * WIDTH * 2);
        mark(dirty, dst * WIDTH, rows * WIDTH);
        data += 6;
        size -= 6;
    }
    unsigned at = 0;
    while (size >= 2) {
        unsigned header = word(data), count = header & 0x3fff;
        if (!count || count > PIXELS - at) return false;
        data += 2;
        size -= 2;
        switch (header >> 14) {
        case 0:
            if (!delta) return false;
            break;
        case 1: {
            if (size < 2) return false;
            uint16_t color;
            memcpy(&color, data, 2);
            for (unsigned i = 0; i < count; ++i) image[at + i] = color;
            data += 2;
            size -= 2;
            break;
        }
        case 2:
            if (size < count * 2) return false;
            memcpy(image + at, data, count * 2);
            size -= count * 2;
            data += count * 2;
            break;
        default:
            return false;
        }
        if (header >> 14) mark(dirty, at, count);
        at += count;
    }
    return !size && at == PIXELS;
}
