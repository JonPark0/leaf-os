# Landscape on Every Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every LEAF OS screen works in portrait and landscape, chosen by a setting or by the motion sensor.

**Architecture:** One header (`main/core/orientation.h`) owns the current orientation and the mapping between the turned screen and the panel. The framebuffer takes the turned size; `DisplayManager` maps on packing and the kernel maps touches. Apps split "create" from "place" (`App::onLayout`), and the kernel calls the second part again after a turn.

**Tech Stack:** C++ (gnu++23 on ESP-IDF 5.5, C++17 for host tests), Lua 5.4, Emscripten 4.0.10, Playwright for emulator checks.

**Spec:** `docs/design/landscape.md`

## Global Constraints

- Portrait is 480 x 800, landscape 800 x 480. The default stays portrait, and portrait screens must not change by a pixel, apart from the new setting rows.
- A turn is one `RefreshHint::Page` refresh, needs no restart, and waits while a finger is down.
- Upside-down portrait, two text columns and per-app or per-book settings are out of scope.
- The Lua API level stays 2. An app without `rotate = yes` always runs in portrait.
- Every text goes through `core/i18n.h` (ko, en) and keeps working with the sample language packs.
- No text gets smaller to fit; what does not fit is paged.
- Each stage below is one pull request. The next stage starts after the previous one is merged.
- Record the firmware size from CI ("Firmware build") in every pull request.

## Review Focus

1. Turning while the finger is down, or in the same tick as opening or closing an app: no tap lands on a control at the old place. (Task 3)
2. A list or a text page that is not on its first page when the screen turns: what was at the top stays visible. (Task 3)
3. Turning with half-typed text in the Wi-Fi password field: the text survives. (Task 8)
4. Opening an old portrait-only SD app from a landscape screen, and coming back: each in its own orientation, one refresh each way. (Task 10)
5. Shaking, or laying the device flat, with Auto on: no turn. (Task 13)

## Checks used by every task

Host tests:

```bash
cmake -S tests -B build/host && cmake --build build/host -j8 && ctest --test-dir build/host --output-on-failure
```

Emulator build (emsdk 4.0.10 active):

```bash
emcmake cmake -S web -B build/web && cmake --build build/web -j8
```

Emulator check (from Task 5): `node web/tests/orientation.cjs build/web/site` prints one `ok` line per screen and exits 0.

---

## Stage 1: the turn itself, home, quick settings and lists

### Task 1: The orientation and its mapping

**Files:**
- Create: `main/core/orientation.h`, `tests/test_orientation.cpp`
- Modify: `tests/CMakeLists.txt` (new target `test_orientation`, test name `orientation`)

**Interfaces:**
- Produces, in `namespace core`:
  - `enum class Orientation : uint8_t { Portrait = 0, Landscape = 1, LandscapeFlipped = 2 };`
  - `struct Point { int x, y; };`
  - `constexpr int kPanelW = 480, kPanelH = 800;`
  - `constexpr int widthOf(Orientation)`, `constexpr int heightOf(Orientation)`
  - `constexpr Point toPanel(Orientation, int x, int y)`, `constexpr Point fromPanel(Orientation, int px, int py)`
  - `constexpr Rect toPanel(Orientation, Rect)`
  - `void toScreenAxes(Orientation, float& x, float& y)`: a vector in portrait screen axes to the turned ones
  - `Orientation orientation()`, `void setOrientation(Orientation)`, `int screenW()`, `int screenH()`: the one current value, a `std::atomic`

- [ ] **Step 1: Write the failing tests**

