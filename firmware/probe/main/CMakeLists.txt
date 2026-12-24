idf_component_register(SRCS "main.c" "board.c" "font.c" "ir.c" "beacon.c" "link.c" "output.c" "wifi.c" "net.c" "ble.c" "web.c" "qa.c" "mail.c" "peers.c" "rest.c" "emu.c"
  INCLUDE_DIRS "." EMBED_FILES "stick.html.gz" REQUIRES bootloader_support esp_driver_i2c esp_driver_spi esp_driver_gpio esp_driver_rmt esp_driver_uart
  esp_lcd nvs_flash esp_timer esp_wifi esp_event esp_netif bt esp_http_server app_update esp_app_format lwip spi_flash esp_partition esp_eth mbedtls espcoredump)
