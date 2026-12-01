/*
 * The RGB status LED. Red is an M5PM1 output (LED_EN_PP), green and blue are
 * M5IOE1 PYG8 / PYG9; each channel is on or off, so it shows eight colours.
 *
 * M5PM1 drives the red LED by itself (download mode flashes it). set() takes
 * it over and off() gives it back, so M5PM1 keeps its own use of red whenever
 * nobody has set a colour. See docs/design/peripherals.md.
 */
#pragma once

#include <cstdint>

#include <esp_err.h>

namespace hal::led {

esp_err_t init();                             // green / blue as outputs, off
void set(uint8_t r, uint8_t g, uint8_t b);    // a channel is on at >= 128
void off();                                   // all off; red back to M5PM1

}  // namespace hal::led
