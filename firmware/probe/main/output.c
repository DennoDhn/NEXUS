#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "esp_random.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "link.h"
#include "nx.h"
#define RING 16384
#define CMD_MAX 2600
extern QueueHandle_t nx_queue;
static nx_link_t s_l; static uint8_t s_ring[RING];
static SemaphoreHandle_t s_lock, s_fmt; static TaskHandle_t s_tx;
static int (*volatile s_send)(const uint8_t *, size_t); static volatile size_t s_mtu;
static uint8_t s_pkt[1024]; static size_t s_n;
static uint32_t s_session; static volatile bool s_known, s_go;
volatile bool nx_stop;
#define LOCK xSemaphoreTake(s_lock, portMAX_DELAY)
#define UNLOCK xSemaphoreGive(s_lock)

static void tx(void *a) {
    for (;;) {
        ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(200));
        while (s_go) {
            int (*send)(const uint8_t *, size_t) = s_send; static uint8_t out[sizeof s_pkt];
            if (!send) break;
            LOCK;
            if (!s_n) s_n = link_packet(&s_l, s_pkt, s_mtu < sizeof s_pkt ? s_mtu : sizeof s_pkt);
            size_t n = s_n; memcpy(out, s_pkt, n);
            UNLOCK;
            if (!n) break;
            int r = send(out, n);
            if (r == TX_GONE) break;
            if (r == TX_RETRY) { vTaskDelay(pdMS_TO_TICKS(3)); continue; }
            LOCK; if (s_n == n && !memcmp(out, s_pkt, 2)) s_n = 0; UNLOCK;
        }
    }
}
void nx_output_init(void) {
    s_lock = xSemaphoreCreateMutex(); s_fmt = xSemaphoreCreateMutex();
    link_init(&s_l, s_ring, RING); s_session = esp_random();
    xTaskCreate(tx, "tx", 3072, NULL, 6, &s_tx);
}
void nx_transport(int (*send)(const uint8_t *, size_t), size_t mtu) { s_go = false; s_mtu = mtu; s_send = send; }
bool nx_connected(void) { return s_send && s_go; }
size_t nx_session(char *d, size_t cap) {
    LOCK;
    uint32_t first = s_l.next_seq;
    if (s_l.used) { uint8_t b[4]; for (int i = 0; i < 4; i++) b[i] = s_l.buf[(s_l.tail + 2 + i) % s_l.cap]; first = b[0] | b[1] << 8 | b[2] << 16 | (uint32_t)b[3] << 24; }
    UNLOCK;
    return snprintf(d, cap, "%08lx %lu", (unsigned long)s_session, (unsigned long)first);
}
bool nx_push(uint8_t type, const void *p, size_t n) {
    if (!s_known) return false;                                // nobody to deliver to: serial output only
    for (int waited = 0;; waited += 10) {
        LOCK;
        bool fits = link_fits(&s_l, n), give_up = nx_stop || waited > (nx_connected() ? 5000 : 30000);
        if (fits || give_up) { bool ok = link_push(&s_l, type, p, n); UNLOCK; xTaskNotifyGive(s_tx); return ok; }
        UNLOCK; vTaskDelay(pdMS_TO_TICKS(10));
    }
}
void nx_out(const char *name, const char *fmt, ...) {
    static char b[1400];
    xSemaphoreTake(s_fmt, portMAX_DELAY);
    int h = snprintf(b, sizeof b, "{\"t\":\"%s\"", name);
    if (*fmt) b[h++] = ',';
    va_list v; va_start(v, fmt); int n = vsnprintf(b + h, sizeof b - h - 1, fmt, v); va_end(v);
    n = n < 0 ? h : h + n; 
    if (n > (int)sizeof b - 2) n = snprintf(b, sizeof b, "{\"t\":\"%s\",\"error\":\"too_long\"", name);
    b[n++] = '}'; b[n] = 0;
    printf("@%s\n", b); fflush(stdout);
    nx_push(REC_JSON, b, n);
    xSemaphoreGive(s_fmt);
}
const char *nx_esc(char *d, size_t cap, const char *s) {
    size_t o = 0; const uint8_t *p = (const uint8_t *)s;
    while (*p && o + 7 < cap) {
        int len = *p < 0x80 ? 1 : *p >= 0xC2 && *p < 0xE0 ? 2 : *p >= 0xE1 && *p < 0xED ? 3 : *p >= 0xF1 && *p < 0xF4 ? 4 : 0;
        for (int i = 1; i < len; i++) if ((p[i] & 0xC0) != 0x80) { len = 0; break; }
        if (len == 1 && (*p < 0x20 || *p == '"' || *p == '\\' || *p == 0x7F)) len = 0;
        if (!len) { o += sprintf(d + o, "\\u%04x", *p++); continue; }
        while (len--) d[o++] = *p++;
    }
    d[o] = 0; return d;
}
void nx_rx(const uint8_t *p, size_t n) {
    static uint8_t b[CMD_MAX]; static size_t used;
    if (n < 1) return;
    if (p[0] & LINK_FIRST) used = 0;
    if (used + n - 1 > sizeof b) { used = 0; return; }
    memcpy(b + used, p + 1, n - 1); used += n - 1;
    if (p[0] & LINK_LAST) { nx_command(b, used); used = 0; }
}
void nx_command(const uint8_t *p, size_t n) {
    char t[48] = ""; if (n && p[0] >= 32) memcpy(t, p, n < sizeof t - 1 ? n : sizeof t - 1);
    unsigned long sess, seq;
    if (sscanf(t, "hello %lx %lu", &sess, &seq) == 2) {
        LOCK; s_n = 0; link_restart(&s_l); if (sess == s_session) link_ack(&s_l, seq); UNLOCK;
        s_known = s_go = true; xTaskNotifyGive(s_tx); return;
    }
    if (sscanf(t, "ack %lu", &seq) == 1) { LOCK; link_ack(&s_l, seq); UNLOCK; return; }
    if (!strcmp(t, "stop")) { nx_stop = true; return; }
    uint8_t *m = n ? malloc(n + 3) : NULL;
    if (!m) return;
    m[0] = n; m[1] = n >> 8; memcpy(m + 2, p, n); m[n + 2] = 0;
    if (xQueueSend(nx_queue, &m, 0) != pdTRUE) free(m);
}
