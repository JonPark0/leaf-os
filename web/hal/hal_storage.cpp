// Browser: the SD card is /sd in the page's file system. web/shell/leaf.js
// mounts it (IndexedDB-backed where the browser allows) and fills it from the
// build's seed before the firmware starts. The page's Eject Card / Insert Card
// unmounts and remounts it and calls leaf_card_set(); after it adds files
// (Add Books, the Files pane) it calls leaf_storage_changed(). poll() reports
// either once, as the device's card-detect line does.
#include "hal_storage.h"

#include <cstring>
#include <string>

#include <dirent.h>
#include <sys/stat.h>

#include <emscripten.h>

namespace {
constexpr char kMount[] = "/sd";
constexpr uint64_t kCardBytes = 8ull << 30;   // an 8 GB card
bool s_changed = false;
bool s_present = true;   // the page boots with the card in

uint64_t usedBytes(const std::string& dir, int depth = 0)
{
    if (depth > 16) return 0;
    uint64_t sum = 0;
    DIR* d = opendir(dir.c_str());
    if (!d) return 0;
    while (dirent* e = readdir(d)) {
        if (!std::strcmp(e->d_name, ".") || !std::strcmp(e->d_name, "..")) continue;
        const std::string p = dir + "/" + e->d_name;
        struct stat st{};
        if (stat(p.c_str(), &st) != 0) continue;
        sum += S_ISDIR(st.st_mode) ? usedBytes(p, depth + 1) : static_cast<uint64_t>(st.st_size);
    }
    closedir(d);
    return sum;
}
}  // namespace

extern "C" EMSCRIPTEN_KEEPALIVE void leaf_storage_changed() { s_changed = true; }

extern "C" EMSCRIPTEN_KEEPALIVE void leaf_card_set(int inserted)
{
    if (s_present == (inserted != 0)) return;
    s_present = inserted != 0;
    s_changed = true;
}

namespace hal::storage {

esp_err_t init() { return ESP_OK; }

esp_err_t mount()
{
    if (!s_present) return ESP_FAIL;
    struct stat st{};
    return stat(kMount, &st) == 0 && S_ISDIR(st.st_mode) ? ESP_OK : ESP_FAIL;
}

bool cardDetected() { return s_present; }

State state()
{
    if (!s_present) return State::NoCard;
    return mount() == ESP_OK ? State::Mounted : State::MountFailed;
}

const char* mountPoint() { return kMount; }

bool poll()
{
    const bool c = s_changed;
    s_changed = false;
    return c;
}

bool usage(uint64_t* total_bytes, uint64_t* free_bytes)
{
    if (!s_present) return false;
    const uint64_t used = usedBytes(kMount);
    if (total_bytes) *total_bytes = kCardBytes;
    if (free_bytes) *free_bytes = used < kCardBytes ? kCardBytes - used : 0;
    return true;
}

}  // namespace hal::storage
