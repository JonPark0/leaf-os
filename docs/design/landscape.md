---
title: "Design: landscape on every screen"
description: "How LEAF OS turns every screen to landscape, by a setting or by the motion sensor: canvas, touch, page layouts, Lua apps and the emulator."
nav_order: 6
nav_title: "Landscape"
---

# Landscape on every screen

Status: approved, 2027-01-01. All built: stages 1 (the turn, the setting
without Auto, the emulator, home, quick settings and the list screens), 2 (the
remaining system screens), 3 (the reader), 4 (Lua apps) and 5
(Auto).

## Goal

Every screen works in landscape (800 x 480) as well as portrait (480 x 800):
home, settings, quick settings, the reader, the app store and the bundled Lua
apps. The user either fixes the orientation or lets the device follow how it
is held.

Not in scope: upside-down portrait, two columns of text in the reader, a
different orientation per app or per book, turning animations.

It fails if turning the device by accident keeps repainting the e-paper, if a
control falls off a 480 px high screen, or if an existing SD app breaks.

## 1. What the user sees

**The setting**, `화면 방향 / Orientation`, in quick settings and in
설정 - 화면, kept in NVS:

| Value | Meaning |
|---|---|
| 자동 / Auto | follows the motion sensor (section 6) |
| 세로 / Portrait | the default, as today |
| 가로 / Landscape | the device turned a quarter counter-clockwise: its right edge is up |
| 가로 (반대) / Landscape, flipped | turned clockwise: its left edge is up |

A tap moves to the next value and applies it at once, without a restart. A turn
is one fast full-frame refresh (`RefreshHint::Page`), like opening an app.

The status bar, pull-down and swipe-up follow the turned screen: the bar is
along the edge that is up. The side keys keep their meaning.

## 2. Approaches

| | Trade-off |
|---|---|
| **All screens (chosen by the owner)** | consistent; every fixed layout has to be reworked |
| Only the reader and Lua apps that opt in | less work; the screen turns back at home and in settings |

For telling an app that the screen turned:

| | Trade-off |
|---|---|
| **A layout step the kernel calls again (chosen)** | `onCreate` is split into "create" and "place"; typed text, scan results and the page being read survive |
| Destroy the app and create it again | less code; loses that state and reruns Wi-Fi scans and Lua scripts |

For the canvas:

| | Trade-off |
|---|---|
| **The framebuffer takes the turned size, and packing for the panel turns it (chosen)** | drawing code and its row fills stay as they are; one place knows the mapping |
| The framebuffer stays portrait and every pixel write is turned | no change in packing; slower fills, and each direct `row()` user must know |

## 3. Canvas, touch and the turn itself

- `core::Framebuffer` gets a run-time `width()` / `height()` (480 x 800 or
  800 x 480; the same number of bytes, so no new memory). The `kW` / `kH`
  constants go, and so do `ui::metrics::kScreenW` / `kScreenH`: they become
  functions, so the compiler finds every user.
- One host-clean header, `core/orientation.h`, holds the mapping between the
  turned screen (x, y) and the panel's portrait pixel (px, py):

| Orientation | px | py | Accelerometer when upright |
|---|---|---|---|
| Portrait | x | y | y = -9.8 |
| Landscape | 479 - y | x | x = +9.8 |
| Landscape, flipped | y | 799 - x | x = -9.8 |

- `DisplayManager` maps its dirty rectangle and its packing loops through it.
  The panel driver and the emulator's `ssd1677_web.cpp` do not change.
- `Kernel::stepInput` maps each touch point right after `hal::touch::read`, so
  the gesture arbiter and the widgets only see turned coordinates.
- **The render task** packs the framebuffer on its own core. The size must not
  change under it, and it must not pack a half-painted turn. A turn therefore
  waits until no packing runs, then blocks packing until the new layout is
  painted. The slow panel refresh after packing blocks neither.
- A turn also waits while a finger is down. A touch never spans two layouts.

## 4. Apps

