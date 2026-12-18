#include "csi_model.h"

#include <math.h>
#include <string.h>

static float clampf(float value, float low, float high)
{
    return value < low ? low : (value > high ? high : value);
}

static float median4(float a, float b, float c, float d)
{
    const float minimum = fminf(fminf(a, b), fminf(c, d));
    const float maximum = fmaxf(fmaxf(a, b), fmaxf(c, d));
    return (a + b + c + d - minimum - maximum) * 0.5f;
}

int16_t csi_model_decode12(const int8_t *bytes)
{
    uint16_t word = (uint16_t)(uint8_t)bytes[0] | ((uint16_t)(uint8_t)bytes[1] << 8);
    if (word & 0x0800) word |= 0xF000;
    return (int16_t)word;
}

static float robust_median(float *values, size_t count)
{
    for (size_t i = 1; i < count; i++) {
        const float value = values[i];
        size_t j = i;
        while (j && values[j - 1] > value) {
            values[j] = values[j - 1];
            j--;
        }
        values[j] = value;
    }
    if (!count) return 0.0f;
    return (count & 1U) ? values[count / 2] :
        (values[count / 2 - 1] + values[count / 2]) * 0.5f;
}

static float feature_std(float sum, float sum_sq, uint16_t count)
{
    if (count < 2) return 0.0f;
    const float mean = sum / (float)count;
    return sqrtf(clampf(sum_sq / (float)count - mean * mean, 0.0f, 1000000.0f));
}

static void clear_window(csi_model_t *m, uint32_t now_ms)
{
    memset(m->mag_sum, 0, sizeof(m->mag_sum));
    memset(m->mag_sq_sum, 0, sizeof(m->mag_sq_sum));
    memset(m->feat_sum, 0, sizeof(m->feat_sum));
    memset(m->feat_sq_sum, 0, sizeof(m->feat_sq_sum));
    m->window_samples = 0;
    m->pair_samples = 0;
    m->carrier_count = 0;
    m->window_started_ms = now_ms;
}

static void finish_calibration(csi_model_t *m)
{
    if (!m->cal_window_count) return;
    float work[CSI_MAX_CAL_WINDOWS];
    for (size_t f = 0; f < CSI_FEATURE_COUNT; f++) {
        for (size_t i = 0; i < m->cal_window_count; i++)
            work[i] = m->cal_feats[i][f];
        m->feat_median[f] = robust_median(work, m->cal_window_count);
        for (size_t i = 0; i < m->cal_window_count; i++)
            work[i] = fabsf(m->cal_feats[i][f] - m->feat_median[f]);
        const float mad = robust_median(work, m->cal_window_count) * 1.4826f;
        const float floor_v = m->feat_median[f] * 0.05f;
        m->feat_scale[f] = clampf(mad > floor_v ? mad : floor_v, 1e-4f, 1000000.0f);
    }
    for (size_t i = 0; i < m->cal_window_count; i++) {
        float z[CSI_FEATURE_COUNT];
        for (size_t f = 0; f < CSI_FEATURE_COUNT; f++)
            z[f] = clampf((m->cal_feats[i][f] - m->feat_median[f]) / m->feat_scale[f], 0.0f, 10.0f);
        work[i] = median4(z[0], z[1], z[2], z[3]);
    }
    robust_median(work, m->cal_window_count);
    size_t pct = (m->cal_window_count * 85U + 99U) / 100U;
    if (pct) pct--;
    m->motion_threshold_z = clampf(work[pct], 0.75f, 4.0f);
    m->calibrated = true;
    m->state = CSI_STATE_LOW_DATA;
}

static void finish_window(csi_model_t *m, uint32_t now_ms)
{
    if (m->window_samples >= 2 && m->pair_samples >= 1 && m->carrier_count) {
        float amp_var = 0.0f;
        for (size_t i = 0; i < m->carrier_count; i++) {
            const float mean = m->mag_sum[i] / (float)m->window_samples;
            amp_var += sqrtf(clampf(m->mag_sq_sum[i] / (float)m->window_samples - mean * mean,
                                    0.0f, 1000000.0f));
        }
        const float features[CSI_FEATURE_COUNT] = {
            amp_var / (float)m->carrier_count,
            feature_std(m->feat_sum[0], m->feat_sq_sum[0], m->pair_samples),
            feature_std(m->feat_sum[1], m->feat_sq_sum[1], m->pair_samples),
            feature_std(m->feat_sum[2], m->feat_sq_sum[2], m->pair_samples),
        };
        if (!m->calibrated && m->cal_window_count < CSI_MAX_CAL_WINDOWS) {
            memcpy(m->cal_feats[m->cal_window_count], features, sizeof(features));
            m->cal_window_count++;
        }
        if (!m->calibrated && (now_ms - m->started_ms) >= m->cal_ms)
            finish_calibration(m);
        if (m->calibrated) {
            float z[CSI_FEATURE_COUNT];
            for (size_t i = 0; i < CSI_FEATURE_COUNT; i++)
                z[i] = clampf((features[i] - m->feat_median[i]) / m->feat_scale[i], 0.0f, 10.0f);
            const float fused = median4(z[0], z[1], z[2], z[3]);
            const float mapped = clampf((fused / m->motion_threshold_z) * (float)CSI_MOTION_THRESHOLD,
                                        0.0f, 100.0f);
            m->amp_score = (uint8_t)(clampf(z[0] * 20.0f, 0.0f, 100.0f) + 0.5f);
            m->corr_score = (uint8_t)(clampf(z[1] * 20.0f, 0.0f, 100.0f) + 0.5f);
            m->phase_score = (uint8_t)(clampf(z[2] * 20.0f, 0.0f, 100.0f) + 0.5f);
            m->smoothed_score += (mapped - m->smoothed_score) * 0.55f;
            m->motion_score = (uint8_t)(m->smoothed_score + 0.5f);
        }
    }
    clear_window(m, now_ms);
}

