#include "link.h"
#include <string.h>
uint32_t link_crc(uint32_t c, const uint8_t *p, size_t n) {
    c = ~c;
    while (n--) { c ^= *p++; for (int k = 0; k < 8; k++) c = c >> 1 ^ (0xEDB88320u & -(c & 1)); }
    return ~c;
}
static void put(nx_link_t *l, size_t off, const uint8_t *p, size_t n) { while (n--) l->buf[(l->tail + off++) % l->cap] = *p++; }
static void get(const nx_link_t *l, size_t off, uint8_t *p, size_t n) { while (n--) *p++ = l->buf[(l->tail + off++) % l->cap]; }
static size_t len_at(const nx_link_t *l, size_t off) { uint8_t b[2]; get(l, off, b, 2); return b[0] | b[1] << 8; }
static uint32_t seq_at(const nx_link_t *l, size_t off) { uint8_t b[4]; get(l, off + 2, b, 4); return b[0] | b[1] << 8 | b[2] << 16 | (uint32_t)b[3] << 24; }
void link_init(nx_link_t *l, uint8_t *buf, size_t cap) { *l = (nx_link_t){.buf = buf, .cap = cap, .next_seq = 1, .restart = true}; }
bool link_fits(const nx_link_t *l, size_t n) { return n <= 0xFFFF - LINK_REC_HDR && l->used + 2 + LINK_REC_HDR + n <= l->cap; }
bool link_push(nx_link_t *l, uint8_t type, const void *p, size_t n) {
    uint32_t s = l->next_seq++;
    if (!link_fits(l, n)) { l->dropped++; return false; }
    size_t rl = LINK_REC_HDR + n;
    uint8_t h[2 + LINK_REC_HDR] = {rl, rl >> 8, s, s >> 8, s >> 16, s >> 24, type};
    uint32_t c = link_crc(link_crc(0, h + 2, 5), p, n);
    h[7] = c; h[8] = c >> 8; h[9] = c >> 16; h[10] = c >> 24;
    put(l, l->used, h, sizeof h); put(l, l->used + sizeof h, p, n);
    l->used += 2 + rl;
    return true;
}
size_t link_packet(nx_link_t *l, uint8_t *out, size_t mtu) {
    if (mtu < 3 || l->cur >= l->used) return 0;
    size_t rl = len_at(l, l->cur), n = rl - l->cur_off;
    if (n > mtu - 2) n = mtu - 2;
    if (l->restart) l->ctr = 0;
    out[0] = l->ctr++;
    out[1] = (l->cur_off ? 0 : LINK_FIRST) | (l->cur_off + n == rl ? LINK_LAST : 0) | (l->restart ? LINK_RESTART : 0);
    l->restart = false;
    get(l, l->cur + 2 + l->cur_off, out + 2, n);
    l->cur_off += n;
    if (l->cur_off == rl) { uint32_t s = seq_at(l, l->cur); if (s > l->sent) l->sent = s; l->cur += 2 + rl; l->cur_off = 0; }
    return n + 2;
}
void link_ack(nx_link_t *l, uint32_t seq) {
    // A record that is half sent is never removed. After a restart (cur 0) confirmed records are skipped, not resent.
    if (seq > l->sent) return;
    while (l->used && (l->cur || !l->cur_off) && seq_at(l, 0) <= seq) {
        size_t n = 2 + len_at(l, 0);
        l->tail = (l->tail + n) % l->cap; l->used -= n;
        if (l->cur) l->cur -= n;
    }
}
bool link_restore(nx_link_t *l, uint8_t *buf, size_t cap) {
    if (l->buf != buf || l->cap != cap || l->tail >= cap || l->used > cap || !l->next_seq) return false;
    size_t o = 0; uint32_t last = 0; uint8_t h[LINK_REC_HDR], b[64];
    while (o + 2 + LINK_REC_HDR <= l->used) {
        size_t rl = len_at(l, o), n = rl - LINK_REC_HDR; if (rl < LINK_REC_HDR || o + 2 + rl > l->used) break;
        get(l, o + 2, h, sizeof h); uint32_t c = link_crc(0, h, 5), s = seq_at(l, o);
        for (size_t i = 0; i < n; i += sizeof b) { size_t k = n - i < sizeof b ? n - i : sizeof b; get(l, o + 2 + LINK_REC_HDR + i, b, k); c = link_crc(c, b, k); }
        if (c != (h[5] | h[6] << 8 | h[7] << 16 | (uint32_t)h[8] << 24) || s <= last) break;
        last = s; o += 2 + rl;
    }
    l->used = o; if (l->next_seq <= last) l->next_seq = last + 1;
    link_restart(l); return true;
}
void link_restart(nx_link_t *l) { l->cur = l->cur_off = 0; l->restart = true; }
