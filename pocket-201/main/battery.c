#include "battery.h"
#include "driver/gpio.h"
#include "esp_adc/adc_cali_scheme.h"
#include "esp_adc/adc_oneshot.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include <limits.h>

enum { BAT_ENABLE = GPIO_NUM_26, BAT_INPUT = GPIO_NUM_6, SAMPLES = 16 };
static adc_oneshot_unit_handle_t adc;
static adc_cali_handle_t calibration;
static adc_channel_t channel;

void battery_start(void)
{
    adc_unit_t unit;
    if (adc_oneshot_io_to_channel(BAT_INPUT, &unit, &channel) != ESP_OK) return;
    const gpio_config_t enable = {.pin_bit_mask = 1ULL << BAT_ENABLE, .mode = GPIO_MODE_OUTPUT};
    if (gpio_config(&enable) != ESP_OK || gpio_set_level(BAT_ENABLE, 0) != ESP_OK) return;
    const adc_oneshot_unit_init_cfg_t config = {.unit_id = unit};
    if (adc_oneshot_new_unit(&config, &adc) != ESP_OK) return;
    const adc_oneshot_chan_cfg_t input = {.atten = ADC_ATTEN_DB_12, .bitwidth = ADC_BITWIDTH_DEFAULT};
    const adc_cali_curve_fitting_config_t curve = {
        .unit_id = unit, .chan = channel, .atten = input.atten, .bitwidth = input.bitwidth,
    };
    if (adc_oneshot_config_channel(adc, channel, &input) != ESP_OK ||
        adc_cali_create_scheme_curve_fitting(&curve, &calibration) != ESP_OK) {
        adc_oneshot_del_unit(adc);
        adc = NULL;
    }
}

int battery_read_mv(int *spread_mv)
{
    *spread_mv = 0;
    if (!adc || !calibration || gpio_set_level(BAT_ENABLE, 1) != ESP_OK) return -1;
    vTaskDelay(pdMS_TO_TICKS(10));
    int total = 0, low = INT_MAX, high = 0;
    for (int i = 0; i < SAMPLES; ++i) {
        int mv;
        if (adc_oneshot_get_calibrated_result(adc, calibration, channel, &mv) != ESP_OK) {
            gpio_set_level(BAT_ENABLE, 0);
            return -1;
        }
        total += mv;
        if (mv < low) low = mv;
        if (mv > high) high = mv;
        vTaskDelay(pdMS_TO_TICKS(11));
    }
    gpio_set_level(BAT_ENABLE, 0);
    // The XIAO C5 measures the midpoint of two 100 kOhm resistors.
    *spread_mv = 2 * (high - low);
    return (2 * total + SAMPLES / 2) / SAMPLES;
}
