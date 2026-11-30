// Browser: the page's A/B buttons (and arrow keys) report presses and
// releases; poll() turns them into the same events the device's GPIO driver
// produces, with the same long-press and repeat timing. Edges are queued, so a
// press released before the next poll is still a Click.
#include "hal_keys.h"

#include <emscripten.h>

#include "hal_sys.h"

namespace {
constexpr int64_t kLongPressUs = 350'000;
constexpr int64_t kRepeatUs    = 90'000;

struct KeyState {
    bool    down = false;      // what poll() has reported
    bool    long_fired = false;
    int64_t since_us = 0;
    int64_t next_repeat_us = 0;
};
KeyState s_keys[hal::keys::kCount];

struct Edge { uint8_t key; bool down; };
constexpr int kQueue = 32;
Edge s_edges[kQueue];
int s_edge_count = 0;
}  // namespace

extern "C" EMSCRIPTEN_KEEPALIVE void leaf_key(int key, int down)
{
    if (key < 0 || key >= hal::keys::kCount || s_edge_count == kQueue) return;
    s_edges[s_edge_count++] = {static_cast<uint8_t>(key), down != 0};
}

namespace hal::keys {

esp_err_t init() { return ESP_OK; }

int poll(KeyEvent* out, int max)
{
    int n = 0;
    const int64_t now = hal::sys::nowUs();
    // Every queued press and release, in order.
    for (int e = 0; e < s_edge_count; ++e) {
        KeyState& k = s_keys[s_edges[e].key];
        const Key key = static_cast<Key>(s_edges[e].key);
        if (s_edges[e].down && !k.down) {
            k.down = true;
            k.long_fired = false;
            k.since_us = now;
            if (n < max) out[n++] = {key, Event::Down};
        } else if (!s_edges[e].down && k.down) {
            k.down = false;
            if (n < max) out[n++] = {key, Event::Up};
            if (!k.long_fired && n < max) out[n++] = {key, Event::Click};
        }
    }
    s_edge_count = 0;
    // Then the timing of the keys still held.
    for (int i = 0; i < kCount; ++i) {
        KeyState& k = s_keys[i];
        const Key key = static_cast<Key>(i);
        if (k.down) {
            if (!k.long_fired && now - k.since_us >= kLongPressUs) {
                k.long_fired = true;
                k.next_repeat_us = now + kRepeatUs;
                if (n < max) out[n++] = {key, Event::LongPress};
            } else if (k.long_fired && now >= k.next_repeat_us) {
                k.next_repeat_us = now + kRepeatUs;
                if (n < max) out[n++] = {key, Event::Repeat};
            }
        }
    }
    return n;
}

bool isDown(Key k) { return k < kCount && s_keys[k].down; }

}  // namespace hal::keys
