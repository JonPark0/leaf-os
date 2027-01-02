#include "hal_imu.h"

#include <esp_log.h>
#include <esp_rom_sys.h>

#include "bmi270_config.h"
#include "hal_i2c.h"
#include "hal_sys.h"
#include "sensor_math.h"

namespace hal::imu {
namespace {
constexpr char TAG[] = "hal_imu";
constexpr uint8_t  kAddr = hal::i2c::kAddrImu;
constexpr uint32_t kFreq = 400000;

// BMI270 registers (datasheet rev 1.6, section 5).
constexpr uint8_t REG_CHIP_ID         = 0x00;
constexpr uint8_t CHIP_ID             = 0x24;
constexpr uint8_t REG_DATA_8          = 0x0C;   // acc x, y, z then gyr x, y, z
constexpr uint8_t REG_INTERNAL_STATUS = 0x21;
constexpr uint8_t REG_ACC_RANGE       = 0x41;
constexpr uint8_t REG_GYR_RANGE       = 0x43;
constexpr uint8_t REG_INIT_CTRL       = 0x59;
constexpr uint8_t REG_INIT_ADDR_0     = 0x5B;
constexpr uint8_t REG_INIT_ADDR_1     = 0x5C;
constexpr uint8_t REG_INIT_DATA       = 0x5E;
constexpr uint8_t REG_PWR_CONF        = 0x7C;
constexpr uint8_t REG_PWR_CTRL        = 0x7D;
constexpr uint8_t REG_CMD             = 0x7E;

constexpr uint8_t CMD_SOFTRESET  = 0xB6;
constexpr uint8_t PWR_CONF_SAVE  = 0x03;   // adv_power_save | fifo_self_wakeup (reset value)
constexpr uint8_t PWR_CTRL_ALL   = 0x0E;   // acc_en | gyr_en | temp_en
constexpr uint8_t PWR_CTRL_ACC   = 0x04;   // acc_en
constexpr uint8_t ACC_RANGE_8G   = 0x02;
constexpr uint8_t GYR_RANGE_2000 = 0x00;
constexpr int     kChunk         = 64;     // bytes of the config per I2C write (even)

esp_err_t s_result = ESP_ERR_INVALID_STATE;   // until init() has run
uint8_t s_power = 0;            // PWR_CTRL as it is now; 0: suspended
bool s_used[3] = {};            // by User

esp_err_t wr(uint8_t reg, uint8_t v) { return hal::i2c::writeReg8(kAddr, reg, v, kFreq); }

esp_err_t loadConfig()
{
    using hal::imu::detail::kBmi270Config;
    esp_err_t e = wr(REG_INIT_CTRL, 0x00);
    for (size_t i = 0; e == ESP_OK && i < sizeof(kBmi270Config); i += kChunk) {
        // INIT_ADDR counts 16-bit words: bits 3..0 in ADDR_0, 11..4 in ADDR_1.
        const size_t word = i / 2;
        e |= wr(REG_INIT_ADDR_0, word & 0x0F);
        e |= wr(REG_INIT_ADDR_1, static_cast<uint8_t>(word >> 4));
        e |= hal::i2c::writeRegN(kAddr, REG_INIT_DATA, kBmi270Config + i, kChunk, kFreq);
    }
    if (e != ESP_OK) return e;
    e = wr(REG_INIT_CTRL, 0x01);
    if (e != ESP_OK) return e;
    // The datasheet asks for at least 20 ms before the status is read.
    for (int tries = 0; tries < 10; ++tries) {
        hal::sys::delayMs(20);
        uint8_t st = 0;
        if (hal::i2c::readReg8(kAddr, REG_INTERNAL_STATUS, &st, kFreq) == ESP_OK && (st & 0x0F) == 0x01)
            return ESP_OK;
    }
    return ESP_ERR_TIMEOUT;
}

void suspend()
{
    wr(REG_PWR_CTRL, 0x00);
    wr(REG_PWR_CONF, PWR_CONF_SAVE);
    s_power = 0;
}

// Turn on what the users need, or suspend it.
void applyPower()
{
    const uint8_t want = s_used[static_cast<int>(User::App)]  ? PWR_CTRL_ALL
                       : s_used[static_cast<int>(User::Auto)] || s_used[static_cast<int>(User::Alarm)]
                             ? PWR_CTRL_ACC : 0;
    if (want == s_power) return;
    if (want == 0) { suspend(); return; }
    if (s_power == 0) {
        // Out of advanced power save first; it needs 450 us before the next write.
        wr(REG_PWR_CONF, 0x00);
        esp_rom_delay_us(450);
    }
    wr(REG_PWR_CTRL, want);
    if (want == PWR_CTRL_ALL) hal::sys::delayMs(50);   // the gyroscope's start-up time (45 ms)
    else if (s_power == 0) hal::sys::delayMs(20);      // the accelerometer's first samples
    s_power = want;
}

bool readAs(User who, Sample& out)
{
    s_used[static_cast<int>(who)] = true;
    if (s_result == ESP_ERR_INVALID_STATE) init();
    if (s_result != ESP_OK) return false;
    applyPower();
    uint8_t raw[12];
    if (hal::i2c::readRegN(kAddr, REG_DATA_8, raw, sizeof(raw), kFreq) != ESP_OK) return false;
    float v[6];
    hal::sensor::decodeBmi270(raw, hal::sensor::kBmi270Mount, v);
    out = {v[0], v[1], v[2], v[3], v[4], v[5]};
    return true;
}
}  // namespace

esp_err_t init()
{
    if (s_result != ESP_ERR_INVALID_STATE) return s_result;
    uint8_t id = 0;
    if (hal::i2c::readReg8(kAddr, REG_CHIP_ID, &id, kFreq) != ESP_OK || id != CHIP_ID) {
        ESP_LOGW(TAG, "no BMI270 (id 0x%02x)", id);
        return s_result = ESP_ERR_NOT_FOUND;
    }
    // Busy-waits: a 1 ms tick delay can end at once, and the chip ignores
    // writes inside these windows.
    esp_err_t e = wr(REG_CMD, CMD_SOFTRESET);
    esp_rom_delay_us(2000);
    e |= wr(REG_PWR_CONF, 0x00);   // no power saving while the config loads
    esp_rom_delay_us(450);
    if (e == ESP_OK) e = loadConfig();
    if (e == ESP_OK) {
        e |= wr(REG_ACC_RANGE, ACC_RANGE_8G);
        e |= wr(REG_GYR_RANGE, GYR_RANGE_2000);
    }
    if (e != ESP_OK) {
        ESP_LOGW(TAG, "init failed: %s", esp_err_to_name(e));
        return s_result = ESP_FAIL;
    }
    suspend();
    ESP_LOGI(TAG, "BMI270 ready");
    return s_result = ESP_OK;
}

bool ready() { return s_result == ESP_OK; }

bool read(Sample& out) { return readAs(User::App, out); }

bool readAccel(float& ax, float& ay, float& az, User who)
{
    Sample s;
    if (!readAs(who, s)) return false;
    ax = s.ax;
    ay = s.ay;
    az = s.az;
    return true;
}

void release(User who)
{
    s_used[static_cast<int>(who)] = false;
    if (s_result == ESP_OK) applyPower();
}

bool inUse(User who) { return s_used[static_cast<int>(who)]; }

}  // namespace hal::imu
