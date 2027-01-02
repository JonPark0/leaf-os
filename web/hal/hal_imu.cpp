// Browser: the page's Motion pane (or the phone's own motion) reports readings
// in the screen's axes with leaf_imu_set; read() returns the latest. Until the
// first report the device lies flat, face up, still.
#include "hal_imu.h"

#include <emscripten.h>

#include "sensor_math.h"

namespace {
bool s_used[3] = {};   // by hal::imu::User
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
    s_used[static_cast<int>(User::App)] = true;
    out = s_sample;
    return true;
}

bool readAccel(float& ax, float& ay, float& az, User who)
{
    s_used[static_cast<int>(who)] = true;
    ax = s_sample.ax;
    ay = s_sample.ay;
    az = s_sample.az;
    return true;
}

void release(User who) { s_used[static_cast<int>(who)] = false; }
bool inUse(User who) { return s_used[static_cast<int>(who)]; }

}  // namespace hal::imu
