/*
 * The PDM microphone (LMD4737T261-AC02): CLK GPIO45, DATA GPIO46, powered from
 * M5IOE1 PYG12 with the M5PM1 boost on. Powered only between start() and
 * stop(). Mono, 16-bit.
 *
 * read() and level() both take samples from the same stream: a caller uses one
 * or the other (level() alone for a meter).
 */
#pragma once

#include <cstdint>

#include <esp_err.h>

namespace hal::mic {

esp_err_t start(int sample_rate = 16000);
bool running();
int  read(int16_t* out, int max);   // samples available now; never waits
int  level();                       // 0..1000: RMS of the last ~50 ms, x4 so speech sits mid-scale
void stop();

}  // namespace hal::mic
