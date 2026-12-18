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
#include "ble.h"
#include "capture.h"
#include "csi.h"
#include "detect.h"
#include "lan.h"
#include "layers.h"
#include "network.h"
#include "position.h"
#include "scanner.h"
#include "storage.h"
#include "zigbee.h"
#include "esp_chip_info.h"
#include "pocket/guest_idf.h"
#include "pocket/package_source.h"
#include "pocket_profile.h"
#include "pocketjs_bundle_launcher.h"
#include <math.h>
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
static uint8_t language, short_swipe = 1, chan_hop = 1, fixed_channel = 1;
static uint16_t scan_duration = 15;
static pocket_guest_idf *guest;

static bool valid_scan_duration(int value)
{
    return value == 10 || value == 15 || value == 30 ||
           value == 60 || value == 120 || value == 300;
}

static bool valid_fixed_channel(int ch)
{
    if (ch >= 1 && ch <= 13) return true;
    static const uint8_t ch5[] = {
        36, 40, 44, 48, 52, 56, 60, 64,
        100, 104, 108, 112, 116, 132, 136, 140, 144,
        149, 153, 157, 161, 165,
    };
    for (size_t i = 0; i < sizeof(ch5); i++) {
        if (ch == ch5[i]) return true;
    }
    return false;
}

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

static bool parse_map_bssid(const char *str, uint8_t out[6])
{
    if (!str) return false;
    unsigned b[6];
    if (sscanf(str, "%2x:%2x:%2x:%2x:%2x:%2x", &b[0], &b[1], &b[2], &b[3], &b[4], &b[5]) != 6) {
        return false;
    }
    for (int i = 0; i < 6; i++) out[i] = (uint8_t)b[i];
    return true;
}

static void publish_map_points(JSContext *js, JSValue board)
{
    saved_map_pt_t pts[STORAGE_MAX_MAP_PTS];
    size_t n = storage_load_map_pts(pts, STORAGE_MAX_MAP_PTS);
    JSValue arr = JS_NewArray(js);
    for (size_t i = 0; i < n; i++) {
        char mac[18];
        snprintf(mac, sizeof(mac), "%02X:%02X:%02X:%02X:%02X:%02X",
                 pts[i].bssid[0], pts[i].bssid[1], pts[i].bssid[2],
                 pts[i].bssid[3], pts[i].bssid[4], pts[i].bssid[5]);
        JSValue obj = JS_NewObject(js);
        double scale = pts[i].mode ? 1000000.0 : 1000.0;
        JS_SetPropertyStr(js, obj, "bssid", JS_NewString(js, mac));
        JS_SetPropertyStr(js, obj, "mode", JS_NewString(js, pts[i].mode ? "geo" : "indoor"));
        JS_SetPropertyStr(js, obj, "rssi", JS_NewInt32(js, pts[i].rssi));
        JS_SetPropertyStr(js, obj, "x", JS_NewFloat64(js, (double)pts[i].x_e6 / scale));
        JS_SetPropertyStr(js, obj, "y", JS_NewFloat64(js, (double)pts[i].y_e6 / scale));
        JS_SetPropertyStr(js, obj, "ts", JS_NewUint32(js, pts[i].ts));
        JS_SetPropertyUint32(js, arr, (uint32_t)i, obj);
    }
    JS_SetPropertyStr(js, board, "mapPoints", arr);
}

