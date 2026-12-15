#include "frame.h"
#include <string.h>

// Top two bits select unchanged, solid or literal pixels. Color words stay in panel byte order.
bool frame_decode(uint16_t *dest, const uint16_t *prev, const uint8_t *data, size_t size)
{
    size_t at = 0;
    while (size >= 2) {
        unsigned header = data[0] | (data[1] << 8);
        unsigned count = header & 0x3fff;
        if (!count || count > PIXELS - at) return false;
        data += 2;
        size -= 2;
        switch (header >> 14) {
        case 0:
            memcpy(dest + at, prev + at, count * 2);
            break;
        case 1: {
            if (size < 2) return false;
            uint16_t color;
            memcpy(&color, data, 2);
            for (unsigned i = 0; i < count; ++i) dest[at + i] = color;
            data += 2;
            size -= 2;
            break;
        }
        case 2:
            if (size < count * 2) return false;
            memcpy(dest + at, data, count * 2);
            size -= count * 2;
            data += count * 2;
            break;
        default:
            return false;
        }
        at += count;
    }
    return !size && at == PIXELS;
}
