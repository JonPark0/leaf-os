// Browser: the front-light is drawn by the page; the battery voltage is set
// by the page (leaf_battery_set), 3.99 V until it says otherwise.
#include "hal_power.h"

#include <algorithm>

#include <emscripten.h>

#include "web_bridge.h"

namespace {
int s_per_mille = 0;
int s_battery_mv = 3990;   // about 77 %
}  // namespace

// The page's Battery control. Clamped to what an M5PM1 could read from one cell.
extern "C" EMSCRIPTEN_KEEPALIVE void leaf_battery_set(int mv)
{
    s_battery_mv = std::clamp(mv, 3000, 4400);
}

namespace hal::power {

esp_err_t init() { return ESP_OK; }

void setBrightness(int per_mille)
{
    s_per_mille = std::clamp(per_mille, 0, 1000);
    web::setFrontLight(s_per_mille);
}
int brightness() { return s_per_mille; }

void setBrightnessPercent(int pct) { setBrightness(std::clamp(pct, 0, 100) * 10); }
int  brightnessPercent() { return (s_per_mille + 5) / 10; }

int batteryMilliVoltsRaw() { return s_battery_mv; }
int batteryMilliVolts() { return s_battery_mv; }

int batteryPercent()
{
    const int p = (s_battery_mv - 3300) * 100 / (4200 - 3300);   // same curve as the device
    return std::clamp(p, 0, 100);
}

void reboot() { web::reboot(); }

// Accepted, like on battery: the page keeps the power-off screen.
bool shutdown() { web::powerOff(); }

}  // namespace hal::power
