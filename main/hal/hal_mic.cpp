#include "hal_mic.h"

#include <algorithm>

#include <driver/i2s_pdm.h>
#include <esp_log.h>

#include "hal_i2c.h"
#include "hal_sys.h"
#include "sensor_math.h"

namespace hal::mic {
namespace {
constexpr char TAG[] = "hal_mic";
constexpr gpio_num_t kClk = GPIO_NUM_45;
constexpr gpio_num_t kDin = GPIO_NUM_46;
constexpr uint32_t kFreq = 100000;

// The mic's supply: M5PM1 boost on (the factory firmware does this first),
// then M5IOE1 PYG12 (pin index 11, bit 3 of the high bank) high.
constexpr uint8_t PM1_PWR_CFG = 0x06;
constexpr uint8_t PM1_BOOST   = 1u << 3;
constexpr uint8_t IOE_MODE_H  = 0x04;
constexpr uint8_t IOE_OUT_H   = 0x06;
constexpr uint8_t IOE_DRV_H   = 0x14;
constexpr uint8_t PWR_BIT     = 1u << 3;

i2s_chan_handle_t s_rx = nullptr;
bool s_boost_was_on = false;

hal::sensor::LevelWindow s_window;   // the last ~50 ms, for level()

void powerOn()
{
    uint8_t cfg = 0;
    // Unread counts as on: then stop() leaves the boost as it found it.
    s_boost_was_on = hal::i2c::readReg8(hal::i2c::kAddrPm1, PM1_PWR_CFG, &cfg, kFreq) != ESP_OK ||
                     (cfg & PM1_BOOST);
    if (!s_boost_was_on)
        hal::i2c::rmw8(hal::i2c::kAddrPm1, PM1_PWR_CFG, 0, PM1_BOOST, kFreq);
    hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_DRV_H, PWR_BIT, 0, kFreq);     // push-pull
    hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_OUT_H, 0, PWR_BIT, kFreq);
    hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_MODE_H, 0, PWR_BIT, kFreq);    // output
}

void powerOff()
{
    hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_OUT_H, PWR_BIT, 0, kFreq);
    if (!s_boost_was_on)
        hal::i2c::rmw8(hal::i2c::kAddrPm1, PM1_PWR_CFG, PM1_BOOST, 0, kFreq);
}

void closeChannel()
{
    if (!s_rx) return;
    i2s_channel_disable(s_rx);
    i2s_del_channel(s_rx);
    s_rx = nullptr;
}
}  // namespace

esp_err_t init()
{
    // The M5PM1 and M5IOE1 keep their state across an ESP32 reset. PYG12 still
    // driven high means a reset came while the mic was on: its boost was ours
    // too (nothing else in LEAF turns the Grove 5 V on), so both go off.
    uint8_t mode = 0, out = 0;
    const bool left_on =
        hal::i2c::readReg8(hal::i2c::kAddrIoe1, IOE_MODE_H, &mode, kFreq) == ESP_OK &&
        hal::i2c::readReg8(hal::i2c::kAddrIoe1, IOE_OUT_H, &out, kFreq) == ESP_OK &&
        (mode & PWR_BIT) && (out & PWR_BIT);
    esp_err_t e = hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_OUT_H, PWR_BIT, 0, kFreq);
    e |= hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_DRV_H, PWR_BIT, 0, kFreq);
    e |= hal::i2c::rmw8(hal::i2c::kAddrIoe1, IOE_MODE_H, 0, PWR_BIT, kFreq);
    if (left_on) {
        e |= hal::i2c::rmw8(hal::i2c::kAddrPm1, PM1_PWR_CFG, PM1_BOOST, 0, kFreq);
        ESP_LOGI(TAG, "supply was left on by a reset; off");
    }
    return e == ESP_OK ? ESP_OK : ESP_FAIL;
}

esp_err_t start(int sample_rate)
{
    if (s_rx) return ESP_OK;
    sample_rate = std::clamp(sample_rate, 8000, 24000);

    s_window.reset(sample_rate / 20);
    powerOn();
    hal::sys::delayMs(20);   // the mic's start-up time

    i2s_chan_config_t cc = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
    esp_err_t e = i2s_new_channel(&cc, nullptr, &s_rx);
    if (e == ESP_OK) {
        i2s_pdm_rx_config_t pc = {
            .clk_cfg = I2S_PDM_RX_CLK_DEFAULT_CONFIG(static_cast<uint32_t>(sample_rate)),
            .slot_cfg = I2S_PDM_RX_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO),
            .gpio_cfg = {},
        };
        // As M5Unified sets it up on this board: 128x oversampling (a 2 MHz
        // PDM clock at 16 kHz) and the right slot.
        pc.clk_cfg.dn_sample_mode = I2S_PDM_DSR_16S;
        pc.slot_cfg.slot_mask = I2S_PDM_SLOT_RIGHT;
        pc.gpio_cfg.clk = kClk;
        pc.gpio_cfg.din = kDin;
        e = i2s_channel_init_pdm_rx_mode(s_rx, &pc);
        if (e == ESP_OK) e = i2s_channel_enable(s_rx);
    }
    if (e != ESP_OK) {
        ESP_LOGW(TAG, "start failed: %s", esp_err_to_name(e));
        if (s_rx) { i2s_del_channel(s_rx); s_rx = nullptr; }
        powerOff();
        s_window.clear();
        return e;
    }
    ESP_LOGI(TAG, "on, %d Hz", sample_rate);
    return ESP_OK;
}

bool running() { return s_rx != nullptr; }

int read(int16_t* out, int max)
{
    if (!s_rx || !out || max <= 0) return 0;
    size_t got = 0;
    // With no wait, the driver hands over what its DMA buffers hold and stops
    // (ESP_ERR_TIMEOUT) at the first empty one: that is "available now".
    i2s_channel_read(s_rx, out, static_cast<size_t>(max) * sizeof(int16_t), &got, 0);
    return static_cast<int>(got / sizeof(int16_t));
}

int level()
{
    if (!s_rx) return 0;
    int16_t buf[256];
    for (int n; (n = read(buf, 256)) > 0;) s_window.push(buf, n);
    return s_window.level();
}

void stop()
{
    if (!s_rx) return;
    closeChannel();
    powerOff();
    s_window.clear();
    ESP_LOGI(TAG, "off");
}

}  // namespace hal::mic
