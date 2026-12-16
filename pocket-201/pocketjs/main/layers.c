#include "layers.h"
#include "frame.h"
#include "driver/spi_master.h"
#include "esp_lcd_io_spi.h"
#include "esp_lcd_panel_ops.h"
#include "esp_lcd_panel_st7789.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "esp_err.h"
#include "esp_heap_caps.h"
#include <stdio.h>
#include <string.h>
#ifdef POCKET_BENCH
#include "bench.h"
#endif

enum { HOME, TOOLS, DETAIL, QUICK, SETTINGS, TOP = 48, LIST = 222, ROWS = 16 * 45, BODY = 40, BOTTOM = 270, FAST_ROWS = 192 };
static uint16_t *frame, *panel, *pages[2], *tools, *detail, *menus[2], *fast;
static pocket_rect area;
static pocket_surface buffer;
static uint64_t serial;
static bool changed, sending;
static SemaphoreHandle_t sent;
static esp_lcd_panel_handle_t lcd;

static bool IRAM_ATTR transfer_done(esp_lcd_panel_io_handle_t io, esp_lcd_panel_io_event_data_t *event, void *ctx)
{
    BaseType_t woken = pdFALSE;
    xSemaphoreGiveFromISR(sent, &woken);
    return woken == pdTRUE;
}

void layers_wait(void)
{
    if (sending) {
        ESP_ERROR_CHECK(xSemaphoreTake(sent, pdMS_TO_TICKS(1000)) ? ESP_OK : ESP_ERR_TIMEOUT);
        sending = false;
    }
}

