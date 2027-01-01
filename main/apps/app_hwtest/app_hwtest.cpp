#include "app_hwtest.h"

#include <algorithm>
#include <cmath>
#include <cstdio>

#include "hal_buzzer.h"
#include "hal_imu.h"
#include "hal_led.h"
#include "hal_mic.h"
#include "hal_sys.h"
#include "i18n.h"

namespace apps {
namespace {
using namespace core::i18n;

constexpr int kMinButtonH = 52;    // a comfortable tap target at the default font
constexpr int kButtonPad  = 20;    // button height above the font's line height
constexpr int kTextPad    = 8;
constexpr int kLabelPad   = 16;    // room a button keeps around its label
constexpr int kGap        = 8;     // between buttons in a row
constexpr int kGroupGap   = 16;    // between the four groups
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

    const gfx::Font* font = ctx.ui_font;
    const bool have_font = font && font->valid();
    const int lh      = have_font ? font->lineHeight() : 0;
    const int textH   = lh + kTextPad;
    const int buttonH = std::max(kMinButtonH, lh + kButtonPad);
    const int left    = ui::metrics::kMargin;
    const int fullW   = ui::metrics::screenW() - 2 * ui::metrics::kMargin;
    int y = ui::metrics::bodyTop();

    auto label = [&](ui::Label& l, int x, int w, ui::Label::Align a) {
        l.setFont(font);
        l.setAlign(a);
        l.setBounds({x, y, w, textH});
        screen_.add(&l);
    };
    // A row of buttons, or two or more rows when a label would not fit: the
    // column count halves (4 -> 2 -> 1, 3 -> 2 -> 1) until every label does.
    auto buttons = [&](ui::Button* b, const char* const* labels, int n) {
        auto width = [&](int cols) { return (fullW - (cols - 1) * kGap) / cols; };
        auto fits = [&](int cols) {
            for (int i = 0; i < n; ++i)
                if (have_font && font->measure(labels[i]) + kLabelPad > width(cols)) return false;
            return true;
        };
        int cols = n;
        while (cols > 1 && !fits(cols)) cols = (cols + 1) / 2;
        const int w = width(cols);
        for (int i = 0; i < n; ++i) {
            b[i].setFont(font);
            b[i].setLabel(labels[i]);
            b[i].setBounds({left + (i % cols) * (w + kGap), y + (i / cols) * (buttonH + kGap), w, buttonH});
            screen_.add(&b[i]);
        }
        const int rows = (n + cols - 1) / cols;
        y += rows * buttonH + (rows - 1) * kGap + kGroupGap;
    };

    // LED: the eight colours are combinations of these; one at a time is the
    // check (a wrong pin lights the wrong one, or none).
    label(led_name_, left, fullW, ui::Label::Align::Left);
    led_name_.setText(tr(HW_LED));
    y += textH;
    const char* const led_labels[4] = {tr(HW_RED), tr(HW_GREEN), tr(HW_BLUE), tr(HW_LED_OFF)};
    led_[0].onClick([] { hal::led::set(255, 0, 0); });
    led_[1].onClick([] { hal::led::set(0, 255, 0); });
    led_[2].onClick([] { hal::led::set(0, 0, 255); });
    led_[3].onClick([] { hal::led::off(); });
    buttons(led_, led_labels, 4);

    // Buzzer: three pitches, so a tone that does not change shows a timer fault.
    label(tone_name_, left, fullW, ui::Label::Align::Left);
    tone_name_.setText(tr(HW_BUZZER));
    y += textH;
    char tone_text[3][16];
    const char* tone_labels[3];
    for (int i = 0; i < 3; ++i) {
        std::snprintf(tone_text[i], sizeof(tone_text[i]), "%d kHz", kToneHz[i] / 1000);
        tone_labels[i] = tone_text[i];
        const int hz = kToneHz[i];
        tone_[i].onClick([hz] { hal::buzzer::tone(hz, kToneMs); });
    }
    buttons(tone_, tone_labels, 3);

    // Microphone: the level of the last 50 ms, as a number and a bar.
    label(mic_name_, left, fullW / 2, ui::Label::Align::Left);
    mic_name_.setText(tr(HW_MIC));
    label(mic_value_, left + fullW / 2, fullW - fullW / 2, ui::Label::Align::Right);
    y += textH;
    mic_bar_.setBounds({left, y, fullW, kBarH});
    screen_.add(&mic_bar_);
    y += kBarH + kGroupGap;

    // IMU: the six readings (units in the heading), and the ball.
    label(imu_name_, left, fullW, ui::Label::Align::Left);
    imu_name_.setText(tr(HW_IMU));
    y += textH;
    const int colW = fullW / 3;
    for (ui::Label* row : {acc_, gyro_}) {
        for (int i = 0; i < 3; ++i) label(row[i], left + i * colW, colW, ui::Label::Align::Left);
        y += textH;
    }
    y += kGap;

    const int room = ui::metrics::screenH() - ui::metrics::kMargin - y;
    const int side = std::min(kTiltMax, room);
    if (side >= kTiltMin) {
        tilt_.setBounds({(ui::metrics::screenW() - side) / 2, y, side, side});
        screen_.add(&tilt_);
    }

    hal::imu::init();   // loads the sensor's program once (~0.2 s); then it sleeps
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
    hal::imu::sleep();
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
    // The reaction to gravity points up, so the ball goes the other way.
    tilt_.setTilt(-m.ax / 9.80665f, -m.ay / 9.80665f);
}

}  // namespace apps
