#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "board.h"
#include "esp_heap_caps.h"
#include "esp_partition.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "link.h"
#include "nx.h"
static size_t freeb(void) { return heap_caps_get_free_size(MALLOC_CAP_8BIT); }
static size_t large(void) { return heap_caps_get_largest_free_block(MALLOC_CAP_8BIT); }
void heap_line(const char *tag) { nx_out("heap", "\"tag\":\"%s\",\"free\":%u,\"min_ever\":%u,\"largest\":%u,\"dma\":%u", tag, (unsigned)freeb(), (unsigned)heap_caps_get_minimum_free_size(MALLOC_CAP_8BIT), (unsigned)large(), (unsigned)heap_caps_get_free_size(MALLOC_CAP_DMA)); }
static volatile bool s_watch; static size_t s_min_free, s_min_large; static uint32_t s_samples;
static void watcher(void *a) { for (;;) { if (s_watch) { size_t f = freeb(), l = large(); if (f < s_min_free) s_min_free = f; if (l < s_min_large) s_min_large = l; s_samples++; } vTaskDelay(pdMS_TO_TICKS(50)); } }
void heap_watch(bool on, const char *tag) {
    static bool made; if (!made) { made = true; xTaskCreate(watcher, "heap", 2048, NULL, 7, NULL); }
    if (on) { s_min_free = s_min_large = SIZE_MAX; s_samples = 0; s_watch = true; return; }
    s_watch = false; vTaskDelay(pdMS_TO_TICKS(60));
    nx_out("heap_load", "\"tag\":\"%s\",\"min_free\":%u,\"min_largest\":%u,\"samples\":%lu", tag, (unsigned)s_min_free, (unsigned)s_min_large, (unsigned long)s_samples);
}
// Same work again and again: a leak or fragmentation shows as a trend in free/largest.
void qa_soak(int rounds) {
    size_t f0 = 0, l0 = 0; heap_watch(true, ""); int done = 0;
    for (; done < rounds && !nx_stop; done++) {
        scan_stat_t w = wifi_scan(1, false); int b = nx_mode == MODE_BLE ? ble_scan(5, false) : -1;
        if (done == 1) { f0 = freeb(); l0 = large(); }           // the first round allocates permanent buffers
        nx_out("soak", "\"round\":%d,\"aps\":%d,\"wifi_err\":%d,\"bt\":%d,\"free\":%u,\"largest\":%u", done + 1, w.aps, w.err, b, (unsigned)freeb(), (unsigned)large());
    }
    heap_watch(false, "soak");
    if (f0) nx_out("soak_end", "\"rounds\":%d,\"free_change\":%d,\"largest_change\":%d,\"uptime_s\":%lld", done, (int)freeb() - (int)f0, (int)large() - (int)l0, esp_timer_get_time() / 1000000);
}
static volatile bool s_fill; static volatile uint32_t s_filled;
static void filler(void *a) {
    static uint8_t b[230];
    while (s_fill) { memcpy(b, (void *)&s_filled, 4); if (nx_push(REC_FILL, b, sizeof b)) s_filled++; else vTaskDelay(1); }
    vTaskDelete(NULL);
}
static void fill(bool on) { static int64_t t0; if (on) { s_filled = 0; s_fill = true; t0 = esp_timer_get_time(); xTaskCreate(filler, "fill", 2560, NULL, 4, NULL); return; }
    s_fill = false; float s = (esp_timer_get_time() - t0) / 1e6f; nx_out("through", "\"records\":%lu,\"payload\":230,\"seconds\":%.1f,\"kbit_s\":%.1f", (unsigned long)s_filled, s, s_filled * 230 * 8 / s / 1000); vTaskDelay(pdMS_TO_TICKS(300)); }
