#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "link.h"
// Records that no phone has confirmed yet survive switching off. They are encrypted for the key of the browser database that used the
// stick last. The stick keeps no key for them: only that database can open them again, by naming the shared secret after its next login.
void rest_init(void);
bool rest_save(const nx_link_t *l, uint32_t session, uint32_t id);        // called with the ring locked, right before switching off
bool rest_for(uint32_t id, char out[65]);                      // one-time public key, if something waits for this database
void rest_open(uint32_t id, const char *secret_hex);           // hands everything over as REC_OLD and erases it
