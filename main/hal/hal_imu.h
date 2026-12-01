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
 * sensor suspended; the first read() wakes it, sleep() suspends it again.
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
bool read(Sample& out);
void sleep();

}  // namespace hal::imu
