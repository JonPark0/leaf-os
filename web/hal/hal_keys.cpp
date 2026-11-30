// Browser: the page's A/B buttons (and arrow keys) set the raw key state;
// poll() turns it into the same events the device's GPIO driver produces,
// with the same long-press and repeat timing.
#include "hal_keys.h"

#include <emscripten.h>

#include "hal_sys.h"

namespace {
constexpr int64_t kLongPressUs = 350'000;
constexpr int64_t kRepeatUs    = 90'000;

struct KeyState {
    bool    raw = false;       // what the page says
    bool    down = false;      // what poll() has reported
    bool    long_fired = false;
    int64_t since_us = 0;
    int64_t next_repeat_us = 0;
};
KeyState s_keys[hal::keys::kCount];
}  // namespace

extern "C" EMSCRIPTEN_KEEPALIVE void leaf_key(int key, int down)
{
    if (key < 0 || key >= hal::keys::kCount) return;
    s_keys[key].raw = down != 0;
}

namespace hal::keys {

esp_err_t init() { return ESP_OK; }

int poll(KeyEvent* out, int max)
{
    int n = 0;
    const int64_t now = hal::sys::nowUs();
    for (int i = 0; i < kCount; ++i) {
        KeyState& k = s_keys[i];
        const Key key = static_cast<Key>(i);
        if (k.raw && !k.down) {
            k.down = true;
            k.long_fired = false;
            k.since_us = now;
            if (n < max) out[n++] = {key, Event::Down};
        } else if (!k.raw && k.down) {
            k.down = false;
            if (n < max) out[n++] = {key, Event::Up};
            if (!k.long_fired && n < max) out[n++] = {key, Event::Click};
        } else if (k.down) {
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
