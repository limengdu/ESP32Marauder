#include "menu.h"
#include "menu_assets.h"
#include "frame.h"
#include "esp_heap_caps.h"
#include <stdlib.h>
#include <string.h>

enum { TOP = 48, ROW_COUNT = HEIGHT + MENU_ROWS, MAX_LABELS = 24, MAX_MARQUEE_CHARS = 80,
       MAP_MAX_PTS = 48, MAP_MAX_WALLS = 16, MAP_GRID_W = 62, MAP_GRID_H = 76 };
static int bottom = HEIGHT, content;
static uint16_t ramp_be[64];
static bool ramp_ready;
static int16_t map_grid[MAP_GRID_W * MAP_GRID_H];

int menu_bottom(void)
{
    return bottom;
}

typedef struct {
    int x, y, width, h, count, length, offset;
    uint16_t paper, color;
    uint16_t glyph[MAX_MARQUEE_CHARS];
    uint8_t advance[MAX_MARQUEE_CHARS];
} label_t;

static label_t *labels;
static unsigned label_count, origin, last_step_ms;
static bool start_animation;

static uint16_t blend(uint16_t source, uint16_t ink, unsigned a)
{
    if (a == 15) return __builtin_bswap16(ink);
    unsigned base = __builtin_bswap16(source);
    unsigned inv = 15 - a;
    unsigned red = (((base >> 11) * inv + (ink >> 11) * a) * 17 + 128) >> 8;
    unsigned green = ((((base >> 5) & 63) * inv + ((ink >> 5) & 63) * a) * 17 + 128) >> 8;
    unsigned blue = (((base & 31) * inv + (ink & 31) * a) * 17 + 128) >> 8;
    return __builtin_bswap16((red << 11) | (green << 5) | blue);
}

