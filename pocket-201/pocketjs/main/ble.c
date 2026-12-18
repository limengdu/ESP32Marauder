#include "ble.h"
#include "ble_adv.h"
#include "capture.h"
#include "csi.h"
#include "detect.h"
#include "detect_core.h"
#include "scanner.h"
#include "storage.h"
#include "zigbee.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/portmacro.h"
#include "host/ble_gap.h"
#include "host/ble_hs.h"
#include "host/util/util.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>

enum {
    BLE_CMD_NONE = 0,
    BLE_CMD_SCAN = 1,
    BLE_CMD_STOP = 2,
    BLE_CMD_CLEAR = 3,
    BLE_CMD_TRACK = 4,
    BLE_CMD_TOGGLE_SELECT = 5,
    BLE_CMD_SENTINEL = 6,
};

enum {
    BLE_MODE_IDLE = 0,
    BLE_MODE_SCAN = 1,
    BLE_MODE_TRACK = 4,
    BLE_MODE_SENTINEL = 6,
    BLE_MAX_TRACKERS = 16,
    BLE_TRACKER_WIN_S = 15,
};

typedef struct {
    uint8_t addr[6];
    uint8_t addr_type;
    int8_t rssi;
    uint8_t tag;
    uint8_t selected;
    uint16_t mfg_id;
    uint16_t svc_uuid;
    uint16_t frames;
    char name[32];
} ble_dev_t;

typedef struct {
    uint8_t addr[6];
    uint32_t first_s;
    uint32_t last_s;
    uint32_t win_last_s;
    uint16_t sightings;
    uint8_t windows;
    int8_t rssi;
    int8_t max_rssi;
    uint8_t follower;
    uint8_t notified;
    uint16_t mfg_id;
    char name[32];
} ble_tracker_t;

static portMUX_TYPE ble_mux = portMUX_INITIALIZER_UNLOCKED;
static ble_dev_t devs[STORAGE_MAX_BLE];
static ble_dev_t snap_devs[STORAGE_MAX_BLE];
static ble_tracker_t *trackers;
static ble_tracker_t *snap_trackers;
static uint8_t tracker_count;
static uint8_t dev_count;

static bool nimble_inited;
static atomic_bool nimble_synced;
static atomic_bool reset_seen;
static bool pending_start;
static volatile bool ble_active;
static volatile uint8_t ble_mode = BLE_MODE_IDLE;
static volatile bool scan_finished;
static bool need_save;

static uint8_t target_addr[6];
static int8_t target_rssi = -127;
static bool target_rssi_valid;
static uint32_t target_frames;

static uint16_t run_duration_s = 15;
static uint16_t active_duration_s = 15;
static bool scan_active_mode = true;
static uint8_t req_mode = BLE_MODE_IDLE;
static int64_t start_us;
static int64_t end_us;
static int64_t last_pub_us;
static int64_t pending_start_us;
static uint32_t snap_version;
static uint32_t scan_rx_frames;
static uint8_t own_addr_type;
static char last_err[16];
static volatile uint16_t diag_scan_dur;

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
    return true;
}

static const char *tag_key(uint8_t tag)
{
    switch (tag) {
    case BLE_TAG_AIRTAG: return "airtag";
    case BLE_TAG_FLIPPER: return "flipper";
    case BLE_TAG_SKIMMER: return "skimmer";
    case BLE_TAG_AUDIO: return "audio";
    default: return "";
    }
}

static uint8_t tag_priority(uint8_t tag)
{
    switch (tag) {
    case BLE_TAG_SKIMMER: return 4;
    case BLE_TAG_FLIPPER: return 3;
    case BLE_TAG_AIRTAG: return 2;
    case BLE_TAG_AUDIO: return 1;
    default: return 0;
    }
}

static int find_dev_locked(const uint8_t mac[6])
{
    for (int i = 0; i < dev_count; i++) {
        if (memcmp(devs[i].addr, mac, 6) == 0) return i;
    }
    return -1;
}

