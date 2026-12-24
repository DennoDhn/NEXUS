#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
// Who may use the stick. Being paired over Bluetooth or knowing the Wi-Fi password is not enough: every browser database has its own
// key and is admitted once with a press of button A. Each connection proves possession of that key before it gets or changes anything.
#define PEERS 6
#define SEEN 8
#define KEY_HEX 64
typedef struct { uint32_t id, n; char kind; uint8_t bond[8]; uint8_t key[32], shared[32]; struct { uint32_t id, n; } seen[SEEN]; } peer_t;
void peers_init(void);                                         // needs a seeded random generator on the very first start
const char *peers_pub(void);                                   // the stick's own public key, hex
bool peers_ask(uint32_t id, char kind, const char *key_hex, char code[8]);   // prepares an admission, code to compare on both displays
void peers_admit(void);                                        // button A was pressed
// proof = HMAC-SHA512(shared secret, "label|text") cut to 16 bytes, hex. Constant time comparison.
bool peers_check(uint32_t id, const char *label, const char *text, const char *mac_hex);
bool peers_proof(uint32_t id, const char *label, const char *text, char out[33]);
bool peers_known(uint32_t id);
int  peers_count(void);
void peers_update(uint32_t id, const char *args);              // "<n> <id>:<n> ..." from the admitted database itself
bool peers_remove(uint32_t id);
void peers_bond(uint32_t id);                                  // remembers which Bluetooth pairing belongs to it
bool peers_seal(uint32_t *id, uint8_t pub[32], uint8_t secret[32]);   // one-time key towards database *id, or the one used last
void peers_list(uint32_t me);                                  // answers with one "dbs" line
