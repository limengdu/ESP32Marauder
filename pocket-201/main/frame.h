#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum { WIDTH = 240, HEIGHT = 296, PIXELS = WIDTH * HEIGHT, MAX_ENCODED = PIXELS * 4,
       STRIP = 8, STRIPS = HEIGHT / STRIP };
typedef struct {
    uint8_t left, right;
} span_t;

bool frame_decode(uint16_t *image, span_t dirty[STRIPS], bool delta, const uint8_t *data, size_t size);
