// core/orientation.h: where a pixel of the turned screen is on the panel.
#include <cmath>
#include <cstdlib>

#include "check.h"
#include "framebuffer.h"
#include "hal_sys.h"
#include "orientation.h"

using namespace core;

void* hal::sys::allocLarge(size_t bytes) { return std::malloc(bytes); }

namespace {
constexpr Orientation kAll[] = {Orientation::Portrait, Orientation::Landscape,
                                Orientation::LandscapeFlipped};
bool eq(Point a, Point b) { return a.x == b.x && a.y == b.y; }
bool near(float a, float b) { return std::abs(a - b) < 0.001f; }
}  // namespace

TEST(screen_size_follows_the_orientation)
{
    EXPECT_EQ(widthOf(Orientation::Portrait), 480);
    EXPECT_EQ(heightOf(Orientation::Portrait), 800);
    for (Orientation o : {Orientation::Landscape, Orientation::LandscapeFlipped}) {
        EXPECT_EQ(widthOf(o), 800);
        EXPECT_EQ(heightOf(o), 480);
    }
}

TEST(panel_corners)
{
    EXPECT_TRUE(eq(toPanel(Orientation::Portrait, 0, 0), {0, 0}));
    EXPECT_TRUE(eq(toPanel(Orientation::Portrait, 479, 799), {479, 799}));
    EXPECT_TRUE(eq(toPanel(Orientation::Landscape, 0, 0), {479, 0}));
    EXPECT_TRUE(eq(toPanel(Orientation::Landscape, 799, 479), {0, 799}));
    EXPECT_TRUE(eq(toPanel(Orientation::LandscapeFlipped, 0, 0), {0, 799}));
    EXPECT_TRUE(eq(toPanel(Orientation::LandscapeFlipped, 799, 479), {479, 0}));
}

TEST(panel_round_trip)
{
    for (Orientation o : kAll) {
        int bad = 0;
        for (int y = 0; y < heightOf(o); y += 7)
            for (int x = 0; x < widthOf(o); x += 7) {
                const Point p = toPanel(o, x, y);
                if (p.x < 0 || p.x >= kPanelW || p.y < 0 || p.y >= kPanelH) ++bad;
                if (!eq(fromPanel(o, p.x, p.y), {x, y})) ++bad;
            }
        EXPECT_EQ(bad, 0);
    }
}

TEST(rect_covers_its_pixels)
{
    const Rect r{10, 20, 30, 40};
    for (Orientation o : kAll) {
        Rect box;
        for (int y = r.y; y < r.bottom(); ++y)
            for (int x = r.x; x < r.right(); ++x) {
                const Point p = toPanel(o, x, y);
                box = box.unite({p.x, p.y, 1, 1});
            }
        EXPECT_TRUE(toPanel(o, r) == box);
    }
}

TEST(upright_reads_up_the_screen)
{
    // Held upright in each orientation, the reaction to gravity points up the
    // screen as the user sees it: -y.
    float x = 0, y = -9.8f;
    toScreenAxes(Orientation::Portrait, x, y);
    EXPECT_TRUE(near(x, 0) && near(y, -9.8f));
    x = 9.8f; y = 0;
    toScreenAxes(Orientation::Landscape, x, y);
    EXPECT_TRUE(near(x, 0) && near(y, -9.8f));
    x = -9.8f; y = 0;
    toScreenAxes(Orientation::LandscapeFlipped, x, y);
    EXPECT_TRUE(near(x, 0) && near(y, -9.8f));
}

TEST(framebuffer_turns_with_the_screen)
{
    static Framebuffer fb;
    EXPECT_TRUE(fb.init());
    EXPECT_EQ(fb.width(), 480);
    EXPECT_EQ(fb.height(), 800);

    setOrientation(Orientation::Landscape);
    EXPECT_EQ(fb.width(), 800);
    EXPECT_EQ(fb.height(), 480);
    auto black = [&] {
        int n = 0;
        for (int y = 0; y < fb.height(); ++y)
            for (int x = 0; x < fb.width(); ++x) n += fb.pixel(x, y) == kBlack;
        return n;
    };
    fb.clear(kWhite);
    fb.setPixel(799, 479, kBlack);
    EXPECT_EQ(fb.pixel(799, 479), kBlack);
    fb.setPixel(800, 0, kBlack);
    fb.setPixel(0, 480, kBlack);
    EXPECT_EQ(black(), 1);

    fb.clear(kWhite);
    fb.fillRect({790, 470, 50, 50}, kBlack);
    EXPECT_EQ(black(), 100);
    fb.clear(kWhite);
    fb.fillRect({900, 100, 50, 50}, kBlack);   // wholly outside: nothing drawn
    EXPECT_EQ(black(), 0);
    setOrientation(Orientation::Portrait);
}
