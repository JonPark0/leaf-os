// SD half of known_networks.h.
#include "known_networks.h"

#include <cstdio>
#include <sys/stat.h>

#include <esp_log.h>

#include "hal_storage.h"

namespace apps::known_networks {
namespace {
constexpr char TAG[] = "known_nets";
constexpr char kDir[]     = "/sd/.wifi";
constexpr char kPath[]    = "/sd/.wifi/known.txt";
constexpr char kPathOld[] = "/sd/wifi/known.txt";   // before the folder was hidden
constexpr long kMaxBytes  = 16 * 1024;

bool mounted() { return hal::storage::state() == hal::storage::State::Mounted; }

bool readAll(const char* path, std::string& out)
{
    FILE* f = std::fopen(path, "r");
    if (!f) return false;
    char buf[256];
    size_t n;
    while ((n = std::fread(buf, 1, sizeof(buf), f)) > 0) {
        out.append(buf, n);
        if (static_cast<long>(out.size()) > kMaxBytes) break;
    }
    std::fclose(f);
    return true;
}
}  // namespace

std::vector<Net> load()
{
    if (!mounted()) return {};
    std::string text;
    bool from_old = false;
    if (!readAll(kPath, text)) {
        if (!readAll(kPathOld, text)) return {};
        from_old = true;
    }
    int lines = 0;
    std::vector<Net> nets = parse(text, &lines);
    ESP_LOGI(TAG, "known.txt: %d entries (%d lines)", static_cast<int>(nets.size()), lines);
    if (from_old || lines != static_cast<int>(nets.size())) save(nets);
    return nets;
}

void save(const std::vector<Net>& nets)
{
    if (!mounted()) return;
    ::mkdir(kDir, 0777);
    FILE* f = std::fopen(kPath, "w");
    if (!f) { ESP_LOGW(TAG, "cannot write %s", kPath); return; }
    const std::string text = format(nets);
    std::fwrite(text.data(), 1, text.size(), f);
    std::fclose(f);
}

}  // namespace apps::known_networks
