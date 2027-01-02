#include "app_hwtest.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <functional>
#include <utility>

#include "hal_buzzer.h"
#include "hal_imu.h"
#include "hal_led.h"
#include "hal_mic.h"
#include "hal_sys.h"
#include "i18n.h"
#include "orientation.h"

namespace apps {
namespace {
using namespace core::i18n;

constexpr int kMinButtonH = 52;    // a comfortable tap target at the default font
constexpr int kButtonPad  = 20;    // button height above the font's line height
constexpr int kTextPad    = 8;
constexpr int kLabelPad   = 16;    // room a button keeps around its label
constexpr int kGap        = 8;     // between buttons in a row
constexpr int kGroupGap   = 16;    // between the four groups
constexpr int kColGap     = 24;    // between the two columns in landscape
constexpr int kBarH       = 24;
constexpr int kTiltMax    = 200;
constexpr int kTiltMin    = 80;    // below this the box is left out
constexpr int kDotR       = 9;
constexpr int kToneMs     = 300;
constexpr int kLevelStep  = 25;    // the bar moves in 40 steps, so it repaints only on a real change
// Each repaint is a partial refresh of the panel (~0.7 s), so the readings
// are sampled twice a second, not every tick.
constexpr int64_t kSamplePeriodUs = 500'000;

constexpr int kToneHz[3] = {1000, 2000, 4000};

// Rounded to what is shown, so a reading just under zero prints as 0, not -0.
float shown(float v, float step) { return std::round(v / step) * step + 0.0f; }
}  // namespace

// --- widgets ---------------------------------------------------------------------

void HwTestApp::LevelBar::setValue(int v)
{
    v = std::clamp(v, 0, 1000);
    if (v == value_) return;
    value_ = v;
    invalidate();
}

void HwTestApp::LevelBar::draw(core::Framebuffer& fb)
{
    fb.frameRect(bounds_, 2, core::kBlack);
    const core::Rect in = {bounds_.x + 4, bounds_.y + 4, bounds_.w - 8, bounds_.h - 8};
    const int w = in.w * value_ / 1000;
    if (w > 0) fb.fillRect({in.x, in.y, w, in.h}, core::kBlack);
}

void HwTestApp::TiltBox::setTilt(float fx, float fy)
{
    const int reach = std::min(bounds_.w, bounds_.h) / 2 - kDotR - 4;
    const int dx = static_cast<int>(std::lround(std::clamp(fx, -1.0f, 1.0f) * reach));
    const int dy = static_cast<int>(std::lround(std::clamp(fy, -1.0f, 1.0f) * reach));
    if (dx == dx_ && dy == dy_) return;
    dx_ = dx;
    dy_ = dy;
    invalidate();
}

void HwTestApp::TiltBox::draw(core::Framebuffer& fb)
{
    fb.frameRect(bounds_, 2, core::kBlack);
    const int cx = bounds_.x + bounds_.w / 2;
    const int cy = bounds_.y + bounds_.h / 2;
    fb.fillRect({cx, bounds_.y + 6, 1, bounds_.h - 12}, core::kBlack);   // cross hairs
    fb.fillRect({bounds_.x + 6, cy, bounds_.w - 12, 1}, core::kBlack);
    const int px = cx + dx_, py = cy + dy_;
    for (int y = -kDotR; y <= kDotR; ++y)
        for (int x = -kDotR; x <= kDotR; ++x)
            if (x * x + y * y <= kDotR * kDotR) fb.setPixel(px + x, py + y, core::kBlack);
}

// --- the page ----------------------------------------------------------------------

void HwTestApp::onCreate(const AppContext& ctx)
{
    setupPage(ctx, tr(SYS_HWTEST), TitleStyle::CenteredWide);

    auto label = [&](ui::Label& l, ui::Label::Align a, const char* text = "") {
        l.setFont(ctx.ui_font);
        l.setAlign(a);
        l.setText(text);
        screen_.add(&l);
    };
    auto button = [&](ui::Button& b, const char* text, std::function<void()> act) {
        b.setFont(ctx.ui_font);
        b.setLabel(text);
        b.onClick(std::move(act));
        screen_.add(&b);
    };
    using Align = ui::Label::Align;

    // LED: the eight colours are combinations of these; one at a time is the
    // check (a wrong pin lights the wrong one, or none).
    label(led_name_, Align::Left, tr(HW_LED));
    button(led_[0], tr(HW_RED),     [] { hal::led::set(255, 0, 0); });
    button(led_[1], tr(HW_GREEN),   [] { hal::led::set(0, 255, 0); });
    button(led_[2], tr(HW_BLUE),    [] { hal::led::set(0, 0, 255); });
    button(led_[3], tr(HW_LED_OFF), [] { hal::led::off(); });

    // Buzzer: three pitches, so a tone that does not change shows a timer fault.
    label(tone_name_, Align::Left, tr(HW_BUZZER));
    for (int i = 0; i < 3; ++i) {
        const int hz = kToneHz[i];
        char text[16];
        std::snprintf(text, sizeof(text), "%d kHz", hz / 1000);
        button(tone_[i], text, [hz] { hal::buzzer::tone(hz, kToneMs); });
    }

    // Microphone: the level of the last 50 ms, as a number and a bar.
    label(mic_name_, Align::Left, tr(HW_MIC));
    label(mic_value_, Align::Right);
    screen_.add(&mic_bar_);

    // IMU: the six readings (units in the heading), and the ball.
    label(imu_name_, Align::Left, tr(HW_IMU));
    for (ui::Label* row : {acc_, gyro_})
        for (int i = 0; i < 3; ++i) label(row[i], Align::Left);
    screen_.add(&tilt_);

    hal::imu::init();   // loads the sensor's program once (~0.2 s); then it sleeps
}

// The four groups under each other; in landscape the LED and the buzzer on the
// left, the microphone and the IMU on the right.
void HwTestApp::onLayout()
{
    PageApp::onLayout();
    namespace m = ui::metrics;
    const gfx::Font* font = ctx_.ui_font;
    const bool have_font = font && font->valid();
    const int lh      = have_font ? font->lineHeight() : 0;
    const int textH   = lh + kTextPad;
    const int buttonH = std::max(kMinButtonH, lh + kButtonPad);
    const bool wide   = m::isLandscape();
    const int colW    = wide ? (m::screenW() - 2 * m::kMargin - kColGap) / 2
                             : m::screenW() - 2 * m::kMargin;
    int left = m::kMargin;
    int y    = m::bodyTop();

    // A row of buttons, or two or more rows when a label would not fit: the
    // column count halves (4 -> 2 -> 1, 3 -> 2 -> 1) until every label does.
    auto buttons = [&](ui::Button* b, int n) {
        auto width = [&](int cols) { return (colW - (cols - 1) * kGap) / cols; };
        auto fits = [&](int cols) {
            for (int i = 0; i < n; ++i)
                if (have_font && font->measure(b[i].label().c_str()) + kLabelPad > width(cols)) return false;
            return true;
        };
        int cols = n;
        while (cols > 1 && !fits(cols)) cols = (cols + 1) / 2;
        const int w = width(cols);
        for (int i = 0; i < n; ++i)
            b[i].setBounds({left + (i % cols) * (w + kGap), y + (i / cols) * (buttonH + kGap), w, buttonH});
        const int rows = (n + cols - 1) / cols;
        y += rows * buttonH + (rows - 1) * kGap + kGroupGap;
    };

    led_name_.setBounds({left, y, colW, textH});
    y += textH;
    buttons(led_, 4);
    tone_name_.setBounds({left, y, colW, textH});
    y += textH;
    buttons(tone_, 3);

    if (wide) {
        left += colW + kColGap;
        y = m::bodyTop();
    }
    mic_name_.setBounds({left, y, colW / 2, textH});
    mic_value_.setBounds({left + colW / 2, y, colW - colW / 2, textH});
    y += textH;
    mic_bar_.setBounds({left, y, colW, kBarH});
    y += kBarH + kGroupGap;

    imu_name_.setBounds({left, y, colW, textH});
    y += textH;
    const int third = colW / 3;
    for (ui::Label* row : {acc_, gyro_}) {
        for (int i = 0; i < 3; ++i) row[i].setBounds({left + i * third, y, third, textH});
        y += textH;
    }
    y += kGap;

    const int side = std::min(kTiltMax, m::screenH() - m::kMargin - y);
    tilt_.setVisible(side >= kTiltMin);
    if (side >= kTiltMin) tilt_.setBounds({left + (colW - side) / 2, y, side, side});
}

void HwTestApp::onResume()
{
    mic_ok_ = hal::mic::start() == ESP_OK;
    next_sample_us_ = 0;
    refreshMic();
    refreshImu();
}

void HwTestApp::onPause() { releaseHardware(); }

void HwTestApp::onDestroy() { releaseHardware(); }

void HwTestApp::releaseHardware()
{
    hal::led::off();
    hal::buzzer::stop();
    hal::mic::stop();
    hal::imu::release(hal::imu::User::App);
    mic_ok_ = false;
}

void HwTestApp::onTick()
{
    const int64_t t = hal::sys::nowUs();
    if (t < next_sample_us_) return;
    next_sample_us_ = t + kSamplePeriodUs;
    refreshMic();
    refreshImu();
}

void HwTestApp::refreshMic()
{
    if (!mic_ok_) {
        mic_value_.setText(tr(SYS_NONE));
        mic_bar_.setValue(0);
        return;
    }
    const int v = (hal::mic::level() + kLevelStep / 2) / kLevelStep * kLevelStep;
    char s[16];
    std::snprintf(s, sizeof(s), "%d", v);
    mic_value_.setText(s);
    mic_bar_.setValue(v);
}

void HwTestApp::refreshImu()
{
    hal::imu::Sample m{};
    if (!hal::imu::read(m)) {
        acc_[0].setText(tr(SYS_NONE));
        for (int i = 1; i < 3; ++i) acc_[i].setText("");
        for (ui::Label& l : gyro_) l.setText("");
        tilt_.setTilt(0, 0);
        return;
    }
    static constexpr char kAxis[3] = {'x', 'y', 'z'};
    const float acc[3] = {m.ax, m.ay, m.az};
    const float gyr[3] = {m.gx, m.gy, m.gz};
    char s[24];
    for (int i = 0; i < 3; ++i) {
        std::snprintf(s, sizeof(s), "%c %.1f", kAxis[i], shown(acc[i], 0.1f));
        acc_[i].setText(s);
        std::snprintf(s, sizeof(s), "%c %.0f", kAxis[i], shown(gyr[i], 1.0f));
        gyro_[i].setText(s);
    }
    // The reaction to gravity points up, so the ball goes the other way. The
    // numbers stay in the sensor's axes; the ball rolls down the turned screen.
    float x = m.ax, y = m.ay;
    core::toScreenAxes(core::orientation(), x, y);
    tilt_.setTilt(-x / 9.80665f, -y / 9.80665f);
}

}  // namespace apps
