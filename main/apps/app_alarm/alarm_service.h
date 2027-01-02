/*
 * The alarm: one, set by an SD app (the clock; Lua `alarm`), kept in the
 * settings and rung by the firmware from any screen while the device is on.
 * The rules are core/alarm.h; this feeds them the RTC, makes the noise, watches
 * for the device being turned face down, and opens AlarmApp. Input task only.
 */
#pragma once

#include <cstdint>

#include "alarm.h"

namespace apps::alarm {

void init();   // after core::Settings and the RTC
void tick();   // once per kernel tick

const core::Alarm& get();
void set(const core::Alarm& a);

core::AlarmClock::State state();
int64_t snoozedUntil();   // local seconds
void snooze();            // while it rings
void dismiss();

}  // namespace apps::alarm
