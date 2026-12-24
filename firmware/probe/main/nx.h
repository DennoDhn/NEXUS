#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
enum { REC_JSON = 1, REC_FILL = 2, REC_PART = 3, REC_OLD = 4 };   // REC_OLD: [session u32][seq u32][type u8][payload] of a record from before switching off
// The spool partition (0x50000) is shared: battery log (17 hours) first, then parcels of the courier (mail.c), then unconfirmed records (rest.c).
#define SPOOL_BATT 0x8000
#define SPOOL_MAIL 0x42000
#define SPOOL_REST 0x6000
enum { TX_OK, TX_RETRY, TX_GONE };
enum { MODE_BLE, MODE_AP, MODE_BENCH };
// State of the phone on the line. Only LINK_OK gets records or may give commands.
enum { LINK_NONE, LINK_NEW, LINK_ASK, LINK_OK, LINK_REFUSED };
// output.c: every result goes reliably to the admitted phone. USB serial shows results only while diagnosis is on (button A).
void nx_out(const char *name, const char *fmt, ...) __attribute__((format(printf, 2, 3)));
bool nx_push(uint8_t type, const void *p, size_t n);           // waits for room while the phone is away for a moment
const char *nx_esc(char *dst, size_t cap, const char *s);      // JSON string escape, invalid UTF-8 kept as \u00xx
void nx_output_init(void);
void nx_keep(void);                                            // before switching off: saves what no phone has confirmed
extern void *volatile nx_nowait;                               // task that watches the buttons: its messages never wait
void nx_link(void (*drop)(void));                              // a phone connected; drop ends the connection. NULL: it is gone
void nx_transport(int (*send)(const uint8_t *, size_t), size_t mtu);  // ready to receive notifications
bool nx_connected(void);
int  nx_state(void);
uint32_t nx_peer(void);                                        // admitted database on the line, 0: none
size_t nx_session(char *dst, size_t cap);
void nx_rx(const uint8_t *p, size_t n);                        // one packet from the phone: [flags][bytes]
void nx_usb_command(const uint8_t *p, size_t n);
void nx_tick(void);                                            // hourly work, done by the main task
void nx_answer(bool yes);                                      // button A or B while LINK_ASK
bool nx_button_recent(void); extern volatile bool nx_repair;  // A pressed within the last minute; a forgotten phone wants to pair again
extern volatile bool nx_ask, nx_usb, nx_usb_ask; extern char nx_code[8]; extern const char *volatile nx_busy;
void nx_usb_answer(bool yes);
void nx_guard(void);                                           // call every 20 ms: ends connections that never prove who they are
typedef struct { uint32_t from; uint16_t n; uint8_t d[]; } nx_msg_t;    // from 0: USB
extern volatile bool nx_stop, nx_release; extern volatile uint32_t nx_lost;
extern uint8_t nx_mode;
// radio
void wifi_radio(bool on);                                      // Bluetooth mode: Wi-Fi is powered only while it is needed
void wifi_up(bool ap, const char *ssid, const char *pass);
typedef struct { int aps, frames, dropped, ms, err, passes; } scan_stat_t;
bool wifi_begin(void); void wifi_pass(scan_stat_t *r); void wifi_end(scan_stat_t *r, int passes, bool report);
scan_stat_t wifi_scan(int passes, bool report);
void net_inventory(const char *ssid, const char *pass);
void ble_up(void); bool ble_peer(uint8_t a[7]); void ble_forget(const uint8_t a[7]);   // identity address [type][6 bytes] of the paired phone
bool ble_begin(void); int ble_pass(int seconds); int ble_end(int rc, int seconds, bool report);
int  ble_scan(int seconds, bool report);
void web_up(void);
// qa.c
void heap_line(const char *tag);
void heap_watch(bool on, const char *tag);
void qa_soak(int rounds); void qa_coex(int rounds); void qa_loss(int n); void qa_through(int seconds); void qa_bench(void); void qa_energy(void);
void batt_run(int profile); void batt_dump(void);