static void start_lcd(void)
{
    sent = xSemaphoreCreateBinary();
    ESP_ERROR_CHECK(sent ? ESP_OK : ESP_ERR_NO_MEM);
    const spi_bus_config_t bus = {
        .sclk_io_num = 8, .mosi_io_num = 10, .miso_io_num = -1, .quadwp_io_num = -1,
        .quadhd_io_num = -1, .max_transfer_sz = PIXELS * 2,
    };
    const esp_lcd_panel_io_spi_config_t config = {
        .dc_gpio_num = 1, .cs_gpio_num = 0, .pclk_hz = 40000000,
        .lcd_cmd_bits = 8, .lcd_param_bits = 8, .trans_queue_depth = 4,
        .on_color_trans_done = transfer_done, .flags.psram_dma_direct = 1,
    };
    const esp_lcd_panel_dev_config_t device = {
        .reset_gpio_num = -1, .rgb_ele_order = LCD_RGB_ELEMENT_ORDER_RGB, .bits_per_pixel = 16,
    };
    esp_lcd_panel_io_handle_t io;
    ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO));
    ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi(SPI2_HOST, &config, &io));
    ESP_ERROR_CHECK(esp_lcd_new_panel_st7789(io, &device, &lcd));
    ESP_ERROR_CHECK(esp_lcd_panel_reset(lcd));
    vTaskDelay(pdMS_TO_TICKS(120));
    ESP_ERROR_CHECK(esp_lcd_panel_init(lcd));
    ESP_ERROR_CHECK(esp_lcd_panel_invert_color(lcd, true));
    ESP_ERROR_CHECK(esp_lcd_panel_disp_on_off(lcd, true));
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
    // Each eight-row band starts on a cache line for direct PSRAM transfers.
    panel = heap_caps_aligned_calloc(64, PIXELS, sizeof(*panel), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    ESP_ERROR_CHECK(panel ? ESP_OK : ESP_ERR_NO_MEM);
    // A short leading transfer overlaps composition of the larger internal band.
    fast = heap_caps_malloc(WIDTH * FAST_ROWS * 2, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    printf("C5 display fast_rows=%d\n", fast ? FAST_ROWS : 0);
    frame = allocate(PIXELS, MALLOC_CAP_SPIRAM);
    pages[0] = allocate(PIXELS, MALLOC_CAP_SPIRAM);
    pages[1] = allocate(PIXELS, MALLOC_CAP_SPIRAM);
    tools = allocate(WIDTH * (TOP + ROWS), MALLOC_CAP_SPIRAM);
    detail = allocate(PIXELS, MALLOC_CAP_SPIRAM);
    menus[0] = allocate(PIXELS, MALLOC_CAP_SPIRAM);
    menus[1] = allocate(PIXELS, MALLOC_CAP_SPIRAM);
    return &output;
}

static void copy_pixels(uint16_t *dst, const uint16_t *src, int count)
{
    for (int i = 0; i < count; i++) dst[i] = __builtin_bswap16(src[i]);
}

static void cache(int slot, int offset)
{
    if (slot == 0 || slot == 1) {
        copy_pixels(pages[slot], frame, PIXELS);
        memcpy(pages[1 - slot], pages[slot], BODY * WIDTH * 2);
    } else if (slot == 2 && offset >= 0 && offset <= ROWS - LIST) {
        copy_pixels(tools, frame, TOP * WIDTH);
        copy_pixels(tools + (TOP + offset) * WIDTH, frame + TOP * WIDTH, LIST * WIDTH);
    } else if (slot == 4) {
        copy_pixels(pages[0], frame, BODY * WIDTH);
        memcpy(pages[1], pages[0], BODY * WIDTH * 2);
    } else if (slot == 5 || slot == 6) {
        copy_pixels(menus[slot-5], frame, PIXELS);
    } else if (slot == 3) {
        copy_pixels(detail, frame, PIXELS);
    }
}

static void row(uint16_t *dst, int n, int route, int y, motion_t m)
{
    if (route == QUICK || route == SETTINGS) {
        const int hidden = HEIGHT - m.pull;
        int src = y + (route == QUICK ? hidden : -hidden);
        if (src >= 0 && src < HEIGHT) {
            memcpy(dst, menus[route - QUICK] + src * WIDTH, n * 2);
            return;
        }
        route = HOME;
    }
    if (route == DETAIL) {
        memcpy(dst, detail + y * WIDTH, n * 2);
    } else if (route == TOOLS) {
        int src = y < TOP ? y : y + m.y;
        if (y >= TOP && (y >= TOP + LIST || src < TOP || src >= TOP + ROWS))
            memset(dst, 0, n * 2);
        else
            memcpy(dst, tools + src * WIDTH, n * 2);
    } else if (y < BODY || y >= BOTTOM) {
        memcpy(dst, pages[m.x >= WIDTH / 2] + y * WIDTH, n * 2);
    } else {
        int x = m.x;
        while (n > 0) {
            int size = x < 0 ? -x : WIDTH - x % WIDTH;
            if (size > n) size = n;
            if (x < 0 || x >= WIDTH * 2) memset(dst, 0, size * 2);
            else memcpy(dst, pages[x / WIDTH] + y * WIDTH + x % WIDTH, size * 2);
            dst += size;
            n -= size;
            x += size;
        }
    }
}

static void highlight(int index)
{
    int left = 8 + index % 2 * 115, top = BODY + index % 6 / 2 * 78;
    for (int y = 0; y < 73; y++) {
        int dy = y < 20 ? 20 - y : y > 52 ? y - 52 : 0;
        for (int x = 0; x < 109; x++) {
            int dx = x < 20 ? 20 - x : x > 88 ? x - 88 : 0;
            if (dx * dx + dy * dy > 400) continue;
            uint16_t *pixel = &panel[(top + y) * WIDTH + left + x];
            uint16_t rgb = __builtin_bswap16(*pixel);
            *pixel = __builtin_bswap16(((rgb >> 1) & 0x7bef) + 0x2125);
        }
    }
}

static void transfer(uint16_t *pixels, int start, int end, motion_t m)
{
    if (start >= end) return;
    for (int y = start; y < end; y++) {
        uint16_t *dst = pixels + (y - start) * WIDTH;
        if (m.slide) row(dst, m.slide, m.parent, y, m);
        row(dst + m.slide, WIDTH - m.slide, m.route, y, m);
    }
    if (m.route == HOME && m.pressed >= 0 && m.pressed < 12 && m.x == m.pressed / 6 * WIDTH)
        highlight(m.pressed);
    layers_wait();
    ESP_ERROR_CHECK(esp_lcd_panel_draw_bitmap(lcd, 0, start, WIDTH, end, pixels));
    sending = true;
}

void layers_present(int slot, int offset, motion_t m)
{
    static motion_t last = {.route = -1};
    bool update = changed;
    if (changed) cache(slot, offset);
    changed = false;
    if (m.pull < 0) m.pull = 0;
    if (m.pull > HEIGHT) m.pull = HEIGHT;
    if (m.slide < 0) m.slide = 0;
    if (m.slide > WIDTH) m.slide = WIDTH;
    if (!update && !memcmp(&m, &last, sizeof(m))) return;
    int first = 0, end = STRIPS;
    if (!update && !m.slide && !last.slide && m.route == last.route && m.route <= TOOLS) {
        first = m.route == TOOLS ? TOP / STRIP : BODY / STRIP;
        end = m.route == TOOLS ? (TOP + LIST + STRIP - 1) / STRIP : STRIPS;
    }
    first *= STRIP;
    end *= STRIP;
    if (m.route == HOME && m.x != last.x && m.x != 0 && m.x != WIDTH &&
        (m.x >= WIDTH/2) == (last.x >= WIDTH/2) && !update && !m.slide && last.route == HOME)
        end = 272;
    int split = fast && m.pressed < 0 ? end - FAST_ROWS : end;
    if (split < first) split = first;
    layers_wait();
    transfer(panel + first * WIDTH, first, split, m);
    transfer(fast, split, end, m);
#ifdef POCKET_BENCH
    bench_draw(panel, fast, split, end);
#endif
    last = m;
}
