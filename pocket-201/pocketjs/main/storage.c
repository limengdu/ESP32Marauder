#include "storage.h"
#include "esp_err.h"
#include "nvs_flash.h"
#include <stdlib.h>
#include <string.h>

enum {
    STORAGE_MAGIC = 0x504B5354u,
    STORAGE_VERSION = 1,
    STORAGE_FLAG_AUTO_CONNECT = 1u << 0,
};

typedef struct __attribute__((packed)) {
    uint32_t magic;
    uint8_t ver;
    uint8_t count;
    uint16_t flags;
} blob_hdr_t;

_Static_assert(sizeof(blob_hdr_t) == 8, "Unexpected blob header size");
_Static_assert(sizeof(saved_ap_t) == 46, "Unexpected saved_ap_t size");
_Static_assert(sizeof(saved_sta_t) == 16, "Unexpected saved_sta_t size");
_Static_assert(sizeof(saved_probe_t) == 42, "Unexpected saved_probe_t size");
_Static_assert(sizeof(saved_cred_t) == 98, "Unexpected saved_cred_t size");
_Static_assert(sizeof(saved_link_t) == 48, "Unexpected saved_link_t size");
_Static_assert(sizeof(saved_ble_t) == 40, "Unexpected saved_ble_t size");
_Static_assert(sizeof(saved_map_pt_t) == 20, "Unexpected saved_map_pt_t size");
_Static_assert(sizeof(saved_alert_t) == 48, "Unexpected saved_alert_t size");
_Static_assert(sizeof(blob_hdr_t) + STORAGE_MAX_APS * sizeof(saved_ap_t) <= 2400, "AP blob exceeds budget");

static nvs_handle_t store_handle;
static bool store_ready;

nvs_handle_t storage_init(void)
{
    if (store_ready) return store_handle;
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        if (nvs_flash_erase() == ESP_OK) err = nvs_flash_init();
    }
    if (err == ESP_OK && nvs_open("pocketjs", NVS_READWRITE, &store_handle) == ESP_OK) {
        store_ready = true;
        return store_handle;
    }
    return 0;
}

static size_t load_blob(const char *key, size_t entry_size, void *out, size_t max_count, uint16_t *flags_out)
{
    if (flags_out) *flags_out = 0;
#ifdef POCKET_BENCH
    (void)key;
    (void)entry_size;
    (void)out;
    (void)max_count;
    return 0;
#else
    if (!store_ready || !out || max_count == 0) return 0;
    size_t required = 0;
    if (nvs_get_blob(store_handle, key, NULL, &required) != ESP_OK) return 0;
    if (required < sizeof(blob_hdr_t)) return 0;
    uint8_t *buf = malloc(required);
    if (!buf) return 0;
    size_t len = required;
    size_t result = 0;
    if (nvs_get_blob(store_handle, key, buf, &len) == ESP_OK && len == required) {
        blob_hdr_t hdr;
        memcpy(&hdr, buf, sizeof(hdr));
        if (hdr.magic == STORAGE_MAGIC && hdr.ver == STORAGE_VERSION &&
            hdr.count <= max_count &&
            sizeof(blob_hdr_t) + (size_t)hdr.count * entry_size == len) {
            if (hdr.count > 0) memcpy(out, buf + sizeof(hdr), (size_t)hdr.count * entry_size);
            if (flags_out) *flags_out = hdr.flags;
            result = hdr.count;
        }
    }
    memset(buf, 0, required);
    free(buf);
    return result;
#endif
}

static bool save_blob(const char *key, size_t entry_size, const void *items, size_t count, uint16_t flags)
{
#ifdef POCKET_BENCH
    (void)key;
    (void)entry_size;
    (void)items;
    (void)count;
    (void)flags;
    return true;
#else
    if (!store_ready) return false;
    if (count == 0 || !items) {
        esp_err_t err = nvs_erase_key(store_handle, key);
        if (err == ESP_ERR_NVS_NOT_FOUND) return true;
        return err == ESP_OK && nvs_commit(store_handle) == ESP_OK;
    }
    if (count > UINT8_MAX) count = UINT8_MAX;
    size_t total = sizeof(blob_hdr_t) + count * entry_size;
    uint8_t *buf = malloc(total);
    if (!buf) return false;
    blob_hdr_t hdr = {
        .magic = STORAGE_MAGIC,
        .ver = STORAGE_VERSION,
        .count = (uint8_t)count,
        .flags = flags,
    };
    memcpy(buf, &hdr, sizeof(hdr));
    memcpy(buf + sizeof(hdr), items, count * entry_size);
    bool ok = nvs_set_blob(store_handle, key, buf, total) == ESP_OK &&
              nvs_commit(store_handle) == ESP_OK;
    memset(buf, 0, total);
    free(buf);
    return ok;
#endif
}

static void erase_keys(const char *const *keys, size_t key_count)
{
#ifdef POCKET_BENCH
    (void)keys;
    (void)key_count;
#else
    if (!store_ready) return;
    bool erased = false;
    for (size_t i = 0; i < key_count; i++) {
        if (nvs_erase_key(store_handle, keys[i]) == ESP_OK) erased = true;
    }
    if (erased) (void)nvs_commit(store_handle);
#endif
}

size_t storage_load_aps(saved_ap_t *out, size_t max_count)
{
    size_t cap = max_count < STORAGE_MAX_APS ? max_count : STORAGE_MAX_APS;
    return load_blob("scanAps", sizeof(saved_ap_t), out, cap, NULL);
}

