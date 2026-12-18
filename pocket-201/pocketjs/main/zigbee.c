#include "zigbee.h"
#include "ble.h"
#include "capture.h"
#include "csi.h"
#include "detect.h"
#include "lan.h"
#include "network.h"
#include "scanner.h"
#include "esp_heap_caps.h"
#include "esp_ieee802154.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/portmacro.h"
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>

enum {
    ZB_CMD_NONE = 0,
    ZB_CMD_START = 1,
    ZB_CMD_STOP = 2,
    ZB_CMD_CLEAR = 3,
    ZB_CH_MIN = 11,
    ZB_CH_MAX = 26,
    ZB_CH_COUNT = 16,
    ZB_MAX_PANS = 24,
    ZB_DEFAULT_DUR_S = 14,
    ZB_ED_WINDOW_US = 20000,
    ZB_TX_TIMEOUT_US = 15000,
    ZB_RX_WINDOW_US = 220000,
};

typedef struct {
    int8_t ed_dbm;
    int8_t peak_ed;
    uint32_t frames;
    uint16_t beacons;
    uint8_t pan_count;
} zb_chan_t;

typedef struct {
    uint16_t pan_id;
    uint8_t ch;
    int8_t rssi;
    uint8_t lqi;
    uint16_t frames;
    uint16_t beacons;
    uint16_t src_short;
    uint8_t kind;
} zb_pan_t;

typedef struct {
    zb_chan_t chans[ZB_CH_COUNT];
    zb_pan_t pans[ZB_MAX_PANS];
    uint8_t pan_count;
    uint32_t total_frames;
} zb_state_t;

static portMUX_TYPE zb_mux = portMUX_INITIALIZER_UNLOCKED;
static zb_state_t *zb;
static zb_state_t *zb_snap;
static atomic_bool zb_active;
static atomic_bool ed_done_flag;
static atomic_int ed_last_power;
static atomic_bool tx_done_flag;
static atomic_uint tx_ok_cnt, tx_fail_cnt;

static bool radio_enabled;
static uint8_t cur_ch = ZB_CH_MIN;
static uint8_t phase; /* 0 = energy detect, 1 = beacon request TX, 2 = promiscuous RX */
static uint8_t beacon_seq;
static uint8_t beacon_req_frame[16];
static int64_t start_us, end_us, phase_until_us, last_pub_us, diag_stop_us;
static uint32_t snap_version;
static char last_err[16];

static inline uint16_t read_le16(const uint8_t *p)
{
    return (uint16_t)p[0] | ((uint16_t)p[1] << 8);
}

static const char *kind_str(uint8_t kind)
{
    switch (kind) {
    case 1: return "Zigbee";
    case 2: return "Thread";
    default: return "15.4";
    }
}

static void IRAM_ATTR upsert_pan_locked(uint16_t pan_id, uint8_t ch, int8_t rssi, uint8_t lqi,
                                        uint16_t src_short, bool is_beacon, uint8_t kind)
{
    if (!zb || ch < ZB_CH_MIN || ch > ZB_CH_MAX) return;
    int idx = -1;
    for (int i = 0; i < zb->pan_count; i++) {
        if (zb->pans[i].pan_id == pan_id && zb->pans[i].ch == ch) {
            idx = i;
            break;
        }
    }
    if (idx < 0) {
        if (zb->pan_count < ZB_MAX_PANS) {
            idx = zb->pan_count++;
            zb->chans[ch - ZB_CH_MIN].pan_count++;
        } else {
            int weak = 0;
            for (int i = 1; i < ZB_MAX_PANS; i++) {
                if (zb->pans[i].frames < zb->pans[weak].frames) weak = i;
            }
            idx = weak;
        }
        memset(&zb->pans[idx], 0, sizeof(zb->pans[idx]));
        zb->pans[idx].pan_id = pan_id;
        zb->pans[idx].ch = ch;
        zb->pans[idx].rssi = rssi;
    }
    zb_pan_t *p = &zb->pans[idx];
    if (rssi > p->rssi || p->frames == 0) p->rssi = rssi;
    p->lqi = lqi;
    if (p->frames < UINT16_MAX) p->frames++;
    if (is_beacon && p->beacons < UINT16_MAX) p->beacons++;
    if (src_short != 0xFFFFu && p->src_short == 0) p->src_short = src_short;
    if (kind > p->kind) p->kind = kind;
}

