---
title: "Design: LEAF OS in the browser (WebAssembly emulator)"
description: "How the LEAF OS firmware builds to WebAssembly with Emscripten: the browser HAL, the SD card, the page and what differs from the device."
nav_order: 1
nav_title: "Browser emulator"
---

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
| touch, keys | the page reports pointer and the A/B buttons (arrow keys too); clamping and long-press / repeat timing as on the device. Presses are queued, so a click shorter than a 16 ms tick still arrives as Down then Up |
| NVS | `localStorage` (`leafos.nvs.*`). On GitHub Pages that storage belongs to `jonpark0.github.io`, which every project page of the account shares |
| SD card | `/sd`, kept in IndexedDB; seeded with the sample books, the Lua apps and `/sd/.wifi.txt`. The page can take the card out and put it back (`leaf_card_set`): while it is out the firmware sees `NoCard`, exactly as when the card-detect line drops |
| Wi-Fi | a simulated station on the browser's own connection; a scan lists three fixed open networks, so the emulator never asks for (and never stores) a Wi-Fi password |
| HTTP | `fetch()`: the catalog and update feed are on the same site; a Lua app's API must allow CORS |
| RTC | the browser's local clock (설정 → 시간 offsets it for the session) |
| power | the front-light is a glow drawn by the page; the battery voltage is the page's `Battery` slider (`leaf_battery_set`, 3.99 V until it is moved), with the device's percentage curve; 전원 끄기 leaves the last image, as e-paper does |
| LED | the page draws the status LED beside the screen in the colour set (each channel on or off, as on the device) |
| buzzer | a square wave through Web Audio while `Sound` is on; `busy()` keeps the device's timing either way |
| microphone | `getUserMedia` (the browser asks first), mono, resampled to the requested rate; the level is computed from those samples as on the device |
| IMU | the `Motion` pane, or a phone's own motion: the page sends readings in the screen's axes with `leaf_imu_set`; before the first, the device lies flat |
| OTA | the update screen reads the feed and compares versions; installing stops with "업데이트하지 못했습니다: task", because the updater runs on a task of its own and the browser has none |
| tasks | none: the loop yields to the page each 16 ms tick (Asyncify), so blocking calls such as `http.get` block as on the device. Before a request the pending screen changes are flushed, as the device's render task would show them while the UI task waits |

## 3. The page (`web/shell`)

A working screen in the Palnarium Tools style (the maintainer's design
system for tools: paper and ink, words for controls, hairlines instead of
boxes, Exo 2 / Pretendard at 300, JetBrains Mono for code, square corners, a
Dark theme). English, as Palnarium tools are; the firmware on the screen keeps
its own language.

- Toolbar: `Add Books`, `Save PNG`, `Settings`, `About`, the storage status
  words and `GitHub`; words that do not fit move into `More`.
- Device pane: the 480 x 800 screen with the side keys as the words `A` and
  `B` where the real keys sit, `Keys` for the keyboard and gesture hints, and
  loading, errors and power-off in place of the screen. `Rotate`
  turns the drawn device (portrait, its right edge up, its left edge up) and
  reports that pose to the motion sensor; what the firmware shows is its own
  setting.
- Files pane: the SD card as a file list (folders first, dot-files hidden
  unless asked): `Upload` and drops into the folder shown, `Download`,
  `Rename`, `Delete` (asks first; folders go with their contents), `New
  Folder`, and `Eject Card` / `Insert Card`. It re-lists after each save, so
  files the firmware writes (reading positions, app state, installed apps)
  show up.
- Console pane: the firmware's log lines (its serial output), `Copy`,
  `Clear`, `Hide`; splitters between the panes.
- Motion pane: a tilt pad (drag the dot, or the arrow keys), `Flat`,
  `Upright` (as the device is drawn), `Shake`, `Use Device Motion` on a phone, the six readings, and
  the `Battery` slider with `Full` · `Low` · `Empty`.
- The device frame shows the status LED beside the screen and a microphone
  word with its level while the firmware listens; `Sound` in the toolbar
  (and in Settings) plays the buzzer through the computer. When the window is too
  narrow for the side panes (768 px and below, or measured), they sit behind
  a `Device · Files · Console` word tab bar.
- Settings: theme, the full-refresh flash, `Reset Layout`, `Fonts and
  Languages`, and `Erase Card and Settings`. About: what this is and how it
  differs from the device.
- Fonts and Languages: the SD-card font set and the sample language packs,
  in four groups (Korean fonts; Japanese; Chinese, Simplified; Chinese,
  Traditional), each installed onto the card with its files checked by
  SHA-256, then chosen on the device in 설정 → 언어 and 설정 → 화면 / 글꼴
  (a restart applies them; on the page that is a reload).
- Files dropped anywhere on the page go to `/sd/Books`. The SD card is kept
  in IndexedDB and saved by one tab at a time; erasing in one tab tells the
  others.

## 4. Build and publishing

- `emcmake cmake -S web -B build/web && cmake --build build/web` (Emscripten
  4.0.10, the `emscripten/emsdk` image) writes the page to `build/web/site/`.
- CI builds it for every pull request ("Web build"), so a change that breaks
  the browser build shows up there.
- `web/tools/build_sd_extras.py` makes those groups: the font set of
  `docs/LANGUAGE_PACKS.md` (30 files, about 30 MB) with `tools/fontgen`, from
  Google Fonts' files at a pinned commit, checked by SHA-256, plus the
  sample packs and the fonts' OFL texts; `pages.yml` runs it in its own job
  and publishes it at `/emulator/sd-extras/`. Without it the page says fonts
  and languages are not part of the build.
- `pages.yml` builds it next to the catalog and the update feed and publishes
  it at `/emulator/`. It runs on every push to `main` that touches the
  firmware, the apps, `web/` or the sample books. If the emulator does not
  build, the catalog and the feed are still published (without `/emulator/`
  until the next deploy).
- Releases (`v*` tags) do not wait for the browser build; pull requests and
  `main` do.
- cJSON and miniz's tinfl are downloaded at pinned versions, checked by
  SHA-256, with three attempts.
- GitHub Pages lets a browser keep any file for 10 minutes and sends no
  other cache headers. So that a visit just after a deploy never pairs files
  from two builds, `index.html` is written with the version in its asset URLs
  (`style.css?v=…`, `leaf.js?v=…`), and `leaf.js` asks for `leaf-os.js`, `.wasm`
  and `.data` with the same query.

## 5. Fidelity

What matches the device: every screen, the layout and fonts, the refresh
policy's choice of full or partial, gestures, Lua apps, settings that persist,
the reader's position files.

What does not:

- Refreshes are instant; the device takes about 0.7 s (partial) and 4 s (full).
- Fonts on the SD card are not in the seed: until a group from Fonts and
  Languages is installed, Japanese and Chinese text shows blank, as on a
  device with no SD fonts.
- The scan list and signal strength are fixed values; the battery is what
  the page sets, and it never charges or drains.
- A Lua app whose API does not allow cross-origin requests fails with
  "offline"-like errors in the browser only.
- The C library clock is the browser's real UTC clock (`sys.now()` in Lua);
  on the device it holds local time as if it were UTC. 설정 → 시간 moves the
  status bar's clock for the session, not `sys.now()`.

## 6. Tests

- CI: the web build, for every pull request.
- In Chromium (Playwright): boot to home; open a book and turn a page; swipe up
  from the reader to home; pull down for quick settings; open 설정 and the
  weather app. The serial log matches the device's.
