#include "display.h"
#include "driver/usb_serial_jtag.h"
#include "esp_heap_caps.h"
#include "esp_rom_crc.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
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
            if (!down || (now - sent >= 32 && (old_x != x || old_y != y))) {
                reply("P201 %c %d %d\n", down ? 'M' : 'D', x, y);
                old_x = x;
                old_y = y;
                sent = now;
            }
            down = true;
        } else if (down && now - last >= 20) {
            reply("P201 U %d %d\n", x, y);
            down = false;
        }
        vTaskDelay(pdMS_TO_TICKS(5));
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
    usb_serial_jtag_driver_config_t usb = {.tx_buffer_size = 2048, .rx_buffer_size = 32768};
    ESP_ERROR_CHECK(usb_serial_jtag_driver_install(&usb));
    const unsigned caps = MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT;
    uint16_t *current = heap_caps_malloc(PIXELS * 2, caps);
    uint16_t *next = heap_caps_malloc(PIXELS * 2, caps);
    uint8_t *payload = heap_caps_malloc(MAX_ENCODED, caps);
    ESP_ERROR_CHECK(current && next && payload ? ESP_OK : ESP_ERR_NO_MEM);
    panel_start();
    panel_wait(current);
    touch_ready = touch_start();
    ESP_ERROR_CHECK(xTaskCreate(read_finger, "touch", 3584, NULL, 4, NULL) == pdPASS ? ESP_OK : ESP_ERR_NO_MEM);

    uint32_t last = 0, hello = 0, crc = 0;
    bool online = false;
    unsigned matched = 0;
    for (;;) {
        uint32_t now = millis();
        if (online && now - last > 5000) {
            online = false;
            panel_wait(current);
        }
        if (!online && now - hello > 700) {
            reply("P201 READY 240 296 %d\n", touch_ready);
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
            if (online && header.crc == crc) {
                last = millis();
                reply("P201 KEEP %" PRIu32 " %" PRIu32 "\n", header.seq, crc);
            } else reply("P201 RESYNC\n");
            continue;
        }
        if (!receive(payload, header.size) || !frame_decode(next, current, payload, header.size) ||
            esp_rom_crc32_le(0, (const uint8_t *)next, PIXELS * 2) != header.crc) {
            reply("P201 RESYNC\n");
            continue;
        }
        const uint32_t start = millis();
        panel_present(next, online ? current : NULL);
        uint16_t *swap = current;
        current = next;
        next = swap;
        crc = header.crc;
        last = millis();
        online = true;
        reply("P201 OK %" PRIu32 " %" PRIu32 " %" PRIu32 "\n", header.seq, crc, last - start);
    }
}
