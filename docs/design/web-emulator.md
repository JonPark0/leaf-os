# LEAF OS in the browser

Status: design and first version, 2026-11-30.

## Goal

Run the current firmware in a web page, so a change can be tried without the
device and anyone can see LEAF OS without one:
`https://jonpark0.github.io/leaf-os/emulator/`, rebuilt from `main` on every
firmware change.

"The current firmware" means its own source code, not the `.bin`. Running the
binary would need an ESP32-S3 emulator plus models of the SSD1677 panel, the
FT6336G touch controller and the M5PM1 / M5IOE1 chips, compiled to
WebAssembly: a project of its own, and slow. The source is laid out for this
instead: only `main/hal/` calls ESP-IDF, and `core::Kernel` already allows a
single-threaded host to drive its two steps. So the browser build compiles
everything else unchanged and swaps the HAL.

Out of scope: emulating the panel's waveforms and refresh times, battery
behaviour, OTA installs, real Wi-Fi scanning.

## 1. What is shared

| From the firmware, unchanged | Browser replacement (`web/`) |
|---|---|
| `main/core`, `gfx`, `ui`, `book`, `apps` (all screens, the reader, the Lua host), `appstore`, `ota`, `components/lua` | `main/hal/*.cpp` → `web/hal/*.cpp` (same headers) |
| `main/main.cpp`: `leafBoot()` | `app_main` → `web/main_web.cpp` (boot, then `stepInput()` / `stepRender()` in one loop) |
| `assets/font_ui.m5f`, `icons.m5i` | linked with `EMBED_FILES` → packed with `--embed-file` (`web/assets_web.cpp`) |
| `components/ssd1677_otp` API | `web/ssd1677_web.cpp`: RAM planes → portrait RGBA for the page |
| ESP-IDF's cJSON, the ROM's tinfl | the same libraries at pinned versions, checked by hash |

The firmware side needed one refactor: the boot sequence moved out of
`app_main` into `leafBoot()`, and the embedded-file symbols behind
`assets::uiFont()` / `uiIcons()`.

## 2. The browser HAL

| Module | In the browser |
|---|---|
| display | full and partial refreshes go to the page with their kind; the page flashes on a full one |
| touch, keys | the page reports pointer and the A/B buttons (arrow keys too); clamping and long-press / repeat timing as on the device |
| NVS | `localStorage` (`leafos.nvs.*`) |
| SD card | `/sd`, kept in IndexedDB; seeded with the sample books, the Lua apps and `/sd/.wifi.txt` |
| Wi-Fi | a simulated station on the browser's own connection; three fixed networks in a scan |
| HTTP | `fetch()`: the catalog and update feed are on the same site; a Lua app's API must allow CORS |
| RTC | the browser's local clock (설정 → 시간 offsets it for the session) |
| power | the front-light is a glow drawn by the page; battery fixed at 76 %; 전원 끄기 leaves the last image, as e-paper does |
| OTA | the update screen reads the feed; installing reports "not available in the browser" |
| tasks | none: the loop yields to the page each 16 ms tick (Asyncify), so blocking calls such as `http.get` block as on the device |

## 3. The page (`web/shell`)

The 480 x 800 screen in a device frame with the side keys, a log panel showing
the firmware's log lines (the serial output), "책 넣기" to copy `.txt` / `.epub`
files onto the card, and "초기화" to clear what the page stored. Korean or
English from the browser's language.

## 4. Build and publishing

- `emcmake cmake -S web -B build/web && cmake --build build/web` (Emscripten
  4.0.10, the `emscripten/emsdk` image) writes the page to `build/web/site/`.
- CI builds it for every pull request ("Web build"), so a change that breaks
  the browser build shows up there.
- `pages.yml` builds it next to the catalog and the update feed and publishes
  it at `/emulator/`. It runs on every push to `main` that touches the
  firmware, the apps, `web/` or the sample books.

## 5. Fidelity

What matches the device: every screen, the layout and fonts, the refresh
policy's choice of full or partial, gestures, Lua apps, settings that persist,
the reader's position files.

What does not:

- Refreshes are instant; the device takes about 0.7 s (partial) and 4 s (full).
- Fonts on the SD card are not in the seed (the font sources are not in the
  repository), so Japanese and Chinese text shows blank, as on a device with
  no SD fonts.
- The scan list, signal strength and battery are fixed values.
- A Lua app whose API does not allow cross-origin requests fails with
  "offline"-like errors in the browser only.

## 6. Tests

- CI: the web build, for every pull request.
- In Chromium (Playwright): boot to home; open a book and turn a page; swipe up
  from the reader to home; pull down for quick settings; open 설정 and the
  weather app. The serial log matches the device's.
