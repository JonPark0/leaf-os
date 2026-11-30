// Browser: the page reports the pointer in panel pixels. Like the FT6336G
// driver, coordinates are clamped to the controller's active area and the last
// point is left in place on release (the kernel reports Up there).
//
// The page can send a press and its release between two kernel ticks (a quick
// click, a fast flick), so samples are queued and read() takes one per tick:
// every Down is seen before its Up. Consecutive moves collapse into the newest.
#include "hal_touch.h"

#include <algorithm>

#include <emscripten.h>

namespace {
struct Sample { uint16_t x, y; bool down; };

constexpr int kQueue = 64;
Sample s_queue[kQueue];
int s_head = 0, s_count = 0;

bool s_down = false;          // what read() reports now
hal::touch::Point s_pt;

Sample& at(int i) { return s_queue[(s_head + i) % kQueue]; }
}  // namespace

extern "C" EMSCRIPTEN_KEEPALIVE void leaf_touch(int x, int y, int down)
{
    const Sample s{static_cast<uint16_t>(std::clamp(x, 5, 475)),
                   static_cast<uint16_t>(std::clamp(y, 5, 795)), down != 0};
    // A move after a move (or after the Down it follows) only matters for its
    // position: replace the queued one, so a long drag cannot fall behind.
    if (s_count > 0 && s.down && at(s_count - 1).down && s_count > 1 && at(s_count - 2).down) {
        at(s_count - 1) = s;
        return;
    }
    if (s_count == kQueue) {   // a stalled page: keep the newest
        s_head = (s_head + 1) % kQueue;
        --s_count;
    }
    at(s_count++) = s;
}

namespace hal::touch {

esp_err_t init() { return ESP_OK; }
bool ready() { return true; }

int read(Point* out, int max)
{
    if (s_count > 0) {
        const Sample s = at(0);
        s_head = (s_head + 1) % kQueue;
        --s_count;
        s_pt = {s.x, s.y};
        s_down = s.down;
    }
    if (!s_down || max < 1) return 0;
    out[0] = s_pt;
    return 1;
}

}  // namespace hal::touch
