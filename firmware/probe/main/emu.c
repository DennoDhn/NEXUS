#include "sdkconfig.h"
#if CONFIG_NX_EMU_NET                                            // only for the automatic test in QEMU; never part of a device image
#include <string.h>
#include "esp_eth.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_system.h"
#include "esp_http_server.h"
#include "nx.h"
#include "soc/timer_group_reg.h"
// Stands in for the buttons: /press?a or /press?b. Some network functions can be tried without radio as well.
extern httpd_handle_t nx_httpd; void emu_describe(uint32_t ip, const char *location), emu_announce(uint32_t ip), emu_quality(uint32_t gw), emu_forget(void);
static esp_err_t press(httpd_req_t *r) {                          // answers with the code the display would show
    char code[8]; memcpy(code, nx_code, 8); bool yes = strstr(r->uri, "?a");
    if (strstr(r->uri, "?off")) { httpd_resp_sendstr(r, "off"); vTaskDelay(100); nx_keep(); emu_forget(); esp_restart(); }   // like switching off and on: memory is lost
    if (strstr(r->uri, "?peek")) return httpd_resp_sendstr(r, nx_ask ? code : "");
    if (nx_usb_ask) nx_usb_answer(yes); else nx_answer(yes);
    return httpd_resp_sendstr(r, code);
}
static void probe(void *a) { nx_usb = true; emu_quality(0x0A000202); emu_announce(0x0A00020F); emu_describe(0x0A000202, "http://10.0.2.2:8399/desc.xml"); emu_describe(0x0A000202, "http://10.0.2.3:8399/other.xml"); nx_out("probe_end", "\"ok\":1"); vTaskDelete(NULL); }
static esp_err_t try(httpd_req_t *r) { xTaskCreate(probe, "probe", 6144, NULL, 4, NULL); return httpd_resp_sendstr(r, "ok"); }
void emu_web(void) { httpd_register_uri_handler(nx_httpd, &(httpd_uri_t){.uri = "/press", .method = HTTP_GET, .handler = press}); httpd_register_uri_handler(nx_httpd, &(httpd_uri_t){.uri = "/try", .method = HTTP_GET, .handler = try}); }
// QEMU keeps the state of timer group 0 over a software restart; an alarm left enabled would crash the next start.
static void down(void) { REG_WRITE(TIMG_INT_ENA_TIMERS_REG(0), 0); REG_WRITE(TIMG_INT_CLR_TIMERS_REG(0), 0xF); }
void emu_net(void) {
    esp_netif_init(); esp_event_loop_create_default();
    esp_netif_config_t nc = ESP_NETIF_DEFAULT_ETH(); esp_netif_t *n = esp_netif_new(&nc);
    eth_mac_config_t m = ETH_MAC_DEFAULT_CONFIG(); eth_phy_config_t p = ETH_PHY_DEFAULT_CONFIG(); p.autonego_timeout_ms = 100;
    esp_eth_config_t c = ETH_DEFAULT_CONFIG(esp_eth_mac_new_openeth(&m), esp_eth_phy_new_dp83848(&p)); esp_eth_handle_t e;
    ESP_ERROR_CHECK(esp_eth_driver_install(&c, &e)); esp_netif_attach(n, esp_eth_new_netif_glue(e)); esp_eth_start(e); esp_register_shutdown_handler(down);
}
#endif