void csi_model_reset(csi_model_t *m, uint32_t now_ms, uint32_t cal_ms)
{
    memset(m, 0, sizeof(*m));
    m->started_ms = now_ms;
    m->cal_ms = cal_ms;
    m->last_tick_ms = now_ms;
    m->last_history_ms = now_ms;
    m->rssi_mean = -100.0f;
    m->motion_threshold_z = 1.0f;
    m->last_rssi = -127;
    m->state = CSI_STATE_CALIBRATING;
    clear_window(m, now_ms);
}

uint8_t csi_model_cal_percent(const csi_model_t *m, uint32_t now_ms)
{
    if (m->calibrated || m->cal_ms == 0) return 100;
    const uint32_t elapsed = now_ms - m->started_ms;
    return elapsed >= m->cal_ms ? 100 : (uint8_t)((elapsed * 100U) / m->cal_ms);
}

void csi_model_add_sample(csi_model_t *m, const int8_t *bytes, size_t len, int8_t rssi,
                          uint32_t now_ms, bool first_word_invalid)
{
    if (!bytes || len < 16 || (int32_t)(now_ms - m->window_started_ms) < 0) return;
    size_t scalar_count = (len / 2U) & ~(size_t)1U;
    size_t first_scalar = first_word_invalid ? 2U : 0U;
    if (scalar_count <= first_scalar + 3U) return;
    size_t carriers = (scalar_count - first_scalar) / 2U;
    if (carriers > CSI_MAX_CARRIERS) carriers = CSI_MAX_CARRIERS;

    float real[CSI_MAX_CARRIERS], imag[CSI_MAX_CARRIERS], magnitude[CSI_MAX_CARRIERS];
    float total = 0.0f;
    for (size_t i = 0; i < carriers; i++) {
        const size_t scalar = first_scalar + i * 2U;
        real[i] = (float)csi_model_decode12(bytes + scalar * 2U);
        imag[i] = (float)csi_model_decode12(bytes + (scalar + 1U) * 2U);
        magnitude[i] = sqrtf(real[i] * real[i] + imag[i] * imag[i]);
        total += magnitude[i];
    }
    if (total < 1.0f) return;

    m->carrier_count = carriers;
    m->last_rssi = rssi;
    const float rssi_delta = (float)rssi - m->rssi_mean;
    m->rssi_mean += rssi_delta * 0.03f;
    m->rssi_dev += (fabsf(rssi_delta) - m->rssi_dev) * 0.03f;

    const float scale = (float)carriers / total;
    float norm[CSI_MAX_CARRIERS];
    for (size_t i = 0; i < carriers; i++) {
        norm[i] = magnitude[i] * scale;
        m->mag_sum[i] += norm[i];
        m->mag_sq_sum[i] += norm[i] * norm[i];
    }
    m->window_samples++;

    if (m->previous_carrier_count == carriers) {
        float dot = 0.0f, energy = 0.0f, prev_energy = 0.0f, temporal = 0.0f;
        float sx = 0.0f, sy = 0.0f, sxx = 0.0f, sxy = 0.0f;
        float phase_delta[CSI_MAX_CARRIERS];
        for (size_t i = 0; i < carriers; i++) {
            dot += norm[i] * m->previous_norm[i];
            energy += norm[i] * norm[i];
            prev_energy += m->previous_norm[i] * m->previous_norm[i];
            temporal += fabsf(norm[i] - m->previous_norm[i]);
            float delta = atan2f(imag[i] * m->previous_real[i] - real[i] * m->previous_imag[i],
                                 real[i] * m->previous_real[i] + imag[i] * m->previous_imag[i]);
            phase_delta[i] = delta;
            const float x = (float)i;
            sx += x;
            sy += delta;
            sxx += x * x;
            sxy += x * delta;
        }
        const float denom = (float)carriers * sxx - sx * sx;
        const float slope = fabsf(denom) > 1e-6f ? ((float)carriers * sxy - sx * sy) / denom : 0.0f;
        const float intercept = (sy - slope * sx) / (float)carriers;
        float phase_energy = 0.0f;
        for (size_t i = 0; i < carriers; i++) {
            const float residual = phase_delta[i] - (slope * (float)i + intercept);
            phase_energy += residual * residual;
        }
        const float decorr = (energy > 0.0f && prev_energy > 0.0f) ?
            1.0f - clampf(dot / sqrtf(energy * prev_energy), -1.0f, 1.0f) : 0.0f;
        const float features[3] = {
            decorr,
            sqrtf(phase_energy / (float)carriers),
            temporal / (float)carriers,
        };
        for (size_t i = 0; i < 3; i++) {
            m->feat_sum[i] += features[i];
            m->feat_sq_sum[i] += features[i] * features[i];
        }
        m->pair_samples++;
    }
    memcpy(m->previous_real, real, carriers * sizeof(float));
    memcpy(m->previous_imag, imag, carriers * sizeof(float));
    memcpy(m->previous_norm, norm, carriers * sizeof(float));
    m->previous_carrier_count = carriers;

    while ((now_ms - m->window_started_ms) >= 1000U)
        finish_window(m, m->window_started_ms + 1000U);
}

