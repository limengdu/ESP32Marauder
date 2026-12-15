#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum { WIDTH = 240, HEIGHT = 296, PIXELS = WIDTH * HEIGHT, MAX_ENCODED = PIXELS * 4 };
bool frame_decode(uint16_t *dest, const uint16_t *prev, const uint8_t *data, size_t size);
