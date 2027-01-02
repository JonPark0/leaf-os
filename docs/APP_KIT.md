---
title: "Lua app kit: write apps for LEAF OS"
description: "Write SD-card apps for LEAF OS in Lua: the app.txt manifest, the drawing, storage, HTTP, JSON and device APIs, permissions, the app catalog and a sample weather app."
nav_order: 4
nav_title: "Lua app kit"
---

# SD app kit (Lua)

Install an app from the home screen's **앱 / Apps** catalog, or drop it under
`/sd/apps/<id>/` by hand; either way it appears on the home screen below a
divider, no firmware rebuild. Apps are **Lua 5.4** scripts run by the built-in
`LuaApp` host; they reach the device only through the bindings below (no `io`,
`os`, `package`, `debug`, `require`, `dofile`, `load`).

## Layout

```
/sd/apps/<id>/
    app.txt      manifest (required)
    main.lua     entry script (or whatever `entry` names)
    icon.m5i     optional icon sheet — tile glyph + any g.icon() art
    .state.txt   written by the app via store.* (hidden; created on first set)
```

The folder name is the app id: `[a-z0-9-]`, 1 to 32 characters, not starting
with `-`. Folders with other names, and dot-folders, are ignored.

### app.txt  (`key = value`, same format as language packs)

```
name       = 날씨
name_en    = Weather
summary    = 현재 날씨와 오늘의 최고·최저 기온 (Open-Meteo)
summary_en = Current weather with today's high and low (Open-Meteo)
author     = JonPark0
version    = 1.0.0
api        = 1
net        = api.open-meteo.com, geocoding-api.open-meteo.com
icon       = cloud
entry      = main.lua
order      = 20
```

| key | default | meaning |
|---|---|---|
| `name` | the id | label on the tile (endonym); the catalog takes at most 24 characters |
| `name_en` | | label when the UI language is English |
| `summary`, `summary_en` | | one line for the catalog |
| `author` | | shown in the catalog |
| `version` | | `MAJOR.MINOR.PATCH`; raise it whenever a file changes |
| `api` | 1 | lowest Lua API level the app needs (see below) |
| `net` | none | hosts `http.get` may reach, comma separated |
| `uses` | none | device parts the app may use: `led`, `buzzer`, `imu`, `mic` (API level 2), `alarm` (level 3) |
| `rotate` | `no` | `yes`: the app also works in landscape (see below) |
| `icon` | `note` | a name in `icon.m5i`, or a built-in UI icon name |
| `entry` | `main.lua` | the script to run |
| `order` | 100 | home-grid sort, ascending |

Lines starting with `#` are comments. A value runs to the end of the line.

**API level.** This firmware runs Lua API level **3**: the bindings below.
Level 2 added `led`, `buzzer`, `imu`, `mic`, `sys.ms()` and the `uses` key;
level 3 `alarm`, `sys.fullscreen()` and an `icon.m5i` of up to 256 KB. The
level goes up when a binding is added, and existing bindings keep their
behaviour within a level. An app whose `api` is higher opens to a "needs a
firmware update" message instead of running. 설정 → 정보 shows the level. An app
with `uses` needs `api = 2`: older firmware would run it without the bindings.

**Landscape.** Without `rotate = yes` the app always runs in portrait, whatever
the orientation setting. With it, the app opens in the orientation the user
chose and can turn while it runs: the script keeps running and `on_draw` is
called again. Take every position from `g.w()` and `g.h()` inside `on_draw` and
`on_touch` (480 × 800 or 800 × 480) instead of keeping them. Firmware before
this key ignores it and stays in portrait, so the API level is still 2. With
the Auto orientation the screen does not turn while the app reads the IMU, nor
for about two seconds after its last reading.

**Network permission.** `http.get` only reaches hosts listed in `net` (exact
match, no wildcards); any other URL returns `nil, "permission"`. Without `net`
the app has no network access. The catalog shows these hosts before install,
and marks hosts an update adds.

**Device permission.** `led`, `buzzer`, `imu`, `mic` and `alarm` work only for the parts
listed in `uses`; the others return `nil, "permission"`. The catalog lists them
under 기기 사용 before install, marking any an update adds. The microphone also
asks the user, once per app: the first `mic.level()` opens a page with the
app's name, "이 앱이 마이크를 사용하려고 합니다" and 거부 / 허용 (its buttons take
a tap only once the page is on the panel). The answer is kept for the app id,
the folder name; deleting the app in 앱 forgets it (a folder removed another
way keeps it). Closing the page with Back is a no until the app is opened
again.

The parts answer only while the app is on screen, from `on_show` to
`on_hide`: at the top level of the script, in `on_hide`, or from a finalizer
they return `nil, "unavailable"`. Whatever an app turned on, the host turns
off when it leaves the screen (Back, swipe up, a page over it, the card
going).

## Lifecycle — optional globals the host calls

| global | when | note |
|---|---|---|
| `on_show()`  | app opened / resumed | |
| `on_hide()`  | app paused | |
| `on_draw()`  | repaint | the only place `g.*` is valid |
| `on_touch(x, y, phase)` | tap | `phase` = `"down"` / `"move"` / `"up"` |
| `on_tick()`  | once per kernel tick while foregrounded | keep it cheap |

