#include "lan.h"
#include "lan_util.h"
#include "network.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "lwip/etharp.h"
#include "lwip/inet.h"
#include "lwip/netif.h"
#include "lwip/sockets.h"
#include "lwip/tcpip.h"
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum {
    LAN_CMD_NONE = 0,
    LAN_CMD_SCAN = 1,
    LAN_CMD_STOP = 2,
    LAN_CMD_CLEAR = 3,
    LAN_CMD_PING = 4,
    LAN_CMD_HEALTH = 5,
    LAN_CMD_AUDIT = 6,
    LAN_MAX_HOSTS = 64,
    LAN_PING_COUNT = 4,
    LAN_PING_ID = 0xC501,
    LAN_HEALTH_ID = 0xC502,
    LAN_HEALTH_COUNT = 20,
    LAN_HEALTH_INTERVAL_MS = 500,
    LAN_HEALTH_WAIT_MS = 800,
    LAN_AUDIT_MAX_HOSTS = 24,
    LAN_AUDIT_HOST_MS = 240,
    LAN_BATCH_SIZE = 4,
    LAN_BATCH_MS = 80,
    LAN_GRACE_MS = 400,
    LAN_PING_INTERVAL_MS = 600,
    LAN_PING_WAIT_MS = 700,
    HOST_SELF = 1 << 0,
    HOST_GW = 1 << 1,
    HOST_MAC = 1 << 2,
};

enum {
    PORT_RTSP_554 = 1 << 0,
    PORT_HTTP_80 = 1 << 1,
    PORT_HTTP_8080 = 1 << 2,
    PORT_HIK_8000 = 1 << 3,
    PORT_DAHUA_37777 = 1 << 4,
};

typedef struct {
    uint32_t ip_be;
    uint8_t mac[6];
    int16_t rtt_ms;
    uint8_t flags;
    uint8_t open_ports;
    uint8_t risk;
} lan_host_t;

static lan_host_t hosts[LAN_MAX_HOSTS];
static int host_count;
static uint32_t snapshot_version;

static bool scanning;
static int scan_if_index;
static uint32_t my_ip_be, gw_ip_be, mask_be;
static uint32_t scan_start_h, scan_end_h, scan_cursor_h, probed_count, total_hosts;
static int64_t next_batch_us, scan_done_us, last_publish_us;

static bool ping_active, ping_done, diag_pending_ping;
static int ping_sock = -1;
static uint32_t ping_ip_be;
static uint8_t ping_sent, ping_recv;
static int16_t ping_last_ms = -1, ping_min_ms = -1, ping_max_ms = -1, ping_avg_ms = -1;
static uint32_t ping_sum_ms;
static int64_t ping_next_us, ping_end_us, ping_send_us[LAN_PING_COUNT];
static char ping_err[24];
static uint32_t diag_gw_ip;

static bool health_active, health_done;
static int health_sock = -1, dns_sock = -1;
static uint32_t health_gw_be;
static uint8_t health_sent, health_recv;
static int16_t health_rtts[LAN_HEALTH_COUNT];
static int64_t health_send_us[LAN_HEALTH_COUNT];
static int64_t health_next_us, health_end_us;
static uint8_t dns_state; /* 0=idle, 1=testing, 2=ok, 3=fail */
static int16_t dns_ms = -1;
static int64_t dns_start_us;
static bool dns_fallback_sent;

static bool audit_active, audit_done, audit_pending_after_arp;
static int audit_socks[5] = {-1, -1, -1, -1, -1};
static int audit_idx, audit_probed, audit_total;
static int64_t audit_host_end_us;
static uint8_t audit_ports_cur;
static const uint16_t AUDIT_PORTS[5] = {554, 80, 8080, 8000, 37777};

typedef struct {
    int if_index;
    uint32_t probe_ips[LAN_BATCH_SIZE];
    int probe_count;
    struct {
        uint32_t ip_be;
        uint8_t mac[6];
    } entries[ARP_TABLE_SIZE];
    int entry_count;
} arp_step_ctx_t;

static void format_ip(uint32_t ip_be, char out[16])
{
    uint32_t h = ntohl(ip_be);
    snprintf(out, 16, "%u.%u.%u.%u",
             (unsigned)((h >> 24) & 0xFF),
             (unsigned)((h >> 16) & 0xFF),
             (unsigned)((h >> 8) & 0xFF),
             (unsigned)(h & 0xFF));
}