static void upsert_dev_locked(const uint8_t mac[6], uint8_t addr_type, int8_t rssi, const ble_adv_info_t *adv)
{
    int idx = find_dev_locked(mac);
    if (idx < 0) {
        if (dev_count < STORAGE_MAX_BLE) {
            idx = dev_count++;
        } else {
            int weak = -1;
            int8_t worst = 127;
            for (int i = 0; i < dev_count; i++) {
                if (!devs[i].selected && devs[i].tag == BLE_TAG_NONE && devs[i].rssi < worst) {
                    worst = devs[i].rssi;
                    weak = i;
                }
            }
            if (weak < 0) {
                for (int i = 0; i < dev_count; i++) {
                    if (!devs[i].selected && devs[i].rssi < worst) {
                        worst = devs[i].rssi;
                        weak = i;
                    }
                }
            }
            if (weak < 0 || (rssi <= worst && adv->tag == BLE_TAG_NONE)) return;
            idx = weak;
        }
        memset(&devs[idx], 0, sizeof(devs[idx]));
        memcpy(devs[idx].addr, mac, 6);
        devs[idx].addr_type = addr_type & 0x03;
    }

    ble_dev_t *d = &devs[idx];
    d->rssi = rssi;
    if (d->frames < UINT16_MAX) d->frames++;
    if (adv->has_name) {
        memcpy(d->name, adv->name, sizeof(d->name));
    }
    if (adv->has_mfg && !d->mfg_id) d->mfg_id = adv->mfg_id;
    if (adv->has_svc && !d->svc_uuid) d->svc_uuid = adv->svc_uuid;
    if (tag_priority(adv->tag) > tag_priority(d->tag)) d->tag = adv->tag;
}

static void upsert_tracker_locked(const uint8_t mac[6], int8_t rssi, const ble_adv_info_t *adv, uint32_t now_s)
{
    if (!trackers || adv->tag != BLE_TAG_AIRTAG) return;
    int idx = -1;
    for (int i = 0; i < tracker_count; i++) {
        if (memcmp(trackers[i].addr, mac, 6) == 0) {
            idx = i;
            break;
        }
    }
    if (idx < 0) {
        if (tracker_count < BLE_MAX_TRACKERS) {
            idx = tracker_count++;
        } else {
            int oldest = 0;
            for (int i = 1; i < BLE_MAX_TRACKERS; i++) {
                if (!trackers[i].follower && trackers[i].last_s < trackers[oldest].last_s) oldest = i;
            }
            idx = oldest;
        }
        memset(&trackers[idx], 0, sizeof(trackers[idx]));
        memcpy(trackers[idx].addr, mac, 6);
        trackers[idx].first_s = now_s;
        trackers[idx].last_s = now_s;
        trackers[idx].win_last_s = now_s;
        trackers[idx].windows = 1;
        trackers[idx].rssi = rssi;
        trackers[idx].max_rssi = rssi;
    }
    ble_tracker_t *t = &trackers[idx];
    t->rssi = rssi;
    if (rssi > t->max_rssi) t->max_rssi = rssi;
    t->last_s = now_s;
    if (t->sightings < UINT16_MAX) t->sightings++;
    if (now_s >= t->win_last_s + BLE_TRACKER_WIN_S) {
        t->win_last_s = now_s;
        if (t->windows < UINT8_MAX) t->windows++;
    }
    if (adv->has_mfg && !t->mfg_id) t->mfg_id = adv->mfg_id;
    if (adv->has_name) snprintf(t->name, sizeof(t->name), "%s", adv->name);
    if (t->windows >= 3 && (now_s - t->first_s) >= 30u && t->max_rssi >= -82) {
        t->follower = 1;
    }
}

