#include "ble.h"
#include "capture.h"
#include "csi.h"
#include "csi_model.h"
#include "detect.h"
#include "network.h"
#include "scanner.h"
#include "zigbee.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "lwip/inet.h"
#include "lwip/ip_addr.h"
#include "ping/ping_sock.h"
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum {
    CSI_CMD_NONE = 0,
    CSI_CMD_PASSIVE = 1,
    CSI_CMD_SELFTEST = 2,
    CSI_CMD_STOP = 3,
    CSI_CMD_RECAL = 4,
};

enum {
    CSI_QUEUE_SIZE = 64,
    CSI_MAX_BYTES = 256,
    CSI_CAL_MS = 15000,
};

typedef struct {
    uint16_t length;
    int8_t rssi;
    bool first_word_invalid;
    uint32_t timestamp_ms;
    int8_t iq[CSI_MAX_BYTES];
} csi_sample_t;

static csi_sample_t *queue;
static atomic_uint write_idx;
static atomic_uint read_idx;
static atomic_bool csi_active;

static atomic_uint_fast32_t raw_callbacks;
static atomic_uint_fast32_t target_callbacks;
static atomic_uint_fast32_t accepted_count;
static atomic_uint_fast32_t dropped_count;
static atomic_uint_fast32_t target_11b_count;
static atomic_uint_fast32_t target_other_count;

static uint8_t target_bssid[6];
static char target_ssid[33];
static uint8_t target_channel = 1;
static bool selftest_mode;
static bool sta_promisc;
static bool promisc_owned;
static bool ps_saved;
static wifi_ps_type_t saved_ps = WIFI_PS_MIN_MODEM;
static esp_ping_handle_t ping_handle;

static csi_model_t model;
static uint32_t session_started_ms;
static uint32_t last_elapsed_s;
static int64_t last_pub_us;
static int64_t last_log_us;
static uint32_t snap_version;
static bool last_done;
static bool has_session;
static bool state_dirty;
static char last_err[16];

static uint32_t now_ms32(void)
{
    return (uint32_t)(esp_timer_get_time() / 1000LL);
}

