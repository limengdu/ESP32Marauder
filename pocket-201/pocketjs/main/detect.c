#include "detect.h"
#include "detect_core.h"
#include "ble.h"
#include "capture.h"
#include "csi.h"
#include "lan.h"
#include "network.h"
#include "scanner.h"
#include "storage.h"
#include "zigbee.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/portmacro.h"
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum {
    DETECT_CMD_NONE = 0,
    DETECT_CMD_START = 1,
    DETECT_CMD_STOP = 2,
    DETECT_CMD_CLEAR = 3,
    HOP_MS = 220,
    PUBLISH_MS = 1000,
};

static const uint8_t HOP_CHANNELS[] = {
    1, 6, 11, 2, 3, 4, 5, 7, 8, 9, 10, 12, 13,
    36, 40, 44, 48, 149, 153, 157, 161, 165
};

static portMUX_TYPE detect_mux = portMUX_INITIALIZER_UNLOCKED;
static detect_state_t *core_state;
static detect_state_t *snap_copy;
static atomic_bool active;
static atomic_bool ext_dirty;
static uint8_t current_channel = 1;
static size_t hop_idx;
static int64_t start_us, last_hop_us, last_pub_us, diag_stop_us;
static uint32_t snap_version;

static void IRAM_ATTR on_promisc_rx(void *buf, wifi_promiscuous_pkt_type_t type)
{
    if (!atomic_load(&active) || !core_state || !buf || type != WIFI_PKT_MGMT) return;
    const wifi_promiscuous_pkt_t *pkt = (const wifi_promiscuous_pkt_t *)buf;
    int len = pkt->rx_ctrl.sig_len;
    if (len < 24) return;
    const int8_t rssi = (int8_t)pkt->rx_ctrl.rssi;
    const uint8_t ch = pkt->rx_ctrl.channel ? (uint8_t)pkt->rx_ctrl.channel : current_channel;
    const uint32_t now_s = (uint32_t)(esp_timer_get_time() / 1000000LL);
    portENTER_CRITICAL_ISR(&detect_mux);
    detect_core_feed_wifi(core_state, pkt->payload, (size_t)len, rssi, ch, now_s);
    portEXIT_CRITICAL_ISR(&detect_mux);
}

