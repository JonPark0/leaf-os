/*
 * The buzzer: a passive piezo on GPIO42 (BB_PWM), driven with a square wave.
 * Non-blocking: tone() returns at once and the tone stops on its own.
 */
#pragma once

#include <esp_err.h>

namespace hal::buzzer {

esp_err_t init();
void tone(int hz, int ms);   // replaces a tone already playing; hz <= 0 is silence
void stop();
bool busy();                 // a tone (or silence) from tone() is still running

}  // namespace hal::buzzer
