// NEXUS Probe 0.3.2: measuring firmware for the M5StickC Plus (first generation incl. v1.1).
// One command set for USB serial (115200 baud, one command per line), Bluetooth and the built-in web page.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "board.h"
#include "bootloader_random.h"
#include "driver/uart.h"
#include "esp_app_desc.h"
#include "esp_chip_info.h"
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
#define BG 0x0861
QueueHandle_t nx_queue; uint8_t nx_mode;
static int64_t s_awake; static volatile bool s_busy;

static void info(void) {
    esp_chip_info_t c; uint32_t fl = 0; nx_power_t p = {0}; esp_chip_info(&c); esp_flash_get_size(NULL, &fl); int pe = board_power_read(&p);
    nx_out("info", "\"fw\":\"%s\",\"proto\":1,\"db\":1,\"mail\":2,\"mode\":%u,\"rev\":%d,\"flash_mb\":%lu,\"axp192\":%d,\"reset\":%d,\"uptime_s\":%lld,\"power_ok\":%d,\"vbat\":%.3f,\"usb\":%d,\"ma\":%.1f", esp_app_get_description()->version,
           nx_mode, c.revision, (unsigned long)(fl >> 20), board_is_plus1(), esp_reset_reason(), esp_timer_get_time() / 1000000, !pe, p.vbat, p.vbus_ok, p.ibat_ma);
}
static void off(void) { nx_out("off", "\"mode\":%u", nx_mode); vTaskDelay(pdMS_TO_TICKS(300)); board_lcd_fill(0); board_power_off(); nx_out("off", "\"error\":\"still_running\""); }
static void set_mode(uint8_t m) { nvs_handle_t h; if (!nvs_open("nx", NVS_READWRITE, &h)) { nvs_set_u8(h, "mode", m); nvs_commit(h); nvs_close(h); } }
// Browsers keep separate databases that cannot see each other. The stick remembers "id, number of changes, kind" of each one and
// how much it contains of the others, and its public key, so that the app can say and send what is missing. No contents. Most recently used first.
#define PLACES 4
#define SEEN 8
typedef struct { uint32_t id, n; char kind, key[44], pad[3]; struct { uint32_t id, n; } seen[SEEN]; } place_t;
static void places(const char *c) {
    static place_t p[PLACES]; static bool loaded; nvs_handle_t h; size_t l = sizeof p; unsigned long id = 0, n = 0; char k = 'w'; bool dirty = false; int at = 0; char key[44];
    if (nvs_open("nx", NVS_READWRITE, &h)) return;
    if (!loaded) { if (nvs_get_blob(h, "places", p, &l) || l != sizeof p) memset(p, 0, sizeof p); loaded = true; }
    if (sscanf(c, "dbdel %lx", &id) == 1 && id) { for (int i = 0; i < PLACES; i++) if (p[i].id == id) { memmove(p + i, p + i + 1, (PLACES - 1 - i) * sizeof *p); memset(p + PLACES - 1, 0, sizeof *p); dirty = true; break; } }
    else if (sscanf(c, "db %lx %lu %c %43[A-Za-z0-9_-]%n", &id, &n, &k, key, &at) == 4 && strlen(key) == 43 && id && (k == 'b' || k == 's' || k == 'w')) {
        int i = 0; while (i < PLACES - 1 && p[i].id != id) i++;    // not found: the least recently used entry is replaced
        static place_t e; memset(&e, 0, sizeof e); e.id = id; e.n = p[i].id == id && p[i].n > n ? p[i].n : n; e.kind = k; strcpy(e.key, key);
        for (int j = 0, u; j < SEEN && sscanf(c + at, " %lx:%lu%n", &id, &n, &u) == 2; j++, at += u) { e.seen[j].id = id; e.seen[j].n = n; }
        dirty = i || memcmp(&p[0], &e, sizeof e); memmove(p + 1, p, i * sizeof *p); p[0] = e;
    }
    if (dirty) { nvs_set_blob(h, "places", p, sizeof p); nvs_commit(h); }
    nvs_close(h);
    static char o[1376]; int w = 0; o[0] = 0;                      // worst case 4 * (102 + 8 * 22) bytes
    for (int i = 0; i < PLACES; i++) if (p[i].id) {
        w += snprintf(o + w, sizeof o - w, "%s{\"id\":\"%08lx\",\"n\":%lu,\"k\":\"%c\",\"key\":\"%s\",\"s\":{", w ? "," : "", (unsigned long)p[i].id, (unsigned long)p[i].n, p[i].kind, p[i].key);
        for (int j = 0; j < SEEN && p[i].seen[j].id; j++) w += snprintf(o + w, sizeof o - w, "%s\"%08lx\":%lu", j ? "," : "", (unsigned long)p[i].seen[j].id, (unsigned long)p[i].seen[j].n);
        w += snprintf(o + w, sizeof o - w, "}}");
    }
    nx_out("dbs", "\"list\":[%s]", o);
}
static void display(void) {
    static const struct { uint16_t c; const char *n; } T[] = {{0xF800, "ROT"}, {0x07E0, "GRÜN"}, {0x001F, "BLAU"}, {0xFFFF, "WEISS"}};
    for (int i = 0; i < 4; i++) { board_lcd_fill(T[i].c); board_text(7, T[i].n, 0, T[i].c); vTaskDelay(pdMS_TO_TICKS(1200)); }
    nx_out("display", "\"shown\":\"red,green,blue,white\"");
}
static void buttons(void) {
    bool a = 0, b = 0; for (int i = 0; i < 200 && !(a && b) && !nx_stop; i++) { a |= board_btn_a(); b |= board_btn_b(); vTaskDelay(pdMS_TO_TICKS(50)); }
    nx_out("buttons", "\"a\":%d,\"b\":%d", a, b);
}
static void screen(const char *l2, const char *l3) {
    board_lcd_fill(BG); board_text(1, "NEXUS", 0x2E9A, BG); board_text(2, "Test 0.3.2", 0xFFFF, BG); board_text(4, l2, 0xFFFF, BG); board_text(5, l3, 0xFFFF, BG);
    board_text(13, "B 2 s: Aus", 0x9CF3, BG);
}
static void run(char *c, size_t n) {
    int v = 0; char *arg = strchr(c, ' '); if (arg) v = atoi(arg + 1);
#define IS(s) (!strncmp(c, s, sizeof s - 1) && (c[sizeof s - 1] == 0 || c[sizeof s - 1] == ' '))
#define N(def, max) (v < 1 ? (def) : v > (max) ? (max) : v)
    if (c[0] == 1) {
        static uint32_t us[IR_MAX]; uint32_t hz = 0; int k = ir_parse((uint8_t *)c + 1, n - 1, &hz, us, IR_MAX);
        nx_out("ir", "\"count\":%d,\"hz\":%lu,\"rc\":%d", k, (unsigned long)hz, k > 0 ? ir_send(us, k, hz) : k);
    } else if (c[0] == 2 || IS("mail") || IS("post") || IS("fetch") || IS("maildel")) mail_command((uint8_t *)c, n);
    else if (IS("info")) info(); else if (IS("db") || IS("dbdel")) places(c);
    else if (IS("wifi")) { heap_watch(true, ""); wifi_scan(true); heap_watch(false, "wifi"); }
    else if (IS("bt")) { heap_watch(true, ""); ble_scan(N(10, 60), true); heap_watch(false, "bt"); }
    else if (IS("all")) { nx_out("all_begin", "\"mode\":%u", nx_mode); info(); if (!nx_stop) wifi_scan(true); if (!nx_stop && nx_mode == MODE_BLE) ble_scan(10, true); nx_out("all_end", "\"complete\":%d,\"ir_sent\":0", !nx_stop); }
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
static void console(void *a) {                                  // also watches button B, so power-off works during measurements
    static char line[600]; size_t n = 0; int held = 0; bool armed = false;
    for (;;) {
        char ch; 
        while (uart_read_bytes(UART_NUM_0, &ch, 1, 0) == 1) { if (ch == '\r' || ch == '\n') { if (n) nx_command((uint8_t *)line, n); n = 0; } else if (n < sizeof line) line[n++] = ch; }
        bool b = board_btn_b(); if (!b) armed = true;           // B must be seen released once, so a stuck pin cannot power off
        held = armed && b ? held + 1 : 0;
        if (held == 100) { nx_stop = true; printf("@{\"t\":\"off\",\"by\":\"button\"}\n"); board_lcd_fill(0); board_power_off(); }
        if (b || board_btn_a() || s_busy) { if (!s_awake && !s_busy) board_backlight(true); s_awake = esp_timer_get_time(); }
        if (s_awake && esp_timer_get_time() - s_awake > 60000000) { board_backlight(false); s_awake = 0; }
        vTaskDelay(pdMS_TO_TICKS(20));
    }
}
void app_main(void) {
    esp_log_level_set("*", ESP_LOG_WARN);
    if (nvs_flash_init()) { nvs_flash_erase(); nvs_flash_init(); }
    ESP_ERROR_CHECK(board_i2c_init());
    nx_queue = xQueueCreate(3, sizeof(void *)); nx_output_init(); board_buttons_init();
    if (board_is_plus1()) { board_power_init(); board_lcd_init(); } else nx_out("stop", "\"why\":\"no_axp192\"");
    esp_ota_mark_app_valid_cancel_rollback();
    uart_driver_install(UART_NUM_0, 1024, 0, 0, NULL, 0);
    char ssid[16] = "", pass[16] = ""; nvs_handle_t h;
    if (!nvs_open("nx", NVS_READWRITE, &h)) {
        nvs_get_u8(h, "mode", &nx_mode); size_t l = sizeof pass;
        if (nvs_get_str(h, "ap", pass, &l) || strlen(pass) < 12) {    // 59 bits: a recorded handshake cannot be guessed. Digits alone could.
            bootloader_random_enable(); for (int i = 0; i < 12; i++) pass[i] = "abcdefghjkmnpqrstuvwxyz23456789"[esp_random() % 31]; bootloader_random_disable(); pass[12] = 0; nvs_set_str(h, "ap", pass);
        }
        if (nx_mode == MODE_BENCH) nvs_set_u8(h, "mode", MODE_BLE);   // one run only
        nvs_commit(h); nvs_close(h);
    }
    if (board_btn_a() && board_is_plus1()) nx_mode = nx_mode == MODE_AP ? MODE_BLE : MODE_AP;     // A held while switching on
    uint8_t mac[6]; esp_read_mac(mac, ESP_MAC_WIFI_STA); snprintf(ssid, sizeof ssid, "NEXUS-%02X%02X", mac[4], mac[5]);
    mail_init(); info(); heap_line("boot");
    if (nx_mode == MODE_AP) screen(ssid, pass); else screen(nx_mode == MODE_BENCH ? "Messung läuft" : "Bluetooth bereit", "");
#if CONFIG_NX_RADIO
    wifi_up(nx_mode == MODE_AP, ssid, pass); vTaskDelay(pdMS_TO_TICKS(500)); heap_line("wifi");
    if (nx_mode == MODE_BLE) { ble_up(); vTaskDelay(pdMS_TO_TICKS(500)); heap_line("wifi_ble"); }
    if (nx_mode == MODE_AP) { board_text(6, "http://", 0x9CF3, BG); board_text(7, "192.168.4.1", 0x9CF3, BG); web_up(); heap_line("wifi_web"); }
#endif
#if CONFIG_NX_EMU_NET
    void emu_net(void); emu_net(); web_up();
#endif
    s_awake = esp_timer_get_time(); xTaskCreate(console, "console", 3072, NULL, 8, NULL);
    if (nx_mode == MODE_BENCH) { qa_bench(); nx_out("bench_end", "\"mode\":%u", nx_mode); esp_restart(); }
    nx_out("ready", "\"mode\":%u", nx_mode);
    for (;;) {
        uint8_t *m; xQueueReceive(nx_queue, &m, portMAX_DELAY);
        s_busy = true; nx_stop = false; size_t n = m[0] | m[1] << 8; char name[12] = "ir"; bool quiet = m[2] == 2;
        if (m[2] > 2) { size_t k = 0; while (k < sizeof name - 1 && m[2 + k] >= 'a' && m[2 + k] <= 'z') k++; memcpy(name, m + 2, k); name[k] = 0; }
        for (const char *const *q = (const char *const[]){"db", "dbdel", "mail", "post", "fetch", "maildel", NULL}; *q; q++) quiet |= !strcmp(name, *q);   // answer with their own line
        run((char *)m + 2, n); free(m); s_busy = false;
        if (!quiet) nx_out("done", "\"cmd\":\"%s\",\"free\":%lu", name, (unsigned long)esp_get_free_heap_size());
    }
}
