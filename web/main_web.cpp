// Browser entry point: the firmware's own boot (main/main.cpp, leafBoot), then
// the kernel's two steps from one loop, which kernel.h allows for a
// single-threaded host. Each pass yields to the page for one input period.
#include <emscripten.h>

#include "boot.h"
#include "kernel.h"

int main()
{
    leafBoot();
    core::Kernel& kernel = core::Kernel::instance();
    for (;;) {
        kernel.stepInput();
        kernel.stepRender();
        emscripten_sleep(16);   // the device's input period (kInputPeriodMs)
    }
}
