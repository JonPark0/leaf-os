#include "hal_led.h"

#include <esp_log.h>

#include "hal_i2c.h"

namespace hal::led {
namespace {
constexpr char TAG[] = "hal_led";
constexpr uint32_t kFreq = 100000;

// M5PM1: red is LED_EN_PP. PWR_CFG bit 4 turns it on; GPIO_DRV bit 5 = 0 puts
// the pin in push-pull so the firmware's level shows (M5Unified's
// LED_PaperMono_Class does the same).
constexpr uint8_t PM1_PWR_CFG  = 0x06;
constexpr uint8_t PM1_LED_EN   = 1u << 4;
constexpr uint8_t PM1_GPIO_DRV = 0x13;
constexpr uint8_t PM1_LED_OD   = 1u << 5;

// M5IOE1: pin index = PYGn - 1, registers *_L for 0..7 and *_H for 8..15.
constexpr uint8_t IOE_MODE_L = 0x03, IOE_MODE_H = 0x04;   // 1 = output
constexpr uint8_t IOE_OUT_L  = 0x05, IOE_OUT_H  = 0x06;
constexpr uint8_t IOE_DRV_L  = 0x13, IOE_DRV_H  = 0x14;   // 1 = open-drain
constexpr uint8_t G_BIT = 1u << 7;   // PYG8 = index 7, low bank
constexpr uint8_t B_BIT = 1u << 0;   // PYG9 = index 8, high bank

bool    s_owned = false;      // red taken from M5PM1
uint8_t s_pm1_cfg = 0;        // what we found, to give back
uint8_t s_pm1_drv = 0;

void writeGB(bool g, bool b)
{
    hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_OUT_L, G_BIT, g ? G_BIT : 0, kFreq);
    hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_OUT_H, B_BIT, b ? B_BIT : 0, kFreq);
}
}  // namespace

esp_err_t init()
{
    esp_err_t e = ESP_OK;
    e |= hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_DRV_L, G_BIT, 0, kFreq);     // push-pull
    e |= hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_DRV_H, B_BIT, 0, kFreq);
    e |= hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_OUT_L, G_BIT, 0, kFreq);     // off first
    e |= hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_OUT_H, B_BIT, 0, kFreq);
    e |= hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_MODE_L, 0, G_BIT, kFreq);    // outputs
    e |= hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_MODE_H, 0, B_BIT, kFreq);
    if (e != ESP_OK) ESP_LOGW(TAG, "green/blue setup failed");
    return e == ESP_OK ? ESP_OK : ESP_FAIL;
}

void set(uint8_t r, uint8_t g, uint8_t b)
{
    const uint8_t red = r >= 128 ? PM1_LED_EN : 0;
    if (!s_owned) {
        if (hal::i2c::readReg8(hal::i2c::kAddrPm1, PM1_PWR_CFG, &s_pm1_cfg, kFreq) != ESP_OK ||
            hal::i2c::readReg8(hal::i2c::kAddrPm1, PM1_GPIO_DRV, &s_pm1_drv, kFreq) != ESP_OK) {
            ESP_LOGW(TAG, "M5PM1 read failed; red left alone");
        } else {
            // The level first, then push-pull: boot leaves LED_EN set, and
            // the other order would flash red on the way in.
            hal::i2c::rmw8(hal::i2c::kAddrPm1, PM1_PWR_CFG, PM1_LED_EN, red, kFreq);
            hal::i2c::rmw8(hal::i2c::kAddrPm1, PM1_GPIO_DRV, PM1_LED_OD, 0, kFreq);
            s_owned = true;
        }
    } else {
        hal::i2c::rmw8(hal::i2c::kAddrPm1, PM1_PWR_CFG, PM1_LED_EN, red, kFreq);
    }
    writeGB(g >= 128, b >= 128);
}

void off()
{
    writeGB(false, false);
    if (!s_owned) return;
    // Give red back exactly as it was: the drive mode first, so restoring
    // LED_EN cannot light it while the pin is still push-pull.
    hal::i2c::rmw8(hal::i2c::kAddrPm1, PM1_PWR_CFG, PM1_LED_EN, 0, kFreq);
    hal::i2c::rmw8(hal::i2c::kAddrPm1, PM1_GPIO_DRV, PM1_LED_OD, s_pm1_drv & PM1_LED_OD, kFreq);
    hal::i2c::rmw8(hal::i2c::kAddrPm1, PM1_PWR_CFG, PM1_LED_EN, s_pm1_cfg & PM1_LED_EN, kFreq);
    s_owned = false;
}

}  // namespace hal::led
