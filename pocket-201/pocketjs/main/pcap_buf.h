#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define PCAP_MAGIC 0xa1b2c3d4u
#define PCAP_VER_MAJOR 2u
#define PCAP_VER_MINOR 4u
#define PCAP_SNAPLEN 2500u
#define PCAP_LINKTYPE_IEEE802_11 105u
#define PCAP_GLOBAL_HDR_LEN 24u
#define PCAP_PKT_HDR_LEN 16u

enum {
    CAP_MODE_RAW = 0,
    CAP_MODE_BEACON = 1,
    CAP_MODE_PROBE = 2,
    CAP_MODE_EVENTS = 3,
};

typedef struct {
    uint32_t total_pkts;
    uint32_t mgmt_pkts;
    uint32_t ctrl_pkts;
    uint32_t data_pkts;
    uint32_t beacon_pkts;
    uint32_t probe_pkts;
    uint32_t deauth_pkts;
    uint32_t eapol_pkts;
    uint32_t dropped_pkts;
    uint32_t used_bytes;
    uint32_t capacity_bytes;
    bool full;
} pcap_stats_t;

typedef struct {
    uint8_t *data;
    uint32_t capacity;
    uint32_t used;
    uint8_t mode;
    bool has_target;
    uint8_t target_bssid[6];
    pcap_stats_t stats;
} pcap_buf_t;

typedef struct {
    uint32_t seq;
    uint32_t ts_ms;
    uint16_t len;
    uint8_t ftype;
    uint8_t subtype;
    uint8_t flags;
    uint8_t addr_count;
    uint8_t addr1[6];
    uint8_t addr2[6];
    uint8_t addr3[6];
    char label[33];
    uint8_t preview[16];
    uint8_t preview_len;
} pcap_pkt_summary_t;

void pcap_buf_init(pcap_buf_t *b, uint8_t *storage, uint32_t capacity);
void pcap_buf_reset(pcap_buf_t *b, uint8_t mode, const uint8_t *target_bssid);
void pcap_buf_clear(pcap_buf_t *b);
bool pcap_buf_append(pcap_buf_t *b, const uint8_t *frame, uint32_t len, uint32_t ts_sec, uint32_t ts_usec);
size_t pcap_buf_extract_recent(const pcap_buf_t *b, pcap_pkt_summary_t *out, size_t max_out);
const char *pcap_pkt_kind_name(uint8_t ftype, uint8_t subtype, uint8_t flags);
