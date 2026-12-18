#pragma once

#include "quickjs.h"
#include <stdbool.h>
#include <stdint.h>

void capture_init(void);
void capture_stop(void);
void capture_update(JSContext *js, JSValue board, bool ui_busy);
void capture_trigger_export(void);
void capture_trigger_diag(uint16_t seconds);
