// core/orientation.h: where a pixel of the turned screen is on the panel.
#include <cmath>
#include <cstdlib>

#include "auto_orientation.h"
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

// --- Auto ----------------------------------------------------------------------

namespace {
// Feeds a still device every 500 ms for `ms`, and returns the orientation then.
struct Held {
    AutoOrientation rule;
    Orientation now = Orientation::Portrait;
    int64_t t = 0;
    Orientation feed(float ax, float ay, float az, int ms)
    {
        for (const int64_t end = t + ms; t <= end; t += 500) now = rule.feed(ax, ay, az, t, now);
        return now;
    }
};
}  // namespace

TEST(auto_turns_after_a_second)
{
    Held h;
    EXPECT_TRUE(h.feed(9.8f, 0, 0, 500) == Orientation::Portrait);    // at 0 and 500 ms
    EXPECT_TRUE(h.feed(9.8f, 0, 0, 0) == Orientation::Landscape);     // at 1000 ms
}

TEST(auto_flipped)
{
    Held h;
    EXPECT_TRUE(h.feed(-9.8f, 0, 0, 1000) == Orientation::LandscapeFlipped);
}

TEST(auto_back_to_portrait)
{
    Held h;
    h.now = Orientation::Landscape;
    EXPECT_TRUE(h.feed(0, -9.8f, 0, 1000) == Orientation::Portrait);
}

TEST(auto_flat_keeps)
{
    Held h;
    h.now = Orientation::Landscape;
    EXPECT_TRUE(h.feed(0, 0, 9.8f, 5000) == Orientation::Landscape);
}

TEST(auto_upside_down_keeps)
{
    for (Orientation o : kAll) {
        Held h;
        h.now = o;
        EXPECT_TRUE(h.feed(0, 9.8f, 0, 5000) == o);
    }
}

TEST(auto_diagonal_keeps)
{
    Held h;
    EXPECT_TRUE(h.feed(6.0f, -6.0f, 0, 5000) == Orientation::Portrait);
}

TEST(auto_shaking_keeps)
{
    Held h;
    for (int i = 0; i < 10; ++i) h.feed(i % 2 ? 9.8f : -9.8f, 0, 0, 0);
    EXPECT_TRUE(h.now == Orientation::Portrait);
}

TEST(auto_starts_over_after_a_reset)
{
    Held h;
    h.feed(9.8f, 0, 0, 500);
    h.rule.reset();
    EXPECT_TRUE(h.feed(9.8f, 0, 0, 500) == Orientation::Portrait);
}
