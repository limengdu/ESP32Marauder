#include "layers.h"
#include "menu.h"
#include "frame.h"
#include "driver/gpio.h"
#include "driver/spi_master.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_err.h"
#include "esp_timer.h"
#include "esp_heap_caps.h"
#include <stdio.h>
#include <string.h>
#ifdef POCKET_BENCH
#include "bench.h"
#endif

#ifndef POCKET_LCD_SPI_HZ
#define POCKET_LCD_SPI_HZ 40000000
#endif

enum {
    HOME, PREVIEW, DETAIL, QUICK, SETTINGS, SNAP,
    SNAP_MAX = 4, SNAP_NONE = 0, SNAP_PUSH = 1, SNAP_POP = 2, SNAP_CLEAR = 3,
    TOP = 48, BODY = 40, BOTTOM = 270, DMA_SLOTS = 2, CHUNK_ROWS = 32,
    HOME_PAGES = 3, HOME_TILES = 15,
    LCD_DC = 1, LCD_CS = 0, LCD_CLK = 8, LCD_MOSI = 10
};
static uint16_t *frame, *pages[HOME_PAGES], *preview, *detail, *menus[2], *snap_stack[SNAP_MAX], *dma_slots[DMA_SLOTS];
static uint16_t scratch[WIDTH];
static pocket_rect area;
static pocket_surface buffer;
static uint64_t serial;
static bool changed;
static int inflight, ring_slot, snap_depth;
static spi_device_handle_t spi;
static spi_transaction_t async_txns[DMA_SLOTS];

void layers_wait(void)
{
    while (inflight > 0) {
        spi_transaction_t *done = NULL;
        ESP_ERROR_CHECK(spi_device_get_trans_result(spi, &done, portMAX_DELAY));
        inflight--;
    }
}

static void lcd_send(bool data, const void *src, size_t len, uint32_t extra_flags)
{
    if (!len) return;
    gpio_set_level(LCD_DC, data);
    spi_transaction_t txn = {.tx_buffer = src, .length = len * 8, .flags = extra_flags};
    if (len <= sizeof(txn.tx_data)) {
        memcpy(txn.tx_data, src, len);
        txn.flags |= SPI_TRANS_USE_TXDATA;
    }
    ESP_ERROR_CHECK(spi_device_polling_transmit(spi, &txn));
}

static void lcd_cmd(uint8_t cmd, const void *param, size_t len)
{
    lcd_send(false, &cmd, 1, 0);
    lcd_send(true, param, len, 0);
}

static void start_lcd(void)
{
    gpio_config_t pins = {.mode = GPIO_MODE_OUTPUT, .pin_bit_mask = 1ULL << LCD_DC};
    ESP_ERROR_CHECK(gpio_config(&pins));
    const spi_bus_config_t bus = {
        .sclk_io_num = LCD_CLK, .mosi_io_num = LCD_MOSI, .miso_io_num = -1,
        .quadwp_io_num = -1, .quadhd_io_num = -1, .max_transfer_sz = WIDTH * CHUNK_ROWS * 2,
        .flags = SPICOMMON_BUSFLAG_MASTER | SPICOMMON_BUSFLAG_GPIO_PINS,
    };
    const spi_device_interface_config_t dev = {
        .mode = 0, .clock_speed_hz = POCKET_LCD_SPI_HZ, .spics_io_num = LCD_CS,
        .queue_size = 6, .flags = SPI_DEVICE_HALFDUPLEX | SPI_DEVICE_NO_DUMMY,
    };
    ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO));
    ESP_ERROR_CHECK(spi_bus_add_device(SPI2_HOST, &dev, &spi));
    ESP_ERROR_CHECK(spi_device_acquire_bus(spi, portMAX_DELAY));
    vTaskDelay(pdMS_TO_TICKS(120));
    lcd_cmd(0x01, NULL, 0);
    vTaskDelay(pdMS_TO_TICKS(120));
    lcd_cmd(0x11, NULL, 0);
    vTaskDelay(pdMS_TO_TICKS(120));
    lcd_cmd(0x3a, (uint8_t[]){0x55}, 1);
    lcd_cmd(0x36, (uint8_t[]){0}, 1);
    lcd_cmd(0x21, NULL, 0);
    lcd_cmd(0x13, NULL, 0);
    vTaskDelay(pdMS_TO_TICKS(10));
    lcd_cmd(0x29, NULL, 0);
    vTaskDelay(pdMS_TO_TICKS(20));
}

