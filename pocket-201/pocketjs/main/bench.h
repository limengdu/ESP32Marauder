#pragma once
#include "quickjs.h"
#include <stdbool.h>
#include <stdint.h>

void bench_draw_strip(int y0, int y1, const uint16_t *src);
void bench_init(void);
bool bench_input(int *x, int *y);
void bench_frame(JSContext *js, JSValue board, int64_t started, int64_t tick_us, int64_t touch_us, int64_t draw_us);
