#include "menu.h"
#include "menu_assets.h"
#include "frame.h"
#include <string.h>

enum { TOP = 48, ROW_COUNT = HEIGHT + MENU_ROWS };
static int bottom = HEIGHT, content;

static uint16_t blend(uint16_t source, uint16_t ink, unsigned a)
{
    if (a == 15) return __builtin_bswap16(ink);
    unsigned base = __builtin_bswap16(source);
    unsigned red = ((base >> 11) * (15-a) + (ink >> 11) * a) / 15;
    unsigned green = (((base >> 5) & 63) * (15-a) + ((ink >> 5) & 63) * a) / 15;
    unsigned blue = ((base & 31) * (15-a) + (ink & 31) * a) / 15;
    return __builtin_bswap16((red << 11) | (green << 5) | blue);
}

static void stamp(uint16_t *pixels, int x, int y, unsigned id, uint16_t color)
{
    if (id >= sizeof(glyphs) / sizeof(*glyphs)) return;
    int w = glyphs[id].w, h = glyphs[id].h;
    const uint8_t *a = masks + glyphs[id].offset;
    for (int j = 0; j < h; j++) {
        if ((unsigned)(y+j) >= ROW_COUNT) continue;
        uint16_t *row = pixels + (y+j)*WIDTH;
        for (int i = 0; i < w; i++) {
            if ((unsigned)(x+i) >= WIDTH) continue;
            int offset = j*w+i;
            unsigned opacity = (offset & 1) ? a[offset/2] & 15 : a[offset/2] >> 4;
            if (opacity) row[x+i] = blend(row[x+i], color, opacity);
        }
    }
}

static int corner(int row, int h, int radius, bool lower)
{
    int dy = 2*radius-2*row-1;
    if (row >= h/2) {
        if (lower) radius = 24;
        dy = 2*radius-2*(h-1-row)-1;
    }
    if (dy <= 0) return 0;
    int i = 0;
    while (i < radius) {
        int dx = 2*radius-2*i-1;
        if (dx*dx+dy*dy <= 4*radius*radius) break;
        i++;
    }
    return i;
}

static void box(uint16_t *pixels, int x, int y, int w, int h, int flags, uint16_t color)
{
    int radius = flags & 63;
    if (w > WIDTH || h > HEIGHT || radius > 32) return;
    for (int j = 0; j < h; j++) {
        if ((unsigned)(y+j) >= ROW_COUNT) continue;
        int start = x+corner(j,h,radius,flags&64);
        int end = x+w-corner(j,h,radius,flags&128);
        if (start < 0) start = 0;
        if (end > WIDTH) end = WIDTH;
        uint16_t *row = pixels+(y+j)*WIDTH;
        for (int i = start; i < end; i++) row[i] = __builtin_bswap16(color);
    }
}

// The fixed header and footer occupy the first screen. The remaining rows
// store the whole scrollable body so a drag only changes the source offset.
void menu_paint(uint16_t *pixels, const uint16_t *commands, size_t words)
{
    if (words < 3 || commands[0] > words || commands[1] > HEIGHT || commands[1] < TOP ||
        commands[2] > MENU_ROWS) return;
    words = commands[0];
    bottom = commands[1];
    content = commands[2];
    memset(pixels, 0, (HEIGHT + content) * WIDTH * sizeof(*pixels));
    for (size_t i = 3; i+4 < words;) {
        const uint16_t *v = commands+i;
        int x = (int16_t)v[1], y = (int16_t)v[2];
        if (v[0] == 1 && i+6 < words) {
            box(pixels, x, y, v[3], v[4], v[5], v[6]);
            i += 7;
        } else if (v[0] == 2) {
            stamp(pixels, x, y, v[3], v[4]);
            i += 5;
        } else if (v[0] == 3 && v[3] == 224 && (v[4] == 96 || v[4] == 158) &&
                   x >= 0 && x+224 <= WIDTH && y >= 0 && y+v[4] <= ROW_COUNT) {
            const uint16_t *src = example + (v[4] == 158 ? 224*96 : 0);
            for (int j = 0; j < v[4]; j++) {
                int indent = corner(j, v[4], 8, false);
                memcpy(pixels+(y+j)*WIDTH+x+indent, src+224*j+indent, (224-2*indent)*2);
            }
            i += 5;
        } else break;
    }
}

void menu_row(uint16_t *dst, const uint16_t *pixels, int count, int y, int scroll)
{
    int line = y;
    if (y >= TOP && y < bottom) {
        int src = y - TOP + scroll;
        if (src < 0 || src >= content) {
            memset(dst, 0, count * 2);
            return;
        }
        line = HEIGHT + src;
    }
    memcpy(dst, pixels + WIDTH * line, count * 2);
    int view = bottom - TOP;
    if (content > view && count == WIDTH && y >= TOP && y < bottom) {
        int handle = view * view / content;
        if (handle < 12) handle = 12;
        int dy = y - TOP - scroll * (view - handle) / (content - view);
        if (dy >= 0 && dy < handle) dst[WIDTH-3] = dst[WIDTH-4] = __builtin_bswap16(0x632e);
    }
}
