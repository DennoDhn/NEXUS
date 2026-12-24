#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "beacon.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "nx.h"
#define MAX_AP 48
typedef struct { nx_ap_t ap; int8_t min, max; int32_t sum; uint16_t frames; } slot_t;
static slot_t *s_tab; static volatile int s_n, s_dropped, s_mgmt;
// Runs in the Wi-Fi task; the table is only read after promiscuous mode is off.
static void rx(void *buf, wifi_promiscuous_pkt_type_t type) {
    static nx_ap_t a; const wifi_promiscuous_pkt_t *p = buf;
    if (type != WIFI_PKT_MGMT || p->rx_ctrl.sig_len < 40) return;
    s_mgmt++;
    if (!beacon_parse(p->payload, p->rx_ctrl.sig_len - 4, &a)) return;
    int i = 0; while (i < s_n && memcmp(s_tab[i].ap.bssid, a.bssid, 6)) i++;
    if (i == s_n) {
        if (s_n == MAX_AP) { s_dropped++; return; }
        s_tab[i] = (slot_t){.ap = a, .min = 127, .max = -128}; s_n++;
    } else if (a.wps_model[0]) s_tab[i].ap = a;                // probe response carries more than the beacon
    slot_t *s = &s_tab[i]; int8_t r = p->rx_ctrl.rssi;
    if (r < s->min) s->min = r;
    if (r > s->max) s->max = r;
    s->sum += r; s->frames++;
}
void wifi_up(bool ap, const char *ssid, const char *pass) {
    esp_netif_init(); esp_event_loop_create_default(); esp_netif_create_default_wifi_sta();
    if (ap) esp_netif_create_default_wifi_ap();
    wifi_init_config_t c = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&c));
    esp_wifi_set_storage(WIFI_STORAGE_RAM);
    esp_wifi_set_mode(ap ? WIFI_MODE_APSTA : WIFI_MODE_STA);
    wifi_country_t cc = {.cc = "DE", .schan = 1, .nchan = 13, .policy = WIFI_COUNTRY_POLICY_MANUAL}; esp_wifi_set_country(&cc);
    if (ap) {
        wifi_config_t w = {.ap = {.channel = 6, .authmode = WIFI_AUTH_WPA2_PSK, .max_connection = 1, .pmf_cfg.capable = true}};
        strlcpy((char *)w.ap.ssid, ssid, sizeof w.ap.ssid); strlcpy((char *)w.ap.password, pass, sizeof w.ap.password);
        ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_AP, &w));
    }
    ESP_ERROR_CHECK(esp_wifi_start());
}
scan_stat_t wifi_scan(bool report) {
    scan_stat_t r = {0};
    s_tab = calloc(MAX_AP, sizeof *s_tab);
    if (!s_tab) { r.err = ESP_ERR_NO_MEM; nx_out("wifi", "\"error\":\"no_mem\""); return r; }
    s_n = s_dropped = s_mgmt = 0; int64_t t = esp_timer_get_time();
    wifi_promiscuous_filter_t f = {.filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT};
    esp_wifi_set_promiscuous_filter(&f); esp_wifi_set_promiscuous_rx_cb(rx); esp_wifi_set_promiscuous(true);
    // In access point mode return to the home channel between channels, otherwise the phone is thrown out.
    wifi_scan_config_t sc = {.show_hidden = true, .scan_type = WIFI_SCAN_TYPE_ACTIVE, .scan_time.active = {.min = 120, .max = 240}, .home_chan_dwell_time = nx_mode == MODE_AP ? 100 : 30};
    r.err = esp_wifi_scan_start(&sc, true);
    esp_wifi_set_promiscuous(false); esp_wifi_clear_ap_list();
    r.ms = (esp_timer_get_time() - t) / 1000; r.aps = s_n; r.frames = s_mgmt; r.dropped = s_dropped;
    if (report) nx_out("wifi", "\"err\":%d,\"ms\":%d,\"aps\":%d,\"mgmt_frames\":%d,\"dropped\":%d,\"band\":\"2.4\"", r.err, r.ms, r.aps, r.frames, r.dropped);
    for (int i = 0; report && i < s_n && !nx_stop; i++) {
        slot_t *s = &s_tab[i]; nx_ap_t *a = &s->ap; char e[4][200], load[48] = "";
        nx_esc(e[0], 200, a->ssid); nx_esc(e[1], 200, a->wps_manufacturer); nx_esc(e[2], 200, a->wps_model); nx_esc(e[3], 200, a->wps_device);
        if (a->has_load) snprintf(load, sizeof load, ",\"stations\":%u,\"util\":%u", a->load_stations, a->load_util * 100 / 255);
        nx_out("ap", "\"bssid\":\"%02x:%02x:%02x:%02x:%02x:%02x\",\"ssid\":\"%s\",\"hidden\":%d,\"ch\":%u,\"width\":%u,\"rssi\":[%d,%d,%d],\"n\":%u,\"ht\":%d,\"vht\":%d,\"he\":%d,\"eht\":%d,"
            "\"privacy\":%d,\"rsn\":%d,\"wpa1\":%d,\"akm\":%lu,\"cipher\":%lu,\"pmf\":[%d,%d],\"wps\":%d,\"k\":%d,\"v\":%d,\"r\":%d,\"mfr\":\"%s\",\"model\":\"%s\",\"dev\":\"%s\"%s",
            a->bssid[0], a->bssid[1], a->bssid[2], a->bssid[3], a->bssid[4], a->bssid[5], e[0], a->hidden, a->channel, a->width_mhz, s->min, (int)(s->sum / s->frames), s->max, s->frames,
            a->ht, a->vht, a->he, a->eht, a->privacy, a->rsn, a->wpa1, (unsigned long)a->akm, (unsigned long)a->pairwise, a->pmf_capable, a->pmf_required, a->wps, a->rrm_k, a->btm_v, a->ft_r, e[1], e[2], e[3], load);
    }
    free(s_tab); s_tab = NULL; return r;
}
