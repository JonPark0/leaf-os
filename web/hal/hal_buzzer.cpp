// Browser: the page plays the tone (Module.leafTone, a square wave through Web
// Audio, when its Sound switch is on). busy() keeps the device's timing either
// way.
#include "hal_buzzer.h"

#include <emscripten.h>

#include "hal_sys.h"

EM_JS(void, js_tone, (int hz, int ms), {
    if (Module.leafTone) Module.leafTone(hz, ms);
});
EM_JS(void, js_tone_stop, (), {
    if (Module.leafToneStop) Module.leafToneStop();
});

namespace {
int64_t s_until_us = 0;
}  // namespace

namespace hal::buzzer {

esp_err_t init() { return ESP_OK; }

void tone(int hz, int ms)
{
    if (ms < 1) ms = 1;
    if (hz > 0) js_tone(hz, ms); else js_tone_stop();
    s_until_us = hal::sys::nowUs() + static_cast<int64_t>(ms) * 1000;
}

void stop()
{
    js_tone_stop();
    s_until_us = 0;
}

bool busy() { return hal::sys::nowUs() < s_until_us; }

}  // namespace hal::buzzer
