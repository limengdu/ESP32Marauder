#include "csi.h"
#include "network.h"
#include "scanner.h"
#include "storage.h"
#include "zigbee.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "lwip/inet.h"
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>

enum { OFF, JOINING, ONLINE, FAILED, UNAVAILABLE };
static atomic_int state;
static esp_netif_t *station;
static int64_t deadline;
static bool initialized, started;

static saved_cred_t creds[STORAGE_MAX_CREDS];
static size_t cred_count;
static bool auto_connect;

static saved_link_t links[STORAGE_MAX_LINKS];
static size_t link_count;

static char pending_ssid[33];
static char pending_pass[65];
static bool pending_has_cred, saved_this_session;
static bool resume_after_radio, pending_resume;

static void wipe_bytes(void *ptr, size_t len)
{
    volatile uint8_t *p = (volatile uint8_t *)ptr;
    for (size_t i = 0; i < len; i++) p[i] = 0;
}

static void on_event(void *arg, esp_event_base_t base, int32_t event, void *data)
{
    if (base == IP_EVENT && event == IP_EVENT_STA_GOT_IP) {
        int expected = JOINING;
        atomic_compare_exchange_strong(&state, &expected, ONLINE);
    } else if (base == IP_EVENT && event == IP_EVENT_STA_LOST_IP) {
        int expected = ONLINE;
        atomic_compare_exchange_strong(&state, &expected, FAILED);
    } else if (base == WIFI_EVENT && event == WIFI_EVENT_STA_DISCONNECTED) {
        if (state == JOINING || state == ONLINE) state = FAILED;
    }
}

bool network_init(void)
{
    if (initialized) return true;
    if (state == UNAVAILABLE) return false;
    wifi_init_config_t config = WIFI_INIT_CONFIG_DEFAULT();
    config.nvs_enable = 0;
#if CONFIG_ESP_WIFI_CSI_ENABLED
    config.csi_enable = 1;
#endif
    if (esp_netif_init() != ESP_OK || esp_event_loop_create_default() != ESP_OK ||
        !(station = esp_netif_create_default_wifi_sta()) || esp_wifi_init(&config) != ESP_OK ||
        esp_wifi_set_storage(WIFI_STORAGE_RAM) != ESP_OK || esp_wifi_set_mode(WIFI_MODE_STA) != ESP_OK ||
        esp_event_handler_register(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, on_event, NULL) != ESP_OK ||
        esp_event_handler_register(IP_EVENT, IP_EVENT_STA_LOST_IP, on_event, NULL) != ESP_OK ||
        esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, on_event, NULL) != ESP_OK) {
        state = UNAVAILABLE;
        return false;
    }
    (void)esp_wifi_set_band_mode(WIFI_BAND_MODE_AUTO);
    initialized = true;
    return true;
}

static void stop_station(int result)
{
    state = result;
    if (!started) return;
    esp_wifi_stop();
    wifi_config_t empty = {0};
    esp_wifi_set_config(WIFI_IF_STA, &empty);
    started = false;
}

bool network_acquire_radio(void)
{
    if (!network_init()) return false;
    if (state == JOINING || state == ONLINE || pending_resume) {
        resume_after_radio = true;
        pending_resume = false;
        if (state == JOINING || state == ONLINE) esp_wifi_disconnect();
        state = OFF;
    } else if (state == FAILED) {
        state = OFF;
    }
    if (!started) {
        wifi_config_t empty = {0};
        esp_wifi_set_config(WIFI_IF_STA, &empty);
        if (esp_wifi_start() != ESP_OK) return false;
        started = true;
    }
    (void)esp_wifi_set_band_mode(WIFI_BAND_MODE_AUTO);
    (void)esp_wifi_set_ps(WIFI_PS_NONE);
    return true;
}

void network_release_radio(void)
{
    if (state == OFF && started) {
        esp_wifi_stop();
        started = false;
    }
    if (resume_after_radio) {
        resume_after_radio = false;
        pending_resume = true;
    }
}

bool network_suspend_for_154(void)
{
    if (!initialized) return true;
    if (state == JOINING || state == ONLINE || pending_resume) {
        resume_after_radio = true;
        pending_resume = false;
        if (state == JOINING || state == ONLINE) esp_wifi_disconnect();
        state = OFF;
    } else if (state == FAILED) {
        state = OFF;
    }
    if (started) {
        esp_wifi_stop();
        started = false;
    }
    return true;
}

void network_resume_after_154(void)
{
    if (resume_after_radio) {
        resume_after_radio = false;
        pending_resume = true;
    }
}

