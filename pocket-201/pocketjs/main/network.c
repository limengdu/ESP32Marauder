#include "network.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include <stdatomic.h>
#include <string.h>

enum { OFF, JOINING, ONLINE, FAILED, UNAVAILABLE };
static atomic_int state;
static int64_t deadline;
static bool initialized, started;

static void on_event(void *arg, esp_event_base_t base, int32_t event, void *data)
{
    if (base == IP_EVENT && event == IP_EVENT_STA_GOT_IP) {
        int expected = JOINING;
        atomic_compare_exchange_strong(&state, &expected, ONLINE);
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
        !esp_netif_create_default_wifi_sta() || esp_wifi_init(&config) != ESP_OK ||
        esp_wifi_set_storage(WIFI_STORAGE_RAM) != ESP_OK || esp_wifi_set_mode(WIFI_MODE_STA) != ESP_OK ||
        esp_event_handler_register(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, on_event, NULL) != ESP_OK ||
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
    JS_SetPropertyStr(js, board, "networkState", JS_NewInt32(js, state));
}