static int32_t descriptor(void *context, pocket_display_descriptor *out)
{
    *out = (pocket_display_descriptor){
        .struct_size = sizeof(*out), .role = POCKET_DISPLAY_ROLE_PRIMARY,
        .width = WIDTH, .height = HEIGHT, .pixel_format = POCKET_PIXEL_FORMAT_RGB565,
        .stride_bytes = WIDTH * 2, .target_kind = POCKET_TARGET_CPU_VISIBLE,
        .flags = POCKET_DISPLAY_FRAME_STORAGE | POCKET_DISPLAY_PARTIAL_REFRESH,
        .refresh_width = 1, .refresh_height = 1, .window_x_alignment = 1, .window_y_alignment = 1,
    };
    return POCKET_STATUS_OK;
}

static int32_t acquire(void *context, const pocket_rect *region, pocket_target *out)
{
    if (region->x || region->width != WIDTH || !region->height || region->height > HEIGHT ||
        region->y > HEIGHT - region->height) return POCKET_STATUS_INVALID;
    area = *region;
    buffer = (pocket_surface){
        .struct_size = sizeof(buffer), .pixels = (uint8_t *)(frame + WIDTH * area.y),
        .byte_length = WIDTH * 2 * area.height, .region = &area,
        .stride_bytes = WIDTH * 2, .pixel_format = POCKET_PIXEL_FORMAT_RGB565,
    };
    *out = (pocket_target){
        .struct_size = sizeof(*out), .kind = POCKET_TARGET_CPU_VISIBLE, .region = &area,
        .pixel_format = POCKET_PIXEL_FORMAT_RGB565, .surface = &buffer,
    };
    return POCKET_STATUS_OK;
}

static int32_t flush(void *context, const pocket_rect *regions, size_t count, uint64_t *token)
{
    changed = true;
    *token = ++serial;
    return POCKET_STATUS_OK;
}

static int32_t wait(void *context, uint64_t token)
{
    return token == serial ? POCKET_STATUS_OK : POCKET_STATUS_INVALID;
}

static int32_t identity(void *context, pocket_buffer_identity *out)
{
    *out = (pocket_buffer_identity){.struct_size = sizeof(*out), .buffer = 1, .generation = 1};
    return POCKET_STATUS_OK;
}

static uint16_t *allocate(size_t count, unsigned caps)
{
    uint16_t *pixels = heap_caps_calloc(count, sizeof(*pixels), caps | MALLOC_CAP_8BIT);
    ESP_ERROR_CHECK(pixels ? ESP_OK : ESP_ERR_NO_MEM);
    return pixels;
}