static void stamp(uint16_t *pixels, int x, int y, unsigned id, uint16_t color, int left, int right)
{
    if (id >= sizeof(glyphs) / sizeof(*glyphs)) return;
    int w = glyphs[id].w, h = glyphs[id].h;
    if (x + w <= left || x >= right) return;
    int i0 = x < left ? left - x : 0;
    int i1 = x + w > right ? right - x : w;
    if (i0 >= i1) return;
    const uint8_t *a = masks + glyphs[id].offset;
    for (int j = 0; j < h; j++) {
        if ((unsigned)(y+j) >= ROW_COUNT) continue;
        uint16_t *row = pixels + (y+j)*WIDTH;
        const int base_off = j * w;
        for (int i = i0; i < i1; i++) {
            int offset = base_off + i;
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
    if (w > WIDTH || h > ROW_COUNT || radius > 32) return;
    const uint16_t be = __builtin_bswap16(color);
    const int bot_r_l = (flags & 64) ? 24 : radius;
    const int bot_r_r = (flags & 128) ? 24 : radius;
    for (int j = 0; j < h; j++) {
        if ((unsigned)(y+j) >= ROW_COUNT) continue;
        int left_pad = (j < radius || (j >= h / 2 && h - 1 - j < bot_r_l)) ? corner(j, h, radius, flags & 64) : 0;
        int right_pad = (j < radius || (j >= h / 2 && h - 1 - j < bot_r_r)) ? corner(j, h, radius, flags & 128) : 0;
        int start = x + left_pad;
        int end = x + w - right_pad;
        if (start < 0) start = 0;
        if (end > WIDTH) end = WIDTH;
        uint16_t *row = pixels + (y + j) * WIDTH;
        for (int i = start; i < end; i++) row[i] = be;
    }
}

static void draw_label(uint16_t *pixels, const label_t *label, int offset, int distance)
{
    box(pixels, label->x, label->y, label->width, label->h, 0, label->paper);
    int x = label->x - offset;
    const int right = label->x + label->width;
    for (int j = 0; j < label->count; j++) {
        int adv = label->advance[j];
        if (x + adv + 4 > label->x && x - 1 < right) {
            stamp(pixels, x - 1, label->y, label->glyph[j], label->color, label->x, right);
        }
        x += adv;
        if (x - 1 >= right) break;
    }
    for (int f = 0; f < 6 && label->width >= 12; f++) {
        unsigned a = (unsigned)(13 - f * 2);
        for (int r = 0; r < label->h; r++) {
            uint16_t *row = pixels + (label->y + r) * WIDTH;
            if (offset > 0)
                row[label->x + f] = blend(row[label->x + f], label->paper, a);
            if (offset < distance)
                row[label->x + label->width - 1 - f] = blend(row[label->x + label->width - 1 - f], label->paper, a);
        }
    }
}

static void init_ramp(void)
{
    if (ramp_ready) return;
    static const uint32_t anchors[6] = {
        0x1c554cu, 0x176962u, 0x168f80u, 0x36b7a5u, 0x8aeed7u, 0xdcfff3u
    };
    for (int k = 0; k < 64; k++) {
        int num = k * 5;
        int seg = num / 63;
        int rem = num % 63;
        if (seg >= 5) { seg = 4; rem = 63; }
        uint32_t a = anchors[seg], b = anchors[seg + 1];
        unsigned r = (((a >> 16) & 255) * (63 - rem) + ((b >> 16) & 255) * rem + 31) / 63;
        unsigned g = (((a >> 8) & 255) * (63 - rem) + ((b >> 8) & 255) * rem + 31) / 63;
        unsigned bl = ((a & 255) * (63 - rem) + (b & 255) * rem + 31) / 63;
        uint16_t c565 = (uint16_t)(((r & 0xF8u) << 8) | ((g & 0xFCu) << 3) | (bl >> 3));
        ramp_be[k] = __builtin_bswap16(c565);
    }
    ramp_ready = true;
}

static inline uint16_t rssi_color_be(int rssi, int min_r, int max_r)
{
    if (max_r <= min_r) return ramp_be[32];
    int idx = ((rssi - min_r) * 63 + (max_r - min_r) / 2) / (max_r - min_r);
    if (idx < 0) idx = 0;
    if (idx > 63) idx = 63;
    return ramp_be[idx];
}

typedef struct {
    int16_t x, y;
    int8_t rssi;
} map_pt_t;

static int64_t hull_cross(map_pt_t o, map_pt_t a, map_pt_t b)
{
    return (int64_t)(a.x - o.x) * (b.y - o.y) - (int64_t)(a.y - o.y) * (b.x - o.x);
}

static int map_pt_cmp(const void *pa, const void *pb)
{
    const map_pt_t *a = (const map_pt_t *)pa, *b = (const map_pt_t *)pb;
    if (a->x != b->x) return (int)a->x - (int)b->x;
    return (int)a->y - (int)b->y;
}

static void draw_line_clip(uint16_t *pixels, int x0, int y0, int x1, int y1,
                           int rx0, int ry0, int rx1, int ry1, int thick, uint16_t ink_le, unsigned alpha)
{
    int dx = x1 > x0 ? x1 - x0 : x0 - x1;
    int sx = x0 < x1 ? 1 : -1;
    int dy = -(y1 > y0 ? y1 - y0 : y0 - y1);
    int sy = y0 < y1 ? 1 : -1;
    int err = dx + dy;
    for (;;) {
        for (int oy = 0; oy < thick; oy++) {
            int py = y0 + oy;
            if (py < ry0 || py >= ry1 || (unsigned)py >= ROW_COUNT) continue;
            for (int ox = 0; ox < thick; ox++) {
                int px = x0 + ox;
                if (px >= rx0 && px < rx1 && (unsigned)px < WIDTH) {
                    pixels[py * WIDTH + px] = blend(pixels[py * WIDTH + px], ink_le, alpha);
                }
            }
        }
        if (x0 == x1 && y0 == y1) break;
        int e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
    }
}

static void draw_disc(uint16_t *pixels, int cx, int cy, int r, uint16_t fill_le, uint16_t ring_le,
                      int rx0, int ry0, int rx1, int ry1)
{
    const uint16_t fill_be = __builtin_bswap16(fill_le);
    const uint16_t ring_be = __builtin_bswap16(ring_le);
    const int r2 = r * r;
    const int inner2 = (r - 2) * (r - 2);
    for (int dy = -r; dy <= r; dy++) {
        int py = cy + dy;
        if (py < ry0 || py >= ry1 || (unsigned)py >= ROW_COUNT) continue;
        for (int dx = -r; dx <= r; dx++) {
            int d2 = dx * dx + dy * dy;
            if (d2 > r2) continue;
            int px = cx + dx;
            if (px >= rx0 && px < rx1 && (unsigned)px < WIDTH) {
                pixels[py * WIDTH + px] = (d2 > inner2) ? ring_be : fill_be;
            }
        }
    }
}

static void draw_corridor(uint16_t *pixels, int x, int y, int w, int h,
                          int rx0, int ry0, int rx1, int ry1,
                          map_pt_t p0, map_pt_t p1, int min_r, int max_r)
{
    int dx = p1.x - p0.x, dy = p1.y - p0.y;
    int64_t len2 = (int64_t)dx * dx + (int64_t)dy * dy;
    for (int py = 0; py < h; py++) {
        int ay = y + py;
        if (ay < ry0 || ay >= ry1) continue;
        int pad = (py < 8 || h - 1 - py < 8) ? corner(py, h, 8, false) : 0;
        int cl = x + pad, cr = x + w - pad;
        if (cl < rx0) cl = rx0;
        if (cr > rx1) cr = rx1;
        for (int ax = cl; ax < cr; ax++) {
            int px = ax - x;
            int64_t dist2;
            int t256 = 0;
            if (len2 > 0) {
                int64_t proj = ((int64_t)(px - p0.x) * dx + (int64_t)(py - p0.y) * dy);
                if (proj <= 0) { t256 = 0; dist2 = (int64_t)(px - p0.x) * (px - p0.x) + (int64_t)(py - p0.y) * (py - p0.y); }
                else if (proj >= len2) { t256 = 256; dist2 = (int64_t)(px - p1.x) * (px - p1.x) + (int64_t)(py - p1.y) * (py - p1.y); }
                else {
                    t256 = (int)((proj * 256) / len2);
                    int64_t cross = (int64_t)(px - p0.x) * dy - (int64_t)(py - p0.y) * dx;
                    dist2 = (cross * cross) / len2;
                }
            } else {
                dist2 = (int64_t)(px - p0.x) * (px - p0.x) + (int64_t)(py - p0.y) * (py - p0.y);
            }
            if (dist2 <= 49) {
                int rssi = p0.rssi + (((int)p1.rssi - (int)p0.rssi) * t256) / 256;
                pixels[ay * WIDTH + ax] = rssi_color_be(rssi, min_r, max_r);
            }
        }
    }
}

static void draw_heatmap(uint16_t *pixels, const uint16_t *v)
{
    init_ramp();
    int x = (int16_t)v[1], y = (int16_t)v[2];
    int w = (int16_t)v[3], h = (int16_t)v[4];
    if (w <= 0 || h <= 0 || w > WIDTH || h > HEIGHT) return;
    int count = v[5] > MAP_MAX_PTS ? MAP_MAX_PTS : (int)v[5];
    int min_r = (int16_t)v[6], max_r = (int16_t)v[7];
    unsigned flags = v[8];
    int grid_step = (int16_t)v[9];
    int grid_ox = (int16_t)v[10], grid_oy = (int16_t)v[11];
    int cur_x = (int16_t)v[12], cur_y = (int16_t)v[13];
    int wall_count = v[14] > MAP_MAX_WALLS ? MAP_MAX_WALLS : (int)v[14];

    box(pixels, x, y, w, h, 8, 0x2146);

    int rx0 = x < 0 ? 0 : x, rx1 = x + w > WIDTH ? WIDTH : x + w;
    int ry0 = y < 0 ? 0 : y, ry1 = y + h > (int)ROW_COUNT ? (int)ROW_COUNT : y + h;
    if (rx0 >= rx1 || ry0 >= ry1) return;

    map_pt_t pts[MAP_MAX_PTS];
    const uint16_t *pv = v + 15;
    for (int i = 0; i < count; i++) {
        pts[i].x = (int16_t)pv[i * 3];
        pts[i].y = (int16_t)pv[i * 3 + 1];
        pts[i].rssi = (int8_t)(int16_t)pv[i * 3 + 2];
    }

    if (count == 2) {
        draw_corridor(pixels, x, y, w, h, rx0, ry0, rx1, ry1, pts[0], pts[1], min_r, max_r);
    } else if (count >= 3) {
        map_pt_t sorted[MAP_MAX_PTS], hull[MAP_MAX_PTS];
        memcpy(sorted, pts, (size_t)count * sizeof(map_pt_t));
        qsort(sorted, (size_t)count, sizeof(map_pt_t), map_pt_cmp);
        int hlen = 0;
        for (int i = 0; i < count; i++) {
            while (hlen >= 2 && hull_cross(hull[hlen - 2], hull[hlen - 1], sorted[i]) <= 0) hlen--;
            hull[hlen++] = sorted[i];
        }
        int lower = hlen + 1;
        for (int i = count - 2; i >= 0; i--) {
            while (hlen >= lower && hull_cross(hull[hlen - 2], hull[hlen - 1], sorted[i]) <= 0) hlen--;
            hull[hlen++] = sorted[i];
        }
        if (hlen > 1) hlen--;

        if (hlen == 2) {
            draw_corridor(pixels, x, y, w, h, rx0, ry0, rx1, ry1, hull[0], hull[1], min_r, max_r);
        } else if (hlen >= 3) {
            int bx0 = w, bx1 = -1, by0 = h, by1 = -1;
            for (int i = 0; i < hlen; i++) {
                if (hull[i].x < bx0) bx0 = hull[i].x;
                if (hull[i].x > bx1) bx1 = hull[i].x;
                if (hull[i].y < by0) by0 = hull[i].y;
                if (hull[i].y > by1) by1 = hull[i].y;
            }
            if (bx0 < 0) bx0 = 0;
            if (bx1 >= w) bx1 = w - 1;
            if (by0 < 0) by0 = 0;
            if (by1 >= h) by1 = h - 1;
            int gw = (w + 3) / 4 + 1;
            int gh = (h + 3) / 4 + 1;
            if (gw <= MAP_GRID_W && gh <= MAP_GRID_H) {
                int gx0 = bx0 >> 2, gx1 = (bx1 + 3) >> 2;
                int gy0 = by0 >> 2, gy1 = (by1 + 3) >> 2;
                if (gx1 >= gw) gx1 = gw - 1;
                if (gy1 >= gh) gy1 = gh - 1;
                for (int gy = gy0; gy <= gy1; gy++) {
                    int ny = gy * 4;
                    for (int gx = gx0; gx <= gx1; gx++) {
                        int nx = gx * 4;
                        int64_t wsum = 0, vsum = 0;
                        int exact = -999;
                        for (int k = 0; k < count; k++) {
                            int dx = nx - pts[k].x, dy = ny - pts[k].y;
                            int64_t d2 = (int64_t)dx * dx + (int64_t)dy * dy;
                            if (d2 == 0) { exact = pts[k].rssi; break; }
                            int64_t wt = 65536LL / d2;
                            if (wt < 1) wt = 1;
                            wsum += wt;
                            vsum += wt * pts[k].rssi;
                        }
                        map_grid[gy * gw + gx] = (int16_t)(exact > -999 ? exact : (int)((vsum * 16) / wsum));
                        if (exact > -999) map_grid[gy * gw + gx] = (int16_t)(exact * 16);
                    }
                }
                for (int py = by0; py <= by1; py++) {
                    int ay = y + py;
                    if (ay < ry0 || ay >= ry1) continue;
                    int sx0 = w, sx1 = -1;
                    for (int e = 0; e < hlen; e++) {
                        map_pt_t a = hull[e], b = hull[(e + 1) % hlen];
                        if (a.y == py) {
                            if (a.x < sx0) sx0 = a.x;
                            if (a.x > sx1) sx1 = a.x;
                        }
                        if ((a.y <= py && b.y > py) || (b.y <= py && a.y > py)) {
                            int ix = a.x + (int)((int64_t)(py - a.y) * (b.x - a.x) / (b.y - a.y));
                            if (ix < sx0) sx0 = ix;
                            if (ix > sx1) sx1 = ix;
                        }
                    }
                    int pad = (py < 8 || h - 1 - py < 8) ? corner(py, h, 8, false) : 0;
                    int cl = x + pad, cr = x + w - pad;
                    if (cl < rx0) cl = rx0;
                    if (cr > rx1) cr = rx1;
                    if (sx0 < cl - x) sx0 = cl - x;
                    if (sx1 >= cr - x) sx1 = cr - x - 1;
                    if (sx0 > sx1) continue;
                    int gy = py >> 2, fy = py & 3;
                    const int16_t *r0 = map_grid + gy * gw;
                    const int16_t *r1 = map_grid + (gy + 1) * gw;
                    uint16_t *dst = pixels + ay * WIDTH + x;
                    for (int px = sx0; px <= sx1; px++) {
                        int gx = px >> 2, fx = px & 3;
                        int v0 = r0[gx] * (4 - fx) + r0[gx + 1] * fx;
                        int v1 = r1[gx] * (4 - fx) + r1[gx + 1] * fx;
                        int val16 = (v0 * (4 - fy) + v1 * fy) >> 4;
                        dst[px] = rssi_color_be((val16 + (val16 >= 0 ? 8 : -8)) / 16, min_r, max_r);
                    }
                }
            }
        }
    }

    if (grid_step > 0) {
        int gx = grid_ox % grid_step;
        if (gx < 0) gx += grid_step;
        for (int px = gx; px < w; px += grid_step) {
            int ax = x + px;
            if (ax < rx0 || ax >= rx1) continue;
            for (int py = 0; py < h; py++) {
                int ay = y + py;
                if (ay < ry0 || ay >= ry1) continue;
                int pad = (py < 8 || h - 1 - py < 8) ? corner(py, h, 8, false) : 0;
                if (px >= pad && px < w - pad) {
                    pixels[ay * WIDTH + ax] = blend(pixels[ay * WIDTH + ax], 0xe7df, 3);
                }
            }
        }
        int gy = grid_oy % grid_step;
        if (gy < 0) gy += grid_step;
        for (int py = gy; py < h; py += grid_step) {
            int ay = y + py;
            if (ay < ry0 || ay >= ry1) continue;
            int pad = (py < 8 || h - 1 - py < 8) ? corner(py, h, 8, false) : 0;
            int cl = x + pad, cr = x + w - pad;
            if (cl < rx0) cl = rx0;
            if (cr > rx1) cr = rx1;
            for (int ax = cl; ax < cr; ax++) {
                pixels[ay * WIDTH + ax] = blend(pixels[ay * WIDTH + ax], 0xe7df, 3);
            }
        }
    }

    const uint16_t *wv = pv + count * 3;
    for (int i = 0; i < wall_count; i++) {
        draw_line_clip(pixels, x + (int16_t)wv[i * 4], y + (int16_t)wv[i * 4 + 1],
                       x + (int16_t)wv[i * 4 + 2], y + (int16_t)wv[i * 4 + 3],
                       rx0, ry0, rx1, ry1, 2, 0x1125, 10);
    }

    for (int i = 0; i < count; i++) {
        draw_disc(pixels, x + pts[i].x, y + pts[i].y, 3, 0x0000, 0xf7df, rx0, ry0, rx1, ry1);
    }
    int sel = (int)((flags >> 2) & 63);
    if (sel < count) {
        draw_disc(pixels, x + pts[sel].x, y + pts[sel].y, 5, 0xfdaa, 0xf7df, rx0, ry0, rx1, ry1);
    } else if ((flags & 1u) && cur_x >= 0 && cur_x < w && cur_y >= 0 && cur_y < h) {
        draw_disc(pixels, x + cur_x, y + cur_y, 5, 0xfdaa, 0xf7df, rx0, ry0, rx1, ry1);
    }
}

static void draw_ramp_bar(uint16_t *pixels, const uint16_t *v)
{
    init_ramp();
    int x = (int16_t)v[1], y = (int16_t)v[2], w = (int16_t)v[3], h = (int16_t)v[4];
    if (w <= 0 || h <= 0 || w > WIDTH || h > HEIGHT) return;
    int denom = w > 1 ? w - 1 : 1;
    for (int j = 0; j < h; j++) {
        if ((unsigned)(y + j) >= ROW_COUNT) continue;
        int pad = corner(j, h, 2, false);
        int start = x + pad, end = x + w - pad;
        if (start < 0) start = 0;
        if (end > WIDTH) end = WIDTH;
        uint16_t *row = pixels + (y + j) * WIDTH;
        for (int i = start; i < end; i++) {
            row[i] = ramp_be[((i - x) * 63) / denom];
        }
    }
}

// The fixed header and footer occupy the first screen. The remaining rows
// store the whole scrollable body so a drag only changes the source offset.
void menu_paint(uint16_t *pixels, const uint16_t *commands, size_t words)
{
    if (words < 3 || commands[0] > words || commands[1] > HEIGHT || commands[1] < TOP ||
        commands[2] > MENU_ROWS) return;
    if (!labels) {
        labels = heap_caps_calloc(MAX_LABELS, sizeof(label_t), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
        if (!labels) labels = calloc(MAX_LABELS, sizeof(label_t));
    }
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
        } else if (v[0] == 3 && i + 8 <= words && v[4] > 0 && v[4] <= MAX_MARQUEE_CHARS &&
                   i + 8 + 2 * v[4] <= words) {
            int w = v[3], cnt = v[4], h = v[7];
            bool in_band = (y >= 0 && y + h <= HEIGHT) || (y >= HEIGHT && y + h <= ROW_COUNT);
            if (x >= 0 && x + w <= WIDTH && h > 0 && h <= 28 && in_band) {
                label_t static_label;
                label_t *label = (labels && label_count < MAX_LABELS) ? (labels + label_count++) : &static_label;
                *label = (label_t){
                    .x = x, .y = y, .width = w, .h = h, .count = cnt,
                    .length = 0, .offset = 0, .paper = v[5], .color = v[6]
                };
                for (int j = 0; j < cnt; j++) {
                    label->glyph[j] = v[8 + j * 2];
                    label->advance[j] = (uint8_t)v[9 + j * 2];
                    label->length += label->advance[j];
                }
                int distance = label->length - label->width;
                draw_label(pixels, label, 0, label == &static_label ? 0 : (distance > 0 ? distance : 0));
            }
            i += 8 + 2 * cnt;
        } else if (v[0] == 4 && i + 15 <= words) {
            size_t cnt = v[5] > MAP_MAX_PTS ? MAP_MAX_PTS : v[5];
            size_t wc = v[14] > MAP_MAX_WALLS ? MAP_MAX_WALLS : v[14];
            size_t total = 15 + 3 * v[5] + 4 * v[14];
            if (i + total > words) break;
            if (v[5] <= MAP_MAX_PTS && v[14] <= MAP_MAX_WALLS) draw_heatmap(pixels, v);
            else {
                (void)cnt;
                (void)wc;
            }
            i += total;
        } else if (v[0] == 5 && i + 5 <= words) {
            draw_ramp_bar(pixels, v);
            i += 5;
        } else break;
    }
}

// Clip to the column with soft edge fades and report dirty screen rows.
bool menu_animate(uint16_t *pixels, int scroll, unsigned ms, int *dirty_y0, int *dirty_y1)
{
    bool changed = false;
    int y0 = HEIGHT, y1 = 0;
    if (start_animation) {
        origin = ms;
        last_step_ms = ms;
        start_animation = false;
    }
    if ((unsigned)(ms - last_step_ms) < 50) return false;
    last_step_ms = ms;
    for (unsigned i = 0; i < label_count; i++) {
        label_t *label = labels + i;
        bool fixed = label->y < HEIGHT;
        int rel_y = fixed ? label->y : (label->y - HEIGHT - scroll);
        if (!fixed && (rel_y + label->h <= 0 || rel_y >= bottom - TOP)) continue;
        int distance = label->length - label->width;
        if (distance <= 0) continue;
        int half = 850 + ((distance + 1) / 2) * 50 + 600;
        int phase = (ms - origin) % (2 * half);
        int t_in = phase < half ? phase : (2 * half - 1 - phase);
        int offset = t_in <= 850 ? 0 : ((t_in - 850) / 50) * 2;
        if (offset > distance) offset = distance;
        if (label->offset == offset) continue;
        label->offset = offset;
        changed = true;
        draw_label(pixels, label, offset, distance);
        int sy0 = fixed ? rel_y : (TOP + rel_y);
        int sy1 = sy0 + label->h;
        if (fixed) {
            if (sy0 < 0) sy0 = 0;
            if (sy1 > HEIGHT) sy1 = HEIGHT;
        } else {
            if (sy0 < TOP) sy0 = TOP;
            if (sy1 > bottom) sy1 = bottom;
        }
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
