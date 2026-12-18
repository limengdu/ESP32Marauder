#include "pcap_buf.h"
#include <string.h>

static void put_u16_le(uint8_t *dst, uint16_t v)
{
    dst[0] = (uint8_t)(v & 0xffu);
    dst[1] = (uint8_t)((v >> 8) & 0xffu);
}

static void put_u32_le(uint8_t *dst, uint32_t v)
{
    dst[0] = (uint8_t)(v & 0xffu);
    dst[1] = (uint8_t)((v >> 8) & 0xffu);
    dst[2] = (uint8_t)((v >> 16) & 0xffu);
    dst[3] = (uint8_t)((v >> 24) & 0xffu);
}

void pcap_buf_init(pcap_buf_t *b, uint8_t *storage, uint32_t capacity)
{
    if (!b) return;
    memset(b, 0, sizeof(*b));
    b->data = storage;
    b->capacity = storage ? capacity : 0;
    b->stats.capacity_bytes = b->capacity;
}

void pcap_buf_clear(pcap_buf_t *b)
{
    if (!b) return;
    uint8_t *storage = b->data;
    uint32_t capacity = b->capacity;
    memset(b, 0, sizeof(*b));
    b->data = storage;
    b->capacity = capacity;
    b->stats.capacity_bytes = capacity;
}

void pcap_buf_reset(pcap_buf_t *b, uint8_t mode, const uint8_t *target_bssid)
{
    if (!b) return;
    uint8_t *storage = b->data;
    uint32_t capacity = b->capacity;
    memset(b, 0, sizeof(*b));
    b->data = storage;
    b->capacity = capacity;
    b->mode = mode <= CAP_MODE_EVENTS ? mode : CAP_MODE_RAW;
    if (target_bssid) {
        b->has_target = true;
        memcpy(b->target_bssid, target_bssid, 6);
    }
    b->stats.capacity_bytes = capacity;

    if (b->data && b->capacity >= PCAP_GLOBAL_HDR_LEN) {
        put_u32_le(b->data + 0, PCAP_MAGIC);
        put_u16_le(b->data + 4, PCAP_VER_MAJOR);
        put_u16_le(b->data + 6, PCAP_VER_MINOR);
        put_u32_le(b->data + 8, 0u);
        put_u32_le(b->data + 12, 0u);
        put_u32_le(b->data + 16, PCAP_SNAPLEN);
        put_u32_le(b->data + 20, PCAP_LINKTYPE_IEEE802_11);
        b->used = PCAP_GLOBAL_HDR_LEN;
        b->stats.used_bytes = PCAP_GLOBAL_HDR_LEN;
    }
}

static bool target_matches_frame(const uint8_t target[6], const uint8_t *frame, uint32_t len, uint8_t ftype)
{
    if (ftype != 0 && ftype != 2) return false;
    if (len < 22) return false;
    return memcmp(frame + 4, target, 6) == 0 ||
           memcmp(frame + 10, target, 6) == 0 ||
           memcmp(frame + 16, target, 6) == 0;
}

static bool is_eapol_frame(const uint8_t *frame, uint32_t len, uint16_t fc, uint8_t ftype, uint8_t subtype)
{
    static const uint8_t llc_eapol[8] = {0xAA, 0xAA, 0x03, 0x00, 0x00, 0x00, 0x88, 0x8E};
    if (ftype != 2 || (fc & 0x4000u) != 0) return false;
    uint32_t hdr = 24u;
    if ((fc & 0x0300u) == 0x0300u) hdr += 6u;
    if ((subtype & 0x08u) != 0) hdr += 2u;
    if ((fc & 0x8000u) != 0) hdr += 4u;
    if (len < hdr + sizeof(llc_eapol)) return false;
    return memcmp(frame + hdr, llc_eapol, sizeof(llc_eapol)) == 0;
}