static int ble_gap_cb(struct ble_gap_event *event, void *arg)
{
    (void)arg;
    if (event->type == BLE_GAP_EVENT_DISC) {
        const struct ble_gap_disc_desc *d = &event->disc;
        uint8_t mac[6];
        for (int i = 0; i < 6; i++) mac[i] = d->addr.val[5 - i];

        ble_adv_info_t adv;
        ble_adv_parse(d->data, d->length_data, &adv);

        portENTER_CRITICAL(&ble_mux);
        if (ble_active) {
            if (ble_mode == BLE_MODE_TRACK) {
                if (memcmp(mac, target_addr, 6) == 0) {
                    target_rssi = d->rssi;
                    target_rssi_valid = true;
                    target_frames++;
                    int idx = find_dev_locked(mac);
                    if (idx >= 0) {
                        devs[idx].rssi = d->rssi;
                        if (devs[idx].frames < UINT16_MAX) devs[idx].frames++;
                        if (adv.has_name && !devs[idx].name[0]) memcpy(devs[idx].name, adv.name, sizeof(devs[idx].name));
                    }
                }
            } else if (ble_mode == BLE_MODE_SCAN || ble_mode == BLE_MODE_SENTINEL) {
                if (scan_rx_frames < UINT32_MAX) scan_rx_frames++;
                upsert_dev_locked(mac, d->addr.type, d->rssi, &adv);
                if (ble_mode == BLE_MODE_SENTINEL) {
                    const uint32_t now_s = (uint32_t)(esp_timer_get_time() / 1000000LL);
                    upsert_tracker_locked(mac, d->rssi, &adv, now_s);
                }
            }
        }
        portEXIT_CRITICAL(&ble_mux);
        return 0;
    }

    if (event->type == BLE_GAP_EVENT_DISC_COMPLETE) {
        portENTER_CRITICAL(&ble_mux);
        if (ble_active && ble_mode == BLE_MODE_SCAN) need_save = true;
        ble_active = false;
        ble_mode = BLE_MODE_IDLE;
        scan_finished = true;
        portEXIT_CRITICAL(&ble_mux);
        return 0;
    }

    return 0;
}

static void on_reset(int reason)
{
    printf("C5 BLE reset reason=%d\n", reason);
    atomic_store(&nimble_synced, false);
    atomic_store(&reset_seen, true);
}

static void on_sync(void)
{
    int arc = ble_hs_util_ensure_addr(0);
    int irc = ble_hs_id_infer_auto(0, &own_addr_type);
    if (irc != 0) own_addr_type = BLE_OWN_ADDR_PUBLIC;
    printf("C5 BLE sync addr_rc=%d infer_rc=%d type=%u\n",
           arc, irc, (unsigned)own_addr_type);
    atomic_store(&nimble_synced, true);
}

static void ble_host_task(void *param)
{
    (void)param;
    nimble_port_run();
    nimble_port_freertos_deinit();
}

static bool ensure_nimble_started(void)
{
    if (nimble_inited) return true;
    esp_err_t rc = nimble_port_init();
    if (rc != ESP_OK) {
        printf("C5 BLE init err=%d\n", (int)rc);
        return false;
    }
    ble_hs_cfg.reset_cb = on_reset;
    ble_hs_cfg.sync_cb = on_sync;
    nimble_port_freertos_init(ble_host_task);
    nimble_inited = true;
    return true;
}