static JSValue address(JSContext *js, const esp_ip4_addr_t *addr)
{
    char text[16];
    snprintf(text, sizeof(text), IPSTR, IP2STR(addr));
    return JS_NewString(js, text);
}

static bool read_active_link(saved_link_t *out)
{
    wifi_ap_record_t ap;
    wifi_band_t band;
    esp_netif_ip_info_t ip;
    if (esp_wifi_sta_get_ap_info(&ap) != ESP_OK ||
        esp_wifi_get_band(&band) != ESP_OK || (band != WIFI_BAND_2G && band != WIFI_BAND_5G) ||
        esp_netif_get_ip_info(station, &ip) != ESP_OK ||
        !ip.ip.addr || state != ONLINE) {
        return false;
    }
    memset(out, 0, sizeof(*out));
    size_t slen = strnlen((const char *)ap.ssid, 32);
    memcpy(out->name, ap.ssid, slen);
    out->name[slen] = 0;
    out->band = (band == WIFI_BAND_5G) ? 1 : 0;
    out->channel = ap.primary;
    out->rssi = ap.rssi;
    out->ip = ip.ip.addr;
    out->gateway = ip.gw.addr;
    out->mask = ip.netmask.addr;
    return true;
}

static JSValue link_to_js(JSContext *js, const saved_link_t *item)
{
    JSValue link = JS_NewObject(js);
    JS_SetPropertyStr(js, link, "name", JS_NewStringLen(js, item->name, strnlen(item->name, 32)));
    JS_SetPropertyStr(js, link, "band", JS_NewString(js, item->band ? "5G" : "2.4G"));
    JS_SetPropertyStr(js, link, "channel", JS_NewInt32(js, item->channel));
    if (item->rssi < 0 && item->rssi > -127)
        JS_SetPropertyStr(js, link, "rssi", JS_NewInt32(js, item->rssi));
    esp_ip4_addr_t ip = {.addr = item->ip};
    esp_ip4_addr_t gw = {.addr = item->gateway};
    esp_ip4_addr_t mask = {.addr = item->mask};
    JS_SetPropertyStr(js, link, "ip", address(js, &ip));
    if (item->gateway) JS_SetPropertyStr(js, link, "gateway", address(js, &gw));
    JS_SetPropertyStr(js, link, "mask", address(js, &mask));
    return link;
}

static void publish_saved_network(JSContext *js, JSValue board)
{
    JSValue ssids = JS_NewArray(js);
    for (size_t i = 0; i < cred_count; i++) {
        JS_SetPropertyUint32(js, ssids, (uint32_t)i,
                             JS_NewStringLen(js, creds[i].ssid, strnlen(creds[i].ssid, 32)));
    }
    JS_SetPropertyStr(js, board, "savedSsids", ssids);

    JSValue hist = JS_NewArray(js);
    for (size_t i = 0; i < link_count; i++) {
        JS_SetPropertyUint32(js, hist, (uint32_t)i, link_to_js(js, &links[i]));
    }
    JS_SetPropertyStr(js, board, "savedLinks", hist);
}

static bool take_text(JSContext *js, JSValue board, const char *name, char *dest, size_t max, size_t min)
{
    JSValue value = JS_GetPropertyStr(js, board, name);
    JS_SetPropertyStr(js, board, name, JS_NewString(js, ""));
    size_t size = 0;
    const char *text = JS_ToCStringLen(js, &size, value);
    bool valid = text && size <= max && size >= min && !memchr(text, 0, size);
    if (valid) {
        memcpy(dest, text, size);
        dest[size] = 0;
    }
    JS_FreeCString(js, text);
    JS_FreeValue(js, value);
    return valid;
}

static void connect_with_cred(const char *ssid, const char *password)
{
    size_t slen = ssid ? strnlen(ssid, 32) : 0;
    size_t plen = password ? strnlen(password, 63) : 0;
    if (slen == 0 || plen < 8) {
        state = FAILED;
        return;
    }
    if (!network_init()) return;

    scanner_stop();
    csi_stop();
    zigbee_stop();
    resume_after_radio = false;
    pending_resume = false;
    stop_station(OFF);
    saved_this_session = false;
    memset(pending_ssid, 0, sizeof(pending_ssid));
    memcpy(pending_ssid, ssid, slen);
    wipe_bytes(pending_pass, sizeof(pending_pass));
    memcpy(pending_pass, password, plen);
    pending_has_cred = true;

    wifi_config_t config = {0};
    memcpy(config.sta.ssid, pending_ssid, slen);
    memcpy(config.sta.password, pending_pass, plen);
    config.sta.threshold.authmode = WIFI_AUTH_WPA2_PSK;
    config.sta.sae_pwe_h2e = WPA3_SAE_PWE_BOTH;

    state = JOINING;
    deadline = esp_timer_get_time() + 20000000;
    started = esp_wifi_set_config(WIFI_IF_STA, &config) == ESP_OK && esp_wifi_start() == ESP_OK;
    if (started) (void)esp_wifi_set_band_mode(WIFI_BAND_MODE_AUTO);
    if (!started || esp_wifi_connect() != ESP_OK) stop_station(FAILED);
    wipe_bytes(config.sta.password, sizeof(config.sta.password));
}