bool pcap_buf_append(pcap_buf_t *b, const uint8_t *frame, uint32_t len, uint32_t ts_sec, uint32_t ts_usec)
{
    if (!b || !b->data || b->used < PCAP_GLOBAL_HDR_LEN || !frame || len < 2) return false;

    const uint16_t fc = (uint16_t)frame[0] | ((uint16_t)frame[1] << 8);
    const uint8_t ftype = (uint8_t)((fc >> 2) & 0x03u);
    const uint8_t subtype = (uint8_t)((fc >> 4) & 0x0fu);

    const bool is_beacon = (ftype == 0 && (subtype == 8 || subtype == 5));
    const bool is_probe = (ftype == 0 && subtype == 4);
    const bool is_deauth = (ftype == 0 && (subtype == 12 || subtype == 10));
    const bool is_assoc = (ftype == 0 && (subtype == 11 || subtype <= 3));
    const bool is_eapol = is_eapol_frame(frame, len, fc, ftype, subtype);

    if (b->has_target) {
        if (!target_matches_frame(b->target_bssid, frame, len, ftype)) return false;
    }

    switch (b->mode) {
    case CAP_MODE_BEACON:
        if (!is_beacon) return false;
        break;
    case CAP_MODE_PROBE:
        if (!is_probe) return false;
        break;
    case CAP_MODE_EVENTS:
        if (!is_deauth && !is_assoc && !is_eapol) return false;
        break;
    case CAP_MODE_RAW:
    default:
        break;
    }

    const uint32_t cap_len = len > PCAP_SNAPLEN ? PCAP_SNAPLEN : len;
    if (b->used + PCAP_PKT_HDR_LEN + cap_len > b->capacity) {
        b->stats.full = true;
        b->stats.dropped_pkts++;
        return false;
    }

    if (ts_usec >= 1000000u) ts_usec = 999999u;
    uint8_t *dst = b->data + b->used;
    put_u32_le(dst + 0, ts_sec);
    put_u32_le(dst + 4, ts_usec);
    put_u32_le(dst + 8, cap_len);
    put_u32_le(dst + 12, cap_len);
    memcpy(dst + PCAP_PKT_HDR_LEN, frame, cap_len);

    b->used += PCAP_PKT_HDR_LEN + cap_len;
    b->stats.used_bytes = b->used;
    b->stats.total_pkts++;
    if (ftype == 0) b->stats.mgmt_pkts++;
    else if (ftype == 1) b->stats.ctrl_pkts++;
    else if (ftype == 2) b->stats.data_pkts++;
    if (is_beacon) b->stats.beacon_pkts++;
    if (is_probe) b->stats.probe_pkts++;
    if (is_deauth) b->stats.deauth_pkts++;
    if (is_eapol) b->stats.eapol_pkts++;
    return true;
}

static uint32_t get_u32_le(const uint8_t *src)
{
    return (uint32_t)src[0] | ((uint32_t)src[1] << 8) |
           ((uint32_t)src[2] << 16) | ((uint32_t)src[3] << 24);
}

static void extract_ssid_ie(const uint8_t *frame, uint32_t len, uint8_t subtype, char out[33])
{
    out[0] = 0;
    uint32_t off = (subtype == 8 || subtype == 5) ? 36u : (subtype == 4 ? 24u : 0u);
    if (!off || len <= off + 2u) return;
    while (off + 2u <= len) {
        uint8_t id = frame[off];
        uint8_t ie_len = frame[off + 1];
        if (off + 2u + ie_len > len) break;
        if (id == 0) {
            if (ie_len > 0 && ie_len <= 32u) {
                for (uint8_t i = 0; i < ie_len; i++) {
                    uint8_t ch = frame[off + 2u + i];
                    out[i] = (ch >= 0x20u && ch <= 0x7eu) ? (char)ch : '.';
                }
                out[ie_len] = 0;
            }
            return;
        }
        off += 2u + ie_len;
    }
}

const char *pcap_pkt_kind_name(uint8_t ftype, uint8_t subtype, uint8_t flags)
{
    if (flags & 0x01u) return "EAPOL";
    if (ftype == 0) {
        switch (subtype) {
        case 12: return "Deauth";
        case 10: return "Disassoc";
        case 8: return "Beacon";
        case 5: return "ProbeRsp";
        case 4: return "ProbeReq";
        case 11: return "Auth";
        case 0:
        case 1:
        case 2:
        case 3: return "Assoc";
        default: return "Mgmt";
        }
    }
    if (ftype == 2) return "Data";
    if (ftype == 1) return "Ctrl";
    return "Frame";
}

