// Browser: the page draws the LED (Module.leafLed, each channel 0 or 1).
#include "hal_led.h"

#include <emscripten.h>

EM_JS(void, js_led, (int r, int g, int b), {
    if (Module.leafLed) Module.leafLed(r, g, b);
});

namespace hal::led {

esp_err_t init()
{
    js_led(0, 0, 0);
    return ESP_OK;
}

void set(uint8_t r, uint8_t g, uint8_t b) { js_led(r >= 128, g >= 128, b >= 128); }

void off() { js_led(0, 0, 0); }

}  // namespace hal::led