static void sync_map_save(JSContext *js, JSValue board, JSAtom a_map_save)
{
    JSValue val = JS_GetProperty(js, board, a_map_save);
    if (!JS_IsObject(val)) {
        JS_FreeValue(js, val);
        return;
    }
    JSValue lv = JS_GetPropertyStr(js, val, "length");
    int32_t len = -1;
    if (JS_IsNumber(lv)) JS_ToInt32(js, &len, lv);
    JS_FreeValue(js, lv);
    if (len >= 0) {
        if (len > STORAGE_MAX_MAP_PTS) len = STORAGE_MAX_MAP_PTS;
        saved_map_pt_t pts[STORAGE_MAX_MAP_PTS];
        size_t count = 0;
        for (int32_t i = 0; i < len; i++) {
            JSValue item = JS_GetPropertyUint32(js, val, (uint32_t)i);
            if (!JS_IsObject(item)) { JS_FreeValue(js, item); continue; }
            JSValue bv = JS_GetPropertyStr(js, item, "bssid");
            JSValue mv = JS_GetPropertyStr(js, item, "mode");
            JSValue rv = JS_GetPropertyStr(js, item, "rssi");
            JSValue xv = JS_GetPropertyStr(js, item, "x");
            JSValue yv = JS_GetPropertyStr(js, item, "y");
            JSValue tv = JS_GetPropertyStr(js, item, "ts");
            const char *bstr = JS_ToCString(js, bv);
            const char *mstr = JS_ToCString(js, mv);
            int32_t rssi = -127;
            double x = 0.0, y = 0.0;
            uint32_t ts = 0;
            bool ok = parse_map_bssid(bstr, pts[count].bssid) &&
                      JS_IsNumber(rv) && JS_ToInt32(js, &rssi, rv) == 0 &&
                      JS_IsNumber(xv) && JS_ToFloat64(js, &x, xv) == 0 &&
                      JS_IsNumber(yv) && JS_ToFloat64(js, &y, yv) == 0;
            if (ok) {
                if (JS_IsNumber(tv)) JS_ToUint32(js, &ts, tv);
                uint8_t mode = (mstr && strcmp(mstr, "geo") == 0) ? 1 : 0;
                double scale = mode ? 1000000.0 : 1000.0;
                pts[count].mode = mode;
                pts[count].rssi = (int8_t)(rssi < -127 ? -127 : rssi > 0 ? 0 : rssi);
                pts[count].x_e6 = (int32_t)llround(x * scale);
                pts[count].y_e6 = (int32_t)llround(y * scale);
                pts[count].ts = ts;
                count++;
            }
            JS_FreeCString(js, bstr);
            JS_FreeCString(js, mstr);
            JS_FreeValue(js, bv);
            JS_FreeValue(js, mv);
            JS_FreeValue(js, rv);
            JS_FreeValue(js, xv);
            JS_FreeValue(js, yv);
            JS_FreeValue(js, tv);
            JS_FreeValue(js, item);
        }
        if (count > 0) (void)storage_save_map_pts(pts, count);
        else storage_clear_map_pts();
        JS_SetProperty(js, board, a_map_save, JS_NULL);
    }
    JS_FreeValue(js, val);
}

static position_t fix;
static int64_t fix_time;
static unsigned received, syncs, serial_tx_bytes;

enum { SERIAL_LOG_CAP = 32, SERIAL_LINE_LEN = 64 };
typedef struct {
    uint32_t sec;
    char dir;
    char text[SERIAL_LINE_LEN];
} serial_log_entry_t;

static serial_log_entry_t serial_log[SERIAL_LOG_CAP];
static uint8_t serial_log_head, serial_log_count;
static uint32_t serial_log_seq, last_pub_log_seq;
static bool send_status_now, test_lang_pending;

static void serial_log_push(uint32_t sec, char dir, const char *text)
{
    if (!text) return;
    serial_log_entry_t *e = &serial_log[serial_log_head];
    e->sec = sec;
    e->dir = dir;
    size_t j = 0;
    for (size_t i = 0; text[i] && j < SERIAL_LINE_LEN - 1; i++) {
        unsigned char c = (unsigned char)text[i];
        if (c == '\r' || c == '\n') continue;
        e->text[j++] = (c >= 0x20 && c < 0x7f) ? (char)c : ' ';
    }
    e->text[j] = 0;
    if (j == 0) return;
    serial_log_head = (uint8_t)((serial_log_head + 1) % SERIAL_LOG_CAP);
    if (serial_log_count < SERIAL_LOG_CAP) serial_log_count++;
    serial_log_seq++;
}

static void usb_write_paced(const char *line)
{
    if (!usb_serial_jtag_is_connected() || !line) return;
    size_t len = strlen(line);
    size_t off = 0;
    int stalls = 0;
    while (off < len) {
        size_t chunk = len - off;
        if (chunk > 256) chunk = 256;
        int n = usb_serial_jtag_write_bytes(line + off, chunk, pdMS_TO_TICKS(30));
        if (n > 0) {
            off += (size_t)n;
            serial_tx_bytes += (unsigned)n;
            stalls = 0;
        } else {
            if (++stalls >= 8) break;
            vTaskDelay(pdMS_TO_TICKS(4));
        }
    }
    (void)usb_serial_jtag_write_bytes("\n", 1, pdMS_TO_TICKS(20));
    serial_tx_bytes++;
    vTaskDelay(pdMS_TO_TICKS(2));
}

