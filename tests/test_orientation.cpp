// core/orientation.h: where a pixel of the turned screen is on the panel.
#include <cmath>

#include "check.h"
#include "orientation.h"

using namespace core;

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
