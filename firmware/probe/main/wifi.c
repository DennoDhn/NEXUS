#include <math.h>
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
typedef struct { nx_ap_t ap; int8_t min, max; uint8_t passes, last; bool exact; int32_t sum; uint32_t sq; uint16_t frames; } slot_t;
static slot_t *s_tab; static volatile int s_n, s_lost, s_mgmt; static uint8_t s_pass;
static struct { uint16_t mgmt; int16_t noise; } s_ch[14];
// Runs in the Wi-Fi task; the table is only read after promiscuous mode is off.
static void rx(void *buf, wifi_promiscuous_pkt_type_t type) {
    static nx_ap_t a; const wifi_promiscuous_pkt_t *p = buf; int8_t r = p->rx_ctrl.rssi;
    if (type != WIFI_PKT_MGMT || p->rx_ctrl.sig_len < 40) return;
    s_mgmt++; int c = p->rx_ctrl.channel; if (c > 0 && c < 14) { if (!s_ch[c].mgmt || p->rx_ctrl.noise_floor < s_ch[c].noise) s_ch[c].noise = p->rx_ctrl.noise_floor; s_ch[c].mgmt++; }
    if (!beacon_parse(p->payload, p->rx_ctrl.sig_len - 4, &a)) return;
    int i = 0; while (i < s_n && memcmp(s_tab[i].ap.bssid, a.bssid, 6)) i++;
    if (i == s_n) {
        if (s_n == MAX_AP) {                                    // full: a clearly stronger one replaces the weakest
            i = 0; for (int k = 1; k < s_n; k++) if (s_tab[k].max < s_tab[i].max) i = k;
            s_lost++; if (r < s_tab[i].max + 5) return;
        } else s_n++;
        s_tab[i] = (slot_t){.ap = a, .min = 127, .max = -128, .last = 0xFF};
    } else {
        nx_ap_t *o = &s_tab[i].ap;                              // keep the most telling frame: probe responses carry names, beacons may hide them
        if ((a.wps_model[0] || !o->wps_model[0]) && (!a.hidden || o->hidden)) { bool load = o->has_load && !a.has_load; uint16_t st = o->load_stations; uint8_t u = o->load_util; *o = a; if (load) { o->has_load = true; o->load_stations = st; o->load_util = u; } }
        else o->tsf_s = a.tsf_s;
    }
    slot_t *s = &s_tab[i];
    // Strong access points are also heard on neighbouring channels, much weaker. Such frames count only as long as there is no better one.
    if (a.channel && a.channel != c) { if (s->exact) return; } else if (!s->exact) { s->exact = true; s->min = 127; s->max = -128; s->sum = s->sq = s->frames = 0; }
    if (r < s->min) s->min = r;
    if (r > s->max) s->max = r;
    if (s->last != s_pass) { s->last = s_pass; s->passes++; }
    if (s->frames < UINT16_MAX) { s->sum += r; s->sq += r * r; s->frames++; }
}
void wifi_radio(bool on) { if (nx_mode == MODE_BLE) { if (on) esp_wifi_start(); else esp_wifi_stop(); } }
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
static const char *cc(const char *c) { return c[0] >= 'A' && c[0] <= 'Z' && c[1] >= 'A' && c[1] <= 'Z' ? c : ""; }
// One measurement consists of several passes over all channels. Between them other work (Bluetooth) can run; results are merged.
bool wifi_begin(void) { wifi_radio(true); s_tab = calloc(MAX_AP, sizeof *s_tab); s_n = s_lost = s_mgmt = 0; s_pass = 0; memset(s_ch, 0, sizeof s_ch); return s_tab; }
void wifi_pass(scan_stat_t *r) {
    if (!s_tab) { r->err = ESP_ERR_NO_MEM; return; }
    int64_t t = esp_timer_get_time(); wifi_promiscuous_filter_t f = {.filter_mask = WIFI_PROMIS_FILTER_MASK_MGMT};
    esp_wifi_set_promiscuous_filter(&f); esp_wifi_set_promiscuous_rx_cb(rx); esp_wifi_set_promiscuous(true);
    // In access point mode return to the home channel between channels, otherwise the phone is thrown out.
    wifi_scan_config_t sc = {.show_hidden = true, .scan_type = WIFI_SCAN_TYPE_ACTIVE, .scan_time.active = {.min = 120, .max = 240}, .home_chan_dwell_time = nx_mode == MODE_AP ? 100 : 30};
    int e = esp_wifi_scan_start(&sc, true); if (e) r->err = e; else r->passes++;
    esp_wifi_set_promiscuous(false); esp_wifi_clear_ap_list(); s_pass++;
    r->ms += (esp_timer_get_time() - t) / 1000; r->aps = s_n; r->frames = s_mgmt; r->dropped = s_lost;
}
void wifi_end(scan_stat_t *r, int passes, bool report) {
    if (!s_tab) { wifi_radio(false); if (report) nx_out("wifi", "\"err\":%d,\"aps\":0", ESP_ERR_NO_MEM); return; }
    if (report) {
        char o[14 * 24] = ""; int w = 0; for (int c = 1; c < 14; c++) if (s_ch[c].mgmt) w += snprintf(o + w, sizeof o - w, "%s\"%d\":[%u,%d]", w ? "," : "", c, s_ch[c].mgmt, s_ch[c].noise);
        nx_out("wifi", "\"err\":%d,\"ms\":%d,\"passes\":%d,\"planned\":%d,\"aps\":%d,\"mgmt_frames\":%d,\"dropped\":%d,\"band\":\"2.4\",\"channels\":{%s}", r->err, r->ms, r->passes, passes, r->aps, r->frames, r->dropped, o);
    }
    for (int i = 0; report && i < s_n; i++) {
        slot_t *s = &s_tab[i]; nx_ap_t *a = &s->ap; char e[4][200], load[48] = ""; float m = (float)s->sum / s->frames, v = (float)s->sq / s->frames - m * m;
        nx_esc(e[0], 200, a->ssid); nx_esc(e[1], 200, a->wps_manufacturer); nx_esc(e[2], 200, a->wps_model); nx_esc(e[3], 200, a->wps_device);
        if (a->has_load) snprintf(load, sizeof load, ",\"stations\":%u,\"util\":%u", a->load_stations, a->load_util * 100 / 255);
        nx_out("ap", "\"bssid\":\"%02x:%02x:%02x:%02x:%02x:%02x\",\"ssid\":\"%s\",\"hidden\":%d,\"ch\":%u,\"width\":%u,\"rssi\":[%d,%d,%d],\"sd\":%.1f,\"n\":%u,\"passes\":%u,\"ht\":%d,\"vht\":%d,\"he\":%d,\"eht\":%d,\"streams\":%u,"
            "\"privacy\":%d,\"rsn\":%d,\"wpa1\":%d,\"akm\":%lu,\"cipher\":%lu,\"group\":%u,\"pmf\":[%d,%d],\"owe_t\":%d,\"wps\":%d,\"cat\":%u,\"k\":%d,\"v\":%d,\"r\":%d,\"tu\":%u,\"up_s\":%lu,\"cc\":\"%s\",\"cut\":%d,\"mfr\":\"%s\",\"model\":\"%s\",\"dev\":\"%s\"%s",
            a->bssid[0], a->bssid[1], a->bssid[2], a->bssid[3], a->bssid[4], a->bssid[5], e[0], a->hidden, a->channel, a->width_mhz, s->min, (int)lroundf(m), s->max, v > 0 ? sqrtf(v) : 0, s->frames, s->passes,
            a->ht, a->vht, a->he, a->eht, a->streams, a->privacy, a->rsn, a->wpa1, (unsigned long)a->akm, (unsigned long)a->pairwise, a->group_cipher, a->pmf_capable, a->pmf_required, a->owe_transition, a->wps, a->wps_category,
            a->rrm_k, a->btm_v, a->ft_r, a->beacon_tu, (unsigned long)a->tsf_s, cc(a->country), a->truncated, e[1], e[2], e[3], load);
    }
    free(s_tab); s_tab = NULL; wifi_radio(false);
}
scan_stat_t wifi_scan(int passes, bool report) {
    scan_stat_t r = {0}; wifi_begin();
    for (int i = 0; i < passes && !nx_stop; i++) { if (report) nx_out("step", "\"i\":%d,\"n\":%d,\"what\":\"wifi\"", i + 1, passes); wifi_pass(&r); }
    wifi_end(&r, passes, report); return r;
}
