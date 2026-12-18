#include "lan_util.h"
#include <string.h>

static uint32_t read_be32(uint32_t v)
{
#if defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_BIG_ENDIAN__
    return v;
#else
    return ((v & 0x000000FFu) << 24) |
           ((v & 0x0000FF00u) << 8) |
           ((v & 0x00FF0000u) >> 8) |
           ((v & 0xFF000000u) >> 24);
#endif
}

bool lan_calc_subnet(uint32_t ip_be, uint32_t mask_be, uint32_t *start_host_out, uint32_t *end_host_out)
{
    if (!start_host_out || !end_host_out) return false;
    uint32_t ip_h = read_be32(ip_be);
    uint32_t mask_h = read_be32(mask_be);
    if (!ip_h || !mask_h) return false;

    /* Reject non-contiguous masks (RFC 950 / RFC 4632). */
    uint32_t inv = ~mask_h;
    if ((inv & (inv + 1u)) != 0) return false;

    /* Require at least a /30 subnet (inv >= 3). */
    if (inv < 3u) return false;

    if (inv > 255u) {
        /* Clamp large subnets (/16, /20, etc.) to the active /24 to finish within ~5 s. */
        uint32_t base24 = ip_h & 0xFFFFFF00u;
        *start_host_out = base24 + 1u;
        *end_host_out = base24 + 254u;
        return true;
    }

    uint32_t net = ip_h & mask_h;
    uint32_t bcast = net | inv;
    if (bcast <= net + 1u) return false;
    *start_host_out = net + 1u;
    *end_host_out = bcast - 1u;
    return true;
}

typedef struct {
    uint8_t oui[3];
    const char *name;
} lan_oui_t;

static const lan_oui_t OUI_TABLE[] = {
    {{0x00, 0x03, 0x93}, "Apple"},
    {{0x28, 0xCF, 0xE9}, "Apple"},
    {{0x3C, 0x22, 0xFB}, "Apple"},
    {{0x88, 0x66, 0x5A}, "Apple"},
    {{0xA4, 0x83, 0xE7}, "Apple"},
    {{0xF0, 0x18, 0x98}, "Apple"},
    {{0x24, 0x0A, 0xC4}, "Espressif"},
    {{0x30, 0xAE, 0xA4}, "Espressif"},
    {{0x7C, 0x9E, 0xBD}, "Espressif"},
    {{0xA0, 0xB7, 0x65}, "Espressif"},
    {{0xD0, 0xCF, 0x13}, "Espressif"},
    {{0xDC, 0xDA, 0x0C}, "Espressif"},
    {{0x00, 0x9E, 0xC8}, "Xiaomi"},
    {{0x28, 0x6C, 0x07}, "Xiaomi"},
    {{0x64, 0x09, 0x80}, "Xiaomi"},
    {{0x7C, 0x49, 0xEB}, "Xiaomi"},
    {{0x00, 0xE0, 0xFC}, "Huawei"},
    {{0x48, 0x46, 0xFB}, "Huawei"},
    {{0x80, 0xB6, 0x86}, "Huawei"},
    {{0x14, 0xCF, 0x92}, "TP-Link"},
    {{0x50, 0xC7, 0xBF}, "TP-Link"},
    {{0xB0, 0xBE, 0x76}, "TP-Link"},
    {{0x00, 0x12, 0xFB}, "Samsung"},
    {{0x50, 0x01, 0xBB}, "Samsung"},
    {{0x8C, 0x77, 0x12}, "Samsung"},
    {{0x00, 0x1B, 0x21}, "Intel"},
    {{0x3C, 0x97, 0x0E}, "Intel"},
    {{0xA4, 0x4C, 0xC8}, "Intel"},
    {{0xB8, 0x27, 0xEB}, "Raspberry Pi"},
    {{0xDC, 0xA6, 0x32}, "Raspberry Pi"},
    {{0xE4, 0x5F, 0x01}, "Raspberry Pi"},
    {{0x24, 0x5A, 0x4C}, "Ubiquiti"},
    {{0x74, 0x83, 0xC2}, "Ubiquiti"},
    {{0x04, 0xD4, 0xC4}, "ASUS"},
    {{0x2C, 0xFD, 0xA1}, "ASUS"},
    {{0x20, 0x4E, 0x7F}, "Netgear"},
    {{0x3C, 0x5A, 0xB4}, "Google"},
    {{0xF4, 0xF5, 0xD8}, "Google"},
    {{0x44, 0x65, 0x0D}, "Amazon"},
    {{0x00, 0xE0, 0x4C}, "Realtek"},
    {{0x00, 0x0C, 0x43}, "MediaTek"},
    {{0x00, 0x11, 0x32}, "Synology"},
    {{0xC0, 0x56, 0xE3}, "Hikvision"},
    {{0x10, 0xD5, 0x61}, "Tuya"},
    {{0x00, 0x0E, 0x58}, "Sonos"},
    {{0x00, 0x1C, 0x62}, "LG"},
    {{0x00, 0x1D, 0xBA}, "Sony"},
    {{0xD4, 0xBE, 0xD9}, "Dell"},
    {{0x54, 0xEE, 0x75}, "Lenovo"},
    {{0x2C, 0xCF, 0x67}, "Raspberry Pi"},
    {{0x30, 0xC5, 0x99}, "TP-Link"},
    {{0x10, 0xBD, 0xA3}, "Apple"},
    {{0xD0, 0x11, 0xE5}, "Apple"},
    {{0xF4, 0x0F, 0x24}, "Apple"},
    {{0xE8, 0x9F, 0x80}, "Espressif"},
    {{0x40, 0x31, 0x3C}, "Xiaomi"},
    {{0x50, 0xEC, 0x50}, "Xiaomi"},
    {{0x28, 0x39, 0x5E}, "Samsung"},
    {{0xEC, 0x71, 0xDB}, "Reolink"},
    {{0x3C, 0xEF, 0x8C}, "Dahua"},
    {{0xA4, 0x14, 0x37}, "Hikvision"},
    {{0x98, 0xE7, 0x43}, "Dell"},
    {{0x00, 0x50, 0xF2}, "Microsoft"},
    {{0x4C, 0xBD, 0x8F}, "Hikvision"},
    {{0xBC, 0xAD, 0x28}, "Hikvision"},
    {{0x18, 0x68, 0xCB}, "Hikvision"},
    {{0xA0, 0xBD, 0x1D}, "Dahua"},
    {{0xE0, 0x50, 0x8B}, "Dahua"},
    {{0x58, 0x10, 0x8C}, "EZVIZ"},
    {{0x68, 0x6D, 0xBC}, "EZVIZ"},
    {{0x2C, 0xAA, 0x8E}, "Wyze"},
    {{0x7C, 0x78, 0xB2}, "Wyze"},
    {{0x78, 0x11, 0xDC}, "Xiaomi"},
    {{0x54, 0x48, 0xE6}, "Aqara"},
    {{0x00, 0x40, 0x8C}, "Axis"},
    {{0xAC, 0xCC, 0x8E}, "Axis"},
    {{0x6C, 0xF1, 0x7E}, "Uniview"},
    {{0x48, 0xEA, 0x63}, "Uniview"},
};

