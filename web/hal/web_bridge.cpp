#include "web_bridge.h"

#include <emscripten.h>

EM_JS(void, js_present, (const uint8_t* rgba, int x, int y, int w, int h, int kind), {
    if (Module.leafPresent) Module.leafPresent(rgba, x, y, w, h, kind);
});
EM_JS(void, js_front_light, (int per_mille), {
    if (Module.leafBrightness) Module.leafBrightness(per_mille);
});
EM_JS(void, js_power_off, (), {
    if (Module.leafPowerOff) Module.leafPowerOff();
});
EM_JS(void, js_reboot, (), {
    if (Module.leafReboot) Module.leafReboot(); else location.reload();
});

namespace web {

void present(const uint8_t* rgba, int x, int y, int w, int h, int kind)
{
    js_present(rgba, x, y, w, h, kind);
}

void setFrontLight(int per_mille) { js_front_light(per_mille); }

void park()
{
    for (;;) emscripten_sleep(1000);
}

void powerOff()
{
    js_power_off();
    park();
}

void reboot()
{
    js_reboot();
    park();
}

}  // namespace web