static void export_handheld_sync(uint32_t sec)
{
    saved_map_pt_t pts[STORAGE_MAX_MAP_PTS];
    size_t map_n = storage_load_map_pts(pts, STORAGE_MAX_MAP_PTS);

    char header[160];
    snprintf(header, sizeof(header),
             "C5SYNC BEGIN {\"fw\":\"pocketjs-c5\",\"ts\":%lu,\"map\":%u}",
             (unsigned long)sec, (unsigned)map_n);
    usb_write_paced(header);

    scanner_export_usb(usb_write_paced);

    char line[224];
    for (size_t i = 0; i < map_n; i++) {
        char mac[18], ssid_raw[33], ssid_esc[72];
        snprintf(mac, sizeof(mac), "%02X:%02X:%02X:%02X:%02X:%02X",
                 pts[i].bssid[0], pts[i].bssid[1], pts[i].bssid[2],
                 pts[i].bssid[3], pts[i].bssid[4], pts[i].bssid[5]);
        (void)scanner_lookup_ssid(pts[i].bssid, ssid_raw);
        size_t j = 0;
        for (size_t k = 0; ssid_raw[k] && j + 2 < sizeof(ssid_esc); k++) {
            char c = ssid_raw[k];
            if (c == '"' || c == '\\') ssid_esc[j++] = '\\';
            ssid_esc[j++] = ((unsigned char)c >= 0x20 && (unsigned char)c < 0x7f) ? c : '?';
        }
        ssid_esc[j] = 0;
        double scale = pts[i].mode ? 1000000.0 : 1000.0;
        snprintf(line, sizeof(line),
                 "C5SYNC MAP {\"bssid\":\"%s\",\"ssid\":\"%s\",\"mode\":\"%s\",\"rssi\":%d,\"x\":%.6f,\"y\":%.6f,\"ts\":%lu}",
                 mac, ssid_esc, pts[i].mode ? "geo" : "indoor", (int)pts[i].rssi,
                 (double)pts[i].x_e6 / scale, (double)pts[i].y_e6 / scale,
                 (unsigned long)pts[i].ts);
        usb_write_paced(line);
    }

    detect_export_usb(usb_write_paced);
    ble_export_usb(usb_write_paced);
    zigbee_export_usb(usb_write_paced);
    usb_write_paced("C5SYNC END");
    serial_log_push(sec, 'T', "exported handheld sync");
}

