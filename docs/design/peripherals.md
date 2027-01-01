---
title: "Design: RGB LED, buzzer, microphone and IMU"
description: "Drivers for the status LED, buzzer, PDM microphone and BMI270 IMU of the PaperMono-Lite, and their Lua API with permissions."
nav_order: 5
nav_title: "Peripherals"
---

# RGB LED, buzzer, microphone and IMU

Status: stages 1 (HAL, drivers, browser versions, test page) and 2 (Lua API
level 2) built, 2026-11-30. The reference is `docs/APP_KIT.md`.

## Goal

The PaperMono-Lite has four parts the firmware does not use yet: an RGB LED,
a buzzer, a PDM microphone and a BMI270 IMU (accelerometer and gyroscope).
Give each a HAL module with a device driver and a browser version from the
start, so the emulator can show and feed them as soon as anything uses them;
then let Lua apps use them at API level 2, behind the per-app permissions of
ROADMAP milestone 2 (item 2).

Out of scope here: what the system itself does with them beyond a test page
(§6 lists candidates to decide later), recording audio to a file, gesture
recognition beyond tilt and shake, the RTC alarm.

## 1. The hardware

From M5Stack's PaperMono-Lite documentation, checked against M5Unified's
PaperMono support (the LED, the buzzer pin, the microphone's pins, power
sequence and slot). Each is still checked on the device (§7) before anything
relies on it.

| Part | Connection | Notes |
|---|---|---|
| RGB LED, red | M5PM1 `LED_EN_PP` | M5PM1 drives it on its own at power-on (download mode flashes it); on/off only |
| RGB LED, green / blue | M5IOE1 PYG8 (`PWM2`) / PYG9 (`PWM1`) | PWM-capable; driven on/off for now, so the LED shows eight colours |
| Buzzer | `BB_PWM`, ESP32-S3 GPIO42 | passive: needs a tone, not a level |
| PDM microphone LMD4737T261-AC02 | CLK GPIO45, DATA GPIO46; power M5IOE1 PYG12 (`PDM_VDD_EN`) after the M5PM1 boost | ESP32-S3 I2S in PDM RX mode, right slot |
| BMI270 IMU | system I²C, 0x68 (`hal::i2c::kAddrImu`) | needs Bosch's ~8 KB configuration blob loaded at init (BSD-3-Clause) |

## 2. HAL

One header each in `main/hal/`, the device version beside it and the browser
version in `web/hal/`. All non-blocking; nothing allocates per call.

```cpp
namespace hal::led {      // RGB status LED
esp_err_t init();                            // green / blue as outputs, off
void set(uint8_t r, uint8_t g, uint8_t b);   // a channel is on at >= 128
void off();                                  // all off; red back to M5PM1
}
namespace hal::buzzer {
esp_err_t init();
void tone(int hz, int ms);   // replaces a tone already playing; hz <= 0 is silence
void stop();
bool busy();
}
namespace hal::mic {
esp_err_t start(int sample_rate = 16000);   // powers the mic (PYG12) and starts I2S PDM
bool running();
int  read(int16_t* out, int max);           // samples available now, mono; never waits
int  level();                               // 0..1000: the last ~50 ms, -70..-10 dBFS
void stop();                                // stops I2S and cuts the mic's power
}
namespace hal::imu {
struct Sample { float ax, ay, az; float gx, gy, gz; };   // m/s², deg/s, screen axes
esp_err_t init();                           // loads the BMI270 config, then suspends it
bool ready();
bool read(Sample& out);                     // for the app in front; the first read wakes it (~50 ms)
bool readAccel(float& ax, float& ay, float& az);   // for Auto orientation; the gyroscope stays off
void release(User who);                     // User::App, User::Auto; off when neither uses it
bool inUse(User who);
}
```

