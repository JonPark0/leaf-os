#include "hal_buzzer.h"

#include <atomic>
#include <mutex>

#include <driver/ledc.h>
#include <esp_log.h>
#include <esp_timer.h>

namespace hal::buzzer {
namespace {
constexpr char TAG[] = "hal_buzzer";
constexpr gpio_num_t     kPin     = GPIO_NUM_42;   // BB_PWM
constexpr ledc_mode_t    kMode    = LEDC_LOW_SPEED_MODE;
constexpr ledc_timer_t   kTimer   = LEDC_TIMER_1;
constexpr ledc_channel_t kChannel = LEDC_CHANNEL_1;
constexpr uint32_t       kHalf    = 1u << 9;       // 50 % of 10 bits: the loudest a square wave gets

bool s_ready = false;
esp_timer_handle_t s_stop_timer = nullptr;
std::atomic<bool> s_busy{false};
// tone() and the stop timer's callback (esp_timer's task, maybe on the other
// core) take turns: esp_timer_stop() does not wait for a callback already
// running, which could otherwise silence the tone that replaced its own.
std::mutex s_lock;

void silence()
{
    ledc_set_duty(kMode, kChannel, 0);
    ledc_update_duty(kMode, kChannel);
}

void onStop(void*)
{
    std::lock_guard<std::mutex> g(s_lock);
    if (esp_timer_is_active(s_stop_timer)) return;   // re-armed by a newer tone
    silence();
    s_busy.store(false);
}
}  // namespace

esp_err_t init()
{
    if (s_ready) return ESP_OK;
    ledc_timer_config_t t = {};
    t.speed_mode = kMode;
    t.duty_resolution = LEDC_TIMER_10_BIT;
    t.timer_num = kTimer;
    t.freq_hz = 2000;
    t.clk_cfg = LEDC_AUTO_CLK;
    esp_err_t e = ledc_timer_config(&t);
    if (e == ESP_OK) {
        ledc_channel_config_t c = {};
        c.gpio_num = kPin;
        c.speed_mode = kMode;
        c.channel = kChannel;
        c.timer_sel = kTimer;
        c.duty = 0;
        e = ledc_channel_config(&c);
    }
    if (e == ESP_OK) {
        esp_timer_create_args_t a = {};
        a.callback = onStop;
        a.name = "buzzer";
        e = esp_timer_create(&a, &s_stop_timer);
    }
    if (e != ESP_OK) {
        ESP_LOGW(TAG, "init failed: %s", esp_err_to_name(e));
        return e;
    }
    s_ready = true;
    return ESP_OK;
}

void tone(int hz, int ms)
{
    if (!s_ready) return;
    std::lock_guard<std::mutex> g(s_lock);
    esp_timer_stop(s_stop_timer);   // fails harmlessly when nothing runs
    if (hz > 0 && ledc_set_freq(kMode, kTimer, static_cast<uint32_t>(hz)) == ESP_OK) {
        ledc_set_duty(kMode, kChannel, kHalf);
        ledc_update_duty(kMode, kChannel);
    } else {
        silence();
    }
    s_busy.store(true);
    esp_timer_start_once(s_stop_timer, static_cast<uint64_t>(ms > 0 ? ms : 1) * 1000);
}

void stop()
{
    if (!s_ready) return;
    std::lock_guard<std::mutex> g(s_lock);
    esp_timer_stop(s_stop_timer);
    silence();
    s_busy.store(false);
}

bool busy() { return s_busy.load(); }

}  // namespace hal::buzzer
