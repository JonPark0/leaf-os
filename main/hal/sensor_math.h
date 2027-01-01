/*
 * The arithmetic behind hal::mic and hal::imu, free of ESP-IDF so the host
 * tests check it (tests/test_sensor.cpp) and the browser build shares it.
 */
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

namespace hal::sensor {

// --- microphone ----------------------------------------------------------------

// A meter's scale: -70 dBFS (a quiet room on the PDM mic) is 0, -10 dBFS is
// 1000. The PDM mic's output is low (M5Unified multiplies it by 16), so speech
// a little away from the device lands in the middle.
inline constexpr double kLevelFloorDb = -70.0;
inline constexpr double kLevelTopDb   = -10.0;

// Loudness of `n` samples, 0..1000: their RMS with the mean taken out (the PDM
// filter leaves a DC offset), on the scale above.
inline int micLevel(const int16_t* s, int n)
{
    if (!s || n <= 0) return 0;
    double sum = 0;
    for (int i = 0; i < n; ++i) sum += s[i];
    const double mean = sum / n;
    double sq = 0;
    for (int i = 0; i < n; ++i) {
        const double d = s[i] - mean;
        sq += d * d;
    }
    const double rms = std::sqrt(sq / n);
    if (rms < 1.0) return 0;
    const double db = 20.0 * std::log10(rms / 32768.0);
    const long v = std::lround((db - kLevelFloorDb) * 1000.0 / (kLevelTopDb - kLevelFloorDb));
    return static_cast<int>(std::clamp(v, 0L, 1000L));
}

// The newest `len` samples, for a meter. Their order inside does not change an
// RMS, so it is a plain ring.
class LevelWindow {
public:
    void reset(int len)
    {
        buf_.assign(static_cast<size_t>(std::max(len, 1)), 0);
        pos_ = fill_ = 0;
    }
    void clear()
    {
        buf_ = {};
        pos_ = fill_ = 0;
    }
    void push(const int16_t* s, int n)
    {
        if (buf_.empty()) return;
        const int len = static_cast<int>(buf_.size());
        for (int i = 0; i < n; ++i) {
            buf_[pos_] = s[i];
            pos_ = (pos_ + 1) % len;
        }
        fill_ = std::min(fill_ + n, len);
    }
    int level() const { return micLevel(buf_.data(), fill_); }

private:
    std::vector<int16_t> buf_;
    int pos_ = 0;
    int fill_ = 0;
};

// --- IMU -----------------------------------------------------------------------

inline constexpr float kGravity    = 9.80665f;
inline constexpr float kAccelScale = 8.0f * kGravity / 32768.0f;   // ACC_RANGE ±8 g
inline constexpr float kGyroScale  = 2000.0f / 32768.0f;           // GYR_RANGE ±2000 deg/s

// Where each screen axis (x right, y down, z out of the screen) comes from:
// the chip's axis and its sign. The same map serves both sensors: each
// reading is a vector in real space (the gyroscope's by the right-hand rule,
// as the chip reports it in its own right-handed frame), so moving it to the
// screen's axes only picks and signs components, even where the map is a
// mirror image.
struct AxisMap {
    int8_t from[3];
    int8_t sign[3];
};
// The BMI270 as mounted on the PaperMono-Lite. Its z points into the screen:
// face up on a table, the chip reads z = -9.8 (seen on a device). x and y are
// not checked yet: the chip may also be turned by quarter turns in the
// screen's plane (the test page shows it: upright in portrait is y = -9.8, and
// lowering the right edge makes x negative).
inline constexpr AxisMap kBmi270Mount = {{0, 1, 2}, {1, 1, -1}};

inline void toScreen(const AxisMap& m, const float chip[3], float out[3])
{
    for (int i = 0; i < 3; ++i) out[i] = chip[m.from[i]] * m.sign[i];
}

// The 12 bytes from BMI270 DATA_8 (0x0C): accelerometer x, y, z then
// gyroscope x, y, z, each little-endian. Out: ax, ay, az in m/s² and gx, gy,
// gz in deg/s, in screen axes.
inline void decodeBmi270(const uint8_t raw[12], const AxisMap& m, float out[6])
{
    float acc[3], gyr[3];
    for (int i = 0; i < 3; ++i) {
        const auto a = static_cast<int16_t>(raw[2 * i] | (raw[2 * i + 1] << 8));
        const auto g = static_cast<int16_t>(raw[6 + 2 * i] | (raw[6 + 2 * i + 1] << 8));
        acc[i] = a * kAccelScale;
        gyr[i] = g * kGyroScale;
    }
    toScreen(m, acc, out);
    toScreen(m, gyr, out + 3);
}

}  // namespace hal::sensor
