#include <stdio.h>
#include <string.h>
#include "board.h"
#include "esp_random.h"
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
static uint16_t s_val, s_conn = BLE_HS_CONN_HANDLE_NONE; static uint8_t s_own; static volatile bool s_ready, s_report;
static volatile uint32_t s_adv, s_uniq; static uint8_t s_seen[128][7];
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
    static uint8_t b[256]; uint16_t n = 0;
    if (x->op == BLE_GATT_ACCESS_OP_READ_CHR) { n = nx_session((char *)b, sizeof b); return os_mbuf_append(x->om, b, n); }
    if (x->op != BLE_GATT_ACCESS_OP_WRITE_CHR || ble_hs_mbuf_to_flat(x->om, b, sizeof b, &n)) return BLE_ATT_ERR_UNLIKELY;
    nx_rx(b, n); return 0;
}
static const struct ble_gatt_svc_def SVCS[] = {{.type = BLE_GATT_SVC_TYPE_PRIMARY, .uuid = &SVC.u, .characteristics = (struct ble_gatt_chr_def[]){
    // Every access needs an encrypted, passkey-confirmed link, so iOS starts pairing with the first read.
    {.uuid = &DATA.u, .access_cb = access_cb, .val_handle = &s_val, .flags = BLE_GATT_CHR_F_READ | BLE_GATT_CHR_F_READ_ENC | BLE_GATT_CHR_F_READ_AUTHEN | BLE_GATT_CHR_F_NOTIFY},
    {.uuid = &CMD.u, .access_cb = access_cb, .flags = BLE_GATT_CHR_F_WRITE | BLE_GATT_CHR_F_WRITE_ENC | BLE_GATT_CHR_F_WRITE_AUTHEN}, {0}}}, {0}};

