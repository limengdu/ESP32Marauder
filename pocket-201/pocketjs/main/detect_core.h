#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum {
    DETECT_NONE = 0,
    DETECT_DEAUTH = 1,
    DETECT_SAE = 2,
    DETECT_PINE = 3,
    DETECT_REMOTEID = 4,
    DETECT_TRACKER = 5,
    DETECT_MAX_EVENTS = 24,
    DETECT_SAE_TRACKERS = 8,
    DETECT_PINE_TRACKERS = 8,
    DETECT_PINE_HASHES = 6,
};

typedef struct {
    uint8_t kind;
    uint8_t channel;
    int8_t rssi;
    uint8_t mac[6];
    uint16_t count;
    uint32_t last_s;
    char label[24];
} detect_event_t;

typedef struct {
    uint8_t mac[6];
    uint8_t used;
    uint8_t count;
    uint32_t window_s;
} detect_sae_track_t;

typedef struct {
    uint8_t mac[6];
    uint8_t used;
    uint8_t hash_count;
    uint32_t window_s;
    uint32_t hashes[DETECT_PINE_HASHES];
} detect_pine_track_t;

typedef struct {
    uint32_t rx_pkts;
    uint32_t deauth_count;
    uint32_t sae_count;
    uint32_t pine_count;
    uint32_t rid_count;
    detect_event_t events[DETECT_MAX_EVENTS];
    uint8_t event_count;
    detect_sae_track_t sae_track[DETECT_SAE_TRACKERS];
    detect_pine_track_t pine_track[DETECT_PINE_TRACKERS];
} detect_state_t;

void detect_core_init(detect_state_t *st);
void detect_core_feed_wifi(detect_state_t *st, const uint8_t *frame, size_t len, int8_t rssi, uint8_t ch, uint32_t now_s);
const char *detect_kind_key(uint8_t kind);
