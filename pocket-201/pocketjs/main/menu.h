#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum { MENU_ROWS = 3200 };
void menu_paint(uint16_t *pixels, const uint16_t *commands, size_t words);
void menu_row(uint16_t *dst, const uint16_t *pixels, int count, int y, int scroll);