```cpp
TEST(panel_corners) {
    EXPECT_TRUE(eq(toPanel(Orientation::Portrait, 0, 0), {0, 0}));
    EXPECT_TRUE(eq(toPanel(Orientation::Landscape, 0, 0), {479, 0}));
    EXPECT_TRUE(eq(toPanel(Orientation::Landscape, 799, 479), {0, 799}));
    EXPECT_TRUE(eq(toPanel(Orientation::LandscapeFlipped, 0, 0), {0, 799}));
    EXPECT_TRUE(eq(toPanel(Orientation::LandscapeFlipped, 799, 479), {479, 0}));
}
TEST(panel_round_trip);      // every orientation, every 7th pixel: fromPanel(toPanel(p)) == p
TEST(rect_covers_its_pixels); // {10, 20, 30, 40}: toPanel(rect) is the bounding box of its mapped pixels
TEST(upright_reads_up_the_screen) {
    float x = 9.8f, y = 0;  toScreenAxes(Orientation::Landscape, x, y);
    EXPECT_TRUE(near(x, 0) && near(y, -9.8f));
    x = -9.8f; y = 0;       toScreenAxes(Orientation::LandscapeFlipped, x, y);
    EXPECT_TRUE(near(x, 0) && near(y, -9.8f));
}
```

- [ ] **Step 2: Run the host tests.** Expected: `orientation` does not compile (no header).
- [ ] **Step 3: Implement the header** from the spec's mapping table. Landscape axes: `x' = y, y' = -x`; flipped: `x' = -y, y' = x`. Rects map two opposite corner pixels.
- [ ] **Step 4: Run the host tests.** Expected: all pass.
- [ ] **Step 5: Commit** `Add the screen orientation and its mapping to the panel`

### Task 2: A canvas that can turn

**Files:**
- Modify: `main/core/framebuffer.{h,cpp}`, `main/core/display_manager.{h,cpp}`, `main/ui/metrics.h`, `main/ui/screen.cpp`, `main/ui/gesture.h`, and every user of `Framebuffer::kW/kH` and `metrics::kScreenW/kScreenH`
- Test: `tests/test_orientation.cpp`

**Interfaces:**
- Consumes: Task 1
- Produces:
  - `Framebuffer::width()/height()` return `core::screenW()/screenH()`; `kW` and `kH` are removed, `kPixels` stays
  - `ui::metrics::screenW()`, `ui::metrics::screenH()` replace the constants
  - `void DisplayManager::beginTurn(Orientation)`: waits until no packing runs, blocks `flush()`, sets the orientation
  - `void DisplayManager::endTurn()`: unblocks and calls `invalidateAll(RefreshHint::Page)`

- [ ] **Step 1: Write the failing test** in `test_orientation.cpp`: with `setOrientation(Landscape)`, a `Framebuffer` reports 800 x 480, `setPixel(799, 479, kBlack)` reads back, `setPixel(800, 0, ...)` and `setPixel(0, 480, ...)` change nothing, and `fillRect({790, 470, 50, 50}, kBlack)` blackens exactly 100 pixels. Add `framebuffer.cpp` and a test stub for `hal::sys::allocLarge` and `esp_log.h` to the target.
- [ ] **Step 2: Run the host tests.** Expected: fails on the width.
- [ ] **Step 3: Implement the framebuffer and metrics**, then fix every compile error the removed constants cause. No layout changes yet.
- [ ] **Step 4: Implement the turn in `DisplayManager`.** `uiToRam` becomes `toPanel(rect)` followed by today's formula; `packMonoRegion` and `packGrayFull` read the pixel `fromPanel(o, ry, uy)`. `flush()` sets a `packing_` flag in the critical section that takes the snapshot and clears it before the `ssd1677::refresh*` call and on every early return; while turning it returns and keeps the request pending. `beginTurn` polls with `hal::sys::delayMs(1)`.
- [ ] **Step 5: Run the host tests and the emulator build.** Expected: pass; the emulator looks as before.
- [ ] **Step 6: Commit** `Let the framebuffer and the panel packing turn`

### Task 3: The kernel turns the screen

