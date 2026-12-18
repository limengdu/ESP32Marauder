#pragma once
#include "quickjs.h"
#include <stdbool.h>
#include <stdint.h>

void detect_init(void);
void detect_publish_initial(JSContext *js, JSValue board);
void detect_update(JSContext *js, JSValue board, bool ui_busy);
void detect_stop(void);
void detect_trigger_diag(uint16_t dur_s);
void detect_record_external_alert(uint8_t kind, const uint8_t mac[6], int8_t rssi, uint8_t ch, const char *label);
void detect_export_usb(void (*emit_line)(const char *line));