static bool begin_gap_disc(int64_t now_us)
{
    struct ble_gap_disc_params params = {
        .itvl = 0x50,
        .window = 0x30,
        .filter_policy = 0,
        .limited = 0,
        .passive = (scan_active_mode && req_mode != BLE_MODE_SENTINEL) ? 0 : 1,
        .filter_duplicates = 0,
    };
    const int32_t dur_ms = BLE_HS_FOREVER;
    if (ble_gap_disc_active()) (void)ble_gap_disc_cancel();

    portENTER_CRITICAL(&ble_mux);
    ble_mode = req_mode;
    ble_active = true;
    scan_rx_frames = 0;
    last_err[0] = 0;
    if (req_mode == BLE_MODE_TRACK) {
        target_rssi = -127;
        target_rssi_valid = false;
        target_frames = 0;
    } else if (req_mode == BLE_MODE_SENTINEL) {
        tracker_count = 0;
    }
    portEXIT_CRITICAL(&ble_mux);

    int rc = ble_gap_disc(own_addr_type, dur_ms, &params, ble_gap_cb, NULL);
    if (rc != 0 && !params.passive) {
        params.passive = 1;
        rc = ble_gap_disc(own_addr_type, dur_ms, &params, ble_gap_cb, NULL);
    }
    if (rc != 0) {
        portENTER_CRITICAL(&ble_mux);
        ble_active = false;
        ble_mode = BLE_MODE_IDLE;
        portEXIT_CRITICAL(&ble_mux);
        snprintf(last_err, sizeof(last_err), "disc:%d", rc);
        printf("C5 BLE disc err=%d\n", rc);
        return false;
    }

    start_us = now_us;
    end_us = (req_mode == BLE_MODE_TRACK || req_mode == BLE_MODE_SENTINEL) ? 0 : now_us + (int64_t)active_duration_s * 1000000LL;
    last_pub_us = now_us;
    printf("C5 BLE start mode=%u dur=%us active=%d type=%u\n",
           (unsigned)req_mode, (unsigned)active_duration_s, (int)(params.passive == 0), (unsigned)own_addr_type);
    return true;
}

static void save_ble_nvs(void)
{
    saved_ble_t buf[STORAGE_MAX_BLE];
    uint8_t n = 0;
    portENTER_CRITICAL(&ble_mux);
    n = dev_count;
    for (uint8_t i = 0; i < n; i++) {
        memcpy(buf[i].addr, devs[i].addr, 6);
        buf[i].addr_type = (uint8_t)((devs[i].addr_type & 0x03U) |
                                     ((devs[i].tag & 0x07U) << 2) |
                                     (devs[i].selected ? 0x80U : 0U));
        buf[i].rssi = devs[i].rssi;
        memcpy(buf[i].name, devs[i].name, sizeof(buf[i].name));
        buf[i].name[sizeof(buf[i].name) - 1] = 0;
    }
    portEXIT_CRITICAL(&ble_mux);
    (void)storage_save_ble(buf, n);
}

