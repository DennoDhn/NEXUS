#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
enum { REC_JSON = 1, REC_FILL = 2, REC_PART = 3 };
// The spool partition (0x50000) is shared: battery log first, parcels of the courier (mail.c) behind it.
#define SPOOL_BATT 0x28000
#define SPOOL_MAIL 0x28000
enum { TX_OK, TX_RETRY, TX_GONE };
enum { MODE_BLE, MODE_AP, MODE_BENCH };
// output.c: every result goes to USB serial as "@name {json}" and, once a phone said hello, reliably to the phone.
void nx_out(const char *name, const char *fmt, ...) __attribute__((format(printf, 2, 3)));
bool nx_push(uint8_t type, const void *p, size_t n);           // waits for room while the phone is away for a moment
const char *nx_esc(char *dst, size_t cap, const char *s);      // JSON string escape, invalid UTF-8 kept as \u00xx
void nx_output_init(void);
void nx_transport(int (*send)(const uint8_t *, size_t), size_t mtu);  // NULL: disconnected
bool nx_connected(void);
size_t nx_session(char *dst, size_t cap);
void nx_rx(const uint8_t *p, size_t n);                        // one packet from the phone: [flags][bytes]
void nx_command(const uint8_t *p, size_t n);                   // complete command
extern volatile bool nx_stop;
extern uint8_t nx_mode;
// radio
void wifi_up(bool ap, const char *ssid, const char *pass);
typedef struct { int aps, frames, dropped, ms, err; } scan_stat_t;
scan_stat_t wifi_scan(bool report);
void net_inventory(const char *ssid, const char *pass);
void ble_up(void);
int  ble_scan(int seconds, bool report);
void web_up(void);
// qa.c
void heap_line(const char *tag);
void heap_watch(bool on, const char *tag);
void qa_soak(int rounds); void qa_coex(int rounds); void qa_loss(int n); void qa_through(int seconds); void qa_bench(void); void qa_energy(void);
void batt_run(int profile); void batt_dump(void);
