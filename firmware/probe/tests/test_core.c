// Host tests: gcc -fsanitize=address,undefined -I../main test_core.c ../main/{beacon,ir}.c && ./a.out
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "beacon.h"
#include "ir.h"
static uint8_t f[512]; static size_t n;
static void ie(uint8_t id, const void *d, uint8_t l) { f[n++] = id; f[n++] = l; memcpy(f + n, d, l); n += l; }
static void start(uint8_t fc) { memset(f, 0, sizeof f); f[0] = fc; memcpy(f + 16, "\x02\x11\x22\x33\x44\x55", 6); f[32] = 100; f[34] = 0x11; n = 36; }
int main(void) {
    nx_ap_t a;
    // WPA2/WPA3 transition mode, PMF optional, 40 MHz, BSS load, WPS names
    start(0x50);
    ie(0, "Heimnetz", 8); ie(3, "\x06", 1); ie(7, "DE ", 3); ie(11, "\x05\x00\x80\x00\x00", 5);
    ie(45, (uint8_t[26]){0}, 26); ie(61, (uint8_t[22]){6, 5}, 22);
    ie(48, "\x01\x00\x00\x0f\xac\x04\x01\x00\x00\x0f\xac\x04\x02\x00\x00\x0f\xac\x02\x00\x0f\xac\x08\x80\x00", 24);
    ie(221, "\x00\x50\xf2\x04\x10\x21\x00\x03" "AVM" "\x10\x23\x00\x04" "7590", 19);
    ie(255, "\x23\x00", 2);
    assert(beacon_parse(f, n, &a));
    assert(!strcmp(a.ssid, "Heimnetz") && !a.hidden && a.channel == 6 && !strcmp(a.country, "DE") && a.beacon_tu == 100 && a.privacy);
    assert(a.akm == (1u << 2 | 1u << 8) && a.pairwise == 1u << 4 && a.group_cipher == 4 && a.pmf_capable && !a.pmf_required);
    assert(a.ht && !a.vht && a.he && a.width_mhz == 40 && a.load_stations == 5 && a.load_util == 128);
    assert(a.wps && !strcmp(a.wps_manufacturer, "AVM") && !strcmp(a.wps_model, "7590") && !a.truncated);
    // WPA3 only: PMF required; hidden SSID
    start(0x80); ie(0, "\0\0\0\0", 4);
    ie(48, "\x01\x00\x00\x0f\xac\x04\x01\x00\x00\x0f\xac\x04\x01\x00\x00\x0f\xac\x08\xc0\x00", 20);
    assert(beacon_parse(f, n, &a) && a.hidden && a.akm == 1u << 8 && a.pmf_required && a.pmf_capable && a.width_mhz == 20);
    // Lying suite count and length
    start(0x80); ie(48, "\x01\x00\x00\x0f\xac\x04\xff\xff\x00\x0f\xac\x04", 12);
    assert(beacon_parse(f, n, &a) && a.truncated);
    start(0x80); f[n++] = 0; f[n++] = 200; assert(beacon_parse(f, n, &a) && a.truncated);
    f[0] = 0x40; assert(!beacon_parse(f, n, &a)); assert(!beacon_parse(f, 10, &a));
    // Fuzz with exact-size heap buffers so ASan sees any over-read
    srand(1);
    for (int i = 0; i < 2000000; i++) {
        size_t l = rand() % 200; uint8_t *b = malloc(l ? l : 1);
        for (size_t k = 0; k < l; k++) b[k] = rand() % 4 ? rand() : (uint8_t[]){48, 221, 0, 61, 11, 127, 255, 2}[rand() % 8];
        if (l > 36) b[0] = 0x80;
        if (l > 44 && rand() % 2) { b[36] = 221; b[37] = l - 38; memcpy(b + 38, "\x00\x50\xf2\x04", 4); }
        beacon_parse(b, l, &a); free(b);
    }
    // IR payload: 38 kHz, 9000, 4500, 560
    uint32_t hz, us[8]; const uint8_t ok[] = {0x70, 0x94, 0xA8, 0x46, 0x94, 0x23, 0xB0, 0x04};
    assert(ir_parse(ok, 8, &hz, us, 8) == 3 && hz == 38000 && us[0] == 9000 && us[1] == 4500 && us[2] == 560);
    assert(ir_parse(ok, 7, &hz, us, 8) == -3 && ir_parse(ok, 8, &hz, us, 2) == -4);          // cut off, too long
    assert(ir_parse((uint8_t[]){0x70, 0x94, 0xB0, 0xEA, 0x01}, 5, &hz, us, 8) == -4);        // LED on for 30 ms is refused
    assert(ir_parse((uint8_t[]){0, 0, 1}, 3, &hz, us, 8) == -2);
    for (int i = 0; i < 1000000; i++) { size_t l = rand() % 24; uint8_t *b = malloc(l ? l : 1); for (size_t k = 0; k < l; k++) b[k] = rand(); if (l > 1) b[1] = 0x94; ir_parse(b, l, &hz, us, 8); free(b); }
    puts("ok"); return 0;
}
