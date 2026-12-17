#include "menu.h"
#include "menu_assets.h"
#include "frame.h"
#include <string.h>

enum { TOP = 48, ROW_COUNT = HEIGHT + MENU_ROWS };
static int bottom = HEIGHT, content;

int menu_bottom(void)
{
    return bottom;
}
typedef struct {
    int x, y, width, count, length, offset;
    uint16_t paper, glyph[32], advance[32];
} label_t;
static label_t labels[12];
static unsigned label_count, origin;
static bool start_animation;

static uint16_t blend(uint16_t source, uint16_t ink, unsigned a)
{
    if (a == 15) return __builtin_bswap16(ink);
    unsigned base = __builtin_bswap16(source);
    unsigned red = ((base >> 11) * (15-a) + (ink >> 11) * a) / 15;
    unsigned green = (((base >> 5) & 63) * (15-a) + ((ink >> 5) & 63) * a) / 15;
    unsigned blue = ((base & 31) * (15-a) + (ink & 31) * a) / 15;
    return __builtin_bswap16((red << 11) | (green << 5) | blue);
}

static void stamp(uint16_t *pixels, int x, int y, unsigned id, uint16_t color, int left, int right)
{
    if (id >= sizeof(glyphs) / sizeof(*glyphs)) return;
    int w = glyphs[id].w, h = glyphs[id].h;
    const uint8_t *a = masks + glyphs[id].offset;
    for (int j = 0; j < h; j++) {
        if ((unsigned)(y+j) >= ROW_COUNT) continue;
        uint16_t *row = pixels + (y+j)*WIDTH;
        for (int i = 0; i < w; i++) {
            if (x+i < left || x+i >= right) continue;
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
    if (!label_count) start_animation = true;
    label_count = 0;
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
            stamp(pixels, x, y, v[3], v[4], 0, WIDTH);
            i += 5;
        } else if (v[0] == 3 && i+6+2*v[4] <= words && v[4] <= 32 &&
                   x >= 0 && x+v[3] <= WIDTH && y >= HEIGHT && y+18 <= ROW_COUNT &&
                   label_count < sizeof(labels)/sizeof(*labels)) {
            label_t *label = labels + label_count++;
            *label = (label_t){.x=x, .y=y, .width=v[3], .count=v[4], .paper=v[5], .offset=-1};
            for (int j=0; j<label->count; j++) {
                label->glyph[j] = v[6+j*2];
                label->advance[j] = v[7+j*2];
                label->length += label->advance[j];
            }
            i += 6+2*label->count;
        } else break;
    }
}

// Clip to the name column with soft edge fades and report dirty screen rows.
bool menu_animate(uint16_t *pixels, int scroll, unsigned ms, int *dirty_y0, int *dirty_y1)
{
    bool changed = false;
    int y0 = HEIGHT, y1 = 0;
    if (start_animation) { origin = ms; start_animation = false; }
    for (unsigned i=0; i<label_count; i++) {
        label_t *label = labels+i;
        int y = label->y-HEIGHT-scroll;
        if (y+18 <= 0 || y >= bottom-TOP) continue;
        int distance = label->length-label->width;
        if (distance < 0) distance = 0;
        int half = 850 + distance*32;
        int phase = (ms-origin) % (2*half);
        int offset = (phase%half - 850)/32;
        if (offset < 0) offset = 0;
        if (phase >= half) offset = distance-offset;
        if (label->offset == offset) continue;
        label->offset = offset;
        changed = true;
        box(pixels,label->x,label->y,label->width,18,0,label->paper);
        int x = label->x-offset;
        for (int j=0; j<label->count; j++) {
            stamp(pixels,x-1,label->y,label->glyph[j],0xf7df,label->x,label->x+label->width);
            x += label->advance[j];
        }
        for (int f = 0; f < 6 && label->width >= 12; f++) {
            unsigned a = (unsigned)(13 - f * 2);
            for (int r = 0; r < 18; r++) {
                uint16_t *row = pixels + (label->y + r) * WIDTH;
                if (offset > 0)
                    row[label->x + f] = blend(row[label->x + f], label->paper, a);
                if (offset < distance)
                    row[label->x + label->width - 1 - f] = blend(row[label->x + label->width - 1 - f], label->paper, a);
            }
        }
        int sy0 = TOP + y, sy1 = TOP + y + 18;
        if (sy0 < TOP) sy0 = TOP;
        if (sy1 > bottom) sy1 = bottom;
        if (sy0 < y0) y0 = sy0;
        if (sy1 > y1) y1 = sy1;
    }
    if (dirty_y0) *dirty_y0 = y0;
    if (dirty_y1) *dirty_y1 = y1;
    return changed;
}

void menu_row(uint16_t *dst, const uint16_t *pixels, int count, int y, int scroll, int scroll_a)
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
    if (content > view && count == WIDTH && y >= TOP && y < bottom && scroll_a > 4) {
        int handle = view * view / content;
        if (handle < 14) handle = 14;
        int max_scroll = content - view;
        int clamped = scroll < 0 ? 0 : scroll > max_scroll ? max_scroll : scroll;
        int thumb_y = clamped * (view - handle) / max_scroll;
        int dy = y - TOP - thumb_y;
        if (dy >= 0 && dy < handle) {
            unsigned a = (unsigned)((scroll_a * 11) >> 8);
            if (a > 15) a = 15;
            if (a > 0) {
                if (dy == 0 || dy == handle - 1) {
                    dst[WIDTH - 4] = blend(dst[WIDTH - 4], 0x7cf3, a);
                } else {
                    dst[WIDTH - 5] = blend(dst[WIDTH - 5], 0x7cf3, a);
                    dst[WIDTH - 4] = blend(dst[WIDTH - 4], 0x7cf3, a);
                    dst[WIDTH - 3] = blend(dst[WIDTH - 3], 0x7cf3, a);
                }
            }
        }
    }
}
