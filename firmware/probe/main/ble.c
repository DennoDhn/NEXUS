#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "esp_random.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "host/ble_hs.h"
#include "host/util/util.h"
#include "nimble/nimble_port.h"
#include "nimble/nimble_port_freertos.h"
#include "nx.h"
#include "services/gap/ble_svc_gap.h"
#include "services/gatt/ble_svc_gatt.h"
// 6e657875-732d-7072-6f62-65000000000N, little endian: 1 service, 2 data (read session, notify), 3 command (write)
#define U(n) BLE_UUID128_INIT(n,0,0,0,0,0x65,0x62,0x6f,0x72,0x70,0x2d,0x73,0x75,0x78,0x65,0x6e)
static const ble_uuid128_t SVC = U(1), DATA = U(2), CMD = U(3);
static uint16_t s_val, s_conn = BLE_HS_CONN_HANDLE_NONE; static uint8_t s_own; static volatile bool s_ready;
static void advertise(void);

// Callbacks run in the BLE host task, which also delivers confirmations: it must never wait in nx_out.
static int send(const uint8_t *p, size_t n) {
    if (s_conn == BLE_HS_CONN_HANDLE_NONE) return TX_GONE;
    if (os_msys_num_free() < 8) return TX_RETRY;                 // leave buffers for the host itself
    struct os_mbuf *m = ble_hs_mbuf_from_flat(p, n);
    int rc = m ? ble_gatts_notify_custom(s_conn, s_val, m) : BLE_HS_ENOMEM;
    return rc == 0 ? TX_OK : rc == BLE_HS_ENOMEM || rc == BLE_HS_EBUSY ? TX_RETRY : TX_GONE;
}
static int access_cb(uint16_t c, uint16_t a, struct ble_gatt_access_ctxt *x, void *arg) {
    static uint8_t b[320]; uint16_t n = 0;
    if (x->op == BLE_GATT_ACCESS_OP_READ_CHR) { n = nx_session((char *)b, sizeof b); return os_mbuf_append(x->om, b, n); }
    if (x->op != BLE_GATT_ACCESS_OP_WRITE_CHR || ble_hs_mbuf_to_flat(x->om, b, sizeof b, &n)) return BLE_ATT_ERR_UNLIKELY;
    nx_rx(b, n); return 0;
}
static const struct ble_gatt_svc_def SVCS[] = {{.type = BLE_GATT_SVC_TYPE_PRIMARY, .uuid = &SVC.u, .characteristics = (struct ble_gatt_chr_def[]){
    // Every access needs an encrypted, passkey-confirmed link, so iOS starts pairing with the first read.
    {.uuid = &DATA.u, .access_cb = access_cb, .val_handle = &s_val, .flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_READ_ENC | BLE_GATT_CHR_F_READ_AUTHEN | BLE_GATT_CHR_F_NOTIFY},
    {.uuid = &CMD.u, .access_cb = access_cb, .flags = BLE_GATT_CHR_F_WRITE | BLE_GATT_CHR_F_WRITE_ENC | BLE_GATT_CHR_F_WRITE_AUTHEN}, {0}}}, {0}};