size_t pcap_buf_extract_recent(const pcap_buf_t *b, pcap_pkt_summary_t *out, size_t max_out)
{
    if (!b || !b->data || !out || max_out == 0 || b->used <= PCAP_GLOBAL_HDR_LEN) return 0;

    enum { RING_CAP = 64 };
    if (max_out > RING_CAP) max_out = RING_CAP;

    struct {
        uint32_t off;
        uint32_t seq;
    } all_ring[RING_CAP], rich_ring[RING_CAP];
    size_t all_head = 0, all_count = 0;
    size_t rich_head = 0, rich_count = 0;

    uint32_t pos = PCAP_GLOBAL_HDR_LEN;
    uint32_t seq = 0;
    while (pos + PCAP_PKT_HDR_LEN <= b->used) {
        uint32_t incl_len = get_u32_le(b->data + pos + 8u);
        if (incl_len == 0 || pos + PCAP_PKT_HDR_LEN + incl_len > b->used) break;
        seq++;
        all_ring[all_head % RING_CAP].off = pos;
        all_ring[all_head % RING_CAP].seq = seq;
        all_head++;
        if (all_count < max_out) all_count++;

        if (incl_len >= 2) {
            const uint8_t *frame = b->data + pos + PCAP_PKT_HDR_LEN;
            uint16_t fc = (uint16_t)frame[0] | ((uint16_t)frame[1] << 8);
            uint8_t ftype = (uint8_t)((fc >> 2) & 0x03u);
            if (ftype != 1) {
                rich_ring[rich_head % RING_CAP].off = pos;
                rich_ring[rich_head % RING_CAP].seq = seq;
                rich_head++;
                if (rich_count < max_out) rich_count++;
            }
        }
        pos += PCAP_PKT_HDR_LEN + incl_len;
    }

    const bool use_rich = rich_count > 0;
    const size_t count = use_rich ? rich_count : all_count;
    const size_t head = use_rich ? rich_head : all_head;

    for (size_t i = 0; i < count; i++) {
        size_t ridx = (head - 1u - i) % RING_CAP;
        uint32_t rec_off = use_rich ? rich_ring[ridx].off : all_ring[ridx].off;
        uint32_t rec_seq = use_rich ? rich_ring[ridx].seq : all_ring[ridx].seq;
        const uint8_t *rec = b->data + rec_off;
        uint32_t ts_sec = get_u32_le(rec + 0);
        uint32_t ts_usec = get_u32_le(rec + 4);
        uint32_t incl_len = get_u32_le(rec + 8);
        const uint8_t *frame = rec + PCAP_PKT_HDR_LEN;

        pcap_pkt_summary_t *s = &out[i];
        memset(s, 0, sizeof(*s));
        s->seq = rec_seq;
        s->ts_ms = ts_sec * 1000u + ts_usec / 1000u;
        s->len = (uint16_t)(incl_len > 0xffffu ? 0xffffu : incl_len);
        s->preview_len = (uint8_t)(incl_len > sizeof(s->preview) ? sizeof(s->preview) : incl_len);
        memcpy(s->preview, frame, s->preview_len);

        if (incl_len >= 2) {
            uint16_t fc = (uint16_t)frame[0] | ((uint16_t)frame[1] << 8);
            s->ftype = (uint8_t)((fc >> 2) & 0x03u);
            s->subtype = (uint8_t)((fc >> 4) & 0x0fu);
            if (is_eapol_frame(frame, incl_len, fc, s->ftype, s->subtype)) s->flags |= 0x01u;
            if (s->ftype == 0 && (s->subtype == 12 || s->subtype == 10)) s->flags |= 0x02u;
            if ((fc & 0x4000u) != 0) s->flags |= 0x04u;
            if (incl_len >= 10) {
                memcpy(s->addr1, frame + 4, 6);
                s->addr_count = 1;
            }
            if (incl_len >= 16) {
                memcpy(s->addr2, frame + 10, 6);
                s->addr_count = 2;
            }
            if ((s->ftype == 0 || s->ftype == 2) && incl_len >= 22) {
                memcpy(s->addr3, frame + 16, 6);
                s->addr_count = 3;
            }
            if (s->ftype == 0) extract_ssid_ie(frame, incl_len, s->subtype, s->label);
        }
    }
    return count;
}
