#include "main/lan_util.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

static uint32_t ipv4_be(uint8_t a, uint8_t b, uint8_t c, uint8_t d)
{
#if defined(__BYTE_ORDER__) && __BYTE_ORDER__ == __ORDER_BIG_ENDIAN__
    return ((uint32_t)a << 24) | ((uint32_t)b << 16) | ((uint32_t)c << 8) | d;
#else
    return ((uint32_t)d << 24) | ((uint32_t)c << 16) | ((uint32_t)b << 8) | a;
#endif
}

int main(void)
{
    uint32_t s = 0, e = 0;

    /* Standard /24 subnet */
    assert(lan_calc_subnet(ipv4_be(192, 168, 1, 20), ipv4_be(255, 255, 255, 0), &s, &e));
    assert(s == ((192u << 24) | (168u << 16) | (1u << 8) | 1u));
    assert(e == ((192u << 24) | (168u << 16) | (1u << 8) | 254u));

    /* Smaller /26 subnet */
    assert(lan_calc_subnet(ipv4_be(10, 0, 5, 70), ipv4_be(255, 255, 255, 192), &s, &e));
    assert(s == ((10u << 24) | (5u << 8) | 65u));
    assert(e == ((10u << 24) | (5u << 8) | 126u));

    /* Larger /16 subnet clamped to active /24 */
    assert(lan_calc_subnet(ipv4_be(172, 16, 42, 99), ipv4_be(255, 255, 0, 0), &s, &e));
    assert(s == ((172u << 24) | (16u << 16) | (42u << 8) | 1u));
    assert(e == ((172u << 24) | (16u << 16) | (42u << 8) | 254u));

    /* Invalid /31, /32, non-contiguous masks */
    assert(!lan_calc_subnet(ipv4_be(192, 168, 1, 20), ipv4_be(255, 255, 255, 254), &s, &e));
    assert(!lan_calc_subnet(ipv4_be(192, 168, 1, 20), ipv4_be(255, 255, 255, 255), &s, &e));
    assert(!lan_calc_subnet(ipv4_be(192, 168, 1, 20), ipv4_be(255, 0, 255, 0), &s, &e));

    /* MAC OUI lookup & Private MAC check */
    const uint8_t zero[6] = {0};
    const uint8_t esp_mac[6] = {0xD0, 0xCF, 0x13, 0xE2, 0x22, 0x68};
    const uint8_t priv_mac[6] = {0xBA, 0xC5, 0x99, 0x68, 0x2A, 0x75};
    const uint8_t unk_mac[6] = {0x00, 0xAA, 0xBB, 0x11, 0x22, 0x33};
    assert(strcmp(lan_oui_vendor(zero), "") == 0);
    assert(strcmp(lan_oui_vendor(esp_mac), "Espressif") == 0);
    assert(strcmp(lan_oui_vendor(priv_mac), "Private") == 0);
    assert(strcmp(lan_oui_vendor(unk_mac), "") == 0);

    /* ICMP echo build + checksum validation */
    uint8_t icmp[32];
    const uint8_t payload[4] = {'P', 'K', 'T', '1'};
    size_t n = lan_build_icmp_echo(icmp, sizeof(icmp), 0xC501, 3, payload, sizeof(payload));
    assert(n == 12);
    assert(icmp[0] == 8 && icmp[1] == 0);
    assert(lan_icmp_checksum(icmp, n) == 0);

    /* Parse raw IPv4-wrapped ICMP Echo Reply */
    uint8_t rx[20 + 12] = {0};
    rx[0] = 0x45; /* IPv4, IHL=20 */
    rx[9] = 1;    /* ICMP */
    memcpy(rx + 20, icmp, n);
    rx[20] = 0; /* Echo Reply */
    uint16_t seq = 0;
    assert(lan_parse_icmp_reply(rx, sizeof(rx), 0xC501, &seq));
    assert(seq == 3);
    assert(!lan_parse_icmp_reply(rx, sizeof(rx), 0xC502, &seq));

    printf("LAN util tests passed\n");
    return 0;
}
