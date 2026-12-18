#include "detect_core.h"
#include <ctype.h>
#include <stdio.h>
#include <string.h>

void detect_core_init(detect_state_t *st)
{
    if (!st) return;
    memset(st, 0, sizeof(*st));
}

const char *detect_kind_key(uint8_t kind)
{
    switch (kind) {
    case DETECT_DEAUTH: return "deauth";
    case DETECT_SAE: return "sae";
    case DETECT_PINE: return "pine";
    case DETECT_REMOTEID: return "remoteId";
    case DETECT_TRACKER: return "tracker";
    default: return "";
    }
}

static void format_mac_short(const uint8_t mac[6], char out[24])
{
    snprintf(out, 24, "%02X:%02X:%02X:%02X:%02X:%02X",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

static void upsert_event(detect_state_t *st, uint8_t kind, const uint8_t mac[6],
                         int8_t rssi, uint8_t ch, uint32_t now_s, const char *label)
{
    for (int i = 0; i < st->event_count; i++) {
        if (st->events[i].kind == kind && memcmp(st->events[i].mac, mac, 6) == 0) {
            if (st->events[i].count < UINT16_MAX) st->events[i].count++;
            st->events[i].rssi = rssi;
            st->events[i].channel = ch;
            st->events[i].last_s = now_s;
            if (label && label[0]) {
                snprintf(st->events[i].label, sizeof(st->events[i].label), "%s", label);
            }
            return;
        }
    }
    int slot = st->event_count;
    if (slot < DETECT_MAX_EVENTS) {
        st->event_count++;
    } else {
        int oldest = 0;
        for (int i = 1; i < DETECT_MAX_EVENTS; i++) {
            if (st->events[i].last_s < st->events[oldest].last_s) oldest = i;
        }
        slot = oldest;
    }
    detect_event_t *ev = &st->events[slot];
    memset(ev, 0, sizeof(*ev));
    ev->kind = kind;
    ev->channel = ch;
    ev->rssi = rssi;
    memcpy(ev->mac, mac, 6);
    ev->count = 1;
    ev->last_s = now_s;
    if (label && label[0]) {
        snprintf(ev->label, sizeof(ev->label), "%s", label);
    } else {
        format_mac_short(mac, ev->label);
    }
}

static uint32_t fnv1a_32(const uint8_t *data, size_t len)
{
    uint32_t h = 2166136261u;
    for (size_t i = 0; i < len; i++) {
        h ^= data[i];
        h *= 16777619u;
    }
    return h ? h : 1u;
}

static void handle_sae_auth(detect_state_t *st, const uint8_t *frame, size_t len,
                            const uint8_t *src, int8_t rssi, uint8_t ch, uint32_t now_s)
{
    if (len < 26) return;
    /* IEEE 802.11 Authentication Algorithm = 3 (SAE) in little-endian at offset 24..25 */
    uint16_t alg = (uint16_t)frame[24] | ((uint16_t)frame[25] << 8);
    if (alg != 3) return;

    detect_sae_track_t *slot = NULL;
    int oldest = 0;
    for (int i = 0; i < DETECT_SAE_TRACKERS; i++) {
        if (st->sae_track[i].used && memcmp(st->sae_track[i].mac, src, 6) == 0) {
            slot = &st->sae_track[i];
            break;
        }
        if (!st->sae_track[i].used && !slot) slot = &st->sae_track[i];
        if (st->sae_track[i].window_s < st->sae_track[oldest].window_s) oldest = i;
    }
    if (!slot) slot = &st->sae_track[oldest];

    if (!slot->used || memcmp(slot->mac, src, 6) != 0 || now_s - slot->window_s > 5u) {
        slot->used = 1;
        memcpy(slot->mac, src, 6);
        slot->window_s = now_s;
        slot->count = 1;
        return;
    }
    if (slot->count < UINT8_MAX) slot->count++;
    if (slot->count >= 5) {
        st->sae_count++;
        char lbl[24];
        snprintf(lbl, sizeof(lbl), "SAE %02X:%02X:%02X:%02X:%02X:%02X",
                 src[0], src[1], src[2], src[3], src[4], src[5]);
        upsert_event(st, DETECT_SAE, src, rssi, ch, now_s, lbl);
    }
}

static void handle_beacon_ies(detect_state_t *st, const uint8_t *frame, size_t len,
                              const uint8_t *tx, int8_t rssi, uint8_t ch, uint32_t now_s)
{
    if (len < 36) return;
    size_t pos = 36; /* 24-byte MAC hdr + 12-byte fixed beacon fields */
    const uint8_t *ssid_ptr = NULL;
    uint8_t ssid_len = 0;

    while (pos + 2 <= len) {
        uint8_t id = frame[pos];
        uint8_t ie_len = frame[pos + 1];
        if (pos + 2 + ie_len > len) break;
        const uint8_t *val = frame + pos + 2;

        if (id == 0 && ie_len > 0 && ie_len <= 32) {
            ssid_ptr = val;
            ssid_len = ie_len;
        } else if (id == 0xDD && ie_len >= 6 &&
                   val[0] == 0xFA && val[1] == 0x0B && val[2] == 0xBC && val[3] == 0x0D) {
            /* ASTM F3411 Open Drone ID Vendor IE (OUI FA:0B:BC, type 0x0D) */
            st->rid_count++;
            char rid_lbl[24] = "Drone RID";
            /* Message pack or Basic ID (msg type 0x0 in upper nibble of msg[0]) */
            size_t moff = 5;
            if (moff + 22 <= ie_len && (val[moff] >> 4) == 0x0) {
                char tmp[21];
                size_t k = 0;
                for (size_t j = 0; j < 20; j++) {
                    unsigned char c = val[moff + 2 + j];
                    if (c == 0) break;
                    if (isalnum(c) || c == '-' || c == '_') tmp[k++] = (char)c;
                }
                if (k >= 3) {
                    tmp[k] = 0;
                    snprintf(rid_lbl, sizeof(rid_lbl), "%.23s", tmp);
                }
            }
            upsert_event(st, DETECT_REMOTEID, tx, rssi, ch, now_s, rid_lbl);
        }
        pos += 2 + ie_len;
    }

    if (ssid_ptr && ssid_len > 0) {
        uint32_t sh = fnv1a_32(ssid_ptr, ssid_len);
        detect_pine_track_t *slot = NULL;
        int oldest = 0;
        for (int i = 0; i < DETECT_PINE_TRACKERS; i++) {
            if (st->pine_track[i].used && memcmp(st->pine_track[i].mac, tx, 6) == 0) {
                slot = &st->pine_track[i];
                break;
            }
            if (!st->pine_track[i].used && !slot) slot = &st->pine_track[i];
            if (st->pine_track[i].window_s < st->pine_track[oldest].window_s) oldest = i;
        }
        if (!slot) slot = &st->pine_track[oldest];

        if (!slot->used || memcmp(slot->mac, tx, 6) != 0 || now_s - slot->window_s > 15u) {
            slot->used = 1;
            memcpy(slot->mac, tx, 6);
            slot->window_s = now_s;
            slot->hash_count = 1;
            slot->hashes[0] = sh;
            return;
        }
        bool seen = false;
        for (uint8_t i = 0; i < slot->hash_count; i++) {
            if (slot->hashes[i] == sh) {
                seen = true;
                break;
            }
        }
        if (!seen && slot->hash_count < DETECT_PINE_HASHES) {
            slot->hashes[slot->hash_count++] = sh;
        }
        if (slot->hash_count >= 4) {
            st->pine_count++;
            char lbl[24];
            snprintf(lbl, sizeof(lbl), "Multi %u SSID", (unsigned)slot->hash_count);
            upsert_event(st, DETECT_PINE, tx, rssi, ch, now_s, lbl);
        }
    }
}

void detect_core_feed_wifi(detect_state_t *st, const uint8_t *frame, size_t len, int8_t rssi, uint8_t ch, uint32_t now_s)
{
    if (!st || !frame || len < 24) return;
    st->rx_pkts++;

    uint8_t fc0 = frame[0];
    if ((fc0 & 0x0Cu) != 0x00u) return; /* Management frames only */

    uint8_t sub = fc0 & 0xF0u;
    const uint8_t *tx = frame + 10;

    if (sub == 0xC0u || sub == 0xA0u) {
        /* Deauthentication (0xC0) or Disassociation (0xA0) */
        st->deauth_count++;
        char lbl[24];
        snprintf(lbl, sizeof(lbl), "%s %02X:%02X:%02X",
                 sub == 0xC0u ? "Deauth" : "Disassoc", tx[3], tx[4], tx[5]);
        upsert_event(st, DETECT_DEAUTH, tx, rssi, ch, now_s, lbl);
    } else if (sub == 0xB0u) {
        handle_sae_auth(st, frame, len, tx, rssi, ch, now_s);
    } else if (sub == 0x80u) {
        handle_beacon_ies(st, frame, len, tx, rssi, ch, now_s);
    }
}
