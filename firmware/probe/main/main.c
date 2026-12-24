// NEXUS 0.4.0: firmware for the M5StickC Plus (first generation incl. v1.1).
// One command set for USB serial (115200 baud, one command per line), Bluetooth and the built-in web page.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "board.h"
#include "bootloader_random.h"
#include "driver/uart.h"
#include "esp_app_desc.h"
#include "esp_attr.h"
#include "esp_chip_info.h"
#include "esp_core_dump.h"
#include "esp_flash.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_ota_ops.h"
#include "esp_random.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "ir.h"
#include "mail.h"
#include "nvs_flash.h"
#include "nx.h"
#include "peers.h"
#include "rest.h"
#define BG 0x0861
QueueHandle_t nx_queue; uint8_t nx_mode;
static int64_t s_awake; static volatile bool s_busy, s_batt;

static struct { bool had; char task[16]; uint32_t pc, cause, depth, bt[16]; } s_crash;
/** Keeps the few numbers that explain a crash and erases the rest: a core dump holds the stacks of all tasks, possibly with passwords. */
static void crash(void) {
#if CONFIG_ESP_COREDUMP_ENABLE_TO_FLASH
    size_t addr, size; if (esp_core_dump_image_get(&addr, &size)) return;
    esp_core_dump_summary_t *c = calloc(1, sizeof *c);
    if (c && !esp_core_dump_get_summary(c)) {
        s_crash.had = true; memcpy(s_crash.task, c->exc_task, 15); s_crash.pc = c->exc_pc; s_crash.cause = c->ex_info.exc_cause; s_crash.depth = c->exc_bt_info.depth > 16 ? 16 : c->exc_bt_info.depth;
        memcpy(s_crash.bt, c->exc_bt_info.bt, s_crash.depth * 4);
    }
    free(c); esp_core_dump_image_erase();
#endif
}
static void info(void) {
    esp_chip_info_t c; uint32_t fl = 0; nx_power_t p = {0}; esp_chip_info(&c); esp_flash_get_size(NULL, &fl); int pe = board_power_read(&p);
    nx_out("info", "\"fw\":\"%s\",\"proto\":2,\"mode\":%u,\"rev\":%d,\"flash_mb\":%lu,\"axp192\":%d,\"reset\":%d,\"uptime_s\":%lld,\"power_ok\":%d,\"vbat\":%.3f,\"usb\":%d,\"ma\":%.1f,\"charging\":%d,\"heap\":%lu,\"heap_min\":%lu,\"peers\":%d,\"lost_commands\":%lu", esp_app_get_description()->version,
           nx_mode, c.revision, (unsigned long)(fl >> 20), board_is_plus1(), esp_reset_reason(), esp_timer_get_time() / 1000000, !pe, p.vbat, p.vbus_ok, p.ibat_ma, p.charging, (unsigned long)esp_get_free_heap_size(), (unsigned long)esp_get_minimum_free_heap_size(), peers_count(), (unsigned long)nx_lost);
    if (s_crash.had) {
        char o[16 * 13] = ""; int w = 0; for (int i = 0; i < s_crash.depth; i++) w += snprintf(o + w, sizeof o - w, "%s\"%08lx\"", i ? "," : "", (unsigned long)s_crash.bt[i]);
        nx_out("crash", "\"task\":\"%s\",\"pc\":\"%08lx\",\"cause\":%lu,\"bt\":[%s]", s_crash.task, (unsigned long)s_crash.pc, (unsigned long)s_crash.cause, o);
    }
}
static void off(void) { nx_out("off", "\"mode\":%u", nx_mode); vTaskDelay(pdMS_TO_TICKS(500)); nx_keep(); board_lcd_fill(0); board_power_off(); nx_out("off", "\"error\":\"still_running\""); }
static void set_mode(uint8_t m) { nvs_handle_t h; if (!nvs_open("nx", NVS_READWRITE, &h)) { nvs_set_u8(h, "mode", m); nvs_commit(h); nvs_close(h); } }
static void display(void) {
    static const struct { uint16_t c; const char *n; } T[] = {{0xF800, "ROT"}, {0x07E0, "GRÜN"}, {0x001F, "BLAU"}, {0xFFFF, "WEISS"}};
    for (int i = 0; i < 4; i++) { board_lcd_fill(T[i].c); board_text(7, T[i].n, 0, T[i].c); vTaskDelay(pdMS_TO_TICKS(1200)); }
    nx_out("display", "\"shown\":\"red,green,blue,white\"");
}
static void buttons(void) {
    bool a = 0, b = 0; for (int i = 0; i < 200 && !(a && b) && !nx_stop; i++) { a |= board_btn_a(); b |= board_btn_b(); vTaskDelay(pdMS_TO_TICKS(50)); }
    nx_out("buttons", "\"a\":%d,\"b\":%d", a, b);
}
static char s_ssid[16], s_pass[16];
static void home(void) {
    if (!board_is_plus1()) return;
    board_lcd_fill(BG); board_text(1, "NEXUS", 0x2E9A, BG);
    if (nx_mode == MODE_AP) { board_text(3, s_ssid, 0xFFFF, BG); board_text(4, s_pass, 0xFFFF, BG); board_text(5, "http://", 0x9CF3, BG); board_text(6, "192.168.4.1", 0x9CF3, BG); }
    else board_text(3, nx_mode == MODE_BENCH ? "Messung läuft" : "Bluetooth", 0xFFFF, BG);
    board_text(13, "B 2 s: Aus", 0x9CF3, BG);
}
/** Rows 8 to 11 follow the state; a row is drawn only when its text changed. Questions take the whole screen. */
static void screen(void) {
    static char was[4][20]; static int asked = -1; char now[4][20] = {"", "", "", ""}; nx_power_t p;
    int ask = nx_ask ? 1 : nx_usb_ask ? 2 : 0;
    if (ask != asked) {
        bool redraw = asked >= 0; asked = ask; memset(was, 1, sizeof was); if (ask || redraw) board_backlight(true);
        if (!ask) home(); else {
            board_lcd_fill(BG); board_text(1, ask == 1 ? "Neues Gerät" : "USB-Diagnose", 0xFFE0, BG); board_text(2, ask == 1 ? "zulassen?" : "erlauben?", 0xFFE0, BG);
            if (ask == 1) { board_text(4, "Code:", 0x9CF3, BG); board_text(5, nx_code, 0xFFFF, BG); }
            board_text(8, "A: Ja", 0x07E0, BG); board_text(9, "B: Nein", 0xF800, BG); return;
        }
    }
    if (ask) return;
    static int64_t t; static float v; if (!t || esp_timer_get_time() - t > 15000000) { t = esp_timer_get_time(); if (!board_power_read(&p)) v = p.vbat; }
    int st = nx_state();
    if (nx_repair && st != LINK_OK) { strcpy(now[0], "Neu koppeln:"); strcpy(now[1], "Taste A"); }
    else if (st == LINK_NONE || st == LINK_NEW) { if (nx_code[0]) snprintf(now[0], 20, "Code %s", nx_code); else strcpy(now[0], st ? "Verbinde..." : "Bereit"); }
    else strcpy(now[0], st == LINK_OK ? "iPhone verbunden" : "Abgelehnt");
    if (nx_busy[0] != '-') strcpy(now[2], "Misst...");
    if (v > 0) snprintf(now[3], 20, v < 3.45f ? "Akku schwach" : "Akku %.2f V", v);
    for (int i = 0; i < 4; i++) if (strcmp(was[i], now[i])) { strcpy(was[i], now[i]); board_text(8 + i, now[i], i == 0 ? 0xFFE0 : 0xFFFF, BG); }
}
/** Coordinated measurement: Wi-Fi and Bluetooth take turns, so both cover the whole period, and rounds are merged. What was measured is reported even after a stop. */
static void all(int profile) {
    static const struct { uint8_t rounds, bt; } P[] = {{1, 6}, {3, 6}, {6, 10}};
    if (profile < 1 || profile > 3) profile = 2;
    int n = P[profile - 1].rounds * (nx_mode == MODE_AP ? 2 : 1), i = 0, rc = 0, sec = 0; scan_stat_t w = {0}; bool ble = nx_mode == MODE_BLE;
    info(); if (!wifi_begin()) w.err = ESP_ERR_NO_MEM;
    if (ble) ble_begin();
    for (; i < n && !nx_stop; i++) {
        nx_out("step", "\"i\":%d,\"n\":%d,\"what\":\"wifi\"", ble ? 2 * i + 1 : i + 1, ble ? 2 * n : n); wifi_pass(&w);
        if (ble && !nx_stop) { nx_out("step", "\"i\":%d,\"n\":%d,\"what\":\"bt\"", 2 * i + 2, 2 * n); int r = ble_pass(P[profile - 1].bt); if (r) rc = r; else sec += P[profile - 1].bt; }
    }
    bool stopped = nx_stop; wifi_end(&w, n, true); if (ble) ble_end(rc, sec, true);
    nx_out("all_end", "\"complete\":%d,\"rounds\":%d,\"planned\":%d,\"bluetooth\":%d", !stopped && !w.err && (!ble || !rc), i, n, ble);
}
static void run(uint32_t from, char *c, size_t n) {
    int v = 0; char *arg = strchr(c, ' '); if (arg) v = atoi(arg + 1);
#define IS(s) (!strncmp(c, s, sizeof s - 1) && (c[sizeof s - 1] == 0 || c[sizeof s - 1] == ' '))
#define N(def, max) (v < 1 ? (def) : v > (max) ? (max) : v)
    if (c[0] == 1) {
        static uint32_t us[IR_MAX]; uint32_t hz = 0; int k = ir_parse((uint8_t *)c + 1, n - 1, &hz, us, IR_MAX);
        nx_out("ir", "\"count\":%d,\"hz\":%lu,\"rc\":%d", k, (unsigned long)hz, k > 0 ? ir_send(us, k, hz) : k);
    } else if (c[0] == 3) {                                      // key held down: first frame, then the repeated part until the phone lets go
        static uint32_t us[IR_MAX]; uint32_t hz = 0; size_t f = 0; int k = ir_parse_hold((uint8_t *)c + 1, n - 1, &hz, us, IR_MAX, &f), rc = k, r = 0; int64_t t0 = esp_timer_get_time();
        if (k > 0) { rc = ir_send(us, f, hz); while (!rc && !nx_release && nx_peer() == from && esp_timer_get_time() - t0 < 10000000) { rc = ir_send(us + f, k - f, hz); r++; } }
        nx_out("ir", "\"count\":%d,\"hz\":%lu,\"rc\":%d,\"repeats\":%d", k, (unsigned long)hz, rc, r);
    } else if (c[0] == 2 || IS("mail") || IS("post") || IS("fetch") || IS("maildel")) mail_command(from, (uint8_t *)c, n);
    else if (IS("info")) info();
    else if (IS("db")) { if (from) { peers_bond(from); if (arg) peers_update(from, arg + 1); } peers_list(from); }
    else if (IS("dbdel")) { unsigned long id = arg ? strtoul(arg + 1, NULL, 16) : 0; if (id && id != from && peers_remove(id)) mail_forget(id); peers_list(from); }
    else if (IS("wifipass")) { nvs_handle_t h; if (!nvs_open("nx", NVS_READWRITE, &h)) { nvs_erase_key(h, "ap"); nvs_commit(h); nvs_close(h); } nx_out("wifipass", "\"changed\":1"); vTaskDelay(pdMS_TO_TICKS(500)); esp_restart(); }
    else if (IS("open")) { if (from && arg && strlen(arg) == 65) rest_open(from, arg + 1); }
    else if (IS("tick")) mail_age();
    else if (IS("wifi")) { heap_watch(true, ""); wifi_scan(N(3, 10), true); heap_watch(false, "wifi"); }
    else if (IS("bt")) { heap_watch(true, ""); ble_scan(N(10, 60), true); heap_watch(false, "bt"); }
    else if (IS("all")) {                                         // optionally followed by the own network: "all <profile>\t<name>\t<password>"
        char *id = strchr(c, '\t'), *pw = id ? strchr(id + 1, '\t') : NULL; all(v);
        if (pw && !nx_stop) { *pw++ = 0; net_inventory(id + 1, pw); }
    }
    else if (!strncmp(c, "net\t", 4)) { char *s = c + 4, *p = strchr(s, '\t'); if (p) { *p++ = 0; net_inventory(s, p); } memset(c, 0, n); }
    else if (IS("soak")) qa_soak(N(10, 1000)); else if (IS("coex")) qa_coex(N(3, 20)); else if (IS("loss")) qa_loss(N(200, 5000)); else if (IS("through")) qa_through(N(10, 60));
    else if (IS("energy")) qa_energy(); else if (IS("batt")) batt_run(v ? 1 : 0); else if (IS("battlog")) batt_dump();
    else if (IS("heap")) heap_line("now"); else if (IS("display")) display(); else if (IS("buttons")) buttons();
    else if (IS("irtest")) {                                     // plain light pulses for a phone camera, no remote control code
        static uint32_t us[79]; for (int i = 0; i < 79; i++) us[i] = i % 2 ? 90000 : 10000;
        nx_out("irtest", "\"rc\":%d", ir_send(us, 79, 38000));
    } else if (!strncmp(c, "note ", 5)) { char e[200]; nx_out("note", "\"text\":\"%s\"", nx_esc(e, sizeof e, c + 5)); }
    else if (IS("mode")) { set_mode(v == MODE_AP || v == MODE_BENCH ? v : MODE_BLE); nx_out("mode", "\"next\":%d", v); vTaskDelay(pdMS_TO_TICKS(500)); esp_restart(); }
    else if (IS("off")) off(); else nx_out("error", "\"why\":\"unknown_command\"");
}
static int64_t s_pressed = -100000000; volatile bool nx_repair;
bool nx_button_recent(void) { return esp_timer_get_time() - s_pressed < 60000000; }
RTC_NOINIT_ATTR static uint32_t s_diag;                         // survives the restarts of a test run, not switching off
#define DIAG 0x4E58D1A6
void nx_usb_answer(bool yes) { nx_usb_ask = false; nx_usb = yes; s_diag = yes ? DIAG : 0; nx_out("usb", "\"on\":%d", yes); if (yes) { info(); } }
static void console(void *a) {                                  // also watches the buttons, so power-off works during measurements
    static char line[600]; size_t n = 0; int held = 0, a_n = 0, b_n = 0; bool armed = false; int64_t idle = esp_timer_get_time(), asked = 0, hour = idle;
    for (int loop = 0;; loop++) {
        char ch; int64_t now = esp_timer_get_time();
        while (uart_read_bytes(UART_NUM_0, &ch, 1, 0) == 1) { if (ch == '\r' || ch == '\n') { if (n) nx_usb_command((uint8_t *)line, n); memset(line, 0, n); n = 0; } else if (n < sizeof line) line[n++] = ch; }
        bool pa = board_btn_a(), b = board_btn_b(); if (!b) armed = true;   // B must be seen released once, so a stuck pin cannot power off
        a_n = pa ? a_n + 1 : 0; b_n = armed && b ? b_n + 1 : 0;             // three equal readings, 60 ms: no answer from a disturbance
        if (a_n == 3) {
            s_pressed = now;
            if (nx_repair) nx_repair = false;
            if (nx_ask) nx_answer(true); else if (nx_usb_ask) nx_usb_answer(true);
        }
        if (b_n == 3) { if (nx_ask) nx_answer(false); else if (nx_usb_ask) nx_usb_answer(false); }
        if (nx_usb_ask) { if (!asked) asked = now; else if (now - asked > 60000000) nx_usb_answer(false); } else asked = 0;
        held = armed && b ? held + 1 : 0;
        if (held == 100) { nx_stop = true; printf("@{\"t\":\"off\",\"by\":\"button\"}\n"); nx_keep(); board_lcd_fill(0); board_power_off(); }
        nx_guard();
        if (b || pa || s_busy || nx_code[0] || nx_ask || nx_usb_ask) { if (!s_awake && !s_busy) board_backlight(true); s_awake = now; }
        if (s_awake && now - s_awake > 60000000) { board_backlight(false); s_awake = 0; }
        if (loop % 10 == 0 && !s_batt) screen();
        if (now - hour > 3600000000LL) { hour = now; nx_tick(); }
        if (b || pa || s_busy || nx_state() == LINK_OK || nx_mode == MODE_BENCH) idle = now;
        if (now - idle > 600000000) {                            // ten minutes without a phone on a small battery
            nx_power_t p; idle = now; if (!board_power_read(&p) && !p.vbus_ok) { nx_out("off", "\"by\":\"idle\""); nx_keep(); board_lcd_fill(0); board_power_off(); }
        }
        if (loop % 500 == 499 && !s_batt) {                      // every 10 s; below 3.25 V the supply may collapse at any moment
            static int low; nx_power_t p; low = !board_power_read(&p) && !p.vbus_ok && p.vbat > 2 && p.vbat < 3.25f ? low + 1 : 0;
            if (low == 3) { nx_stop = true; nx_out("off", "\"by\":\"battery\""); nx_keep(); board_lcd_fill(0); board_power_off(); }
        }
        vTaskDelay(pdMS_TO_TICKS(20));
    }
}
void app_main(void) {
    esp_log_level_set("*", ESP_LOG_WARN);
    if (nvs_flash_init()) { nvs_flash_erase(); nvs_flash_init(); }
    ESP_ERROR_CHECK(board_i2c_init());
    nx_queue = xQueueCreate(6, sizeof(void *)); nx_output_init(); board_buttons_init();
    if (board_is_plus1()) { board_power_init(); board_lcd_init(); } else nx_out("stop", "\"why\":\"no_axp192\"");
    esp_ota_mark_app_valid_cancel_rollback();
    uart_driver_install(UART_NUM_0, 1024, 0, 0, NULL, 0);
    nx_usb = s_diag == DIAG; crash();
    nvs_handle_t h; char *pass = s_pass; bootloader_random_enable();     // real randomness before the radio runs
    if (!nvs_open("nx", NVS_READWRITE, &h)) {
        nvs_get_u8(h, "mode", &nx_mode); size_t l = sizeof s_pass;
        if (nvs_get_str(h, "ap", pass, &l) || strlen(pass) < 12) {    // 59 bits: a recorded handshake cannot be guessed. Digits alone could.
            for (int i = 0; i < 12; i++) pass[i] = "abcdefghjkmnpqrstuvwxyz23456789"[esp_random() % 31];
            pass[12] = 0; nvs_set_str(h, "ap", pass);
        }
        if (nx_mode == MODE_BENCH) nvs_set_u8(h, "mode", MODE_BLE);   // one run only
        nvs_commit(h); nvs_close(h);
    }
    peers_init(); bootloader_random_disable();
    if (board_btn_a() && board_is_plus1()) nx_mode = nx_mode == MODE_AP ? MODE_BLE : MODE_AP;     // A held while switching on
    uint8_t mac[6]; esp_read_mac(mac, ESP_MAC_WIFI_STA); snprintf(s_ssid, sizeof s_ssid, "NEXUS-%02X%02X", mac[4], mac[5]);
    mail_init(); rest_init(); info(); heap_line("boot"); home();
#if CONFIG_NX_RADIO
    wifi_up(nx_mode == MODE_AP, s_ssid, s_pass); vTaskDelay(pdMS_TO_TICKS(500)); heap_line("wifi");
    if (nx_mode == MODE_BLE) { ble_up(); vTaskDelay(pdMS_TO_TICKS(500)); wifi_radio(false); heap_line("wifi_ble"); }
    if (nx_mode == MODE_AP) { web_up(); heap_line("wifi_web"); }
#endif
#if CONFIG_NX_EMU_NET
    void emu_net(void), emu_web(void); emu_net(); web_up(); emu_web();
#endif
    s_awake = esp_timer_get_time(); xTaskCreate(console, "console", 6144, NULL, 8, (TaskHandle_t *)&nx_nowait);
    if (nx_mode == MODE_BENCH) { qa_bench(); nx_out("bench_end", "\"mode\":%u", nx_mode); esp_restart(); }
    nx_out("ready", "\"mode\":%u", nx_mode);
    for (;;) {
        static const char *const LONG[] = {"all", "wifi", "bt", "net", "soak", "coex", "loss", "through", "energy", "batt"}, *const QUIET[] = {"db", "dbdel", "mail", "post", "fetch", "maildel", "tick", "open"};
        nx_msg_t *m; xQueueReceive(nx_queue, &m, portMAX_DELAY);
        char name[12] = "ir"; bool quiet = m->d[0] == 2; const char *busy = NULL; size_t n = m->n;
        if (m->d[0] > 4) { size_t k = 0; while (k < sizeof name - 1 && m->d[k] >= 'a' && m->d[k] <= 'z') { name[k] = m->d[k]; k++; } name[k] = 0; }
        for (int i = 0; i < sizeof QUIET / sizeof *QUIET; i++) quiet |= !strcmp(name, QUIET[i]);   // answer with their own line
        for (int i = 0; i < sizeof LONG / sizeof *LONG; i++) if (!strcmp(name, LONG[i])) busy = LONG[i];
        if (m->from && m->from != nx_peer() && !quiet && !busy) { memset(m->d, 0, n); free(m); continue; }   // the sender is gone: no late infrared, no late power-off
        s_busy = busy; nx_stop = false; if (busy) { nx_busy = busy; s_batt = !strcmp(busy, "batt"); int p = 0; sscanf((char *)m->d + strlen(name), "%d", &p); nx_out("begin", "\"cmd\":\"%s\",\"arg\":%d,\"mode\":%u,\"fw\":\"%s\",\"up\":%lld", name, p, nx_mode, esp_app_get_description()->version, esp_timer_get_time() / 1000000); }
        run(m->from, (char *)m->d, n); memset(m->d, 0, n); free(m); s_busy = s_batt = false; nx_busy = "-";
        if (!quiet) nx_out("done", "\"cmd\":\"%s\",\"stopped\":%d,\"free\":%lu,\"up\":%lld", name, nx_stop, (unsigned long)esp_get_free_heap_size(), esp_timer_get_time() / 1000000);
    }
}
