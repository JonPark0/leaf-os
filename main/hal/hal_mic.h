/*
 * The PDM microphone (LMD4737T261-AC02): CLK GPIO45, DATA GPIO46, powered from
 * M5IOE1 PYG12 with the M5PM1 boost on. Powered only between start() and
 * stop(). Mono, 16-bit.
 *
 * read() and level() both take samples from the same stream: a caller uses one
 * or the other (level() alone for a meter).
 *
 * The sample rate is 8 to 24 kHz: the PDM clock is 128 times it, and the mic
 * takes up to about 3 MHz. While running, start() changes nothing.
 */
#pragma once

#include <cstdint>

#include <esp_err.h>

namespace hal::mic {

esp_err_t init();                   // at boot: the mic's supply off
esp_err_t start(int sample_rate = 16000);
bool running();
int  read(int16_t* out, int max);   // samples available now; never waits
int  level();                       // 0..1000: the last ~50 ms, -70..-10 dBFS (sensor_math.h)
void stop();

}  // namespace hal::mic