static void format_mac(const uint8_t mac[6], char out[18])
{
    snprintf(out, 18, "%02X:%02X:%02X:%02X:%02X:%02X",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

static int find_host(uint32_t ip_be)
{
    for (int i = 0; i < host_count; i++) {
        if (hosts[i].ip_be == ip_be) return i;
    }
    return -1;
}

static void upsert_host(uint32_t ip_be, const uint8_t mac[6], uint8_t add_flags)
{
    if (!ip_be) return;
    int idx = find_host(ip_be);
    if (idx < 0) {
        if (host_count >= LAN_MAX_HOSTS) return;
        idx = host_count++;
        memset(&hosts[idx], 0, sizeof(hosts[idx]));
        hosts[idx].ip_be = ip_be;
        hosts[idx].rtt_ms = -1;
    }
    if (mac && (mac[0] | mac[1] | mac[2] | mac[3] | mac[4] | mac[5]) != 0) {
        memcpy(hosts[idx].mac, mac, 6);
        hosts[idx].flags |= HOST_MAC;
    }
    if (ip_be == gw_ip_be && gw_ip_be) hosts[idx].flags |= HOST_GW;
    if (ip_be == my_ip_be && my_ip_be) hosts[idx].flags |= HOST_SELF;
    hosts[idx].flags |= add_flags;
}

static int cmp_hosts(const void *a, const void *b)
{
    const lan_host_t *ha = (const lan_host_t *)a;
    const lan_host_t *hb = (const lan_host_t *)b;
    if (ha->risk != hb->risk) return (int)hb->risk - (int)ha->risk;
    int ra = (ha->flags & HOST_GW) ? 0 : (ha->flags & HOST_SELF) ? 1 : 2;
    int rb = (hb->flags & HOST_GW) ? 0 : (hb->flags & HOST_SELF) ? 1 : 2;
    if (ra != rb) return ra - rb;
    uint32_t ia = ntohl(ha->ip_be);
    uint32_t ib = ntohl(hb->ip_be);
    return (ia > ib) - (ia < ib);
}

static void sort_hosts(void)
{
    if (host_count > 1) qsort(hosts, host_count, sizeof(hosts[0]), cmp_hosts);
}

static void arp_step_cb(void *arg)
{
    arp_step_ctx_t *ctx = (arp_step_ctx_t *)arg;
    struct netif *nif = netif_get_by_index((u8_t)ctx->if_index);
    ctx->entry_count = 0;
    if (!nif) return;

    /* Harvest resolved ARP entries before sending the next batch to avoid cache eviction. */
    for (size_t i = 0; i < ARP_TABLE_SIZE && ctx->entry_count < ARP_TABLE_SIZE; i++) {
        ip4_addr_t *ipaddr = NULL;
        struct netif *entry_nif = NULL;
        struct eth_addr *eth = NULL;
        if (etharp_get_entry(i, &ipaddr, &entry_nif, &eth) == 1 &&
            entry_nif == nif && ipaddr && eth && ip4_addr_get_u32(ipaddr)) {
            int k = ctx->entry_count++;
            ctx->entries[k].ip_be = ip4_addr_get_u32(ipaddr);
            memcpy(ctx->entries[k].mac, eth->addr, 6);
        }
    }

    for (int i = 0; i < ctx->probe_count; i++) {
        ip4_addr_t target;
        ip4_addr_set_u32(&target, ctx->probe_ips[i]);
        (void)etharp_request(nif, &target);
    }
}

static void harvest_and_probe(bool send_probes)
{
    arp_step_ctx_t ctx = {.if_index = scan_if_index};
    if (send_probes) {
        while (ctx.probe_count < LAN_BATCH_SIZE && scan_cursor_h <= scan_end_h) {
            uint32_t target_be = htonl(scan_cursor_h++);
            probed_count++;
            if (target_be == my_ip_be) continue;
            ctx.probe_ips[ctx.probe_count++] = target_be;
        }
    }
    if (tcpip_callback_wait(arp_step_cb, &ctx) == ERR_OK) {
        for (int i = 0; i < ctx.entry_count; i++) {
            uint32_t h = ntohl(ctx.entries[i].ip_be);
            if (((ctx.entries[i].ip_be ^ my_ip_be) & mask_be) == 0 && h != 0) {
                upsert_host(ctx.entries[i].ip_be, ctx.entries[i].mac, 0);
            }
        }
    }
}

static void close_ping_socket(void)
{
    if (ping_sock >= 0) {
        close(ping_sock);
        ping_sock = -1;
    }
}

static void close_health_sockets(void)
{
    if (health_sock >= 0) {
        close(health_sock);
        health_sock = -1;
    }
    if (dns_sock >= 0) {
        close(dns_sock);
        dns_sock = -1;
    }
}

static void close_audit_sockets(void)
{
    for (int i = 0; i < 5; i++) {
        if (audit_socks[i] >= 0) {
            close(audit_socks[i]);
            audit_socks[i] = -1;
        }
    }
}

static void reset_health_stats(void)
{
    health_active = false;
    health_done = false;
    health_sent = 0;
    health_recv = 0;
    dns_state = 0;
    dns_ms = -1;
    dns_fallback_sent = false;
    for (int i = 0; i < LAN_HEALTH_COUNT; i++) {
        health_rtts[i] = -2;
        health_send_us[i] = 0;
    }
}

static void send_dns_probe(uint32_t dns_be, int64_t now)
{
    if (dns_sock < 0) return;
    static const uint8_t query[29] = {
        0xC5, 0x02, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        7, 'e', 'x', 'a', 'm', 'p', 'l', 'e', 3, 'c', 'o', 'm', 0,
        0x00, 0x01, 0x00, 0x01
    };
    struct sockaddr_in dst = {0};
    dst.sin_family = AF_INET;
    dst.sin_port = htons(53);
    dst.sin_addr.s_addr = dns_be;
    (void)sendto(dns_sock, query, sizeof(query), 0, (const struct sockaddr *)&dst, sizeof(dst));
    if (dns_state == 0) {
        dns_state = 1;
        dns_start_us = now;
    }
}

static bool start_health(int64_t now)
{
    uint32_t ip = 0, gw = 0, mask = 0;
    int if_idx = 0;
    if (!network_is_online() || !network_get_lan_info(&ip, &gw, &mask, &if_idx) || !gw) {
        return false;
    }
    scanning = false;
    ping_active = false;
    audit_active = false;
    audit_pending_after_arp = false;
    close_ping_socket();
    close_audit_sockets();
    close_health_sockets();
    reset_health_stats();
    health_gw_be = gw;

    int ps = socket(AF_INET, SOCK_RAW, IPPROTO_ICMP);
    if (ps >= 0) {
        int fl = fcntl(ps, F_GETFL, 0);
        if (fl >= 0) (void)fcntl(ps, F_SETFL, fl | O_NONBLOCK);
        health_sock = ps;
    }
    int ds = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (ds >= 0) {
        int fl = fcntl(ds, F_GETFL, 0);
        if (fl >= 0) (void)fcntl(ds, F_SETFL, fl | O_NONBLOCK);
        dns_sock = ds;
        send_dns_probe(inet_addr("223.5.5.5"), now);
    } else {
        dns_state = 3;
    }
    if (health_sock < 0) {
        close_health_sockets();
        return false;
    }
    health_active = true;
    health_next_us = now;
    health_end_us = 0;
    return true;
}

static void step_health(int64_t now, bool *dirty)
{
    if (!health_active) return;
    if (health_sock >= 0) {
        uint8_t rx[128];
        struct sockaddr_in src = {0};
        socklen_t slen = sizeof(src);
        for (int iter = 0; iter < 4; iter++) {
            ssize_t n = recvfrom(health_sock, rx, sizeof(rx), MSG_DONTWAIT, (struct sockaddr *)&src, &slen);
            if (n <= 0) break;
            if (src.sin_addr.s_addr != health_gw_be) continue;
            uint16_t seq = 0;
            if (!lan_parse_icmp_reply(rx, (size_t)n, LAN_HEALTH_ID, &seq)) continue;
            if (seq < 1 || seq > LAN_HEALTH_COUNT) continue;
            int64_t sent_t = health_send_us[seq - 1];
            if (!sent_t) continue;
            health_send_us[seq - 1] = 0;
            int rtt = (int)((now - sent_t + 500) / 1000);
            if (rtt < 1) rtt = 1;
            if (rtt > 999) rtt = 999;
            health_rtts[seq - 1] = (int16_t)rtt;
            health_recv++;
            *dirty = true;
        }
    }

    if (dns_state == 1 && dns_sock >= 0) {
        uint8_t drx[128];
        ssize_t dn = recv(dns_sock, drx, sizeof(drx), MSG_DONTWAIT);
        if (dn >= 12 && drx[0] == 0xC5 && drx[1] == 0x02 && (drx[2] & 0x80) != 0 && (drx[3] & 0x0F) == 0) {
            int ms = (int)((now - dns_start_us + 500) / 1000);
            dns_ms = (int16_t)(ms < 1 ? 1 : ms > 9999 ? 9999 : ms);
            dns_state = 2;
            close(dns_sock);
            dns_sock = -1;
            *dirty = true;
        } else if (!dns_fallback_sent && now - dns_start_us >= 1200000LL) {
            dns_fallback_sent = true;
            send_dns_probe(inet_addr("1.1.1.1"), now);
        } else if (now - dns_start_us >= 2600000LL) {
            dns_state = 3;
            close(dns_sock);
            dns_sock = -1;
            *dirty = true;
        }
    }

    if (health_sent < LAN_HEALTH_COUNT && now >= health_next_us) {
        uint8_t pkt[32];
        static const uint8_t tag[8] = {'P', 'K', 'T', 'H', 'L', 'T', 'H', '1'};
        size_t len = lan_build_icmp_echo(pkt, sizeof(pkt), LAN_HEALTH_ID, (uint16_t)(health_sent + 1), tag, sizeof(tag));
        struct sockaddr_in dst = {0};
        dst.sin_family = AF_INET;
        dst.sin_addr.s_addr = health_gw_be;
        health_send_us[health_sent] = now;
        health_rtts[health_sent] = -1;
        if (sendto(health_sock, pkt, len, 0, (const struct sockaddr *)&dst, sizeof(dst)) <= 0 &&
            errno != EAGAIN && errno != EWOULDBLOCK) {
            health_send_us[health_sent] = 0;
        }
        health_sent++;
        health_next_us = now + (int64_t)LAN_HEALTH_INTERVAL_MS * 1000LL;
        if (health_sent >= LAN_HEALTH_COUNT) {
            health_end_us = now + (int64_t)LAN_HEALTH_WAIT_MS * 1000LL;
        }
        *dirty = true;
    } else if (health_sent >= LAN_HEALTH_COUNT &&
               (health_recv >= LAN_HEALTH_COUNT || (health_end_us > 0 && now >= health_end_us))) {
        close_health_sockets();
        if (dns_state == 1) dns_state = 3;
        health_active = false;
        health_done = true;
        *dirty = true;
    }
}

static uint8_t compute_host_risk(const lan_host_t *h)
{
    if (h->open_ports & (PORT_RTSP_554 | PORT_HIK_8000 | PORT_DAHUA_37777)) return 2;
    const char *v = (h->flags & HOST_MAC) ? lan_oui_vendor(h->mac) : "";
    bool cam = lan_is_camera_vendor(v);
    if (cam && (h->open_ports & (PORT_HTTP_80 | PORT_HTTP_8080))) return 2;
    if (cam || (h->open_ports & (PORT_HTTP_80 | PORT_HTTP_8080))) return 1;
    return 0;
}

static void audit_begin_host(int64_t now)
{
    close_audit_sockets();
    audit_ports_cur = 0;
    while (audit_idx < host_count && audit_probed < LAN_AUDIT_MAX_HOSTS) {
        lan_host_t *h = &hosts[audit_idx];
        if ((h->flags & (HOST_SELF | HOST_GW)) == 0 && h->ip_be) {
            h->open_ports = 0;
            for (int p = 0; p < 5; p++) {
                int s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
                if (s < 0) continue;
                int fl = fcntl(s, F_GETFL, 0);
                if (fl >= 0) (void)fcntl(s, F_SETFL, fl | O_NONBLOCK);
                struct sockaddr_in dst = {0};
                dst.sin_family = AF_INET;
                dst.sin_port = htons(AUDIT_PORTS[p]);
                dst.sin_addr.s_addr = h->ip_be;
                int rc = connect(s, (const struct sockaddr *)&dst, sizeof(dst));
                if (rc == 0) {
                    audit_ports_cur |= (uint8_t)(1u << p);
                    close(s);
                } else if (errno == EINPROGRESS) {
                    audit_socks[p] = s;
                } else {
                    close(s);
                }
            }
            audit_host_end_us = now + (int64_t)LAN_AUDIT_HOST_MS * 1000LL;
            return;
        }
        audit_idx++;
    }
    audit_active = false;
    audit_done = true;
    sort_hosts();
}

static void start_audit_phase(int64_t now)
{
    audit_idx = 0;
    audit_probed = 0;
    audit_total = 0;
    for (int i = 0; i < host_count; i++) {
        hosts[i].open_ports = 0;
        hosts[i].risk = compute_host_risk(&hosts[i]);
        if ((hosts[i].flags & (HOST_SELF | HOST_GW)) == 0 && audit_total < LAN_AUDIT_MAX_HOSTS) {
            audit_total++;
        }
    }
    audit_done = false;
    audit_active = true;
    audit_begin_host(now);
}

static void step_audit(int64_t now, bool *dirty)
{
    if (!audit_active) return;
    int pending = 0;
    for (int p = 0; p < 5; p++) {
        int s = audit_socks[p];
        if (s < 0) continue;
        fd_set wfds;
        FD_ZERO(&wfds);
        FD_SET(s, &wfds);
        struct timeval tv = {0, 0};
        if (select(s + 1, NULL, &wfds, NULL, &tv) > 0) {
            int err = 0;
            socklen_t elen = sizeof(err);
            if (getsockopt(s, SOL_SOCKET, SO_ERROR, &err, &elen) == 0 && err == 0) {
                audit_ports_cur |= (uint8_t)(1u << p);
            }
            close(s);
            audit_socks[p] = -1;
        } else {
            pending++;
        }
    }
    if (pending == 0 || now >= audit_host_end_us) {
        if (audit_idx < host_count) {
            hosts[audit_idx].open_ports = audit_ports_cur;
            hosts[audit_idx].risk = compute_host_risk(&hosts[audit_idx]);
        }
        audit_idx++;
        audit_probed++;
        audit_begin_host(now);
        *dirty = true;
    }
}

static void reset_ping_stats(void)
{
    ping_sent = 0;
    ping_recv = 0;
    ping_last_ms = -1;
    ping_min_ms = -1;
    ping_max_ms = -1;
    ping_avg_ms = -1;
    ping_sum_ms = 0;
    ping_done = false;
    ping_err[0] = 0;
    memset(ping_send_us, 0, sizeof(ping_send_us));
}

static bool start_arp_scan(int64_t now)
{
    uint32_t ip = 0, gw = 0, mask = 0;
    int if_idx = 0;
    uint32_t s_h = 0, e_h = 0;
    if (!network_get_lan_info(&ip, &gw, &mask, &if_idx) ||
        !lan_calc_subnet(ip, mask, &s_h, &e_h)) {
        return false;
    }
    if (ping_active) {
        close_ping_socket();
        ping_active = false;
    }
    my_ip_be = ip;
    gw_ip_be = gw;
    mask_be = mask;
    scan_if_index = if_idx;
    scan_start_h = s_h;
    scan_end_h = e_h;
    scan_cursor_h = s_h;
    probed_count = 0;
    total_hosts = (e_h - s_h) + 1u;
    host_count = 0;

    uint8_t my_mac[6] = {0};
    (void)esp_wifi_get_mac(WIFI_IF_STA, my_mac);
    if (gw_ip_be) upsert_host(gw_ip_be, NULL, HOST_GW);
    upsert_host(my_ip_be, my_mac, HOST_SELF);
    harvest_and_probe(false);
    sort_hosts();

    scanning = true;
    next_batch_us = now;
    scan_done_us = 0;
    last_publish_us = now;
    return true;
}

static bool start_ping(uint32_t target_be, int64_t now)
{
    if (!network_is_online() || !target_be) return false;
    if (scanning) scanning = false;
    close_ping_socket();
    reset_ping_stats();
    ping_ip_be = target_be;

    int sock = socket(AF_INET, SOCK_RAW, IPPROTO_ICMP);
    if (sock < 0) {
        snprintf(ping_err, sizeof(ping_err), "sock:%d", errno);
        ping_done = true;
        return true;
    }
    int flags = fcntl(sock, F_GETFL, 0);
    if (flags >= 0) (void)fcntl(sock, F_SETFL, flags | O_NONBLOCK);
    ping_sock = sock;
    ping_active = true;
    ping_next_us = now;
    ping_end_us = 0;
    return true;
}

static void send_one_ping(int64_t now)
{
    if (ping_sock < 0 || ping_sent >= LAN_PING_COUNT) return;
    uint8_t pkt[32];
    static const uint8_t tag[8] = {'P', 'K', 'T', 'L', 'A', 'N', 'V', '1'};
    size_t len = lan_build_icmp_echo(pkt, sizeof(pkt), LAN_PING_ID, (uint16_t)(ping_sent + 1), tag, sizeof(tag));
    struct sockaddr_in dst = {0};
    dst.sin_family = AF_INET;
    dst.sin_addr.s_addr = ping_ip_be;
    ssize_t wr = sendto(ping_sock, pkt, len, 0, (const struct sockaddr *)&dst, sizeof(dst));
    if (wr > 0) {
        ping_send_us[ping_sent] = now;
        ping_sent++;
    } else if (errno != EAGAIN && errno != EWOULDBLOCK) {
        snprintf(ping_err, sizeof(ping_err), "tx:%d", errno);
        close_ping_socket();
        ping_active = false;
        ping_done = true;
    } else {
        ping_sent++;
    }
}

static void poll_ping_rx(int64_t now)
{
    if (ping_sock < 0) return;
    uint8_t rx[128];
    struct sockaddr_in src = {0};
    socklen_t slen = sizeof(src);
    for (int iter = 0; iter < 4; iter++) {
        ssize_t n = recvfrom(ping_sock, rx, sizeof(rx), MSG_DONTWAIT, (struct sockaddr *)&src, &slen);
        if (n <= 0) break;
        if (src.sin_addr.s_addr != ping_ip_be) continue;
        uint16_t seq = 0;
        if (!lan_parse_icmp_reply(rx, (size_t)n, LAN_PING_ID, &seq)) continue;
        if (seq < 1 || seq > LAN_PING_COUNT) continue;
        int64_t sent_t = ping_send_us[seq - 1];
        if (!sent_t) continue;
        ping_send_us[seq - 1] = 0;
        int rtt = (int)((now - sent_t + 500) / 1000);
        if (rtt < 1) rtt = 1;
        if (rtt > 9999) rtt = 9999;
        ping_recv++;
        ping_last_ms = (int16_t)rtt;
        if (ping_min_ms < 0 || rtt < ping_min_ms) ping_min_ms = (int16_t)rtt;
        if (ping_max_ms < 0 || rtt > ping_max_ms) ping_max_ms = (int16_t)rtt;
        ping_sum_ms += (uint32_t)rtt;
        ping_avg_ms = (int16_t)(ping_sum_ms / ping_recv);
        int idx = find_host(ping_ip_be);
        if (idx >= 0) hosts[idx].rtt_ms = ping_avg_ms;
    }
}

static void publish_snapshot(JSContext *js, JSValue board, bool include_hosts)
{
    snapshot_version++;
    JSValue snap = JS_NewObject(js);
    double progress = total_hosts > 0 ? (double)probed_count / (double)total_hosts : 0.0;
    if (progress < 0.0) progress = 0.0;
    if (progress > 1.0) progress = 1.0;

    char ptarget[16] = "";
    if (ping_ip_be) format_ip(ping_ip_be, ptarget);

    JS_SetPropertyStr(js, snap, "version", JS_NewUint32(js, snapshot_version));
    JS_SetPropertyStr(js, snap, "scanning", JS_NewBool(js, scanning));
    JS_SetPropertyStr(js, snap, "probed", JS_NewUint32(js, probed_count));
    JS_SetPropertyStr(js, snap, "total", JS_NewUint32(js, total_hosts));
    JS_SetPropertyStr(js, snap, "progress", JS_NewFloat64(js, progress));
    JS_SetPropertyStr(js, snap, "hostCount", JS_NewInt32(js, host_count));

    JS_SetPropertyStr(js, snap, "pingActive", JS_NewBool(js, ping_active));
    JS_SetPropertyStr(js, snap, "pingTarget", JS_NewString(js, ptarget));
    JS_SetPropertyStr(js, snap, "pingSent", JS_NewInt32(js, ping_sent));
    JS_SetPropertyStr(js, snap, "pingRecv", JS_NewInt32(js, ping_recv));
    JS_SetPropertyStr(js, snap, "pingLastMs", ping_last_ms >= 0 ? JS_NewInt32(js, ping_last_ms) : JS_NULL);
    JS_SetPropertyStr(js, snap, "pingMinMs", ping_min_ms >= 0 ? JS_NewInt32(js, ping_min_ms) : JS_NULL);
    JS_SetPropertyStr(js, snap, "pingMaxMs", ping_max_ms >= 0 ? JS_NewInt32(js, ping_max_ms) : JS_NULL);
    JS_SetPropertyStr(js, snap, "pingAvgMs", ping_avg_ms >= 0 ? JS_NewInt32(js, ping_avg_ms) : JS_NULL);
    JS_SetPropertyStr(js, snap, "pingDone", JS_NewBool(js, ping_done));
    JS_SetPropertyStr(js, snap, "pingErr", JS_NewString(js, ping_err));

    JSValue hobj = JS_NewObject(js);
    int hmin = -1, hmax = -1, hsum = 0, hcnt = 0, jsum = 0, jcnt = 0, prev_r = -1;
    JSValue hrtts = JS_NewArray(js);
    for (int i = 0; i < LAN_HEALTH_COUNT; i++) {
        int v = health_rtts[i];
        JS_SetPropertyUint32(js, hrtts, (uint32_t)i, JS_NewInt32(js, v));
        if (v > 0) {
            if (hmin < 0 || v < hmin) hmin = v;
            if (hmax < 0 || v > hmax) hmax = v;
            hsum += v;
            hcnt++;
            if (prev_r > 0) {
                jsum += v > prev_r ? (v - prev_r) : (prev_r - v);
                jcnt++;
            }
            prev_r = v;
        } else if (v == -1) {
            prev_r = -1;
        }
    }
    int loss = health_sent > 0 ? (int)(((health_sent - health_recv) * 100u) / health_sent) : 0;
    JS_SetPropertyStr(js, hobj, "active", JS_NewBool(js, health_active));
    JS_SetPropertyStr(js, hobj, "done", JS_NewBool(js, health_done));
    JS_SetPropertyStr(js, hobj, "sent", JS_NewInt32(js, health_sent));
    JS_SetPropertyStr(js, hobj, "recv", JS_NewInt32(js, health_recv));
    JS_SetPropertyStr(js, hobj, "loss", JS_NewInt32(js, loss));
    JS_SetPropertyStr(js, hobj, "avgMs", hcnt > 0 ? JS_NewInt32(js, hsum / hcnt) : JS_NULL);
    JS_SetPropertyStr(js, hobj, "jitterMs", jcnt > 0 ? JS_NewInt32(js, jsum / jcnt) : JS_NULL);
    JS_SetPropertyStr(js, hobj, "minMs", hmin >= 0 ? JS_NewInt32(js, hmin) : JS_NULL);
    JS_SetPropertyStr(js, hobj, "maxMs", hmax >= 0 ? JS_NewInt32(js, hmax) : JS_NULL);
    JS_SetPropertyStr(js, hobj, "dnsState", JS_NewInt32(js, dns_state));
    JS_SetPropertyStr(js, hobj, "dnsMs", dns_ms >= 0 ? JS_NewInt32(js, dns_ms) : JS_NULL);
    JS_SetPropertyStr(js, hobj, "rtts", hrtts);
    JS_SetPropertyStr(js, snap, "health", hobj);

    int suspects = 0;
    for (int i = 0; i < host_count; i++) {
        if (hosts[i].risk >= 1) suspects++;
    }
    JS_SetPropertyStr(js, snap, "auditActive", JS_NewBool(js, audit_active || audit_pending_after_arp));
    JS_SetPropertyStr(js, snap, "auditDone", JS_NewBool(js, audit_done));
    JS_SetPropertyStr(js, snap, "auditProbed", JS_NewInt32(js, audit_probed));
    JS_SetPropertyStr(js, snap, "auditTotal", JS_NewInt32(js, audit_total));
    JS_SetPropertyStr(js, snap, "suspectCount", JS_NewInt32(js, suspects));

    if (include_hosts) {
        int limit = host_count;
        if (scanning && limit > 16) limit = 16;
        JSValue arr = JS_NewArray(js);
        for (int i = 0; i < limit; i++) {
            char ip_s[16], mac_s[18] = "";
            format_ip(hosts[i].ip_be, ip_s);
            if (hosts[i].flags & HOST_MAC) format_mac(hosts[i].mac, mac_s);
            JSValue o = JS_NewObject(js);
            JS_SetPropertyStr(js, o, "ip", JS_NewString(js, ip_s));
            JS_SetPropertyStr(js, o, "mac", JS_NewString(js, mac_s));
            JS_SetPropertyStr(js, o, "vendor", JS_NewString(js, (hosts[i].flags & HOST_MAC) ? lan_oui_vendor(hosts[i].mac) : ""));
            JS_SetPropertyStr(js, o, "self", JS_NewBool(js, (hosts[i].flags & HOST_SELF) != 0));
            JS_SetPropertyStr(js, o, "gw", JS_NewBool(js, (hosts[i].flags & HOST_GW) != 0));
            JS_SetPropertyStr(js, o, "rtt", hosts[i].rtt_ms >= 0 ? JS_NewInt32(js, hosts[i].rtt_ms) : JS_NULL);
            JS_SetPropertyStr(js, o, "ports", JS_NewInt32(js, hosts[i].open_ports));
            JS_SetPropertyStr(js, o, "risk", JS_NewInt32(js, hosts[i].risk));
            JS_SetPropertyUint32(js, arr, (uint32_t)i, o);
        }
        JS_SetPropertyStr(js, snap, "hosts", arr);
    }

    JS_SetPropertyStr(js, board, "lan", snap);
}

void lan_init(void)
{
    host_count = 0;
    scanning = false;
    ping_active = false;
    audit_active = false;
    audit_done = false;
    audit_pending_after_arp = false;
    close_ping_socket();
    close_health_sockets();
    close_audit_sockets();
    reset_ping_stats();
    reset_health_stats();
}

void lan_publish_initial(JSContext *js, JSValue board)
{
    publish_snapshot(js, board, true);
}

void lan_stop(void)
{
    scanning = false;
    ping_active = false;
    health_active = false;
    audit_active = false;
    audit_pending_after_arp = false;
    diag_pending_ping = false;
    close_ping_socket();
    close_health_sockets();
    close_audit_sockets();
}

void lan_trigger_diag(void)
{
    uint32_t ip = 0, gw = 0, mask = 0;
    int if_idx = 0;
    if (!network_get_lan_info(&ip, &gw, &mask, &if_idx)) {
        printf("C5 LAN diag err=offline\n");
        return;
    }
    diag_gw_ip = gw;
    diag_pending_ping = (gw != 0);
    if (start_arp_scan(esp_timer_get_time())) {
        char ip_s[16], gw_s[16];
        format_ip(ip, ip_s);
        format_ip(gw, gw_s);
        printf("C5 LAN scan start ip=%s gw=%s total=%u\n", ip_s, gw_s, (unsigned)total_hosts);
    }
}

void lan_update(JSContext *js, JSValue board, bool ui_busy)
{
    const int64_t now = esp_timer_get_time();
    bool dirty = false;
    bool pub_hosts = false;

    if (!network_is_online() && (scanning || ping_active || host_count > 0)) {
        lan_stop();
        host_count = 0;
        reset_ping_stats();
        dirty = true;
        pub_hosts = true;
    }

    JSValue cmd_v = JS_GetPropertyStr(js, board, "lanCmd");
    int32_t cmd = 0;
    if (JS_IsNumber(cmd_v)) JS_ToInt32(js, &cmd, cmd_v);
    JS_FreeValue(js, cmd_v);
    if (cmd) JS_SetPropertyStr(js, board, "lanCmd", JS_NewInt32(js, 0));

    if (cmd == LAN_CMD_SCAN) {
        audit_pending_after_arp = false;
        audit_active = false;
        close_audit_sockets();
        if (start_arp_scan(now)) {
            dirty = true;
            pub_hosts = true;
        }
    } else if (cmd == LAN_CMD_HEALTH) {
        if (start_health(now)) {
            dirty = true;
            pub_hosts = true;
        }
    } else if (cmd == LAN_CMD_AUDIT) {
        health_active = false;
        close_health_sockets();
        if (host_count > 0) {
            start_audit_phase(now);
            dirty = true;
            pub_hosts = true;
        } else if (start_arp_scan(now)) {
            audit_pending_after_arp = true;
            dirty = true;
            pub_hosts = true;
        }
    } else if (cmd == LAN_CMD_STOP) {
        if (scanning || ping_active || health_active || audit_active || audit_pending_after_arp) {
            lan_stop();
            sort_hosts();
            dirty = true;
            pub_hosts = true;
        }
    } else if (cmd == LAN_CMD_CLEAR) {
        lan_stop();
        host_count = 0;
        audit_done = false;
        reset_ping_stats();
        reset_health_stats();
        dirty = true;
        pub_hosts = true;
    } else if (cmd == LAN_CMD_PING) {
        JSValue tv = JS_GetPropertyStr(js, board, "lanTarget");
        const char *str = JS_ToCString(js, tv);
        struct in_addr addr = {0};
        if (str && inet_aton(str, &addr) != 0 && start_ping(addr.s_addr, now)) {
            dirty = true;
        }
        JS_FreeCString(js, str);
        JS_FreeValue(js, tv);
    }

    if (scanning) {
        if (now >= next_batch_us && scan_cursor_h <= scan_end_h) {
            harvest_and_probe(true);
            next_batch_us = now + (int64_t)LAN_BATCH_MS * 1000LL;
            if (scan_cursor_h > scan_end_h) {
                scan_done_us = now + (int64_t)LAN_GRACE_MS * 1000LL;
            }
        }
        if (scan_done_us > 0 && now >= scan_done_us) {
            harvest_and_probe(false);
            scanning = false;
            sort_hosts();
            dirty = true;
            pub_hosts = true;
            printf("C5 LAN scan done hosts=%d probed=%u\n", host_count, (unsigned)probed_count);
            for (int i = 0; i < host_count && i < 16; i++) {
                char ip_s[16], mac_s[18] = "-";
                format_ip(hosts[i].ip_be, ip_s);
                if (hosts[i].flags & HOST_MAC) format_mac(hosts[i].mac, mac_s);
                printf("C5 LAN host[%d] ip=%s mac=%s vendor=%s gw=%d self=%d\n",
                       i, ip_s, mac_s,
                       (hosts[i].flags & HOST_MAC) ? lan_oui_vendor(hosts[i].mac) : "",
                       (hosts[i].flags & HOST_GW) ? 1 : 0,
                       (hosts[i].flags & HOST_SELF) ? 1 : 0);
            }
            if (diag_pending_ping && diag_gw_ip) {
                diag_pending_ping = false;
                if (start_ping(diag_gw_ip, now)) dirty = true;
            }
            if (audit_pending_after_arp) {
                audit_pending_after_arp = false;
                start_audit_phase(now);
                dirty = true;
            }
        } else if (!ui_busy && now - last_publish_us >= 1000000LL) {
            last_publish_us = now;
            sort_hosts();
            dirty = true;
            pub_hosts = true;
        }
    }

    if (ping_active) {
        int prev_recv = ping_recv;
        poll_ping_rx(now);
        if (ping_recv != prev_recv) dirty = true;

        if (ping_sent < LAN_PING_COUNT && now >= ping_next_us) {
            send_one_ping(now);
            ping_next_us = now + (int64_t)LAN_PING_INTERVAL_MS * 1000LL;
            if (ping_sent >= LAN_PING_COUNT) {
                ping_end_us = now + (int64_t)LAN_PING_WAIT_MS * 1000LL;
            }
            dirty = true;
        } else if (ping_sent >= LAN_PING_COUNT && (ping_recv >= LAN_PING_COUNT || (ping_end_us > 0 && now >= ping_end_us))) {
            close_ping_socket();
            ping_active = false;
            ping_done = true;
            dirty = true;
            pub_hosts = true;
            char ptarget[16] = "";
            format_ip(ping_ip_be, ptarget);
            printf("C5 LAN ping done target=%s recv=%u/%u min=%d avg=%d max=%d err=%s\n",
                   ptarget, (unsigned)ping_recv, (unsigned)ping_sent,
                   (int)ping_min_ms, (int)ping_avg_ms, (int)ping_max_ms, ping_err);
        }
    }

    step_health(now, &dirty);
    step_audit(now, &dirty);
    if (audit_done && dirty) pub_hosts = true;

    if (dirty) publish_snapshot(js, board, pub_hosts);
}