`apps::App` gets `virtual void onLayout()`: place the widgets for the current
size. Creating widgets, callbacks and data stays in `onCreate`. The kernel
calls `onLayout` after `onCreate`, when the screen turns (the app in front
only), and before `onResume` of an app that was covered by a turn.

While the work is under way an app says whether it is ready
(`supportsLandscape()`, default no); the kernel keeps the others in portrait.
So each step can merge with nothing broken. Built-in apps lose the switch when
the last one is ready; Lua apps keep it (section 5).

| Screen | In landscape |
|---|---|
| Home | 5 columns instead of 3 (15 places either way) |
| Lists: settings, books, files, language, store | full width, fewer rows per page; the pager already handles it |
| About | the text pages already |
| Quick settings | two columns; the new orientation row makes six |
| Display | two columns: brightness and system font, reader font and the rest |
| Time | two columns: date, then time and the buttons |
| System status | text on the left, switches and the button on the right |
| Hardware check | LED and buzzer on the left, microphone and IMU on the right |
| Store details, update | text on the left, buttons on the right, the progress and error line across the bottom |
| Wi-Fi password | field and buttons in one row above a 290 px keyboard |
| Power, microphone question | centred; same controls |
| Reader | one column over the full width; the text ends above the page number |
| Reader settings panel | 400 x 320 already fits |

The reader paginates again on a turn and returns to the text it showed, as it
does after a font change. Tap zones stay 30 / 40 / 30 % of the width.

## 5. Lua apps

- A new `app.txt` key, `rotate = yes`. Without it the app runs in portrait
  whatever the setting, so SD apps written for 480 x 800 keep working. Opening
  one from a landscape home turns the screen in the same refresh.
- `g.w()` and `g.h()` return the turned size. After a turn the host drops the
  touch in progress and calls `on_draw`; there is no new callback, so the API
  level stays 2. Older firmware ignores the key.
- `imu.read()` gives the axes of the turned screen, so "x is right, y is down"
  stays true.
- The bundled clock, weather, sound and level apps get landscape layouts,
  `rotate = yes` and a new version. `docs/APP_KIT.md` describes the key.

## 6. Auto

- The sensor's axes (`kBmi270Mount`) come from readings on a device: face up
  and upright.
- The kernel samples the accelerometer about twice a second. It turns only when
  one edge is clearly up (that axis over 0.7 g) for a full second. Lying flat,
  or upside-down portrait, keeps the current orientation.
- The choice is a pure function with its own state, so host tests can cover it.
- `hal::imu` gets an accelerometer-only mode for this (the gyroscope stays
  off), and counts its users, so a Lua app letting go of the sensor does not
  stop Auto.
- While a Lua app is reading the IMU, Auto holds still: turning the level to
  measure something must not turn its screen.
- Sampling runs only while Auto is chosen. Without a working sensor the screen
  stays as it is.

## 7. Emulator

The page gets a `Rotate` control that turns the drawn device by a quarter and
sends the matching upright pose, so Auto can be tried there. Pointer positions
are mapped through the turned picture.

## 8. Order

Each step is one pull request, usable on its own.

1. Canvas, touch, `onLayout`, the setting (without Auto), `Rotate` in the
   emulator; home, quick settings and the list screens.
2. The other built-in pages.
3. The reader.
4. Lua: the `rotate` key, turned IMU axes, the four bundled apps.
5. Auto, after the axis check.

## 9. Tests and checks

- Host: the mapping both ways for all corners and for rectangles; gestures at
  800 x 480; the Auto decision (hold time, flat, shaking); the `rotate` key.
- Emulator: screenshots of every screen in both landscape directions, Korean
  and English, with the 22 px and the largest system font. Every control must
  be on screen and answer a tap.
- Device: the corners and touch in each orientation; repagination time of a
  long book; ghosting after several turns; battery use with Auto on.

## 10. Risks

- Large system fonts on a 480 px high screen: pages that cannot fit get the
  pager, never smaller text.
- Flash headroom is thin; the firmware size is compared in each pull request.
- Repagination of a long book on a turn has not been measured. If it is slow,
  the reader shows the loading note first.
