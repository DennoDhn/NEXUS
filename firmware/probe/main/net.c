// Inventory of the network whose password the user entered. Credentials stay in RAM and are never printed.
#include <errno.h>
#include <fcntl.h>
#include <string.h>
#include <unistd.h>
#include "esp_netif.h"
#include "esp_netif_net_stack.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "lwip/etharp.h"
#include "lwip/sockets.h"
#include "nx.h"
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
static void ports(uint32_t ip, char *out, size_t cap) {          // plain connect, nothing is sent
    static const uint16_t P[] = {80, 443, 554, 8080, 8554, 1883, 9100};
    int fd[7]; size_t o = 0; fd_set w; FD_ZERO(&w); int max = -1; out[0] = 0;
    for (int i = 0; i < 7; i++) {
        struct sockaddr_in s = {.sin_family = AF_INET, .sin_port = htons(P[i]), .sin_addr.s_addr = htonl(ip)};
        fd[i] = socket(AF_INET, SOCK_STREAM, 0); if (fd[i] < 0) continue;
        fcntl(fd[i], F_SETFL, O_NONBLOCK); connect(fd[i], (struct sockaddr *)&s, sizeof s);
    }
    for (int round = 0; round < 3; round++) {
        FD_ZERO(&w); max = -1; for (int i = 0; i < 7; i++) if (fd[i] >= 0) { FD_SET(fd[i], &w); if (fd[i] > max) max = fd[i]; }
        struct timeval tv = {.tv_usec = 250000};
        if (max < 0 || select(max + 1, NULL, &w, NULL, &tv) <= 0) break;
        for (int i = 0; i < 7; i++) if (fd[i] >= 0 && FD_ISSET(fd[i], &w)) {
            int e = 1; socklen_t l = sizeof e; getsockopt(fd[i], SOL_SOCKET, SO_ERROR, &e, &l);
            if (!e && o + 7 < cap) o += snprintf(out + o, cap - o, "%s%u", o ? "," : "", P[i]);
            close(fd[i]); fd[i] = -1;
        }
    }
    for (int i = 0; i < 7; i++) if (fd[i] >= 0) close(fd[i]);
}
void net_inventory(const char *ssid, const char *pass) {
    if (nx_mode == MODE_AP) { nx_out("net", "\"error\":\"only_in_bluetooth_mode\""); return; }
    esp_netif_t *n = esp_netif_get_handle_from_ifkey("WIFI_STA_DEF"); esp_netif_ip_info_t ip = {0};
    wifi_config_t c = {.sta = {.threshold.authmode = pass[0] ? WIFI_AUTH_WPA_PSK : WIFI_AUTH_OPEN, .pmf_cfg.capable = true, .sae_pwe_h2e = WPA3_SAE_PWE_BOTH}};
    strlcpy((char *)c.sta.ssid, ssid, sizeof c.sta.ssid); strlcpy((char *)c.sta.password, pass, sizeof c.sta.password);
    esp_wifi_set_config(WIFI_IF_STA, &c); memset(&c, 0, sizeof c);
    int err = esp_wifi_connect();
    for (int i = 0; i < 150 && !ip.ip.addr && !nx_stop; i++) {
        wifi_ap_record_t up; vTaskDelay(pdMS_TO_TICKS(100));
        if (!esp_wifi_sta_get_ap_info(&up)) esp_netif_get_ip_info(n, &ip);   // address of an earlier join may linger
    }
    if (!ip.ip.addr) nx_out("net", "\"error\":\"join_failed\",\"rc\":%d", err);
    else {
        uint32_t me = ntohl(ip.ip.addr), mask = ntohl(ip.netmask.addr); arp_t a = {.nif = esp_netif_get_netif_impl(n), .base = me & 0xFFFFFF00}; int hosts = 0; wifi_ap_record_t r = {0};
        esp_wifi_sta_get_ap_info(&r);
        nx_out("net", "\"ip\":\"" IPSTR "\",\"gw\":\"" IPSTR "\",\"prefix\":%d,\"rssi\":%d,\"scope\":\"" IPSTR "/24\"", IP2STR(&ip.ip), IP2STR(&ip.gw), __builtin_popcount(mask), r.rssi, IP2STR(&(esp_ip4_addr_t){htonl(a.base)}));
        for (a.from = 1; a.from < 255 && !nx_stop; a.from += BATCH) {
            memset(a.hit, 0, sizeof a.hit);
            for (int t = 0; t < 3; t++) { a.ask = true; esp_netif_tcpip_exec(arp_step, &a); vTaskDelay(pdMS_TO_TICKS(120)); a.ask = false; esp_netif_tcpip_exec(arp_step, &a); }
            for (int i = 0; i < BATCH; i++) if (a.hit[i]) {
                uint32_t h = a.base + a.from + i; char p[48]; if (h == me) continue;
                ports(h, p, sizeof p); hosts++; const uint8_t *m = a.mac[i];
                nx_out("host", "\"ip\":\"" IPSTR "\",\"mac\":\"%02x:%02x:%02x:%02x:%02x:%02x\",\"gateway\":%d,\"ports\":[%s]", IP2STR(&(esp_ip4_addr_t){htonl(h)}), m[0], m[1], m[2], m[3], m[4], m[5], h == ntohl(ip.gw.addr), p);
            }
        }
        nx_out("net_end", "\"hosts\":%d,\"complete\":%d", hosts, !nx_stop);
    }
    esp_wifi_disconnect(); esp_wifi_set_config(WIFI_IF_STA, &(wifi_config_t){0});
}
