#pragma once
#include "quickjs.h"
#include <stdbool.h>
#include <stdint.h>

void scanner_init(void);
void scanner_publish_initial(JSContext *js, JSValue board);
void scanner_stop(void);
void scanner_update(JSContext *js, JSValue board, uint16_t duration_s, bool chan_hop, uint8_t fixed_ch, bool ui_busy);
