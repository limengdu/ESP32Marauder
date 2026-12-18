#include "ble_adv.h"

#include <string.h>

static uint16_t read_le16(const uint8_t *p)
{
    return (uint16_t)p[0] | ((uint16_t)p[1] << 8);
}

static void copy_name(char dst[32], const uint8_t *src, size_t len)
{
    size_t n = 0;
    for (size_t i = 0; i < len && n < 31; i++) {
        uint8_t c = src[i];
        if (c >= 0x20 && c <= 0x7E) dst[n++] = (char)c;
    }
    while (n > 0 && dst[n - 1] == ' ') n--;
    dst[n] = 0;
}

static bool has_prefix(const char *str, const char *prefix)
{
    return strncmp(str, prefix, strlen(prefix)) == 0;
}

static void check_uuid_tag(uint16_t uuid, ble_adv_info_t *out)
{
    if (!out->has_svc) {
        out->svc_uuid = uuid;
        out->has_svc = true;
    }
    if (uuid == 0x3081 || uuid == 0x3082 || uuid == 0x3083) {
        out->tag = BLE_TAG_FLIPPER;
    } else if ((uuid == 0xFD44 || uuid == 0xFCB2 || uuid == 0xFEED || uuid == 0xFD5A) && out->tag == BLE_TAG_NONE) {
        out->tag = BLE_TAG_AIRTAG;
    }
}

void ble_adv_parse(const uint8_t *data, size_t len, ble_adv_info_t *out)
{
    if (!out) return;
    memset(out, 0, sizeof(*out));
    if (!data || len == 0) return;

    size_t i = 0;
    while (i + 1 < len) {
        uint8_t ad_len = data[i];
        if (ad_len == 0) break;
        if (i + 1 + ad_len > len) break;

        uint8_t ad_type = data[i + 1];
        const uint8_t *payload = &data[i + 2];
        size_t plen = (size_t)(ad_len - 1);

        if (ad_type == 0x09 || (ad_type == 0x08 && !out->has_name)) {
            char tmp[32];
            copy_name(tmp, payload, plen);
            if (tmp[0]) {
                memcpy(out->name, tmp, sizeof(out->name));
                out->has_name = true;
            }
        } else if (ad_type == 0xFF && plen >= 2) {
            uint16_t id = read_le16(payload);
            if (!out->has_mfg) {
                out->mfg_id = id;
                out->has_mfg = true;
            }
            if (id == 0x004C && plen >= 3) {
                uint8_t sub = payload[2];
                if (sub == 0x12) {
                    out->tag = BLE_TAG_AIRTAG;
                } else if (sub == 0x07 && out->tag == BLE_TAG_NONE) {
                    out->tag = BLE_TAG_AUDIO;
                }
            }
        } else if ((ad_type == 0x02 || ad_type == 0x03) && plen >= 2) {
            for (size_t k = 0; k + 1 < plen; k += 2) {
                check_uuid_tag(read_le16(payload + k), out);
            }
        } else if (ad_type == 0x16 && plen >= 2) {
            check_uuid_tag(read_le16(payload), out);
        }

        i += (size_t)ad_len + 1U;
    }

    if (out->has_name) {
        if (has_prefix(out->name, "Flipper")) {
            out->tag = BLE_TAG_FLIPPER;
        } else if (has_prefix(out->name, "HC-03") ||
                   has_prefix(out->name, "HC-05") ||
                   has_prefix(out->name, "HC-06") ||
                   has_prefix(out->name, "HC-08") ||
                   has_prefix(out->name, "RNBT-")) {
            out->tag = BLE_TAG_SKIMMER;
        }
    }
}

const char *ble_vendor_name(uint16_t mfg_id)
{
    switch (mfg_id) {
    case 0x004C: return "Apple";
    case 0x0006: return "Microsoft";
    case 0x0075: return "Samsung";
    case 0x00E0: return "Google";
    case 0x038F: return "Xiaomi";
    case 0x027D: return "Huawei";
    case 0x0059: return "Nordic";
    case 0x02E5: return "Espressif";
    case 0x012D: return "Sony";
    case 0x009E: return "Bose";
    case 0x0087: return "Garmin";
    case 0x067C: return "Tile";
    case 0x079A: return "Oppo";
    default: return "";
    }
}
