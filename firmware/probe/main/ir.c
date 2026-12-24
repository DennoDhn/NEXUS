#include "ir.h"
static int number(const uint8_t *p, size_t n, size_t *i, uint32_t *v) {      // LEB128, at most 3 bytes
    int shift = 0; *v = 0;
    do { if (*i == n || shift > 14) return -3; *v |= (uint32_t)(p[*i] & 0x7F) << shift; shift += 7; } while (p[(*i)++] & 0x80);
    return 0;
}
static int times(const uint8_t *p, size_t n, size_t i, uint32_t *us, size_t cap) {
    size_t k = 0; uint32_t v;
    while (i < n) {
        if (number(p, n, &i, &v)) return -3;
        if (k == cap || !v || v > 500000 || (k % 2 == 0 && v > 20000)) return -4;     // LED never on for more than 20 ms
        us[k++] = v;
    }
    return k;
}
int ir_parse(const uint8_t *p, size_t n, uint32_t *hz, uint32_t *us, size_t cap) {
    if (n < 3) return -1;
    *hz = p[0] | p[1] << 8;
    return *hz < 20000 || *hz > 60000 ? -2 : times(p, n, 2, us, cap);
}
int ir_parse_hold(const uint8_t *p, size_t n, uint32_t *hz, uint32_t *us, size_t cap, size_t *first) {
    if (n < 6) return -1;
    *hz = p[0] | p[1] << 8; *first = p[2] | p[3] << 8;
    if (*hz < 20000 || *hz > 60000) return -2;
    int k = times(p, n, 4, us, cap);                             // both parts end with a pause, so the count is even
    return k < 0 ? k : !*first || *first % 2 || (size_t)k <= *first || k % 2 ? -5 : k;
}
#ifdef ESP_PLATFORM
#include <stdlib.h>
#include "sdkconfig.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "driver/rmt_encoder.h"
#include "driver/rmt_tx.h"
int ir_send(const uint32_t *us, size_t n, uint32_t hz) {
#if CONFIG_NX_EMU_NET
    for (size_t i = 0; i < n; i++) if (us[i] > 20000) { vTaskDelay(pdMS_TO_TICKS(us[i] / 1000)); break; }
    return -20;                                                  // QEMU has no RMT unit
#endif
    static rmt_channel_handle_t ch; static rmt_encoder_handle_t enc;
    if (!ch) {
        rmt_tx_channel_config_t c = {.gpio_num = 9, .clk_src = RMT_CLK_SRC_DEFAULT, .resolution_hz = 1000000, .mem_block_symbols = 64, .trans_queue_depth = 2};
        rmt_copy_encoder_config_t e = {};
        if (rmt_new_tx_channel(&c, &ch) || rmt_new_copy_encoder(&e, &enc) || rmt_enable(ch)) return -10;
    }
    rmt_carrier_config_t cc = {.frequency_hz = hz, .duty_cycle = 0.33f};
    if (rmt_apply_carrier(ch, &cc)) return -11;
    // A symbol holds two durations of at most 32767 us; long pauses are split.
    size_t half = 0, total = 0;
    for (size_t i = 0; i < n; i++) half += (us[i] + 29999) / 30000, total += us[i];
    rmt_symbol_word_t *s = calloc(half / 2 + 1, sizeof *s);
    if (!s) return -12;
    size_t h = 0;
    for (size_t i = 0; i < n; i++) for (uint32_t left = us[i]; left;) {
        uint32_t d = left > 30000 ? 30000 : left; left -= d;
        if (h % 2) { s[h / 2].duration1 = d; s[h / 2].level1 = !(i % 2); } else { s[h / 2].duration0 = d; s[h / 2].level0 = !(i % 2); }
        h++;
    }
    rmt_transmit_config_t t = {};
    int r = rmt_transmit(ch, enc, s, (h + 1) / 2 * sizeof *s, &t) ? -13 : rmt_tx_wait_all_done(ch, total / 1000 + 200) ? -14 : 0;
    if (r) { rmt_disable(ch); rmt_enable(ch); }
    free(s); return r;
}
#endif