void IRAM_ATTR esp_ieee802154_energy_detect_done(int8_t power)
{
    if (!atomic_load_explicit(&zb_active, memory_order_acquire) || !zb) return;
    atomic_store_explicit(&ed_last_power, (int)power, memory_order_relaxed);
    atomic_store_explicit(&ed_done_flag, true, memory_order_release);
}

void IRAM_ATTR esp_ieee802154_transmit_done(const uint8_t *frame, const uint8_t *ack, esp_ieee802154_frame_info_t *ack_frame_info)
{
    (void)frame;
    (void)ack_frame_info;
    if (ack != NULL) {
        (void)esp_ieee802154_receive_handle_done(ack);
    }
    atomic_fetch_add_explicit(&tx_ok_cnt, 1u, memory_order_relaxed);
    atomic_store_explicit(&tx_done_flag, true, memory_order_release);
}

void IRAM_ATTR esp_ieee802154_transmit_failed(const uint8_t *frame, esp_ieee802154_tx_error_t error)
{
    (void)frame;
    (void)error;
    atomic_fetch_add_explicit(&tx_fail_cnt, 1u, memory_order_relaxed);
    atomic_store_explicit(&tx_done_flag, true, memory_order_release);
}

void IRAM_ATTR esp_ieee802154_receive_done(uint8_t *frame, esp_ieee802154_frame_info_t *frame_info)
{
    if (frame && frame_info && atomic_load_explicit(&zb_active, memory_order_acquire) && zb) {
        const uint8_t len = frame[0];
        if (len >= 5) {
            const uint8_t *mac = frame + 1;
            const size_t mac_len = len - 2; /* trailing 2 bytes replaced by RSSI/LQI */
            if (mac_len >= 3) {
                const uint16_t fcf = read_le16(mac);
                const uint8_t ftype = (uint8_t)(fcf & 0x07u);
                const bool pan_comp = (fcf & (1u << 6)) != 0;
                const uint8_t ver = (uint8_t)((fcf >> 12) & 0x03u);
                const uint8_t dmode = (uint8_t)((fcf >> 10) & 0x03u);
                const uint8_t smode = (uint8_t)((fcf >> 14) & 0x03u);
                size_t off = 3;
                uint16_t pan_id = 0xFFFFu;
                uint16_t src_short = 0xFFFFu;
                if (dmode == 2 && off + 4 <= mac_len) {
                    pan_id = read_le16(mac + off);
                    off += 4;
                } else if (dmode == 3 && off + 10 <= mac_len) {
                    pan_id = read_le16(mac + off);
                    off += 10;
                }
                if (smode == 2 && off + (pan_comp ? 2 : 4) <= mac_len) {
                    if (!pan_comp && pan_id == 0xFFFFu) pan_id = read_le16(mac + off);
                    src_short = read_le16(mac + off + (pan_comp ? 0 : 2));
                    off += pan_comp ? 2 : 4;
                } else if (smode == 3 && off + (pan_comp ? 8 : 10) <= mac_len) {
                    if (!pan_comp && pan_id == 0xFFFFu) pan_id = read_le16(mac + off);
                    off += pan_comp ? 8 : 10;
                }
                uint8_t kind = 0;
                const bool is_beacon = (ftype == 0);
                if (ver == 2) {
                    kind = 2; /* 802.15.4-2015 is predominantly Thread/Matter */
                } else if (is_beacon && off + 4 <= mac_len) {
                    off += 2; /* Superframe Spec */
                    const uint8_t gts = mac[off++];
                    const uint8_t gts_cnt = gts & 0x07u;
                    if (gts_cnt) off += 1u + (size_t)gts_cnt * 3u;
                    if (off < mac_len) {
                        const uint8_t pend = mac[off++];
                        off += (size_t)(pend & 0x07u) * 2u + (size_t)((pend >> 4) & 0x07u) * 8u;
                    }
                    if (off < mac_len) {
                        const uint8_t *bp = mac + off;
                        const size_t rem = mac_len - off;
                        if (bp[0] == 0x03u) kind = 2;
                        else if (bp[0] == 0x00u && rem >= 4) kind = 1;
                    }
                } else if (ftype == 1 || ftype == 3) {
                    kind = 1;
                }
                const uint8_t ch = (frame_info->channel >= ZB_CH_MIN && frame_info->channel <= ZB_CH_MAX)
                                       ? frame_info->channel
                                       : cur_ch;
                portENTER_CRITICAL_ISR(&zb_mux);
                zb_chan_t *c = &zb->chans[ch - ZB_CH_MIN];
                c->frames++;
                if (is_beacon && c->beacons < UINT16_MAX) c->beacons++;
                zb->total_frames++;
                if (pan_id != 0xFFFFu && pan_id != 0x0000u) {
                    upsert_pan_locked(pan_id, ch, frame_info->rssi, frame_info->lqi, src_short, is_beacon, kind);
                }
                portEXIT_CRITICAL_ISR(&zb_mux);
            }
        }
    }
    (void)esp_ieee802154_receive_handle_done(frame);
}

