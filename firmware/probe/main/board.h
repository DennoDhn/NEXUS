#pragma once
#include <stdbool.h>
#include <stdint.h>
#include "esp_err.h"
typedef struct { float vbat, vbus, ibat_ma; bool vbus_ok, charging; } nx_power_t;
esp_err_t board_i2c_init(void);          // only opens the bus and probes 0x34, no PMU writes
bool      board_is_plus1(void);          // AXP192 answered
esp_err_t board_power_init(void);
esp_err_t board_power_read(nx_power_t *p);
esp_err_t board_backlight(bool on);
void      board_power_off(void);         // does not return on battery
esp_err_t board_lcd_init(void);
void      board_lcd_fill(uint16_t rgb565);
void      board_text(int row, const char *s, uint16_t fg, uint16_t bg);   // row 0..14
void      board_buttons_init(void);
bool      board_btn_a(void);
bool      board_btn_b(void);
