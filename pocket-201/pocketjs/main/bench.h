#pragma once
#include "quickjs.h"
#include <stdbool.h>
#include <stdint.h>

void bench_draw(const uint16_t *frame, const uint16_t *fast, int split, int end);
void bench_init(void);
bool bench_input(int *x, int *y);
void bench_frame(JSContext *js, JSValue board, int64_t started);
