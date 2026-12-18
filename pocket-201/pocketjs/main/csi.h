#pragma once

#include "quickjs.h"
#include <stdbool.h>

void csi_stop(void);
void csi_update(JSContext *js, JSValue board, bool ui_busy);
