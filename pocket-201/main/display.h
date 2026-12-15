#pragma once
#include "frame.h"

void panel_start(void);
void panel_present(const uint16_t *image, const uint16_t *previous);
void panel_wait(uint16_t *image);
bool touch_start(void);
bool touch_read(int *x, int *y);