const pocket_display_output_v1 *layers_start(void)
{
    static const pocket_display_output_v1 output = {
        .struct_size = sizeof(output), .descriptor = descriptor, .acquire = acquire,
        .flush = flush, .wait = wait, .frame_identity = identity,
    };
    start_lcd();
    for (int i = 0; i < DMA_SLOTS; i++) {
        dma_slots[i] = allocate(WIDTH * CHUNK_ROWS, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    }
    printf("C5 display dma=%dx%dx%d spi=%dMHz\n", DMA_SLOTS, WIDTH, CHUNK_ROWS, POCKET_LCD_SPI_HZ / 1000000);
    frame = allocate(PIXELS, MALLOC_CAP_SPIRAM);
    for (int i = 0; i < HOME_PAGES; i++) {
        pages[i] = allocate(PIXELS, MALLOC_CAP_SPIRAM);
    }
    preview = allocate(WIDTH * (HEIGHT + MENU_ROWS), MALLOC_CAP_SPIRAM);
    detail = allocate(PIXELS, MALLOC_CAP_SPIRAM);
    menus[0] = allocate(PIXELS, MALLOC_CAP_SPIRAM);
    menus[1] = allocate(PIXELS, MALLOC_CAP_SPIRAM);
    for (int i = 0; i < SNAP_MAX; i++) {
        snap_stack[i] = allocate(PIXELS, MALLOC_CAP_SPIRAM);
    }
    return &output;
}

static void copy_pixels(uint16_t *dst, const uint16_t *src, int count)
{
    for (int i = 0; i < count; i++) dst[i] = __builtin_bswap16(src[i]);
}

static void cache(int slot)
{
    if (slot >= 0 && slot < HOME_PAGES) {
        copy_pixels(pages[slot], frame, PIXELS);
        for (int i = 0; i < HOME_PAGES; i++) {
            if (i != slot) memcpy(pages[i], pages[slot], BODY * WIDTH * 2);
        }
    } else if (slot == 4) {
        copy_pixels(pages[0], frame, BODY * WIDTH);
        for (int i = 1; i < HOME_PAGES; i++) {
            memcpy(pages[i], pages[0], BODY * WIDTH * 2);
        }
    } else if (slot == 5 || slot == 6) {
        copy_pixels(menus[slot - 5], frame, PIXELS);
    } else if (slot == 3) {
        copy_pixels(detail, frame, PIXELS);
    }
}

static inline uint16_t dim565_be(uint16_t be, uint32_t k)
{
    if (k >= 32) return be;
    if (k == 0) return 0;
    uint32_t d = __builtin_bswap16(be);
    d = (d | (d << 16)) & 0x07E0F81F;
    d = ((d * k) >> 5) & 0x07E0F81F;
    uint16_t out = (uint16_t)(d | (d >> 16));
    return __builtin_bswap16(out);
}

static inline uint16_t blend565_be(uint16_t dst_be, uint16_t src_le, uint32_t a)
{
    if (a == 0) return dst_be;
    if (a >= 32) return __builtin_bswap16(src_le);
    uint32_t d = __builtin_bswap16(dst_be);
    uint32_t s = src_le;
    d = (d | (d << 16)) & 0x07E0F81F;
    s = (s | (s << 16)) & 0x07E0F81F;
    uint32_t r = ((d * (32 - a) + s * a) >> 5) & 0x07E0F81F;
    uint16_t out = (uint16_t)(r | (r >> 16));
    return __builtin_bswap16(out);
}

static void dim_row(uint16_t *dst, int n, uint32_t k)
{
    if (k >= 32) return;
    if (k == 0) {
        memset(dst, 0, n * 2);
        return;
    }
    for (int i = 0; i < n; i++) {
        if (dst[i]) dst[i] = dim565_be(dst[i], k);
    }
}

static void draw_indicator(uint16_t *dst, int y, motion_t m)
{
    memset(dst, 0, WIDTH * 2);
    if (y < 281 || y > 284) return;
    const int max_x = WIDTH * (HOME_PAGES - 1);
    int px = m.x < 0 ? 0 : m.x > max_x ? max_x : m.x;
    int w[HOME_PAGES];
    int p[HOME_PAGES];
    int total = 6 * (HOME_PAGES - 1);
    for (int k = 0; k < HOME_PAGES; k++) {
        int d = px - k * WIDTH;
        if (d < 0) d = -d;
        p[k] = d < WIDTH ? 256 - (d * 256) / WIDTH : 0;
        w[k] = 5 + ((9 * p[k]) >> 8);
        total += w[k];
    }
    int left = (WIDTH - total) / 2;
    if (m.x < 0) {
        int extra = (-m.x) / 6;
        if (extra > 4) extra = 4;
        left -= extra;
        w[0] += extra;
    } else if (m.x > max_x) {
        int extra = (m.x - max_x) / 6;
        if (extra > 4) extra = 4;
        w[HOME_PAGES - 1] += extra;
    }
    uint32_t bk = m.boot_p < 255 ? (uint32_t)((m.boot_p * 32) / 255) : 32;
    int cap = (y == 281 || y == 284) ? 1 : 0;
    for (int k = 0; k < HOME_PAGES; k++) {
        uint16_t c = blend565_be(__builtin_bswap16(0x5b0e), 0xf7df, (uint32_t)(p[k] >> 3));
        if (bk < 32) c = dim565_be(c, bk);
        for (int i = cap; i < w[k] - cap; i++) {
            int pos = left + i;
            if (pos >= 0 && pos < WIDTH) dst[pos] = c;
        }
        left += w[k] + 6;
    }
}

static void render_home_row(uint16_t *dst, int n, int y, motion_t m, int offset_x)
{
    if (m.boot_p <= 0) {
        memset(dst, 0, n * 2);
        return;
    }
    if (y < BODY) {
        int pg = (m.x + WIDTH / 2) / WIDTH;
        if (pg < 0) pg = 0;
        if (pg >= HOME_PAGES) pg = HOME_PAGES - 1;
        memcpy(dst, pages[pg] + y * WIDTH + offset_x, n * 2);
        if (m.boot_p < 255) dim_row(dst, n, (uint32_t)((m.boot_p * 32) / 255));
        return;
    }
    if (y >= BOTTOM) {
        if (offset_x == 0 && n == WIDTH) draw_indicator(dst, y, m);
        else memset(dst, 0, n * 2);
        return;
    }
    int sy = y;
    uint32_t bk = 32;
    if (m.boot_p < 255) {
        int row_idx = (y - BODY) / 78;
        if (row_idx > 2) row_idx = 2;
        int start_p = row_idx * 36;
        int u = ((m.boot_p - start_p) * 255) / 183;
        if (u <= 0) {
            memset(dst, 0, n * 2);
            return;
        }
        if (u > 255) u = 255;
        int dy = ((255 - u) * 14) >> 8;
        sy = y + dy;
        int row_end = BODY + row_idx * 78 + 73;
        if (sy >= row_end || sy >= BOTTOM) {
            memset(dst, 0, n * 2);
            return;
        }
        bk = (uint32_t)((u * 32) / 255);
    }
    int x = m.x + offset_x;
    uint16_t *out = dst;
    int rem = n;
    while (rem > 0) {
        int size = x < 0 ? -x : WIDTH - x % WIDTH;
        if (size > rem) size = rem;
        if (x < 0 || x >= WIDTH * HOME_PAGES) memset(out, 0, size * 2);
        else memcpy(out, pages[x / WIDTH] + sy * WIDTH + x % WIDTH, size * 2);
        out += size;
        rem -= size;
        x += size;
    }
    if (bk < 32) dim_row(dst, n, bk);
}

static void render_base_row(uint16_t *dst, int n, int route, int y, motion_t m, int offset_x)
{
    if (route == QUICK || route == SETTINGS) {
        const int hidden = HEIGHT - m.pull;
        int src = y + (route == QUICK ? hidden : -hidden);
        if (src >= 0 && src < HEIGHT) {
            memcpy(dst, menus[route - QUICK] + src * WIDTH + offset_x, n * 2);
            if ((route == QUICK && y == m.pull - 1) || (route == SETTINGS && y == hidden)) {
                for (int i = 0; i < n; i++) dst[i] = blend565_be(dst[i], 0x4a69, 16);
            }
            if (m.pull < HEIGHT) {
                int hy = route == QUICK ? 276 : 7;
                if (src >= hy && src <= hy + 3) {
                    int cap = (src == hy || src == hy + 3) ? 1 : 0;
                    int hx0 = 98 + cap - offset_x;
                    int hx1 = 142 - cap - offset_x;
                    if (hx0 < 0) hx0 = 0;
                    if (hx1 > n) hx1 = n;
                    for (int i = hx0; i < hx1; i++) dst[i] = __builtin_bswap16(0x565f);
                }
            }
            if (route == QUICK && m.pulse > 0 && src >= 48 && src < 104) {
                uint32_t pa = (uint32_t)((m.pulse * 7) >> 8);
                int x0 = 8 - offset_x, x1 = 232 - offset_x;
                if (x0 < 0) x0 = 0;
                if (x1 > n) x1 = n;
                for (int i = x0; i < x1; i++) dst[i] = blend565_be(dst[i], 0x1b6d, pa);
            }
            return;
        }
        render_home_row(dst, n, y, m, offset_x);
        uint32_t dim_k = 20;
        int dist = route == QUICK ? (y - m.pull) : (hidden - 1 - y);
        if (dist >= 0 && dist < 12) dim_k = (dim_k * (uint32_t)(dist + 2)) / 14;
        dim_row(dst, n, dim_k);
        return;
    }
    if (route == DETAIL) {
        memcpy(dst, detail + y * WIDTH + offset_x, n * 2);
        if (m.pulse > 0 && y >= 52 && y < 82) {
            uint32_t pa = (uint32_t)((m.pulse * 6) >> 8);
            int x0 = 24 - offset_x, x1 = 216 - offset_x;
            if (x0 < 0) x0 = 0;
            if (x1 > n) x1 = n;
            for (int i = x0; i < x1; i++) dst[i] = blend565_be(dst[i], 0x138c, pa);
        }
    } else if (route == SNAP) {
        int idx = snap_depth > 0 ? snap_depth - 1 : 0;
        memcpy(dst, snap_stack[idx] + y * WIDTH + offset_x, n * 2);
    } else if (route == PREVIEW) {
        menu_row(dst, preview, n, y, m.y, m.scroll_a);
        if (offset_x == 0 && n == WIDTH && m.scroll_over != 0) {
            int btm = menu_bottom();
            int dist = -1;
            int strength = 0;
            if (m.scroll_over < 0 && y >= TOP && y < TOP + 16) {
                dist = y - TOP;
                strength = -m.scroll_over;
            } else if (m.scroll_over > 0 && y >= btm - 16 && y < btm) {
                dist = btm - 1 - y;
                strength = m.scroll_over;
            }
            if (dist >= 0) {
                if (strength > 28) strength = 28;
                for (int x = 0; x < WIDTH; x++) {
                    int dx = x - 120;
                    int arch = 16 - (dx * dx) / 900;
                    if (dist < arch) {
                        uint32_t a = (uint32_t)((strength * (arch - dist)) / 48);
                        if (a > 16) a = 16;
                        if (a > 0) dst[x] = blend565_be(dst[x], 0x34b7, a);
                    }
                }
            }
        }
    } else {
        render_home_row(dst, n, y, m, offset_x);
    }
}

static void apply_tile_press(uint16_t *strip_buf, int y0, int y1, motion_t m)
{
    if (m.route != HOME || m.slide || m.pressed < 0 || m.pressed >= HOME_TILES ||
        m.press_amt <= 0 || m.x != (m.pressed / 6) * WIDTH) return;
    int idx = m.pressed;
    int left = 8 + (idx % 2) * 115;
    int top = BODY + ((idx % 6) / 2) * 78;
    const int w = 109, h = 73;
    int r = (idx % 6 >= 4) ? 20 : 14;
    int ry0 = top > y0 ? top : y0;
    int ry1 = (top + h) < y1 ? (top + h) : y1;
    if (ry0 >= ry1) return;

    int inset = (m.press_amt * 2 + 128) >> 8;
    if (inset > 2) inset = 2;
    int ih = h - inset * 2;
    int iw = w - inset * 2;
    int ir = r - inset;
    uint32_t rim_a = (uint32_t)((m.press_amt * 12) >> 8);
    const uint16_t *src_page = pages[idx / 6];

    for (int y = ry0; y < ry1; y++) {
        uint16_t *row = strip_buf + (y - y0) * WIDTH + left;
        int dy = y - top;
        if (dy < inset || dy >= h - inset) {
            memset(row, 0, w * 2);
            continue;
        }
        int idy = dy - inset;
        int rdy = 0;
        if (idy < ir) rdy = ir - idy;
        else if (idy >= ih - ir) rdy = idy - (ih - 1 - ir);
        int corner_in = 0;
        if (rdy > 0) {
            int r2 = ir * ir;
            while (corner_in < ir) {
                int rdx = ir - corner_in;
                if (rdx * rdx + rdy * rdy <= r2) break;
                corner_in++;
            }
        }
        int sy = top + (idy * h + h / 2) / ih;
        if (sy < top) sy = top;
        if (sy >= top + h) sy = top + h - 1;
        const uint16_t *src_row = src_page + sy * WIDTH + left;
        int min_x = inset + corner_in;
        int max_x = w - inset - corner_in;

        for (int dx = 0; dx < w; dx++) {
            if (dx < min_x || dx >= max_x) {
                row[dx] = 0;
                continue;
            }
            int idx_in = dx - inset;
            int sx_off = (idx_in * w + w / 2) / iw;
            if (sx_off < 0) sx_off = 0;
            if (sx_off >= w) sx_off = w - 1;
            uint16_t px = src_row[sx_off];

            bool on_rim = (dx == min_x || dx == max_x - 1 || idy == 0 || idy == ih - 1);
            if (!on_rim && rdy > 0) {
                int rdx = 0;
                if (idx_in < ir) rdx = ir - idx_in;
                else if (idx_in >= iw - ir) rdx = idx_in - (iw - 1 - ir);
                if (rdx > 0 && rdx * rdx + rdy * rdy > (ir - 1) * (ir - 1)) on_rim = true;
            }
            if (on_rim && rim_a > 0) px = blend565_be(px, 0x7e9f, rim_a);

            int gx = left + dx - m.press_x;
            int gy = y - m.press_y;
            int dist2 = gx * gx + gy * gy;
            if (dist2 < 1024) {
                uint32_t ga = (uint32_t)(((1024 - dist2) * m.press_amt) >> 14);
                if (ga > 0) px = blend565_be(px, 0xd73f, ga);
            }
            row[dx] = px;
        }
    }
}

static void apply_ripple(uint16_t *strip_buf, int y0, int y1, motion_t m)
{
    if (m.ripple_p <= 0 || m.ripple_p >= 255) return;
    int r = 6 + ((m.ripple_p * 26) >> 8);
    int r2 = r * r;
    int max_a = ((255 - m.ripple_p) * 14) >> 8;
    if (max_a <= 0) return;

    int ry0 = m.ripple_y - r;
    int ry1 = m.ripple_y + r + 1;
    if (ry0 < y0) ry0 = y0;
    if (ry1 > y1) ry1 = y1;
    if (ry0 >= ry1) return;

    int rx0 = m.ripple_x - r;
    int rx1 = m.ripple_x + r + 1;
    if (rx0 < 0) rx0 = 0;
    if (rx1 > WIDTH) rx1 = WIDTH;

    for (int y = ry0; y < ry1; y++) {
        int dy = y - m.ripple_y;
        int dy2 = dy * dy;
        uint16_t *row = strip_buf + (y - y0) * WIDTH;
        for (int x = rx0; x < rx1; x++) {
            int dx = x - m.ripple_x;
            int d2 = dx * dx + dy2;
            if (d2 > r2) continue;
            uint32_t a = (d2 * 2 >= r2) ? (uint32_t)max_a
                                        : (uint32_t)((max_a * (r2 + d2)) / (2 * r2));
            if (a > 0) row[x] = blend565_be(row[x], 0x9f1f, a);
        }
    }
}

static void compose_band(uint16_t *band, int y0, int y1, motion_t m)
{
    if (y0 >= y1) return;
    for (int y = y0; y < y1; y++) {
        uint16_t *dst = band + (y - y0) * WIDTH;
        if (m.slide > 0 && m.slide < WIDTH) {
            render_base_row(scratch, WIDTH, m.parent, y, m, 0);
            int shift = ((WIDTH - m.slide) * 70) >> 8;
            uint32_t dim_k = 18 + (uint32_t)((m.slide * 14) >> 8);
            for (int i = 0; i < m.slide; i++) {
                int sx = i + shift;
                uint16_t px = sx < WIDTH ? scratch[sx] : 0;
                int dist = m.slide - 1 - i;
                uint32_t k = dist < 12 ? (dim_k * (uint32_t)(dist + 2)) / 14 : dim_k;
                dst[i] = dim565_be(px, k);
            }
            render_base_row(dst + m.slide, WIDTH - m.slide, m.route, y, m, 0);
            dst[m.slide] = blend565_be(dst[m.slide], 0x4a69, 16);
        } else if (m.slide >= WIDTH) {
            render_base_row(dst, WIDTH, m.parent, y, m, 0);
        } else {
            render_base_row(dst, WIDTH, m.route, y, m, 0);
        }
    }
    apply_tile_press(band, y0, y1, m);
    apply_ripple(band, y0, y1, m);
#ifdef POCKET_BENCH
    bench_draw_strip(y0, y1, band);
#endif
}

static void submit_band(int y0, int y1, motion_t m, bool final_async)
{
    if (y0 >= y1) return;
    layers_wait();
    lcd_cmd(0x2a, (uint8_t[]){0, 0, 0, WIDTH - 1}, 4);
    lcd_cmd(0x2b, (uint8_t[]){y0 >> 8, y0 & 0xff, (y1 - 1) >> 8, (y1 - 1) & 0xff}, 4);
    lcd_send(false, (uint8_t[]){0x2c}, 1, SPI_TRANS_CS_KEEP_ACTIVE);
    gpio_set_level(LCD_DC, 1);
    for (int y = y0; y < y1; y += CHUNK_ROWS) {
        if (inflight >= DMA_SLOTS) {
            spi_transaction_t *done = NULL;
            ESP_ERROR_CHECK(spi_device_get_trans_result(spi, &done, portMAX_DELAY));
            inflight--;
        }
        int slot = ring_slot++ % DMA_SLOTS;
        int rows = y1 - y;
        if (rows > CHUNK_ROWS) rows = CHUNK_ROWS;
        compose_band(dma_slots[slot], y, y + rows, m);
        async_txns[slot] = (spi_transaction_t){
            .tx_buffer = dma_slots[slot],
            .length = (size_t)rows * WIDTH * 16,
            .flags = (y + rows < y1) ? SPI_TRANS_CS_KEEP_ACTIVE : 0,
        };
        ESP_ERROR_CHECK(spi_device_queue_trans(spi, &async_txns[slot], portMAX_DELAY));
        inflight++;
    }
    if (!final_async) layers_wait();
}

static void tile_band(int idx, int *y0, int *y1)
{
    if (idx < 0 || idx >= HOME_TILES) return;
    int top = BODY + ((idx % 6) / 2) * 78;
    int btm = top + 74;
    if (top < *y0) *y0 = top;
    if (btm > *y1) *y1 = btm;
}

static void ripple_band(int ry, int rp, int *y0, int *y1)
{
    if (rp <= 0 || rp >= 255) return;
    int top = ry - 38;
    int btm = ry + 39;
    if (top < 0) top = 0;
    if (btm > HEIGHT) btm = HEIGHT;
    if (top < *y0) *y0 = top;
    if (btm > *y1) *y1 = btm;
}

void layers_present(int slot, motion_t m, const uint16_t *commands, size_t words, bool ui_busy)
{
    static motion_t last = {.route = -1, .pressed = -1};
    int mq_y0 = HEIGHT, mq_y1 = 0;
    bool frame_dirty = changed || commands;
    bool mq_dirty = false;
    if (m.snap == SNAP_CLEAR) {
        snap_depth = 0;
    } else if (m.snap == SNAP_PUSH) {
        int idx = snap_depth < SNAP_MAX ? snap_depth++ : SNAP_MAX - 1;
        for (int y = 0; y < HEIGHT; y++) {
            menu_row(snap_stack[idx] + y * WIDTH, preview, WIDTH, y, last.y, 0);
        }
    }
    if (changed) cache(slot);
    if (commands) menu_paint(preview, commands, words);
    if (m.snap == SNAP_POP && snap_depth > 0) snap_depth--;
    if (m.route == PREVIEW && !ui_busy && !m.slide && !m.pull && m.scroll_a == 0 &&
        menu_animate(preview, m.y, esp_timer_get_time() / 1000, &mq_y0, &mq_y1))
        mq_dirty = true;
    changed = false;

    if (m.pull < 0) m.pull = 0;
    if (m.pull > HEIGHT) m.pull = HEIGHT;
    if (m.slide < 0) m.slide = 0;
    if (m.slide > WIDTH) m.slide = WIDTH;

    // Frame-0 page preparation: preview/detail buffer is staged in PSRAM while display still shows parent/snap.
    if (m.slide >= WIDTH && ((commands && m.parent == last.route && last.slide == 0) || m.snap == SNAP_PUSH)) {
        last = m;
        return;
    }

    bool motion_diff = memcmp(&m, &last, sizeof(m)) != 0;
    if (!frame_dirty && !mq_dirty && !motion_diff) return;

    if (m.route == HOME && m.boot_p == 0 && last.boot_p == 0 && last.route == HOME) {
        last = m;
        return;
    }

    if (frame_dirty && !commands && slot == 4 && m.route != HOME && !mq_dirty && !motion_diff) {
        last = m;
        return;
    }

    int y0 = 0, y1 = HEIGHT, y2_0 = 0, y2_1 = 0;
    if (frame_dirty && !commands && slot == 4 && m.route == HOME && !motion_diff) {
        y0 = 0;
        y1 = BODY;
    } else if (!frame_dirty && m.route == last.route && !m.slide && !last.slide && m.boot_p == last.boot_p) {
        if ((m.route == QUICK || m.route == SETTINGS) && m.pull != last.pull && m.ripple_p == last.ripple_p) {
            int max_pull = m.pull > last.pull ? m.pull : last.pull;
            if (m.route == QUICK) {
                y0 = 0;
                y1 = max_pull + 12;
                if (y1 > HEIGHT) y1 = HEIGHT;
            } else {
                y0 = HEIGHT - max_pull - 12;
                if (y0 < 0) y0 = 0;
                y1 = HEIGHT;
            }
        } else if (m.pull == last.pull) {
            if (m.route == HOME) {
                if (m.x == last.x && m.ripple_p == last.ripple_p &&
                    (m.pressed != last.pressed || m.press_amt != last.press_amt ||
                     m.press_x != last.press_x || m.press_y != last.press_y)) {
                    y0 = HEIGHT;
                    y1 = 0;
                    tile_band(m.pressed, &y0, &y1);
                    tile_band(last.pressed, &y0, &y1);
                } else if (m.x == last.x && m.pressed == last.pressed && m.press_amt == last.press_amt &&
                           (m.ripple_p != last.ripple_p || m.ripple_x != last.ripple_x || m.ripple_y != last.ripple_y)) {
                    y0 = HEIGHT;
                    y1 = 0;
                    ripple_band(m.ripple_y, m.ripple_p, &y0, &y1);
                    ripple_band(last.ripple_y, last.ripple_p, &y0, &y1);
                } else if (m.ripple_p == last.ripple_p && m.pressed == last.pressed &&
                           m.press_amt == last.press_amt && m.x != last.x) {
                    y0 = BODY;
                    y1 = BOTTOM;
                    y2_0 = 281;
                    y2_1 = 285;
                }
            } else if (m.route == PREVIEW) {
                int btm = menu_bottom();
                if (m.y == last.y && m.scroll_a == last.scroll_a && m.scroll_over == last.scroll_over &&
                    m.ripple_p == last.ripple_p && mq_dirty) {
                    y0 = mq_y0;
                    y1 = mq_y1;
                } else if (m.y == last.y && m.scroll_a == last.scroll_a && m.scroll_over == last.scroll_over &&
                           !mq_dirty && (m.ripple_p != last.ripple_p || m.ripple_x != last.ripple_x || m.ripple_y != last.ripple_y)) {
                    y0 = HEIGHT;
                    y1 = 0;
                    ripple_band(m.ripple_y, m.ripple_p, &y0, &y1);
                    ripple_band(last.ripple_y, last.ripple_p, &y0, &y1);
                } else if (m.ripple_p == last.ripple_p) {
                    y0 = TOP;
                    y1 = btm;
                }
            } else if (m.route == DETAIL || m.route == QUICK) {
                if (m.ripple_p == last.ripple_p && m.pulse != last.pulse) {
                    y0 = 48;
                    y1 = 108;
                } else if (m.pulse == last.pulse &&
                           (m.ripple_p != last.ripple_p || m.ripple_x != last.ripple_x || m.ripple_y != last.ripple_y)) {
                    y0 = HEIGHT;
                    y1 = 0;
                    ripple_band(m.ripple_y, m.ripple_p, &y0, &y1);
                    ripple_band(last.ripple_y, last.ripple_p, &y0, &y1);
                }
            }
        }
    }

    if (y2_0 < y2_1) {
        submit_band(y2_0, y2_1, m, false);
        submit_band(y0, y1, m, true);
    } else if (y0 < y1) {
        submit_band(y0, y1, m, true);
    }
    last = m;
}
