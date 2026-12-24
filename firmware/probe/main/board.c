// AXP192 register values follow m5stack/M5StickC-Plus (MIT), src/AXP192.cpp.
#include "board.h"
#include <string.h>
#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "driver/spi_master.h"
#include "esp_lcd_panel_io.h"
#include "esp_lcd_panel_ops.h"
#include "esp_lcd_panel_st7789.h"
#include "esp_heap_caps.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#define LCD_W 135
#define LCD_H 240
static i2c_master_bus_handle_t s_bus;
static i2c_master_dev_handle_t s_axp;
static esp_lcd_panel_handle_t s_panel;
static SemaphoreHandle_t s_lcd_done, s_lcd;
static bool s_plus1;

static esp_err_t wr(uint8_t r, uint8_t v) { uint8_t b[2] = {r, v}; return i2c_master_transmit(s_axp, b, 2, 100); }
static esp_err_t rd(uint8_t r, uint8_t *b, size_t n) { return i2c_master_transmit_receive(s_axp, &r, 1, b, n, 100); }

esp_err_t board_i2c_init(void) {
    i2c_master_bus_config_t bc = {.i2c_port = 0, .sda_io_num = 21, .scl_io_num = 22,
        .clk_source = I2C_CLK_SRC_DEFAULT, .glitch_ignore_cnt = 7, .flags.enable_internal_pullup = true};
    esp_err_t e = i2c_new_master_bus(&bc, &s_bus);
    if (e) return e;
    s_plus1 = i2c_master_probe(s_bus, 0x34, 100) == ESP_OK;
    if (!s_plus1) return ESP_OK;
    i2c_device_config_t dc = {.dev_addr_length = I2C_ADDR_BIT_LEN_7, .device_address = 0x34, .scl_speed_hz = 400000};
    return i2c_master_bus_add_device(s_bus, &dc, &s_axp);
}
bool board_is_plus1(void) { return s_plus1; }

esp_err_t board_power_init(void) {
    if (!s_plus1) return ESP_ERR_NOT_FOUND;
    uint8_t v;
    esp_err_t e = ESP_OK;
    e |= wr(0x28, 0xCC);                                 // LDO2 backlight / LDO3 LCD: 3.0 V
    e |= wr(0x82, 0xFF);                                 // all ADCs on
    e |= wr(0x33, 0xC0);                                 // 4.2 V, 100 mA charge current
    e |= rd(0x12, &v, 1); if (!e) e |= wr(0x12, v | 0x4D); // EXTEN, LDO2, LDO3, DCDC1
    e |= wr(0x36, 0x0C);                                 // 128 ms power on, 4 s hardware power off
    return e ? ESP_FAIL : ESP_OK;
}
esp_err_t board_power_read(nx_power_t *p) {
    uint8_t b[2], c[2], s[2];
    if (!s_plus1) return ESP_ERR_NOT_FOUND;
    if (rd(0x78, b, 2)) return ESP_FAIL;
    p->vbat = ((b[0] << 4) | (b[1] & 0x0F)) * 1.1f / 1000;
    if (rd(0x5A, b, 2)) return ESP_FAIL;
    p->vbus = ((b[0] << 4) | (b[1] & 0x0F)) * 1.7f / 1000;
    if (rd(0x7A, b, 2) || rd(0x7C, c, 2) || rd(0x00, s, 2)) return ESP_FAIL;
    p->ibat_ma = (((b[0] << 5) | (b[1] & 0x1F)) - ((c[0] << 5) | (c[1] & 0x1F))) * 0.5f;
    p->vbus_ok = s[0] & 0x20;
    p->charging = s[1] & 0x40;
    return ESP_OK;
}
esp_err_t board_backlight(bool on) {
    uint8_t v;
    if (!s_plus1 || rd(0x12, &v, 1)) return ESP_FAIL;
    return wr(0x12, on ? v | 0x04 : v & ~0x04);
}
void board_power_off(void) {
    uint8_t v;
    if (s_plus1 && !rd(0x32, &v, 1)) wr(0x32, v | 0x80);
    vTaskDelay(pdMS_TO_TICKS(500));
}
static bool lcd_done(esp_lcd_panel_io_handle_t io, esp_lcd_panel_io_event_data_t *d, void *ctx) {
    BaseType_t hp = pdFALSE; xSemaphoreGiveFromISR(s_lcd_done, &hp); return hp;
}
esp_err_t board_lcd_init(void) {
    s_lcd_done = xSemaphoreCreateBinary(); s_lcd = xSemaphoreCreateMutex();
    spi_bus_config_t bus = {.mosi_io_num = 15, .sclk_io_num = 13, .miso_io_num = -1, .quadwp_io_num = -1,
        .quadhd_io_num = -1, .max_transfer_sz = LCD_W * 2 * 8};
    ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO));
    esp_lcd_panel_io_handle_t io;
    esp_lcd_panel_io_spi_config_t ioc = {.cs_gpio_num = 5, .dc_gpio_num = 23, .pclk_hz = 27000000,
        .lcd_cmd_bits = 8, .lcd_param_bits = 8, .trans_queue_depth = 2, .on_color_trans_done = lcd_done};
    ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi(SPI2_HOST, &ioc, &io));
    esp_lcd_panel_dev_config_t pc = {.reset_gpio_num = 18, .rgb_ele_order = LCD_RGB_ELEMENT_ORDER_RGB, .bits_per_pixel = 16};
    ESP_ERROR_CHECK(esp_lcd_new_panel_st7789(io, &pc, &s_panel));
    esp_lcd_panel_reset(s_panel); esp_lcd_panel_init(s_panel);
    esp_lcd_panel_invert_color(s_panel, true);
    esp_lcd_panel_set_gap(s_panel, 52, 40);
    return esp_lcd_panel_disp_on_off(s_panel, true);
}
extern const uint8_t nx_font[][16];

