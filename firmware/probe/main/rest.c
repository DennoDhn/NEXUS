#include "rest.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "esp_partition.h"
#include "esp_random.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "mbedtls/aes.h"
#include "mbedtls/md.h"
#include "mbedtls/platform_util.h"
#include "mbedtls/sha512.h"
#include "nx.h"
#include "peers.h"
#define SEC 4096
#define AT (SPOOL_BATT + SPOOL_MAIL)
#define MAGIC 0x3154534E
typedef struct { uint32_t magic, id, session, len, over; uint8_t pub[32], iv[16], mac[32]; uint32_t check; } head_t;
typedef struct { mbedtls_aes_context aes; mbedtls_md_context_t mac; size_t off; uint8_t ctr[16], block[16]; } crypt_t;
static const esp_partition_t *s_p; static head_t s_h; static bool s_has;
static bool start(crypt_t *c, const uint8_t secret[32], const head_t *h) {
    uint8_t t[10 + 32], k[64]; memcpy(t, "nexus-rest", 10); memcpy(t + 10, secret, 32); mbedtls_sha512(t, sizeof t, k, 0);
    memset(c, 0, sizeof *c); memcpy(c->ctr, h->iv, 16); mbedtls_aes_init(&c->aes); mbedtls_md_init(&c->mac);
    bool ok = !mbedtls_aes_setkey_enc(&c->aes, k, 256) && !mbedtls_md_setup(&c->mac, mbedtls_md_info_from_type(MBEDTLS_MD_SHA512), 1) && !mbedtls_md_hmac_starts(&c->mac, k + 32, 32) &&
              !mbedtls_md_hmac_update(&c->mac, (const uint8_t *)h, offsetof(head_t, mac));
    mbedtls_platform_zeroize(t, sizeof t); mbedtls_platform_zeroize(k, sizeof k); return ok;
}
static void end(crypt_t *c, uint8_t mac[32]) { uint8_t m[64] = {0}; mbedtls_md_hmac_finish(&c->mac, m); if (mac) memcpy(mac, m, 32); mbedtls_md_free(&c->mac); mbedtls_aes_free(&c->aes); mbedtls_platform_zeroize(c, sizeof *c); }
static bool head(head_t *h) { return !esp_partition_read(s_p, AT, h, sizeof *h) && h->magic == MAGIC && h->len && h->len <= SPOOL_REST - SEC && h->check == link_crc(0, (uint8_t *)h, offsetof(head_t, check)); }
static bool wipe(void) {
    bool ok = true; uint32_t b[64]; s_has = false;
    for (size_t o = 0; o < SPOOL_REST; o += SEC) {
        bool used = false; for (size_t i = 0; i < SEC && !used; i += sizeof b) { esp_partition_read(s_p, AT + o + i, b, sizeof b); for (int k = 0; k < 64; k++) used |= b[k] != UINT32_MAX; }
        if (used) ok &= !esp_partition_erase_range(s_p, AT + o, SEC);
    }
    return ok;
}
void rest_init(void) {
    s_p = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, 0x40, "spool"); if (s_p && s_p->size < AT + SPOOL_REST) s_p = NULL;
    if (!s_p) return;
    s_has = head(&s_h) && peers_known(s_h.id); if (!s_has) wipe();   // incomplete, or its owner was removed
}
bool rest_save(const nx_link_t *l, uint32_t session, uint32_t id) {
    static uint8_t b[512]; uint8_t secret[32]; crypt_t c; head_t h = {.magic = MAGIC, .id = id, .session = session, .len = l->used, .over = s_has ? s_h.over + 1 : 0};
    if (!s_p || !l->used || l->used > SPOOL_REST - SEC || !peers_seal(&h.id, h.pub, secret)) return false;
    esp_fill_random(h.iv, 16); bool ok = wipe() && start(&c, secret, &h); mbedtls_platform_zeroize(secret, 32); if (!ok) return false;
    for (size_t o = 0; ok && o < l->used; o += sizeof b) {
        size_t n = l->used - o < sizeof b ? l->used - o : sizeof b; for (size_t i = 0; i < n; i++) b[i] = l->buf[(l->tail + o + i) % l->cap];
        ok = !mbedtls_aes_crypt_ctr(&c.aes, n, &c.off, c.ctr, c.block, b, b) && !mbedtls_md_hmac_update(&c.mac, b, n) && !esp_partition_write(s_p, AT + SEC + o, b, n);
    }
    end(&c, h.mac); h.check = link_crc(0, (uint8_t *)&h, offsetof(head_t, check));
    if (!ok || esp_partition_write(s_p, AT, &h, sizeof h)) { wipe(); return false; }
    s_h = h; s_has = true; return true;
}
bool rest_for(uint32_t id, char out[65]) { if (!s_has || s_h.id != id) return false; for (int i = 0; i < 32; i++) sprintf(out + 2 * i, "%02x", s_h.pub[i]); return true; }
void rest_open(uint32_t id, const char *hex) {
    uint8_t secret[32], mac[32], bad = 0; crypt_t c; int n = 0; bool ok = true; uint8_t *b = s_has && s_h.id == id ? malloc(s_h.len) : NULL;
    for (int i = 0; i < 32; i++) { unsigned v = 0; if (sscanf(hex + 2 * i, "%2x", &v) != 1) { free(b); return; } secret[i] = v; }
    if (!b) { nx_out("rest", "\"error\":\"%s\"", s_has && s_h.id == id ? "no_mem" : "none"); return; }
    if (start(&c, secret, &s_h) && !esp_partition_read(s_p, AT + SEC, b, s_h.len)) { mbedtls_md_hmac_update(&c.mac, b, s_h.len); mbedtls_aes_crypt_ctr(&c.aes, s_h.len, &c.off, c.ctr, c.block, b, b); }
    end(&c, mac); mbedtls_platform_zeroize(secret, 32); for (int i = 0; i < 32; i++) bad |= mac[i] ^ s_h.mac[i];
    for (size_t o = 0; !bad && ok && o + 2 + LINK_REC_HDR <= s_h.len;) {           // [len u16][seq u32][type u8][crc u32][payload]
        size_t rl = b[o] | b[o + 1] << 8; uint8_t *r = b + o + 2; if (rl < LINK_REC_HDR || o + 2 + rl > s_h.len) break;
        if (r[4] == REC_OLD) ok = nx_push(REC_OLD, r + 9, rl - 9);                  // was carried over once before
        else { uint8_t seq[4], type = r[4]; memcpy(seq, r, 4); memcpy(r, &s_h.session, 4); memcpy(r + 4, seq, 4); r[8] = type; ok = nx_push(REC_OLD, r, rl); }   // the checksum makes room for the session
        n += ok; o += 2 + rl;
    }
    mbedtls_platform_zeroize(b, s_h.len); free(b);
    nx_out("rest", "\"records\":%d,\"overwritten\":%lu%s", n, (unsigned long)s_h.over, bad ? ",\"error\":\"damaged\"" : "");
    if (ok && !bad) wipe();                                      // a wrong secret erases nothing
}
