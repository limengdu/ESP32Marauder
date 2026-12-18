#include "main/csi_model.h"

#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

static void put_le12(int8_t *dst, int16_t val)
{
    uint16_t u = (uint16_t)(val & 0x0FFF);
    dst[0] = (int8_t)(u & 0xFF);
    dst[1] = (int8_t)((u >> 8) & 0xFF);
}

static void fill_csi_frame(int8_t *buf, size_t carriers, uint32_t step, bool perturbed, bool skip_first_word)
{
    size_t idx = 0;
    if (skip_first_word) {
        put_le12(&buf[0], 999);
        put_le12(&buf[2], -999);
        idx = 4;
    }
    for (size_t c = 0; c < carriers; c++) {
        double base_r = 220.0 + 30.0 * sin((double)c * 0.25);
        double base_i = 140.0 + 25.0 * cos((double)c * 0.20);
        if (perturbed) {
            double phase = 0.65 * sin((double)step * 0.7 + (double)c * 0.35);
            double amp = 1.0 + 0.35 * cos((double)step * 0.9 + (double)c * 0.45);
            double nr = (base_r * cos(phase) - base_i * sin(phase)) * amp;
            double ni = (base_r * sin(phase) + base_i * cos(phase)) * amp;
            base_r = nr;
            base_i = ni;
        } else {
            base_r += (step & 1U) ? 2.0 : -2.0;
            base_i += (step & 2U) ? 1.0 : -1.0;
        }
        put_le12(&buf[idx], (int16_t)llround(base_r));
        put_le12(&buf[idx + 2], (int16_t)llround(base_i));
        idx += 4;
    }
}

int main(void)
{
    /* 1. Verify signed 12-bit decoding including negative sign extension at 0x0800. */
    int8_t raw[4];
    put_le12(&raw[0], 512);
    put_le12(&raw[2], -512);
    assert(csi_model_decode12(&raw[0]) == 512);
    assert(csi_model_decode12(&raw[2]) == -512);
    put_le12(&raw[0], -1);
    assert(csi_model_decode12(&raw[0]) == -1);
    put_le12(&raw[0], 2047);
    assert(csi_model_decode12(&raw[0]) == 2047);
    put_le12(&raw[0], -2048);
    assert(csi_model_decode12(&raw[0]) == -2048);

    /* 2. Calibrate 15 seconds with stationary samples -> should enter STILL with low score. */
    csi_model_t model;
    uint32_t now = 1000;
    uint32_t accepted = 0;
    csi_model_reset(&model, now, 15000);
    assert(model.state == CSI_STATE_CALIBRATING);
    assert(csi_model_cal_percent(&model, now) == 0);

    int8_t buf[256];
    const size_t carriers = 52;
    const size_t len = carriers * 4 + 4; /* 52 carriers + 4B skipped first word */
    for (int sec = 0; sec < 18; sec++) {
        for (int k = 0; k < 10; k++) {
            now += 100;
            fill_csi_frame(buf, carriers, (uint32_t)(sec * 10 + k), false, true);
            csi_model_add_sample(&model, buf, len, -55, now, true);
            accepted++;
        }
        csi_model_tick(&model, now, accepted, 0);
    }
    assert(model.calibrated);
    assert(model.state == CSI_STATE_STILL);
    assert(model.motion_score < CSI_MOTION_THRESHOLD);
    assert(model.reliability >= 70);
    assert(model.history_count >= 18);

    /* 3. Inject motion perturbations -> transitions to POSSIBLE or MOTION with score >= 28. */
    for (int sec = 0; sec < 5; sec++) {
        for (int k = 0; k < 10; k++) {
            now += 100;
            fill_csi_frame(buf, carriers, (uint32_t)(400 + sec * 10 + k), true, true);
            csi_model_add_sample(&model, buf, len, -58, now, true);
            accepted++;
        }
        csi_model_tick(&model, now, accepted, 0);
    }
    assert(model.motion_score >= CSI_MOTION_THRESHOLD);
    assert(model.state == CSI_STATE_MOTION);

    /* 4. Hold previous valid state on low data, then update once new stationary samples arrive. */
    for (int sec = 0; sec < 5; sec++) {
        now += 1000;
        csi_model_tick(&model, now, accepted, 0);
        assert(model.state == CSI_STATE_MOTION);
    }
    size_t last = (model.history_head + CSI_HISTORY_SIZE - 1U) % CSI_HISTORY_SIZE;
    assert(model.history[last] != 255);
    assert(model.history[0] == 255);

    for (int sec = 0; sec < 4; sec++) {
        for (int k = 0; k < 10; k++) {
            now += 100;
            fill_csi_frame(buf, carriers, (uint32_t)(500 + sec * 10 + k), false, true);
            csi_model_add_sample(&model, buf, len, -55, now, true);
            accepted++;
        }
        csi_model_tick(&model, now, accepted, 0);
    }
    assert(model.state == CSI_STATE_STILL);

    /* 5. If no valid post-calibration state has been reached yet, stay LOW_DATA until samples arrive. */
    csi_model_t sparse;
    uint32_t s_now = 1000;
    uint32_t s_acc = 0;
    csi_model_reset(&sparse, s_now, 15000);
    for (int sec = 0; sec < 15; sec++) {
        for (int k = 0; k < 2; k++) {
            s_now += 500;
            fill_csi_frame(buf, carriers, (uint32_t)(sec * 2 + k), false, true);
            csi_model_add_sample(&sparse, buf, len, -55, s_now, true);
            s_acc++;
        }
        csi_model_tick(&sparse, s_now, s_acc, 0);
    }
    assert(sparse.calibrated);
    for (int sec = 0; sec < 3; sec++) {
        s_now += 1000;
        csi_model_tick(&sparse, s_now, s_acc, 0);
    }
    assert(sparse.state == CSI_STATE_LOW_DATA);

    puts("CSI model tests passed");
    return 0;
}
