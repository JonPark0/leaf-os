// Browser: there is no flash to write. The update screen can still read the
// feed and compare versions; installing stops with a clear error.
#include "hal_ota.h"

namespace hal::ota {

size_t nextSlotBytes() { return 0x280000; }
void confirmAfter(int) {}
std::string rolledBackVersion() { return ""; }

Writer::~Writer() = default;

bool Writer::begin(size_t)
{
    handle_ = nullptr;   // nothing is ever opened
    open_ = false;
    part_ = nullptr;
    error_ = "not available in the browser";
    return false;
}
bool Writer::write(const char*, size_t) { return false; }
bool Writer::end() { return false; }
bool Writer::setBoot() { return false; }
void Writer::abort() {}

}  // namespace hal::ota
