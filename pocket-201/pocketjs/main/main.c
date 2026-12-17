#include "battery.h"
#include "display.h"
#include "driver/usb_serial_jtag.h"
#include "driver/usb_serial_jtag_vfs.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "hal/uart_ll.h"
#include "nvs.h"
#include "nvs_flash.h"
#include "layers.h"
#include "network.h"
#include "position.h"
#include "esp_chip_info.h"
#include "pocket/guest_idf.h"
#include "pocket/package_source.h"
#include "pocket_profile.h"
#include "pocketjs_bundle_launcher.h"
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef POCKET_BENCH
#include "bench.h"
#endif

enum { FRAME_US = 1000000 / 60 };
static atomic_int voltage = -1;
static atomic_uint last_sample;
static int clock_base = -1;
static nvs_handle_t preferences;
static uint8_t language, short_swipe = 1;
static pocket_guest_idf *guest;

static void check_status(int32_t status, const char *stage)
{
    if (status == POCKET_STATUS_OK) return;
    printf("C5 error %s %ld %s\n", stage, (long)status, pocket_guest_idf_error(guest));
    abort();
}

static void measure(void *arg)
{
    battery_start();
    for (;;) {
        int spread;
        int mv = battery_read_mv(&spread);
        atomic_store(&voltage, mv >= 2000 && mv <= 4400 && spread <= 100 ? mv : -1);
        atomic_store(&last_sample, (unsigned)(esp_timer_get_time() / 1000));
        vTaskDelay(pdMS_TO_TICKS(2000));
    }
}

static uint32_t classes(void *context)
{
    return POCKET_INPUT_CLASS_CONTACT;
}

static int64_t last_touch_us;

static int32_t poll_touch(void *context, pocket_input_frame_builder *builder)
{
    int x = 0, y = 0;
    int64_t t0 = esp_timer_get_time();
    bool down = touch_read(&x, &y);
    last_touch_us = esp_timer_get_time() - t0;
#ifdef POCKET_BENCH
    down = bench_input(&x, &y);
#endif
    const pocket_contact contact = {.struct_size = sizeof(contact), .x = x, .y = y};
    const pocket_input_frame frame = {
        .struct_size = sizeof(frame), .contacts = down ? &contact : NULL, .contact_count = down,
    };
    return builder->append(builder->context, &frame);
}

static const pocket_input_source_v1 input = {
    .struct_size = sizeof(input), .classes = classes, .poll = poll_touch,
};

static int read_atom(JSContext *js, JSValue board, JSAtom atom)
{
    JSValue value = JS_GetProperty(js, board, atom);
    int32_t number = -1;
    if (JS_IsNumber(value)) JS_ToInt32(js, &number, value);
    JS_FreeValue(js, value);
    return number;
}

static position_t fix;
static int64_t fix_time;
static unsigned received, syncs;

static void receive_usb(int seconds)
{
    static char line[128];
    static bool overflow;
    static size_t used;
    char buf[160];
    int count = usb_serial_jtag_read_bytes(buf, sizeof(buf), 0);
    if (count > 0) received += count;
    for (int i = 0; i < count; i++) {
        if (buf[i] == '\n' || buf[i] == '\r') {
            line[used] = 0;
            int h, m, s;
            if (!overflow && used == 7 && strspn(line+1, "0123456789") == 6 && sscanf(line, "T%2d%2d%2d", &h, &m, &s) == 3 &&
                h >= 0 && h < 24 && m >= 0 && m < 60 && s >= 0 && s < 60) {
                clock_base = (h*3600 + m*60 + s + 86400 - seconds%86400)%86400;
                syncs++;
                printf("C5 clock %02d:%02d:%02d\n", h, m, s);
            } else if (!strncmp(line, "$GPGGA,", 7) || !strncmp(line, "$GNGGA,", 7)) {
                fix_time = !overflow && position_parse(line, &fix) ? esp_timer_get_time() : 0;
            }
            used = 0;
            overflow = false;
        } else if (buf[i] && used < sizeof(line)-1) line[used++] = buf[i];
        else overflow = true;
    }
}

