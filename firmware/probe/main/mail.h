#pragma once
#include <stddef.h>
#include <stdint.h>
// Courier between the two browser databases of one phone. The stick stores one parcel per receiver, does not look into it,
// and erases it as soon as the receiver has stored the contents. A lost parcel is harmless: the sender still has everything.
void mail_command(const uint8_t *p, size_t n);      // mail, post, fetch, maildel and binary parts [2][offset u32][bytes]
