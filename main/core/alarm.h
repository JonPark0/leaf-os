/*
 * The alarm's rules: when it rings, snoozes and stops. Times are local seconds
 * (the RTC keeps local time), fed about once a second by apps/app_alarm.
 * Host-clean, covered by tests/test_alarm.cpp.
 */
#pragma once

#include <cstdint>
#include <initializer_list>

namespace core {

struct Alarm {
    bool on = false;
    int hour = 7, minute = 0;
    uint8_t days = 0;   // bit 0 Sunday .. bit 6 Saturday; 0: once, then off
};

inline int32_t packAlarm(const Alarm& a)
{
    return (a.on ? 1 << 24 : 0) | a.days << 16 | a.hour << 8 | a.minute;
}

// A value packAlarm does not make gives the default alarm.
inline Alarm unpackAlarm(int32_t v)
{
    Alarm a;
    a.on = v >> 24 & 1;
    a.days = static_cast<uint8_t>(v >> 16 & 0xFF);
    a.hour = v >> 8 & 0xFF;
    a.minute = v & 0xFF;
    if (v < 0 || v >> 25 || a.days > 0x7F || a.hour > 23 || a.minute > 59) return {};
    return a;
}

class AlarmClock {
public:
    enum class State { Idle, Ringing, Snoozed };
    static constexpr int kSnoozeS = 5 * 60;
    static constexpr int kGiveUpS = 10 * 60;   // rings no longer than this

    const Alarm& alarm() const { return alarm_; }
    State state() const { return state_; }
    int64_t snoozedUntil() const { return until_; }

    // A ring or a snooze under way goes on.
    void set(const Alarm& a, int64_t now)
    {
        alarm_ = a;
        last_ = now;
    }

    void tick(int64_t now)
    {
        const int64_t from = last_;
        const int64_t step = now - from;
        const bool jumped = step > kJumpS || step < -kJumpS;   // the time was set
        if (step > 0 || jumped) last_ = now;

        if (state_ == State::Ringing) {
            if (jumped) since_ = now;
            else if (now - since_ >= kGiveUpS) state_ = State::Idle;
            return;
        }
        if (state_ == State::Snoozed) {
            if (until_ - now > kSnoozeS) until_ = now + kSnoozeS;
            if (now >= until_) ring(now);
        }
        if (step > 0 && !jumped && dueIn(from, now)) {
            if (alarm_.days == 0) alarm_.on = false;
            ring(now);
        }
    }

    void snooze(int64_t now)
    {
        if (state_ != State::Ringing) return;
        state_ = State::Snoozed;
        until_ = now + kSnoozeS;
    }

    void dismiss() { state_ = State::Idle; }

private:
    static constexpr int64_t kDayS = 86400;
    static constexpr int64_t kJumpS = 120;

    void ring(int64_t now)
    {
        state_ = State::Ringing;
        since_ = now;
    }

    // Whether the alarm's time lies in (from, to], at most kJumpS long.
    bool dueIn(int64_t from, int64_t to) const
    {
        if (!alarm_.on) return false;
        for (int64_t day : {from / kDayS, to / kDayS}) {
            const int64_t t = day * kDayS + alarm_.hour * 3600 + alarm_.minute * 60;
            const int weekday = static_cast<int>((day + 4) % 7);   // 1970-01-01: Thursday
            if (t > from && t <= to && (alarm_.days == 0 || alarm_.days >> weekday & 1)) return true;
        }
        return false;
    }

    Alarm alarm_;
    State state_ = State::Idle;
    int64_t last_ = 0;    // the time up to which the alarm was looked for
    int64_t since_ = 0;   // ringing since
    int64_t until_ = 0;   // snoozed until
};

// Turned onto its face: fed with the accelerometer's z (hal::imu), true once
// two readings in a row are face down after one that was not.
class FaceDown {
public:
    bool feed(float az)
    {
        if (az > -5.0f) { seen_up_ = true; down_ = 0; return false; }
        if (az < -7.0f && seen_up_) ++down_;
        return down_ >= 2;
    }

private:
    bool seen_up_ = false;
    int down_ = 0;
};

}  // namespace core
