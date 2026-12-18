#pragma once

#include "quickjs.h"
#include <stdbool.h>

void ble_init(void);
void ble_start(void);
void ble_trigger_diag_scan(uint16_t seconds);
void ble_publish_initial(JSContext *js, JSValue board);
void ble_stop(void);
void ble_update(JSContext *js, JSValue board, bool ui_busy);
void ble_export_usb(void (*emit_line)(const char *line));