static void publish_snapshot(JSContext *js, JSValue board, int64_t now_us, bool include_devs)
{
    bool act;
    uint8_t m;
    uint8_t n;
    int8_t trssi;
    bool tvalid;
    uint32_t tframes;
    uint8_t alerts = 0;
    uint8_t tcount = 0;
    uint8_t followers = 0;

    portENTER_CRITICAL(&ble_mux);
    act = ble_active;
    m = ble_mode;
    n = dev_count;
    trssi = target_rssi;
    tvalid = target_rssi_valid;
    tframes = target_frames;
    tcount = tracker_count;
    for (uint8_t i = 0; i < n; i++) {
        if (devs[i].tag == BLE_TAG_AIRTAG || devs[i].tag == BLE_TAG_FLIPPER || devs[i].tag == BLE_TAG_SKIMMER) {
            alerts++;
        }
    }
    if (trackers && snap_trackers && tcount > 0) {
        memcpy(snap_trackers, trackers, tcount * sizeof(ble_tracker_t));
        for (uint8_t i = 0; i < tcount; i++) {
            if (trackers[i].follower) followers++;
        }
    }
    if (include_devs && n > 0) memcpy(snap_devs, devs, n * sizeof(ble_dev_t));
    portEXIT_CRITICAL(&ble_mux);

    uint32_t elapsed = act ? (uint32_t)((now_us - start_us) / 1000000LL) : 0;
    if (act && m == BLE_MODE_SCAN && elapsed > active_duration_s) elapsed = active_duration_s;
    double progress = 0.0;
    if (act && m == BLE_MODE_SCAN && active_duration_s > 0) {
        progress = (double)(now_us - start_us) / ((double)active_duration_s * 1000000.0);
        if (progress < 0.0) progress = 0.0;
        if (progress > 1.0) progress = 1.0;
    }

    JSValue snap = JS_NewObject(js);
    snap_version++;
    JS_SetPropertyStr(js, snap, "version", JS_NewUint32(js, snap_version));
    JS_SetPropertyStr(js, snap, "active", JS_NewBool(js, act));
    JS_SetPropertyStr(js, snap, "mode", JS_NewInt32(js, m));
    JS_SetPropertyStr(js, snap, "elapsed", JS_NewUint32(js, elapsed));
    JS_SetPropertyStr(js, snap, "duration", JS_NewUint32(js, active_duration_s));
    JS_SetPropertyStr(js, snap, "progress", JS_NewFloat64(js, progress));
    JS_SetPropertyStr(js, snap, "count", JS_NewInt32(js, n));
    JS_SetPropertyStr(js, snap, "alertCount", JS_NewInt32(js, alerts));
    JS_SetPropertyStr(js, snap, "targetRssi", tvalid ? JS_NewInt32(js, trssi) : JS_NULL);
    JS_SetPropertyStr(js, snap, "targetFrames", JS_NewUint32(js, tframes));
    JS_SetPropertyStr(js, snap, "error", JS_NewString(js, last_err));
    JS_SetPropertyStr(js, snap, "sentinelActive", JS_NewBool(js, act && m == BLE_MODE_SENTINEL));
    JS_SetPropertyStr(js, snap, "sentinelSec", JS_NewUint32(js, (act && m == BLE_MODE_SENTINEL) ? (uint32_t)((now_us - start_us) / 1000000LL) : 0u));
    JS_SetPropertyStr(js, snap, "followerCount", JS_NewInt32(js, followers));

    JSValue tr_arr = JS_NewArray(js);
    if (snap_trackers) {
        for (uint8_t i = 0; i < tcount; i++) {
            const ble_tracker_t *tr = &snap_trackers[i];
            char mac[18];
            format_mac(tr->addr, mac);
            JSValue to = JS_NewObject(js);
            JS_SetPropertyStr(js, to, "addr", JS_NewString(js, mac));
            JS_SetPropertyStr(js, to, "name", JS_NewString(js, tr->name[0] ? tr->name : ble_vendor_name(tr->mfg_id)));
            JS_SetPropertyStr(js, to, "rssi", JS_NewInt32(js, tr->rssi));
            JS_SetPropertyStr(js, to, "maxRssi", JS_NewInt32(js, tr->max_rssi));
            JS_SetPropertyStr(js, to, "windows", JS_NewInt32(js, tr->windows));
            JS_SetPropertyStr(js, to, "sightings", JS_NewUint32(js, tr->sightings));
            JS_SetPropertyStr(js, to, "span", JS_NewUint32(js, tr->last_s >= tr->first_s ? tr->last_s - tr->first_s : 0u));
            JS_SetPropertyStr(js, to, "follower", JS_NewBool(js, tr->follower != 0));
            JS_SetPropertyUint32(js, tr_arr, i, to);
        }
    }
    JS_SetPropertyStr(js, snap, "trackers", tr_arr);

    if (include_devs) {
        JSValue arr = JS_NewArray(js);
        for (uint8_t i = 0; i < n; i++) {
            const ble_dev_t *d = &snap_devs[i];
            char mac[18];
            format_mac(d->addr, mac);
            const char *vendor = ble_vendor_name(d->mfg_id);
            JSValue obj = JS_NewObject(js);
            JS_SetPropertyStr(js, obj, "addr", JS_NewString(js, mac));
            JS_SetPropertyStr(js, obj, "addrType", JS_NewInt32(js, d->addr_type));
            JS_SetPropertyStr(js, obj, "name", JS_NewString(js, d->name));
            JS_SetPropertyStr(js, obj, "rssi", JS_NewInt32(js, d->rssi));
            JS_SetPropertyStr(js, obj, "tag", JS_NewString(js, tag_key(d->tag)));
            JS_SetPropertyStr(js, obj, "vendor", JS_NewString(js, vendor));
            JS_SetPropertyStr(js, obj, "mfgId", JS_NewInt32(js, d->mfg_id));
            JS_SetPropertyStr(js, obj, "svcUuid", JS_NewInt32(js, d->svc_uuid));
            JS_SetPropertyStr(js, obj, "selected", JS_NewBool(js, d->selected != 0));
            JS_SetPropertyStr(js, obj, "frames", JS_NewInt32(js, d->frames));
            JS_SetPropertyUint32(js, arr, i, obj);
        }
        JS_SetPropertyStr(js, snap, "devices", arr);
    }

    JS_SetPropertyStr(js, board, "ble", snap);
}

