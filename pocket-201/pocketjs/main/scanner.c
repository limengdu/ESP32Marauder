#include "ble.h"
#include "capture.h"
#include "csi.h"
#include "detect.h"
#include "lan_util.h"
#include "scanner.h"
#include "network.h"
#include "storage.h"
#include "zigbee.h"
#include "esp_event.h"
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
    SCAN_IDLE = 0,
    SCAN_FULL = 1,
    SCAN_STOP = 2,
    SCAN_CLEAR = 3,
    SCAN_AP_STATIONS = 4,
    SCAN_AP_PACKETS = 5,
    SCAN_AP_RAW = 6,
    SCAN_AP_PROBES = 7,
    SCAN_TOGGLE_SELECT = 8,
    SCAN_MARKED = 9,
    SCAN_DUAL = 10,
    SCAN_MAP_LISTEN = 11,
};

enum { PASS_NONE = 0, PASS_ACTIVE = 1, PASS_PROMISC = 2 };
enum { MAX_APS = 48, MAX_STATIONS = 64, MAX_PROBES = 32, MAX_HOP_CHANNELS = 40 };

typedef struct {
    uint8_t bssid[6];
    char ssid[33];
    uint8_t channel;
    int8_t rssi;
    uint8_t auth;
    uint8_t selected;
    uint16_t frames;
    uint8_t stations;
} scan_ap_t;

typedef struct {
    uint8_t ap_bssid[6];
    uint8_t mac[6];
    int8_t rssi;
    uint16_t frames;
} scan_sta_t;

typedef struct {
    char ssid[33];
    uint8_t mac[6];
    int8_t rssi;
    uint16_t count;
} scan_probe_t;

static const uint8_t scan_channels[] = {
    1, 6, 11, 2, 3, 4, 5, 7, 8, 9, 10, 12, 13,
    36, 40, 44, 48, 149, 153, 157, 161, 165,
    52, 56, 60, 64, 100, 104, 108, 112, 116, 132, 136, 140, 144,
};

typedef struct {
    scan_ap_t aps[MAX_APS];
    scan_sta_t stations[MAX_STATIONS];
    scan_probe_t probes[MAX_PROBES];
} snap_copy_t;

static portMUX_TYPE scan_mux = portMUX_INITIALIZER_UNLOCKED;
static scan_ap_t aps[MAX_APS];
static scan_sta_t stations[MAX_STATIONS];
static scan_probe_t probes[MAX_PROBES];
static snap_copy_t *snap_buf;
static uint8_t ap_count, sta_count, probe_count;
static uint8_t prev_selected[MAX_APS][6];
static uint8_t prev_selected_count;

static volatile bool active;
static volatile uint8_t mode = SCAN_IDLE;
static volatile uint8_t pass = PASS_NONE;
static uint8_t target_bssid[6];
static uint8_t target_channel = 1;
static uint8_t current_channel = 1;
static uint8_t configured_channel = 1;

static uint8_t hop_list[MAX_HOP_CHANNELS];
static uint8_t hop_len, hop_idx;

static atomic_bool active_pass_done;
static bool scan_event_registered;

static int64_t start_us, end_us, last_hop_us, last_pps_us, last_publish_us;
static uint16_t run_duration_s = 15;
static uint32_t snapshot_version;

static uint32_t pps, peak_pps, window_pkts, target_pps, target_window_pkts;
static uint32_t total_pkts, mgmt_pkts, ctrl_pkts, data_pkts, target_pkts;
static int8_t target_rssi = -127;
static bool target_rssi_valid;
static uint32_t rx_cb_count;
enum { PUB_APS = 1 << 0, PUB_STATIONS = 1 << 1, PUB_PROBES = 1 << 2, PUB_ALL = 7 };
static uint32_t sta_seq, probe_seq, last_pub_sta_seq, last_pub_probe_seq;

_Static_assert((int)MAX_APS <= (int)STORAGE_MAX_APS, "MAX_APS exceeds NVS capacity");
_Static_assert((int)MAX_STATIONS <= (int)STORAGE_MAX_STATIONS, "MAX_STATIONS exceeds NVS capacity");
_Static_assert((int)MAX_PROBES <= (int)STORAGE_MAX_PROBES, "MAX_PROBES exceeds NVS capacity");

static void save_scan_state(bool save_aps, bool save_sta, bool save_probes)
{
    if (!snap_buf) return;
    portENTER_CRITICAL(&scan_mux);
    uint8_t n_aps = save_aps ? ap_count : 0;
    if (n_aps) memcpy(snap_buf->aps, aps, n_aps * sizeof(scan_ap_t));
    uint8_t n_sta = save_sta ? sta_count : 0;
    if (n_sta) memcpy(snap_buf->stations, stations, n_sta * sizeof(scan_sta_t));
    uint8_t n_probes = save_probes ? probe_count : 0;
    if (n_probes) memcpy(snap_buf->probes, probes, n_probes * sizeof(scan_probe_t));
    portEXIT_CRITICAL(&scan_mux);

    if (save_aps) {
        saved_ap_t *packed = n_aps ? malloc(n_aps * sizeof(saved_ap_t)) : NULL;
        if (!n_aps || packed) {
            for (int i = 0; i < n_aps; i++) {
                memcpy(packed[i].bssid, snap_buf->aps[i].bssid, 6);
                size_t slen = strnlen(snap_buf->aps[i].ssid, 32);
                memset(packed[i].ssid, 0, sizeof(packed[i].ssid));
                memcpy(packed[i].ssid, snap_buf->aps[i].ssid, slen);
                packed[i].channel = snap_buf->aps[i].channel;
                packed[i].rssi = snap_buf->aps[i].rssi;
                packed[i].auth = snap_buf->aps[i].auth;
                packed[i].selected = snap_buf->aps[i].selected;
                packed[i].stations = snap_buf->aps[i].stations;
                packed[i].frames = snap_buf->aps[i].frames;
            }
            (void)storage_save_aps(packed, n_aps);
            free(packed);
        }
    }
    if (save_sta) {
        saved_sta_t *packed = n_sta ? malloc(n_sta * sizeof(saved_sta_t)) : NULL;
        if (!n_sta || packed) {
            for (int i = 0; i < n_sta; i++) {
                memcpy(packed[i].ap_bssid, snap_buf->stations[i].ap_bssid, 6);
                memcpy(packed[i].mac, snap_buf->stations[i].mac, 6);
                packed[i].rssi = snap_buf->stations[i].rssi;
                packed[i].reserved = 0;
                packed[i].frames = snap_buf->stations[i].frames;
            }
            (void)storage_save_stations(packed, n_sta);
            free(packed);
        }
    }
    if (save_probes) {
        saved_probe_t *packed = n_probes ? malloc(n_probes * sizeof(saved_probe_t)) : NULL;
        if (!n_probes || packed) {
            for (int i = 0; i < n_probes; i++) {
                size_t slen = strnlen(snap_buf->probes[i].ssid, 32);
                memset(packed[i].ssid, 0, sizeof(packed[i].ssid));
                memcpy(packed[i].ssid, snap_buf->probes[i].ssid, slen);
                memcpy(packed[i].mac, snap_buf->probes[i].mac, 6);
                packed[i].rssi = snap_buf->probes[i].rssi;
                packed[i].count = snap_buf->probes[i].count;
            }
            (void)storage_save_probes(packed, n_probes);
            free(packed);
        }
    }
}

