#pragma once
#include <stddef.h>
#include <stdint.h>
#define IR_MAX 1024
// Phone computes the timings; the stick only checks and plays them. Pure C part:
// payload = [carrier Hz u16][LEB128 microseconds ...], mark first. Returns the number of times or a negative error.
int ir_parse(const uint8_t *p, size_t n, uint32_t *hz, uint32_t *us, size_t cap);
// [Hz u16][n u16][n times: first frame incl. pause][times: repeated part incl. pause]. Returns all times, *first = n.
int ir_parse_hold(const uint8_t *p, size_t n, uint32_t *hz, uint32_t *us, size_t cap, size_t *first);
int ir_send(const uint32_t *us, size_t n, uint32_t carrier_hz);   // GPIO 9
