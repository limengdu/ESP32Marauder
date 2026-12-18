#include "main/pcap_buf.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

static uint16_t u16_le(const uint8_t *p)
{
    return (uint16_t)p[0] | ((uint16_t)p[1] << 8);
}

static uint32_t u32_le(const uint8_t *p)
{
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

static void fill_addrs(uint8_t *f, const uint8_t a1[6], const uint8_t a2[6], const uint8_t a3[6])
{
    memcpy(f + 4, a1, 6);
    memcpy(f + 10, a2, 6);
    memcpy(f + 16, a3, 6);
}

int main(void)
{
    static uint8_t storage[512];
    pcap_buf_t buf;
    const uint8_t ap1[6] = {0xAA, 0xBB, 0xCC, 0x11, 0x22, 0x33};
    const uint8_t ap2[6] = {0x11, 0x22, 0x33, 0x44, 0x55, 0x66};
    const uint8_t sta[6] = {0xDE, 0xAD, 0xBE, 0xEF, 0x00, 0x01};
    const uint8_t bcast[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};

    uint8_t beacon[36] = {0x80, 0x00};
    fill_addrs(beacon, bcast, ap1, ap1);

    uint8_t beacon_other[36] = {0x80, 0x00};
    fill_addrs(beacon_other, bcast, ap2, ap2);

    uint8_t probe[30] = {0x40, 0x00};
    fill_addrs(probe, bcast, sta, bcast);

    uint8_t deauth[26] = {0xC0, 0x00};
    fill_addrs(deauth, sta, ap1, ap1);

    uint8_t ctrl_ack[10] = {0xD4, 0x00};

    uint8_t qos_eapol[48] = {0x88, 0x02};
    fill_addrs(qos_eapol, sta, ap1, ap1);
    const uint8_t llc_eapol[8] = {0xAA, 0xAA, 0x03, 0x00, 0x00, 0x00, 0x88, 0x8E};
    memcpy(qos_eapol + 26, llc_eapol, 8);

    uint8_t plain_data[40] = {0x08, 0x01};
    fill_addrs(plain_data, ap1, sta, ap1);

    pcap_buf_init(&buf, storage, sizeof(storage));
    pcap_buf_reset(&buf, CAP_MODE_RAW, NULL);
    assert(buf.used == 24);
    assert(u32_le(storage) == PCAP_MAGIC);
    assert(u16_le(storage + 4) == 2);
    assert(u16_le(storage + 6) == 4);
    assert(u32_le(storage + 16) == PCAP_SNAPLEN);
    assert(u32_le(storage + 20) == PCAP_LINKTYPE_IEEE802_11);

    assert(pcap_buf_append(&buf, beacon, sizeof(beacon), 1, 250000));
    assert(pcap_buf_append(&buf, probe, sizeof(probe), 1, 500000));
    assert(pcap_buf_append(&buf, deauth, sizeof(deauth), 2, 0));
    assert(pcap_buf_append(&buf, ctrl_ack, sizeof(ctrl_ack), 2, 10));
    assert(pcap_buf_append(&buf, qos_eapol, sizeof(qos_eapol), 2, 20));
    assert(pcap_buf_append(&buf, plain_data, sizeof(plain_data), 2, 30));

    assert(buf.stats.total_pkts == 6);
    assert(buf.stats.mgmt_pkts == 3);
    assert(buf.stats.ctrl_pkts == 1);
    assert(buf.stats.data_pkts == 2);
    assert(buf.stats.beacon_pkts == 1);
    assert(buf.stats.probe_pkts == 1);
    assert(buf.stats.deauth_pkts == 1);
    assert(buf.stats.eapol_pkts == 1);

    pcap_buf_reset(&buf, CAP_MODE_BEACON, ap1);
    assert(pcap_buf_append(&buf, beacon, sizeof(beacon), 0, 1));
    assert(!pcap_buf_append(&buf, beacon_other, sizeof(beacon_other), 0, 2));
    assert(!pcap_buf_append(&buf, deauth, sizeof(deauth), 0, 3));
    assert(buf.stats.total_pkts == 1 && buf.stats.beacon_pkts == 1);

    pcap_buf_reset(&buf, CAP_MODE_PROBE, NULL);
    assert(!pcap_buf_append(&buf, beacon, sizeof(beacon), 0, 1));
    assert(pcap_buf_append(&buf, probe, sizeof(probe), 0, 2));
    assert(buf.stats.total_pkts == 1 && buf.stats.probe_pkts == 1);

    pcap_buf_reset(&buf, CAP_MODE_EVENTS, ap1);
    assert(!pcap_buf_append(&buf, beacon, sizeof(beacon), 0, 1));
    assert(!pcap_buf_append(&buf, plain_data, sizeof(plain_data), 0, 2));
    assert(pcap_buf_append(&buf, deauth, sizeof(deauth), 0, 3));
    assert(pcap_buf_append(&buf, qos_eapol, sizeof(qos_eapol), 0, 4));
    assert(buf.stats.total_pkts == 2);
    assert(buf.stats.deauth_pkts == 1);
    assert(buf.stats.eapol_pkts == 1);

    uint8_t small_storage[96];
    pcap_buf_init(&buf, small_storage, sizeof(small_storage));
    pcap_buf_reset(&buf, CAP_MODE_RAW, NULL);
    assert(pcap_buf_append(&buf, beacon, sizeof(beacon), 0, 1));
    assert(buf.used == 24 + 16 + 36);
    assert(!pcap_buf_append(&buf, beacon, sizeof(beacon), 0, 2));
    assert(buf.stats.full == true);
    assert(buf.stats.dropped_pkts == 1);
    assert(buf.used == 24 + 16 + 36);

    pcap_buf_init(&buf, storage, sizeof(storage));
    pcap_buf_reset(&buf, CAP_MODE_RAW, NULL);
    uint8_t beacon_named[46] = {0x80, 0x00};
    fill_addrs(beacon_named, bcast, ap1, ap1);
    beacon_named[36] = 0x00;
    beacon_named[37] = 0x08;
    memcpy(beacon_named + 38, "SeeedLab", 8);

    uint8_t probe_named[32] = {0x40, 0x00};
    fill_addrs(probe_named, bcast, sta, bcast);
    probe_named[24] = 0x00;
    probe_named[25] = 0x06;
    memcpy(probe_named + 26, "Home5G", 6);

    assert(pcap_buf_append(&buf, beacon_named, sizeof(beacon_named), 0, 100000));
    assert(pcap_buf_append(&buf, ctrl_ack, sizeof(ctrl_ack), 0, 200000));
    assert(pcap_buf_append(&buf, probe_named, sizeof(probe_named), 1, 300000));
    assert(pcap_buf_append(&buf, deauth, sizeof(deauth), 1, 400000));
    assert(pcap_buf_append(&buf, qos_eapol, sizeof(qos_eapol), 2, 500000));
    assert(pcap_buf_append(&buf, ctrl_ack, sizeof(ctrl_ack), 2, 600000));

    pcap_pkt_summary_t out[4];
    size_t got = pcap_buf_extract_recent(&buf, out, 4);
    assert(got == 4);
    // Newest-first non-control preference skips ctrl_ack (#6 and #2).
    assert(out[0].seq == 5 && strcmp(pcap_pkt_kind_name(out[0].ftype, out[0].subtype, out[0].flags), "EAPOL") == 0);
    assert((out[0].flags & 0x01u) != 0);
    assert(out[1].seq == 4 && strcmp(pcap_pkt_kind_name(out[1].ftype, out[1].subtype, out[1].flags), "Deauth") == 0);
    assert((out[1].flags & 0x02u) != 0);
    assert(out[2].seq == 3 && strcmp(out[2].label, "Home5G") == 0);
    assert(out[3].seq == 1 && strcmp(out[3].label, "SeeedLab") == 0);
    assert(out[3].ts_ms == 100 && out[3].addr_count == 3);
    assert(memcmp(out[3].addr2, ap1, 6) == 0);
    assert(out[3].preview_len == 16 && out[3].preview[0] == 0x80);

    pcap_buf_clear(&buf);
    assert(buf.used == 0 && buf.stats.total_pkts == 0 && !buf.stats.full);
    assert(pcap_buf_extract_recent(&buf, out, 4) == 0);

    printf("PCAP buffer tests passed\n");
    return 0;
}