static void publish_stats(JSContext *js, JSValue board, int64_t now)
{
    static int64_t next;
    static bool has_fix;
    const bool usb = usb_serial_jtag_is_connected();
    if (!usb || now - fix_time >= 5000000) fix_time = 0;
    if (now < next && has_fix == (fix_time != 0)) return;
    next = now + 1000000;
    has_fix = fix_time != 0;
    esp_chip_info_t chip;
    esp_chip_info(&chip);
    JSValue stats = JS_NewObject(js);
    JS_SetPropertyStr(js, stats, "ble", JS_NewBool(js, chip.features & CHIP_FEATURE_BLE));
    JS_SetPropertyStr(js, stats, "revision", JS_NewInt32(js, chip.revision));
    JS_SetPropertyStr(js, stats, "usb", JS_NewBool(js, usb));
    JS_SetPropertyStr(js, stats, "rx", JS_NewUint32(js, received));
    JS_SetPropertyStr(js, stats, "syncs", JS_NewUint32(js, syncs));
    JS_SetPropertyStr(js, stats, "internal", JS_NewUint32(js, heap_caps_get_free_size(MALLOC_CAP_INTERNAL)));
    JS_SetPropertyStr(js, stats, "psram", JS_NewUint32(js, heap_caps_get_free_size(MALLOC_CAP_SPIRAM)));
    if (has_fix) {
        JSValue pos = JS_NewObject(js);
        JS_SetPropertyStr(js, pos, "lat", JS_NewFloat64(js, fix.latitude));
        JS_SetPropertyStr(js, pos, "lon", JS_NewFloat64(js, fix.longitude));
        JS_SetPropertyStr(js, pos, "sat", JS_NewInt32(js, fix.satellites));
        JS_SetPropertyStr(js, pos, "utc", JS_NewString(js, fix.utc));
        if (fix.has_altitude) JS_SetPropertyStr(js, pos, "alt", JS_NewFloat64(js, fix.altitude));
        JS_SetPropertyStr(js, stats, "fix", pos);
    }
    JS_SetPropertyStr(js, board, "stats", stats);
}