static void connect_station(JSContext *js, JSValue board)
{
    char ssid[33] = {0};
    char pass[65] = {0};
    bool valid = take_text(js, board, "networkName", ssid, 32, 1);
    valid &= take_text(js, board, "networkKey", pass, 63, 8);
    if (valid) connect_with_cred(ssid, pass);
    else state = FAILED;
    wipe_bytes(pass, sizeof(pass));
}

static void connect_saved_station(JSContext *js, JSValue board)
{
    char ssid[33] = {0};
    if (!take_text(js, board, "networkName", ssid, 32, 1)) {
        state = FAILED;
        return;
    }
    for (size_t i = 0; i < cred_count; i++) {
        if (strcmp(creds[i].ssid, ssid) == 0) {
            connect_with_cred(creds[i].ssid, creds[i].password);
            return;
        }
    }
    state = FAILED;
}

static void upsert_cred_and_save(const char *ssid, const char *pass)
{
    size_t slen = strnlen(ssid, 32);
    size_t plen = strnlen(pass, 63);
    if (!slen || plen < 8) return;
    int match = -1;
    for (size_t i = 0; i < cred_count; i++) {
        if (strcmp(creds[i].ssid, ssid) == 0) {
            match = (int)i;
            break;
        }
    }
    if (match < 0) {
        size_t move_cnt = cred_count < STORAGE_MAX_CREDS ? cred_count : STORAGE_MAX_CREDS - 1;
        if (move_cnt) memmove(&creds[1], &creds[0], move_cnt * sizeof(saved_cred_t));
        if (cred_count < STORAGE_MAX_CREDS) cred_count++;
    } else if (match > 0) {
        saved_cred_t tmp = creds[match];
        memmove(&creds[1], &creds[0], (size_t)match * sizeof(saved_cred_t));
        creds[0] = tmp;
    }
    memset(&creds[0], 0, sizeof(creds[0]));
    memcpy(creds[0].ssid, ssid, slen);
    memcpy(creds[0].password, pass, plen);
    auto_connect = true;
    (void)storage_save_creds(creds, cred_count, auto_connect);
}

static void upsert_link_and_save(const saved_link_t *item)
{
    if (!item->name[0]) return;
    int match = -1;
    for (size_t i = 0; i < link_count; i++) {
        if (links[i].band == item->band && strcmp(links[i].name, item->name) == 0) {
            match = (int)i;
            break;
        }
    }
    if (match < 0) {
        size_t move_cnt = link_count < STORAGE_MAX_LINKS ? link_count : STORAGE_MAX_LINKS - 1;
        if (move_cnt) memmove(&links[1], &links[0], move_cnt * sizeof(saved_link_t));
        if (link_count < STORAGE_MAX_LINKS) link_count++;
    } else if (match > 0) {
        memmove(&links[1], &links[0], (size_t)match * sizeof(saved_link_t));
    }
    links[0] = *item;
    (void)storage_save_links(links, link_count);
}

void network_restore(JSContext *js, JSValue board)
{
    cred_count = storage_load_creds(creds, STORAGE_MAX_CREDS, &auto_connect);
    link_count = storage_load_links(links, STORAGE_MAX_LINKS);
    saved_ble_t ble_tmp[1];
    size_t ble_n = storage_load_ble(ble_tmp, 1);
    printf("C5 NVS net creds=%u links=%u ble=%u auto=%d\n",
           (unsigned)cred_count, (unsigned)link_count, (unsigned)ble_n, (int)auto_connect);
    publish_saved_network(js, board);
    if (auto_connect && cred_count > 0 && creds[0].ssid[0]) {
        connect_with_cred(creds[0].ssid, creds[0].password);
    }
}