**Files:**
- Modify: `main/apps/app.h`, `main/apps/page_app.{h,cpp}`, `main/core/kernel.{h,cpp}`, `main/ui/widget.h`, `main/ui/screen.{h,cpp}`, `main/ui/widgets/list_view.{h,cpp}`, `main/ui/widgets/text_view.{h,cpp}`
- Test: `tests/test_ui.cpp`, `tests/test_gesture.cpp`

**Interfaces:**
- Consumes: `DisplayManager::beginTurn/endTurn`, `core::fromPanel`
- Produces:
  - `virtual void App::onLayout() {}` and `virtual bool App::supportsLandscape() const { return false; }`
  - `void PageApp::onLayout() override`: places the back button and the title; subclasses call it first
  - `void Kernel::setWantedOrientation(core::Orientation)`: queued, applied at the top of a tick with no finger down
  - `virtual void Widget::onResized() {}`: called by `setBounds` when the width or height changed
  - `int ui::pageAfterResize(int page, int old_rpp, int new_rpp)` in `ui/text_wrap.h`

- [ ] **Step 1: Write the failing tests**

```cpp
TEST(list_keeps_its_first_row_after_a_resize) {
    EXPECT_EQ(pageAfterResize(0, 12, 6), 0);
    EXPECT_EQ(pageAfterResize(1, 12, 6), 2);   // row 12 was first: page 2 starts with it
    EXPECT_EQ(pageAfterResize(3, 6, 12), 1);   // row 18 is on page 1 (12..23)
    EXPECT_EQ(pageAfterResize(2, 0, 5), 0);    // nothing was shown yet
}
TEST(gestures_at_480_high);   // setZones(34, 480): swipe up from y = 470 to 400 fires SwipeUp; y = 430 is the app's
```

- [ ] **Step 2: Run the host tests.** Expected: `pageAfterResize` is missing.
- [ ] **Step 3: Implement the widgets' part.** `ListView::onResized` uses `pageAfterResize`; `TextView::onResized` lays out again and shows the page holding the line that was first.
- [ ] **Step 4: Implement the kernel's part.** One helper turns for an app (`supportsLandscape() ? wanted : Portrait`), resets the gesture arbiter, sets the status bar bounds, and calls `onLayout` when the app was last placed at another size. Order: push = turn, `onCreate`, `onLayout`, `onResume`; pop and home = turn, `onLayout`, `onResume`. A turn in place = turn, `onLayout`, `screen()->invalidateAll()`. `endTurn()` runs after that tick's `paint`. Map touch points with `fromPanel` right after `hal::touch::read`.
- [ ] **Step 5: Add a layout check.** After every `onLayout`, `Screen::warnOutside()` logs `W layout: '<app id>' widget outside the screen (x,y wxh)` for each visible widget not fully inside it.
- [ ] **Step 6: Run the host tests and the emulator build.** Expected: pass; every screen is still portrait.
- [ ] **Step 7: Commit** `Turn the screen from the kernel and lay apps out again`

### Task 4: The setting

**Files:**
- Modify: `main/core/settings.{h,cpp}`, `main/core/i18n.h`, `main/main.cpp`, `main/apps/app_quick/app_quick.{h,cpp}`, `tools/langgen/samples/*.lang`

**Interfaces:**
- Consumes: `Kernel::setWantedOrientation`
- Produces: `enum class OrientationSetting { Portrait = 0, Landscape = 1, LandscapeFlipped = 2, Auto = 3 };`, `Settings::orientation()`, `Settings::setOrientation(OrientationSetting)` (NVS key `orient`, an unknown value reads as Portrait), and `void apps::stepOrientation()` / `const char* apps::orientationName()` in `main/apps/app_common.h`

