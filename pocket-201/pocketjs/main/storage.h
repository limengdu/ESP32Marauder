#pragma once
#include "nvs.h"
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum {
    STORAGE_MAX_APS = 48,
    STORAGE_MAX_STATIONS = 64,
    STORAGE_MAX_PROBES = 32,
    STORAGE_MAX_CREDS = 4,
    STORAGE_MAX_LINKS = 12,
    STORAGE_MAX_BLE = 32,
    STORAGE_MAX_MAP_PTS = 48,
    STORAGE_MAX_ALERTS = 24,
};

typedef struct __attribute__((packed)) {
    uint8_t bssid[6];
    char ssid[33];
    uint8_t channel;
    int8_t rssi;
    uint8_t auth;
    uint8_t selected;
    uint8_t stations;
    uint16_t frames;
} saved_ap_t;

typedef struct __attribute__((packed)) {
    uint8_t ap_bssid[6];
    uint8_t mac[6];
    int8_t rssi;
    uint8_t reserved;
    uint16_t frames;
} saved_sta_t;

typedef struct __attribute__((packed)) {
    char ssid[33];
    uint8_t mac[6];
    int8_t rssi;
    uint16_t count;
} saved_probe_t;

typedef struct __attribute__((packed)) {
    char ssid[33];
    char password[65];
} saved_cred_t;

typedef struct __attribute__((packed)) {
    char name[33];
    uint8_t band;
    uint8_t channel;
    int8_t rssi;
    uint32_t ip;
    uint32_t gateway;
    uint32_t mask;
} saved_link_t;

typedef struct __attribute__((packed)) {
    uint8_t addr[6];
    uint8_t addr_type;
    int8_t rssi;
    char name[32];
} saved_ble_t;

typedef struct __attribute__((packed)) {
    uint8_t bssid[6];
    uint8_t mode;
    int8_t rssi;
    int32_t x_e6;
    int32_t y_e6;
    uint32_t ts;
} saved_map_pt_t;

typedef struct __attribute__((packed)) {
    uint8_t kind;
    uint8_t channel;
    int8_t rssi;
    uint8_t reserved;
    uint16_t count;
    uint32_t ts;
    uint8_t mac[6];
    char label[32];
} saved_alert_t;

nvs_handle_t storage_init(void);

size_t storage_load_aps(saved_ap_t *out, size_t max_count);
bool storage_save_aps(const saved_ap_t *aps, size_t count);
size_t storage_load_stations(saved_sta_t *out, size_t max_count);
bool storage_save_stations(const saved_sta_t *stations, size_t count);
size_t storage_load_probes(saved_probe_t *out, size_t max_count);
bool storage_save_probes(const saved_probe_t *probes, size_t count);
void storage_clear_scan(void);

size_t storage_load_creds(saved_cred_t *out, size_t max_count, bool *auto_connect);
bool storage_save_creds(const saved_cred_t *creds, size_t count, bool auto_connect);

size_t storage_load_links(saved_link_t *out, size_t max_count);
bool storage_save_links(const saved_link_t *links, size_t count);
void storage_clear_links(void);

size_t storage_load_ble(saved_ble_t *out, size_t max_count);
bool storage_save_ble(const saved_ble_t *devs, size_t count);
void storage_clear_ble(void);

size_t storage_load_map_pts(saved_map_pt_t *out, size_t max_count);
bool storage_save_map_pts(const saved_map_pt_t *pts, size_t count);
void storage_clear_map_pts(void);

size_t storage_load_alerts(saved_alert_t *out, size_t max_count);
bool storage_save_alerts(const saved_alert_t *alerts, size_t count);
void storage_clear_alerts(void);
