/*
 * Which way the screen is turned, and where a pixel of the turned screen is on
 * the panel. The one place that knows the mapping: the display manager packs
 * through it, the kernel maps touches through it, and the framebuffer and the
 * layout metrics take their size from it. Host-clean, covered by
 * tests/test_orientation.cpp.
 *
 *   Portrait          480 x 800, as the panel is
 *   Landscape         800 x 480, the device turned counter-clockwise: the
 *                     panel's right edge is the top
 *   LandscapeFlipped  800 x 480, turned clockwise: its left edge is the top
 */
#pragma once

#include <atomic>
#include <cstdint>

#include "geometry.h"

namespace core {

enum class Orientation : uint8_t { Portrait = 0, Landscape = 1, LandscapeFlipped = 2 };

struct Point {
    int x = 0, y = 0;
};

inline constexpr int kPanelW = 480;   // the panel and the touch controller, portrait
inline constexpr int kPanelH = 800;

constexpr int widthOf(Orientation o) { return o == Orientation::Portrait ? kPanelW : kPanelH; }
constexpr int heightOf(Orientation o) { return o == Orientation::Portrait ? kPanelH : kPanelW; }

// Turned screen -> panel.
constexpr Point toPanel(Orientation o, int x, int y)
{
    switch (o) {
        case Orientation::Landscape:        return {kPanelW - 1 - y, x};
        case Orientation::LandscapeFlipped: return {y, kPanelH - 1 - x};
        case Orientation::Portrait:         break;
    }
    return {x, y};
}

// Panel -> turned screen.
constexpr Point fromPanel(Orientation o, int px, int py)
{
    switch (o) {
        case Orientation::Landscape:        return {py, kPanelW - 1 - px};
        case Orientation::LandscapeFlipped: return {kPanelH - 1 - py, px};
        case Orientation::Portrait:         break;
    }
    return {px, py};
}

constexpr Rect toPanel(Orientation o, Rect r)
{
    switch (o) {
        case Orientation::Landscape:        return {kPanelW - r.y - r.h, r.x, r.h, r.w};
        case Orientation::LandscapeFlipped: return {r.y, kPanelH - r.x - r.w, r.h, r.w};
        case Orientation::Portrait:         break;
    }
    return r;
}

// A vector in the portrait screen's axes (x right, y down; hal::imu) in the
// turned screen's.
inline void toScreenAxes(Orientation o, float& x, float& y)
{
    const float px = x, py = y;
    switch (o) {
        case Orientation::Landscape:        x = py;  y = -px; break;
        case Orientation::LandscapeFlipped: x = -py; y = px;  break;
        case Orientation::Portrait:         break;
    }
}

namespace detail {
inline std::atomic<Orientation> g_orientation{Orientation::Portrait};
}

// The current orientation. Only DisplayManager::beginTurn sets it (and tests):
// the render task must not be packing the framebuffer when it changes.
inline Orientation orientation() { return detail::g_orientation.load(std::memory_order_relaxed); }
inline void setOrientation(Orientation o) { detail::g_orientation.store(o); }

inline int screenW() { return widthOf(orientation()); }
inline int screenH() { return heightOf(orientation()); }

}  // namespace core
