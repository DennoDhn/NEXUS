#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
// Courier: keeps encrypted parcels of one browser database until the other one fetched them. The stick has no key and never looks inside.
// Only sender and recipient, as proven by the connection, can see, replace or delete a parcel. No clock is involved.
void mail_init(void);                                          // after every start: wipes what is incomplete or too old
void mail_command(uint32_t me, const uint8_t *p, size_t n);
void mail_age(void);                                           // once per start and per hour
void mail_forget(uint32_t id);                                 // a database was removed
