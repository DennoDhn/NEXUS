// Fallback without any app: the stick serves the interface at http://192.168.4.1 inside its own WPA2 network.
#include <string.h>
#include <unistd.h>
#include "esp_http_server.h"
#include "nx.h"
#include "sdkconfig.h"
extern const uint8_t page_start[] asm("_binary_stick_html_gz_start"), page_end[] asm("_binary_stick_html_gz_end");
httpd_handle_t nx_httpd; static httpd_handle_t s_h; static volatile int s_fd = -1;
static int send(const uint8_t *p, size_t n) {
    httpd_ws_frame_t f = {.type = HTTPD_WS_TYPE_BINARY, .payload = (uint8_t *)p, .len = n, .final = true};
    int fd = s_fd;
    if (fd < 0 || httpd_ws_get_fd_info(s_h, fd) != HTTPD_WS_CLIENT_WEBSOCKET) return TX_GONE;
    return httpd_ws_send_frame_async(s_h, fd, &f) ? TX_GONE : TX_OK;
}
static esp_err_t page(httpd_req_t *r) {
    httpd_resp_set_type(r, "text/html; charset=utf-8"); httpd_resp_set_hdr(r, "Content-Encoding", "gzip"); httpd_resp_set_hdr(r, "Cache-Control", "no-cache"); httpd_resp_set_hdr(r, "X-Frame-Options", "DENY");
    return httpd_resp_send(r, (const char *)page_start, page_end - page_start);
}
static esp_err_t session(httpd_req_t *r) { char b[320]; nx_session(b, sizeof b); httpd_resp_set_hdr(r, "Cache-Control", "no-store"); return httpd_resp_sendstr(r, b); }
static esp_err_t ws_check(httpd_req_t *r) {
#if !CONFIG_NX_EMU_NET
    char o[40] = "";                                             // only our own page may open the socket
    httpd_req_get_hdr_value_str(r, "Origin", o, sizeof o);
    if (strcmp(o, "http://192.168.4.1")) return ESP_FAIL;
#endif
    return ESP_OK;
}
static void drop(void) { int fd = s_fd; s_fd = -1; nx_link(NULL); if (fd >= 0) httpd_sess_trigger_close(s_h, fd); }
static void closed(httpd_handle_t h, int fd) { if (fd == s_fd) { s_fd = -1; nx_link(NULL); } close(fd); }
static esp_err_t ws_open(httpd_req_t *r) { s_fd = httpd_req_to_sockfd(r); nx_link(drop); nx_transport(send, 1024); return ESP_OK; }
static esp_err_t ws(httpd_req_t *r) {
    static uint8_t b[1024]; httpd_ws_frame_t f = {.payload = b};
    if (httpd_ws_recv_frame(r, &f, 0) || f.len > sizeof b || httpd_ws_recv_frame(r, &f, sizeof b)) return ESP_FAIL;
    if (f.type == HTTPD_WS_TYPE_BINARY && httpd_req_to_sockfd(r) == s_fd) nx_rx(b, f.len);
    return ESP_OK;
}
void web_up(void) {
    httpd_config_t c = HTTPD_DEFAULT_CONFIG(); c.max_open_sockets = 6; c.lru_purge_enable = true; c.stack_size = 5120; c.send_wait_timeout = 3; c.close_fn = closed;
    ESP_ERROR_CHECK(httpd_start(&s_h, &c)); nx_httpd = s_h;
    httpd_register_uri_handler(s_h, &(httpd_uri_t){.uri = "/", .method = HTTP_GET, .handler = page});
    httpd_register_uri_handler(s_h, &(httpd_uri_t){.uri = "/session", .method = HTTP_GET, .handler = session});
    httpd_register_uri_handler(s_h, &(httpd_uri_t){.uri = "/ws", .method = HTTP_GET, .handler = ws, .is_websocket = true, .ws_pre_handshake_cb = ws_check, .ws_post_handshake_cb = ws_open});
}