static void usb_send_line(uint32_t sec, const char *text, const char *log_text)
{
    if (usb_serial_jtag_is_connected() && text) {
        size_t len = strlen(text);
        if (len > 0) {
            usb_serial_jtag_write_bytes(text, len, 0);
            usb_serial_jtag_write_bytes("\n", 1, 0);
            serial_tx_bytes += (unsigned)(len + 1);
        }
    }
    serial_log_push(sec, 'T', log_text ? log_text : text);
}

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
            if (!overflow && used > 0) {
                serial_log_push((uint32_t)seconds, 'R', line);
            }
            int h, m, s;
            if (!overflow && used == 7 && strspn(line+1, "0123456789") == 6 && sscanf(line, "T%2d%2d%2d", &h, &m, &s) == 3 &&
                h >= 0 && h < 24 && m >= 0 && m < 60 && s >= 0 && s < 60) {
                clock_base = (h*3600 + m*60 + s + 86400 - seconds%86400)%86400;
                syncs++;
                printf("C5 clock %02d:%02d:%02d\n", h, m, s);
                serial_log_push((uint32_t)seconds, 'T', "clock synced");
            } else if (!strncmp(line, "$GPGGA,", 7) || !strncmp(line, "$GNGGA,", 7)) {
                fix_time = !overflow && position_parse(line, &fix) ? esp_timer_get_time() : 0;
            } else if (!overflow && strcmp(line, "PING") == 0) {
                usb_send_line((uint32_t)seconds, "C5 PONG pocketjs", "C5 PONG pocketjs");
            } else if (!overflow && strcmp(line, "EXPORT") == 0) {
                export_handheld_sync((uint32_t)seconds);
            } else if (!overflow && strcmp(line, "HELP") == 0) {
                usb_send_line((uint32_t)seconds,
                              "C5 cmds: STATUS PING EXPORT HELP T<HHMMSS> BLESCAN ZBSCAN PCAP CAPTEST LANTEST DETECTTEST",
                              "cmds: STATUS PING EXPORT HELP ...");
            } else if (!overflow && strcmp(line, "STATUS") == 0) {
                send_status_now = true;
            } else if (!overflow && strcmp(line, "BLESCAN") == 0) {
                ble_trigger_diag_scan(5);
            } else if (!overflow && strcmp(line, "ZBSCAN") == 0) {
                zigbee_trigger_diag(5);
            } else if (!overflow && strcmp(line, "PCAP") == 0) {
                capture_trigger_export();
            } else if (!overflow && strcmp(line, "CAPTEST") == 0) {
                capture_trigger_diag(3);
            } else if (!overflow && strcmp(line, "LANTEST") == 0) {
                lan_trigger_diag();
            } else if (!overflow && strcmp(line, "DETECTTEST") == 0) {
                detect_trigger_diag(3);
            } else if (!overflow && strcmp(line, "TESTLANG") == 0) {
                test_lang_pending = true;
            }
            used = 0;
            overflow = false;
        } else if (buf[i] && used < sizeof(line)-1) line[used++] = buf[i];
        else overflow = true;
    }
}

