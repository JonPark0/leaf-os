// Browser: the same font and icon files the device embeds, packed into the
// module's file system at /assets (web/CMakeLists.txt, --embed-file).
#include "assets.h"

#include <cstdio>
#include <vector>

namespace {
const std::vector<uint8_t>& load(const char* path)
{
    static std::vector<uint8_t> font, icons;
    std::vector<uint8_t>& v = path[8] == 'f' ? font : icons;   // "/assets/f..." or "/assets/i..."
    if (v.empty()) {
        if (FILE* f = std::fopen(path, "rb")) {
            std::fseek(f, 0, SEEK_END);
            v.resize(static_cast<size_t>(std::ftell(f)));
            std::fseek(f, 0, SEEK_SET);
            if (std::fread(v.data(), 1, v.size(), f) != v.size()) v.clear();
            std::fclose(f);
        }
    }
    return v;
}
}  // namespace

namespace assets {

Blob uiFont()
{
    const auto& v = load("/assets/font_ui.m5f");
    return {v.data(), v.size()};
}

Blob uiIcons()
{
    const auto& v = load("/assets/icons.m5i");
    return {v.data(), v.size()};
}

}  // namespace assets