Return a truthy value from any of them to ask the host to repaint. Coordinates
are those of the screen: 480 × 800, or 800 × 480 in landscape. A back button sits at the top-left (~`0..112, 42..92`) —
leave that corner clear, except in full screen (`sys.fullscreen`).

The status bar strip at the top never reaches the app, and the bottom 40 px are
shared with the system's swipe up (go home): a touch that starts there arrives
on release, or once it is clearly not a swipe up, still as `down`, `move`, `up`
in order. A swipe of 60 px up from that band closes the app instead. With
설정 → 제스처 off, every touch arrives at once.

## Bindings

### g — drawing (only inside `on_draw`)
`ink`: 0 = white, 3 = black (1-bit panel; only those two).

- `g.clear([ink])`  fill the screen
- `g.rect(x, y, w, h [, ink])`
- `g.text(x, y, s [, ink])`  top-left at (x, y), system UI font
- `g.textw(s) -> px`, `g.line_h() -> px`
- `g.icon(x, y, name [, ink])`  from this app's `icon.m5i`, else the UI sheet
- `g.w()`, `g.h()`  the screen's size as it is turned now

### sys
- `sys.now() -> unix`, `sys.clock() -> {y, mo, d, h, mi}` (local time)
- `sys.ms() -> milliseconds since boot` (level 2): pace readings and repaints
  with it; a tick is about 16 ms but not a fixed time
- `sys.battery() -> 0..100`, `sys.wifi() -> bool`
- `sys.fullscreen(on) -> bool` (level 3): the status bar and the back button away,
  or back, while the app is on screen. They come back when it leaves, so ask
  again in `on_show`. Touches at the top then reach the app. Keep a way out on
  a tap: the swipe up can be turned off in the settings.
- `sys.lang() -> "ko" | "en"`, `sys.log(...)`  (also `print`)

### store — per-app `.state.txt`
- `store.get(key [, default]) -> string`
- `store.set(key, value) -> bool`  (value coerced to a string)
- Backed by `/sd/apps/<id>/.state.txt` (`key = value` lines). Editable on a PC.

### http
- `http.get(url [, timeout_ms=8000]) -> body, status`  or  `nil, err`
- HTTPS uses the ESP-IDF cert bundle. Returns `nil, "offline"` with no Wi-Fi,
  and `nil, "permission"` when the URL's host is not in the manifest's `net`.
- In `on_show`, `on_hide`, `on_touch` and `on_tick` the callback waits for the
  answer (up to the timeout) without holding up the system: the screen, Back
  and the system gestures keep working. Meanwhile:
  - the canvas is repainted with a bottom-right "불러오는 중…" chip over it, so
    set a message before the call and draw it (`W.msg = "불러오는 중..."`);
  - `on_draw` can run, and sees your state as you left it before `http.get`:
    don't leave half-built state it can't draw;
  - `on_tick` is not called and taps on the canvas are dropped;
  - `on_show` / `on_hide` wait and run, in order, once the callback finishes. If
    the app is closed while it waits, `on_hide` is not called.
- In `on_draw`, at the script's top level, inside a coroutine of your own or a
  `table.sort` comparator, `http.get` blocks the UI instead (the chip still
  shows). `pcall(http.get, url)` waits like a plain call.
- The URL is percent-encoded for you — pass a plain query value (`name=New York`,
  a UTF-8 city); an already-encoded URL is left as-is.

### json
- `json.decode(str) -> value`  (objects → tables, arrays → 1-based tables,
  `null` → absent). `nil, "parse error"` on bad input.

### led, buzzer, imu, mic (level 2, each needs its part in `uses`)
A refusal is `nil` and a reason: `"permission"` (not in `uses`), `"denied"`
(the user said no to the microphone, or closed the prompt without answering,
until the app is opened again), `"asking"` (the prompt is opening),
`"unavailable"` (the part did not start, or the app is not on screen).

- `led.set(r, g, b) -> true`  the status LED; each channel 0..255, on at 128
  and up (eight colours). `led.off()`. Red is the power chip's own light
  otherwise; it goes back to it on `off()` and when the app leaves.
- `buzzer.tone(hz [, ms = 200]) -> true`  a square wave, returns at once and
  stops by itself; a new tone replaces the last. 100 Hz to 20 kHz (lower is
  raised to 100), 0 Hz is silence; 1 to 5000 ms. `buzzer.stop()`.
- `imu.read() -> ax, ay, az, gx, gy, gz`  in the screen's axes: x right, y
  down, z out of the screen. Acceleration in m/s² is the reaction to gravity:
  flat and face up is `z = 9.81`, upright `y = -9.81`, also in landscape (the
  axes turn with the screen). Turn rates
  in deg/s by the right-hand rule: `gx > 0` while the top edge comes towards
  you, `gy > 0` the right edge, `gz > 0` counter-clockwise as you look at it.
  The first read wakes the sensor (about 50 ms; the very first after boot
  also loads its program, about 0.3 s).
