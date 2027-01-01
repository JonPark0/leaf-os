/*
 * When the screen follows how the device is held (the Auto orientation). Fed
 * with the accelerometer in the portrait screen's axes (hal::imu). It answers
 * with a new orientation once one edge has clearly been up for a whole second;
 * lying flat, held diagonally, upside down or shaken, the screen stays as it
 * is. Host-clean, covered by tests/test_orientation.cpp.
 */
#pragma once

#include <cstdint>

#include "orientation.h"

namespace core {

class AutoOrientation {
public:
    // The orientation the screen should have. `current` is the one it has.
    Orientation feed(float ax, float ay, float /*az*/, int64_t now_ms, Orientation current)
    {
        // The reaction to gravity points to the edge that is up. Two axes over
        // the limit at once is a shake.
        const bool right = ax > kUp, left = ax < -kUp, top = ay < -kUp, bottom = ay > kUp;
        Orientation held = current;
        if (right + left + top + bottom == 1) {
            if (right)     held = Orientation::Landscape;
            else if (left) held = Orientation::LandscapeFlipped;
            else if (top)  held = Orientation::Portrait;
        }
        if (held == current) { reset(); return current; }
        if (!waiting_ || held != next_) {
            waiting_ = true;
            next_ = held;
            since_ms_ = now_ms;
        }
        if (now_ms - since_ms_ < kHoldMs) return current;
        reset();
        return held;
    }

    void reset() { waiting_ = false; }

private:
    static constexpr float kUp = 0.7f * 9.80665f;
    static constexpr int64_t kHoldMs = 1000;

    bool waiting_ = false;                       // next_ has been held since since_ms_
    Orientation next_ = Orientation::Portrait;
    int64_t since_ms_ = 0;
};

}  // namespace core
