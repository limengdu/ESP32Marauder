#pragma once
#include "quickjs.h"
#include <stdbool.h>
#include <stdint.h>

bool network_init(void);
void network_restore(JSContext *js, JSValue board);
void network_update(JSContext *js, JSValue board, bool ui_busy);
bool network_acquire_radio(void);
void network_release_radio(void);
bool network_suspend_for_154(void);
void network_resume_after_154(void);
bool network_is_online(void);
bool network_get_active_ap(uint8_t bssid[6], char ssid[33], uint8_t *channel, uint32_t *gateway_ip, int *if_index);
bool network_get_lan_info(uint32_t *ip_be, uint32_t *gw_be, uint32_t *mask_be, int *if_index);