const char *lan_oui_vendor(const uint8_t mac[6])
{
    if (!mac) return "";
    uint8_t sum = (uint8_t)(mac[0] | mac[1] | mac[2] | mac[3] | mac[4] | mac[5]);
    if (sum == 0) return "";
    if ((mac[0] & 0x02u) != 0) return "Private";
    for (size_t i = 0; i < sizeof(OUI_TABLE) / sizeof(OUI_TABLE[0]); i++) {
        if (OUI_TABLE[i].oui[0] == mac[0] &&
            OUI_TABLE[i].oui[1] == mac[1] &&
            OUI_TABLE[i].oui[2] == mac[2]) {
            return OUI_TABLE[i].name;
        }
    }
    return "";
}

bool lan_is_camera_vendor(const char *vendor)
{
    if (!vendor || !vendor[0]) return false;
    return strcmp(vendor, "Hikvision") == 0 ||
           strcmp(vendor, "Dahua") == 0 ||
           strcmp(vendor, "Reolink") == 0 ||
           strcmp(vendor, "EZVIZ") == 0 ||
           strcmp(vendor, "Wyze") == 0 ||
           strcmp(vendor, "Axis") == 0 ||
           strcmp(vendor, "Uniview") == 0;
}

uint16_t lan_icmp_checksum(const uint8_t *data, size_t len)
{
    uint32_t sum = 0;
    size_t i = 0;
    while (i + 1 < len) {
        sum += ((uint32_t)data[i] << 8) | data[i + 1];
        i += 2;
    }
    if (i < len) sum += (uint32_t)data[i] << 8;
    while (sum >> 16) sum = (sum & 0xFFFFu) + (sum >> 16);
    return (uint16_t)(~sum & 0xFFFFu);
}

size_t lan_build_icmp_echo(uint8_t *buf, size_t cap, uint16_t id, uint16_t seq, const uint8_t *payload, size_t payload_len)
{
    const size_t total = 8 + payload_len;
    if (!buf || cap < total || (payload_len > 0 && !payload)) return 0;
    buf[0] = 8; /* ICMP Echo Request */
    buf[1] = 0;
    buf[2] = 0;
    buf[3] = 0;
    buf[4] = (uint8_t)(id >> 8);
    buf[5] = (uint8_t)(id & 0xFFu);
    buf[6] = (uint8_t)(seq >> 8);
    buf[7] = (uint8_t)(seq & 0xFFu);
    if (payload_len > 0) memcpy(buf + 8, payload, payload_len);
    uint16_t csum = lan_icmp_checksum(buf, total);
    buf[2] = (uint8_t)(csum >> 8);
    buf[3] = (uint8_t)(csum & 0xFFu);
    return total;
}

bool lan_parse_icmp_reply(const uint8_t *pkt, size_t len, uint16_t expected_id, uint16_t *seq_out)
{
    if (!pkt || len < 8) return false;
    size_t off = 0;
    if (len >= 28 && (pkt[0] >> 4) == 4) {
        size_t ihl = (size_t)(pkt[0] & 0x0Fu) * 4u;
        if (ihl < 20 || ihl + 8 > len) return false;
        if (pkt[9] != 1) return false; /* IPPROTO_ICMP */
        off = ihl;
    }
    const uint8_t *icmp = pkt + off;
    if (icmp[0] != 0 || icmp[1] != 0) return false; /* ICMP Echo Reply */
    uint16_t id = (uint16_t)(((uint16_t)icmp[4] << 8) | icmp[5]);
    if (id != expected_id) return false;
    if (seq_out) *seq_out = (uint16_t)(((uint16_t)icmp[6] << 8) | icmp[7]);
    return true;
}
