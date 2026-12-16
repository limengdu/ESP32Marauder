idf_component_register(SRCS "main.c" "display.c" "frame.c"
                       PRIV_REQUIRES esp_driver_spi esp_driver_gpio esp_driver_i2c
                                     esp_driver_usb_serial_jtag esp_timer esp_psram esp_rom esp_hal_uart)