- `mic.level() -> 0..1000`  the last 50 ms on a dB scale: 0 at -70 dBFS (a
  quiet room), 1000 at -10 dBFS. The first call asks the user (the first
  time), then starts the microphone and waits about 60 ms so the reading is
  real. It stops a second after the last call: read it at least once a
  second to keep it running; a slower reader pays that start (about 0.1 s)
  each time.

### alarm (level 3, needs `alarm` in `uses`)
The device has one alarm. The firmware keeps it and rings it over any app while
the device is on, with its own page to snooze and dismiss it.

- `alarm.get() -> on, hour, minute, days`
- `alarm.set(on, hour, minute [, days = 0]) -> true`  `days` is a sum of 1
  Sunday, 2 Monday, 4 Tuesday .. 64 Saturday; 0 rings once and turns itself off,
  so read it again in `on_show`.

Read sensors from `on_tick` at a few hertz and return `true` only when what
you show changed: each repaint is a panel refresh (about 0.7 s).

## Limits

- Call `http.get` and `store.set` from `on_show` / `on_touch` / `on_tick`, never
  from `on_draw` — a network round-trip or an SD write in the middle of a repaint
  stalls the frame and fights the display refresh.
- A callback that runs longer than ~9 s is aborted with `script timeout`; the
  time it waits in `http.get` does not count.
- A Lua error shows on screen; the back button still works.
- One app runs at a time (the app stack). Removing the SD card pops it.

## Sample: weather

`apps/weather/` (copy to `/sd/apps/weather/`):
a dashboard — condition icon, big current temperature (drawn as 7-segment
digits), then the day's high / low. On Wi-Fi it pulls **Open-Meteo**
(`geocoding-api.open-meteo.com` + `api.open-meteo.com`, no key); the WMO
`weather_code` + `is_day` pick an icon from the app's own `icon.m5i`
(`sun`/`moon`/`cloud`/`cloud-sun`/`cloud-moon`/`cloud-rain`/`cloud-fog`/`snow`/
`bolt`, baked from `icons/Dazzle Line Icons/` by `tools/icongen`). Tap the bottom
row to cycle preset cities, "새로고침" to refetch; for any other city edit
`.state.txt`: `location = <city>`. Last reading is cached so it shows offline.

If flash ever gets tight, an app can skip HTTPS/JSON and hit
`http://wttr.in/<city>?format=j1` over plain HTTP instead.

## Samples: level and sound meter (API level 2)

`apps/level/` (수평계; `uses = imu, led, buzzer`): flat, a bubble in a ring
and the tilt along each edge; upright, how far the screen is turned from
straight. Within 1 degree the LED turns green and the buzzer beeps once.

`apps/sound/` (소음계; `uses = mic`): the microphone level as a bar with a 3 s
peak mark and the loudest since opening, in dBFS. It shows what to do when
the microphone is waiting for the user or was denied.

Both pace their readings with `sys.ms()` and repaint only on a change. Their
icon sheets come from `tools/icongen/sample_app_icons.sh`.

## Sample: clock (API level 3)

`apps/clock/` (시계; `uses = alarm`): a tap on the face is the full screen and
back, and a settings page of its own has 12 or 24 h, the digits' face and the
alarm. Two of the faces are icons cut from variable fonts with `tools/icongen/glyphs.py
--face`. A sheet of 64 KB or more is not read for the home tile, which then
shows the built-in icon of the name in `icon`.

## Sample: calculator

`apps/calculator/` (계산기): arithmetic with precedence, brackets and percent
(200 + 10 % is 220). `g.text` has only the system font, so its larger digits are
icons: `tools/icongen/glyphs.py` adds characters of a TrueType font to an
`icon.m5i` and prints their widths for the script. `tests/test_calculator.cpp`
runs the app in the firmware's Lua with a stand-in screen.

## Publishing to the catalog

Apps under `apps/` in this repository are published to the catalog at
`https://jonpark0.github.io/leaf-os/catalog/v1/index.json` when they land on
`main`. `tools/apps/build_catalog.py` checks each app first: the id and keys
above, file paths (`[A-Za-z0-9._-]`, no dot-files, at most two folder levels),
at most 32 files, 256 KiB per file and 1 MiB per app. On a pull request it also
fails when an app's files changed but its `version` did not go up, since the
device would not offer the update otherwise.

On the device, 앱 / Apps lists the catalog. Install and update download every
file into `/sd/apps/.inst-<id>/`, check sizes and SHA-256, then swap the folder
in, keeping `.state.txt`. If anything fails, the installed version stays.
Delete removes the folder, saved state included.

To try a catalog before publishing it, build it and serve it on the local
network, then point the device at it with `/sd/apps/catalog.txt`:

```
python tools/apps/build_catalog.py --out site
python -m http.server -d site/catalog/v1 8000
```
```
url = http://<PC address>:8000/
```

## Not yet

A permission settings page (to change a microphone answer without deleting
the app); recording audio (`mic.read`); an on-screen keyboard binding for text entry;
clock / draw / memo
reimplemented as bundled Lua apps; signed catalogs for apps from other
authors.
