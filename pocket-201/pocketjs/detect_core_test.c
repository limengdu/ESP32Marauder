#include "main/detect_core.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

static void build_mgmt_hdr(uint8_t *buf, uint8_t subtype, const uint8_t da[6], const uint8_t sa[6], const uint8_t bssid[6])
{
    memset(buf, 0, 24);
    buf[0] = subtype;
    memcpy(buf + 4, da, 6);
    memcpy(buf + 10, sa, 6);
    memcpy(buf + 16, bssid, 6);
}

int main(void)
{
    detect_state_t st;
    detect_core_init(&st);

    const uint8_t bcast[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
    const uint8_t attacker[6] = {0xAA, 0xBB, 0xCC, 0x11, 0x22, 0x33};
    const uint8_t pine_mac[6] = {0xDE, 0xAD, 0xBE, 0xEF, 0x00, 0x01};
    const uint8_t drone_mac[6] = {0x60, 0x60, 0x1F, 0x12, 0x34, 0x56};

    /* 1. Deauth detection */
    uint8_t deauth[26];
    build_mgmt_hdr(deauth, 0xC0, bcast, attacker, attacker);
    deauth[24] = 7;
    deauth[25] = 0;
    detect_core_feed_wifi(&st, deauth, sizeof(deauth), -48, 6, 10);
    assert(st.deauth_count == 1);
    assert(st.event_count == 1);
    assert(st.events[0].kind == DETECT_DEAUTH);

    /* 2. SAE flood detection (>= 5 within 5s window) */
    uint8_t sae[30];
    build_mgmt_hdr(sae, 0xB0, bcast, attacker, attacker);
    sae[24] = 3; /* SAE auth algorithm = 0x0003 LE */
    sae[25] = 0;
    for (int i = 0; i < 4; i++) {
        detect_core_feed_wifi(&st, sae, sizeof(sae), -52, 6, 11);
    }
    assert(st.sae_count == 0);
    detect_core_feed_wifi(&st, sae, sizeof(sae), -52, 6, 11);
    assert(st.sae_count == 1);
    assert(st.event_count == 2);

    /* 3. Multi-SSID Pineapple detection (>= 4 distinct SSIDs from same MAC within 15s) */
    const char *ssids[4] = {"FreeWiFi", "Airport_5G", "CafeGuest", "Hotel_VIP"};
    for (int i = 0; i < 4; i++) {
        uint8_t bcn[80];
        build_mgmt_hdr(bcn, 0x80, bcast, pine_mac, pine_mac);
        memset(bcn + 24, 0, 12);
        size_t slen = strlen(ssids[i]);
        bcn[36] = 0;
        bcn[37] = (uint8_t)slen;
        memcpy(bcn + 38, ssids[i], slen);
        detect_core_feed_wifi(&st, bcn, 38 + slen, -55, 1, 12);
    }
    assert(st.pine_count == 1);
    assert(st.event_count == 3);

    /* 4. Drone RemoteID ASTM F3411 Vendor IE (FA:0B:BC:0D) */
    uint8_t rid_bcn[80];
    build_mgmt_hdr(rid_bcn, 0x80, bcast, drone_mac, drone_mac);
    memset(rid_bcn + 24, 0, 12);
    size_t p = 36;
    rid_bcn[p++] = 0xDD;
    rid_bcn[p++] = 30;
    rid_bcn[p++] = 0xFA;
    rid_bcn[p++] = 0x0B;
    rid_bcn[p++] = 0xBC;
    rid_bcn[p++] = 0x0D;
    rid_bcn[p++] = 0x01; /* msg counter */
    rid_bcn[p++] = 0x02; /* Basic ID type */
    rid_bcn[p++] = 0x12; /* UA type */
    const char *drone_id = "DJI-TEST-0042";
    memcpy(rid_bcn + p, drone_id, strlen(drone_id));
    p += 23;
    detect_core_feed_wifi(&st, rid_bcn, p, -61, 6, 13);
    assert(st.rid_count == 1);
    assert(st.event_count == 4);
    assert(st.events[3].kind == DETECT_REMOTEID);
    assert(strcmp(st.events[3].label, "DJI-TEST-0042") == 0);

    printf("Security detector core tests passed\n");
    return 0;
}
