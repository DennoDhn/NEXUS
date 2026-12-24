#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
// Transport-independent, pure C. The stick keeps every record until the phone confirms it is stored.
// Packet:  [ctr u8][flags u8][bytes]   flags: 1 first, 2 last fragment of a record, 4 stream (re)start
// Record:  [seq u32][type u8][crc32 u32 over seq,type,payload][payload]   little endian
#define LINK_FIRST 1
#define LINK_LAST 2
#define LINK_RESTART 4
#define LINK_REC_HDR 9
typedef struct {
    uint8_t *buf; size_t cap, tail, used;        // ring of [len u16][record]
    size_t cur, cur_off;                         // send position: offset from tail, offset inside record
    uint32_t next_seq, dropped, sent; uint8_t ctr; bool restart;
} nx_link_t;
void   link_init(nx_link_t *l, uint8_t *buf, size_t cap);
bool   link_push(nx_link_t *l, uint8_t type, const void *p, size_t n);   // false: full, record counted as dropped, seq gap stays visible
bool   link_fits(const nx_link_t *l, size_t n);
size_t link_packet(nx_link_t *l, uint8_t *out, size_t mtu);              // 0: nothing to send
void   link_ack(nx_link_t *l, uint32_t seq);                             // everything up to seq is stored on the phone. Numbers that were never sent count for nothing
bool   link_restore(nx_link_t *l, uint8_t *buf, size_t cap);             // memory after a restart: keeps the intact records, false: nothing usable
void   link_restart(nx_link_t *l);                                       // new connection or detected loss: resend all unconfirmed
uint32_t link_crc(uint32_t crc, const uint8_t *p, size_t n);
