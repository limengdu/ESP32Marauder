#pragma once
#include "quickjs.h"
#include <stdbool.h>

bool network_init(void);
void network_update(JSContext *js, JSValue board);
