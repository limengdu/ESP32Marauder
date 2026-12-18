#pragma once
#include "quickjs.h"
#include <stdbool.h>

void lan_init(void);
void lan_publish_initial(JSContext *js, JSValue board);
void lan_update(JSContext *js, JSValue board, bool ui_busy);
void lan_stop(void);
void lan_trigger_diag(void);
