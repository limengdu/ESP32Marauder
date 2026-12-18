#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef enum {
    BLE_TAG_NONE = 0,
    BLE_TAG_AIRTAG = 1,
    BLE_TAG_FLIPPER = 2,
    BLE_TAG_SKIMMER = 3,
    BLE_TAG_AUDIO = 4,
} ble_tag_t;

typedef struct {
    char name[32];
    uint16_t mfg_id;
    uint16_t svc_uuid;
    uint8_t tag;
    bool has_name;
    bool has_mfg;
    bool has_svc;
} ble_adv_info_t;

void ble_adv_parse(const uint8_t *data, size_t len, ble_adv_info_t *out);
const char *ble_vendor_name(uint16_t mfg_id);
