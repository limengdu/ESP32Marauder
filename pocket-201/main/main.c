#include "display.h"
#include "battery.h"
#include "driver/usb_serial_jtag.h"
#include "esp_heap_caps.h"
#include "esp_rom_crc.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "hal/uart_ll.h"
#include <inttypes.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

static bool touch_ready;

static uint32_t millis(void)
{
    return (uint32_t)(esp_timer_get_time() / 1000);
}

static void reply(const char *format, ...)
{
    char line[96];
    va_list args;
    va_start(args, format);
    int size = vsnprintf(line, sizeof(line), format, args);
    va_end(args);
    if (size > 0 && size < sizeof(line))
        usb_serial_jtag_write_bytes(line, size, pdMS_TO_TICKS(10));
}

static void read_finger(void *arg)
{
    int x = 0, y = 0, old_x = 0, old_y = 0;
    uint32_t last = 0, sent = 0;
    bool down = false;
    for (;;) {
        bool active = touch_read(&x, &y);
        uint32_t now = millis();
        if (active) {
            last = now;
            if (!down || (now - sent >= 12 && (old_x != x || old_y != y))) {
                reply("P201 %c %d %d\n", down ? 'M' : 'D', x, y);
                old_x = x;
                old_y = y;
                sent = now;
            }
            down = true;
        } else if (down && now - last >= 12) {
            reply("P201 U %d %d\n", x, y);
            down = false;
        }
        vTaskDelay(pdMS_TO_TICKS(4));
    }
}

static void read_battery(void *arg)
{
    battery_start();
    for (;;) {
        int spread;
        int mv = battery_read_mv(&spread);
        reply("P201 BAT %d %d\n", mv, spread);
        vTaskDelay(pdMS_TO_TICKS(2000));
    }
}

static bool receive(void *dst, size_t size)
{
    uint8_t *out = dst;
    while (size) {
        int n = usb_serial_jtag_read_bytes(out, size, pdMS_TO_TICKS(400));
        if (n <= 0) return false;
        size -= n;
        out += n;
    }
    return true;
}

void app_main(void)
{
    // C5 ROM waits for UART0 on USB reset, even with the console disabled.
    uart_ll_sclk_enable(&UART0);
    usb_serial_jtag_driver_config_t usb = {.tx_buffer_size = 2048, .rx_buffer_size = 32768};
    ESP_ERROR_CHECK(usb_serial_jtag_driver_install(&usb));
    uint16_t *current = heap_caps_malloc(PIXELS * 2, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    uint8_t *payload = heap_caps_malloc(MAX_ENCODED, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    ESP_ERROR_CHECK(current && payload ? ESP_OK : ESP_ERR_NO_MEM);
    span_t dirty[STRIPS];
    panel_start();
    panel_wait(current);
    touch_ready = touch_start();
    ESP_ERROR_CHECK(xTaskCreate(read_finger, "touch", 3584, NULL, 4, NULL) == pdPASS ? ESP_OK : ESP_ERR_NO_MEM);
    if (xTaskCreate(read_battery, "battery", 4096, NULL, 1, NULL) != pdPASS)
        reply("P201 BAT -1 0\n");

    uint32_t last = 0, hello = 0, crc = 0;
    bool online = false, valid = false;
    unsigned matched = 0;
    for (;;) {
        uint32_t now = millis();
        if (online && now - last > 5000) {
            online = valid = false;
            panel_wait(current);
        }
        if (!online && now - hello > 700) {
            reply("P201 READY 240 296 %d MOVE\n", touch_ready);
            hello = now;
        }
        uint8_t byte;
        if (usb_serial_jtag_read_bytes(&byte, 1, pdMS_TO_TICKS(40)) != 1) continue;
        matched = byte == "PK21"[matched] ? matched + 1 : (byte == 'P');
        if (matched != 4) continue;
        matched = 0;
        struct { uint32_t seq, size, crc; } header;
        if (!receive(&header, sizeof(header)) || header.size > MAX_ENCODED) continue;
        if (header.size == 0) {
            if (valid && header.crc == crc) {
                last = millis();
                reply("P201 KEEP %" PRIu32 " %" PRIu32 "\n", header.seq, crc);
            } else reply("P201 RESYNC\n");
            continue;
        }
        if (!receive(payload, header.size)) {
            reply("P201 RESYNC\n");
            continue;
        }
        const uint32_t decoded = millis();
        if (!frame_decode(current, dirty, valid, payload, header.size) ||
            esp_rom_crc32_le(0, (const uint8_t *)current, PIXELS * 2) != header.crc) {
            // In-place decoding needs an independent frame after an interrupted update.
            valid = false;
            reply("P201 RESYNC\n");
            continue;
        }
        const uint32_t start = millis();
        panel_present(current, dirty);
        valid = true;
        crc = header.crc;
        last = millis();
        online = true;
        reply("P201 OK %" PRIu32 " %" PRIu32 " %" PRIu32 " %" PRIu32 "\n",
              header.seq, crc, last - start, start - decoded);
    }
}
