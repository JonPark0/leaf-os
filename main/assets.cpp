#include "assets.h"

extern "C" const uint8_t font_ui_start[] asm("_binary_font_ui_m5f_start");
extern "C" const uint8_t font_ui_end[]   asm("_binary_font_ui_m5f_end");
extern "C" const uint8_t icons_start[]   asm("_binary_icons_m5i_start");
extern "C" const uint8_t icons_end[]     asm("_binary_icons_m5i_end");

namespace assets {

Blob uiFont()  { return {font_ui_start, static_cast<size_t>(font_ui_end - font_ui_start)}; }
Blob uiIcons() { return {icons_start, static_cast<size_t>(icons_end - icons_start)}; }

}  // namespace assets
