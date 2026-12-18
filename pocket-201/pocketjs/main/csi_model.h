#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define CSI_MAX_CARRIERS 64
#define CSI_HISTORY_SIZE 60
#define CSI_POSSIBLE_THRESHOLD 12
#define CSI_MOTION_THRESHOLD 28
#define CSI_MAX_CAL_WINDOWS 32
#define CSI_FEATURE_COUNT 4

typedef enum {
    CSI_STATE_IDLE = 0,
    CSI_STATE_CALIBRATING = 1,
    CSI_STATE_LOW_DATA = 2,
    CSI_STATE_STILL = 3,
    CSI_STATE_POSSIBLE = 4,
    CSI_STATE_MOTION = 5,
} csi_state_t;

typedef struct {
    float previous_real[CSI_MAX_CARRIERS];
    float previous_imag[CSI_MAX_CARRIERS];
    float previous_norm[CSI_MAX_CARRIERS];
    float mag_sum[CSI_MAX_CARRIERS];
    float mag_sq_sum[CSI_MAX_CARRIERS];
    float feat_sum[3];
    float feat_sq_sum[3];
    float cal_feats[CSI_MAX_CAL_WINDOWS][CSI_FEATURE_COUNT];
    float feat_median[CSI_FEATURE_COUNT];
    float feat_scale[CSI_FEATURE_COUNT];
    uint8_t history[CSI_HISTORY_SIZE];
    size_t carrier_count;
    size_t previous_carrier_count;
    size_t history_count;
    size_t history_head;
    size_t cal_window_count;
    uint32_t started_ms;
    uint32_t cal_ms;
    uint32_t window_started_ms;
    uint32_t last_tick_ms;
    uint32_t last_history_ms;
    uint32_t previous_accepted;
    uint32_t previous_dropped;
    uint32_t prev_tick_samples;
    uint32_t prev_tick_elapsed;
    float rssi_mean;
    float rssi_dev;
    float smoothed_score;
    float motion_threshold_z;
    uint16_t window_samples;
    uint16_t pair_samples;
    uint16_t sps;
    int8_t last_rssi;
    uint8_t motion_score;
    uint8_t amp_score;
    uint8_t phase_score;
    uint8_t corr_score;
    uint8_t reliability;
    uint8_t motion_votes;
    uint8_t still_votes;
    bool calibrated;
    csi_state_t state;
} csi_model_t;

void csi_model_reset(csi_model_t *m, uint32_t now_ms, uint32_t cal_ms);
void csi_model_add_sample(csi_model_t *m, const int8_t *bytes, size_t len, int8_t rssi,
                          uint32_t now_ms, bool first_word_invalid);
void csi_model_tick(csi_model_t *m, uint32_t now_ms, uint32_t accepted, uint32_t dropped);
uint8_t csi_model_cal_percent(const csi_model_t *m, uint32_t now_ms);
int16_t csi_model_decode12(const int8_t *bytes);
