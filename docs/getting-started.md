---
title: "Getting started: install LEAF OS on the M5Stack PaperMono-Lite"
description: "Flash a LEAF OS release onto the M5Stack PaperMono-Lite, prepare the SD card, join Wi-Fi, update over the air, or build the firmware and the browser emulator from source."
nav_order: 2
nav_title: "Getting started"
---

# Getting started
{: .no_toc }

1. TOC
{:toc}

## Try it first

The [emulator](https://jonpark0.github.io/leaf-os/emulator/) runs the firmware
from `main` in the browser, with an SD card you can fill. Tap the screen; `A` and
`B` beside it are the side keys.

## What you need

- An M5Stack PaperMono-Lite (SKU C153-Lite) and a USB-C data cable.
- A microSD card formatted FAT32, for books, apps, fonts and language packs.
- `esptool` (`pip install esptool`), or ESP-IDF 5.5 if you build from source.

## Install a release

Each [release](https://github.com/JonPark0/leaf-os/releases) has these files:

| File | Use |
|---|---|
| `leaf-os-<tag>-full.bin` | First install, written at `0x0`. Erases saved settings and Wi-Fi. |
| `leaf-os-<tag>-update.zip` | Update that keeps settings, written with `@flash_args` |
| `leaf-os-<tag>-sd.zip` | SD card root: the Lua apps and sample language packs |
| `leaf-os-<tag>-elf.zip` | Debug symbols |
| `SHA256SUMS` | Checksums |

1. Put the device in download mode: hold the power button for about 2 s until the
   red LED flashes, then release it. After the first flash, USB reset usually works
   without the button.
2. Write the full image:

   ```bash
   esptool.py --chip esp32s3 write_flash 0x0 leaf-os-<tag>-full.bin
   ```

3. The device restarts into the home screen.

## Prepare the SD card

Unzip `leaf-os-<tag>-sd.zip` to the card's root. Then add books:

| Path | Holds |
|---|---|
| `/Books/` (or the root) | `.epub` and `.txt` books, shown under 책 / Books |
| `/apps/<id>/` | Lua apps; the app store installs here |
| `/fonts/` | reader and system fonts (`.m5f`), see [Language packs and fonts](LANGUAGE_PACKS.md) |
| `/lang/` | language packs (`.lang`) |

The card can go in and out while the device runs.

## Join Wi-Fi

설정 → Wi-Fi scans for networks; tap one and type its password. Joined networks
are kept in `/sd/.wifi/known.txt` (`ssid`, a tab, `password`, one per line).

LEAF OS goes back to the network it last joined. When that one is out of reach,
it joins the strongest saved network in range on its own, and looks again every
10 minutes while it is offline, so moving between home and the office needs no
taps.

Without the keyboard: put the network name on line 1 and the password on line 2
of `/sd/.wifi.txt`. On a start with no saved network, LEAF OS copies it into
its settings.

## Update

From v0.3.0 on, the device updates itself: 설정 → 펌웨어 업데이트 checks
`https://jonpark0.github.io/leaf-os/firmware/v1/latest.json`, downloads the
image and restarts into it. A new image that fails to start rolls back to the
previous one.

Devices on v0.2.0 or older need the v0.3.0 `-update.zip` once, since it carries a
new bootloader:

```bash
unzip leaf-os-v0.3.0-update.zip -d update && cd update
esptool.py --chip esp32s3 write_flash @flash_args
```

## Change the language

설정 → 언어 / Language, then restart (설정 shows 재시작하여 적용). Korean and
English are built in; Japanese and Chinese need their pack and font on the card.

## Build from source

The firmware needs **ESP-IDF 5.5.x** (developed against 5.5.5); the top-level
`CMakeLists.txt` refuses other minor versions. arduino-esp32, M5Unified, M5PM1
and M5IOE1 come in as managed components.

```bash
git clone https://github.com/JonPark0/leaf-os && cd leaf-os
idf.py set-target esp32s3
idf.py reconfigure          # resolves the managed components
idf.py build
idf.py -p <PORT> flash monitor
```

To replace only the app and keep settings, write the boot-slot data with it. After
an over-the-air update the device runs from the second slot, so writing the app
alone at `0x10000` would not change what runs:

```bash
esptool.py --chip esp32s3 write_flash 0xe000 build/ota_data_initial.bin 0x10000 build/leaf_os.bin
```

### The emulator

Everything except `main/hal/` and the panel driver also builds for the browser,
with Emscripten (CI uses the `emscripten/emsdk:4.0.10` image):

```bash
emcmake cmake -S web -B build/web
cmake --build build/web
python3 -m http.server -d build/web/site 8000
```

See [the emulator's design note](design/web-emulator.md) for what is simulated.

### Host tests

The parsers, text layout, gestures, manifest and other host-clean code have
tests that build with any C++17 compiler:

```bash
cmake -S tests -B build/host
cmake --build build/host
ctest --test-dir build/host --output-on-failure
```

### Releases

Pushing a `v*` tag builds the firmware in CI and publishes a GitHub release
(`.github/workflows/release.yml`); a tag with a hyphen, such as `v0.2.0-rc1`, is
a pre-release. The firmware takes its version from `git describe`, shown under
설정 → 정보.