static void record_ed_sample(uint8_t ch, int8_t power)
{
    if (!zb || ch < ZB_CH_MIN || ch > ZB_CH_MAX) return;
    portENTER_CRITICAL(&zb_mux);
    zb_chan_t *c = &zb->chans[ch - ZB_CH_MIN];
    c->ed_dbm = power;
    if (c->peak_ed == -127 || power > c->peak_ed) c->peak_ed = power;
    portEXIT_CRITICAL(&zb_mux);
}

static void clear_results(void)
{
    if (!zb) return;
    portENTER_CRITICAL(&zb_mux);
    memset(zb, 0, sizeof(*zb));
    for (int i = 0; i < ZB_CH_COUNT; i++) {
        zb->chans[i].ed_dbm = -127;
        zb->chans[i].peak_ed = -127;
    }
    portEXIT_CRITICAL(&zb_mux);
    atomic_store_explicit(&tx_ok_cnt, 0u, memory_order_relaxed);
    atomic_store_explicit(&tx_fail_cnt, 0u, memory_order_relaxed);
    atomic_store_explicit(&tx_done_flag, false, memory_order_relaxed);
}

static void send_beacon_request(void)
{
    /* PSDU length = 8 MAC bytes + 2-byte HW-appended FCS = 10 */
    beacon_req_frame[0] = 10;
    beacon_req_frame[1] = 0x03; /* FCF low: MAC Command (3), no sec, no pending, no AR */
    beacon_req_frame[2] = 0x08; /* FCF high: Dst Short (2), Ver 0 (2003), Src None (0) */
    beacon_req_frame[3] = ++beacon_seq;
    beacon_req_frame[4] = 0xFF; /* Broadcast Dst PAN ID 0xFFFF */
    beacon_req_frame[5] = 0xFF;
    beacon_req_frame[6] = 0xFF; /* Broadcast Dst Short Addr 0xFFFF */
    beacon_req_frame[7] = 0xFF;
    beacon_req_frame[8] = 0x07; /* Command ID: Beacon Request */
    beacon_req_frame[9] = 0x00;
    beacon_req_frame[10] = 0x00;
    atomic_store_explicit(&tx_done_flag, false, memory_order_release);
    /* Transmit directly so Wi-Fi traffic on shared channels does not suppress the brief probe. */
    if (esp_ieee802154_transmit(beacon_req_frame, false) != ESP_OK) {
        atomic_fetch_add_explicit(&tx_fail_cnt, 1u, memory_order_relaxed);
        atomic_store_explicit(&tx_done_flag, true, memory_order_release);
    }
}

