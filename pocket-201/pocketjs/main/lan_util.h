#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

bool lan_calc_subnet(uint32_t ip_be, uint32_t mask_be, uint32_t *start_host_out, uint32_t *end_host_out);
const char *lan_oui_vendor(const uint8_t mac[6]);
bool lan_is_camera_vendor(const char *vendor);
uint16_t lan_icmp_checksum(const uint8_t *data, size_t len);
size_t lan_build_icmp_echo(uint8_t *buf, size_t cap, uint16_t id, uint16_t seq, const uint8_t *payload, size_t payload_len);
bool lan_parse_icmp_reply(const uint8_t *pkt, size_t len, uint16_t expected_id, uint16_t *seq_out);
