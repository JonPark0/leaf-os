#include "alarm_service.h"

#include <cstring>

#include <esp_log.h>

#include "app_alarm.h"
#include "hal_buzzer.h"
#include "hal_imu.h"
#include "hal_led.h"
#include "hal_rtc.h"
#include "hal_sys.h"
#include "kernel.h"
#include "settings.h"

namespace apps::alarm {
namespace {
constexpr char TAG[] = "alarm";
using State = core::AlarmClock::State;

constexpr int64_t kClockUs = 500'000;   // between looks at the RTC
constexpr int64_t kTiltUs  = 250'000;   // between looks at the motion sensor
constexpr int64_t kBeatUs  = 150'000;   // the pattern's step: on off on off, then a rest
constexpr int     kBeats   = 10;
constexpr int     kToneHz  = 2700;

core::AlarmClock s_clock;
core::FaceDown   s_face;
bool    s_ringing = false;      // the noise is on
int64_t s_next_clock_us = 0;
int64_t s_next_tilt_us = 0;
int64_t s_next_beat_us = 0;
int     s_beat = 0;

// Local seconds; false while the clock is not set.
bool now(int64_t& out)
{
    hal::rtc::DateTime dt{};
    if (hal::rtc::timeInvalid() || !hal::rtc::get(dt)) return false;
    out = hal::rtc::toUnix(dt);
    return true;
}

void startNoise(int64_t us)
{
    s_ringing = true;
    s_face = {};
    s_beat = 0;
    s_next_beat_us = s_next_tilt_us = us;
    ESP_LOGI(TAG, "ringing");
}

void stopNoise()
{
    s_ringing = false;
    hal::buzzer::stop();
    hal::led::off();
    hal::imu::release(hal::imu::User::Alarm);
    ESP_LOGI(TAG, "%s", s_clock.state() == State::Snoozed ? "snoozed" : "stopped");
}

void beat(int64_t us)
{
    if (us < s_next_beat_us) return;
    s_next_beat_us = us + kBeatUs;
    const bool on = s_beat == 0 || s_beat == 2;
    if (on) hal::buzzer::tone(kToneHz, static_cast<int>(kBeatUs / 1000));
    if (on) hal::led::set(255, 255, 255);
    else    hal::led::set(0, 0, 0);
    s_beat = (s_beat + 1) % kBeats;
}
}  // namespace

void init()
{
    int64_t t = 0;
    now(t);
    s_clock.set(core::unpackAlarm(core::Settings::instance().alarm()), t);
}

const core::Alarm& get() { return s_clock.alarm(); }

void set(const core::Alarm& a)
{
    int64_t t = 0;
    now(t);
    s_clock.set(a, t);
    core::Settings::instance().setAlarm(core::packAlarm(a));
    ESP_LOGI(TAG, "%s %02d:%02d days %02x", a.on ? "on" : "off", a.hour, a.minute, a.days);
}

State state() { return s_clock.state(); }
int64_t snoozedUntil() { return s_clock.snoozedUntil(); }

void snooze()
{
    int64_t t;
    if (now(t)) s_clock.snooze(t);
    else        s_clock.dismiss();
}

void dismiss() { s_clock.dismiss(); }

void tick()
{
    const int64_t us = hal::sys::nowUs();
    if (us >= s_next_clock_us) {
        s_next_clock_us = us + kClockUs;
        int64_t t;
        if (now(t)) {
            s_clock.tick(t);
            // An alarm for once has turned itself off.
            core::Settings::instance().setAlarm(core::packAlarm(s_clock.alarm()));
        }
    }

    if (s_clock.state() == State::Ringing) {
        if (!s_ringing) startNoise(us);
        beat(us);
        if (us >= s_next_tilt_us) {
            s_next_tilt_us = us + kTiltUs;
            float ax, ay, az;
            if (hal::imu::readAccel(ax, ay, az, hal::imu::User::Alarm) && s_face.feed(az)) snooze();
        }
        // A push is dropped when another is queued; then the next tick tries again.
        auto& k = core::Kernel::instance();
        const App* top = k.topApp();
        if (!top || std::strcmp(top->meta().id, AlarmApp::kId) != 0) k.pushApp(new AlarmApp());
    }
    if (s_ringing && s_clock.state() != State::Ringing) stopNoise();
}

}  // namespace apps::alarm