void network_update(JSContext *js, JSValue board, bool ui_busy)
{
    JSValue value = JS_GetPropertyStr(js, board, "networkAction");
    int32_t action = 0;
    if (JS_IsNumber(value)) JS_ToInt32(js, &action, value);
    JS_FreeValue(js, value);
    if (action) JS_SetPropertyStr(js, board, "networkAction", JS_NewInt32(js, 0));

    if (action == 1) {
        connect_station(js, board);
    } else if (action == 2) {
        resume_after_radio = false;
        pending_resume = false;
        stop_station(OFF);
        wipe_bytes(pending_pass, sizeof(pending_pass));
        pending_has_cred = false;
        saved_this_session = false;
        if (auto_connect) {
            auto_connect = false;
            (void)storage_save_creds(creds, cred_count, false);
        }
    } else if (action == 3) {
        connect_saved_station(js, board);
    } else if (action == 4) {
        saved_link_t active_link;
        if (state == ONLINE && read_active_link(&active_link)) {
            links[0] = active_link;
            link_count = 1;
            (void)storage_save_links(links, 1);
        } else {
            link_count = 0;
            storage_clear_links();
        }
        publish_saved_network(js, board);
    }

    if (pending_resume && state == OFF) {
        pending_resume = false;
        if (auto_connect && cred_count > 0 && creds[0].ssid[0]) {
            connect_with_cred(creds[0].ssid, creds[0].password);
        }
    }

    if (started && (state == FAILED || (state == JOINING && esp_timer_get_time() > deadline)))
        stop_station(FAILED);

    static int64_t next;
    const int status = state;
    int64_t now = esp_timer_get_time();
    if (status != ONLINE || action == 1 || action == 2 || action == 3) {
        saved_this_session = false;
        if (next) JS_SetPropertyStr(js, board, "link", JS_NULL);
        next = 0;
    } else if (!ui_busy && now >= next) {
        saved_link_t cur;
        if (read_active_link(&cur)) {
            JS_SetPropertyStr(js, board, "link", link_to_js(js, &cur));
            if (!saved_this_session) {
                if (pending_has_cred && strcmp(cur.name, pending_ssid) == 0) {
                    upsert_cred_and_save(pending_ssid, pending_pass);
                }
                wipe_bytes(pending_pass, sizeof(pending_pass));
                pending_has_cred = false;
                upsert_link_and_save(&cur);
                publish_saved_network(js, board);
                saved_this_session = true;
            }
        } else {
            JS_SetPropertyStr(js, board, "link", JS_NULL);
        }
        next = now + 1000000;
    }
    JS_SetPropertyStr(js, board, "networkState", JS_NewInt32(js, status));
}

bool network_is_online(void)
{
    return state == ONLINE;
}

bool network_get_active_ap(uint8_t bssid[6], char ssid[33], uint8_t *channel, uint32_t *gateway_ip, int *if_index)
{
    if (state != ONLINE || !station) return false;
    wifi_ap_record_t ap = {0};
    if (esp_wifi_sta_get_ap_info(&ap) != ESP_OK) return false;
    if (bssid) memcpy(bssid, ap.bssid, 6);
    if (ssid) {
        size_t slen = strnlen((const char *)ap.ssid, 32);
        memcpy(ssid, ap.ssid, slen);
        ssid[slen] = 0;
    }
    if (channel) *channel = ap.primary;
    if (gateway_ip) *gateway_ip = 0;
    if (if_index) *if_index = 0;
    if (gateway_ip || if_index) {
        esp_netif_ip_info_t ip = {0};
        if (esp_netif_get_ip_info(station, &ip) == ESP_OK &&
            ip.ip.addr && ip.gw.addr && ip.netmask.addr &&
            ip.ip.addr != ip.gw.addr &&
            ((ip.ip.addr ^ ip.gw.addr) & ip.netmask.addr) == 0) {
            uint32_t gw = ntohl(ip.gw.addr);
            uint32_t hosts = ~ntohl(ip.netmask.addr);
            if ((gw >> 24) != 0 && (gw >> 24) != 127 && (gw >> 28) < 14 &&
                !(hosts > 1 && ((gw & hosts) == 0 || (gw & hosts) == hosts))) {
                int idx = esp_netif_get_netif_impl_index(station);
                if (idx > 0) {
                    if (gateway_ip) *gateway_ip = ip.gw.addr;
                    if (if_index) *if_index = idx;
                }
            }
        }
    }
    return true;
}

bool network_get_lan_info(uint32_t *ip_be, uint32_t *gw_be, uint32_t *mask_be, int *if_index)
{
    if (state != ONLINE || !station) return false;
    esp_netif_ip_info_t ip = {0};
    if (esp_netif_get_ip_info(station, &ip) != ESP_OK || !ip.ip.addr || !ip.netmask.addr) {
        return false;
    }
    int idx = esp_netif_get_netif_impl_index(station);
    if (idx <= 0) return false;
    if (ip_be) *ip_be = ip.ip.addr;
    if (gw_be) *gw_be = ip.gw.addr;
    if (mask_be) *mask_be = ip.netmask.addr;
    if (if_index) *if_index = idx;
    return true;
}
