#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum { MENU_ROWS = 3200 };
int menu_bottom(void);
void menu_paint(uint16_t *pixels, const uint16_t *commands, size_t words);
bool menu_animate(uint16_t *pixels, int scroll, unsigned ms, int *dirty_y0, int *dirty_y1);
void menu_row(uint16_t *dst, const uint16_t *pixels, int count, int y, int scroll, int scroll_a);