- Axes are the screen's: x right, y down, z out of the screen, so code above
  the HAL never thinks about how the chip is mounted. The accelerometer reads
  the reaction to gravity: flat and face up is z = +9.81 m/s², upright in
  portrait is y = -9.81. The gyroscope is the turn by the right-hand rule in
  the same axes: gx > 0 while the top edge turns towards the viewer, gy > 0
  while the right edge does, gz > 0 counter-clockwise as the viewer sees the
  screen (the browser's `rotationRate` with y flipped). The chip's mounting is
  one table (`hal/sensor_math.h`), from what a device showed: the chip's x points
  down the screen, its y to the left and its z into the screen.
- The microphone level is on a dB scale (0 at -70 dBFS, 1000 at -10 dBFS):
  the PDM mic's output is low, and a log scale keeps both a quiet room and
  speech on the bar. It is computed the same way in the browser.
- The red channel: M5PM1 normally owns it. `hal::led` takes it only while an
  owner has set a colour, and gives it back on `off()`.
- The microphone stays powered only between `start()` and `stop()`.

## 3. Lua, API level 2

`kLuaApiLevel` goes to 2. Level 1 apps run unchanged.

| Binding | Returns |
|---|---|
| `led.set(r, g, b)`, `led.off()` | `true` |
| `buzzer.tone(hz [, ms])`, `buzzer.stop()` | `true` |
| `imu.read()` | `ax, ay, az, gx, gy, gz` |
| `mic.level()` | 0..1000 (the mic runs while the app is in front and has called it in the last second) |
| `sys.ms()` | milliseconds since boot, to pace readings (added in building it: a tick is not a fixed time) |

A refusal is `nil` and `"permission"`, `"denied"`, `"asking"` or
`"unavailable"`.

- An app lists what it uses in `app.txt`: `uses = led, buzzer, imu, mic`
  (like `net`). A binding the manifest does not list returns `nil, "permission"`.
- The microphone also needs the user's yes, once per app, on the device: the
  first `mic.level()` opens a page with the app's name on a line of its own,
  "이 앱이 마이크를 사용하려고 합니다" and 거부 / 허용, which take a tap only once
  the page has reached the panel. The answer is kept in NVS, under a hash of
  the app id with the id itself in the value. Back from the prompt is a no
  until the app is opened again. Deleting the app in the store forgets the
  answer; 설정 → 권한 (milestone 2) will change it.
- The parts answer only while the app is in front (from `on_show` to
  `on_hide`), so a finalizer or `on_hide` cannot turn one on after the host
  has turned it off, nor open the prompt over the next screen.
- The catalog shows `uses` before install, as it shows `net`.
- When the app leaves the front, the host turns its LED off, stops its tone,
  stops the microphone and puts the IMU to sleep; the microphone and the IMU
  also stop a second after the app last read them.
- Samples: `apps/level` (imu, led, buzzer) and `apps/sound` (mic).

## 4. In the emulator

| Part | In the page |
|---|---|
| LED | a dot on the device frame beside the screen, in the colour set (the one place the page shows colour: it is the hardware's); the red channel follows the same on/off rule |
| Buzzer | Web Audio square wave at the frequency, with a `Sound` on/off word (off until the first tap on the page, as browsers require) |
| Microphone | `getUserMedia`, mono, resampled to the requested rate; the browser asks first; a `Microphone` word shows whether it is on and its level |
| IMU | a `Motion` pane: drag a dot to tilt (pitch and roll), `Shake`, `Flat`; on a phone, the phone's own motion when the user allows it |
| Battery | a `Battery` slider, 3.30 to 4.20 V, with `Full` · `Low` · `Empty`; the firmware's percentage follows (the browser's battery was a fixed 3.99 V before) |

The firmware sees the same HAL calls and values either way.

## 5. A test page

설정 → 시스템 상태 → `하드웨어 점검`: buttons for red, green, blue and off; a
beep at 1, 2 and 4 kHz; a live microphone level bar; the six IMU values with a
tilt dot. It is how each driver is checked on the device (§7) and the first
thing the emulator's controls drive.

## 6. Left for later (decide one by one)

- System uses: the LED for "update available" or "battery low"; a key click
  (off by default); wake on a shake once deep sleep exists; page turns by tilt
  in the reader.
- A recording API (`mic.read`) and an app that uses it (memo with voice).

## 7. Risks and checks

- Pins: each driver first runs on the test page; a wrong pin shows there, not
  in an app.
- Flash: the BMI270 blob (~8 KB) and the I2S PDM driver; the image has about
  250 KB left in its slot. Measured in the PR that adds them.
- Power: the IMU in its low-power mode between reads; the microphone powered
  only while recording.
- The BMI270 configuration blob is Bosch's, BSD-3-Clause: listed in
  `docs/THIRD_PARTY.md`.

## 8. Order

1. HAL + device drivers + browser versions + the test page (no Lua yet).
2. Lua level 2 bindings, `uses`, the microphone prompt, the catalog.
3. Whatever of §6 is chosen.

## 9. Tests

- Host: the IMU's axis mapping and the level computation as pure functions.
- Device: the test page: each LED colour, three tones, the mic level rising
  with speech and falling to near zero in a quiet room, the IMU's z near
  9.8 m/s² flat on a table and x / y following a tilt.
- Emulator: the same page driven by the page's controls.
