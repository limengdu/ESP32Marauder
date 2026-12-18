#include "capture.h"
#include "ble.h"
#include "csi.h"
#include "detect.h"
#include "network.h"
#include "pcap_buf.h"
#include "scanner.h"
#include "zigbee.h"
#include "driver/usb_serial_jtag.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/portmacro.h"
#include "freertos/task.h"
#include <stdio.h>
#include <string.h>

enum {
    CAP_CMD_NONE = 0,
    CAP_CMD_START = 1,
    CAP_CMD_STOP = 2,
    CAP_CMD_CLEAR = 3,
    CAP_CMD_EXPORT = 4,
};

enum {
    CAP_BUF_BYTES = 512u * 1024u,
    CAP_USB_CHUNK = 512u,
    CAP_PREVIEW_MAX = 48u,
};

static portMUX_TYPE cap_mux = portMUX_INITIALIZER_UNLOCKED;
static uint8_t *pcap_storage;
static pcap_pkt_summary_t *pkt_scratch;
static pcap_buf_t pcap;

static volatile bool cap_active;
static volatile bool auto_stop;
static bool radio_held;
static bool exported;

static uint8_t cur_mode = CAP_MODE_RAW;
static uint8_t cur_channel = 1;
static uint16_t cur_duration_s = 30;
static char cur_target[18];
static char last_err[16];

static int64_t start_us;
static int64_t end_us;
static int64_t stop_us;
static int64_t last_pps_us;
static int64_t last_pub_us;
static uint32_t window_pkts;
static uint32_t pps;
static uint32_t snap_version;

static volatile bool export_req;
static volatile uint16_t diag_dur_s;

static bool parse_mac(const char *str, uint8_t out[6])
{
    if (!str || strlen(str) != 17) return false;
    unsigned v[6];
    if (sscanf(str, "%2x:%2x:%2x:%2x:%2x:%2x",
               &v[0], &v[1], &v[2], &v[3], &v[4], &v[5]) != 6) {
        return false;
    }
    for (int i = 0; i < 6; i++) out[i] = (uint8_t)v[i];
    return true;
}

static void IRAM_ATTR capture_rx_cb(void *buf, wifi_promiscuous_pkt_type_t type)
{
    if (!cap_active || !buf) return;
    (void)type;
    const wifi_promiscuous_pkt_t *pkt = (const wifi_promiscuous_pkt_t *)buf;
    const uint32_t sig_len = (uint32_t)pkt->rx_ctrl.sig_len;
    if (sig_len < 6) return;
    // Strip trailing 4-byte 802.11 FCS so PCAP linktype 105 matches Wireshark expectations.
    const uint32_t flen = sig_len - 4u;
    const int64_t rel_us = esp_timer_get_time() - start_us;
    const uint32_t ts_sec = rel_us > 0 ? (uint32_t)(rel_us / 1000000LL) : 0u;
    const uint32_t ts_usec = rel_us > 0 ? (uint32_t)(rel_us % 1000000LL) : 0u;

    portENTER_CRITICAL(&cap_mux);
    if (cap_active) {
        if (pcap_buf_append(&pcap, pkt->payload, flen, ts_sec, ts_usec)) {
            window_pkts++;
        } else if (pcap.stats.full) {
            auto_stop = true;
        }
    }
    portEXIT_CRITICAL(&cap_mux);
}

static bool write_usb_exact(const uint8_t *data, size_t len)
{
    size_t off = 0;
    int stalls = 0;
    while (off < len) {
        size_t chunk = len - off;
        if (chunk > CAP_USB_CHUNK) chunk = CAP_USB_CHUNK;
        int n = usb_serial_jtag_write_bytes((const char *)(data + off), chunk, pdMS_TO_TICKS(50));
        if (n > 0) {
            off += (size_t)n;
            stalls = 0;
            if ((off & 0x7ffu) == 0) vTaskDelay(pdMS_TO_TICKS(1));
        } else {
            if (++stalls >= 8) return false;
            vTaskDelay(pdMS_TO_TICKS(5));
        }
    }
    return true;
}

