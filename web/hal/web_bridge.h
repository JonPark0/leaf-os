/*
 * What the browser HAL shares between its modules: calls into the page
 * (web/shell/leaf.js sets Module.leaf* callbacks) and the time base.
 */
#pragma once

#include <cstdint>

namespace web {

// Present a rectangle of the 480x800 RGBA frame. kind: 0 partial, 1 full mono,
// 2 full gray (the page flashes on a full refresh, as the panel does).
void present(const uint8_t* rgba, int x, int y, int w, int h, int kind);

void setFrontLight(int per_mille);
[[noreturn]] void powerOff();   // the page keeps the last image, as e-paper does
[[noreturn]] void reboot();     // the page saves the SD card and reloads

// Parks the firmware for good (after power-off / reboot) while the page acts.
[[noreturn]] void park();

}  // namespace web