static void format_mac(const uint8_t mac[6], char out[18])
{
    snprintf(out, 18, "%02X:%02X:%02X:%02X:%02X:%02X",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

static bool parse_mac(const char *str, uint8_t out[6])
{
    if (!str || strlen(str) != 17) return false;
    unsigned v[6];
    if (sscanf(str, "%2x:%2x:%2x:%2x:%2x:%2x",
               &v[0], &v[1], &v[2], &v[3], &v[4], &v[5]) != 6) {
        return false;
    }
    for (int i = 0; i < 6; i++) out[i] = (uint8_t)v[i];
    return !(out[0] & 1U);
}

static void csi_rx_cb(void *ctx, wifi_csi_info_t *info)
{
    (void)ctx;
    if (!atomic_load_explicit(&csi_active, memory_order_acquire) || !queue || !info) return;
    atomic_fetch_add_explicit(&raw_callbacks, 1, memory_order_relaxed);

    const uint8_t *tx = info->mac;
    if (info->hdr && info->rx_ctrl.sig_len >= 28 &&
        (info->hdr[0] & 0x0c) == 0x08 && (info->hdr[1] & 3) == 2) {
        tx = info->hdr + 10;
    }
    if (memcmp(tx, target_bssid, 6) != 0) return;

    atomic_fetch_add_explicit(&target_callbacks, 1, memory_order_relaxed);
    if (!info->buf || info->len < 16) return;

    const unsigned wi = atomic_load_explicit(&write_idx, memory_order_relaxed);
    const unsigned next = (wi + 1U) % CSI_QUEUE_SIZE;
    if (next == atomic_load_explicit(&read_idx, memory_order_acquire)) {
        atomic_fetch_add_explicit(&dropped_count, 1, memory_order_relaxed);
        return;
    }

    csi_sample_t *s = &queue[wi];
    const uint16_t copy_len = info->len > CSI_MAX_BYTES ? CSI_MAX_BYTES : info->len;
    s->length = copy_len;
    s->rssi = info->rx_ctrl.rssi;
    s->first_word_invalid = info->first_word_invalid;
    s->timestamp_ms = now_ms32();
    memcpy(s->iq, info->buf, copy_len);

    atomic_store_explicit(&write_idx, next, memory_order_release);
    atomic_fetch_add_explicit(&accepted_count, 1, memory_order_relaxed);
}

static void promisc_count_cb(void *buf, wifi_promiscuous_pkt_type_t type)
{
    if (!atomic_load_explicit(&csi_active, memory_order_acquire) || !buf) return;
    if (type != WIFI_PKT_MGMT && type != WIFI_PKT_DATA) return;
    const wifi_promiscuous_pkt_t *pkt = (const wifi_promiscuous_pkt_t *)buf;
    if (pkt->rx_ctrl.sig_len < 28 || pkt->rx_ctrl.rx_state != 0) return;
    const uint8_t *hdr = pkt->payload;
    if (memcmp(hdr + 10, target_bssid, 6) != 0) return;
    if (pkt->rx_ctrl.cur_bb_format == RX_BB_FORMAT_11B) {
        atomic_fetch_add_explicit(&target_11b_count, 1, memory_order_relaxed);
    } else {
        atomic_fetch_add_explicit(&target_other_count, 1, memory_order_relaxed);
    }
}

static void stop_ping(void)
{
    if (!ping_handle) return;
    esp_ping_stop(ping_handle);
    esp_ping_delete_session(ping_handle);
    ping_handle = NULL;
}

static bool start_ping(uint32_t gw_ip, int if_index)
{
    stop_ping();
    if (!gw_ip || if_index <= 0) return false;
    esp_ping_config_t ping = ESP_PING_DEFAULT_CONFIG();
    ping.count = ESP_PING_COUNT_INFINITE;
    ping.interval_ms = 100;
    ping.timeout_ms = 100;
    ping.data_size = 32;
    ping.ttl = 1;
    ping.interface = (uint32_t)if_index;
    ip_addr_set_ip4_u32(&ping.target_addr, gw_ip);
    esp_ping_callbacks_t cbs = {0};
    return esp_ping_new_session(&ping, &cbs, &ping_handle) == ESP_OK &&
           esp_ping_start(ping_handle) == ESP_OK;
}

static bool enable_csi_hw(void)
{
    wifi_csi_config_t cfg = {0};
    cfg.enable = 1;
    cfg.acquire_csi_legacy = 1;
#if CONFIG_SOC_WIFI_MAC_VERSION_NUM == 3
    cfg.acquire_csi_force_lltf = 1;
    cfg.acquire_csi_ht20 = 1;
    cfg.acquire_csi_ht40 = 1;
    cfg.acquire_csi_vht = 1;
    cfg.acquire_csi_su = 1;
    cfg.acquire_csi_mu = 1;
    cfg.acquire_csi_dcm = 1;
    cfg.acquire_csi_beamformed = 1;
    cfg.acquire_csi_he_stbc_mode = 0;
#else
    cfg.acquire_csi_ht20 = 0;
    cfg.acquire_csi_ht40 = 0;
    cfg.acquire_csi_su = 0;
    cfg.acquire_csi_mu = 0;
    cfg.acquire_csi_dcm = 0;
    cfg.acquire_csi_beamformed = 0;
    cfg.acquire_csi_he_stbc = 0;
#endif
    cfg.val_scale_cfg = 0;
    cfg.dump_ack_en = 0;
    cfg.lltf_bit_mode = 0;

    return esp_wifi_set_csi_rx_cb(csi_rx_cb, NULL) == ESP_OK &&
           esp_wifi_set_csi_config(&cfg) == ESP_OK &&
           esp_wifi_set_csi(true) == ESP_OK;
}

static void release_hw(void)
{
    atomic_store_explicit(&csi_active, false, memory_order_release);
    stop_ping();
    esp_wifi_set_csi(false);
    esp_wifi_set_csi_rx_cb(NULL, NULL);
    if (ps_saved) {
        esp_wifi_set_ps(saved_ps);
        ps_saved = false;
    }
    if (sta_promisc || promisc_owned) {
        esp_wifi_set_promiscuous(false);
        esp_wifi_set_promiscuous_rx_cb(NULL);
        sta_promisc = false;
    }
    if (promisc_owned) {
        network_release_radio();
        promisc_owned = false;
    }
    if (queue) {
        free(queue);
        queue = NULL;
    }
    atomic_store(&write_idx, 0);
    atomic_store(&read_idx, 0);
}

void csi_stop(void)
{
    const bool was_active = atomic_load(&csi_active);
    release_hw();
    selftest_mode = false;
    if (was_active) {
        state_dirty = true;
        printf("C5 CSI stop\n");
    }
}

static void publish_snapshot(JSContext *js, JSValue board, int64_t now_us)
{
    const bool act = atomic_load(&csi_active);
    const uint32_t now_ms = (uint32_t)(now_us / 1000LL);
    uint32_t elapsed = act ? ((now_ms - session_started_ms) / 1000U) : last_elapsed_s;
    if (act) last_elapsed_s = elapsed;

    JSValue obj = JS_NewObject(js);
    snap_version++;
    JS_SetPropertyStr(js, obj, "version", JS_NewUint32(js, snap_version));
    JS_SetPropertyStr(js, obj, "active", JS_NewBool(js, act));
    JS_SetPropertyStr(js, obj, "mode", JS_NewString(js, selftest_mode ? "selftest" : "passive"));
    JS_SetPropertyStr(js, obj, "state", JS_NewInt32(js, has_session ? (int32_t)model.state : CSI_STATE_IDLE));
    JS_SetPropertyStr(js, obj, "score", JS_NewInt32(js, has_session ? model.motion_score : 0));
    JS_SetPropertyStr(js, obj, "amp", JS_NewInt32(js, has_session ? model.amp_score : 0));
    JS_SetPropertyStr(js, obj, "phase", JS_NewInt32(js, has_session ? model.phase_score : 0));
    JS_SetPropertyStr(js, obj, "corr", JS_NewInt32(js, has_session ? model.corr_score : 0));
    JS_SetPropertyStr(js, obj, "reliability", JS_NewInt32(js, has_session ? model.reliability : 0));
    JS_SetPropertyStr(js, obj, "rate", JS_NewInt32(js, has_session ? model.sps : 0));
    JS_SetPropertyStr(js, obj, "calPct", JS_NewInt32(js,
        has_session ? (act ? csi_model_cal_percent(&model, now_ms) : (model.calibrated ? 100 : 0)) : 0));
    JS_SetPropertyStr(js, obj, "elapsed", JS_NewUint32(js, elapsed));

    char bssid_str[18] = "";
    if (has_session) format_mac(target_bssid, bssid_str);
    JS_SetPropertyStr(js, obj, "targetSsid", JS_NewString(js, target_ssid));
    JS_SetPropertyStr(js, obj, "targetBssid", JS_NewString(js, bssid_str));
    JS_SetPropertyStr(js, obj, "channel", JS_NewInt32(js, target_channel));
    JS_SetPropertyStr(js, obj, "rawCsi", JS_NewUint32(js, (uint32_t)atomic_load(&raw_callbacks)));
    JS_SetPropertyStr(js, obj, "targetCsi", JS_NewUint32(js, (uint32_t)atomic_load(&target_callbacks)));
    JS_SetPropertyStr(js, obj, "legacy11b", JS_NewUint32(js, (uint32_t)atomic_load(&target_11b_count)));
    JS_SetPropertyStr(js, obj, "targetOther", JS_NewUint32(js, (uint32_t)atomic_load(&target_other_count)));
    JS_SetPropertyStr(js, obj, "done", JS_NewBool(js, last_done));
    JS_SetPropertyStr(js, obj, "error", last_err[0] ? JS_NewString(js, last_err) : JS_NULL);

    JSValue hist = JS_NewArray(js);
    if (has_session && model.history_count > 0) {
        const size_t n = model.history_count;
        const size_t start = (n == CSI_HISTORY_SIZE) ? model.history_head : 0;
        for (size_t i = 0; i < n; i++) {
            uint8_t v = model.history[(start + i) % CSI_HISTORY_SIZE];
            JS_SetPropertyUint32(js, hist, (uint32_t)i,
                                 v == 255 ? JS_NULL : JS_NewInt32(js, v));
        }
    }
    JS_SetPropertyStr(js, obj, "history", hist);
    JS_SetPropertyStr(js, board, "csi", obj);
}

static void reset_counters(uint32_t now_ms)
{
    atomic_store(&write_idx, 0);
    atomic_store(&read_idx, 0);
    atomic_store(&raw_callbacks, 0);
    atomic_store(&target_callbacks, 0);
    atomic_store(&accepted_count, 0);
    atomic_store(&dropped_count, 0);
    atomic_store(&target_11b_count, 0);
    atomic_store(&target_other_count, 0);
    session_started_ms = now_ms;
    last_elapsed_s = 0;
    last_done = false;
    last_err[0] = 0;
    csi_model_reset(&model, now_ms, CSI_CAL_MS);
}

static void start_session(JSContext *js, JSValue board, int32_t cmd, int64_t now_us)
{
    csi_stop();
    ble_stop();
    capture_stop();
    detect_stop();
    zigbee_stop();

    char req_target[32] = "";
    char req_ssid[33] = "";
    int32_t req_ch = 0;

    JSValue tv = JS_GetPropertyStr(js, board, "csiTarget");
    const char *ts = JS_ToCString(js, tv);
    if (ts) snprintf(req_target, sizeof(req_target), "%s", ts);
    JS_FreeCString(js, ts);
    JS_FreeValue(js, tv);

    JSValue sv = JS_GetPropertyStr(js, board, "csiSsid");
    const char *ss = JS_ToCString(js, sv);
    if (ss) snprintf(req_ssid, sizeof(req_ssid), "%s", ss);
    JS_FreeCString(js, ss);
    JS_FreeValue(js, sv);

    JSValue cv = JS_GetPropertyStr(js, board, "csiChannel");
    if (JS_IsNumber(cv)) JS_ToInt32(js, &req_ch, cv);
    JS_FreeValue(js, cv);

    uint8_t sta_bssid[6] = {0};
    char sta_ssid[33] = {0};
    uint8_t sta_ch = 0;
    uint32_t gw_ip = 0;
    int if_index = 0;
    const bool sta_online = network_get_active_ap(sta_bssid, sta_ssid, &sta_ch, &gw_ip, &if_index);

    const bool want_selftest = (cmd == CSI_CMD_SELFTEST);
    if (want_selftest) {
        if (!sta_online) {
            snprintf(last_err, sizeof(last_err), "net");
            state_dirty = true;
            return;
        }
        if (!gw_ip || if_index <= 0) {
            snprintf(last_err, sizeof(last_err), "gw");
            state_dirty = true;
            return;
        }
    }

    uint8_t parsed_bssid[6] = {0};
    const bool has_req_bssid = parse_mac(req_target, parsed_bssid);
    const bool use_sta = want_selftest ||
        (sta_online && (!has_req_bssid || memcmp(parsed_bssid, sta_bssid, 6) == 0));

    if (use_sta) {
        memcpy(target_bssid, sta_bssid, 6);
        snprintf(target_ssid, sizeof(target_ssid), "%s", sta_ssid);
        target_channel = sta_ch ? sta_ch : 1;
    } else {
        if (!has_req_bssid || req_ch < 1 || req_ch > 177) {
            snprintf(last_err, sizeof(last_err), "target");
            state_dirty = true;
            return;
        }
        memcpy(target_bssid, parsed_bssid, 6);
        snprintf(target_ssid, sizeof(target_ssid), "%s", req_ssid);
        target_channel = (uint8_t)req_ch;
    }

    queue = heap_caps_malloc(sizeof(csi_sample_t) * CSI_QUEUE_SIZE, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (!queue) queue = malloc(sizeof(csi_sample_t) * CSI_QUEUE_SIZE);
    if (!queue) {
        snprintf(last_err, sizeof(last_err), "mem");
        state_dirty = true;
        return;
    }
    memset(queue, 0, sizeof(csi_sample_t) * CSI_QUEUE_SIZE);

    const uint32_t now_ms = (uint32_t)(now_us / 1000LL);
    reset_counters(now_ms);
    selftest_mode = want_selftest;

    bool ok = false;
    if (use_sta) {
        if (esp_wifi_get_ps(&saved_ps) == ESP_OK) ps_saved = true;
        (void)esp_wifi_set_ps(WIFI_PS_NONE);
        wifi_promiscuous_filter_t filter = {
            .filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT | WIFI_PROMIS_FILTER_MASK_DATA |
                           WIFI_PROMIS_FILTER_MASK_DATA_MPDU | WIFI_PROMIS_FILTER_MASK_DATA_AMPDU
        };
        if (esp_wifi_set_promiscuous_filter(&filter) == ESP_OK &&
            esp_wifi_set_promiscuous_rx_cb(promisc_count_cb) == ESP_OK &&
            esp_wifi_set_promiscuous(true) == ESP_OK) {
            sta_promisc = true;
        }
        ok = enable_csi_hw();
        if (ok && want_selftest) ok = start_ping(gw_ip, if_index);
    } else {
        scanner_stop();
        if (network_acquire_radio()) {
            promisc_owned = true;
            wifi_promiscuous_filter_t filter = {
                .filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT | WIFI_PROMIS_FILTER_MASK_DATA |
                               WIFI_PROMIS_FILTER_MASK_DATA_MPDU | WIFI_PROMIS_FILTER_MASK_DATA_AMPDU
            };
            ok = esp_wifi_set_promiscuous_filter(&filter) == ESP_OK &&
                 esp_wifi_set_promiscuous_rx_cb(promisc_count_cb) == ESP_OK &&
                 esp_wifi_set_promiscuous(true) == ESP_OK &&
                 esp_wifi_set_channel(target_channel, WIFI_SECOND_CHAN_NONE) == ESP_OK &&
                 enable_csi_hw();
        }
    }

    if (!ok) {
        release_hw();
        selftest_mode = false;
        snprintf(last_err, sizeof(last_err), "start");
        state_dirty = true;
        return;
    }

    has_session = true;
    atomic_store_explicit(&csi_active, true, memory_order_release);
    last_pub_us = now_us;
    last_log_us = now_us;
    state_dirty = true;
    printf("C5 CSI start mode=%s sta=%d ch=%u ssid=\"%s\"\n",
           selftest_mode ? "selftest" : "passive", (int)use_sta,
           (unsigned)target_channel, target_ssid);
}

void csi_update(JSContext *js, JSValue board, bool ui_busy)
{
    const int64_t now_us = esp_timer_get_time();
    const uint32_t now_ms = (uint32_t)(now_us / 1000LL);

    JSValue cmd_val = JS_GetPropertyStr(js, board, "csiCmd");
    int32_t cmd = 0;
    if (JS_IsNumber(cmd_val)) JS_ToInt32(js, &cmd, cmd_val);
    JS_FreeValue(js, cmd_val);
    if (cmd) JS_SetPropertyStr(js, board, "csiCmd", JS_NewInt32(js, 0));

    if (cmd == CSI_CMD_STOP) {
        csi_stop();
    ble_stop();
    } else if (cmd == CSI_CMD_RECAL) {
        if (atomic_load(&csi_active)) {
            reset_counters(now_ms);
            if (selftest_mode) {
                uint8_t b[6];
                char s[33];
                uint8_t ch;
                uint32_t gw = 0;
                int idx = 0;
                if (network_get_active_ap(b, s, &ch, &gw, &idx)) start_ping(gw, idx);
            }
            state_dirty = true;
            printf("C5 CSI recalibrate\n");
        }
    } else if (cmd == CSI_CMD_PASSIVE || cmd == CSI_CMD_SELFTEST) {
        start_session(js, board, cmd, now_us);
    }

    if (atomic_load(&csi_active)) {
        while (atomic_load_explicit(&read_idx, memory_order_relaxed) !=
               atomic_load_explicit(&write_idx, memory_order_acquire)) {
            const unsigned ri = atomic_load_explicit(&read_idx, memory_order_relaxed);
            const csi_sample_t *s = &queue[ri];
            csi_model_add_sample(&model, s->iq, s->length, s->rssi,
                                 s->timestamp_ms, s->first_word_invalid);
            atomic_store_explicit(&read_idx, (ri + 1U) % CSI_QUEUE_SIZE, memory_order_release);
        }

        csi_model_tick(&model, now_ms,
                       (uint32_t)atomic_load(&accepted_count),
                       (uint32_t)atomic_load(&dropped_count));

        if (selftest_mode && !network_is_online()) {
            csi_stop();
    ble_stop();
            snprintf(last_err, sizeof(last_err), "net");
            state_dirty = true;
            printf("C5 CSI self-test failed: net\n");
        }

        if (atomic_load(&csi_active) && now_us - last_log_us >= 5000000LL) {
            last_log_us = now_us;
            printf("C5 CSI state=%d score=%u rel=%u rate=%u raw=%lu tgt=%lu 11b=%lu\n",
                   (int)model.state, (unsigned)model.motion_score,
                   (unsigned)model.reliability, (unsigned)model.sps,
                   (unsigned long)atomic_load(&raw_callbacks),
                   (unsigned long)atomic_load(&target_callbacks),
                   (unsigned long)atomic_load(&target_11b_count));
        }

        if (!ui_busy && (state_dirty || (now_us - last_pub_us >= 1000000LL))) {
            last_pub_us = now_us;
            state_dirty = false;
            publish_snapshot(js, board, now_us);
        }
    } else if (state_dirty) {
        last_pub_us = now_us;
        state_dirty = false;
        publish_snapshot(js, board, now_us);
    }
}