static bool export_pcap_usb(void)
{
    if (cap_active) return false;
    if (!pcap_storage || pcap.used <= PCAP_GLOBAL_HDR_LEN || pcap.stats.total_pkts == 0) {
        snprintf(last_err, sizeof(last_err), "empty");
        return false;
    }
    if (!usb_serial_jtag_is_connected()) {
        snprintf(last_err, sizeof(last_err), "usb");
        return false;
    }

    static const char begin_marker[] = "[BUF/BEGIN]";
    static const char close_marker[] = "[BUF/CLOSE]\n";

    last_err[0] = 0;
    bool ok = write_usb_exact((const uint8_t *)begin_marker, sizeof(begin_marker) - 1);
    if (ok) ok = write_usb_exact(pcap.data, pcap.used);
    (void)write_usb_exact((const uint8_t *)close_marker, sizeof(close_marker) - 1);
    vTaskDelay(pdMS_TO_TICKS(20));

    if (!ok) {
        snprintf(last_err, sizeof(last_err), "usb");
        printf("C5 CAP export err bytes=%lu\n", (unsigned long)pcap.used);
        return false;
    }

    exported = true;
    printf("C5 CAP export bytes=%lu pkts=%lu\n",
           (unsigned long)pcap.used, (unsigned long)pcap.stats.total_pkts);
    return true;
}