void csi_model_tick(csi_model_t *m, uint32_t now_ms, uint32_t accepted, uint32_t dropped)
{
    while ((now_ms - m->window_started_ms) >= 1000U)
        finish_window(m, m->window_started_ms + 1000U);
    if (!m->calibrated && m->cal_window_count && (now_ms - m->started_ms) >= m->cal_ms)
        finish_calibration(m);

    const uint32_t elapsed = now_ms - m->last_tick_ms;
    if (elapsed >= 1000U) {
        const uint32_t new_samples = accepted - m->previous_accepted;
        const uint32_t new_drops = dropped - m->previous_dropped;
        const uint32_t total_samples = new_samples + m->prev_tick_samples;
        const uint32_t total_ms = elapsed + m->prev_tick_elapsed;
        const uint32_t rate = (total_samples * 1000U) / total_ms;
        m->sps = (uint16_t)(rate > 65535U ? 65535U : rate);
        m->prev_tick_samples = new_samples;
        m->prev_tick_elapsed = elapsed;
        m->previous_accepted = accepted;
        m->previous_dropped = dropped;
        m->last_tick_ms = now_ms;

        int quality = m->sps >= 20 ? 45 : m->sps >= 10 ? 35 : m->sps >= 5 ? 24 : m->sps >= 2 ? 12 : 0;
        quality += m->rssi_mean > -75.0f ? 20 : m->rssi_mean > -85.0f ? 12 : 4;
        quality += m->rssi_dev < 3.0f ? 20 : m->rssi_dev < 7.0f ? 12 : 3;
        const uint32_t received = new_samples + new_drops;
        if (received) {
            quality += (int)((new_samples * 15U) / received);
            quality -= (int)((new_drops * 60U) / received);
        }
        if (m->sps < 2 && quality > 20) quality = 20;
        m->reliability = m->calibrated ?
            (uint8_t)clampf((float)quality, 0.0f, 100.0f) :
            (uint8_t)(csi_model_cal_percent(m, now_ms) / 4U);

        if (!m->calibrated) {
            m->state = CSI_STATE_CALIBRATING;
        } else if (m->sps < 2 || m->reliability < 20) {
            if (m->state != CSI_STATE_STILL &&
                m->state != CSI_STATE_POSSIBLE &&
                m->state != CSI_STATE_MOTION) {
                m->state = CSI_STATE_LOW_DATA;
            }
        } else if (m->motion_score >= CSI_MOTION_THRESHOLD) {
            m->motion_votes = m->motion_votes < 5 ? (uint8_t)(m->motion_votes + 1) : 5;
            m->still_votes = 0;
            m->state = m->motion_votes >= 2 ? CSI_STATE_MOTION : CSI_STATE_POSSIBLE;
        } else {
            m->motion_votes = 0;
            m->still_votes = m->still_votes < 3 ? (uint8_t)(m->still_votes + 1) : 3;
            if (m->still_votes >= 2) m->state = CSI_STATE_STILL;
            else if (m->motion_score >= CSI_POSSIBLE_THRESHOLD) m->state = CSI_STATE_POSSIBLE;
        }
    }

    if ((now_ms - m->last_history_ms) >= 1000U) {
        m->last_history_ms = now_ms;
        m->history[m->history_head] = (!m->calibrated || m->state == CSI_STATE_LOW_DATA) ? 255 : m->motion_score;
        m->history_head = (m->history_head + 1U) % CSI_HISTORY_SIZE;
        if (m->history_count < CSI_HISTORY_SIZE) m->history_count++;
    }
}