static void report_adv(const struct ble_gap_disc_desc *d) {
    struct ble_hs_adv_fields f; char name[32] = "", e[100], u[60] = ""; const uint8_t *a = d->addr.val;
    if (ble_hs_adv_parse_fields(&f, d->data, d->length_data)) return;
    if (f.name) { int n = f.name_len < 31 ? f.name_len : 31; memcpy(name, f.name, n); name[n] = 0; }
    for (int i = 0, o = 0; i < f.num_uuids16 && i < 6; i++) o += snprintf(u + o, sizeof u - o, "%s\"%04x\"", i ? "," : "", f.uuids16[i].value);
    const char *t = d->addr.type == BLE_ADDR_PUBLIC ? "public" : (a[5] >> 6) == 3 ? "static" : (a[5] >> 6) == 1 ? "private" : "temporary";
    nx_out("bt", "\"addr\":\"%02x:%02x:%02x:%02x:%02x:%02x\",\"kind\":\"%s\",\"rssi\":%d,\"connectable\":%d,\"name\":\"%s\",\"company\":%d,\"svc\":[%s]", a[5], a[4], a[3], a[2], a[1], a[0], t, d->rssi,
           d->event_type == BLE_HCI_ADV_RPT_EVTYPE_ADV_IND, nx_esc(e, sizeof e, name), f.mfg_data_len >= 2 ? f.mfg_data[0] | f.mfg_data[1] << 8 : -1, u);
}
#define PEND 24
static struct { struct ble_gap_disc_desc d; uint8_t data[31]; } s_pend[PEND]; static volatile uint32_t s_in, s_out;
static int gap(struct ble_gap_event *e, void *arg) {
    switch (e->type) {
    case BLE_GAP_EVENT_DISC: {
        s_adv++;
        uint32_t i = 0, n = s_uniq < 128 ? s_uniq : 128;
        while (i < n && (memcmp(s_seen[i], e->disc.addr.val, 6) || s_seen[i][6] != e->disc.addr.type)) i++;
        if (i < n || n == 128) return 0;
        if (s_report && s_in - s_out == PEND) return 0;          // printed by ble_scan; seen again with the next packet
        memcpy(s_seen[i], e->disc.addr.val, 6); s_seen[i][6] = e->disc.addr.type; s_uniq++;
        if (s_report) { s_pend[s_in % PEND].d = e->disc; if (e->disc.length_data > 31) s_pend[s_in % PEND].d.length_data = 31;
            memcpy(s_pend[s_in % PEND].data, e->disc.data, s_pend[s_in % PEND].d.length_data); s_in++; }
        return 0; }
    case BLE_GAP_EVENT_CONNECT:
        if (e->connect.status) { advertise(); return 0; }
        s_conn = e->connect.conn_handle; ble_gap_set_data_len(s_conn, 251, 2120);
        // Apple accessory guidelines: 15 ms is the shortest interval a regular accessory may request.
        ble_gap_update_params(s_conn, &(struct ble_gap_upd_params){.itvl_min = 12, .itvl_max = 12, .supervision_timeout = 400});
        return 0;
    case BLE_GAP_EVENT_DISCONNECT:
        nx_transport(NULL, 0); s_conn = BLE_HS_CONN_HANDLE_NONE; printf("@{\"t\":\"link\",\"up\":0,\"reason\":%d}\n", e->disconnect.reason); advertise(); return 0;
    case BLE_GAP_EVENT_SUBSCRIBE:
        if (e->subscribe.attr_handle != s_val) return 0;
        { struct ble_gap_conn_desc d; uint16_t mtu = ble_att_mtu(s_conn);
          bool ok = e->subscribe.cur_notify && !ble_gap_conn_find(s_conn, &d) && d.sec_state.encrypted && d.sec_state.authenticated;
          nx_transport(ok ? send : NULL, mtu > 247 ? 244 : mtu - 3);     // 244 bytes fit one link layer packet
          if (ok) { board_text(8, "", 0, 0x0861); board_text(9, "iPhone verbunden", 0xFFFF, 0x0861); printf("@{\"t\":\"link\",\"up\":1,\"mtu\":%u,\"interval_ms\":%.2f}\n", mtu, d.conn_itvl * 1.25); } }
        return 0;
    case BLE_GAP_EVENT_REPEAT_PAIRING: { struct ble_gap_conn_desc d;     // phone forgot the pairing: allow a new one, the code is shown again
        if (!ble_gap_conn_find(e->repeat_pairing.conn_handle, &d)) ble_store_util_delete_peer(&d.peer_id_addr);
        return BLE_GAP_REPEAT_PAIRING_RETRY; }
    case BLE_GAP_EVENT_PASSKEY_ACTION:
        if (e->passkey.params.action == BLE_SM_IOACT_DISP) {
            struct ble_sm_io io = {.action = BLE_SM_IOACT_DISP, .passkey = esp_random() % 1000000}; char t[24];
            snprintf(t, sizeof t, "Code: %06lu", (unsigned long)io.passkey);
            board_backlight(true); board_text(8, t, 0xFFE0, 0x0861); printf("@{\"t\":\"pair\"} %s\n", t);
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
int ble_scan(int seconds, bool report) {
    if (nx_mode != MODE_BLE) { nx_out("bt_end", "\"error\":\"only_in_bluetooth_mode\""); return -1; }
    for (int i = 0; i < 50 && !s_ready; i++) vTaskDelay(pdMS_TO_TICKS(100));
    s_adv = s_uniq = s_in = s_out = 0; s_report = report;
    // 50 % duty cycle leaves room for the phone connection.
    struct ble_gap_disc_params p = {.itvl = 160, .window = 80};
    int rc = ble_gap_disc(s_own, seconds * 1000, &p, gap, NULL);
    for (int i = 0; !rc && i < seconds * 20 + 4 && !nx_stop; i++) { while (s_out < s_in) { s_pend[s_out % PEND].d.data = s_pend[s_out % PEND].data; report_adv(&s_pend[s_out % PEND].d); s_out++; } vTaskDelay(pdMS_TO_TICKS(50)); }
    if (nx_stop) ble_gap_disc_cancel();
    if (report) nx_out("bt_end", "\"rc\":%d,\"seconds\":%d,\"packets\":%lu,\"unique\":%lu", rc, seconds, (unsigned long)s_adv, (unsigned long)s_uniq);
    return s_uniq;
}