static void format_mac(const uint8_t mac[6], char out[18])
{
    snprintf(out, 18, "%02X:%02X:%02X:%02X:%02X:%02X",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

static void save_alerts_nvs(void)
{
    if (!core_state || !snap_copy) return;
    portENTER_CRITICAL(&detect_mux);
    memcpy(snap_copy, core_state, sizeof(*snap_copy));
    portEXIT_CRITICAL(&detect_mux);
    saved_alert_t buf[STORAGE_MAX_ALERTS];
    uint8_t n = snap_copy->event_count < STORAGE_MAX_ALERTS ? snap_copy->event_count : STORAGE_MAX_ALERTS;
    for (uint8_t i = 0; i < n; i++) {
        const detect_event_t *ev = &snap_copy->events[i];
        memset(&buf[i], 0, sizeof(buf[i]));
        buf[i].kind = ev->kind;
        buf[i].channel = ev->channel;
        buf[i].rssi = ev->rssi;
        buf[i].count = ev->count;
        buf[i].ts = ev->last_s;
        memcpy(buf[i].mac, ev->mac, 6);
        snprintf(buf[i].label, sizeof(buf[i].label), "%s", ev->label);
    }
    if (n > 0) (void)storage_save_alerts(buf, n);
    else storage_clear_alerts();
}

static uint32_t last_saved_sig;

static uint32_t compute_alert_sig(const detect_state_t *st)
{
    uint32_t s = st->event_count;
    for (int i = 0; i < st->event_count && i < DETECT_MAX_EVENTS; i++) {
        s = (s * 131u) ^ st->events[i].kind ^ st->events[i].count ^ st->events[i].mac[5];
    }
    return s;
}

static void stop_radio(void)
{
    if (!atomic_exchange(&active, false)) return;
    (void)esp_wifi_set_promiscuous(false);
    (void)esp_wifi_set_promiscuous_rx_cb(NULL);
    network_release_radio();
    save_alerts_nvs();
}

static bool start_patrol(int64_t now)
{
    if (!core_state) return false;
    scanner_stop();
    csi_stop();
    ble_stop();
    capture_stop();
    lan_stop();
    zigbee_stop();
    if (!network_acquire_radio()) return false;

    wifi_promiscuous_filter_t filter = {.filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT};
    (void)esp_wifi_set_promiscuous_filter(&filter);
    if (esp_wifi_set_promiscuous_rx_cb(on_promisc_rx) != ESP_OK ||
        esp_wifi_set_promiscuous(true) != ESP_OK) {
        (void)esp_wifi_set_promiscuous_rx_cb(NULL);
        network_release_radio();
        return false;
    }

    hop_idx = 0;
    current_channel = HOP_CHANNELS[0];
    (void)esp_wifi_set_channel(current_channel, WIFI_SECOND_CHAN_NONE);
    start_us = now;
    last_hop_us = now;
    last_pub_us = now;
    atomic_store(&active, true);
    printf("C5 DETECT start\n");
    return true;
}

static void publish_snapshot(JSContext *js, JSValue board, int64_t now)
{
    snap_version++;
    JSValue snap = JS_NewObject(js);
    uint32_t elapsed = atomic_load(&active) ? (uint32_t)((now - start_us) / 1000000LL) : 0;

    detect_state_t local = {0};
    if (core_state) {
        detect_state_t *dst = snap_copy ? snap_copy : &local;
        portENTER_CRITICAL(&detect_mux);
        memcpy(dst, core_state, sizeof(*dst));
        portEXIT_CRITICAL(&detect_mux);
        if (snap_copy) local = *snap_copy;
    }

    JS_SetPropertyStr(js, snap, "version", JS_NewUint32(js, snap_version));
    JS_SetPropertyStr(js, snap, "active", JS_NewBool(js, atomic_load(&active)));
    JS_SetPropertyStr(js, snap, "elapsed", JS_NewUint32(js, elapsed));
    JS_SetPropertyStr(js, snap, "channel", JS_NewInt32(js, current_channel));
    JS_SetPropertyStr(js, snap, "pkts", JS_NewUint32(js, local.rx_pkts));
    JS_SetPropertyStr(js, snap, "deauth", JS_NewUint32(js, local.deauth_count));
    JS_SetPropertyStr(js, snap, "sae", JS_NewUint32(js, local.sae_count));
    JS_SetPropertyStr(js, snap, "pine", JS_NewUint32(js, local.pine_count));
    JS_SetPropertyStr(js, snap, "remoteId", JS_NewUint32(js, local.rid_count));

    JSValue ev_arr = JS_NewArray(js);
    for (int i = 0; i < local.event_count && i < DETECT_MAX_EVENTS; i++) {
        const detect_event_t *ev = &local.events[i];
        char mac[18];
        format_mac(ev->mac, mac);
        JSValue obj = JS_NewObject(js);
        JS_SetPropertyStr(js, obj, "kind", JS_NewString(js, detect_kind_key(ev->kind)));
        JS_SetPropertyStr(js, obj, "mac", JS_NewString(js, mac));
        JS_SetPropertyStr(js, obj, "channel", JS_NewInt32(js, ev->channel));
        JS_SetPropertyStr(js, obj, "rssi", JS_NewInt32(js, ev->rssi));
        JS_SetPropertyStr(js, obj, "count", JS_NewUint32(js, ev->count));
        JS_SetPropertyStr(js, obj, "label", JS_NewString(js, ev->label));
        JS_SetPropertyUint32(js, ev_arr, (uint32_t)i, obj);
    }
    JS_SetPropertyStr(js, snap, "events", ev_arr);
    JS_SetPropertyStr(js, board, "detect", snap);
}

void detect_init(void)
{
    if (!core_state) {
        core_state = heap_caps_calloc(1, sizeof(*core_state), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
        if (!core_state) core_state = calloc(1, sizeof(*core_state));
    }
    if (!snap_copy) {
        snap_copy = heap_caps_calloc(1, sizeof(*snap_copy), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    }
    if (core_state) {
        detect_core_init(core_state);
        saved_alert_t saved[STORAGE_MAX_ALERTS];
        size_t n = storage_load_alerts(saved, STORAGE_MAX_ALERTS);
        core_state->event_count = (uint8_t)n;
        for (size_t i = 0; i < n; i++) {
            detect_event_t *ev = &core_state->events[i];
            ev->kind = saved[i].kind;
            ev->channel = saved[i].channel;
            ev->rssi = saved[i].rssi;
            ev->count = saved[i].count ? saved[i].count : 1;
            ev->last_s = saved[i].ts;
            memcpy(ev->mac, saved[i].mac, 6);
            snprintf(ev->label, sizeof(ev->label), "%s", saved[i].label);
        }
        last_saved_sig = compute_alert_sig(core_state);
        printf("C5 NVS alerts=%u\n", (unsigned)n);
    }
    atomic_store(&active, false);
    diag_stop_us = 0;
}

void detect_publish_initial(JSContext *js, JSValue board)
{
    publish_snapshot(js, board, esp_timer_get_time());
}

void detect_stop(void)
{
    diag_stop_us = 0;
    stop_radio();
}

void detect_trigger_diag(uint16_t dur_s)
{
    int64_t now = esp_timer_get_time();
    if (start_patrol(now)) {
        diag_stop_us = now + (int64_t)(dur_s ? dur_s : 3) * 1000000LL;
    }
}

void detect_update(JSContext *js, JSValue board, bool ui_busy)
{
    const int64_t now = esp_timer_get_time();
    bool dirty = false;

    JSValue cmd_v = JS_GetPropertyStr(js, board, "detectCmd");
    int32_t cmd = 0;
    if (JS_IsNumber(cmd_v)) JS_ToInt32(js, &cmd, cmd_v);
    JS_FreeValue(js, cmd_v);
    if (cmd) JS_SetPropertyStr(js, board, "detectCmd", JS_NewInt32(js, 0));

    if (cmd == DETECT_CMD_START) {
        diag_stop_us = 0;
        if (start_patrol(now)) dirty = true;
    } else if (cmd == DETECT_CMD_STOP) {
        diag_stop_us = 0;
        if (atomic_load(&active)) {
            stop_radio();
            dirty = true;
        }
    } else if (cmd == DETECT_CMD_CLEAR) {
        if (core_state) {
            portENTER_CRITICAL(&detect_mux);
            detect_core_init(core_state);
            portEXIT_CRITICAL(&detect_mux);
            last_saved_sig = 0;
        }
        storage_clear_alerts();
        dirty = true;
    }

    if (atomic_load(&active)) {
        if (diag_stop_us > 0 && now >= diag_stop_us) {
            diag_stop_us = 0;
            stop_radio();
            dirty = true;
            if (core_state) {
                printf("C5 DETECT done pkts=%lu deauth=%lu sae=%lu pine=%lu rid=%lu events=%u\n",
                       (unsigned long)core_state->rx_pkts,
                       (unsigned long)core_state->deauth_count,
                       (unsigned long)core_state->sae_count,
                       (unsigned long)core_state->pine_count,
                       (unsigned long)core_state->rid_count,
                       (unsigned)core_state->event_count);
            }
        } else {
            if (!ui_busy && now - last_hop_us >= (int64_t)HOP_MS * 1000LL) {
                last_hop_us = now;
                hop_idx = (hop_idx + 1) % (sizeof(HOP_CHANNELS) / sizeof(HOP_CHANNELS[0]));
                current_channel = HOP_CHANNELS[hop_idx];
                (void)esp_wifi_set_channel(current_channel, WIFI_SECOND_CHAN_NONE);
            }
            if (!ui_busy && now - last_pub_us >= (int64_t)PUBLISH_MS * 1000LL) {
                last_pub_us = now;
                dirty = true;
                if (core_state) {
                    uint32_t sig = compute_alert_sig(core_state);
                    if (sig != last_saved_sig) {
                        last_saved_sig = sig;
                        save_alerts_nvs();
                    }
                }
            }
        }
    }

    if (atomic_exchange(&ext_dirty, false)) dirty = true;
    if (dirty) publish_snapshot(js, board, now);
}

void detect_record_external_alert(uint8_t kind, const uint8_t mac[6], int8_t rssi, uint8_t ch, const char *label)
{
    if (!core_state || !mac) return;
    const uint32_t now_s = (uint32_t)(esp_timer_get_time() / 1000000LL);
    portENTER_CRITICAL(&detect_mux);
    int idx = -1;
    for (int i = 0; i < core_state->event_count; i++) {
        if (core_state->events[i].kind == kind && memcmp(core_state->events[i].mac, mac, 6) == 0) {
            idx = i;
            break;
        }
    }
    if (idx < 0) {
        if (core_state->event_count < DETECT_MAX_EVENTS) {
            idx = core_state->event_count++;
        } else {
            int oldest = 0;
            for (int i = 1; i < DETECT_MAX_EVENTS; i++) {
                if (core_state->events[i].last_s < core_state->events[oldest].last_s) oldest = i;
            }
            idx = oldest;
        }
        memset(&core_state->events[idx], 0, sizeof(core_state->events[idx]));
        core_state->events[idx].kind = kind;
        memcpy(core_state->events[idx].mac, mac, 6);
        core_state->events[idx].count = 1;
    } else if (core_state->events[idx].count < UINT16_MAX) {
        core_state->events[idx].count++;
    }
    core_state->events[idx].rssi = rssi;
    core_state->events[idx].channel = ch;
    core_state->events[idx].last_s = now_s;
    if (label && label[0]) snprintf(core_state->events[idx].label, sizeof(core_state->events[idx].label), "%s", label);
    else format_mac(mac, core_state->events[idx].label);
    portEXIT_CRITICAL(&detect_mux);
    save_alerts_nvs();
    last_saved_sig = compute_alert_sig(core_state);
    atomic_store(&ext_dirty, true);
}

void detect_export_usb(void (*emit_line)(const char *line))
{
    if (!emit_line || !core_state || !snap_copy) return;
    portENTER_CRITICAL(&detect_mux);
    memcpy(snap_copy, core_state, sizeof(*snap_copy));
    portEXIT_CRITICAL(&detect_mux);
    char line[224];
    for (int i = 0; i < snap_copy->event_count && i < DETECT_MAX_EVENTS; i++) {
        const detect_event_t *ev = &snap_copy->events[i];
        char mac[18], lbl[64];
        format_mac(ev->mac, mac);
        size_t j = 0;
        for (size_t k = 0; ev->label[k] && j + 2 < sizeof(lbl); k++) {
            char c = ev->label[k];
            if (c == '"' || c == '\\') lbl[j++] = '\\';
            lbl[j++] = ((unsigned char)c >= 0x20 && (unsigned char)c < 0x7f) ? c : ' ';
        }
        lbl[j] = 0;
        snprintf(line, sizeof(line),
                 "C5SYNC ALERT {\"kind\":\"%s\",\"mac\":\"%s\",\"ch\":%u,\"rssi\":%d,\"count\":%u,\"ts\":%lu,\"label\":\"%s\"}",
                 detect_kind_key(ev->kind), mac, (unsigned)ev->channel, (int)ev->rssi,
                 (unsigned)ev->count, (unsigned long)ev->last_s, lbl);
        emit_line(line);
    }
}
