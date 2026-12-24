#pragma once
#include <stddef.h>
#include <stdint.h>
// Courier between the two browser databases of one phone. The stick stores one parcel per receiver, does not look into it,
// (it is encrypted between the browsers, the stick has no key) and erases it as soon as the receiver has stored the contents. A lost parcel is harmless: the sender still has everything.
void mail_init(void);                                // at every start: remove remains and parcels nobody collects
void mail_command(const uint8_t *p, size_t n);      // mail, post, fetch, maildel and binary parts [2][offset u32][bytes]