// One entry per address. The phone interprets the announcements; the stick only collects the first kind of each and the signal levels.
// A name is usually part of the scan response, which arrives after the announcement: both have to be kept.
#define MAX_DEV 80
typedef struct { uint8_t addr[6], type, conn, al, rl, adv[31], rsp[31]; int8_t min, max; int32_t sum; uint16_t n; uint32_t first, last; } dev_t;
static dev_t *s_tab; static volatile int s_n; static volatile bool s_scan; static volatile uint32_t s_adv, s_lost; static int64_t s_t0;
static void seen(const struct ble_gap_disc_desc *d) {
    int i = 0; bool rsp = d->event_type == BLE_HCI_ADV_RPT_EVTYPE_SCAN_RSP; uint32_t t = (esp_timer_get_time() - s_t0) / 1000;
    s_adv++; while (i < s_n && (memcmp(s_tab[i].addr, d->addr.val, 6) || s_tab[i].type != d->addr.type)) i++;
    if (i == s_n) {
        if (s_n == MAX_DEV) { i = 0; for (int k = 1; k < s_n; k++) if (s_tab[k].max < s_tab[i].max) i = k; s_lost++; if (d->rssi < s_tab[i].max + 5) return; } else s_n++;
        s_tab[i] = (dev_t){.type = d->addr.type, .min = 127, .max = -128, .first = t}; memcpy(s_tab[i].addr, d->addr.val, 6);
    }
    dev_t *v = &s_tab[i]; uint8_t l = d->length_data > 31 ? 31 : d->length_data;
    if (rsp) { if (l >= v->rl) { memcpy(v->rsp, d->data, l); v->rl = l; } } else { if (l >= v->al) { memcpy(v->adv, d->data, l); v->al = l; } v->conn |= d->event_type == BLE_HCI_ADV_RPT_EVTYPE_ADV_IND; }
    if (d->rssi < v->min) v->min = d->rssi;
    if (d->rssi > v->max && d->rssi != 127) v->max = d->rssi;
    if (v->n < UINT16_MAX && d->rssi != 127) { v->sum += d->rssi; v->n++; }
    v->last = t;
}
static void drop(void) { if (s_conn != BLE_HS_CONN_HANDLE_NONE) ble_gap_terminate(s_conn, BLE_ERR_REM_USER_CONN_TERM); }
static int gap(struct ble_gap_event *e, void *arg) {
    switch (e->type) {
    case BLE_GAP_EVENT_DISC: if (s_scan) seen(&e->disc); return 0;
    case BLE_GAP_EVENT_CONNECT:
        if (e->connect.status) { advertise(); return 0; }
        s_conn = e->connect.conn_handle; nx_link(drop); ble_gap_set_data_len(s_conn, 251, 2120);
        // Apple accessory guidelines: 15 ms is the shortest interval a regular accessory may request.
        ble_gap_update_params(s_conn, &(struct ble_gap_upd_params){.itvl_min = 12, .itvl_max = 12, .supervision_timeout = 400});
        return 0;
    case BLE_GAP_EVENT_DISCONNECT:
        nx_link(NULL); s_conn = BLE_HS_CONN_HANDLE_NONE; printf("@{\"t\":\"link\",\"up\":0,\"reason\":%d}\n", e->disconnect.reason); advertise(); return 0;
    case BLE_GAP_EVENT_SUBSCRIBE:
        if (e->subscribe.attr_handle != s_val) return 0;
        { struct ble_gap_conn_desc d; uint16_t mtu = ble_att_mtu(s_conn);
          bool ok = e->subscribe.cur_notify && !ble_gap_conn_find(s_conn, &d) && d.sec_state.encrypted && d.sec_state.authenticated;
          nx_transport(ok ? send : NULL, mtu > 247 ? 244 : mtu - 3);     // 244 bytes fit one link layer packet
          if (ok) { nx_code[0] = 0; printf("@{\"t\":\"link\",\"up\":1,\"mtu\":%u,\"interval_ms\":%.2f}\n", mtu, d.conn_itvl * 1.25); } }
        return 0;
    case BLE_GAP_EVENT_REPEAT_PAIRING: { struct ble_gap_conn_desc d;     // phone forgot the pairing. Only with a press of A, else anybody could make the stick forget its phone
        if (!nx_button_recent()) { nx_repair = true; return BLE_GAP_REPEAT_PAIRING_IGNORE; }
        if (!ble_gap_conn_find(e->repeat_pairing.conn_handle, &d)) ble_store_util_delete_peer(&d.peer_id_addr);
        return BLE_GAP_REPEAT_PAIRING_RETRY; }
    case BLE_GAP_EVENT_PASSKEY_ACTION:
        if (e->passkey.params.action == BLE_SM_IOACT_DISP) {
            struct ble_sm_io io = {.action = BLE_SM_IOACT_DISP, .passkey = esp_random() % 1000000};
            snprintf(nx_code, sizeof nx_code, "%06lu", (unsigned long)io.passkey);          // shown by the console task, never sent over USB
            ble_sm_inject_io(e->passkey.conn_handle, &io);
        }
        return 0;
    }
    return 0;
}
static void advertise(void) {
    struct ble_hs_adv_fields f = {.flags = BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP, .uuids128 = &SVC, .num_uuids128 = 1, .uuids128_is_complete = 1};
    struct ble_hs_adv_fields r = {.name = (const uint8_t *)"NEXUS", .name_len = 5, .name_is_complete = 1};
    ble_gap_adv_set_fields(&f); ble_gap_adv_rsp_set_fields(&r);
    struct ble_gap_adv_params p = {.conn_mode = BLE_GAP_CONN_MODE_UND, .disc_mode = BLE_GAP_DISC_MODE_GEN, .itvl_min = 160, .itvl_max = 200};
    ble_gap_adv_start(s_own, NULL, BLE_HS_FOREVER, &p, gap, NULL);
}
static void on_sync(void) { ble_hs_util_ensure_addr(0); ble_hs_id_infer_auto(0, &s_own); s_ready = true; advertise(); }
static void host(void *a) { nimble_port_run(); nimble_port_freertos_deinit(); }
void ble_store_config_init(void);
void ble_up(void) {
    ESP_ERROR_CHECK(nimble_port_init());
    ble_hs_cfg.sync_cb = on_sync; ble_hs_cfg.store_status_cb = ble_store_util_status_rr; ble_hs_cfg.sm_io_cap = BLE_SM_IO_CAP_DISP_ONLY;
    ble_hs_cfg.sm_bonding = 1; ble_hs_cfg.sm_mitm = 1; ble_hs_cfg.sm_sc = 1;
    ble_hs_cfg.sm_our_key_dist = ble_hs_cfg.sm_their_key_dist = BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID;
    ble_svc_gap_init(); ble_svc_gatt_init(); ble_svc_gap_device_name_set("NEXUS");
    ESP_ERROR_CHECK(ble_gatts_count_cfg(SVCS)); ESP_ERROR_CHECK(ble_gatts_add_svcs(SVCS));
    ble_store_config_init(); nimble_port_freertos_init(host);
}
bool ble_begin(void) {
    for (int i = 0; i < 50 && !s_ready; i++) vTaskDelay(pdMS_TO_TICKS(100));
    s_tab = nx_mode == MODE_BLE ? calloc(MAX_DEV, sizeof *s_tab) : NULL; s_n = s_adv = s_lost = 0; s_t0 = esp_timer_get_time(); return s_tab;
}
int ble_pass(int seconds) {
    if (!s_tab) return -1;
    // 50 % duty cycle leaves room for the phone connection. Active: asks for the scan response, which holds most names.
    struct ble_gap_disc_params p = {.itvl = 160, .window = 80}; s_scan = true;
    int rc = ble_gap_disc(s_own, seconds * 1000, &p, gap, NULL);
    for (int i = 0; !rc && i < seconds * 20 + 2 && !nx_stop; i++) vTaskDelay(pdMS_TO_TICKS(50));
    ble_gap_disc_cancel(); s_scan = false; vTaskDelay(pdMS_TO_TICKS(30)); return rc;
}
int ble_end(int rc, int seconds, bool report) {
    int n = s_n; if (!s_tab) { if (report) nx_out("bt_end", nx_mode == MODE_BLE ? "\"error\":\"no_mem\"" : "\"error\":\"only_in_bluetooth_mode\""); return -1; }
    for (int i = 0; report && i < n; i++) {
        dev_t *v = &s_tab[i]; const uint8_t *a = v->addr; char adv[63], rsp[63]; if (!v->n) continue;
        for (int k = 0; k < v->al; k++) sprintf(adv + 2 * k, "%02x", v->adv[k]);
        for (int k = 0; k < v->rl; k++) sprintf(rsp + 2 * k, "%02x", v->rsp[k]);
        adv[2 * v->al] = rsp[2 * v->rl] = 0;
        const char *t = v->type == BLE_ADDR_PUBLIC ? "public" : (a[5] >> 6) == 3 ? "static" : (a[5] >> 6) == 1 ? "private" : "temporary";
        nx_out("bt", "\"addr\":\"%02x:%02x:%02x:%02x:%02x:%02x\",\"kind\":\"%s\",\"rssi\":[%d,%d,%d],\"n\":%u,\"ms\":[%lu,%lu],\"connectable\":%u,\"adv\":\"%s\",\"rsp\":\"%s\"", a[5], a[4], a[3], a[2], a[1], a[0], t,
               v->min, (int)(v->sum / v->n), v->max, v->n, (unsigned long)v->first, (unsigned long)v->last, v->conn, adv, rsp);
    }
    if (report) nx_out("bt_end", "\"rc\":%d,\"seconds\":%d,\"packets\":%lu,\"unique\":%d,\"dropped\":%lu", rc, seconds, (unsigned long)s_adv, n, (unsigned long)s_lost);
    free(s_tab); s_tab = NULL; return n;
}
bool ble_peer(uint8_t a[7]) {
    struct ble_gap_conn_desc d; if (s_conn == BLE_HS_CONN_HANDLE_NONE || ble_gap_conn_find(s_conn, &d) || !d.sec_state.bonded) return false;
    a[0] = d.peer_id_addr.type; memcpy(a + 1, d.peer_id_addr.val, 6); return true;
}
void ble_forget(const uint8_t a[7]) { if (!s_ready) return; ble_addr_t b = {.type = a[0]}; memcpy(b.val, a + 1, 6); ble_store_util_delete_peer(&b); }
int ble_scan(int seconds, bool report) { ble_begin(); return ble_end(ble_pass(seconds), seconds, report); }
