// Browser: the front-light is drawn by the page; the battery is a fixed,
// healthy reading so nothing warns about it.
#include "hal_power.h"

#include <algorithm>

#include "web_bridge.h"

namespace {
int s_per_mille = 0;
constexpr int kBatteryMv = 3990;   // about 77 %
}  // namespace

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

int batteryMilliVoltsRaw() { return kBatteryMv; }
int batteryMilliVolts() { return kBatteryMv; }

int batteryPercent()
{
    const int p = (kBatteryMv - 3300) * 100 / (4200 - 3300);   // same curve as the device
    return std::clamp(p, 0, 100);
}

void reboot() { web::reboot(); }

// Accepted, like on battery: the page keeps the power-off screen.
bool shutdown() { web::powerOff(); }

}  // namespace hal::power
