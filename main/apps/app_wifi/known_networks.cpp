// Host-clean half of known_networks.h; the SD half is known_networks_sd.cpp.
#include "known_networks.h"

namespace apps::known_networks {

std::vector<Net> parse(const std::string& text, int* lines)
{
    std::vector<Net> out;
    int n = 0;
    size_t pos = 0;
    while (pos < text.size()) {
        size_t end = text.find('\n', pos);
        if (end == std::string::npos) end = text.size();
        std::string line = text.substr(pos, end - pos);
        pos = end + 1;
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        ++n;
        Net net;
        const size_t tab = line.find('\t');
        net.ssid = line.substr(0, tab);
        if (tab != std::string::npos) net.pass = line.substr(tab + 1);
        if (net.ssid.empty()) continue;
        bool seen = false;
        for (Net& k : out) {
            if (k.ssid == net.ssid) { k.pass = net.pass; seen = true; break; }
        }
        if (!seen) out.push_back(std::move(net));
    }
    if (lines) *lines = n;
    return out;
}

std::string format(const std::vector<Net>& nets)
{
    std::string s;
    for (const Net& k : nets) {
        s += k.ssid;
        s += '\t';
        s += k.pass;
        s += '\n';
    }
    return s;
}

const Net* pick(const std::vector<Net>& known, const std::vector<std::string>& in_range,
                const std::string& skip)
{
    for (const std::string& ssid : in_range) {
        if (ssid.empty() || ssid == skip) continue;
        for (const Net& k : known)
            if (k.ssid == ssid) return &k;
    }
    return nullptr;
}

}  // namespace apps::known_networks
