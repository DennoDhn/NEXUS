#include "sdkconfig.h"
#if CONFIG_NX_EMU_NET                                            // only for the automatic test in QEMU; never part of a device image
#include "esp_eth.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_system.h"
#include "soc/timer_group_reg.h"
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