void ble_init(void)
{
    if (!trackers) {
        trackers = heap_caps_calloc(BLE_MAX_TRACKERS, sizeof(ble_tracker_t), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    }
    if (!snap_trackers) {
        snap_trackers = heap_caps_calloc(BLE_MAX_TRACKERS, sizeof(ble_tracker_t), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    }
    saved_ble_t s_devs[STORAGE_MAX_BLE];
    size_t n = storage_load_ble(s_devs, STORAGE_MAX_BLE);
    portENTER_CRITICAL(&ble_mux);
    dev_count = (uint8_t)n;
    for (size_t i = 0; i < n; i++) {
        memset(&devs[i], 0, sizeof(devs[i]));
        memcpy(devs[i].addr, s_devs[i].addr, 6);
        devs[i].addr_type = s_devs[i].addr_type & 0x03U;
        devs[i].tag = (uint8_t)((s_devs[i].addr_type >> 2) & 0x07U);
        devs[i].selected = (s_devs[i].addr_type & 0x80U) ? 1 : 0;
        devs[i].rssi = s_devs[i].rssi;
        memcpy(devs[i].name, s_devs[i].name, sizeof(devs[i].name));
        devs[i].name[sizeof(devs[i].name) - 1] = 0;
    }
    portEXIT_CRITICAL(&ble_mux);
    printf("C5 NVS ble=%u\n", (unsigned)n);
}

void ble_start(void)
{
    (void)ensure_nimble_started();
}

void ble_trigger_diag_scan(uint16_t seconds)
{
    diag_scan_dur = seconds ? seconds : 5;
}

void ble_publish_initial(JSContext *js, JSValue board)
{
    active_duration_s = run_duration_s;
    if (dev_count > 0) {
        publish_snapshot(js, board, esp_timer_get_time(), true);
    }
}

void ble_stop(void)
{
    pending_start = false;
    bool was_active;
    uint8_t prev_mode;
    portENTER_CRITICAL(&ble_mux);
    was_active = ble_active;
    prev_mode = ble_mode;
    ble_active = false;
    ble_mode = BLE_MODE_IDLE;
    if (was_active) {
        if (prev_mode == BLE_MODE_SCAN) need_save = true;
        scan_finished = true;
    }
    portEXIT_CRITICAL(&ble_mux);

    if (nimble_inited && ble_gap_disc_active()) {
        (void)ble_gap_disc_cancel();
    }
    if (was_active) printf("C5 BLE stop\n");
}

void ble_update(JSContext *js, JSValue board, bool ui_busy)
{
    const int64_t now_us = esp_timer_get_time();

    JSValue dv = JS_GetPropertyStr(js, board, "bleDuration");
    int32_t dur = 15;
    if (JS_IsNumber(dv)) JS_ToInt32(js, &dur, dv);
    JS_FreeValue(js, dv);
    if (dur < 10) dur = 10;
    if (dur > 300) dur = 300;
    run_duration_s = (uint16_t)dur;

    JSValue av = JS_GetPropertyStr(js, board, "bleActive");
    int32_t act_scan = 1;
    if (JS_IsNumber(av)) JS_ToInt32(js, &act_scan, av);
    JS_FreeValue(js, av);
    scan_active_mode = (act_scan != 0);

    JSValue cv = JS_GetPropertyStr(js, board, "bleCmd");
    int32_t cmd = 0;
    if (JS_IsNumber(cv)) JS_ToInt32(js, &cmd, cv);
    JS_FreeValue(js, cv);
    if (cmd) JS_SetPropertyStr(js, board, "bleCmd", JS_NewInt32(js, 0));

    bool dirty = false;
    bool pub_devs = false;

    uint16_t diag = diag_scan_dur;
    if (diag > 0) {
        diag_scan_dur = 0;
        if (!cmd) {
            ble_stop();
            scanner_stop();
            csi_stop();
            capture_stop();
            detect_stop();
            zigbee_stop();
            last_err[0] = 0;
            active_duration_s = diag;
            req_mode = BLE_MODE_SCAN;
            if (!ensure_nimble_started()) {
                snprintf(last_err, sizeof(last_err), "init");
                dirty = true;
            } else if (atomic_load(&nimble_synced)) {
                (void)begin_gap_disc(now_us);
                dirty = true;
            } else {
                pending_start = true;
                pending_start_us = now_us;
            }
        }
    }

    if (cmd == BLE_CMD_STOP) {
        ble_stop();
        last_err[0] = 0;
        dirty = true;
        pub_devs = true;
    } else if (cmd == BLE_CMD_CLEAR) {
        ble_stop();
        portENTER_CRITICAL(&ble_mux);
        dev_count = 0;
        scan_finished = false;
        need_save = false;
        portEXIT_CRITICAL(&ble_mux);
        storage_clear_ble();
        dirty = true;
        pub_devs = true;
    } else if (cmd == BLE_CMD_TOGGLE_SELECT) {
        JSValue tv = JS_GetPropertyStr(js, board, "bleTarget");
        const char *str = JS_ToCString(js, tv);
        uint8_t mac[6];
        bool ok = parse_mac(str, mac);
        JS_FreeCString(js, str);
        JS_FreeValue(js, tv);
        if (ok) {
            portENTER_CRITICAL(&ble_mux);
            int idx = find_dev_locked(mac);
            if (idx >= 0) devs[idx].selected ^= 1;
            else ok = false;
            portEXIT_CRITICAL(&ble_mux);
            if (ok) {
                save_ble_nvs();
                dirty = true;
                pub_devs = true;
            }
        }
    } else if (cmd == BLE_CMD_SCAN || cmd == BLE_CMD_TRACK || cmd == BLE_CMD_SENTINEL) {
        bool valid = true;
        if (cmd == BLE_CMD_TRACK) {
            JSValue tv = JS_GetPropertyStr(js, board, "bleTarget");
            const char *str = JS_ToCString(js, tv);
            valid = parse_mac(str, target_addr);
            JS_FreeCString(js, str);
            JS_FreeValue(js, tv);
        }
        if (valid) {
            ble_stop();
            scanner_stop();
            csi_stop();
            capture_stop();
            detect_stop();
            zigbee_stop();
            last_err[0] = 0;
            active_duration_s = run_duration_s;
            req_mode = (cmd == BLE_CMD_TRACK) ? BLE_MODE_TRACK
                       : (cmd == BLE_CMD_SENTINEL) ? BLE_MODE_SENTINEL : BLE_MODE_SCAN;
            if (!ensure_nimble_started()) {
                snprintf(last_err, sizeof(last_err), "init");
                dirty = true;
            } else if (atomic_load(&nimble_synced)) {
                (void)begin_gap_disc(now_us);
                dirty = true;
            } else {
                pending_start = true;
                pending_start_us = now_us;
            }
        } else {
            snprintf(last_err, sizeof(last_err), "arg");
            dirty = true;
        }
    }

    if (pending_start) {
        if (atomic_load(&nimble_synced)) {
            pending_start = false;
            (void)begin_gap_disc(now_us);
            dirty = true;
        } else if (now_us - pending_start_us >= 3000000LL) {
            pending_start = false;
            snprintf(last_err, sizeof(last_err), "sync");
            printf("C5 BLE sync timeout\n");
            dirty = true;
        }
    }

    if (ble_active && ble_mode == BLE_MODE_SCAN && end_us > 0 && now_us >= end_us) {
        ble_stop();
    }

    if (scan_finished) {
        portENTER_CRITICAL(&ble_mux);
        bool do_save = need_save;
        uint32_t rx = scan_rx_frames;
        need_save = false;
        scan_finished = false;
        portEXIT_CRITICAL(&ble_mux);
        if (do_save) {
            save_ble_nvs();
            printf("C5 BLE done count=%u rx=%lu\n", (unsigned)dev_count, (unsigned long)rx);
        }
        dirty = true;
        pub_devs = true;
    }

    if (ble_active && ble_mode == BLE_MODE_SENTINEL && trackers) {
        uint8_t notify_mac[6];
        int8_t notify_rssi = -127;
        char notify_name[32] = "";
        bool should_notify = false;
        portENTER_CRITICAL(&ble_mux);
        for (int i = 0; i < tracker_count; i++) {
            if (trackers[i].follower && !trackers[i].notified) {
                trackers[i].notified = 1;
                memcpy(notify_mac, trackers[i].addr, 6);
                notify_rssi = trackers[i].rssi;
                snprintf(notify_name, sizeof(notify_name), "%s",
                         trackers[i].name[0] ? trackers[i].name : "Follower Tracker");
                should_notify = true;
                break;
            }
        }
        portEXIT_CRITICAL(&ble_mux);
        if (should_notify) {
            detect_record_external_alert(DETECT_TRACKER, notify_mac, notify_rssi, 0, notify_name);
        }
    }

    if (ble_active && !ui_busy && (now_us - last_pub_us >= 500000LL)) {
        last_pub_us = now_us;
        publish_snapshot(js, board, now_us, false);
        dirty = false;
    } else if (dirty) {
        last_pub_us = now_us;
        publish_snapshot(js, board, now_us, pub_devs);
    }
}

void ble_export_usb(void (*emit_line)(const char *line))
{
    if (!emit_line) return;
    portENTER_CRITICAL(&ble_mux);
    uint8_t n = dev_count;
    if (n > 0) memcpy(snap_devs, devs, n * sizeof(ble_dev_t));
    portEXIT_CRITICAL(&ble_mux);
    char line[224];
    for (uint8_t i = 0; i < n; i++) {
        const ble_dev_t *d = &snap_devs[i];
        char mac[18], safe_name[64];
        format_mac(d->addr, mac);
        size_t j = 0;
        for (size_t k = 0; d->name[k] && j + 2 < sizeof(safe_name); k++) {
            char c = d->name[k];
            if (c == '"' || c == '\\') safe_name[j++] = '\\';
            safe_name[j++] = ((unsigned char)c >= 0x20 && (unsigned char)c < 0x7f) ? c : ' ';
        }
        safe_name[j] = 0;
        snprintf(line, sizeof(line),
                 "C5SYNC BLE {\"addr\":\"%s\",\"name\":\"%s\",\"rssi\":%d,\"tag\":\"%s\",\"vendor\":\"%s\",\"frames\":%u}",
                 mac, safe_name, (int)d->rssi, tag_key(d->tag), ble_vendor_name(d->mfg_id), (unsigned)d->frames);
        emit_line(line);
    }
}
