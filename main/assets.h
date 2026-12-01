/*
 * The UI font and icon sheet built into the firmware image. The device links
 * them with EMBED_FILES (main/CMakeLists.txt, assets.cpp); the browser build
 * provides the same bytes its own way (web/).
 */
#pragma once

#include <cstddef>
#include <cstdint>

namespace assets {

struct Blob {
    const uint8_t* data;
    size_t size;
};

Blob uiFont();    // assets/font_ui.m5f
Blob uiIcons();   // assets/icons.m5i

}  // namespace assets
