#include "alarm.h"
#include "check.h"

using core::Alarm;
using core::AlarmClock;
using State = core::AlarmClock::State;

namespace {
// 1970-01-04 was a Sunday. Times are local seconds.
constexpr int64_t kSunday = 3 * 86400;
int64_t at(int day, int h, int m, int s = 0) { return kSunday + day * 86400 + h * 3600 + m * 60 + s; }

AlarmClock with(Alarm a, int64_t now)
{
    AlarmClock c;
    c.set(a, now);
    return c;
}
// Ticks each second from `from` to `to`; how many times it began to ring.
int rings(AlarmClock& c, int64_t from, int64_t to)
{
    int n = 0;
    for (int64_t t = from; t <= to; ++t) {
        const State was = c.state();
        c.tick(t);
        n += was != State::Ringing && c.state() == State::Ringing;
        if (c.state() == State::Ringing) c.dismiss();
    }
    return n;
}
}  // namespace

TEST(rings_at_its_time_and_once)
{
    AlarmClock c = with({true, 7, 0, 0}, at(0, 6, 59, 50));
    c.tick(at(0, 6, 59, 59));
    EXPECT_TRUE(c.state() == State::Idle);
    c.tick(at(0, 7, 0, 0));
    EXPECT_TRUE(c.state() == State::Ringing);
    EXPECT_TRUE(!c.alarm().on);                 // no days: once
    c.dismiss();
    EXPECT_EQ(rings(c, at(0, 7, 0, 1), at(1, 7, 1)), 0);
}

TEST(rings_on_its_days)
{
    AlarmClock c = with({true, 7, 30, 1 << 1 | 1 << 3}, at(0, 0, 0));   // Mon, Wed
    EXPECT_EQ(rings(c, at(0, 0, 0), at(1, 7, 29, 59)), 0);
    EXPECT_EQ(rings(c, at(1, 7, 30), at(1, 23, 0)), 1);
    EXPECT_EQ(rings(c, at(1, 23, 0), at(7, 23, 59)), 1);
    EXPECT_TRUE(c.alarm().on);
}

TEST(midnight)
{
    AlarmClock c = with({true, 0, 0, 1 << 2}, at(1, 23, 59, 58));        // Tue 00:00
    EXPECT_EQ(rings(c, at(1, 23, 59, 59), at(2, 0, 0, 5)), 1);
}

TEST(a_busy_moment_does_not_lose_it)
{
    AlarmClock c = with({true, 7, 0, 0}, at(0, 6, 59, 0));
    c.tick(at(0, 6, 59, 30));
    c.tick(at(0, 7, 0, 40));
    EXPECT_TRUE(c.state() == State::Ringing);
}

TEST(setting_the_time_past_it_does_not_ring)
{
    AlarmClock c = with({true, 7, 0, 0}, at(0, 6, 0));
    c.tick(at(0, 6, 0, 1));
    c.tick(at(0, 9, 0));
    EXPECT_TRUE(c.state() == State::Idle);
    c.tick(at(0, 5, 0));                        // and back
    EXPECT_EQ(rings(c, at(0, 5, 0, 1), at(0, 7, 0)), 1);
}

// A time sync that steps back a few seconds does not bring it twice.
TEST(a_small_step_back_does_not_ring_again)
{
    AlarmClock c = with({true, 7, 0, 0x7F}, at(0, 6, 59, 0));
    EXPECT_EQ(rings(c, at(0, 6, 59), at(0, 7, 0, 3)), 1);
    EXPECT_EQ(rings(c, at(0, 6, 59, 55), at(0, 7, 5)), 0);
}

TEST(set_in_its_own_minute_waits_for_tomorrow)
{
    AlarmClock c = with({true, 7, 0, 0}, at(0, 7, 0, 20));
    EXPECT_EQ(rings(c, at(0, 7, 0, 21), at(1, 6, 59, 59)), 0);
    EXPECT_EQ(rings(c, at(1, 7, 0), at(1, 7, 1)), 1);
}

TEST(off_does_not_ring)
{
    AlarmClock c = with({false, 7, 0, 0x7F}, at(0, 6, 0));
    EXPECT_EQ(rings(c, at(0, 6, 0), at(0, 8, 0)), 0);
}

TEST(snooze)
{
    AlarmClock c = with({true, 7, 0, 0}, at(0, 6, 59, 0));
    c.tick(at(0, 7, 0));
    c.snooze(at(0, 7, 0, 30));
    EXPECT_TRUE(c.state() == State::Snoozed);
    EXPECT_EQ(c.snoozedUntil(), at(0, 7, 5, 30));
    c.tick(at(0, 7, 5, 29));
    EXPECT_TRUE(c.state() == State::Snoozed);
    c.tick(at(0, 7, 5, 30));
    EXPECT_TRUE(c.state() == State::Ringing);
    c.snooze(at(0, 7, 6));
    c.dismiss();
    EXPECT_EQ(rings(c, at(0, 7, 6), at(0, 8, 0)), 0);
}

TEST(snooze_only_while_ringing)
{
    AlarmClock c = with({true, 7, 0, 0}, at(0, 6, 0));
    c.snooze(at(0, 6, 0));
    EXPECT_TRUE(c.state() == State::Idle);
}

// The clock set back while snoozed: not hours of waiting.
TEST(snooze_is_never_longer_than_itself)
{
    AlarmClock c = with({true, 7, 0, 0}, at(0, 6, 59, 0));
    c.tick(at(0, 7, 0));
    c.snooze(at(0, 7, 0));
    c.tick(at(0, 3, 0));
    c.tick(at(0, 3, 5));
    EXPECT_TRUE(c.state() == State::Ringing);
}

TEST(gives_up_after_ten_minutes)
{
    AlarmClock c = with({true, 7, 0, 0}, at(0, 6, 59, 0));
    c.tick(at(0, 7, 0));
    c.tick(at(0, 7, 1));
    for (int s = 61; s < 600; ++s) c.tick(at(0, 7, 0) + s);
    EXPECT_TRUE(c.state() == State::Ringing);
    c.tick(at(0, 7, 10));
    EXPECT_TRUE(c.state() == State::Idle);
}

TEST(kept_as_a_number)
{
    const Alarm a{true, 23, 59, 0x55};
    const Alarm b = core::unpackAlarm(core::packAlarm(a));
    EXPECT_TRUE(b.on && b.hour == 23 && b.minute == 59 && b.days == 0x55);
    const Alarm bad = core::unpackAlarm(0x7FFFFFFF);
    EXPECT_TRUE(!bad.on && bad.hour == 7 && bad.minute == 0 && bad.days == 0);
}

TEST(turned_face_down)
{
    core::FaceDown f;
    EXPECT_TRUE(!f.feed(9.8f));
    EXPECT_TRUE(!f.feed(-9.8f));       // one reading can be a knock
    EXPECT_TRUE(f.feed(-9.8f));
}

// Already on its face when it begins: it has to be picked up first.
TEST(lying_face_down_from_the_start)
{
    core::FaceDown f;
    for (int i = 0; i < 5; ++i) EXPECT_TRUE(!f.feed(-9.8f));
    EXPECT_TRUE(!f.feed(0.5f));
    EXPECT_TRUE(!f.feed(-9.8f));
    EXPECT_TRUE(f.feed(-9.8f));
}
