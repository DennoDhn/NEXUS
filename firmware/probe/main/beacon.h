#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
// Pure C parser for 802.11 beacon / probe response frames. No allocation, bounds-checked.
typedef struct {
    uint8_t bssid[6]; char ssid[33]; uint8_t ssid_len; bool hidden;
    uint8_t channel; uint16_t beacon_tu; uint32_t tsf_s;   // seconds counted by the access point itself
    uint16_t capability; char country[3];
    bool privacy, ht, vht, he, eht, rrm_k, btm_v, ft_r, wps, wpa1, rsn, pmf_capable, pmf_required;
    uint16_t width_mhz;
    uint32_t akm;            // bit n = RSN AKM suite type n (00-0F-AC:n)
    uint32_t pairwise;       // bit n = RSN cipher suite type n
    uint8_t group_cipher;
    uint8_t streams; bool owe_transition;    // spatial streams from the HT rates
    bool has_load; uint16_t load_stations; uint8_t load_util; // BSS Load IE, util 0..255
    char wps_manufacturer[33], wps_model[33], wps_device[33];
    uint16_t wps_category;   // WPS primary device type: 1 computer, 3 printer, 4 camera, 6 network, 7 display ...
    bool truncated;
} nx_ap_t;
bool beacon_parse(const uint8_t *f, size_t len, nx_ap_t *out); // frame without FCS