bool storage_save_aps(const saved_ap_t *aps, size_t count)
{
    size_t n = count < STORAGE_MAX_APS ? count : STORAGE_MAX_APS;
    return save_blob("scanAps", sizeof(saved_ap_t), aps, n, 0);
}

size_t storage_load_stations(saved_sta_t *out, size_t max_count)
{
    size_t cap = max_count < STORAGE_MAX_STATIONS ? max_count : STORAGE_MAX_STATIONS;
    return load_blob("scanStas", sizeof(saved_sta_t), out, cap, NULL);
}

bool storage_save_stations(const saved_sta_t *stations, size_t count)
{
    size_t n = count < STORAGE_MAX_STATIONS ? count : STORAGE_MAX_STATIONS;
    return save_blob("scanStas", sizeof(saved_sta_t), stations, n, 0);
}

size_t storage_load_probes(saved_probe_t *out, size_t max_count)
{
    size_t cap = max_count < STORAGE_MAX_PROBES ? max_count : STORAGE_MAX_PROBES;
    return load_blob("scanPrb", sizeof(saved_probe_t), out, cap, NULL);
}

bool storage_save_probes(const saved_probe_t *probes, size_t count)
{
    size_t n = count < STORAGE_MAX_PROBES ? count : STORAGE_MAX_PROBES;
    return save_blob("scanPrb", sizeof(saved_probe_t), probes, n, 0);
}

void storage_clear_scan(void)
{
    static const char *const keys[] = {"scanAps", "scanStas", "scanPrb"};
    erase_keys(keys, 3);
}

size_t storage_load_creds(saved_cred_t *out, size_t max_count, bool *auto_connect)
{
    uint16_t flags = 0;
    size_t cap = max_count < STORAGE_MAX_CREDS ? max_count : STORAGE_MAX_CREDS;
    size_t count = load_blob("wifiCred", sizeof(saved_cred_t), out, cap, &flags);
    for (size_t i = 0; i < count; i++) {
        out[i].ssid[sizeof(out[i].ssid) - 1] = 0;
        out[i].password[sizeof(out[i].password) - 1] = 0;
    }
    if (auto_connect) *auto_connect = count > 0 && (flags & STORAGE_FLAG_AUTO_CONNECT) != 0;
    return count;
}

bool storage_save_creds(const saved_cred_t *creds, size_t count, bool auto_connect)
{
    size_t n = count < STORAGE_MAX_CREDS ? count : STORAGE_MAX_CREDS;
    uint16_t flags = (n > 0 && auto_connect) ? STORAGE_FLAG_AUTO_CONNECT : 0;
    return save_blob("wifiCred", sizeof(saved_cred_t), creds, n, flags);
}

size_t storage_load_links(saved_link_t *out, size_t max_count)
{
    size_t cap = max_count < STORAGE_MAX_LINKS ? max_count : STORAGE_MAX_LINKS;
    size_t count = load_blob("wifiHist", sizeof(saved_link_t), out, cap, NULL);
    for (size_t i = 0; i < count; i++) out[i].name[sizeof(out[i].name) - 1] = 0;
    return count;
}

bool storage_save_links(const saved_link_t *links, size_t count)
{
    size_t n = count < STORAGE_MAX_LINKS ? count : STORAGE_MAX_LINKS;
    return save_blob("wifiHist", sizeof(saved_link_t), links, n, 0);
}

void storage_clear_links(void)
{
    static const char *const keys[] = {"wifiHist"};
    erase_keys(keys, 1);
}

size_t storage_load_ble(saved_ble_t *out, size_t max_count)
{
    size_t cap = max_count < STORAGE_MAX_BLE ? max_count : STORAGE_MAX_BLE;
    size_t count = load_blob("bleDevs", sizeof(saved_ble_t), out, cap, NULL);
    for (size_t i = 0; i < count; i++) out[i].name[sizeof(out[i].name) - 1] = 0;
    return count;
}

bool storage_save_ble(const saved_ble_t *devs, size_t count)
{
    size_t n = count < STORAGE_MAX_BLE ? count : STORAGE_MAX_BLE;
    return save_blob("bleDevs", sizeof(saved_ble_t), devs, n, 0);
}

void storage_clear_ble(void)
{
    static const char *const keys[] = {"bleDevs"};
    erase_keys(keys, 1);
}

size_t storage_load_map_pts(saved_map_pt_t *out, size_t max_count)
{
    size_t cap = max_count < STORAGE_MAX_MAP_PTS ? max_count : STORAGE_MAX_MAP_PTS;
    return load_blob("mapPts", sizeof(saved_map_pt_t), out, cap, NULL);
}

bool storage_save_map_pts(const saved_map_pt_t *pts, size_t count)
{
    size_t n = count < STORAGE_MAX_MAP_PTS ? count : STORAGE_MAX_MAP_PTS;
    return save_blob("mapPts", sizeof(saved_map_pt_t), pts, n, 0);
}

void storage_clear_map_pts(void)
{
    static const char *const keys[] = {"mapPts"};
    erase_keys(keys, 1);
}

size_t storage_load_alerts(saved_alert_t *out, size_t max_count)
{
    size_t cap = max_count < STORAGE_MAX_ALERTS ? max_count : STORAGE_MAX_ALERTS;
    return load_blob("alerts", sizeof(saved_alert_t), out, cap, NULL);
}

bool storage_save_alerts(const saved_alert_t *alerts, size_t count)
{
    size_t n = count < STORAGE_MAX_ALERTS ? count : STORAGE_MAX_ALERTS;
    return save_blob("alerts", sizeof(saved_alert_t), alerts, n, 0);
}

void storage_clear_alerts(void)
{
    static const char *const keys[] = {"alerts"};
    erase_keys(keys, 1);
}