void app_main(void)
{
    uart_ll_sclk_enable(&UART0);
    usb_serial_jtag_driver_config_t usb = {.tx_buffer_size = 4096, .rx_buffer_size = 512};
    if (!usb_serial_jtag_is_driver_installed()) ESP_ERROR_CHECK(usb_serial_jtag_driver_install(&usb));
    usb_serial_jtag_vfs_use_driver();
    setvbuf(stdout, NULL, _IONBF, 0);
    if (nvs_flash_init() == ESP_OK && nvs_open("pocketjs", NVS_READWRITE, &preferences) == ESP_OK) {
        uint8_t saved;
        if (nvs_get_u8(preferences, "language", &saved) == ESP_OK && saved <= 1) language = saved;
        if (nvs_get_u8(preferences, "shortSwipe", &saved) == ESP_OK && saved <= 1) short_swipe = saved;
    }
#ifdef POCKET_BENCH
    language = 1;
    short_swipe = 1;
    bench_init();
#endif
    const pocket_display_output_v1 *display = layers_start();
    ESP_ERROR_CHECK(display ? ESP_OK : ESP_ERR_NO_MEM);
    bool ready = touch_start();
    printf("C5 screen 240x296 touch=%d psram=%u\n", ready, (unsigned)heap_caps_get_total_size(MALLOC_CAP_SPIRAM));
    ESP_ERROR_CHECK(xTaskCreate(measure, "battery", 4096, NULL, 1, NULL) == pdPASS ? ESP_OK : ESP_ERR_NO_MEM);
    pocket_runtime_config config = {
        .struct_size = sizeof(config), .host_abi = pocket_profile.host_abi,
        .tick_hz = pocket_profile.tick_hz, .heap_limit = 4 * 1024 * 1024,
        .frame_buffer_budget = PIXELS * 2, .profile = pocket_profile.facts,
    };
    memcpy(config.profile_hash, pocket_profile.profile_hash, sizeof(config.profile_hash));
    pocket_runtime *runtime = pocket_runtime_create(&config);
    ESP_ERROR_CHECK(runtime ? ESP_OK : ESP_ERR_NO_MEM);
    const pocket_guest_idf_config guest_config = {
        .heap_limit = 4 * 1024 * 1024, .stack_limit = 40 * 1024, .prefer_psram = true,
    };
    guest = pocket_guest_idf_create(&guest_config);
    ESP_ERROR_CHECK(guest ? ESP_OK : ESP_ERR_NO_MEM);
    pocket_memory_package package = {
        .data = pocketjs_bundle_launcher.data, .size = pocketjs_bundle_launcher.size,
    };
    check_status(pocket_runtime_set_package_source(runtime, pocket_memory_package_vtable(), &package), "package");
    check_status(pocket_runtime_set_guest(runtime, pocket_guest_idf_vtable(), guest), "guest");
    check_status(pocket_runtime_add_input_source(runtime, &input, NULL), "touch");
    check_status(pocket_runtime_add_display(runtime, display, NULL,
                                            POCKET_RENDERER_SOFTWARE), "display");
    check_status(pocket_runtime_boot(runtime), "boot");
    JSContext *js = pocket_guest_idf_context(guest);
    JSValue global = JS_GetGlobalObject(js);
    JSValue board = JS_GetPropertyStr(js, global, "pocketBoard");
    JS_FreeValue(js, global);
    ESP_ERROR_CHECK(JS_IsObject(board) ? ESP_OK : ESP_ERR_INVALID_STATE);
    JSAtom a_pull = JS_NewAtom(js, "pull"), a_route = JS_NewAtom(js, "route"), a_parent = JS_NewAtom(js, "parent");
    JSAtom a_x = JS_NewAtom(js, "x"), a_y = JS_NewAtom(js, "y"), a_slide = JS_NewAtom(js, "slide");
    JSAtom a_pressed = JS_NewAtom(js, "pressed"), a_press_amt = JS_NewAtom(js, "pressAmt");
    JSAtom a_press_x = JS_NewAtom(js, "pressX"), a_press_y = JS_NewAtom(js, "pressY");
    JSAtom a_ripple_x = JS_NewAtom(js, "rippleX"), a_ripple_y = JS_NewAtom(js, "rippleY");
    JSAtom a_ripple_p = JS_NewAtom(js, "rippleP"), a_scroll_a = JS_NewAtom(js, "scrollA");
    JSAtom a_scroll_over = JS_NewAtom(js, "scrollOver"), a_boot_p = JS_NewAtom(js, "bootP");
    JSAtom a_pulse = JS_NewAtom(js, "pulse"), a_paint = JS_NewAtom(js, "paint");
    JSAtom a_slot = JS_NewAtom(js, "slot"), a_minute = JS_NewAtom(js, "minute");
    JSAtom a_language = JS_NewAtom(js, "language"), a_short_swipe = JS_NewAtom(js, "shortSwipe");
    JSAtom a_mv = JS_NewAtom(js, "mv"), a_second = JS_NewAtom(js, "second"), a_level = JS_NewAtom(js, "level");
    JS_SetProperty(js, board, a_language, JS_NewInt32(js, language));
    JS_SetProperty(js, board, a_short_swipe, JS_NewInt32(js, short_swipe));
    printf("C5 PocketJS booted bundle=%u\n", (unsigned)package.size);
    unsigned last_report = 0;
    int last_mv = -999, last_minute = -999;
    int64_t next_frame = esp_timer_get_time();
    int busy_streak = 0;
    for (;;) {
        const int64_t start = esp_timer_get_time();
        unsigned ms = start / 1000;
        int seconds = start / 1000000;
        receive_usb(seconds);
        publish_stats(js, board, start);
        int minute = clock_base < 0 ? -1 : ((clock_base + seconds) % 86400) / 60;
        int mv = ms - atomic_load(&last_sample) > 7000 ? -1 : atomic_load(&voltage);
        if (mv != last_mv) {
            JS_SetProperty(js, board, a_mv, JS_NewInt32(js, mv));
            last_mv = mv;
        }
        if (minute != last_minute) {
            JS_SetProperty(js, board, a_minute, JS_NewInt32(js, minute));
            last_minute = minute;
        }
        JS_SetProperty(js, board, a_second, JS_NewFloat64(js, start / 1000000.0));
        network_update(js, board);
        int64_t t_tick0 = esp_timer_get_time();
        int32_t status = pocket_runtime_tick(runtime);
        int64_t tick_us = esp_timer_get_time() - t_tick0;
        if (status != POCKET_STATUS_OK) {
            printf("C5 tick status=%ld guest=%s\n", (long)status, pocket_guest_idf_error(guest));
            if (pocket_runtime_present(runtime) != POCKET_STATUS_OK) {
                vTaskDelay(pdMS_TO_TICKS(30));
                continue;
            }
        }
        motion_t motion = {
            .pull = read_atom(js, board, a_pull),
            .route = read_atom(js, board, a_route), .parent = read_atom(js, board, a_parent),
            .x = read_atom(js, board, a_x), .y = read_atom(js, board, a_y),
            .slide = read_atom(js, board, a_slide), .pressed = read_atom(js, board, a_pressed),
            .press_amt = read_atom(js, board, a_press_amt),
            .press_x = read_atom(js, board, a_press_x),
            .press_y = read_atom(js, board, a_press_y),
            .ripple_x = read_atom(js, board, a_ripple_x),
            .ripple_y = read_atom(js, board, a_ripple_y),
            .ripple_p = read_atom(js, board, a_ripple_p),
            .scroll_a = read_atom(js, board, a_scroll_a),
            .scroll_over = read_atom(js, board, a_scroll_over),
            .boot_p = read_atom(js, board, a_boot_p),
            .pulse = read_atom(js, board, a_pulse),
        };
        JSValue batch = JS_GetProperty(js, board, a_paint);
        size_t bytes = 0;
        const uint16_t *commands = JS_IsObject(batch) ?
            (const uint16_t *)JS_GetArrayBuffer(js, &bytes, batch) : NULL;
        int64_t t_draw0 = esp_timer_get_time();
        layers_present(read_atom(js, board, a_slot), motion, commands, bytes / sizeof(uint16_t));
        int64_t draw_us = esp_timer_get_time() - t_draw0;
        JS_FreeValue(js, batch);
        int new_time = read_atom(js, board, a_minute);
        if (new_time != minute && new_time >= 0 && new_time < 1440) {
            clock_base = (new_time * 60 + 86400 - seconds%86400)%86400;
            last_minute = new_time;
        }
        int selected = read_atom(js, board, a_language);
        if (selected >= 0 && selected <= 1 && selected != language) {
            language = selected;
#ifndef POCKET_BENCH
            if (preferences && nvs_set_u8(preferences, "language", language) == ESP_OK)
                ESP_ERROR_CHECK(nvs_commit(preferences));
#endif
        }
        int travel = read_atom(js, board, a_short_swipe);
        if (travel >= 0 && travel <= 1 && travel != short_swipe) {
            short_swipe = travel;
#ifndef POCKET_BENCH
            if (preferences && nvs_set_u8(preferences, "shortSwipe", short_swipe) == ESP_OK)
                ESP_ERROR_CHECK(nvs_commit(preferences));
#endif
        }
        if (usb_serial_jtag_is_connected() && (!last_report || ms - last_report >= 5000)) {
            char report[140];
            int length = snprintf(report, sizeof(report),
                "C5 status ms=%u touch=%d mv=%d pct=%d lang=%u route=%d internal=%u psram=%u stack=%u\n",
                ms, ready, mv, read_atom(js, board, a_level), language, motion.route, (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL),
                (unsigned)heap_caps_get_free_size(MALLOC_CAP_SPIRAM), (unsigned)uxTaskGetStackHighWaterMark(NULL));
            if (length > 0 && length < sizeof(report)) usb_serial_jtag_write_bytes(report, length, 0);
            last_report = ms;
        }
#ifdef POCKET_BENCH
        bench_frame(js, board, start, tick_us, last_touch_us, draw_us);
#else
        (void)tick_us;
        (void)last_touch_us;
        (void)draw_us;
#endif
        int64_t now = esp_timer_get_time();
        next_frame += FRAME_US;
        if (next_frame < now - FRAME_US * 2) next_frame = now;
        int64_t left = next_frame - now;
        if (left >= 1000) {
            vTaskDelay(pdMS_TO_TICKS(left / 1000));
            busy_streak = 0;
        } else if (++busy_streak >= 8) {
            vTaskDelay(1);
            busy_streak = 0;
        }
    }
}
