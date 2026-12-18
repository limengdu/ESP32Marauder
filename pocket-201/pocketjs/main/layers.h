#pragma once
#include "pocket_runtime.h"

typedef struct {
    int route, parent, x, y, slide, pull, snap;
    int pressed, press_amt, press_x, press_y;
    int ripple_x, ripple_y, ripple_p;
    int scroll_a, scroll_over, boot_p, pulse;
} motion_t;

const pocket_display_output_v1 *layers_start(void);
void layers_wait(void);
void layers_present(int slot, motion_t motion, const uint16_t *commands, size_t words, bool ui_busy);