- [ ] **Step 1: Add the strings:** `ORIENT_TITLE` "화면 방향" / "Orientation", `ORIENT_AUTO` "자동" / "Auto", `ORIENT_PORTRAIT` "세로" / "Portrait", `ORIENT_LAND` "가로" / "Landscape", `ORIENT_LAND_FLIP` "가로 (반대)" / "Landscape, flipped"; and the three sample packs.
- [ ] **Step 2: Implement the setting and a sixth row in quick settings** above "화면 지우기": name on the left, a button with the value on the right; a tap steps Portrait, Landscape, flipped and back (Auto joins in Task 14). Apply the saved value at boot before `setRootApp`.
- [ ] **Step 3: Check in the emulator:** the value changes on tap and survives a reload. Nothing turns yet.
- [ ] **Step 4: Commit** `Add the screen orientation setting`

### Task 5: The emulator turns, and a check that drives it

**Files:**
- Modify: `web/shell/index.html`, `web/shell/style.css`, `web/shell/leaf.js`, `docs/design/web-emulator.md`
- Create: `web/tests/orientation.cjs`

**Interfaces:**
- Produces: a `Rotate` control (`id="rotate"`) cycling 0, 90 counter-clockwise, 90 clockwise; `node web/tests/orientation.cjs <site dir> [--lang ko|en] [--shots <dir>]`

- [ ] **Step 1: Write the check script.** It serves the site directory, opens it with Playwright, sets the orientation through quick settings, walks a table of screens (name, taps to reach it), and fails on a console line containing `outside the screen`, a page error, or a tap whose target screen does not open. It takes a screenshot per screen with `--shots`.
- [ ] **Step 2: Run it.** Expected: fails, there is no `#rotate`.
- [ ] **Step 3: Implement `Rotate`.** It turns the canvas by CSS, `fitDevice` swaps the panel's width and height, `toPanel` undoes the turn, and the upright pose follows (`setPose(0, 90)` in portrait, roll -90 counter-clockwise, roll 90 clockwise).
- [ ] **Step 4: Run it.** Expected: `ok` for the portrait screens in all three positions of the picture.
- [ ] **Step 5: Commit** `Turn the device in the emulator and add an orientation check`

### Task 6: Home, quick settings and the list screens

**Files:**
- Modify: `app_home`, `app_quick`, `app_settings`, `app_books`, `app_files`, `app_language`, `app_about`, and the store's list page in `app_store` (`.h` and `.cpp`), `web/tests/orientation.cjs`

**Interfaces:**
- Consumes: `App::onLayout`, `supportsLandscape`

- [ ] **Step 1: Add these screens to the check's table for both landscape directions and run it.** Expected: fails, they stay portrait.
- [ ] **Step 2: Move every `setBounds` into `onLayout`** and return true from `supportsLandscape`. Home: 5 columns when `screenW() > screenH()`, else 3, without scanning the SD card again. Quick settings in landscape: two columns of three rows (brightness, Wi-Fi, orientation; clear, status, settings). Fixed widths of 448 become `screenW() - 2 * kMargin`.
- [ ] **Step 3: Run the check** in ko and en, then with a 32 px system font. Look at every screenshot. Expected: all `ok`, portrait screenshots equal to those from `main` apart from quick settings.
- [ ] **Step 4: Commit** `Lay out home, quick settings and the lists in landscape`, then open the stage's pull request.

---

## Stage 2: the other built-in pages

### Task 7: Display and time

**Files:** Modify `app_display`, `app_time` (`.h` and `.cpp`), `docs/UI.md`, `web/tests/orientation.cjs`

- [ ] **Step 1: Add both pages to the check's table.** Expected: fails.
- [ ] **Step 2: Lay them out.** Display gets an orientation row (`apps::stepOrientation`) and in landscape two columns: brightness, system font, system size, orientation; reader font, reader size, list padding, restore. Time: year, month, day; hour, minute, the buttons. Rows are at most `(screenH() - bodyTop() - note height) / 4 - gap` high, never below 48 px.
- [ ] **Step 3: Describe `onLayout` and the two-column rule in `docs/UI.md`.**
- [ ] **Step 4: Run the check** as in Task 6, step 3. Expected: all `ok`.
- [ ] **Step 5: Commit** `Lay out the display and time pages in landscape`

