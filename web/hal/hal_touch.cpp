// Browser: the page reports the pointer in panel pixels. Like the FT6336G
// driver, coordinates are clamped to the controller's active area and the last
// point is left in place on release (the kernel reports Up there).
#include "hal_touch.h"

#include <algorithm>

#include <emscripten.h>

namespace {
bool s_down = false;
hal::touch::Point s_pt;
}  // namespace

extern "C" EMSCRIPTEN_KEEPALIVE void leaf_touch(int x, int y, int down)
{
    s_pt.x = static_cast<uint16_t>(std::clamp(x, 5, 475));
    s_pt.y = static_cast<uint16_t>(std::clamp(y, 5, 795));
    s_down = down != 0;
}

namespace hal::touch {

esp_err_t init() { return ESP_OK; }
bool ready() { return true; }

int read(Point* out, int max)
{
    if (!s_down || max < 1) return 0;
    out[0] = s_pt;
    return 1;
}

}  // namespace hal::touch
