#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "esp_attr.h"
#include "esp_random.h"
#include "esp_system.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "link.h"
#include "nx.h"
#include "peers.h"
#include "rest.h"
#define RING 16384
#define CMD_MAX 2600
extern QueueHandle_t nx_queue;
// Not cleared by a restart or a crash, so unconfirmed records survive both. Switching off is handled by rest.c.
__NOINIT_ATTR static struct { uint32_t magic, session, last; nx_link_t link; uint8_t ring[RING]; } s_ram;
#define s_l s_ram.link
#define s_ring s_ram.ring
#define s_session s_ram.session
#define ALIVE 0x4E583430
static SemaphoreHandle_t s_lock, s_fmt; static TaskHandle_t s_tx;
static int (*volatile s_send)(const uint8_t *, size_t); static volatile size_t s_mtu;
static uint8_t s_pkt[1024]; static size_t s_n;
static volatile bool s_known, s_go;
static void (*volatile s_drop)(void); static volatile int s_state; static volatile uint32_t s_me, s_since; static char s_nonce[33];
volatile bool nx_ask, nx_usb, nx_usb_ask; char nx_code[8]; const char *volatile nx_busy = "-";
volatile bool nx_stop, nx_release; volatile uint32_t nx_lost; void *volatile nx_nowait;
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
    int why = esp_reset_reason(); bool kept = why != ESP_RST_POWERON && why != ESP_RST_BROWNOUT && s_ram.magic == ALIVE && link_restore(&s_l, s_ring, RING);
    if (kept) s_known = s_l.used; else { link_init(&s_l, s_ring, RING); s_session = esp_random(); s_ram.last = 0; s_ram.magic = ALIVE; }
    xTaskCreate(tx, "tx", 3072, NULL, 6, &s_tx);
}
void nx_keep(void) { LOCK; bool some = s_l.used, ok = some && rest_save(&s_l, s_session, s_ram.last); UNLOCK; if (some) printf("@{\"t\":\"rest\",\"saved\":%d}\n", ok); }
static uint32_t now_ms(void) { return xTaskGetTickCount() * portTICK_PERIOD_MS; }
void nx_link(void (*drop)(void)) {                             // every connection starts as a stranger with a fresh challenge
    s_go = false; s_send = NULL; s_me = 0; s_state = drop ? LINK_NEW : LINK_NONE; nx_ask = false; s_since = now_ms(); s_drop = drop;
    if (drop) { uint8_t r[16]; esp_fill_random(r, 16); for (int i = 0; i < 16; i++) sprintf(s_nonce + 2 * i, "%02x", r[i]); }
}
void nx_transport(int (*send)(const uint8_t *, size_t), size_t mtu) { s_go = false; s_mtu = mtu; s_send = send; }
bool nx_connected(void) { return s_send && s_go; }
int nx_state(void) { return s_state; }
uint32_t nx_peer(void) { return s_me; }
void nx_guard(void) {
    void (*drop)(void) = s_drop; int st = s_state; uint32_t t = now_ms() - s_since;
    if (nx_ask && t > 60000) nx_answer(false);
    else if (drop && t > 90000 && (st == LINK_NEW || st == LINK_REFUSED)) { s_since = now_ms(); drop(); }
}
void nx_answer(bool yes) { if (!nx_ask) return; nx_ask = false; if (yes) peers_admit(); if (s_state == LINK_ASK) { s_state = yes ? LINK_NEW : LINK_REFUSED; s_since = now_ms(); } }
/** "<session> <first number> <challenge> <key of the stick> <state> <proof of the stick> <running command> <key of saved records>" */
size_t nx_session(char *d, size_t cap) {
    LOCK;
    uint32_t first = s_l.next_seq;
    if (s_l.used) { uint8_t b[4]; for (int i = 0; i < 4; i++) b[i] = s_l.buf[(s_l.tail + 2 + i) % s_l.cap]; first = b[0] | b[1] << 8 | b[2] << 16 | (uint32_t)b[3] << 24; }
    UNLOCK;
    char proof[33] = "-", old[65] = "-"; int st = s_state; if (st == LINK_OK) { peers_proof(s_me, "nexus-stick", s_nonce, proof); rest_for(s_me, old); }
    return snprintf(d, cap, "%08lx %lu %s %s %d %s %s %s", (unsigned long)s_session, (unsigned long)first, s_nonce, peers_pub(), st, proof, st == LINK_OK ? nx_busy : "-", old);
}
bool nx_push(uint8_t type, const void *p, size_t n) {
    if (!s_known) return false;                                // nobody to deliver to: serial output only
    for (int waited = 0;; waited += 10) {
        LOCK;
        bool fits = link_fits(&s_l, n), give_up = xTaskGetCurrentTaskHandle() == nx_nowait || n + LINK_REC_HDR + 2 > RING || waited > 300000 || (nx_connected() && s_state != LINK_OK);   // a phone may be away for five minutes
        if (fits || give_up) { bool ok = link_push(&s_l, type, p, n); UNLOCK; xTaskNotifyGive(s_tx); return ok; }
        UNLOCK; vTaskDelay(pdMS_TO_TICKS(10));
    }
}
void nx_out(const char *name, const char *fmt, ...) {
    static char b[2100];
    if (xSemaphoreTake(s_fmt, xTaskGetCurrentTaskHandle() == nx_nowait ? 20 : portMAX_DELAY) != pdTRUE) return;
    int h = snprintf(b, sizeof b, "{\"t\":\"%s\"", name);
    if (*fmt) b[h++] = ',';
    va_list v; va_start(v, fmt); int n = vsnprintf(b + h, sizeof b - h - 1, fmt, v); va_end(v);
    n = n < 0 ? h : h + n; 
    if (n > (int)sizeof b - 2) n = snprintf(b, sizeof b, "{\"t\":\"%s\",\"error\":\"too_long\"", name);
    b[n++] = '}'; b[n] = 0;
    static const char *const PLAIN[] = {"info", "ready", "stop", "usb", "off", "error", "crash"};   // no measurements in these
    bool show = nx_usb; for (int i = 0; i < 7; i++) show |= !strcmp(name, PLAIN[i]);
    if (show) { printf("@%s\n", b); fflush(stdout); }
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
static void enqueue(const uint8_t *p, size_t n, uint32_t from) {
    nx_msg_t *m = n ? malloc(sizeof *m + n + 1) : NULL; if (!m) return;
    m->from = from; m->n = n; memcpy(m->d, p, n); m->d[n] = 0;
    if (xQueueSend(nx_queue, &m, 0) != pdTRUE) { memset(m->d, 0, n); free(m); nx_lost++; }
}
void nx_tick(void) { enqueue((const uint8_t *)"tick", 4, 0); }
static void begin(uint32_t seq, bool resume) { LOCK; s_n = 0; link_restart(&s_l); if (resume) link_ack(&s_l, seq); UNLOCK; s_known = s_go = true; xTaskNotifyGive(s_tx); }
static void phone_command(const uint8_t *p, size_t n) {
    char t[200] = "", mac[33], key[65], k; if (n && p[0] >= 32) memcpy(t, p, n < sizeof t - 1 ? n : sizeof t - 1);
    unsigned long sess, seq, id;
    int c = sscanf(t, "hello %lx %lu %lx %32s", &sess, &seq, &id, mac);
    if (c >= 2) {
        if (s_state != LINK_OK) {                               // the challenge is part of the proof, so an old one is worthless
            char text[100]; snprintf(text, sizeof text, "%s|%08lx|%lu|%08lx", s_nonce, sess, seq, id);
            if (c != 4 || s_state == LINK_ASK || !peers_check(id, "nexus-hello", text, mac)) return;
            s_me = s_ram.last = id; s_state = LINK_OK;
        }
        begin(seq, sess == s_session); return;
    }
    if (sscanf(t, "pair %lx %c %64s", &id, &k, key) == 3) {      // one request per connection, answered at the stick
        if (s_state == LINK_NEW && !nx_ask && (k == 'b' || k == 's' || k == 'w') && peers_ask(id, k, key, nx_code)) { s_state = LINK_ASK; s_since = now_ms(); nx_ask = true; }
        return;
    }
    if (s_state != LINK_OK) return;
    if (sscanf(t, "ack %lu", &seq) == 1) { LOCK; link_ack(&s_l, seq); UNLOCK; return; }
    if (!strcmp(t, "stop")) { nx_stop = true; return; }
    if (n == 1 && p[0] == 4) { nx_release = true; return; }      // remote control key let go
    if (p[0] == 3) nx_release = false;                         // set here, so that an early release is not forgotten
    enqueue(p, n, s_me);
}
void nx_rx(const uint8_t *p, size_t n) {
    static uint8_t b[CMD_MAX]; static size_t used; static bool open;
    if (n < 1) return;
    if (p[0] & LINK_FIRST) { used = 0; open = true; }
    if (!open || used + n - 1 > sizeof b) { memset(b, 0, used); used = 0; open = false; return; }   // the end of a broken command is never run
    memcpy(b + used, p + 1, n - 1); used += n - 1;
    if (p[0] & LINK_LAST) { phone_command(b, used); memset(b, 0, used); used = 0; open = false; }
}
void nx_usb_command(const uint8_t *p, size_t n) {
    if (n == 4 && !memcmp(p, "diag", 4)) { if (nx_usb) nx_out("usb", "\"on\":1"); else { nx_usb_ask = true; nx_out("usb", "\"on\":0,\"ask\":1"); } return; }
    if (n == 4 && !memcmp(p, "info", 4)) { enqueue(p, n, 0); return; }
    if (!nx_usb) { nx_out("usb", "\"on\":0"); return; }
    if (n == 4 && !memcmp(p, "stop", 4)) { nx_stop = true; return; }
    enqueue(p, n, 0);
}
#if CONFIG_NX_EMU_NET
void emu_forget(void) { s_ram.magic = 0; }
#endif
