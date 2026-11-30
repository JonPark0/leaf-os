/*
 * Browser build: the ESP_LOGx macros used outside main/hal, printed to the
 * page's log panel (stdout) the way the device prints them on the serial port.
 */
#pragma once

#include <cstdio>

#define LEAF_WEB_LOG(letter, tag, fmt, ...) \
    std::printf(letter " (%s) " fmt "\n", tag, ##__VA_ARGS__)

#define ESP_LOGE(tag, fmt, ...) LEAF_WEB_LOG("E", tag, fmt, ##__VA_ARGS__)
#define ESP_LOGW(tag, fmt, ...) LEAF_WEB_LOG("W", tag, fmt, ##__VA_ARGS__)
#define ESP_LOGI(tag, fmt, ...) LEAF_WEB_LOG("I", tag, fmt, ##__VA_ARGS__)
#define ESP_LOGD(tag, fmt, ...) do { (void)(tag); } while (0)
#define ESP_LOGV(tag, fmt, ...) do { (void)(tag); } while (0)
