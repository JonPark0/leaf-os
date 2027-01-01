#include <cmath>
#include <cstdint>
#include <vector>

#include "check.h"
#include "sensor_math.h"

using namespace hal::sensor;

namespace {

constexpr double kPi = 3.14159265358979323846;

std::vector<int16_t> sine(double amplitude, int n, int16_t offset = 0)
{
    std::vector<int16_t> s(n);
    for (int i = 0; i < n; ++i)
        s[i] = static_cast<int16_t>(offset + std::lround(amplitude * std::sin(i * 2 * kPi / 32)));
    return s;
}

// A sine of peak `amp` has RMS amp / sqrt(2).
int levelOfDb(double dbfs)
{
    const double rms = 32768.0 * std::pow(10.0, dbfs / 20.0);
    auto s = sine(rms * std::sqrt(2.0), 3200);
    return micLevel(s.data(), static_cast<int>(s.size()));
}

bool near(float a, float b, float eps = 1e-3f) { return std::fabs(a - b) <= eps; }

void le16(uint8_t* p, int16_t v)
{
    p[0] = static_cast<uint8_t>(v & 0xFF);
    p[1] = static_cast<uint8_t>((v >> 8) & 0xFF);
}

}  // namespace

TEST(mic_level_silence_and_empty_are_zero)
{
    std::vector<int16_t> zero(800, 0);
    EXPECT_EQ(micLevel(zero.data(), 800), 0);
    EXPECT_EQ(micLevel(nullptr, 10), 0);
    EXPECT_EQ(micLevel(zero.data(), 0), 0);
}

TEST(mic_level_ignores_dc_offset)
{
    std::vector<int16_t> dc(800, 1200);
    EXPECT_EQ(micLevel(dc.data(), 800), 0);
    auto a = sine(300, 800);
    auto b = sine(300, 800, -2000);
    EXPECT_EQ(micLevel(a.data(), 800), micLevel(b.data(), 800));
}

TEST(mic_level_follows_the_db_scale)
{
    EXPECT_EQ(levelOfDb(-80), 0);
    EXPECT_TRUE(std::abs(levelOfDb(-70) - 0) <= 2);
    EXPECT_TRUE(std::abs(levelOfDb(-40) - 500) <= 2);
    EXPECT_TRUE(std::abs(levelOfDb(-10) - 1000) <= 2);
    EXPECT_EQ(levelOfDb(-3), 1000);
    EXPECT_TRUE(levelOfDb(-50) < levelOfDb(-45));
}

TEST(level_window_keeps_the_newest_samples)
{
    LevelWindow w;
    EXPECT_EQ(w.level(), 0);   // never reset: nothing to measure
    w.reset(100);
    auto loud = sine(8000, 100);
    w.push(loud.data(), 100);
    const int high = w.level();
    EXPECT_TRUE(high > 700);
    std::vector<int16_t> quiet(100, 0);
    w.push(quiet.data(), 60);
    EXPECT_TRUE(w.level() < high);   // 40 loud samples left
    w.push(quiet.data(), 40);
    EXPECT_EQ(w.level(), 0);         // all quiet now
    w.clear();
    w.push(loud.data(), 100);        // cleared: pushes are dropped
    EXPECT_EQ(w.level(), 0);
}

TEST(bmi270_decode_scales_to_si_units)
{
    uint8_t raw[12] = {};
    le16(raw + 4, 4096);      // acc z: 4096 LSB = 1 g at ±8 g
    le16(raw + 0, -4096);     // acc x: -1 g
    le16(raw + 6, 16384);     // gyr x: half of ±2000 deg/s
    le16(raw + 10, -32768);   // gyr z: full scale
    const AxisMap straight = {{0, 1, 2}, {1, 1, 1}};
    float v[6];
    decodeBmi270(raw, straight, v);
    EXPECT_TRUE(near(v[0], -kGravity));
    EXPECT_TRUE(near(v[1], 0));
    EXPECT_TRUE(near(v[2], kGravity));
    EXPECT_TRUE(near(v[3], 1000.0f));
    EXPECT_TRUE(near(v[4], 0));
    EXPECT_TRUE(near(v[5], -2000.0f));
}

TEST(bmi270_axis_map_moves_and_flips_axes)
{
    // A chip turned a quarter: screen x = chip y, screen y = -chip x.
    const AxisMap turned = {{1, 0, 2}, {1, -1, 1}};
    uint8_t raw[12] = {};
    le16(raw + 0, 4096);   // chip acc x = 1 g
    le16(raw + 2, 2048);   // chip acc y = 0.5 g
    le16(raw + 6, 100);    // chip gyr x
    float v[6];
    decodeBmi270(raw, turned, v);
    EXPECT_TRUE(near(v[0], 0.5f * kGravity));
    EXPECT_TRUE(near(v[1], -kGravity));
    EXPECT_TRUE(near(v[2], 0));
    EXPECT_TRUE(near(v[4], -100 * kGyroScale));
}

TEST(bmi270_mount_reads_up_as_plus_z_when_face_up)
{
    // On the PaperMono-Lite the chip's z points into the screen: face up on a
    // table it reads -1 g.
    uint8_t raw[12] = {};
    le16(raw + 4, -4096);
    float v[6];
    decodeBmi270(raw, kBmi270Mount, v);
    EXPECT_TRUE(near(v[2], kGravity));
}

TEST(bmi270_mount_reads_up_as_minus_y_when_upright)
{
    // Upright in portrait the chip reads -1 g on its x (seen on a device).
    uint8_t raw[12] = {};
    le16(raw + 0, -4096);
    float v[6];
    decodeBmi270(raw, kBmi270Mount, v);
    EXPECT_TRUE(near(v[0], 0));
    EXPECT_TRUE(near(v[1], -kGravity));
    EXPECT_TRUE(near(v[2], 0));
}

TEST(bmi270_mount_is_a_mirror_image)
{
    // The chip's axes are right-handed and the screen's (y down, z out) are
    // left-handed, so any real mounting has determinant -1.
    const AxisMap& m = kBmi270Mount;
    const int a = m.from[0], b = m.from[1], c = m.from[2];
    const int order = (b - a) * (c - a) * (c - b) / 2;   // +1 even, -1 odd, 0 if repeated
    EXPECT_EQ(order * m.sign[0] * m.sign[1] * m.sign[2], -1);
}
