// Inventory of the network whose password the user entered. Credentials stay in RAM and are never printed.
#include <errno.h>
#include <fcntl.h>
#include <string.h>
#include <stdlib.h>
#include <strings.h>
#include <unistd.h>
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_netif_net_stack.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "lwip/etharp.h"
#include "lwip/sockets.h"
#include "ping/ping_sock.h"
#include "nx.h"
#include "sdkconfig.h"
#define BATCH 8                                                  // lwIP keeps 10 ARP entries
typedef struct { struct netif *nif; uint32_t base; int from; bool ask; uint8_t mac[BATCH][6]; bool hit[BATCH]; } arp_t;
static esp_err_t arp_step(void *x) {
    arp_t *a = x;
    for (int i = 0; i < BATCH; i++) {
        ip4_addr_t ip = {.addr = htonl(a->base + a->from + i)};
        if (a->ask) { if (a->from + i < 255) etharp_request(a->nif, &ip); continue; }
        struct eth_addr *m; const ip4_addr_t *found;
        if (etharp_find_addr(a->nif, &ip, &m, &found) >= 0) { memcpy(a->mac[i], m->addr, 6); a->hit[i] = true; }
    }
    return ESP_OK;
}
static const uint16_t P[] = {22, 23, 53, 80, 443, 445, 554, 631, 1400, 1883, 8000, 8008, 8080, 8443, 8554, 9100};
#define GROUP 8
static void ports(uint32_t ip, char *out, size_t cap) {          // plain connect, nothing is sent
    size_t o = 0; out[0] = 0;
    for (int g = 0; g < sizeof P / sizeof *P; g += GROUP) {
        int fd[GROUP], max; fd_set w;
        for (int i = 0; i < GROUP; i++) {
            struct sockaddr_in s = {.sin_family = AF_INET, .sin_port = htons(P[g + i]), .sin_addr.s_addr = htonl(ip)};
            fd[i] = socket(AF_INET, SOCK_STREAM, 0); if (fd[i] < 0) continue;
            fcntl(fd[i], F_SETFL, O_NONBLOCK); connect(fd[i], (struct sockaddr *)&s, sizeof s);
        }
        for (int round = 0; round < 3; round++) {
            FD_ZERO(&w); max = -1; for (int i = 0; i < GROUP; i++) if (fd[i] >= 0) { FD_SET(fd[i], &w); if (fd[i] > max) max = fd[i]; }
            struct timeval tv = {.tv_usec = 250000};
            if (max < 0 || select(max + 1, NULL, &w, NULL, &tv) <= 0) break;
            for (int i = 0; i < GROUP; i++) if (fd[i] >= 0 && FD_ISSET(fd[i], &w)) {
                int e = 1; socklen_t l = sizeof e; getsockopt(fd[i], SOL_SOCKET, SO_ERROR, &e, &l);
                if (!e && o + 7 < cap) o += snprintf(out + o, cap - o, "%s%u", o ? "," : "", P[g + i]);
                close(fd[i]); fd[i] = -1;
            }
        }
        for (int i = 0; i < GROUP; i++) if (fd[i] >= 0) close(fd[i]);
    }
}
// ---- how good is the connection to the router from here
typedef struct { SemaphoreHandle_t end; uint32_t ok, lost, min, max, sum; } ping_t;
static void on_ok(esp_ping_handle_t h, void *x) { ping_t *p = x; uint32_t t = 0; esp_ping_get_profile(h, ESP_PING_PROF_TIMEGAP, &t, sizeof t); if (!p->ok || t < p->min) p->min = t; if (t > p->max) p->max = t; p->sum += t; p->ok++; }
static void on_lost(esp_ping_handle_t h, void *x) { ((ping_t *)x)->lost++; }
static void on_end(esp_ping_handle_t h, void *x) { xSemaphoreGive(((ping_t *)x)->end); }
static void quality(uint32_t gw) {
    ping_t p = {.end = xSemaphoreCreateBinary()}; esp_ping_handle_t h; esp_ping_config_t c = ESP_PING_DEFAULT_CONFIG();
    c.count = 30; c.interval_ms = 100; c.timeout_ms = 500; c.task_stack_size = 2560; ip_addr_set_ip4_u32(&c.target_addr, gw);
    esp_ping_callbacks_t cb = {.cb_args = &p, .on_ping_success = on_ok, .on_ping_timeout = on_lost, .on_ping_end = on_end};
    if (p.end && !esp_ping_new_session(&c, &cb, &h)) {
        esp_ping_start(h); for (int i = 0; i < 200 && xSemaphoreTake(p.end, pdMS_TO_TICKS(100)) != pdTRUE; i++) if (nx_stop) esp_ping_stop(h);
        esp_ping_delete_session(h); vTaskDelay(pdMS_TO_TICKS(700));   // the ping task ends by itself and still uses p until then
    }
    wifi_ap_record_t r = {0}; esp_wifi_sta_get_ap_info(&r);
    nx_out("line", "\"sent\":%lu,\"lost\":%lu,\"ms\":[%lu,%lu,%lu],\"rssi\":%d", (unsigned long)(p.ok + p.lost), (unsigned long)p.lost, (unsigned long)p.min, (unsigned long)(p.ok ? p.sum / p.ok : 0), (unsigned long)p.max, r.rssi);
    if (p.end) vSemaphoreDelete(p.end);
}
// ---- what devices say about themselves: DNS service discovery and UPnP. The phone reads the DNS answers.
static uint8_t s_buf[1024];
static size_t question(uint8_t *b) {                             // asks for the usual home services in one packet
    static const char *const S[] = {"_http", "_ipp", "_printer", "_airplay", "_raop", "_googlecast", "_hap", "_homekit", "_spotify-connect", "_sonos", "_rtsp", "_axis-video", "_smb", "_ssh", "_mqtt", "_matter", "_device-info", "_workstation", "_hue"};
    int n = sizeof S / sizeof *S; uint8_t *p = b; memset(p, 0, 12); p[5] = n + 1; p += 12;
    for (int i = 0; i <= n; i++) {
        size_t l = i < n ? strlen(S[i]) : 9; *p++ = l; memcpy(p, i < n ? S[i] : "_services", l); p += l;
        if (i == n) { memcpy(p, "\x07_dns-sd", 8); p += 8; }
        memcpy(p, i == n || (i < n && !strcmp(S[i], "_matter")) ? "\x04_udp\x05local" : "\x04_tcp\x05local", 12); p += 12;   // 12 bytes with the closing 0
        *p++ = 0; *p++ = 12; *p++ = 0; *p++ = 1;                 // PTR, IN
    }
    return p - b;
}
static bool tag(const char *x, const char *name, char *out, size_t cap) {
    char open[24]; int l = snprintf(open, sizeof open, "<%s>", name); const char *a = strstr(x, open); out[0] = 0; if (!a) return false;
    const char *e = strchr(a += l, '<'); if (!e) return false;
    size_t n = e - a < cap ? e - a : cap - 1; memcpy(out, a, n); out[n] = 0; return true;
}
/** Reads the description a device offers. Only from the device itself, at most 4 KB. */
static void describe(uint32_t ip, const char *location, const char *server) {
    static const char *const T[] = {"friendlyName", "manufacturer", "modelName", "modelNumber", "deviceType"}; char v[5][64] = {{0}}, e[6][140]; unsigned a, b, c, d, port = 80; int at = 0;
    char *x = NULL; bool own = (sscanf(location, "http://%u.%u.%u.%u:%u%n", &a, &b, &c, &d, &port, &at) == 5 && at) || (port = 80, sscanf(location, "http://%u.%u.%u.%u%n", &a, &b, &c, &d, &at) == 4 && at);
    if (own && (a << 24 | b << 16 | c << 8 | d) == ip && port && port < 65536 && (x = malloc(4097))) {
        int fd = socket(AF_INET, SOCK_STREAM, 0); struct timeval tv = {.tv_sec = 1}; size_t n = 0; struct sockaddr_in s = {.sin_family = AF_INET, .sin_port = htons(port), .sin_addr.s_addr = htonl(ip)};
        if (fd >= 0) {
            fd_set w; FD_ZERO(&w); FD_SET(fd, &w); int fl = fcntl(fd, F_GETFL), er = 1; socklen_t l = sizeof er; fcntl(fd, F_SETFL, fl | O_NONBLOCK); connect(fd, (struct sockaddr *)&s, sizeof s);
            if (select(fd + 1, NULL, &w, NULL, &tv) > 0) getsockopt(fd, SOL_SOCKET, SO_ERROR, &er, &l);
            fcntl(fd, F_SETFL, fl); setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv); setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
            int k = er ? 0 : snprintf(x, 4096, "GET %.180s HTTP/1.0\r\nHost: %u.%u.%u.%u:%u\r\nConnection: close\r\n\r\n", location[at] == '/' ? location + at : "/", a, b, c, d, port);
            if (k && send(fd, x, k, 0) == k) for (int r, i = 0; i < 40 && n < 4096 && (r = recv(fd, x + n, 4096 - n, 0)) > 0; i++) n += r;
            close(fd);
        }
        x[n] = 0; for (int i = 0; i < 5; i++) tag(x, T[i], v[i], sizeof v[i]);
        free(x);
    }
    for (int i = 0; i < 5; i++) nx_esc(e[i], sizeof e[i], v[i]);
    nx_out("upnp", "\"ip\":\"" IPSTR "\",\"name\":\"%s\",\"mfr\":\"%s\",\"model\":\"%s\",\"number\":\"%s\",\"type\":\"%s\",\"server\":\"%s\"", IP2STR(&(esp_ip4_addr_t){htonl(ip)}), e[0], e[1], e[2], e[3], e[4], nx_esc(e[5], sizeof e[5], server));
}
static void header(const char *r, const char *name, char *out, size_t cap) {
    out[0] = 0; size_t l = strlen(name);
    for (const char *p = r; p && *p; p = strchr(p, '\n'), p = p ? p + 1 : p) if (!strncasecmp(p, name, l) && p[l] == ':') { p += l + 1; while (*p == ' ') p++; size_t n = strcspn(p, "\r\n"); if (n >= cap) n = cap - 1; memcpy(out, p, n); out[n] = 0; return; }
}
static void announcements(uint32_t net, uint32_t mask) {
    static const char SEARCH[] = "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: upnp:rootdevice\r\n\r\n";
    int m = socket(AF_INET, SOCK_DGRAM, 0), u = socket(AF_INET, SOCK_DGRAM, 0); struct sockaddr_in md = {.sin_family = AF_INET, .sin_port = htons(5353), .sin_addr.s_addr = inet_addr("224.0.0.251")}, ud = {.sin_family = AF_INET, .sin_port = htons(1900), .sin_addr.s_addr = inet_addr("239.255.255.250")};
    struct { uint32_t ip; char location[200], server[64]; } *f = calloc(12, sizeof *f); int nf = 0, answers = 0; int64_t t0 = esp_timer_get_time();
    for (int64_t next = 0, t; m >= 0 && u >= 0 && (t = esp_timer_get_time() - t0) < 4500000 && !nx_stop;) {
        if (t >= next) { size_t q = question(s_buf); sendto(m, s_buf, q, 0, (struct sockaddr *)&md, sizeof md); sendto(u, SEARCH, sizeof SEARCH - 1, 0, (struct sockaddr *)&ud, sizeof ud); next = t + 1500000; if (next > 3000000) next = INT64_MAX; }
        fd_set r; FD_ZERO(&r); FD_SET(m, &r); FD_SET(u, &r); struct timeval tv = {.tv_usec = 200000}; if (select((m > u ? m : u) + 1, &r, NULL, NULL, &tv) <= 0) continue;
        struct sockaddr_in from; socklen_t l = sizeof from; bool dns = FD_ISSET(m, &r); int n = recvfrom(dns ? m : u, s_buf, sizeof s_buf - 1, 0, (struct sockaddr *)&from, &l); uint32_t ip = ntohl(from.sin_addr.s_addr);
        if (n < 12 || (ip & mask) != (net & mask)) continue;     // only devices of this network
        if (dns) {
            if (answers++ >= 60) continue;
            static char hex[1801]; int k = n > 900 ? 900 : n; for (int i = 0; i < k; i++) sprintf(hex + 2 * i, "%02x", s_buf[i]);
            nx_out("mdns", "\"ip\":\"" IPSTR "\",\"raw\":\"%s\"", IP2STR(&(esp_ip4_addr_t){from.sin_addr.s_addr}), hex);
        } else if (f && nf < 12) {
            s_buf[n] = 0; char loc[200]; header((char *)s_buf, "location", loc, sizeof loc); int i = 0, same = 0; while (i < nf && (f[i].ip != ip || strcmp(f[i].location, loc))) { same += f[i].ip == ip; i++; }
            if (i == nf && same < 2) { f[nf].ip = ip; strcpy(f[nf].location, loc); header((char *)s_buf, "server", f[nf].server, sizeof f[nf].server); nf++; }
        }
    }
    if (m >= 0) close(m);
    if (u >= 0) close(u);
    for (int i = 0; i < nf && !nx_stop; i++) describe(f[i].ip, f[i].location, f[i].server);
    free(f);
}
static volatile int s_reason;
static void left(void *a, esp_event_base_t b, int32_t id, void *d) { s_reason = ((wifi_event_sta_disconnected_t *)d)->reason; }
#if CONFIG_NX_EMU_NET
void emu_describe(uint32_t ip, const char *location) { describe(ip, location, "emu"); }
void emu_announce(uint32_t ip) { announcements(ip, 0xFFFFFF00); }
void emu_quality(uint32_t gw) { quality(htonl(gw)); }
#endif
void net_inventory(const char *ssid, const char *pass) {
    if (nx_mode == MODE_AP) { nx_out("net", "\"error\":\"only_in_bluetooth_mode\""); return; }
    esp_netif_t *n = esp_netif_get_handle_from_ifkey("WIFI_STA_DEF"); esp_netif_ip_info_t ip = {0};
    wifi_config_t c = {.sta = {.threshold.authmode = pass[0] ? WIFI_AUTH_WPA_PSK : WIFI_AUTH_OPEN, .pmf_cfg.capable = true, .sae_pwe_h2e = WPA3_SAE_PWE_BOTH}};
    strlcpy((char *)c.sta.ssid, ssid, sizeof c.sta.ssid); strlcpy((char *)c.sta.password, pass, sizeof c.sta.password);
    wifi_radio(true); esp_wifi_set_config(WIFI_IF_STA, &c); memset(&c, 0, sizeof c);
    static bool made; if (!made) { made = true; esp_event_handler_register(WIFI_EVENT, WIFI_EVENT_STA_DISCONNECTED, left, NULL); }
    s_reason = 0; int err = esp_wifi_connect(), tries = 0;
    for (int i = 0; i < 150 && !ip.ip.addr && !nx_stop; i++) {
        wifi_ap_record_t up; vTaskDelay(pdMS_TO_TICKS(100));
        if (s_reason && tries < 2) { int r = s_reason; vTaskDelay(pdMS_TO_TICKS(300)); if (s_reason == r) { s_reason = 0; tries++; esp_wifi_connect(); } }   // a single refusal can be chance
        else if (s_reason) break;
        if (!esp_wifi_sta_get_ap_info(&up)) esp_netif_get_ip_info(n, &ip);   // address of an earlier join may linger
    }
    if (!ip.ip.addr) nx_out("net", "\"error\":\"join_failed\",\"rc\":%d,\"reason\":%d", err, s_reason);
    else {
        uint32_t me = ntohl(ip.ip.addr), mask = ntohl(ip.netmask.addr); arp_t a = {.nif = esp_netif_get_netif_impl(n), .base = me & 0xFFFFFF00}; int hosts = 0; uint32_t lo = me & (mask | 0xFFFFFF00), hi = lo | ~(mask | 0xFFFFFF00); esp_netif_dns_info_t dns = {0};
        wifi_ap_record_t r = {0};                                // lo and hi: the scan never leaves the own network
        esp_wifi_sta_get_ap_info(&r);
        esp_netif_get_dns_info(n, ESP_NETIF_DNS_MAIN, &dns);
        nx_out("net", "\"bssid\":\"%02x:%02x:%02x:%02x:%02x:%02x\",\"ch\":%d,\"dns\":\"" IPSTR "\",\"ip\":\"" IPSTR "\",\"gw\":\"" IPSTR "\",\"prefix\":%d,\"rssi\":%d,\"scope\":\"" IPSTR "/24\"", r.bssid[0], r.bssid[1], r.bssid[2], r.bssid[3], r.bssid[4], r.bssid[5], r.primary, IP2STR(&dns.ip.u_addr.ip4), IP2STR(&ip.ip), IP2STR(&ip.gw), __builtin_popcount(mask), r.rssi, IP2STR(&(esp_ip4_addr_t){htonl(a.base)}));
        if (!nx_stop) quality(ip.gw.addr);
        for (a.from = 1; a.from < 255 && !nx_stop; a.from += BATCH) {
            if (a.base + a.from + BATCH <= lo || a.base + a.from >= hi) continue;
            nx_out("step", "\"i\":%d,\"n\":255,\"what\":\"net\"", a.from);
            memset(a.hit, 0, sizeof a.hit);
            for (int t = 0; t < 3; t++) { a.ask = true; esp_netif_tcpip_exec(arp_step, &a); vTaskDelay(pdMS_TO_TICKS(120)); a.ask = false; esp_netif_tcpip_exec(arp_step, &a); }
            for (int i = 0; i < BATCH; i++) if (a.hit[i]) {
                uint32_t h = a.base + a.from + i; char p[96]; if (h == me || h <= lo || h >= hi) continue;
                ports(h, p, sizeof p); hosts++; const uint8_t *m = a.mac[i];
                nx_out("host", "\"ip\":\"" IPSTR "\",\"mac\":\"%02x:%02x:%02x:%02x:%02x:%02x\",\"gateway\":%d,\"ports\":[%s]", IP2STR(&(esp_ip4_addr_t){htonl(h)}), m[0], m[1], m[2], m[3], m[4], m[5], h == ntohl(ip.gw.addr), p);
            }
        }
        if (!nx_stop) { nx_out("step", "\"i\":255,\"n\":255,\"what\":\"names\""); announcements(me, mask | 0xFFFFFF00); }
        nx_out("net_end", "\"hosts\":%d,\"complete\":%d", hosts, !nx_stop);
    }
    esp_wifi_disconnect(); esp_wifi_set_config(WIFI_IF_STA, &(wifi_config_t){0}); wifi_radio(false);
}
