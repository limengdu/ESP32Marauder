#include "network.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>

enum { OFF, JOINING, ONLINE, FAILED, UNAVAILABLE };
static atomic_int state;
static esp_netif_t *station;
static int64_t deadline;
static bool initialized, started;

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
    if (esp_netif_init() != ESP_OK || esp_event_loop_create_default() != ESP_OK ||
        !(station = esp_netif_create_default_wifi_sta()) || esp_wifi_init(&config) != ESP_OK ||
        esp_wifi_set_storage(WIFI_STORAGE_RAM) != ESP_OK || esp_wifi_set_mode(WIFI_MODE_STA) != ESP_OK ||
        esp_event_handler_register(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, on_event, NULL) != ESP_OK ||
        esp_event_handler_register(IP_EVENT, IP_EVENT_STA_LOST_IP, on_event, NULL) != ESP_OK ||
        esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, on_event, NULL) != ESP_OK) {
        state = UNAVAILABLE;
        return false;
    }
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

static bool take_text(JSContext *js, JSValue board, const char *name, uint8_t *dest, size_t max, size_t min)
{
    JSValue value = JS_GetPropertyStr(js, board, name);
    JS_SetPropertyStr(js, board, name, JS_NewString(js, ""));
    size_t size = 0;
    const char *text = JS_ToCStringLen(js, &size, value);
    bool valid = text && size <= max && size >= min && !memchr(text, 0, size);
    if (valid) memcpy(dest, text, size);
    JS_FreeCString(js, text);
    JS_FreeValue(js, value);
    return valid;
}

static void connect_station(JSContext *js, JSValue board)
{
    wifi_config_t config = {0};
    bool valid = take_text(js, board, "networkName", config.sta.ssid, sizeof(config.sta.ssid), 1);
    valid &= take_text(js, board, "networkKey", config.sta.password, 63, 8);
    config.sta.threshold.authmode = WIFI_AUTH_WPA2_PSK;
    config.sta.sae_pwe_h2e = WPA3_SAE_PWE_BOTH;
    if (!valid) {
        state = FAILED;
    } else if (network_init()) {
        stop_station(OFF);
        state = JOINING;
        deadline = esp_timer_get_time() + 20000000;
        started = esp_wifi_set_config(WIFI_IF_STA, &config) == ESP_OK && esp_wifi_start() == ESP_OK;
        if (!started || esp_wifi_connect() != ESP_OK) stop_station(FAILED);
    }
    volatile uint8_t *sensitive = config.sta.password;
    for (size_t i = 0; i < sizeof(config.sta.password); i++) sensitive[i] = 0;
}

static JSValue address(JSContext *js, const esp_ip4_addr_t *addr)
{
    char text[16];
    snprintf(text, sizeof(text), IPSTR, IP2STR(addr));
    return JS_NewString(js, text);
}

static JSValue current_link(JSContext *js)
{
    wifi_ap_record_t ap;
    wifi_band_t band;
    esp_netif_ip_info_t ip;
    if (esp_wifi_sta_get_ap_info(&ap) != ESP_OK ||
        esp_wifi_get_band(&band) != ESP_OK || (band != WIFI_BAND_2G && band != WIFI_BAND_5G) ||
        esp_netif_get_ip_info(station, &ip) != ESP_OK ||
        !ip.ip.addr || state != ONLINE) return JS_NULL;
    JSValue link = JS_NewObject(js);
    JS_SetPropertyStr(js, link, "name", JS_NewStringLen(js, (char *)ap.ssid, strnlen((char *)ap.ssid, 32)));
    JS_SetPropertyStr(js, link, "band", JS_NewString(js, band == WIFI_BAND_5G ? "5G" : "2.4G"));
    JS_SetPropertyStr(js, link, "channel", JS_NewInt32(js, ap.primary));
    if (ap.rssi < 0 && ap.rssi > -127)
        JS_SetPropertyStr(js, link, "rssi", JS_NewInt32(js, ap.rssi));
    JS_SetPropertyStr(js, link, "ip", address(js, &ip.ip));
    if (ip.gw.addr) JS_SetPropertyStr(js, link, "gateway", address(js, &ip.gw));
    JS_SetPropertyStr(js, link, "mask", address(js, &ip.netmask));
    return link;
}

void network_update(JSContext *js, JSValue board)
{
    JSValue value = JS_GetPropertyStr(js, board, "networkAction");
    int32_t action = 0;
    if (JS_IsNumber(value)) JS_ToInt32(js, &action, value);
    JS_FreeValue(js, value);
    if (action) JS_SetPropertyStr(js, board, "networkAction", JS_NewInt32(js, 0));
    if (action == 1) connect_station(js, board);
    if (action == 2) stop_station(OFF);
    if (started && (state == FAILED || (state == JOINING && esp_timer_get_time() > deadline)))
        stop_station(FAILED);
    static int64_t next;
    const int status = state;
    int64_t now = esp_timer_get_time();
    if (status != ONLINE || action) {
        if (next) JS_SetPropertyStr(js, board, "link", JS_NULL);
        next = 0;
    } else if (now >= next) {
        JS_SetPropertyStr(js, board, "link", current_link(js));
        next = now + 1000000;
    }
    JS_SetPropertyStr(js, board, "networkState", JS_NewInt32(js, status));
}
