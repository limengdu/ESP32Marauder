#pragma once
#include "pocket_runtime.h"

typedef struct {
    int route, parent, x, y, slide, pressed, pull;
} motion_t;

const pocket_display_output_v1 *layers_start(void);
void layers_wait(void);
void layers_present(int slot, motion_t motion, const uint16_t *commands, size_t words);
