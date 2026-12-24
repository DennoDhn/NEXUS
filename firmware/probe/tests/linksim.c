// Line-driven wrapper around link.c for the cross-language test (web/tests/link.test.mjs).
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../main/link.h"
int main(void) {
    static char line[9000]; static uint8_t b[4096]; nx_link_t l; uint8_t *ring = malloc(2048); link_init(&l, ring, 2048);
    while (fgets(line, sizeof line, stdin)) {
        size_t n = 0; char *p = line + 2;
        switch (line[0]) {
        case 'P': for (; n < sizeof b && sscanf(p, "%2hhx", &b[n]) == 1; p += 2) n++; printf("%d\n", link_push(&l, 1, b, n)); break;
        case 'N': n = link_packet(&l, b, atoi(p)); for (size_t i = 0; i < n; i++) printf("%02x", b[i]); puts(""); break;
        case 'A': link_ack(&l, strtoul(p, 0, 10)); puts("ok"); break;
        case 'R': link_restart(&l); puts("ok"); break;
        }
        fflush(stdout);
    }
    free(ring);
}