### Task 8: System status, hardware check, store details, update, Wi-Fi, power, microphone question

**Files:** Modify `app_sysinfo`, `app_hwtest`, `app_store`, `app_update`, `app_wifi`, `app_power`, `lua/mic_prompt` (`.h` and `.cpp`), `web/tests/orientation.cjs`

- [ ] **Step 1: Add the pages to the check's table**, and this case: type `abc` in a Wi-Fi password field, turn, show the password, compare the screenshot with one where `abc` was typed after the turn. Expected: fails.
- [ ] **Step 2: Lay them out** as in the spec's table. Password page in landscape: prompt under the header, then one row of field, show, cancel, connect, delete, then the keyboard, 290 px high at the bottom. `showPassword` and `showList` keep their widget sets across `onLayout`.
- [ ] **Step 3: Remove nothing else:** hardware started in `onCreate` or `onResume` must not restart in `onLayout` (microphone, IMU, Wi-Fi scan).
- [ ] **Step 4: Run the check** as in Task 6, step 3. Expected: all `ok`.
- [ ] **Step 5: Commit** `Lay out the remaining system pages in landscape`, then open the stage's pull request.

---

## Stage 3: the reader

### Task 9: The reader in landscape

**Files:** Modify `app_reader` (`.h` and `.cpp`), `main/ui/widgets/reader_settings_popup.cpp`, `web/tests/orientation.cjs`

- [ ] **Step 1: Add to the check:** open `example_ko.epub`, go to page 5, note the first line, turn, and compare: the new page contains that line. Turn back: page 5 again. Expected: fails.
- [ ] **Step 2: Implement.** `kBoxH` becomes `boxH() = screenH() - 60`; `onLayout` places the views and calls `repaginate()` only when the text size changed and the book is loaded. The offset kept across several turns is the one the user last navigated to, so turning back and forth does not drift. The open settings panel stays open and is centred again.
- [ ] **Step 3: Show `LUA_LOADING`'s wording in the reader** before a repagination of a book whose last pagination took over 700 ms.
- [ ] **Step 4: Run the check.** Expected: all `ok`.
- [ ] **Step 5: Commit** `Read in landscape`, then open the stage's pull request with a request for the device's repagination log line.

---

## Stage 4: Lua apps

### Task 10: The `rotate` key

**Files:** Modify `main/appstore/manifest.{h,cpp}`, `main/apps/lua/lua_app.{h,cpp}`, `main/apps/lua/lua_bindings.cpp`, `tools/apps/build_catalog.py`, `docs/APP_KIT.md`, `tests/test_appstore.cpp`

**Interfaces:**
- Produces: `bool AppManifest::rotate = false`; `LuaApp::supportsLandscape()` returns it

- [ ] **Step 1: Write the failing test:** `rotate = yes` and `rotate = YES` parse as true; `no`, an empty value, `1` and a missing key as false.
- [ ] **Step 2: Run the host tests.** Expected: fails.
- [ ] **Step 3: Implement.** `imu.read()` passes accelerometer and gyroscope x and y through `toScreenAxes`. On a turn the host forgets the touch in progress and repaints. `build_catalog.py` rejects values other than `yes` and `no`.
- [ ] **Step 4: Check in the emulator** with a copy of the clock without the key: landscape home, open, portrait, Back, landscape home.
- [ ] **Step 5: Commit** `Let Lua apps say they work in landscape`

### Task 11: The four bundled apps

**Files:** Modify `apps/{clock,weather,sound,level}/{app.txt,main.lua}`, `docs/APP_KIT.md`, `web/tests/orientation.cjs`

- [ ] **Step 1: Add the apps to the check's table.** Expected: fails.
- [ ] **Step 2: Give each app a landscape layout** from `g.w()` and `g.h()`: clock centred; weather with icon and place on the left, temperature and details on the right; sound centred on the height; level with the ring (radius 150) on the left and the numbers on the right. Portrait stays pixel for pixel. Add `rotate = yes` and raise the minor version.
- [ ] **Step 3: Run the check, the Lua syntax check and the catalog build from `ci.yml`.** Expected: pass.
- [ ] **Step 4: Commit** `Lay out the bundled apps in landscape`, then open the stage's pull request.

