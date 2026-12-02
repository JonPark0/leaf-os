# LEAF OS

**LEAF** — *Lightweight/Lua EPD Application Framework.* An open-source e-reader
OS for the M5Stack PaperMono-Lite (SKU C153-Lite, ESP32-S3 with a 480 × 800
e-paper touch screen), built on ESP-IDF 5.5.

**Documentation: https://jonpark0.github.io/leaf-os/** ·
**Emulator: https://jonpark0.github.io/leaf-os/emulator/** ·
[한국어](https://jonpark0.github.io/leaf-os/ko/)

<p>
  <img src="docs/assets/screens/en/home.png" alt="Home screen" width="160">
  <img src="docs/assets/screens/en/reader.png" alt="Reading an EPUB book" width="160">
  <img src="docs/assets/screens/en/store.png" alt="The app store" width="160">
  <img src="docs/assets/screens/en/level.png" alt="The Level app" width="160">
</p>

- **Reading**: EPUB and TXT from the SD card, a bookshelf, your place kept per book,
  text size, margins, line spacing and fonts.
- **System**: home, file manager, Wi-Fi with saved networks, NTP time, quick
  settings (pull down) and go home (swipe up), refresh handling for e-paper.
- **Lua apps** from an app store on the device: drawing, storage, HTTP to declared
  hosts, JSON, and at API level 2 the status LED, buzzer, motion sensor and
  microphone, each declared and the microphone asked for.
- **Updates over Wi-Fi** with rollback, from v0.3.0.
- **Languages**: Korean and English built in; Japanese and Chinese from packs on
  the SD card.
- **Browser emulator**: the same sources built to WebAssembly.

## Install

Flash a [release](https://github.com/JonPark0/leaf-os/releases): hold the power
button about 2 s until the red LED flashes (download mode), then

```bash
esptool.py --chip esp32s3 write_flash 0x0 leaf-os-<tag>-full.bin
```

and unzip `leaf-os-<tag>-sd.zip` to the SD card. After that, 설정 → 펌웨어
업데이트 keeps it current. See
[Getting started](https://jonpark0.github.io/leaf-os/getting-started.html) for
the SD card, Wi-Fi and updating older devices.

## Build

ESP-IDF **5.5.x** (developed against 5.5.5; `CMakeLists.txt` refuses other
minor versions). arduino-esp32, M5Unified, M5PM1 and M5IOE1 come in as managed
components (`main/idf_component.yml`).

```bash
idf.py set-target esp32s3
idf.py reconfigure          # resolves managed components -> dependencies.lock
idf.py build
idf.py -p <PORT> flash monitor
```

The browser build (Emscripten; CI uses `emscripten/emsdk:4.0.10`):

```bash
emcmake cmake -S web -B build/web
cmake --build build/web
python3 -m http.server -d build/web/site 8000
```

Host tests (any C++17 compiler):

```bash
cmake -S tests -B build/host
cmake --build build/host
ctest --test-dir build/host --output-on-failure
```

CI builds the firmware, the browser version, the host tests, the Lua apps and
the app catalog on every pull request. Pushing a `v*` tag publishes a release;
`main` publishes the documentation, the app catalog, the update feed and the
emulator to GitHub Pages.

## Documentation

| | |
|---|---|
| [Getting started](docs/getting-started.md) | install, SD card, Wi-Fi, updates, building |
| [Using LEAF OS](docs/guide.md) | screens, gestures, reader, apps, settings |
| [Lua app kit](docs/APP_KIT.md) | writing apps, the API, the catalog |
| [Language packs and fonts](docs/LANGUAGE_PACKS.md) | adding languages and CJK fonts |
| [Architecture](docs/ARCHITECTURE.md) · [UI](docs/UI.md) | layers, e-paper driver, kernel, widgets |
| [Design notes](docs/design/) | one per feature |
| [Roadmap](docs/ROADMAP.md) · [History](docs/HISTORY.md) | what is next, and how it got here |

The same pages, with search, are on the
[documentation site](https://jonpark0.github.io/leaf-os/).

## Repository layout

```
components/ssd1677_otp/   SSD1677 e-paper driver (partial-mono / full-mono / 4-gray)
components/lua/           Lua 5.4 core
main/hal/                 platform drivers and services, the only code calling ESP-IDF / FreeRTOS
main/core/                display manager, framebuffer, kernel, settings, i18n
main/gfx/                 fonts, icons, text layout, pagination
main/ui/                  widgets, screens, status bar, gestures
main/book/                TXT / EPUB parsers (also build on the host)
main/apps/                home, settings, reader, files, store, Lua app host
main/appstore/, main/ota/ app catalog client, firmware updater
apps/                     SD Lua apps, published to the on-device app catalog
web/                      browser HAL and the emulator page (Emscripten)
tools/                    fontgen, icongen, langgen, the catalog and release scripts
tests/                    host tests
docs/                     the documentation site (Just the Docs)
examples/                 sample books, also on the emulator's SD card
```

## License

MIT, see `LICENSE`. Bundled fonts, icons and libraries keep their own licenses,
listed in `docs/THIRD_PARTY.md`.