void qa_through(int seconds) {
    if (!nx_connected()) { nx_out("through", "\"error\":\"no_phone\""); return; }
    heap_watch(true, ""); fill(true); for (int i = 0; i < seconds * 10 && !nx_stop; i++) vTaskDelay(pdMS_TO_TICKS(100)); fill(false); heap_watch(false, "through");
}
// Does phone traffic hide Wi-Fi networks? Order quiet, busy, busy, quiet cancels slow drift.
void qa_coex(int rounds) {
    if (!nx_connected()) { nx_out("coex", "\"error\":\"no_phone\""); return; }
    heap_watch(true, "");
    for (int i = 0; i < rounds * 4 && !nx_stop; i++) {
        bool busy = i % 4 == 1 || i % 4 == 2; if (busy) fill(true);
        scan_stat_t w = wifi_scan(1, false); if (busy) fill(false);
        nx_out("coex", "\"i\":%d,\"busy\":%d,\"aps\":%d,\"frames\":%d,\"ms\":%d,\"err\":%d,\"connected\":%d", i, busy, w.aps, w.frames, w.ms, w.err, nx_connected());
    }
    heap_watch(false, "coex"); nx_out("coex_end", "\"rounds\":%d", rounds);
}
void qa_loss(int n) {                                            // the phone cuts the link itself and checks for gaps
    nx_out("loss_begin", "\"n\":%d", n); int refused = 0;
    for (int i = 0; i < n && !nx_stop; i++) { char b[64]; int k = snprintf(b, sizeof b, "{\"t\":\"loss\",\"i\":%d}", i); refused += !nx_push(REC_JSON, b, k); vTaskDelay(pdMS_TO_TICKS(20)); }
    nx_out("loss_end", "\"n\":%d,\"refused\":%d", n, refused);
}
void qa_bench(void) {                                            // Bluetooth never started: reference for the coexistence comparison
    for (int i = 0; i < 6 && !nx_stop; i++) { scan_stat_t w = wifi_scan(1, false); nx_out("bench", "\"i\":%d,\"aps\":%d,\"frames\":%d,\"ms\":%d,\"err\":%d,\"free\":%u,\"largest\":%u", i, w.aps, w.frames, w.ms, w.err, (unsigned)freeb(), (unsigned)large()); }
}
void qa_energy(void) {
    nx_power_t p;
    for (int lit = 1; lit >= 0; lit--) {
        board_backlight(lit); vTaskDelay(pdMS_TO_TICKS(1000)); float s = 0; int n = 0;
        for (int i = 0; i < 50 && !nx_stop; i++) { if (!board_power_read(&p)) { s += p.ibat_ma; n++; } vTaskDelay(pdMS_TO_TICKS(100)); }
        if (n) nx_out("energy", "\"backlight\":%d,\"avg_ma\":%.1f,\"vbat\":%.3f,\"usb\":%d", lit, s / n, p.vbat, p.vbus_ok);
    }
    board_backlight(true);
}
// Battery log in the spool partition: survives an empty battery, read out later over USB.
typedef struct { uint32_t up; uint16_t mv; int16_t ma10; uint16_t aps; uint8_t profile, tag; uint32_t crc; } batt_t;
static const esp_partition_t *spool(void) { return esp_partition_find_first(ESP_PARTITION_TYPE_DATA, 0x40, "spool"); }
void batt_run(int profile) {
    const esp_partition_t *sp = spool(); nx_power_t p = {0}; char t[24];
    if (!sp || board_power_read(&p)) { nx_out("batt", "\"error\":\"unavailable\""); return; }
    nx_out("batt", "\"state\":\"unplug_now\",\"profile\":%d,\"vbat\":%.3f", profile, p.vbat);
    board_text(11, "USB abziehen", 0xFFE0, 0x0861);
    for (int i = 0; i < 1200 && p.vbus_ok && !nx_stop; i++) { vTaskDelay(pdMS_TO_TICKS(100)); board_power_read(&p); }
    if (p.vbus_ok) { board_text(11, "", 0, 0x0861); nx_out("batt", "\"state\":\"not_unplugged\""); return; }
    esp_partition_erase_range(sp, 0, SPOOL_BATT);
    int64_t t0 = esp_timer_get_time(); board_backlight(false);
    for (size_t off = 0; off + sizeof(batt_t) <= SPOOL_BATT && !nx_stop; off += sizeof(batt_t)) {
        int aps = 0xFFFF; if (profile == 1) aps = wifi_scan(1, false).aps;   // 0: only reachable over Bluetooth, 1: one Wi-Fi scan per 30 s
        float s = 0; int n = 0;
        while (esp_timer_get_time() - t0 < (int64_t)(off / sizeof(batt_t) + 1) * 30000000 && !nx_stop) {
            if (!board_power_read(&p)) { s += p.ibat_ma; n++; if (p.vbus_ok) nx_stop = true; }
            if (board_btn_b()) nx_stop = true;
            vTaskDelay(pdMS_TO_TICKS(250));
        }
        batt_t r = {.up = (esp_timer_get_time() - t0) / 1000000, .mv = p.vbat * 1000, .ma10 = n ? s / n * 10 : 0, .aps = aps, .profile = profile, .tag = 0xB7};
        r.crc = link_crc(0, (uint8_t *)&r, offsetof(batt_t, crc)); esp_partition_write(sp, off, &r, sizeof r);
    }
    board_backlight(true); snprintf(t, sizeof t, "%.2f V", p.vbat); board_text(11, t, 0xFFFF, 0x0861);
    nx_out("batt", "\"state\":\"ended\",\"usb\":%d,\"vbat\":%.3f", p.vbus_ok, p.vbat);
}
void batt_dump(void) {
    const esp_partition_t *sp = spool(); batt_t r; int n = 0, bad = 0;
    for (size_t off = 0; sp && off + sizeof r <= SPOOL_BATT && !nx_stop; off += sizeof r) {
        esp_partition_read(sp, off, &r, sizeof r); if (r.up == UINT32_MAX) break;
        if (r.tag != 0xB7 || r.crc != link_crc(0, (uint8_t *)&r, offsetof(batt_t, crc))) { bad++; continue; }
        nx_out("batt_row", "\"s\":%lu,\"mv\":%u,\"ma\":%.1f,\"aps\":%d,\"profile\":%u", (unsigned long)r.up, r.mv, r.ma10 / 10.0, r.aps == 0xFFFF ? -1 : r.aps, r.profile); n++;
    }
    nx_out("batt_end", "\"rows\":%d,\"bad\":%d", n, bad);
}
