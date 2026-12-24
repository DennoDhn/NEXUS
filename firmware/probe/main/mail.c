#include "mail.h"
#include <stdio.h>
#include <string.h>
#include "esp_partition.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "link.h"
#include "nx.h"
#define SEC 4096
#define SLOTS 2
#define SLOT (SPOOL_MAIL / SLOTS)                           // one header sector, then the contents
#define CAP (SLOT - SEC)
#define MAGIC 0x314D584E
typedef struct { uint32_t magic, to, from, len, crc, tag, time, check; uint32_t starts; } head_t;   // starts: one bit is cleared per start, no erase needed
#define MAX_STARTS 20
#define MAX_AGE (7 * 86400)
static const esp_partition_t *s_p; static head_t s_in; static int s_slot = -1; static uint32_t s_at;
static size_t base(int i) { return SPOOL_BATT + i * SLOT; }
static bool head(int i, head_t *h) {
    return !esp_partition_read(s_p, base(i), h, sizeof *h) && h->magic == MAGIC && h->len && h->len <= CAP && h->check == link_crc(0, (uint8_t *)h, offsetof(head_t, check));
}
static int find(uint32_t to, head_t *h) { for (int i = 0; i < SLOTS; i++) if (head(i, h) && h->to == to) return i; return -1; }
static const uint32_t *s_map;                              // the parcel area, readable like memory
static bool blank(size_t at) { const uint32_t *b = s_map + (at - SPOOL_BATT) / 4; for (int k = 0; k < SEC / 4; k++) if (~b[k]) return false; return true; }
// Erases the whole slot, header first, and reads back that nothing is left. Sectors that are empty already are spared.
// One sector at a time with pauses, because erasing stops all code that runs from flash.
static bool wipe(int i) {
    bool ok = true;
    for (size_t o = 0; o < SLOT; o += SEC) if (!blank(base(i) + o)) { ok &= !esp_partition_erase_range(s_p, base(i) + o, SEC) && blank(base(i) + o); vTaskDelay(pdMS_TO_TICKS(5)); }
    return ok;
}
void mail_init(void) {
    s_p = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, 0x40, "spool"); if (!s_p || s_p->size < SPOOL_BATT + SPOOL_MAIL) { s_p = NULL; return; }
    esp_partition_mmap_handle_t m; if (esp_partition_mmap(s_p, SPOOL_BATT, SPOOL_MAIL, ESP_PARTITION_MMAP_DATA, (const void **)&s_map, &m)) { s_p = NULL; return; }
    for (int i = 0; i < SLOTS; i++) {
        head_t h; if (!head(i, &h)) { wipe(i); continue; }                     // also what an interrupted transfer or erase left behind
        if (__builtin_popcount(~h.starts) >= MAX_STARTS) { wipe(i); continue; }
        h.starts &= h.starts - 1; esp_partition_write(s_p, base(i) + offsetof(head_t, starts), &h.starts, 4);
    }
}
static void list(uint32_t now, bool clean) {
    char o[SLOTS * 100] = ""; int w = 0; head_t h;
    for (int i = 0; now && i < SLOTS; i++) if (head(i, &h) && (now > h.time + MAX_AGE || h.time > now + 86400)) clean &= wipe(i);
    for (int i = 0; i < SLOTS; i++) if (head(i, &h)) w += snprintf(o + w, sizeof o - w, "%s{\"to\":\"%08lx\",\"from\":\"%08lx\",\"len\":%lu,\"crc\":%lu,\"tag\":%lu}", w ? "," : "", (unsigned long)h.to, (unsigned long)h.from, (unsigned long)h.len, (unsigned long)h.crc, (unsigned long)h.tag);
    nx_out("mail", "\"cap\":%d,\"clean\":%d,\"list\":[%s]", CAP, clean, o);
}
static void fail(const char *why) { s_slot = -1; nx_out("post", "\"error\":\"%s\"", why); }
static void part(const uint8_t *p, size_t n) {
    uint32_t at = 0; if (n > 5) memcpy(&at, p + 1, 4);
    if (s_slot < 0 || n <= 5 || at != s_at || n - 5 > s_in.len - s_at) { fail("order"); return; }
    if (esp_partition_write(s_p, base(s_slot) + SEC + s_at, p + 5, n - 5)) { fail("flash"); return; }
    s_at += n - 5;
    if (s_at == s_in.len) {                                 // valid only after everything was read back correctly
        uint32_t c = link_crc(0, (const uint8_t *)s_map + base(s_slot) - SPOOL_BATT + SEC, s_in.len);
        if (c != s_in.crc || esp_partition_write(s_p, base(s_slot), &s_in, sizeof s_in)) { wipe(s_slot); fail("damaged"); return; }
        s_slot = -1;
    }
    nx_out("post", "\"at\":%lu", (unsigned long)s_at);
}
static void post(const char *c) {
    unsigned long to, from, len, crc, tag, now; head_t h;
    if (sscanf(c, "post %lx %lx %lu %lu %lu %lu", &to, &from, &len, &crc, &tag, &now) != 6 || !to || !from || !len || len > CAP) { fail("size"); return; }
    s_slot = find(to, &h);
    for (int i = 0; s_slot < 0 && i < SLOTS; i++) if (!head(i, &h)) s_slot = i;
    if (s_slot < 0) { fail("full"); return; }
    s_in = (head_t){.magic = MAGIC, .to = to, .from = from, .len = len, .crc = crc, .tag = tag, .time = now, .starts = UINT32_MAX}; s_in.check = link_crc(0, (uint8_t *)&s_in, offsetof(head_t, check)); s_at = 0;
    if (!wipe(s_slot)) { fail("flash"); return; }
    nx_out("post", "\"at\":0");
}
static void fetch(uint32_t to) {
    head_t h; int i = find(to, &h); uint8_t b[4 + 512];
    for (uint32_t o = 0; i >= 0 && o < h.len; o += 512) {
        size_t k = h.len - o < 512 ? h.len - o : 512; memcpy(b, &o, 4);
        if (esp_partition_read(s_p, base(i) + SEC + o, b + 4, k) || !nx_push(REC_PART, b, k + 4)) { i = -1; break; }
    }
    nx_out("fetch", "\"len\":%lu", i < 0 ? 0ul : (unsigned long)h.len);
}
void mail_command(const uint8_t *p, size_t n) {
    unsigned long to = 0; const char *c = (const char *)p; head_t h;
    if (!s_p) { nx_out("post", "\"error\":\"no_space\""); return; }
    if (p[0] == 2) part(p, n);
    else if (!strncmp(c, "post ", 5)) post(c);
    else if (sscanf(c, "fetch %lx", &to) == 1) fetch(to);
    else {
        bool clean = true;
        if (!strcmp(c, "maildel all")) { s_slot = -1; for (int i = 0; i < SLOTS; i++) clean &= wipe(i); }
        else if (sscanf(c, "maildel %lx", &to) == 1) { int i = find(to, &h); if (i >= 0) clean = wipe(i); }
        to = 0; sscanf(c, "mail %lu", &to); list(to, clean);
    }
}
