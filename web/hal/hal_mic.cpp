// Browser: the page records through getUserMedia (the browser asks the user
// first), resampled to the requested rate, and hands the samples over with
// Module.leafMicRead. Until the user allows it, there are none, as from a mic
// that is still starting.
#include "hal_mic.h"

#include <algorithm>

#include <emscripten.h>

#include "sensor_math.h"

EM_JS(void, js_mic_start, (int rate), {
    if (Module.leafMicStart) Module.leafMicStart(rate);
});
EM_JS(void, js_mic_stop, (), {
    if (Module.leafMicStop) Module.leafMicStop();
});
EM_JS(int, js_mic_read, (int16_t* out, int max), {
    return Module.leafMicRead ? Module.leafMicRead(out, max) : 0;
});

namespace {
bool s_running = false;
hal::sensor::LevelWindow s_window;
}  // namespace

namespace hal::mic {

esp_err_t init() { return ESP_OK; }

esp_err_t start(int sample_rate)
{
    if (s_running) return ESP_OK;
    sample_rate = std::clamp(sample_rate, 8000, 24000);   // as on the device
    s_window.reset(sample_rate / 20);
    js_mic_start(sample_rate);
    s_running = true;
    return ESP_OK;
}

bool running() { return s_running; }

int read(int16_t* out, int max)
{
    if (!s_running || !out || max <= 0) return 0;
    return std::clamp(js_mic_read(out, max), 0, max);
}

// The same computation as on the device, from the same samples.
int level()
{
    if (!s_running) return 0;
    int16_t buf[256];
    for (int n; (n = read(buf, 256)) > 0;) s_window.push(buf, n);
    return s_window.level();
}

void stop()
{
    if (!s_running) return;
    js_mic_stop();
    s_running = false;
    s_window.clear();
}

}  // namespace hal::mic