---

## Stage 5: Auto (needs the IMU's x and y checked on a device)

### Task 12: Sharing the motion sensor

**Files:** Modify `main/hal/hal_imu.{h,cpp}`, `web/hal/hal_imu.cpp`, `main/apps/lua/lua_app.cpp`, `main/apps/app_hwtest/app_hwtest.cpp`; correct `kBmi270Mount` and its test in `tests/test_sensor.cpp` if the device check says so

**Interfaces:**
- Produces, in `hal::imu`: `enum class User { App, Auto };`, `bool read(Sample&)` (App; both sensors), `bool readAccel(float& ax, float& ay, float& az)` (Auto; gyroscope off while App is not using it), `void release(User)` in place of `sleep()`, `bool inUse(User)`

- [ ] **Step 1: Implement.** `PWR_CTRL` is 0x0E with App, 0x04 with Auto alone, suspended with neither.
- [ ] **Step 2: Check in the emulator and by the firmware build:** the hardware check and the level app read as before, also after leaving and returning.
- [ ] **Step 3: Commit** `Share the motion sensor between an app and the system`

### Task 13: When to turn

**Files:** Create `main/core/auto_orientation.h`; modify `tests/test_orientation.cpp`

**Interfaces:**
- Produces: `class core::AutoOrientation { public: Orientation feed(float ax, float ay, float az, int64_t now_ms, Orientation current); void reset(); };`

- [ ] **Step 1: Write the failing tests** (samples every 500 ms, from Portrait):

```cpp
TEST(auto_turns_after_a_second);      // ax = 9.8: Portrait at 0 and 500 ms, Landscape at 1000 ms
TEST(auto_flipped);                   // ax = -9.8 for 1000 ms: LandscapeFlipped
TEST(auto_back_to_portrait);          // from Landscape, ay = -9.8 for 1000 ms: Portrait
TEST(auto_flat_keeps);                // from Landscape, az = 9.8 for 5 s: Landscape
TEST(auto_upside_down_keeps);         // ay = 9.8 for 5 s: stays
TEST(auto_diagonal_keeps);            // ax = 6.0, ay = -6.0 for 5 s: stays
TEST(auto_shaking_keeps);             // ax alternates 9.8 and -9.8 each sample for 5 s: stays
```

- [ ] **Step 2: Run the host tests.** Expected: no such header.
- [ ] **Step 3: Implement:** an axis counts from 0.7 g (6.86 m/s2); the same candidate must hold for 1000 ms.
- [ ] **Step 4: Run the host tests.** Expected: pass.
- [ ] **Step 5: Commit** `Decide when the screen should follow the device`

### Task 14: Auto in the setting

**Files:** Modify `main/core/kernel.{h,cpp}`, `main/main.cpp`, `main/apps/app_common.h`, `docs/guide.md`, `docs/APP_KIT.md`, `docs/design/landscape.md` (status), `web/tests/orientation.cjs`

- [ ] **Step 1: Add to the check:** with Auto, each `Rotate` position turns the screen within 3 s; `Flat` and `Shake` do not; the level app does not turn while it is open. Expected: fails.
- [ ] **Step 2: Implement.** Auto joins the setting's cycle. The kernel samples every 500 ms only with Auto chosen, skips while `hal::imu::inUse(User::App)`, and releases the sensor when another value is chosen. A failed read keeps the orientation.
- [ ] **Step 3: Run the check and the host tests.** Expected: pass.
- [ ] **Step 4: Document the setting in the guide.**
- [ ] **Step 5: Commit** `Follow how the device is held`, then open the stage's pull request with the device checklist from the spec's section 9.
