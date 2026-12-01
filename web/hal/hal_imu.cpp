// Browser: the page's Motion pane (or the phone's own motion) reports readings
// in the screen's axes with leaf_imu_set; read() returns the latest. Until the
// first report the device lies flat, face up, still.
#include "hal_imu.h"

#include <emscripten.h>

#include "sensor_math.h"

namespace {
hal::imu::Sample s_sample = {0.0f, 0.0f, hal::sensor::kGravity, 0.0f, 0.0f, 0.0f};
}  // namespace

extern "C" EMSCRIPTEN_KEEPALIVE void leaf_imu_set(float ax, float ay, float az,
                                                  float gx, float gy, float gz)
{
    s_sample = {ax, ay, az, gx, gy, gz};
}

namespace hal::imu {

esp_err_t init() { return ESP_OK; }
bool ready() { return true; }

bool read(Sample& out)
{
    out = s_sample;
    return true;
}

void sleep() {}

}  // namespace hal::imu
