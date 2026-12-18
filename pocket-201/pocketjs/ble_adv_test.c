#include "main/ble_adv.h"

#include <assert.h>
#include <stdio.h>
#include <string.h>

int main(void)
{
    ble_adv_info_t info;

    /* 1. Shortened name overwritten by complete local name, with non-ASCII stripped & trailing space trimmed. */
    const uint8_t pkt_names[] = {
        4, 0x08, 'D', 'e', 'v',
        11, 0x09, 'M', 'y', ' ', 'W', 'a', 't', 'c', 'h', 0x01, ' ',
    };
    ble_adv_parse(pkt_names, sizeof(pkt_names), &info);
    assert(info.has_name);
    assert(strcmp(info.name, "My Watch") == 0);
    assert(info.tag == BLE_TAG_NONE);

    /* 2. Apple Find My / AirTag manufacturer payload (0x004C + subtype 0x12). */
    const uint8_t pkt_airtag[] = {
        6, 0xFF, 0x4C, 0x00, 0x12, 0x19, 0x00,
    };
    ble_adv_parse(pkt_airtag, sizeof(pkt_airtag), &info);
    assert(info.has_mfg && info.mfg_id == 0x004C);
    assert(info.tag == BLE_TAG_AIRTAG);
    assert(strcmp(ble_vendor_name(info.mfg_id), "Apple") == 0);

    /* 3. Apple AirPods / Audio proximity (0x004C + subtype 0x07). */
    const uint8_t pkt_audio[] = {
        6, 0xFF, 0x4C, 0x00, 0x07, 0x19, 0x0E,
    };
    ble_adv_parse(pkt_audio, sizeof(pkt_audio), &info);
    assert(info.tag == BLE_TAG_AUDIO);

    /* 4. Flipper Zero 16-bit Service UUID (0x3081) + Flipper name. */
    const uint8_t pkt_flipper[] = {
        3, 0x02, 0x81, 0x30,
        13, 0x09, 'F', 'l', 'i', 'p', 'p', 'e', 'r', ' ', 'T', 'e', 's', 't',
    };
    ble_adv_parse(pkt_flipper, sizeof(pkt_flipper), &info);
    assert(info.has_svc && info.svc_uuid == 0x3081);
    assert(info.tag == BLE_TAG_FLIPPER);
    assert(strcmp(info.name, "Flipper Test") == 0);

    /* 5. Skimmer pattern by name (HC-05) and service UUID (DULT 0xFCB2). */
    const uint8_t pkt_skim[] = {
        6, 0x09, 'H', 'C', '-', '0', '5',
    };
    ble_adv_parse(pkt_skim, sizeof(pkt_skim), &info);
    assert(info.tag == BLE_TAG_SKIMMER);

    const uint8_t pkt_dult[] = {
        4, 0x16, 0xB2, 0xFC, 0x01,
    };
    ble_adv_parse(pkt_dult, sizeof(pkt_dult), &info);
    assert(info.tag == BLE_TAG_AIRTAG);

    /* 6. Vendor mapping + truncated/malformed guard. */
    assert(strcmp(ble_vendor_name(0x02E5), "Espressif") == 0);
    assert(strcmp(ble_vendor_name(0x9999), "") == 0);

    const uint8_t bad_pkt[] = { 10, 0x09, 'A', 'B' };
    ble_adv_parse(bad_pkt, sizeof(bad_pkt), &info);
    assert(!info.has_name && info.tag == BLE_TAG_NONE);

    puts("BLE ADV parser tests passed");
    return 0;
}
