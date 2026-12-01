// Browser: the SSD1677 panel. DisplayManager hands over the controller's RAM
// planes exactly as on the device (800x480, transposed, 1 = white for mono);
// this turns them back into the portrait image and gives it to the page.
#include "ssd1677.h"

#include <cstring>

#include "web_bridge.h"

namespace {
constexpr int kW = ssd1677::PANEL_W;   // 480, portrait
constexpr int kH = ssd1677::PANEL_H;   // 800

// Paper and ink, with the two gray levels between them (core::Gray order:
// white, light, dark, black).
constexpr uint8_t kShade[4][3] = {
    {0xEC, 0xEA, 0xE4}, {0xB4, 0xB2, 0xAC}, {0x6E, 0x6D, 0x69}, {0x1C, 0x1C, 0x1C},
};

uint8_t s_rgba[kW * kH * 4];
bool s_baseline = false;

inline bool bit(const uint8_t* plane, int rx, int ry)
{
    return plane[ry * ssd1677::RAM_STRIDE + (rx >> 3)] & (0x80u >> (rx & 7));
}

inline void put(int ux, int uy, int g)
{
    uint8_t* p = &s_rgba[(uy * kW + ux) * 4];
    p[0] = kShade[g][0];
    p[1] = kShade[g][1];
    p[2] = kShade[g][2];
    p[3] = 0xFF;
}

// Portrait pixel (ux, uy) is RAM (rx = 799 - uy, ry = ux): the inverse of
// DisplayManager::uiToRam / packMonoRegion.
void drawMono(const uint8_t* plane, int ux0, int uy0, int w, int h)
{
    for (int uy = uy0; uy < uy0 + h; ++uy)
        for (int ux = ux0; ux < ux0 + w; ++ux)
            put(ux, uy, bit(plane, ssd1677::RAM_W - 1 - uy, ux) ? 0 : 3);
}
}  // namespace

namespace ssd1677 {

bool init(const HwHooks&)
{
    for (int i = 0; i < kW * kH; ++i) std::memcpy(&s_rgba[i * 4], kShade[0], 3), s_rgba[i * 4 + 3] = 0xFF;
    return true;
}

bool baselineValid() { return s_baseline; }

bool refreshPartialMono(const uint8_t* plane, Rect r)
{
    // RAM rect -> portrait rect: RAM x runs bottom-up along portrait y.
    const int ux = r.y, w = r.h;
    const int uy = RAM_W - (r.x + r.w), h = r.w;
    drawMono(plane, ux, uy, w, h);
    web::present(s_rgba, ux, uy, w, h, 0);
    return true;
}

bool refreshFullMono(const uint8_t* plane)
{
    drawMono(plane, 0, 0, kW, kH);
    s_baseline = true;
    web::present(s_rgba, 0, 0, kW, kH, 1);
    return true;
}

bool refreshFullGray(const uint8_t* plane1, const uint8_t* plane2)
{
    // Gray planes: plane1 = g & 1, plane2 = (g >> 1) & 1 (DisplayManager::packGrayFull).
    for (int uy = 0; uy < kH; ++uy)
        for (int ux = 0; ux < kW; ++ux) {
            const int rx = RAM_W - 1 - uy, ry = ux;
            put(ux, uy, (bit(plane1, rx, ry) ? 1 : 0) | (bit(plane2, rx, ry) ? 2 : 0));
        }
    s_baseline = false;
    web::present(s_rgba, 0, 0, kW, kH, 2);
    return true;
}

void deepSleep() {}

}  // namespace ssd1677