static bool begin_scan(uint16_t dur_s, int64_t now)
{
    if (!zb) return false;
    zigbee_stop();
    scanner_stop();
    csi_stop();
    ble_stop();
    capture_stop();
    detect_stop();
    lan_stop();

    last_err[0] = 0;
    network_suspend_for_154();
    if (esp_ieee802154_enable() != ESP_OK) {
        snprintf(last_err, sizeof(last_err), "enable");
        network_resume_after_154();
        return false;
    }
    radio_enabled = true;
    (void)esp_ieee802154_set_txpower(10);
    (void)esp_ieee802154_set_promiscuous(true);
    (void)esp_ieee802154_set_rx_when_idle(true);

    clear_results();
    cur_ch = ZB_CH_MIN;
    phase = 0;
    start_us = now;
    end_us = dur_s > 0 ? now + (int64_t)dur_s * 1000000LL : 0;
    last_pub_us = now;

    atomic_store_explicit(&zb_active, true, memory_order_release);
    atomic_store_explicit(&ed_done_flag, false, memory_order_relaxed);
    (void)esp_ieee802154_set_channel(cur_ch);
    (void)esp_ieee802154_energy_detect(ZB_ED_WINDOW_US / 16u);
    phase_until_us = now + 40000LL;
    return true;
}

static void publish_snapshot(JSContext *js, JSValue board, int64_t now)
{
    snap_version++;
    JSValue snap = JS_NewObject(js);
    const bool running = atomic_load_explicit(&zb_active, memory_order_acquire);
    int64_t total_us = end_us > start_us ? (end_us - start_us) : (int64_t)ZB_DEFAULT_DUR_S * 1000000LL;
    double progress = 0.0;
    int left_s = 0;
    if (running && end_us > start_us) {
        int64_t elapsed = now - start_us;
        if (elapsed < 0) elapsed = 0;
        if (elapsed > total_us) elapsed = total_us;
        progress = (double)elapsed / (double)total_us;
        left_s = (int)((end_us - now + 999999LL) / 1000000LL);
        if (left_s < 0) left_s = 0;
    }

    zb_state_t local = {0};
    if (zb && zb_snap) {
        portENTER_CRITICAL(&zb_mux);
        memcpy(zb_snap, zb, sizeof(*zb_snap));
        portEXIT_CRITICAL(&zb_mux);
        local = *zb_snap;
    }

    JS_SetPropertyStr(js, snap, "version", JS_NewUint32(js, snap_version));
    JS_SetPropertyStr(js, snap, "active", JS_NewBool(js, running));
    JS_SetPropertyStr(js, snap, "ch", JS_NewInt32(js, cur_ch));
    JS_SetPropertyStr(js, snap, "progress", JS_NewFloat64(js, progress));
    JS_SetPropertyStr(js, snap, "left", JS_NewInt32(js, left_s));
    JS_SetPropertyStr(js, snap, "totalFrames", JS_NewUint32(js, local.total_frames));
    JS_SetPropertyStr(js, snap, "probes", JS_NewUint32(js, atomic_load_explicit(&tx_ok_cnt, memory_order_relaxed)));
    JS_SetPropertyStr(js, snap, "err", JS_NewString(js, last_err));

    JSValue ch_arr = JS_NewArray(js);
    for (int i = 0; i < ZB_CH_COUNT; i++) {
        JSValue o = JS_NewObject(js);
        JS_SetPropertyStr(js, o, "ch", JS_NewInt32(js, ZB_CH_MIN + i));
        JS_SetPropertyStr(js, o, "ed", JS_NewInt32(js, local.chans[i].ed_dbm));
        JS_SetPropertyStr(js, o, "peak", JS_NewInt32(js, local.chans[i].peak_ed));
        JS_SetPropertyStr(js, o, "frames", JS_NewUint32(js, local.chans[i].frames));
        JS_SetPropertyStr(js, o, "beacons", JS_NewUint32(js, local.chans[i].beacons));
        JS_SetPropertyStr(js, o, "pans", JS_NewInt32(js, local.chans[i].pan_count));
        JS_SetPropertyUint32(js, ch_arr, (uint32_t)i, o);
    }
    JS_SetPropertyStr(js, snap, "channels", ch_arr);

    JSValue pan_arr = JS_NewArray(js);
    for (int i = 0; i < local.pan_count && i < ZB_MAX_PANS; i++) {
        const zb_pan_t *p = &local.pans[i];
        char pid[8];
        snprintf(pid, sizeof(pid), "0x%04X", (unsigned)p->pan_id);
        JSValue o = JS_NewObject(js);
        JS_SetPropertyStr(js, o, "pan", JS_NewString(js, pid));
        JS_SetPropertyStr(js, o, "ch", JS_NewInt32(js, p->ch));
        JS_SetPropertyStr(js, o, "rssi", JS_NewInt32(js, p->rssi));
        JS_SetPropertyStr(js, o, "lqi", JS_NewInt32(js, p->lqi));
        JS_SetPropertyStr(js, o, "frames", JS_NewUint32(js, p->frames));
        JS_SetPropertyStr(js, o, "beacons", JS_NewUint32(js, p->beacons));
        JS_SetPropertyStr(js, o, "kind", JS_NewString(js, kind_str(p->kind)));
        JS_SetPropertyUint32(js, pan_arr, (uint32_t)i, o);
    }
    JS_SetPropertyStr(js, snap, "pans", pan_arr);
    JS_SetPropertyStr(js, board, "zb", snap);
}

