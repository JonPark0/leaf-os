// Browser: one thread. Delays yield to the page (Asyncify), so the firmware
// can wait the way it does on the device.
#include "hal_sys.h"

#include <cstdio>
#include <cstdlib>
#include <malloc.h>

#include <emscripten.h>
#include <emscripten/heap.h>

#include "web_bridge.h"

namespace hal::sys {

int64_t nowUs() { return static_cast<int64_t>(emscripten_get_now() * 1000.0); }

void delayMs(int ms) { emscripten_sleep(ms > 0 ? ms : 0); }

// There are no tasks to start. The kernel's render loop is driven by
// web/main_web.cpp instead; the OTA worker reports that it could not start.
bool spawnPinned(TaskFn, const char* name, uint32_t, void*, int, int)
{
    std::printf("W (hal_sys) no tasks in the browser: '%s' not started\n", name);
    return false;
}

void endTask() { web::park(); }

void restart() { web::reboot(); }

void* allocLarge(size_t bytes) { return std::malloc(bytes); }
void* allocInternal(size_t bytes) { return std::malloc(bytes); }
void  freeBuffer(void* p) { std::free(p); }

const char* firmwareVersion() { return LEAF_VERSION; }

size_t freeHeapBytes()
{
    const struct mallinfo mi = mallinfo();
    const size_t heap = emscripten_get_heap_size();
    const size_t used = static_cast<size_t>(mi.uordblks);
    return heap > used ? heap - used : 0;
}

size_t freePsramBytes() { return freeHeapBytes(); }

void criticalEnter() {}
void criticalExit() {}

}  // namespace hal::sys
