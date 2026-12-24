// NEXUS Ident: runs from RAM only (esptool load-ram). It contains no flash driver and cannot change the flash.
// Output: one "IDENT,key=value,..." line, repeated, for tools/nexus_tool.py.
#include <stdint.h>
#include <stdio.h>
#include "driver/gpio.h"
#include "esp_rom_sys.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "soc/efuse_reg.h"

#define SDA 21
#define SCL 22
static void od(int pin, int level) { gpio_set_level(pin, level); esp_rom_delay_us(5); }
static void i2c_open(void) {
    gpio_config_t g = {.pin_bit_mask = 1ULL << SDA | 1ULL << SCL, .mode = GPIO_MODE_INPUT_OUTPUT_OD, .pull_up_en = 1};
    gpio_set_level(SDA, 1); gpio_set_level(SCL, 1); gpio_config(&g);
    for (int i = 0; i < 9; i++) { od(SCL, 0); od(SCL, 1); }     // release a slave that was interrupted mid-byte
}
static void start(void) { od(SDA, 1); od(SCL, 1); od(SDA, 0); od(SCL, 0); }
static void stop(void) { od(SDA, 0); od(SCL, 1); od(SDA, 1); }
static bool put(uint8_t v) {
    for (int i = 7; i >= 0; i--) { od(SDA, v >> i & 1); od(SCL, 1); od(SCL, 0); }
    od(SDA, 1); od(SCL, 1); bool ack = !gpio_get_level(SDA); od(SCL, 0); return ack;
}
static uint8_t get(void) {
    uint8_t v = 0; od(SDA, 1);
    for (int i = 0; i < 8; i++) { od(SCL, 1); v = v << 1 | gpio_get_level(SDA); od(SCL, 0); }
    od(SDA, 1); od(SCL, 1); od(SCL, 0); return v;               // NACK: single byte reads only
}
static bool present(uint8_t a) { start(); bool k = put(a << 1); stop(); return k; }
static int rd(uint8_t a, uint8_t r) {
    start(); bool k = put(a << 1) && put(r); start(); k = k && put(a << 1 | 1);
    int v = k ? get() : -1; stop(); return v;
}
static bool wr(uint8_t a, uint8_t r, uint8_t v) { start(); bool k = put(a << 1) && put(r) && put(v); stop(); return k; }

// Panel id (command 0x04) by bit-banging, same sequence as M5GFX board detection (MIT).
static uint32_t panel_id(int dc, int rst) {
    const int clk = 13, mosi = 15, cs = 5;
    gpio_config_t g = {.pin_bit_mask = 1ULL << clk | 1ULL << mosi | 1ULL << cs | 1ULL << dc | 1ULL << rst, .mode = GPIO_MODE_INPUT_OUTPUT};
    gpio_set_level(cs, 1); gpio_set_level(clk, 0); gpio_set_level(rst, 0); gpio_config(&g);
    vTaskDelay(pdMS_TO_TICKS(10)); gpio_set_level(rst, 1); vTaskDelay(pdMS_TO_TICKS(150));
#define CLK() do { esp_rom_delay_us(2); gpio_set_level(clk, 1); esp_rom_delay_us(2); gpio_set_level(clk, 0); } while (0)
    gpio_set_level(dc, 0); gpio_set_level(mosi, 0); for (int i = 0; i < 8; i++) CLK();
    gpio_set_level(cs, 0);
    for (int i = 7; i >= 0; i--) { gpio_set_level(mosi, 0x04 >> i & 1); CLK(); }
    gpio_set_level(dc, 1); gpio_set_direction(mosi, GPIO_MODE_INPUT); CLK();
    uint32_t v = 0;
    for (int i = 0; i < 32; i++) {                              // first byte received ends up in the low byte
        esp_rom_delay_us(2); if (gpio_get_level(mosi)) v |= 1u << (i ^ 7);
        CLK();
    }
    gpio_set_level(cs, 1);
    gpio_config_t in = {.pin_bit_mask = g.pin_bit_mask, .mode = GPIO_MODE_INPUT}; gpio_config(&in);
    return v;
}
void app_main(void) {
    uint32_t r3 = REG_READ(EFUSE_BLK0_RDATA3_REG);
    int pkg = (r3 >> 9 & 7) | (r3 >> 2 & 1) << 3;               // CHIP_VER_PKG, CHIP_VER_PKG_4BIT
    gpio_config_t btn = {.pin_bit_mask = 1ULL << 37 | 1ULL << 39 | 1ULL << 35, .mode = GPIO_MODE_INPUT}; gpio_config(&btn);
    if (pkg == 6) { gpio_set_direction(4, GPIO_MODE_OUTPUT); gpio_set_level(4, 1); }   // Plus2: keep supply on
    i2c_open();
    // A line stuck low acknowledges every address. The bus only counts if it idles high and an unused address stays silent.
    esp_rom_delay_us(50);
    bool bus = gpio_get_level(SDA) && gpio_get_level(SCL) && !present(0x0B) && !present(0x77);
    bool axp = bus && present(0x34), imu = bus && present(0x68), rtc = bus && present(0x51), codec = bus && present(0x18), pm1 = bus && present(0x6E);
    int axp_id = axp ? rd(0x34, 0x03) : -1, sw = axp ? rd(0x34, 0x12) : -1, who = imu ? rd(0x68, 0x75) : -1;
    bool lcd_power = true;
    if (axp && sw >= 0 && (sw & 0x0C) != 0x0C) {                 // display supply off: switch it on until the next power-off
        lcd_power = wr(0x34, 0x12, sw | 0x0C); vTaskDelay(pdMS_TO_TICKS(100));
    }
    uint32_t p1 = 0, p2 = 0;
    if (pkg == 6) p2 = panel_id(14, 12); else if (pkg == 5 && axp) p1 = panel_id(23, 18);
    for (;;) {
        printf("IDENT,v=1,pkg=%d,bus=%d,axp=%d,axp_id=%d,imu=%d,imu_who=%d,rtc=%d,codec=%d,pm1=%d,lcd_power=%d,panel_plus=%08lx,panel_plus2=%08lx,btn_a=%d,btn_b=%d\n",
               pkg, bus, axp, axp_id, imu, who, rtc, codec, pm1, lcd_power, (unsigned long)p1, (unsigned long)p2, gpio_get_level(37), gpio_get_level(39));
        fflush(stdout); vTaskDelay(pdMS_TO_TICKS(1000));
    }
}