static void format_mac(const uint8_t mac[6], char out[18])
{
    snprintf(out, 18, "%02X:%02X:%02X:%02X:%02X:%02X",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

static bool parse_mac(const char *str, uint8_t out[6])
{
    if (!str || strlen(str) < 17) return false;
    unsigned v[6];
    if (sscanf(str, "%2x:%2x:%2x:%2x:%2x:%2x",
               &v[0], &v[1], &v[2], &v[3], &v[4], &v[5]) != 6) {
        return false;
    }
    for (int i = 0; i < 6; i++) out[i] = (uint8_t)v[i];
    return true;
}

static bool is_unicast(const uint8_t mac[6])
{
    if (mac[0] & 1) return false;
    for (int i = 0; i < 6; i++) {
        if (mac[i] != 0) return true;
    }
    return false;
}

static void sanitize_ssid(const uint8_t *src, size_t len, char dst[33])
{
    if (len > 32) len = 32;
    size_t i = 0;
    for (; i < len && src[i] != 0; i++) {
        uint8_t ch = src[i];
        dst[i] = (ch < 0x20 || ch == 0x7F) ? '?' : (char)ch;
    }
    dst[i] = 0;
}

static const char *auth_label(uint8_t auth)
{
    switch ((wifi_auth_mode_t)auth) {
    case WIFI_AUTH_OPEN: return "Open";
    case WIFI_AUTH_WEP: return "WEP";
    case WIFI_AUTH_WPA_PSK: return "WPA";
    case WIFI_AUTH_WPA2_PSK: return "WPA2";
    case WIFI_AUTH_WPA_WPA2_PSK: return "WPA/2";
    case WIFI_AUTH_WPA3_PSK: return "WPA3";
    case WIFI_AUTH_WPA2_WPA3_PSK: return "WPA2/3";
    case WIFI_AUTH_OWE: return "OWE";
    case WIFI_AUTH_WAPI_PSK: return "WAPI";
    case WIFI_AUTH_DPP: return "DPP";
    case WIFI_AUTH_WPA_ENTERPRISE:
    case WIFI_AUTH_WPA2_ENTERPRISE:
    case WIFI_AUTH_WPA3_ENTERPRISE:
    case WIFI_AUTH_WPA2_WPA3_ENTERPRISE:
    case WIFI_AUTH_WPA3_ENT_192:
        return "EAP";
    default: return "?";
    }
}

static void on_scan_done(void *arg, esp_event_base_t base, int32_t event, void *data)
{
    if (base == WIFI_EVENT && event == WIFI_EVENT_SCAN_DONE) {
        atomic_store(&active_pass_done, true);
    }
}

static int find_ap_locked(const uint8_t bssid[6])
{
    for (int i = 0; i < ap_count; i++) {
        if (memcmp(aps[i].bssid, bssid, 6) == 0) return i;
    }
    return -1;
}

static int find_selected_ap_locked(const uint8_t bssid[6])
{
    for (int i = 0; i < ap_count; i++) {
        if (aps[i].selected && memcmp(aps[i].bssid, bssid, 6) == 0) return i;
    }
    return -1;
}

static bool target_is_any_locked(void)
{
    static const uint8_t zero[6] = {0};
    return memcmp(target_bssid, zero, 6) == 0;
}

static bool matches_target_locked(const uint8_t mac[6])
{
    if (memcmp(mac, target_bssid, 6) == 0) return true;
    for (int i = 0; i < sta_count; i++) {
        if (memcmp(stations[i].ap_bssid, target_bssid, 6) == 0 &&
            memcmp(stations[i].mac, mac, 6) == 0) {
            return true;
        }
    }
    return false;
}

static void record_station_locked(const uint8_t ap_bssid[6], const uint8_t sta[6], int8_t rssi)
{
    if (!is_unicast(sta) || memcmp(sta, ap_bssid, 6) == 0) return;
    for (int i = 0; i < sta_count; i++) {
        if (memcmp(stations[i].ap_bssid, ap_bssid, 6) == 0 &&
            memcmp(stations[i].mac, sta, 6) == 0) {
            if (rssi < 0 && rssi > -127) stations[i].rssi = rssi;
            if (stations[i].frames < UINT16_MAX) stations[i].frames++;
            sta_seq++;
            return;
        }
    }
    if (sta_count < MAX_STATIONS) {
        scan_sta_t *s = &stations[sta_count++];
        memcpy(s->ap_bssid, ap_bssid, 6);
        memcpy(s->mac, sta, 6);
        s->rssi = rssi;
        s->frames = 1;
        sta_seq++;
    }
}

static void record_probe_locked(const char *ssid, const uint8_t mac[6], int8_t rssi)
{
    char disp[33];
    if (ssid[0]) {
        size_t slen = strnlen(ssid, 32);
        memcpy(disp, ssid, slen);
        disp[slen] = 0;
    } else {
        snprintf(disp, sizeof(disp), "* %02X:%02X:%02X:%02X:%02X:%02X",
                 mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
    }
    const bool is_wild = (disp[0] == '*' && disp[1] == ' ');
    for (int i = 0; i < probe_count; i++) {
        if (memcmp(probes[i].mac, mac, 6) == 0 && strcmp(probes[i].ssid, disp) == 0) {
            if (rssi < 0 && rssi > -127) probes[i].rssi = rssi;
            if (probes[i].count < UINT16_MAX) probes[i].count++;
            probe_seq++;
            return;
        }
    }
    int slot = probe_count;
    if (slot >= MAX_PROBES) {
        slot = -1;
        if (!is_wild) {
            for (int i = 0; i < probe_count; i++) {
                if (probes[i].ssid[0] == '*' && probes[i].ssid[1] == ' ') {
                    if (slot < 0 || probes[i].count < probes[slot].count) slot = i;
                }
            }
        }
        if (slot < 0) {
            slot = 0;
            for (int i = 1; i < probe_count; i++) {
                if (probes[i].count < probes[slot].count) slot = i;
            }
        }
    } else {
        probe_count++;
    }
    scan_probe_t *pr = &probes[slot];
    size_t dlen = strnlen(disp, 32);
    memcpy(pr->ssid, disp, dlen);
    pr->ssid[dlen] = 0;
    memcpy(pr->mac, mac, 6);
    pr->rssi = rssi;
    pr->count = 1;
    probe_seq++;
}

static void scanner_rx_cb(void *buf, wifi_promiscuous_pkt_type_t type)
{
    if (!buf) return;
    const wifi_promiscuous_pkt_t *pkt = (const wifi_promiscuous_pkt_t *)buf;
    const int len = (int)pkt->rx_ctrl.sig_len;
    const uint8_t *p = pkt->payload;
    const int8_t rssi = (int8_t)pkt->rx_ctrl.rssi;

    portENTER_CRITICAL(&scan_mux);
    if (!active || pass != PASS_PROMISC) {
        portEXIT_CRITICAL(&scan_mux);
        return;
    }
    rx_cb_count++;

    const uint8_t cur_mode = mode;
    if (cur_mode == SCAN_FULL || cur_mode == SCAN_DUAL) {
        if (type == WIFI_PKT_MGMT && len >= 24 && (p[0] == 0x80 || p[0] == 0x50)) {
            int idx = find_ap_locked(p + 16);
            if (idx >= 0) {
                if (aps[idx].frames < UINT16_MAX) aps[idx].frames++;
                if (rssi < 0 && rssi > -127) aps[idx].rssi = rssi;
            }
        } else if (type == WIFI_PKT_DATA && len >= 24) {
            uint8_t ds = p[1] & 0x03;
            const uint8_t *ap = NULL, *sta = NULL;
            if (ds == 0x01) {
                ap = p + 4;
                sta = p + 10;
            } else if (ds == 0x02) {
                ap = p + 10;
                sta = p + 4;
            }
            if (ap && sta && find_ap_locked(ap) >= 0) {
                record_station_locked(ap, sta, rssi);
            }
        }
    } else if (cur_mode == SCAN_AP_STATIONS) {
        if (target_is_any_locked()) {
            if (type == WIFI_PKT_DATA && len >= 24) {
                uint8_t ds = p[1] & 0x03;
                if (ds == 0x01) record_station_locked(p + 4, p + 10, rssi);
                else if (ds == 0x02) record_station_locked(p + 10, p + 4, rssi);
            }
        } else if ((type == WIFI_PKT_MGMT || type == WIFI_PKT_DATA) && len >= 24) {
            const uint8_t *a1 = p + 4, *a2 = p + 10, *a3 = p + 16;
            if (memcmp(a1, target_bssid, 6) == 0 || memcmp(a2, target_bssid, 6) == 0 ||
                memcmp(a3, target_bssid, 6) == 0) {
                if (type == WIFI_PKT_DATA) {
                    uint8_t ds = p[1] & 0x03;
                    if (ds == 0x01 && memcmp(a1, target_bssid, 6) == 0) {
                        record_station_locked(target_bssid, a2, rssi);
                    } else if (ds == 0x02 && memcmp(a2, target_bssid, 6) == 0) {
                        record_station_locked(target_bssid, a1, rssi);
                    }
                } else {
                    if (memcmp(a1, target_bssid, 6) == 0) record_station_locked(target_bssid, a2, rssi);
                    else if (memcmp(a2, target_bssid, 6) == 0) record_station_locked(target_bssid, a1, rssi);
                }
            }
        } else if (type == WIFI_PKT_CTRL && len >= 16) {
            const uint8_t *a1 = p + 4, *a2 = p + 10;
            if (memcmp(a1, target_bssid, 6) == 0) record_station_locked(target_bssid, a2, rssi);
            else if (memcmp(a2, target_bssid, 6) == 0) record_station_locked(target_bssid, a1, rssi);
        }
    } else if (cur_mode == SCAN_AP_PACKETS) {
        bool hit = target_is_any_locked();
        if (!hit && (type == WIFI_PKT_MGMT || type == WIFI_PKT_DATA) && len >= 24) {
            hit = memcmp(p + 4, target_bssid, 6) == 0 ||
                  memcmp(p + 10, target_bssid, 6) == 0 ||
                  memcmp(p + 16, target_bssid, 6) == 0;
        } else if (!hit && type == WIFI_PKT_CTRL && len >= 10) {
            hit = matches_target_locked(p + 4) || (len >= 16 && matches_target_locked(p + 10));
        }
        if (hit) {
            total_pkts++;
            window_pkts++;
            target_window_pkts++;
        }
    } else if (cur_mode == SCAN_AP_RAW) {
        total_pkts++;
        window_pkts++;
        if (type == WIFI_PKT_MGMT) mgmt_pkts++;
        else if (type == WIFI_PKT_CTRL) ctrl_pkts++;
        else if (type == WIFI_PKT_DATA) data_pkts++;
        bool hit = false;
        if (!target_is_any_locked()) {
            if ((type == WIFI_PKT_MGMT || type == WIFI_PKT_DATA) && len >= 24) {
                hit = memcmp(p + 4, target_bssid, 6) == 0 ||
                      memcmp(p + 10, target_bssid, 6) == 0 ||
                      memcmp(p + 16, target_bssid, 6) == 0;
            } else if (type == WIFI_PKT_CTRL && len >= 10) {
                hit = memcmp(p + 4, target_bssid, 6) == 0 ||
                      (len >= 16 && memcmp(p + 10, target_bssid, 6) == 0);
            }
        }
        if (hit) {
            target_pkts++;
            target_window_pkts++;
        }
    } else if (cur_mode == SCAN_AP_PROBES) {
        if (type == WIFI_PKT_MGMT && len >= 24 && p[0] == 0x40) {
            bool recorded = false;
            int pos = 24;
            while (pos + 2 <= len) {
                uint8_t id = p[pos];
                uint8_t ie_len = p[pos + 1];
                if (pos + 2 + ie_len > len) break;
                if (id == 0) {
                    if (ie_len >= 1 && ie_len <= 32) {
                        char ssid[33];
                        sanitize_ssid(p + pos + 2, ie_len, ssid);
                        record_probe_locked(ssid, p + 10, rssi);
                    } else {
                        record_probe_locked("", p + 10, rssi);
                    }
                    recorded = true;
                    break;
                }
                pos += 2 + ie_len;
            }
            if (!recorded) record_probe_locked("", p + 10, rssi);
        }
    } else if (cur_mode == SCAN_MARKED) {
        int idx = -1;
        const uint8_t *sta = NULL;
        if ((type == WIFI_PKT_MGMT || type == WIFI_PKT_DATA) && len >= 24) {
            const uint8_t *a1 = p + 4, *a2 = p + 10, *a3 = p + 16;
            if ((idx = find_selected_ap_locked(a1)) >= 0) {
                sta = (type == WIFI_PKT_DATA && (p[1] & 0x03) != 0x01) ? NULL : a2;
            } else if ((idx = find_selected_ap_locked(a2)) >= 0) {
                sta = (type == WIFI_PKT_DATA && (p[1] & 0x03) != 0x02) ? NULL : a1;
            } else {
                idx = find_selected_ap_locked(a3);
            }
        } else if (type == WIFI_PKT_CTRL && len >= 10) {
            const uint8_t *a1 = p + 4;
            if ((idx = find_selected_ap_locked(a1)) >= 0) {
                if (len >= 16) sta = p + 10;
            } else if (len >= 16 && (idx = find_selected_ap_locked(p + 10)) >= 0) {
                sta = a1;
            }
        }
        if (idx >= 0) {
            total_pkts++;
            window_pkts++;
            target_pkts++;
            target_window_pkts++;
            if (type == WIFI_PKT_MGMT) mgmt_pkts++;
            else if (type == WIFI_PKT_CTRL) ctrl_pkts++;
            else if (type == WIFI_PKT_DATA) data_pkts++;
            if (aps[idx].frames < UINT16_MAX) aps[idx].frames++;
            if (rssi < 0 && rssi > -127) aps[idx].rssi = rssi;
            if (sta) record_station_locked(aps[idx].bssid, sta, rssi);
        }
    } else if (cur_mode == SCAN_MAP_LISTEN &&
               (((type == WIFI_PKT_MGMT || type == WIFI_PKT_DATA) && len >= 24) ||
                (type == WIFI_PKT_CTRL && len >= 16))) {
        const bool tx_match = memcmp(p + 10, target_bssid, 6) == 0;
        const bool bssid_match = (type == WIFI_PKT_MGMT && p[0] != 0x40 && memcmp(p + 16, target_bssid, 6) == 0);
        if ((tx_match || bssid_match) && rssi < 0 && rssi > -127) {
            target_rssi = rssi;
            target_rssi_valid = true;
            target_pkts++;
            int idx = find_ap_locked(target_bssid);
            if (idx >= 0) aps[idx].rssi = rssi;
        }
    }

    portEXIT_CRITICAL(&scan_mux);
}

static void append_hop_ch(uint8_t ch)
{
    if (!ch || hop_len >= MAX_HOP_CHANNELS) return;
    for (int j = 0; j < hop_len; j++) {
        if (hop_list[j] == ch) return;
    }
    hop_list[hop_len++] = ch;
}

static void build_hop_list(uint8_t preferred_ch, bool prioritize_probe)
{
    hop_len = 0;
    hop_idx = 0;
    append_hop_ch(preferred_ch);
    if (prioritize_probe) {
        static const uint8_t probe_primary[3] = {1, 6, 11};
        for (int i = 0; i < 3; i++) append_hop_ch(probe_primary[i]);
    }
    portENTER_CRITICAL(&scan_mux);
    for (int i = 0; i < ap_count && hop_len < MAX_HOP_CHANNELS; i++) {
        append_hop_ch(aps[i].channel);
    }
    portEXIT_CRITICAL(&scan_mux);
    for (size_t i = 0; i < sizeof(scan_channels) && hop_len < MAX_HOP_CHANNELS; i++) {
        append_hop_ch(scan_channels[i]);
    }
}

static void build_marked_hop_list(uint8_t fallback_ch)
{
    hop_len = 0;
    hop_idx = 0;
    portENTER_CRITICAL(&scan_mux);
    for (int i = 0; i < ap_count && hop_len < MAX_HOP_CHANNELS; i++) {
        if (aps[i].selected && aps[i].channel) append_hop_ch(aps[i].channel);
    }
    portEXIT_CRITICAL(&scan_mux);
    if (!hop_len && fallback_ch) append_hop_ch(fallback_ch);
}

static bool hop_next_channel(void)
{
    if (!hop_len) return false;
    for (uint8_t tries = 0; tries < hop_len; tries++) {
        uint8_t ch = hop_list[hop_idx % hop_len];
        hop_idx = (hop_idx + 1) % hop_len;
        if (esp_wifi_set_channel(ch, WIFI_SECOND_CHAN_NONE) == ESP_OK) {
            current_channel = ch;
            return true;
        }
    }
    return false;
}

static void set_channel_safe(uint8_t ch)
{
    if (ch > 0 && esp_wifi_set_channel(ch, WIFI_SECOND_CHAN_NONE) == ESP_OK) {
        current_channel = ch;
    }
}

static bool was_prev_selected_locked(const uint8_t bssid[6])
{
    for (int i = 0; i < prev_selected_count; i++) {
        if (memcmp(prev_selected[i], bssid, 6) == 0) return true;
    }
    return false;
}

static void merge_scan_records(void)
{
    uint16_t num = 0;
    if (esp_wifi_scan_get_ap_num(&num) != ESP_OK || num == 0) return;
    if (num > 64) num = 64;
    wifi_ap_record_t *recs = calloc(num, sizeof(wifi_ap_record_t));
    if (!recs) return;
    if (esp_wifi_scan_get_ap_records(&num, recs) == ESP_OK) {
        portENTER_CRITICAL(&scan_mux);
        for (uint16_t i = 0; i < num; i++) {
            const wifi_ap_record_t *r = &recs[i];
            int idx = find_ap_locked(r->bssid);
            if (idx < 0) {
                if (ap_count < MAX_APS) {
                    idx = ap_count++;
                } else {
                    int weakest = 0;
                    for (int k = 1; k < MAX_APS; k++) {
                        if (aps[k].rssi < aps[weakest].rssi) weakest = k;
                    }
                    if (r->rssi <= aps[weakest].rssi) continue;
                    idx = weakest;
                }
                memset(&aps[idx], 0, sizeof(scan_ap_t));
                memcpy(aps[idx].bssid, r->bssid, 6);
                if (was_prev_selected_locked(r->bssid)) aps[idx].selected = 1;
            }
            sanitize_ssid(r->ssid, strnlen((const char *)r->ssid, 32), aps[idx].ssid);
            aps[idx].channel = r->primary;
            aps[idx].rssi = r->rssi;
            aps[idx].auth = (uint8_t)r->authmode;
            if (aps[idx].frames == 0) aps[idx].frames = 1;
        }
        portEXIT_CRITICAL(&scan_mux);
    }
    free(recs);
}

static int compare_ap_desc(const void *a, const void *b)
{
    const scan_ap_t *pa = (const scan_ap_t *)a;
    const scan_ap_t *pb = (const scan_ap_t *)b;
    return (int)pb->rssi - (int)pa->rssi;
}

static void refresh_ap_station_counts(void)
{
    portENTER_CRITICAL(&scan_mux);
    if (ap_count > 1) qsort(aps, ap_count, sizeof(scan_ap_t), compare_ap_desc);
    for (int i = 0; i < ap_count; i++) {
        uint8_t count = 0;
        for (int j = 0; j < sta_count; j++) {
            if (memcmp(stations[j].ap_bssid, aps[i].bssid, 6) == 0) count++;
        }
        aps[i].stations = count;
    }
    portEXIT_CRITICAL(&scan_mux);
}

static void enter_promisc_mode(uint8_t next_mode)
{
    wifi_promiscuous_filter_t filt = {
        .filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT |
                       WIFI_PROMIS_FILTER_MASK_DATA |
                       WIFI_PROMIS_FILTER_MASK_DATA_MPDU |
                       WIFI_PROMIS_FILTER_MASK_DATA_AMPDU,
    };
    wifi_promiscuous_filter_t ctrl = {.filter_mask = WIFI_PROMIS_CTRL_FILTER_MASK_ALL};
    const bool want_ctrl = (next_mode == SCAN_AP_STATIONS ||
                            next_mode == SCAN_AP_PACKETS ||
                            next_mode == SCAN_AP_RAW ||
                            next_mode == SCAN_MARKED);
    if (want_ctrl) {
        filt.filter_mask |= WIFI_PROMIS_FILTER_MASK_CTRL;
    } else if (next_mode == SCAN_AP_PROBES) {
        filt.filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT;
    }
    esp_wifi_set_promiscuous_rx_cb(NULL);
    esp_wifi_set_promiscuous(true);
    esp_wifi_set_promiscuous_filter(&filt);
    if (want_ctrl) {
        esp_wifi_set_promiscuous_ctrl_filter(&ctrl);
    }
    esp_wifi_set_promiscuous_rx_cb(scanner_rx_cb);
    pass = PASS_PROMISC;
}

static void finish_active_scan(void)
{
    if (!active) return;
    uint8_t prev_mode = mode;
    uint8_t prev_pass = pass;
    portENTER_CRITICAL(&scan_mux);
    active = false;
    pass = PASS_NONE;
    mode = SCAN_IDLE;
    portEXIT_CRITICAL(&scan_mux);

    if (prev_pass == PASS_ACTIVE) {
        esp_wifi_scan_stop();
        if (atomic_exchange(&active_pass_done, false)) merge_scan_records();
    } else if (prev_pass == PASS_PROMISC) {
        esp_wifi_set_promiscuous(false);
        esp_wifi_set_promiscuous_rx_cb(NULL);
    }
    refresh_ap_station_counts();
    network_release_radio();
    if (prev_mode == SCAN_FULL || prev_mode == SCAN_DUAL || prev_mode == SCAN_AP_STATIONS ||
        prev_mode == SCAN_AP_PROBES || prev_mode == SCAN_MARKED) {
        save_scan_state(prev_mode == SCAN_FULL || prev_mode == SCAN_DUAL || prev_mode == SCAN_AP_STATIONS || prev_mode == SCAN_MARKED,
                        prev_mode == SCAN_FULL || prev_mode == SCAN_DUAL || prev_mode == SCAN_AP_STATIONS || prev_mode == SCAN_MARKED,
                        prev_mode == SCAN_AP_PROBES);
    }
    if (prev_mode == SCAN_FULL || prev_mode == SCAN_DUAL) {
        printf("C5 scan done mode=%u aps=%u stations=%u\n", (unsigned)prev_mode, (unsigned)ap_count, (unsigned)sta_count);
    } else if (prev_mode >= SCAN_AP_STATIONS) {
        printf("C5 sniff done mode=%u rx=%lu pkts=%lu sta=%u probes=%u\n",
               (unsigned)prev_mode, (unsigned long)rx_cb_count, (unsigned long)total_pkts,
               (unsigned)sta_count, (unsigned)probe_count);
    }
}

static void publish_snapshot(JSContext *js, JSValue board, int64_t now, uint8_t pub_mask)
{
    JSValue snap = JS_NewObject(js);
    snapshot_version++;
    uint32_t elapsed = active ? (uint32_t)((now - start_us) / 1000000) : 0;
    if (elapsed > run_duration_s) elapsed = run_duration_s;
    double progress = 0.0;
    if (active && run_duration_s > 0) {
        progress = (double)(now - start_us) / ((double)run_duration_s * 1000000.0);
        if (progress < 0.0) progress = 0.0;
        if (progress > 1.0) progress = 1.0;
    }

    JS_SetPropertyStr(js, snap, "version", JS_NewUint32(js, snapshot_version));
    JS_SetPropertyStr(js, snap, "active", JS_NewBool(js, active));
    JS_SetPropertyStr(js, snap, "mode", JS_NewInt32(js, mode));
    JS_SetPropertyStr(js, snap, "elapsed", JS_NewUint32(js, elapsed));
    JS_SetPropertyStr(js, snap, "progress", JS_NewFloat64(js, progress));
    JS_SetPropertyStr(js, snap, "duration", JS_NewUint32(js, run_duration_s));
    JS_SetPropertyStr(js, snap, "channel", JS_NewInt32(js, current_channel));
    JS_SetPropertyStr(js, snap, "apCount", JS_NewInt32(js, ap_count));
    JS_SetPropertyStr(js, snap, "staCount", JS_NewInt32(js, sta_count));
    JS_SetPropertyStr(js, snap, "probeCount", JS_NewInt32(js, probe_count));
    JS_SetPropertyStr(js, snap, "pps", JS_NewUint32(js, pps));
    JS_SetPropertyStr(js, snap, "peakPps", JS_NewUint32(js, peak_pps));
    JS_SetPropertyStr(js, snap, "totalPkts", JS_NewUint32(js, total_pkts));
    JS_SetPropertyStr(js, snap, "mgmtPkts", JS_NewUint32(js, mgmt_pkts));
    JS_SetPropertyStr(js, snap, "ctrlPkts", JS_NewUint32(js, ctrl_pkts));
    JS_SetPropertyStr(js, snap, "dataPkts", JS_NewUint32(js, data_pkts));
    JS_SetPropertyStr(js, snap, "targetPkts", JS_NewUint32(js, target_pkts));
    JS_SetPropertyStr(js, snap, "targetPps", JS_NewUint32(js, target_pps));
    JS_SetPropertyStr(js, snap, "targetRssi", target_rssi_valid ? JS_NewInt32(js, target_rssi) : JS_NULL);

    if (pub_mask && snap_buf) {
        portENTER_CRITICAL(&scan_mux);
        uint8_t n_aps = (pub_mask & PUB_APS) ? ap_count : 0;
        if (n_aps) memcpy(snap_buf->aps, aps, n_aps * sizeof(scan_ap_t));

        uint8_t n_sta = (pub_mask & PUB_STATIONS) ? sta_count : 0;
        uint32_t cur_sta_seq = sta_seq;
        if (active && n_sta > 16) n_sta = 16;
        if (n_sta) memcpy(snap_buf->stations, stations, n_sta * sizeof(scan_sta_t));

        uint8_t n_probes = (pub_mask & PUB_PROBES) ? probe_count : 0;
        uint32_t cur_probe_seq = probe_seq;
        if (active && n_probes > 16) n_probes = 16;
        if (n_probes) memcpy(snap_buf->probes, probes, n_probes * sizeof(scan_probe_t));
        portEXIT_CRITICAL(&scan_mux);

        if (pub_mask & PUB_APS) {
            JSValue ap_arr = JS_NewArray(js);
            for (int i = 0; i < n_aps; i++) {
                char mac[18];
                format_mac(snap_buf->aps[i].bssid, mac);
                JSValue obj = JS_NewObject(js);
                JS_SetPropertyStr(js, obj, "bssid", JS_NewString(js, mac));
                JS_SetPropertyStr(js, obj, "ssid", JS_NewString(js, snap_buf->aps[i].ssid));
                JS_SetPropertyStr(js, obj, "channel", JS_NewInt32(js, snap_buf->aps[i].channel));
                JS_SetPropertyStr(js, obj, "band", JS_NewString(js, snap_buf->aps[i].channel > 14 ? "5G" : "2.4G"));
                JS_SetPropertyStr(js, obj, "rssi", JS_NewInt32(js, snap_buf->aps[i].rssi));
                JS_SetPropertyStr(js, obj, "auth", JS_NewString(js, auth_label(snap_buf->aps[i].auth)));
                JS_SetPropertyStr(js, obj, "selected", JS_NewBool(js, snap_buf->aps[i].selected != 0));
                JS_SetPropertyStr(js, obj, "frames", JS_NewInt32(js, snap_buf->aps[i].frames));
                JS_SetPropertyStr(js, obj, "stations", JS_NewInt32(js, snap_buf->aps[i].stations));
                JS_SetPropertyUint32(js, ap_arr, i, obj);
            }
            JS_SetPropertyStr(js, snap, "aps", ap_arr);
        }

        if (pub_mask & PUB_STATIONS) {
            JSValue sta_arr = JS_NewArray(js);
            for (int i = 0; i < n_sta; i++) {
                char ap_mac[18], sta_mac[18];
                format_mac(snap_buf->stations[i].ap_bssid, ap_mac);
                format_mac(snap_buf->stations[i].mac, sta_mac);
                const char *vendor = lan_oui_vendor(snap_buf->stations[i].mac);
                const bool is_priv = (snap_buf->stations[i].mac[0] & 0x02u) != 0;
                JSValue obj = JS_NewObject(js);
                JS_SetPropertyStr(js, obj, "ap", JS_NewString(js, ap_mac));
                JS_SetPropertyStr(js, obj, "mac", JS_NewString(js, sta_mac));
                JS_SetPropertyStr(js, obj, "rssi", JS_NewInt32(js, snap_buf->stations[i].rssi));
                JS_SetPropertyStr(js, obj, "frames", JS_NewInt32(js, snap_buf->stations[i].frames));
                JS_SetPropertyStr(js, obj, "vendor", JS_NewString(js, vendor ? vendor : ""));
                JS_SetPropertyStr(js, obj, "priv", JS_NewBool(js, is_priv));
                JS_SetPropertyUint32(js, sta_arr, i, obj);
            }
            JS_SetPropertyStr(js, snap, "stations", sta_arr);
            last_pub_sta_seq = cur_sta_seq;
        }

        if (pub_mask & PUB_PROBES) {
            JSValue probe_arr = JS_NewArray(js);
            for (int i = 0; i < n_probes; i++) {
                char mac[18];
                format_mac(snap_buf->probes[i].mac, mac);
                const char *vendor = lan_oui_vendor(snap_buf->probes[i].mac);
                const bool is_priv = (snap_buf->probes[i].mac[0] & 0x02u) != 0;
                const bool is_wild = !snap_buf->probes[i].ssid[0] ||
                                     (snap_buf->probes[i].ssid[0] == '*' && snap_buf->probes[i].ssid[1] == ' ');
                JSValue obj = JS_NewObject(js);
                JS_SetPropertyStr(js, obj, "ssid", JS_NewString(js, snap_buf->probes[i].ssid));
                JS_SetPropertyStr(js, obj, "mac", JS_NewString(js, mac));
                JS_SetPropertyStr(js, obj, "rssi", JS_NewInt32(js, snap_buf->probes[i].rssi));
                JS_SetPropertyStr(js, obj, "count", JS_NewInt32(js, snap_buf->probes[i].count));
                JS_SetPropertyStr(js, obj, "wild", JS_NewBool(js, is_wild));
                JS_SetPropertyStr(js, obj, "vendor", JS_NewString(js, vendor ? vendor : ""));
                JS_SetPropertyStr(js, obj, "priv", JS_NewBool(js, is_priv));
                JS_SetPropertyUint32(js, probe_arr, i, obj);
            }
            JS_SetPropertyStr(js, snap, "probes", probe_arr);
            last_pub_probe_seq = cur_probe_seq;
        }
    }

    JS_SetPropertyStr(js, board, "scan", snap);
}

void scanner_init(void)
{
    if (!snap_buf) {
        snap_buf = heap_caps_malloc(sizeof(snap_copy_t), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
        if (!snap_buf) snap_buf = malloc(sizeof(snap_copy_t));
    }
    saved_ap_t *s_aps = malloc(STORAGE_MAX_APS * sizeof(saved_ap_t));
    saved_sta_t *s_stas = malloc(STORAGE_MAX_STATIONS * sizeof(saved_sta_t));
    saved_probe_t *s_prb = malloc(STORAGE_MAX_PROBES * sizeof(saved_probe_t));
    size_t n_aps = s_aps ? storage_load_aps(s_aps, STORAGE_MAX_APS) : 0;
    size_t n_sta = s_stas ? storage_load_stations(s_stas, STORAGE_MAX_STATIONS) : 0;
    size_t n_prb = s_prb ? storage_load_probes(s_prb, STORAGE_MAX_PROBES) : 0;

    portENTER_CRITICAL(&scan_mux);
    ap_count = (uint8_t)n_aps;
    for (size_t i = 0; i < n_aps; i++) {
        memcpy(aps[i].bssid, s_aps[i].bssid, 6);
        size_t slen = strnlen(s_aps[i].ssid, 32);
        memcpy(aps[i].ssid, s_aps[i].ssid, slen);
        aps[i].ssid[slen] = 0;
        aps[i].channel = s_aps[i].channel;
        aps[i].rssi = s_aps[i].rssi;
        aps[i].auth = s_aps[i].auth;
        aps[i].selected = s_aps[i].selected;
        aps[i].frames = s_aps[i].frames;
        aps[i].stations = s_aps[i].stations;
    }
    sta_count = (uint8_t)n_sta;
    for (size_t i = 0; i < n_sta; i++) {
        memcpy(stations[i].ap_bssid, s_stas[i].ap_bssid, 6);
        memcpy(stations[i].mac, s_stas[i].mac, 6);
        stations[i].rssi = s_stas[i].rssi;
        stations[i].frames = s_stas[i].frames;
    }
    probe_count = (uint8_t)n_prb;
    for (size_t i = 0; i < n_prb; i++) {
        size_t slen = strnlen(s_prb[i].ssid, 32);
        memcpy(probes[i].ssid, s_prb[i].ssid, slen);
        probes[i].ssid[slen] = 0;
        memcpy(probes[i].mac, s_prb[i].mac, 6);
        probes[i].rssi = s_prb[i].rssi;
        probes[i].count = s_prb[i].count;
    }
    sta_seq = 0;
    probe_seq = 0;
    last_pub_sta_seq = 0;
    last_pub_probe_seq = 0;
    active = false;
    mode = SCAN_IDLE;
    pass = PASS_NONE;
    portEXIT_CRITICAL(&scan_mux);

    free(s_aps);
    free(s_stas);
    free(s_prb);
    refresh_ap_station_counts();
    printf("C5 NVS scan aps=%u sta=%u probes=%u\n", (unsigned)ap_count, (unsigned)sta_count, (unsigned)probe_count);
}

void scanner_publish_initial(JSContext *js, JSValue board)
{
    if (ap_count || sta_count || probe_count) {
        publish_snapshot(js, board, esp_timer_get_time(), PUB_ALL);
    }
}

void scanner_stop(void)
{
    if (active) finish_active_scan();
}

static bool start_scan_cmd(JSContext *js, JSValue board, int32_t cmd, uint16_t duration_s,
                           bool chan_hop, uint8_t fixed_ch, int64_t now)
{
    if (cmd == SCAN_STOP) {
        if (!active) return false;
        finish_active_scan();
        return true;
    }
    if (cmd == SCAN_CLEAR) {
        if (active) finish_active_scan();
        portENTER_CRITICAL(&scan_mux);
        ap_count = 0;
        prev_selected_count = 0;
        sta_count = 0;
        probe_count = 0;
        sta_seq = 0;
        probe_seq = 0;
        last_pub_sta_seq = 0;
        last_pub_probe_seq = 0;
        pps = peak_pps = window_pkts = target_pps = target_window_pkts = 0;
    total_pkts = mgmt_pkts = ctrl_pkts = data_pkts = target_pkts = 0;
        portEXIT_CRITICAL(&scan_mux);
        storage_clear_scan();
        return true;
    }
    if (cmd == SCAN_TOGGLE_SELECT) {
        JSValue tv = JS_GetPropertyStr(js, board, "scanTarget");
        const char *str = JS_ToCString(js, tv);
        uint8_t bssid[6];
        bool ok = parse_mac(str, bssid);
        JS_FreeCString(js, str);
        JS_FreeValue(js, tv);
        if (ok) {
            portENTER_CRITICAL(&scan_mux);
            int idx = find_ap_locked(bssid);
            if (idx >= 0) aps[idx].selected ^= 1;
            else ok = false;
            portEXIT_CRITICAL(&scan_mux);
            if (ok) save_scan_state(true, false, false);
        }
        return ok;
    }

    if (cmd != SCAN_FULL && cmd != SCAN_DUAL && cmd != SCAN_AP_STATIONS && cmd != SCAN_AP_PACKETS &&
        cmd != SCAN_AP_RAW && cmd != SCAN_AP_PROBES && cmd != SCAN_MARKED && cmd != SCAN_MAP_LISTEN) {
        return false;
    }

    csi_stop();
    ble_stop();
    capture_stop();
    detect_stop();
    zigbee_stop();
    if (active) finish_active_scan();

    uint8_t next_bssid[6] = {0};
    int32_t next_ch = fixed_ch ? fixed_ch : 1;
    if (cmd == SCAN_MARKED) {
        bool has_marked = false;
        portENTER_CRITICAL(&scan_mux);
        for (int i = 0; i < ap_count; i++) {
            if (aps[i].selected) {
                has_marked = true;
                if (aps[i].channel) next_ch = aps[i].channel;
                break;
            }
        }
        portEXIT_CRITICAL(&scan_mux);
        if (!has_marked) return false;
    } else if (cmd != SCAN_FULL && cmd != SCAN_DUAL) {
        const bool allow_any = (cmd == SCAN_AP_STATIONS || cmd == SCAN_AP_PACKETS ||
                                cmd == SCAN_AP_RAW || cmd == SCAN_AP_PROBES);
        JSValue tv = JS_GetPropertyStr(js, board, "scanTarget");
        const char *str = JS_ToCString(js, tv);
        bool ok = false;
        if (str && str[0] != '\0') ok = parse_mac(str, next_bssid);
        else if (allow_any) ok = true;
        JS_FreeCString(js, str);
        JS_FreeValue(js, tv);
        if (!ok) return false;

        JSValue cv = JS_GetPropertyStr(js, board, "scanChannel");
        if (JS_IsNumber(cv)) JS_ToInt32(js, &next_ch, cv);
        JS_FreeValue(js, cv);
        if (next_ch < 1 || next_ch > 177) next_ch = fixed_ch ? fixed_ch : 1;
    }

    if (!network_acquire_radio()) return false;
    if (!scan_event_registered) {
        if (esp_event_handler_register(WIFI_EVENT, WIFI_EVENT_SCAN_DONE, on_scan_done, NULL) == ESP_OK) {
            scan_event_registered = true;
        }
    }

    run_duration_s = (cmd == SCAN_MAP_LISTEN) ? 300 : (duration_s ? duration_s : 15);
    start_us = now;
    end_us = now + (int64_t)run_duration_s * 1000000LL;
    last_hop_us = now;
    last_pps_us = now;
    last_publish_us = now;
    atomic_store(&active_pass_done, false);

    portENTER_CRITICAL(&scan_mux);
    rx_cb_count = 0;
    pps = peak_pps = window_pkts = target_pps = target_window_pkts = 0;
    total_pkts = mgmt_pkts = ctrl_pkts = data_pkts = target_pkts = 0;
    target_rssi = -127;
    target_rssi_valid = false;
    if (cmd == SCAN_FULL || cmd == SCAN_DUAL) {
        prev_selected_count = 0;
        for (int i = 0; i < ap_count && prev_selected_count < MAX_APS; i++) {
            if (aps[i].selected) memcpy(prev_selected[prev_selected_count++], aps[i].bssid, 6);
        }
        ap_count = 0;
        sta_count = 0;
        sta_seq = 0;
        last_pub_sta_seq = 0;
    } else if (cmd == SCAN_AP_PROBES) {
        probe_count = 0;
        probe_seq = 0;
        last_pub_probe_seq = 0;
    }
    memcpy(target_bssid, next_bssid, 6);
    target_channel = (uint8_t)next_ch;
    mode = (uint8_t)cmd;
    active = true;
    portEXIT_CRITICAL(&scan_mux);

    if (cmd == SCAN_FULL || cmd == SCAN_DUAL) {
        const bool sweep_all = (cmd == SCAN_DUAL) || chan_hop;
        wifi_scan_config_t cfg = {
            .channel = sweep_all ? 0 : fixed_ch,
            .show_hidden = true,
            .scan_type = WIFI_SCAN_TYPE_ACTIVE,
            .scan_time.active.min = 60,
            .scan_time.active.max = 120,
        };
        if (esp_wifi_scan_start(&cfg, false) == ESP_OK) {
            pass = PASS_ACTIVE;
        } else {
            enter_promisc_mode((uint8_t)cmd);
            if (!sweep_all) {
                set_channel_safe(fixed_ch);
            } else {
                build_hop_list(fixed_ch, false);
                hop_next_channel();
            }
        }
    } else {
        enter_promisc_mode((uint8_t)cmd);
        static const uint8_t zero_mac[6] = {0};
        const bool wildcard_sta = (cmd == SCAN_AP_STATIONS) && memcmp(next_bssid, zero_mac, 6) == 0;
        if (cmd == SCAN_AP_PROBES || wildcard_sta) {
            if (!chan_hop) {
                set_channel_safe(fixed_ch ? fixed_ch : target_channel);
            } else {
                build_hop_list(target_channel, true);
                hop_next_channel();
            }
        } else if (cmd == SCAN_MARKED) {
            build_marked_hop_list(fixed_ch);
            if (!chan_hop) {
                set_channel_safe(fixed_ch);
            } else if (hop_len <= 1) {
                set_channel_safe(hop_len ? hop_list[0] : fixed_ch);
            } else {
                hop_next_channel();
            }
        } else {
            set_channel_safe(target_channel);
        }
        printf("C5 sniff start mode=%u ch=%u rx=0\n", (unsigned)cmd, (unsigned)current_channel);
    }
    return true;
}

void scanner_update(JSContext *js, JSValue board, uint16_t duration_s, bool chan_hop, uint8_t fixed_ch, bool ui_busy)
{
    const int64_t now = esp_timer_get_time();
    JSValue cmd_val = JS_GetPropertyStr(js, board, "scanCmd");
    int32_t cmd = 0;
    if (JS_IsNumber(cmd_val)) JS_ToInt32(js, &cmd, cmd_val);
    JS_FreeValue(js, cmd_val);
    if (cmd) JS_SetPropertyStr(js, board, "scanCmd", JS_NewInt32(js, 0));

    bool dirty = false;
    uint8_t pub_mask = 0;
    if (fixed_ch && fixed_ch != configured_channel) {
        configured_channel = fixed_ch;
        if (active && pass == PASS_PROMISC && !chan_hop && mode != SCAN_DUAL) {
            set_channel_safe(fixed_ch);
            dirty = true;
        } else if (!active) {
            current_channel = fixed_ch;
            dirty = true;
        }
    }
    if (cmd) {
        if (start_scan_cmd(js, board, cmd, duration_s, chan_hop, fixed_ch, now)) {
            dirty = true;
            if (!active || cmd == SCAN_CLEAR || cmd == SCAN_TOGGLE_SELECT) {
                pub_mask = PUB_ALL;
            } else if (mode == SCAN_AP_STATIONS || mode == SCAN_MARKED) {
                pub_mask = PUB_STATIONS;
            } else if (mode == SCAN_AP_PROBES) {
                pub_mask = PUB_PROBES;
            }
        }
    }

    if (active) {
        if (pass == PASS_ACTIVE && atomic_exchange(&active_pass_done, false)) {
            merge_scan_records();
            if (now < end_us) {
                const bool sweep_all = (mode == SCAN_DUAL) || chan_hop;
                enter_promisc_mode(mode);
                if (!sweep_all) {
                    set_channel_safe(fixed_ch);
                } else {
                    build_hop_list(fixed_ch, false);
                    hop_next_channel();
                }
            }
        }

        if (pass == PASS_PROMISC) {
            if (!ui_busy && (mode == SCAN_DUAL || (mode == SCAN_FULL && chan_hop)) && now - last_hop_us >= 180000) {
                last_hop_us = now;
                hop_next_channel();
            } else if (!ui_busy &&
                       ((mode == SCAN_AP_PROBES && chan_hop) ||
                        (mode == SCAN_AP_STATIONS && chan_hop && target_is_any_locked()) ||
                        (mode == SCAN_MARKED && chan_hop && hop_len > 1)) &&
                       now - last_hop_us >= 250000) {
                last_hop_us = now;
                hop_next_channel();
            }
            if ((mode == SCAN_AP_PACKETS || mode == SCAN_AP_RAW || mode == SCAN_MARKED) && now - last_pps_us >= 1000000) {
                last_pps_us += 1000000;
                if (now - last_pps_us >= 1000000) last_pps_us = now;
                portENTER_CRITICAL(&scan_mux);
                pps = window_pkts;
                window_pkts = 0;
                target_pps = target_window_pkts;
                target_window_pkts = 0;
                if (pps > peak_pps) peak_pps = pps;
                portEXIT_CRITICAL(&scan_mux);
            }
        }

        if (now >= end_us) {
            finish_active_scan();
            dirty = true;
            pub_mask = PUB_ALL;
        } else if (!ui_busy && now - last_publish_us >= 1000000) {
            last_publish_us = now;
            if ((mode == SCAN_AP_PACKETS || mode == SCAN_AP_RAW || mode == SCAN_MARKED) && now - start_us < 1000000) {
                portENTER_CRITICAL(&scan_mux);
                if (pps == 0 && window_pkts > 0) {
                    pps = window_pkts;
                    if (pps > peak_pps) peak_pps = pps;
                }
                if (target_pps == 0 && target_window_pkts > 0) {
                    target_pps = target_window_pkts;
                }
                portEXIT_CRITICAL(&scan_mux);
            }
            dirty = true;
            if ((mode == SCAN_AP_STATIONS || mode == SCAN_MARKED) && sta_seq != last_pub_sta_seq) {
                pub_mask |= PUB_STATIONS;
            } else if (mode == SCAN_AP_PROBES && probe_seq != last_pub_probe_seq) {
                pub_mask |= PUB_PROBES;
            }
        }
    }

    if (dirty) publish_snapshot(js, board, now, pub_mask);
}

bool scanner_lookup_ssid(const uint8_t bssid[6], char out[33])
{
    if (!out || !bssid) return false;
    out[0] = 0;
    portENTER_CRITICAL(&scan_mux);
    int idx = find_ap_locked(bssid);
    if (idx >= 0) snprintf(out, 33, "%s", aps[idx].ssid);
    portEXIT_CRITICAL(&scan_mux);
    return out[0] != 0;
}

void scanner_export_usb(void (*emit_line)(const char *line))
{
    if (!emit_line || !snap_buf) return;
    portENTER_CRITICAL(&scan_mux);
    uint8_t n = ap_count;
    if (n > 0) memcpy(snap_buf->aps, aps, n * sizeof(scan_ap_t));
    portEXIT_CRITICAL(&scan_mux);

    char line[256];
    for (uint8_t i = 0; i < n; i++) {
        const scan_ap_t *a = &snap_buf->aps[i];
        char mac[18], essid[96];
        snprintf(mac, sizeof(mac), "%02X:%02X:%02X:%02X:%02X:%02X",
                 a->bssid[0], a->bssid[1], a->bssid[2], a->bssid[3], a->bssid[4], a->bssid[5]);
        size_t j = 0;
        for (size_t k = 0; a->ssid[k] && j + 2 < sizeof(essid); k++) {
            char c = a->ssid[k];
            if (c == '"' || c == '\\') essid[j++] = '\\';
            essid[j++] = ((unsigned char)c >= 0x20 && (unsigned char)c < 0x7f) ? c : '?';
        }
        essid[j] = 0;
        snprintf(line, sizeof(line),
                 "C5SYNC AP {\"bssid\":\"%s\",\"ssid\":\"%s\",\"ch\":%u,\"rssi\":%d,\"auth\":\"%s\",\"stations\":%u,\"frames\":%u,\"sel\":%u}",
                 mac, essid, (unsigned)a->channel, (int)a->rssi, auth_label(a->auth),
                 (unsigned)a->stations, (unsigned)a->frames, (unsigned)(a->selected ? 1 : 0));
        emit_line(line);
    }
}