static void rect(int y0, int y1, int x1, uint16_t c, uint16_t bg) {
    // One 8-line DMA strip instead of a 64.8 kB frame buffer.
    static uint16_t *buf;
    if (!s_panel) return;
    if (!buf) buf = heap_caps_malloc(LCD_W * 2 * 8, MALLOC_CAP_DMA);
    if (!buf) return;
    for (int i = 0; i < LCD_W * 8; i++) { uint16_t v = (i % LCD_W) < x1 ? c : bg; buf[i] = (v >> 8) | (v << 8); }
    for (int y = y0; y < y1; y += 8) {
        esp_lcd_panel_draw_bitmap(s_panel, 0, y, LCD_W, y + 8 > y1 ? y1 : y + 8, buf);
        xSemaphoreTake(s_lcd_done, pdMS_TO_TICKS(100));
    }
}
// One text row of 16 characters; UTF-8 umlauts are supported, the rest of the row is cleared.
void board_text(int row, const char *s, uint16_t fg, uint16_t bg) {
    static uint16_t *b; static const char UML[] = "\xa4\xb6\xbc\x84\x96\x9c\x9f";
    if (!s_panel) return;
    xSemaphoreTake(s_lcd, portMAX_DELAY);
    if (!b) b = heap_caps_malloc(LCD_W * 2 * 8, MALLOC_CAP_DMA);
    if (b) for (int half = 0; half < 2; half++) {
        const uint8_t *p = (const uint8_t *)s;
        for (int i = 0; i < LCD_W * 8; i++) b[i] = (bg >> 8) | (bg << 8);
        for (int x = 3; *p && x + 8 <= LCD_W; x += 8, p++) {
            int g = *p >= 32 && *p < 127 ? *p - 32 : '?' - 32;
            if (*p == 0xC3 && p[1]) { const char *u = strchr(UML, *++p); if (u) g = 95 + (u - UML); }
            for (int y = 0; y < 8; y++) for (int k = 0; k < 8; k++) if (nx_font[g][half * 8 + y] >> (7 - k) & 1) b[y * LCD_W + x + k] = (fg >> 8) | (fg << 8);
        }
        esp_lcd_panel_draw_bitmap(s_panel, 0, row * 16 + half * 8, LCD_W, row * 16 + half * 8 + 8, b);
        xSemaphoreTake(s_lcd_done, pdMS_TO_TICKS(100));
    }
    xSemaphoreGive(s_lcd);
}
void board_lcd_fill(uint16_t c) { if (!s_panel) return; xSemaphoreTake(s_lcd, portMAX_DELAY); rect(0, LCD_H, LCD_W, c, c); xSemaphoreGive(s_lcd); }
void board_buttons_init(void) {
    gpio_config_t g = {.pin_bit_mask = (1ULL << 37) | (1ULL << 39), .mode = GPIO_MODE_INPUT}; // input-only pins, external pull-ups
    gpio_config(&g);
}
bool board_btn_a(void) { return !gpio_get_level(37); }
bool board_btn_b(void) { return !gpio_get_level(39); }
