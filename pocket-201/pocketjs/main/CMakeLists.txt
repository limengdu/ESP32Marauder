idf_component_register(SRCS "main.c" "layers.c" "menu.c" "network.c" "lan_util.c" "lan.c" "detect_core.c" "detect.c" "position.c" "scanner.c" "storage.c" "csi_model.c" "csi.c" "ble_adv.c" "ble.c" "pcap_buf.c" "capture.c" "zigbee.c" "board/battery.c" "board/display.c"
                       INCLUDE_DIRS "board"
                       PRIV_REQUIRES pocket_runtime pocket_guest_quickjs
                                     esp_adc esp_driver_usb_serial_jtag esp_driver_spi esp_driver_gpio esp_driver_i2c esp_timer
                                     esp_wifi esp_netif esp_event esp_psram esp_hal_uart esp_lcd nvs_flash lwip bt ieee802154)
pocketjs_embed_bundle(TARGET ${COMPONENT_LIB} NAME launcher BUNDLE "../ui.pkb"
                      PROFILE_EXPORT_DIR "${CMAKE_CURRENT_LIST_DIR}/../profile")
if(POCKET_BENCH)
    target_sources(${COMPONENT_LIB} PRIVATE "bench.c")
    target_compile_definitions(${COMPONENT_LIB} PRIVATE POCKET_BENCH=1)
endif()
