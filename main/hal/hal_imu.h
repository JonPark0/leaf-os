/*
 * The BMI270 accelerometer and gyroscope on the system I2C bus (0x68).
 *
 * Axes are the screen's, whatever way the chip is mounted: x to the right of
 * the screen, y down it, z out of it towards the viewer. The accelerometer
 * reads the reaction to gravity: flat and face up gives z = +9.81 m/s²,
 * upright in portrait gives y = -9.81 m/s².
 *
 * The gyroscope reads the turn as a vector by the right-hand rule, in the
 * same axes: gx > 0 while the top edge turns towards the viewer, gy > 0
 * while the right edge does, gz > 0 while the screen turns counter-clockwise
 * as the viewer sees it. (The axes, y down and z out, are drawn left-handed;
 * the rule is applied in real space, so both readings are plain vectors.)
 *
 * init() loads Bosch's configuration program (~8 KB over I2C) and leaves the
 * sensor suspended. It has three users, all on the input task: the app in front
 * (read(), both sensors), the system's Auto orientation and the ringing alarm
 * (readAccel(), the accelerometer alone). The first read of each wakes what it needs; the sensor
 * is suspended once all have let go with release().
 */
#pragma once

#include <esp_err.h>

namespace hal::imu {

struct Sample {
    float ax, ay, az;   // m/s²
    float gx, gy, gz;   // deg/s
};

esp_err_t init();       // idempotent; ESP_ERR_NOT_FOUND without a BMI270
bool ready();

enum class User { App, Auto, Alarm };
bool read(Sample& out);                            // User::App
bool readAccel(float& ax, float& ay, float& az, User who = User::Auto);
void release(User who);
bool inUse(User who);   // has read (or tried to) since its last release

}  // namespace hal::imu
