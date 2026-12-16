#include "display.h"
#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "driver/spi_master.h"
#include "esp_heap_caps.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include <string.h>

enum { DC = 1, CS = 0, CLK = 8, MOSI = 10, SDA = 23, SCL = 24 };
static spi_device_handle_t spi;
static i2c_master_dev_handle_t touch;
static uint16_t *dma;

static void send_bytes(bool data, const void *src, size_t len)
{
    if (!len) return;
    gpio_set_level(DC, data);
    spi_transaction_t txn = {.tx_buffer = src, .length = len * 8};
    if (len <= sizeof(txn.tx_data)) {
        memcpy(txn.tx_data, src, len);
        txn.flags = SPI_TRANS_USE_TXDATA;
    }
    ESP_ERROR_CHECK(spi_device_polling_transmit(spi, &txn));
}

static void command(uint8_t cmd, const void *src, size_t len)
{
    send_bytes(false, &cmd, 1);
    send_bytes(true, src, len);
}

void panel_start(void)
{
    gpio_config_t pins = {.mode = GPIO_MODE_OUTPUT, .pin_bit_mask = 1ULL << DC};
    ESP_ERROR_CHECK(gpio_config(&pins));
    spi_bus_config_t bus = {
        .sclk_io_num = CLK, .mosi_io_num = MOSI, .miso_io_num = -1,
        .quadwp_io_num = -1, .quadhd_io_num = -1, .max_transfer_sz = WIDTH * STRIP * 2,
        .flags = SPICOMMON_BUSFLAG_MASTER | SPICOMMON_BUSFLAG_GPIO_PINS,
    };
    ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO));
    spi_device_interface_config_t device = {
        .mode = 0, .clock_speed_hz = 40000000, .spics_io_num = CS, .queue_size = 1,
    };
    ESP_ERROR_CHECK(spi_bus_add_device(SPI2_HOST, &device, &spi));
    ESP_ERROR_CHECK(spi_device_acquire_bus(spi, portMAX_DELAY));
    dma = heap_caps_malloc(WIDTH * STRIP * 2, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    ESP_ERROR_CHECK(dma ? ESP_OK : ESP_ERR_NO_MEM);
    vTaskDelay(pdMS_TO_TICKS(120));
    command(0x01, NULL, 0);
    vTaskDelay(pdMS_TO_TICKS(120));
    command(0x11, NULL, 0);
    vTaskDelay(pdMS_TO_TICKS(120));
    command(0x3a, (uint8_t[]){0x55}, 1);
    command(0x36, (uint8_t[]){0}, 1);
    command(0x21, NULL, 0);
    command(0x13, NULL, 0);
    vTaskDelay(pdMS_TO_TICKS(10));
    command(0x29, NULL, 0);
    vTaskDelay(pdMS_TO_TICKS(20));
}

void panel_present(const uint16_t *image, const span_t *dirty)
{
    for (int i = 0; i < STRIPS; ++i) {
        const int y = i * STRIP, end = y + STRIP - 1;
        const int x = dirty ? dirty[i].left : 0;
        const int right = dirty ? dirty[i].right : WIDTH;
        if (right <= x) continue;
        const int width = right - x;
        const uint16_t *src = image + WIDTH * y + x;
        if (width < WIDTH) {
            for (int row = 0; row < STRIP; ++row)
                memcpy(dma + row * width, src + row * WIDTH, width * 2);
            src = dma;
        }
        command(0x2a, (uint8_t[]){0, x, 0, right - 1}, 4);
        command(0x2b, (uint8_t[]){y >> 8, y, end >> 8, end}, 4);
        command(0x2c, src, width * STRIP * 2);
    }
}

static void box(uint16_t *image, int x, int y, int w, int h, uint16_t color)
{
    for (int row = y; row < y + h; ++row)
        for (int col = x; col < x + w; ++col)
            image[row * WIDTH + col] = __builtin_bswap16(color);
}

void panel_wait(uint16_t *image)
{
    box(image, 0, 0, WIDTH, HEIGHT, 0x10a3);
    box(image, 99, 82, 42, 37, 0xe73c);
    box(image, 108, 95, 7, 9, 0x10a3);
    box(image, 125, 95, 7, 9, 0x10a3);
    box(image, 87, 117, 66, 43, 0x565f);
    box(image, 114, 160, 12, 23, 0x565f);
    static const uint8_t glyphs[][7] = {
        {17,17,17,17,17,17,14}, {15,16,16,14,1,1,30}, {30,17,17,30,17,17,30},
    };
    for (int i = 0; i < 3; ++i)
        for (int y = 0; y < 7; ++y)
            for (int x = 0; x < 5; ++x)
                if (glyphs[i][y] & (16 >> x))
                    box(image, 92 + 21 * i + 3 * x, 202 + 3 * y, 3, 3, 0xe73c);
    panel_present(image, NULL);
}

bool touch_start(void)
{
    i2c_master_bus_config_t config = {
        .i2c_port = 0, .sda_io_num = SDA, .scl_io_num = SCL,
        .clk_source = I2C_CLK_SRC_DEFAULT, .glitch_ignore_cnt = 7, .flags.enable_internal_pullup = true,
    };
    i2c_master_bus_handle_t bus;
    ESP_ERROR_CHECK(i2c_new_master_bus(&config, &bus));
    i2c_device_config_t dev = {
        .dev_addr_length = I2C_ADDR_BIT_LEN_7, .device_address = 0x15, .scl_speed_hz = 100000,
    };
    ESP_ERROR_CHECK(i2c_master_bus_add_device(bus, &dev, &touch));
    return i2c_master_transmit(touch, (uint8_t[]){0xfe, 1}, 2, 12) == ESP_OK;
}

bool touch_read(int *x, int *y)
{
    uint8_t reg = 2, data[5];
    if (i2c_master_transmit_receive(touch, &reg, 1, data, sizeof(data), 10) != ESP_OK) return false;
    int raw_x = ((data[1] & 15) << 8) | data[2];
    int raw_y = ((data[3] & 15) << 8) | data[4];
    if (!(data[0] & 15) || data[1] >> 6 == 1 || raw_x > 240 || raw_y > 300) return false;
    // The CST816D measures 300 units upward from the lower edge of this panel.
    *x = raw_x == 240 ? 239 : raw_x;
    *y = ((300 - raw_y) * 295 + 150) / 300;
    return true;
}