void zigbee_init(void)
{
    if (!zb) {
        zb = heap_caps_calloc(1, sizeof(*zb), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
        if (!zb) zb = calloc(1, sizeof(*zb));
    }
    if (!zb_snap) {
        zb_snap = heap_caps_calloc(1, sizeof(*zb_snap), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    }
    clear_results();
    atomic_store(&zb_active, false);
}

void zigbee_publish_initial(JSContext *js, JSValue board)
{
    publish_snapshot(js, board, esp_timer_get_time());
}

void zigbee_stop(void)
{
    bool was_active = atomic_exchange_explicit(&zb_active, false, memory_order_acq_rel);
    if (radio_enabled) {
        (void)esp_ieee802154_sleep();
        (void)esp_ieee802154_disable();
        radio_enabled = false;
        network_resume_after_154();
    }
    if (was_active) {
        diag_stop_us = 0;
    }
}

void zigbee_trigger_diag(uint16_t sec)
{
    uint16_t dur = sec ? sec : 4;
    if (begin_scan(dur, esp_timer_get_time())) {
        diag_stop_us = esp_timer_get_time() + (int64_t)dur * 1000000LL;
        printf("C5 ZB start dur=%u\n", (unsigned)dur);
    } else {
        printf("C5 ZB start failed err=%s\n", last_err);
    }
}

void zigbee_update(JSContext *js, JSValue board, bool ui_busy)
{
    const int64_t now = esp_timer_get_time();
    bool dirty = false;

    JSValue cmd_v = JS_GetPropertyStr(js, board, "zbCmd");
    int32_t cmd = 0;
    if (JS_IsNumber(cmd_v)) JS_ToInt32(js, &cmd, cmd_v);
    JS_FreeValue(js, cmd_v);
    if (cmd) JS_SetPropertyStr(js, board, "zbCmd", JS_NewInt32(js, 0));

    if (cmd == ZB_CMD_START) {
        if (begin_scan(ZB_DEFAULT_DUR_S, now)) dirty = true;
    } else if (cmd == ZB_CMD_STOP) {
        if (atomic_load_explicit(&zb_active, memory_order_acquire)) {
            zigbee_stop();
            dirty = true;
        }
    } else if (cmd == ZB_CMD_CLEAR) {
        zigbee_stop();
        clear_results();
        dirty = true;
    }

    if (atomic_load_explicit(&zb_active, memory_order_acquire)) {
        if ((end_us > 0 && now >= end_us) || (diag_stop_us > 0 && now >= diag_stop_us)) {
            const bool was_diag = diag_stop_us > 0;
            zigbee_stop();
            dirty = true;
            if (was_diag && zb) {
                int8_t peak = -127;
                uint8_t peak_ch = 0;
                for (int i = 0; i < ZB_CH_COUNT; i++) {
                    if (zb->chans[i].peak_ed > peak) {
                        peak = zb->chans[i].peak_ed;
                        peak_ch = (uint8_t)(ZB_CH_MIN + i);
                    }
                }
                printf("C5 ZB done frames=%lu pans=%u probes=%u fail=%u peak=%ddBm(ch%u)\n",
                       (unsigned long)zb->total_frames, (unsigned)zb->pan_count,
                       (unsigned)atomic_load(&tx_ok_cnt), (unsigned)atomic_load(&tx_fail_cnt),
                       (int)peak, (unsigned)peak_ch);
            }
        } else if (phase == 0) {
            if (atomic_load_explicit(&ed_done_flag, memory_order_acquire) || now >= phase_until_us) {
                if (atomic_exchange_explicit(&ed_done_flag, false, memory_order_acq_rel)) {
                    record_ed_sample(cur_ch, (int8_t)atomic_load_explicit(&ed_last_power, memory_order_relaxed));
                }
                phase = 1;
                send_beacon_request();
                phase_until_us = now + ZB_TX_TIMEOUT_US;
            }
        } else if (phase == 1) {
            if (atomic_load_explicit(&tx_done_flag, memory_order_acquire) || now >= phase_until_us) {
                phase = 2;
                (void)esp_ieee802154_receive();
                phase_until_us = now + ZB_RX_WINDOW_US;
            }
        } else if (now >= phase_until_us) {
            cur_ch = (cur_ch >= ZB_CH_MAX) ? ZB_CH_MIN : (uint8_t)(cur_ch + 1u);
            phase = 0;
            atomic_store_explicit(&ed_done_flag, false, memory_order_relaxed);
            (void)esp_ieee802154_set_channel(cur_ch);
            (void)esp_ieee802154_energy_detect(ZB_ED_WINDOW_US / 16u);
            phase_until_us = now + 40000LL;
        }

        if (!ui_busy && now - last_pub_us >= 500000LL) {
            last_pub_us = now;
            dirty = true;
        }
    }

    if (dirty) publish_snapshot(js, board, now);
}

void zigbee_export_usb(void (*emit_line)(const char *line))
{
    if (!emit_line || !zb) return;
    zb_state_t copy = {0};
    portENTER_CRITICAL(&zb_mux);
    copy = *zb;
    portEXIT_CRITICAL(&zb_mux);

    char line[192];
    for (int i = 0; i < copy.pan_count && i < ZB_MAX_PANS; i++) {
        const zb_pan_t *p = &copy.pans[i];
        snprintf(line, sizeof(line),
                 "C5SYNC ZB {\"pan\":\"0x%04X\",\"ch\":%u,\"rssi\":%d,\"lqi\":%u,\"frames\":%u,\"beacons\":%u,\"kind\":\"%s\"}",
                 (unsigned)p->pan_id, (unsigned)p->ch, (int)p->rssi, (unsigned)p->lqi,
                 (unsigned)p->frames, (unsigned)p->beacons, kind_str(p->kind));
        emit_line(line);
    }
    for (int i = 0; i < ZB_CH_COUNT; i++) {
        const zb_chan_t *c = &copy.chans[i];
        if (c->frames == 0 && c->peak_ed <= -120) continue;
        snprintf(line, sizeof(line),
                 "C5SYNC ZBCH {\"ch\":%d,\"ed\":%d,\"peak\":%d,\"frames\":%u,\"pans\":%u}",
                 ZB_CH_MIN + i, (int)c->ed_dbm, (int)c->peak_ed,
                 (unsigned)c->frames, (unsigned)c->pan_count);
        emit_line(line);
    }
}
