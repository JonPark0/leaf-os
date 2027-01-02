---
title: "Design: clock, alarm and partial refresh only"
description: "The alarm the firmware rings over any app, the clock app's full screen and faces, and leaving out the periodic full refresh."
nav_order: 9
nav_title: "Clock and alarm"
---

# Clock, alarm and partial refresh only

Status: built, 2027-01-02; not yet tried on a device.

## Alarm

- One alarm: on or off, a time, the days (none: once). An SD app sets it (Lua
  `alarm`, API level 3), the firmware keeps it (NVS `alarm`) and rings it, so it
  works in any app. The alternative, ringing from the clock app, would need the
  clock open.
- Only while the device is on. Waking it from power-off needs the RTC's alarm
  through M5PM1, which is not set up; ROADMAP.
- `core/alarm.h` has the rules, host-tested; `apps/app_alarm` feeds them the RTC,
  sounds the buzzer and the LED and opens the page.
- Turned face down (two readings of z below -7 m/s², after one that was not), or
  the page left: again after 5 minutes. Dismiss ends it. It gives up after 10.
- Setting the time past the alarm does not ring it; a tick up to 2 minutes late
  does.

## Partial refresh only

`DisplayManager::setPartialOnly` leaves out the full refresh counted after about
ten partial ones. On by default, experimental: the panel's documentation asks for
the count, for ghosting and DC balance. 화면 지우기 in quick settings clears the
screen. A gray frame, the first frame after boot and a failed refresh are still
full.

## Clock app

Full screen is `sys.fullscreen`, given back when the app leaves the front. The
faces besides the 7-segment one are icons cut from Inter and Bodoni Moda, one
size per orientation, about 130 KB on the card and none in the firmware.
