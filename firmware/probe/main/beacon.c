#include "beacon.h"
#include <string.h>
static uint16_t le16(const uint8_t *p) { return p[0] | p[1] << 8; }
static uint16_t be16(const uint8_t *p) { return p[0] << 8 | p[1]; }
static void text(char *d, size_t cap, const uint8_t *s, size_t n) {
    if (n > cap - 1) n = cap - 1;
    for (size_t i = 0; i < n; i++) d[i] = (s[i] >= 0x20 && s[i] != 0x7F) ? s[i] : '?';
    d[n] = 0;
}
static void rsn(const uint8_t *p, size_t n, nx_ap_t *a) {
    static const uint8_t oui[3] = {0x00, 0x0F, 0xAC};
    if (n < 6) return;
    a->rsn = true;
    if (!memcmp(p + 2, oui, 3)) a->group_cipher = p[5];
    size_t o = 6;
    for (int list = 0; list < 2; list++) {
        if (o + 2 > n) return;
        size_t c = le16(p + o); o += 2;
        if (c > (n - o) / 4) { a->truncated = true; return; }
        for (size_t i = 0; i < c; i++, o += 4)
            if (!memcmp(p + o, oui, 3) && p[o + 3] < 32) *(list ? &a->akm : &a->pairwise) |= 1u << p[o + 3];
    }
    if (o + 2 <= n) { uint16_t c = le16(p + o); a->pmf_required = c >> 6 & 1; a->pmf_capable = c >> 7 & 1; }
}
static void wps(const uint8_t *p, size_t n, nx_ap_t *a) {
    a->wps = true;
    while (n >= 4) {
        uint16_t t = be16(p), l = be16(p + 2);
        p += 4; n -= 4;
        if (l > n) { a->truncated = true; return; }
        if (t == 0x1021) text(a->wps_manufacturer, 33, p, l);
        if (t == 0x1023) text(a->wps_model, 33, p, l);
        if (t == 0x1011) text(a->wps_device, 33, p, l);
        if (t == 0x1054 && l == 8) a->wps_category = be16(p);
        p += l; n -= l;
    }
}
bool beacon_parse(const uint8_t *f, size_t len, nx_ap_t *a) {
    memset(a, 0, sizeof *a); uint64_t tsf = 0;
    if (len < 36 || (f[0] != 0x80 && f[0] != 0x50)) return false;
    memcpy(a->bssid, f + 16, 6);
    for (int i = 7; i >= 0; i--) tsf = tsf << 8 | f[24 + i];
    a->tsf_s = tsf / 1000000 > UINT32_MAX ? 0 : tsf / 1000000; a->beacon_tu = le16(f + 32); a->capability = le16(f + 34); a->privacy = a->capability >> 4 & 1;
    a->width_mhz = 20; a->hidden = true;
    const uint8_t *p = f + 36; size_t n = len - 36;
    while (n >= 2) {
        uint8_t id = p[0]; size_t l = p[1];
        p += 2; n -= 2;
        if (l > n) { a->truncated = true; break; }
        switch (id) {
        case 0: if (l <= 32) { a->ssid_len = l; a->hidden = true;
                for (size_t i = 0; i < l; i++) if (p[i]) a->hidden = false;
                if (!a->hidden) text(a->ssid, 33, p, l); } break;
        case 3: if (l >= 1) a->channel = p[0]; break;
        case 7: if (l >= 2) text(a->country, 3, p, 2); break;
        case 11: if (l >= 5) { a->has_load = true; a->load_stations = le16(p); a->load_util = p[2]; } break;
        case 45: a->ht = true; for (size_t i = 3; i < 7 && i < l; i++) a->streams += p[i] != 0; break;
        case 48: rsn(p, l, a); break;
        case 54: a->ft_r = true; break;
        case 61: if (l >= 2) { if (!a->channel) a->channel = p[0];
                 if ((p[1] & 4) && (p[1] & 3) && a->width_mhz < 40) a->width_mhz = 40; } break;
        case 70: a->rrm_k = true; break;
        case 127: if (l >= 3) a->btm_v = p[2] >> 3 & 1; break;   // bit 19
        case 191: a->vht = true; break;
        case 192: if (l >= 1 && p[0] == 1) a->width_mhz = 80; break;
        case 255: if (l >= 1) { if (p[0] == 35) a->he = true; if (p[0] == 108) a->eht = true; } break;
        case 221: if (l >= 4) {
                uint32_t o = p[0] << 16 | p[1] << 8 | p[2];
                if (o == 0x0050F2 && p[3] == 4) wps(p + 4, l - 4, a);
                else if (o == 0x0050F2 && p[3] == 1) a->wpa1 = true;
                else if (o == 0x506F9A && p[3] == 28) a->owe_transition = true;
            } break;
        }
        p += l; n -= l;
    }
    return true;
}
