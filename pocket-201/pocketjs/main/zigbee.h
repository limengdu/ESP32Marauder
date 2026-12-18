#pragma once
#include "quickjs.h"
#include <stdint.h>

void zigbee_init(void);
void zigbee_publish_initial(JSContext *js, JSValue board);
void zigbee_stop(void);
void zigbee_update(JSContext *js, JSValue board, bool ui_busy);
void zigbee_trigger_diag(uint16_t sec);
void zigbee_export_usb(void (*emit_line)(const char *line));
