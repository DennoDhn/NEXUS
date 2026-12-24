#include "peers.h"
#include <stdio.h>
#include <string.h>
#include "esp_random.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "mbedtls/ecdh.h"
#include "mbedtls/ecp.h"
#include "mbedtls/md.h"
#include "mbedtls/platform_util.h"
#include "mbedtls/sha512.h"
#include "nvs.h"
#include "nx.h"
static peer_t s_p[PEERS], s_new; static uint8_t s_sk[32]; static char s_pub[KEY_HEX + 1]; static SemaphoreHandle_t s_lock;
#define LOCK xSemaphoreTake(s_lock, portMAX_DELAY)
#define UNLOCK xSemaphoreGive(s_lock)
static int rng(void *c, unsigned char *b, size_t n) { esp_fill_random(b, n); return 0; }
static void hex(const uint8_t *b, size_t n, char *o) { for (size_t i = 0; i < n; i++) sprintf(o + 2 * i, "%02x", b[i]); }
static bool unhex(const char *s, uint8_t *b, size_t n) {
    for (size_t i = 0; i < 2 * n; i++) { char c = s[i]; int v = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1; if (v < 0) return false; b[i / 2] = b[i / 2] << 4 | v; }
    return s[2 * n] == 0;
}
/** X25519. pk NULL: the public key that belongs to sk. */
static bool x25519(const uint8_t *sk, const uint8_t *pk, uint8_t *out) {
    mbedtls_ecp_group g; mbedtls_ecp_point q; mbedtls_mpi d, z; uint8_t s[32]; size_t n = 0; int e;
    memcpy(s, sk, 32); s[0] &= 248; s[31] = (s[31] & 127) | 64;
    mbedtls_ecp_group_init(&g); mbedtls_ecp_point_init(&q); mbedtls_mpi_init(&d); mbedtls_mpi_init(&z);
    e = mbedtls_ecp_group_load(&g, MBEDTLS_ECP_DP_CURVE25519) || mbedtls_mpi_read_binary_le(&d, s, 32);
    if (!e && !pk) e = mbedtls_ecp_mul(&g, &q, &d, &g.G, rng, NULL) || mbedtls_ecp_point_write_binary(&g, &q, MBEDTLS_ECP_PF_COMPRESSED, &n, out, 32) || n != 32;
    if (!e && pk) e = mbedtls_ecp_point_read_binary(&g, &q, pk, 32) || mbedtls_ecdh_compute_shared(&g, &z, &q, &d, rng, NULL) || mbedtls_mpi_write_binary_le(&z, out, 32);
    mbedtls_mpi_free(&z); mbedtls_mpi_free(&d); mbedtls_ecp_point_free(&q); mbedtls_ecp_group_free(&g); mbedtls_platform_zeroize(s, 32);
    return !e;
}
static void store(void) { nvs_handle_t h; if (nvs_open("nx", NVS_READWRITE, &h)) return; nvs_set_blob(h, "peers", s_p, sizeof s_p); nvs_commit(h); nvs_close(h); }
static peer_t *find(uint32_t id) { for (int i = 0; id && i < PEERS; i++) if (s_p[i].id == id) return &s_p[i]; return NULL; }
void peers_init(void) {
    s_lock = xSemaphoreCreateMutex(); nvs_handle_t h; size_t l = sizeof s_p, k = 32; uint8_t pk[32];
    if (!nvs_open("nx", NVS_READWRITE, &h)) {
        if (nvs_get_blob(h, "peers", s_p, &l) || l != sizeof s_p) memset(s_p, 0, sizeof s_p);
        if (nvs_get_blob(h, "sk", s_sk, &k) || k != 32) { esp_fill_random(s_sk, 32); memset(s_p, 0, sizeof s_p); nvs_set_blob(h, "sk", s_sk, 32); nvs_commit(h); }
        nvs_close(h);
    }
    if (x25519(s_sk, NULL, pk)) hex(pk, 32, s_pub);
}
const char *peers_pub(void) { return s_pub; }
bool peers_ask(uint32_t id, char kind, const char *key, char code[8]) {
    uint8_t d[64]; char t[2 * KEY_HEX + 16];
    memset(&s_new, 0, sizeof s_new); if (!id || !s_pub[0] || !unhex(key, s_new.key, 32) || !x25519(s_sk, s_new.key, s_new.shared)) return false;
    s_new.id = id; s_new.kind = kind;
    int n = snprintf(t, sizeof t, "nexus-pair|%s|%s", s_pub, key); mbedtls_sha512((uint8_t *)t, n, d, 0);
    snprintf(code, 8, "%03u %03u", (d[0] << 8 | d[1]) % 1000, (d[2] << 8 | d[3]) % 1000); return true;
}
void peers_admit(void) {                                        // most recently used first; the last one gives way
    if (!s_new.id) return;
    LOCK; int i = 0; while (i < PEERS - 1 && s_p[i].id != s_new.id) i++;
    memmove(s_p + 1, s_p, i * sizeof *s_p); s_p[0] = s_new; mbedtls_platform_zeroize(&s_new, sizeof s_new); store(); UNLOCK;
}
bool peers_proof(uint32_t id, const char *label, const char *text, char out[33]) {
    uint8_t d[64], k[32]; char t[160]; LOCK; peer_t *p = find(id); if (p) memcpy(k, p->shared, 32); UNLOCK; if (!p) return false;
    int n = snprintf(t, sizeof t, "%s|%s", label, text); if (n >= (int)sizeof t) return false;
    bool ok = !mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA512), k, 32, (uint8_t *)t, n, d); hex(d, 16, out); mbedtls_platform_zeroize(k, 32); return ok;
}
bool peers_check(uint32_t id, const char *label, const char *text, const char *mac) {
    char want[33]; uint8_t bad = 0; if (strlen(mac) != 32 || !peers_proof(id, label, text, want)) return false;
    for (int i = 0; i < 32; i++) bad |= want[i] ^ mac[i];
    return !bad;
}
bool peers_known(uint32_t id) { LOCK; bool k = find(id); UNLOCK; return k; }
int peers_count(void) { int n = 0; for (int i = 0; i < PEERS; i++) n += s_p[i].id != 0; return n; }
void peers_update(uint32_t id, const char *c) {
    unsigned long n = 0, o = 0; int at = 0, u; LOCK; peer_t *p = find(id);
    if (p && sscanf(c, "%lu%n", &n, &at) == 1) {
        peer_t e = *p; if (n > e.n) e.n = n;
        memset(e.seen, 0, sizeof e.seen);
        for (int j = 0; j < SEEN && sscanf(c + at, " %lx:%lu%n", &o, &n, &u) == 2; j++, at += u) { e.seen[j].id = o; e.seen[j].n = n; }
        int i = p - s_p;
        if (i || memcmp(p, &e, sizeof e)) { memmove(s_p + 1, s_p, i * sizeof *s_p); s_p[0] = e; store(); }
        mbedtls_platform_zeroize(&e, sizeof e);
    }
    UNLOCK;
}
bool peers_remove(uint32_t id) {
    LOCK; peer_t *p = find(id); if (p) { if (p->bond[7]) { bool other = false; for (int i = 0; i < PEERS; i++) other |= s_p + i != p && s_p[i].id && !memcmp(s_p[i].bond, p->bond, 8); if (!other) ble_forget(p->bond); }   // two databases on one phone share a pairing
        memmove(p, p + 1, (s_p + PEERS - 1 - p) * sizeof *p); memset(s_p + PEERS - 1, 0, sizeof *p); store(); } UNLOCK; return p;
}
void peers_bond(uint32_t id) {
    uint8_t b[8] = {[7] = 1}; if (!ble_peer(b)) return;
    LOCK; peer_t *p = find(id); if (p && memcmp(p->bond, b, 8)) { memcpy(p->bond, b, 8); store(); } UNLOCK;
}
bool peers_seal(uint32_t *id, uint8_t pub[32], uint8_t secret[32]) {
    uint8_t k[32], sk[32]; LOCK; peer_t *p = find(*id); if (!p) p = &s_p[0]; *id = p->id; memcpy(k, p->key, 32); UNLOCK; if (!*id) return false;
    esp_fill_random(sk, 32); bool ok = x25519(sk, NULL, pub) && x25519(sk, k, secret); mbedtls_platform_zeroize(sk, 32); return ok;
}
void peers_list(uint32_t me) {
    static char o[PEERS * 290]; int w = 0; o[0] = 0; char k[KEY_HEX + 1];
    LOCK;
    for (int i = 0; i < PEERS; i++) if (s_p[i].id) {
        hex(s_p[i].key, 32, k); w += snprintf(o + w, sizeof o - w, "%s{\"id\":\"%08lx\",\"n\":%lu,\"k\":\"%c\",\"key\":\"%s\",\"s\":{", w ? "," : "", (unsigned long)s_p[i].id, (unsigned long)s_p[i].n, s_p[i].kind, k);
        for (int j = 0; j < SEEN && s_p[i].seen[j].id; j++) w += snprintf(o + w, sizeof o - w, "%s\"%08lx\":%lu", j ? "," : "", (unsigned long)s_p[i].seen[j].id, (unsigned long)s_p[i].seen[j].n);
        w += snprintf(o + w, sizeof o - w, "}}");
    }
    UNLOCK;
    nx_out("dbs", "\"me\":\"%08lx\",\"list\":[%s]", (unsigned long)me, o);
}