static void publish_stats(JSContext *js, JSValue board, int64_t now, bool ui_busy)
{
    static int64_t next;
    static bool has_fix;
    const bool usb = usb_serial_jtag_is_connected();
    const bool log_dirty = (serial_log_seq != last_pub_log_seq);
    if (!usb || now - fix_time >= 5000000) fix_time = 0;
    if ((ui_busy || (now < next && !log_dirty)) && has_fix == (fix_time != 0)) return;
    if (now >= next) next = now + 1000000;
    has_fix = fix_time != 0;
    esp_chip_info_t chip;
    esp_chip_info(&chip);
    JSValue stats = JS_NewObject(js);
    JS_SetPropertyStr(js, stats, "ble", JS_NewBool(js, chip.features & CHIP_FEATURE_BLE));
    JS_SetPropertyStr(js, stats, "revision", JS_NewInt32(js, chip.revision));
    JS_SetPropertyStr(js, stats, "usb", JS_NewBool(js, usb));
    JS_SetPropertyStr(js, stats, "rx", JS_NewUint32(js, received));
    JS_SetPropertyStr(js, stats, "tx", JS_NewUint32(js, serial_tx_bytes));
    JS_SetPropertyStr(js, stats, "syncs", JS_NewUint32(js, syncs));
    JS_SetPropertyStr(js, stats, "logSeq", JS_NewUint32(js, serial_log_seq));
    JS_SetPropertyStr(js, stats, "internal", JS_NewUint32(js, heap_caps_get_free_size(MALLOC_CAP_INTERNAL)));
    JS_SetPropertyStr(js, stats, "psram", JS_NewUint32(js, heap_caps_get_free_size(MALLOC_CAP_SPIRAM)));
    if (log_dirty) {
        JSValue arr = JS_NewArray(js);
        for (uint8_t i = 0; i < serial_log_count; i++) {
            uint8_t idx = (uint8_t)((serial_log_head + SERIAL_LOG_CAP - 1 - i) % SERIAL_LOG_CAP);
            JSValue item = JS_NewObject(js);
            char dir_str[2] = {serial_log[idx].dir, 0};
            JS_SetPropertyStr(js, item, "sec", JS_NewUint32(js, serial_log[idx].sec));
            JS_SetPropertyStr(js, item, "dir", JS_NewString(js, dir_str));
            JS_SetPropertyStr(js, item, "text", JS_NewString(js, serial_log[idx].text));
            JS_SetPropertyUint32(js, arr, i, item);
        }
        JS_SetPropertyStr(js, stats, "serialLog", arr);
        last_pub_log_seq = serial_log_seq;
    }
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
    preferences = storage_init();
    if (preferences) {
        uint8_t saved;
        uint16_t saved_dur;
        if (nvs_get_u8(preferences, "language", &saved) == ESP_OK && saved <= 1) language = saved;
        if (nvs_get_u8(preferences, "shortSwipe", &saved) == ESP_OK && saved <= 1) short_swipe = saved;
        if (nvs_get_u8(preferences, "chanHop", &saved) == ESP_OK && saved <= 1) chan_hop = saved;
        if (nvs_get_u16(preferences, "scanDur", &saved_dur) == ESP_OK && valid_scan_duration(saved_dur))
            scan_duration = saved_dur;
        if (nvs_get_u8(preferences, "fixCh", &saved) == ESP_OK && valid_fixed_channel(saved))
            fixed_channel = saved;
    }
    scanner_init();
    lan_init();
    detect_init();
    ble_init();
    capture_init();
    zigbee_init();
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
    JS_SetGCThreshold(JS_GetRuntime(js), 256 * 1024);
    JSValue global = JS_GetGlobalObject(js);
    JSValue board = JS_GetPropertyStr(js, global, "pocketBoard");
    JS_FreeValue(js, global);
    ESP_ERROR_CHECK(JS_IsObject(board) ? ESP_OK : ESP_ERR_INVALID_STATE);
    JSAtom a_pull = JS_NewAtom(js, "pull"), a_route = JS_NewAtom(js, "route"), a_parent = JS_NewAtom(js, "parent");
    JSAtom a_x = JS_NewAtom(js, "x"), a_y = JS_NewAtom(js, "y"), a_slide = JS_NewAtom(js, "slide");
    JSAtom a_snap = JS_NewAtom(js, "snap");
    JSAtom a_pressed = JS_NewAtom(js, "pressed"), a_press_amt = JS_NewAtom(js, "pressAmt");
    JSAtom a_press_x = JS_NewAtom(js, "pressX"), a_press_y = JS_NewAtom(js, "pressY");
    JSAtom a_ripple_x = JS_NewAtom(js, "rippleX"), a_ripple_y = JS_NewAtom(js, "rippleY");
    JSAtom a_ripple_p = JS_NewAtom(js, "rippleP"), a_scroll_a = JS_NewAtom(js, "scrollA");
    JSAtom a_scroll_over = JS_NewAtom(js, "scrollOver"), a_boot_p = JS_NewAtom(js, "bootP");
    JSAtom a_pulse = JS_NewAtom(js, "pulse"), a_paint = JS_NewAtom(js, "paint");
    JSAtom a_slot = JS_NewAtom(js, "slot"), a_minute = JS_NewAtom(js, "minute");
    JSAtom a_language = JS_NewAtom(js, "language"), a_short_swipe = JS_NewAtom(js, "shortSwipe");
    JSAtom a_scan_dur = JS_NewAtom(js, "scanDuration"), a_chan_hop = JS_NewAtom(js, "chanHop");
    JSAtom a_fixed_ch = JS_NewAtom(js, "fixedChannel");
    JSAtom a_busy = JS_NewAtom(js, "busy");
    JSAtom a_map_save = JS_NewAtom(js, "mapSave");
    JSAtom a_console_cmd = JS_NewAtom(js, "consoleCmd");
    JSAtom a_clock_base = JS_NewAtom(js, "clockBase");
    JSAtom a_mv = JS_NewAtom(js, "mv"), a_second = JS_NewAtom(js, "second"), a_level = JS_NewAtom(js, "level");
    JS_SetProperty(js, board, a_language, JS_NewInt32(js, language));
    JS_SetProperty(js, board, a_short_swipe, JS_NewInt32(js, short_swipe));
    JS_SetProperty(js, board, a_scan_dur, JS_NewInt32(js, scan_duration));
    JS_SetProperty(js, board, a_chan_hop, JS_NewInt32(js, chan_hop));
    JS_SetProperty(js, board, a_fixed_ch, JS_NewInt32(js, fixed_channel));
    JS_SetProperty(js, board, a_console_cmd, JS_NewInt32(js, 0));
    JS_SetProperty(js, board, a_clock_base, JS_NewInt32(js, clock_base));
    scanner_publish_initial(js, board);
    lan_publish_initial(js, board);
    detect_publish_initial(js, board);
    ble_publish_initial(js, board);
    zigbee_publish_initial(js, board);
    network_restore(js, board);
    ble_start();
    publish_map_points(js, board);
    printf("C5 PocketJS booted bundle=%u\n", (unsigned)package.size);
    serial_log_push(0, 'T', "PocketJS C5 booted");
    unsigned last_report = 0, frames = 0, paints = 0, max_frame_us = 0;
    int last_mv = -999, last_minute = -999, last_clock_base = -2, last_slot = -1;
    int64_t next_frame = esp_timer_get_time(), last_gc_us = 0;
    int busy_streak = 0;
    for (;;) {
        const int64_t start = esp_timer_get_time();
        unsigned ms = start / 1000;
        int seconds = start / 1000000;
        bool ui_busy = read_atom(js, board, a_busy) > 0;
        receive_usb(seconds);
        if (test_lang_pending) {
            test_lang_pending = false;
            language = 1 - language;
            JS_SetProperty(js, board, a_language, JS_NewInt32(js, language));
        }
        if (clock_base != last_clock_base) {
            JS_SetProperty(js, board, a_clock_base, JS_NewInt32(js, clock_base));
            last_clock_base = clock_base;
        }
        publish_stats(js, board, start, ui_busy);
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
        sync_map_save(js, board, a_map_save);
        network_update(js, board, ui_busy);
        lan_update(js, board, ui_busy);
        detect_update(js, board, ui_busy);
        scanner_update(js, board, scan_duration, chan_hop != 0, fixed_channel, ui_busy);
        csi_update(js, board, ui_busy);
        ble_update(js, board, ui_busy);
        capture_update(js, board, ui_busy);
        zigbee_update(js, board, ui_busy);
        int64_t t_tick0 = esp_timer_get_time();
        int32_t status = pocket_runtime_tick(runtime);
        int64_t tick_us = esp_timer_get_time() - t_tick0;
        if (status != POCKET_STATUS_OK) {
            JS_RunGC(JS_GetRuntime(js));
            last_gc_us = start;
            JSMemoryUsage mu = {0};
            JS_ComputeMemoryUsage(JS_GetRuntime(js), &mu);
            printf("C5 tick status=%ld js=%lu guest=%s\n",
                   (long)status, (unsigned long)mu.malloc_size, pocket_guest_idf_error(guest));
            if (pocket_runtime_present(runtime) != POCKET_STATUS_OK) {
                vTaskDelay(pdMS_TO_TICKS(30));
                continue;
            }
        }
        motion_t motion = {
            .pull = read_atom(js, board, a_pull),
            .route = read_atom(js, board, a_route), .parent = read_atom(js, board, a_parent),
            .x = read_atom(js, board, a_x), .y = read_atom(js, board, a_y),
            .slide = read_atom(js, board, a_slide), .snap = read_atom(js, board, a_snap),
            .pressed = read_atom(js, board, a_pressed),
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
        if (motion.snap > 0) JS_SetProperty(js, board, a_snap, JS_NewInt32(js, 0));
        JSValue batch = JS_GetProperty(js, board, a_paint);
        size_t bytes = 0;
        const uint16_t *commands = JS_IsObject(batch) ?
            (const uint16_t *)JS_GetArrayBuffer(js, &bytes, batch) : NULL;
        if (commands) paints++;
        int64_t t_draw0 = esp_timer_get_time();
        int cur_slot = read_atom(js, board, a_slot);
        layers_present(cur_slot, motion, commands, bytes / sizeof(uint16_t),
                       ui_busy || read_atom(js, board, a_busy) > 0);
        int64_t draw_us = esp_timer_get_time() - t_draw0;
        if ((cur_slot == 4 && last_slot != 4 && last_slot >= 0) ||
            (!ui_busy && start - last_gc_us >= 2000000LL)) {
            JS_RunGC(JS_GetRuntime(js));
            last_gc_us = start;
        }
        last_slot = cur_slot;
        if (commands && usb_serial_jtag_is_connected()) {
            printf("C5 paint route=%d tick=%lu draw=%lu words=%u h=%u\n",
                   motion.route, (unsigned long)((tick_us + 500) / 1000),
                   (unsigned long)((draw_us + 500) / 1000),
                   (unsigned)commands[0], (unsigned)commands[2]);
        }
        JS_FreeValue(js, batch);
        uint32_t frame_us = (uint32_t)(esp_timer_get_time() - start);
        frames++;
        if (frame_us > max_frame_us) max_frame_us = frame_us;
        int new_time = read_atom(js, board, a_minute);
        if (new_time != minute && new_time >= 0 && new_time < 1440) {
            clock_base = (new_time * 60 + 86400 - seconds%86400)%86400;
            last_minute = new_time;
            if (clock_base != last_clock_base) {
                JS_SetProperty(js, board, a_clock_base, JS_NewInt32(js, clock_base));
                last_clock_base = clock_base;
            }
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
        int next_dur = read_atom(js, board, a_scan_dur);
        if (valid_scan_duration(next_dur) && next_dur != scan_duration) {
            scan_duration = (uint16_t)next_dur;
#ifndef POCKET_BENCH
            if (preferences && nvs_set_u16(preferences, "scanDur", scan_duration) == ESP_OK)
                ESP_ERROR_CHECK(nvs_commit(preferences));
#endif
        }
        int next_hop = read_atom(js, board, a_chan_hop);
        if (next_hop >= 0 && next_hop <= 1 && next_hop != chan_hop) {
            chan_hop = (uint8_t)next_hop;
#ifndef POCKET_BENCH
            if (preferences && nvs_set_u8(preferences, "chanHop", chan_hop) == ESP_OK)
                ESP_ERROR_CHECK(nvs_commit(preferences));
#endif
        }
        int next_ch = read_atom(js, board, a_fixed_ch);
        if (valid_fixed_channel(next_ch) && next_ch != fixed_channel) {
            fixed_channel = (uint8_t)next_ch;
#ifndef POCKET_BENCH
            if (preferences && nvs_set_u8(preferences, "fixCh", fixed_channel) == ESP_OK)
                ESP_ERROR_CHECK(nvs_commit(preferences));
#endif
        }
        int con_cmd = read_atom(js, board, a_console_cmd);
        if (con_cmd > 0) {
            JS_SetProperty(js, board, a_console_cmd, JS_NewInt32(js, 0));
            if (con_cmd == 1) {
                send_status_now = true;
            } else if (con_cmd == 2) {
                serial_log_count = 0;
                serial_log_head = 0;
                serial_log_seq++;
            }
        }
        if (send_status_now || (usb_serial_jtag_is_connected() && (!last_report || ms - last_report >= 5000))) {
            JSMemoryUsage mu = {0};
            JS_ComputeMemoryUsage(JS_GetRuntime(js), &mu);
            char report[208];
            unsigned secs = last_report ? (ms - last_report) : ms;
            unsigned fps = secs ? (frames * 1000u + secs / 2u) / secs : frames;
            unsigned int_free = (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL);
            unsigned ps_free = (unsigned)heap_caps_get_free_size(MALLOC_CAP_SPIRAM);
            int length = snprintf(report, sizeof(report),
                "C5 status ms=%u touch=%d mv=%d pct=%d lang=%u route=%d fps=%u maxms=%u paints=%u internal=%u psram=%u js=%lu stack=%u\n",
                ms, ready, mv, read_atom(js, board, a_level), language, motion.route,
                fps, (unsigned)((max_frame_us + 500) / 1000), paints,
                int_free, ps_free, (unsigned long)mu.malloc_size, (unsigned)uxTaskGetStackHighWaterMark(NULL));
            if (usb_serial_jtag_is_connected() && length > 0 && length < sizeof(report)) {
                usb_serial_jtag_write_bytes(report, length, 0);
                serial_tx_bytes += (unsigned)length;
            }
            if (send_status_now) {
                char brief[SERIAL_LINE_LEN];
                snprintf(brief, sizeof(brief), "status mv=%d ram=%uK fps=%u", mv, int_free / 1024u, fps);
                serial_log_push((uint32_t)seconds, 'T', brief);
                send_status_now = false;
            }
            last_report = ms;
            frames = 0;
            paints = 0;
            max_frame_us = 0;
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