static void format_mac(const uint8_t mac[6], char out[18])
{
    snprintf(out, 18, "%02X:%02X:%02X:%02X:%02X:%02X",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

static void format_hex(const uint8_t *bytes, uint8_t n, char out[64])
{
    size_t pos = 0;
    for (uint8_t i = 0; i < n && pos + 3 < 64; i++) {
        if (i > 0) out[pos++] = ' ';
        snprintf(out + pos, 4, "%02X", bytes[i]);
        pos += 2;
    }
    out[pos] = 0;
}

static void publish_snapshot(JSContext *js, JSValue board, int64_t now_us, bool include_pkts)
{
    pcap_stats_t st;
    bool act;
    size_t n_pkts = 0;
    if (include_pkts && !cap_active && !pkt_scratch) {
        pkt_scratch = heap_caps_malloc(CAP_PREVIEW_MAX * sizeof(pcap_pkt_summary_t),
                                       MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    }
    portENTER_CRITICAL(&cap_mux);
    st = pcap.stats;
    act = cap_active;
    if (include_pkts && !act && pkt_scratch && st.total_pkts > 0) {
        n_pkts = pcap_buf_extract_recent(&pcap, pkt_scratch, CAP_PREVIEW_MAX);
    }
    portEXIT_CRITICAL(&cap_mux);

    int64_t ref_us = act ? now_us : (stop_us > start_us ? stop_us : now_us);
    uint32_t elapsed = (act || st.total_pkts > 0) && start_us > 0 && ref_us >= start_us
        ? (uint32_t)((ref_us - start_us) / 1000000LL)
        : 0u;
    if (cur_duration_s > 0 && elapsed > cur_duration_s) elapsed = cur_duration_s;

    double progress = 0.0;
    if (act) {
        if (cur_duration_s > 0) {
            progress = (double)(now_us - start_us) / ((double)cur_duration_s * 1000000.0);
        } else if (st.capacity_bytes > 0) {
            progress = (double)st.used_bytes / (double)st.capacity_bytes;
        }
        if (progress < 0.0) progress = 0.0;
        if (progress > 1.0) progress = 1.0;
    } else if (st.capacity_bytes > 0 && st.total_pkts > 0) {
        progress = st.full ? 1.0 : (double)st.used_bytes / (double)st.capacity_bytes;
    }

    JSValue snap = JS_NewObject(js);
    snap_version++;
    JS_SetPropertyStr(js, snap, "version", JS_NewUint32(js, snap_version));
    JS_SetPropertyStr(js, snap, "active", JS_NewBool(js, act));
    JS_SetPropertyStr(js, snap, "mode", JS_NewInt32(js, cur_mode));
    JS_SetPropertyStr(js, snap, "channel", JS_NewInt32(js, cur_channel));
    JS_SetPropertyStr(js, snap, "target", JS_NewString(js, cur_target));
    JS_SetPropertyStr(js, snap, "duration", JS_NewUint32(js, cur_duration_s));
    JS_SetPropertyStr(js, snap, "elapsed", JS_NewUint32(js, elapsed));
    JS_SetPropertyStr(js, snap, "progress", JS_NewFloat64(js, progress));
    JS_SetPropertyStr(js, snap, "packets", JS_NewUint32(js, st.total_pkts));
    JS_SetPropertyStr(js, snap, "mgmt", JS_NewUint32(js, st.mgmt_pkts));
    JS_SetPropertyStr(js, snap, "ctrl", JS_NewUint32(js, st.ctrl_pkts));
    JS_SetPropertyStr(js, snap, "data", JS_NewUint32(js, st.data_pkts));
    JS_SetPropertyStr(js, snap, "beacon", JS_NewUint32(js, st.beacon_pkts));
    JS_SetPropertyStr(js, snap, "probe", JS_NewUint32(js, st.probe_pkts));
    JS_SetPropertyStr(js, snap, "deauth", JS_NewUint32(js, st.deauth_pkts));
    JS_SetPropertyStr(js, snap, "eapol", JS_NewUint32(js, st.eapol_pkts));
    JS_SetPropertyStr(js, snap, "dropped", JS_NewUint32(js, st.dropped_pkts));
    JS_SetPropertyStr(js, snap, "pps", JS_NewUint32(js, act ? pps : 0u));
    JS_SetPropertyStr(js, snap, "bytes", JS_NewUint32(js, st.total_pkts ? st.used_bytes : 0u));
    JS_SetPropertyStr(js, snap, "capacity", JS_NewUint32(js, CAP_BUF_BYTES));
    JS_SetPropertyStr(js, snap, "full", JS_NewBool(js, st.full));
    JS_SetPropertyStr(js, snap, "exported", JS_NewBool(js, exported));
    JS_SetPropertyStr(js, snap, "error", JS_NewString(js, last_err));
    if (include_pkts && !act) {
        JSValue arr = JS_NewArray(js);
        for (size_t i = 0; i < n_pkts; i++) {
            const pcap_pkt_summary_t *p = &pkt_scratch[i];
            char a1[18] = "", a2[18] = "", a3[18] = "", hex[64] = "";
            if (p->addr_count >= 1) format_mac(p->addr1, a1);
            if (p->addr_count >= 2) format_mac(p->addr2, a2);
            if (p->addr_count >= 3) format_mac(p->addr3, a3);
            format_hex(p->preview, p->preview_len, hex);
            JSValue obj = JS_NewObject(js);
            JS_SetPropertyStr(js, obj, "seq", JS_NewUint32(js, p->seq));
            JS_SetPropertyStr(js, obj, "tsMs", JS_NewUint32(js, p->ts_ms));
            JS_SetPropertyStr(js, obj, "len", JS_NewInt32(js, p->len));
            JS_SetPropertyStr(js, obj, "kind", JS_NewString(js, pcap_pkt_kind_name(p->ftype, p->subtype, p->flags)));
            JS_SetPropertyStr(js, obj, "eapol", JS_NewBool(js, (p->flags & 0x01u) != 0));
            JS_SetPropertyStr(js, obj, "deauth", JS_NewBool(js, (p->flags & 0x02u) != 0));
            JS_SetPropertyStr(js, obj, "prot", JS_NewBool(js, (p->flags & 0x04u) != 0));
            JS_SetPropertyStr(js, obj, "addr1", JS_NewString(js, a1));
            JS_SetPropertyStr(js, obj, "addr2", JS_NewString(js, a2));
            JS_SetPropertyStr(js, obj, "addr3", JS_NewString(js, a3));
            JS_SetPropertyStr(js, obj, "label", JS_NewString(js, p->label));
            JS_SetPropertyStr(js, obj, "hex", JS_NewString(js, hex));
            JS_SetPropertyUint32(js, arr, (uint32_t)i, obj);
        }
        JS_SetPropertyStr(js, snap, "packetsList", arr);
    }
    JS_SetPropertyStr(js, board, "capture", snap);
}

static bool begin_capture(uint8_t mode, uint8_t ch, uint16_t dur_s, const char *target_str, int64_t now_us)
{
    capture_stop();
    scanner_stop();
    csi_stop();
    ble_stop();
    detect_stop();
    zigbee_stop();

    last_err[0] = 0;
    exported = false;
    auto_stop = false;

    if (!pcap_storage) {
        pcap_storage = heap_caps_malloc(CAP_BUF_BYTES, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
        if (!pcap_storage) {
            snprintf(last_err, sizeof(last_err), "mem");
            printf("C5 CAP alloc err=%u\n", (unsigned)CAP_BUF_BYTES);
            return false;
        }
        pcap_buf_init(&pcap, pcap_storage, CAP_BUF_BYTES);
    }

    uint8_t bssid[6];
    const bool has_bssid = parse_mac(target_str, bssid);
    if (has_bssid) snprintf(cur_target, sizeof(cur_target), "%s", target_str);
    else cur_target[0] = 0;

    cur_mode = mode <= CAP_MODE_EVENTS ? mode : CAP_MODE_RAW;
    cur_channel = (ch >= 1 && ch <= 177) ? ch : 1;
    cur_duration_s = dur_s;

    if (!network_acquire_radio()) {
        snprintf(last_err, sizeof(last_err), "radio");
        printf("C5 CAP radio err\n");
        return false;
    }
    radio_held = true;

    portENTER_CRITICAL(&cap_mux);
    pcap_buf_reset(&pcap, cur_mode, has_bssid ? bssid : NULL);
    window_pkts = 0;
    pps = 0;
    start_us = now_us;
    stop_us = 0;
    end_us = cur_duration_s > 0 ? now_us + (int64_t)cur_duration_s * 1000000LL : 0;
    last_pps_us = now_us;
    last_pub_us = now_us;
    portEXIT_CRITICAL(&cap_mux);

    wifi_promiscuous_filter_t filt = {
        .filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT
    };
    if (cur_mode == CAP_MODE_RAW) {
        filt.filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT |
                           WIFI_PROMIS_FILTER_MASK_CTRL |
                           WIFI_PROMIS_FILTER_MASK_DATA |
                           WIFI_PROMIS_FILTER_MASK_DATA_MPDU |
                           WIFI_PROMIS_FILTER_MASK_DATA_AMPDU;
    } else if (cur_mode == CAP_MODE_EVENTS) {
        filt.filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT |
                           WIFI_PROMIS_FILTER_MASK_DATA |
                           WIFI_PROMIS_FILTER_MASK_DATA_MPDU |
                           WIFI_PROMIS_FILTER_MASK_DATA_AMPDU;
    }

    (void)esp_wifi_set_promiscuous_rx_cb(NULL);
    bool ok = esp_wifi_set_promiscuous(true) == ESP_OK &&
              esp_wifi_set_promiscuous_filter(&filt) == ESP_OK;
    if (ok && cur_mode == CAP_MODE_RAW) {
        wifi_promiscuous_filter_t ctrl = {.filter_mask = WIFI_PROMIS_CTRL_FILTER_MASK_ALL};
        (void)esp_wifi_set_promiscuous_ctrl_filter(&ctrl);
    }
    if (ok) {
        if (esp_wifi_set_channel(cur_channel, WIFI_SECOND_CHAN_NONE) != ESP_OK) {
            cur_channel = 1;
            (void)esp_wifi_set_channel(cur_channel, WIFI_SECOND_CHAN_NONE);
        }
        cap_active = true;
        ok = esp_wifi_set_promiscuous_rx_cb(capture_rx_cb) == ESP_OK;
    }

    if (!ok) {
        cap_active = false;
        (void)esp_wifi_set_promiscuous(false);
        (void)esp_wifi_set_promiscuous_rx_cb(NULL);
        network_release_radio();
        radio_held = false;
        snprintf(last_err, sizeof(last_err), "radio");
        printf("C5 CAP start failed\n");
        return false;
    }

    printf("C5 CAP start mode=%u ch=%u dur=%us target=%s\n",
           (unsigned)cur_mode, (unsigned)cur_channel, (unsigned)cur_duration_s,
           has_bssid ? cur_target : "*");
    return true;
}

void capture_init(void)
{
    pcap_buf_init(&pcap, NULL, CAP_BUF_BYTES);
}

void capture_stop(void)
{
    bool was_active;
    pcap_stats_t st;
    portENTER_CRITICAL(&cap_mux);
    was_active = cap_active;
    cap_active = false;
    auto_stop = false;
    st = pcap.stats;
    portEXIT_CRITICAL(&cap_mux);

    if (was_active) {
        stop_us = esp_timer_get_time();
        (void)esp_wifi_set_promiscuous(false);
        (void)esp_wifi_set_promiscuous_rx_cb(NULL);
        if (radio_held) {
            network_release_radio();
            radio_held = false;
        }
        printf("C5 CAP done mode=%u ch=%u pkts=%lu bytes=%lu deauth=%lu eapol=%lu full=%d\n",
               (unsigned)cur_mode, (unsigned)cur_channel,
               (unsigned long)st.total_pkts,
               (unsigned long)(st.total_pkts ? st.used_bytes : 0u),
               (unsigned long)st.deauth_pkts,
               (unsigned long)st.eapol_pkts,
               (int)st.full);
    }
}

void capture_trigger_export(void)
{
    export_req = true;
}

void capture_trigger_diag(uint16_t seconds)
{
    diag_dur_s = seconds ? seconds : 3;
}

void capture_update(JSContext *js, JSValue board, bool ui_busy)
{
    const int64_t now_us = esp_timer_get_time();

    JSValue cv = JS_GetPropertyStr(js, board, "capCmd");
    int32_t cmd = 0;
    if (JS_IsNumber(cv)) JS_ToInt32(js, &cmd, cv);
    JS_FreeValue(js, cv);
    if (cmd) JS_SetPropertyStr(js, board, "capCmd", JS_NewInt32(js, 0));

    bool dirty = false;

    uint16_t diag = diag_dur_s;
    if (diag > 0) {
        diag_dur_s = 0;
        if (!cmd) {
            uint8_t b[6];
            char s[33];
            uint8_t ch = 1;
            uint32_t gw = 0;
            int idx = 0;
            (void)network_get_active_ap(b, s, &ch, &gw, &idx);
            (void)begin_capture(CAP_MODE_RAW, ch ? ch : 1, diag, "", now_us);
            dirty = true;
        }
    }

    if (export_req) {
        export_req = false;
        if (!cap_active) {
            (void)export_pcap_usb();
            dirty = true;
        }
    }

    if (cmd == CAP_CMD_STOP) {
        capture_stop();
        last_err[0] = 0;
        dirty = true;
    } else if (cmd == CAP_CMD_CLEAR) {
        capture_stop();
        portENTER_CRITICAL(&cap_mux);
        pcap_buf_clear(&pcap);
        window_pkts = 0;
        pps = 0;
        start_us = 0;
        stop_us = 0;
        end_us = 0;
        portEXIT_CRITICAL(&cap_mux);
        cur_target[0] = 0;
        exported = false;
        last_err[0] = 0;
        dirty = true;
    } else if (cmd == CAP_CMD_EXPORT) {
        (void)export_pcap_usb();
        dirty = true;
    } else if (cmd == CAP_CMD_START) {
        JSValue mv = JS_GetPropertyStr(js, board, "capMode");
        int32_t m = 0;
        if (JS_IsNumber(mv)) JS_ToInt32(js, &m, mv);
        JS_FreeValue(js, mv);

        JSValue dv = JS_GetPropertyStr(js, board, "capDuration");
        int32_t dur = 30;
        if (JS_IsNumber(dv)) JS_ToInt32(js, &dur, dv);
        JS_FreeValue(js, dv);
        if (dur < 0) dur = 0;
        if (dur > 300) dur = 300;

        JSValue chv = JS_GetPropertyStr(js, board, "capChannel");
        int32_t ch = 1;
        if (JS_IsNumber(chv)) JS_ToInt32(js, &ch, chv);
        JS_FreeValue(js, chv);

        char tbuf[24] = "";
        JSValue tv = JS_GetPropertyStr(js, board, "capTarget");
        const char *ts = JS_ToCString(js, tv);
        if (ts) snprintf(tbuf, sizeof(tbuf), "%s", ts);
        JS_FreeCString(js, ts);
        JS_FreeValue(js, tv);

        (void)begin_capture((uint8_t)m, (uint8_t)ch, (uint16_t)dur, tbuf, now_us);
        dirty = true;
    }

    if (cap_active && (auto_stop || (end_us > 0 && now_us >= end_us))) {
        capture_stop();
        dirty = true;
    }

    if (cap_active && now_us - last_pps_us >= 1000000LL) {
        const int64_t dt_us = now_us - last_pps_us;
        portENTER_CRITICAL(&cap_mux);
        pps = dt_us > 0 ? (uint32_t)((window_pkts * 1000000ULL + (uint64_t)dt_us / 2ULL) / (uint64_t)dt_us) : 0u;
        window_pkts = 0;
        portEXIT_CRITICAL(&cap_mux);
        last_pps_us = now_us;
    }

    if (cap_active && !ui_busy && (now_us - last_pub_us >= 500000LL)) {
        last_pub_us = now_us;
        publish_snapshot(js, board, now_us, false);
        dirty = false;
    } else if (dirty) {
        last_pub_us = now_us;
        publish_snapshot(js, board, now_us, !cap_active);
    }
}
