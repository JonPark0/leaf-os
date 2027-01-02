#include "app_alarm.h"

#include <cstdio>

#include "alarm_service.h"
#include "display_manager.h"
#include "hal_sys.h"
#include "i18n.h"

namespace apps {
namespace {
using namespace core::i18n;
using State = core::AlarmClock::State;

constexpr int kButtonH = 120;
constexpr int64_t kArmUs = 1'000'000;

std::string hhmm(int h, int m)
{
    char b[16];
    std::snprintf(b, sizeof(b), "%02d:%02d", h % 100, m % 100);
    return b;
}
}  // namespace

void AlarmApp::onCreate(const AppContext& ctx)
{
    setupPage(ctx, tr(USE_ALARM));

    time_.setFont(ctx.ui_font);
    time_.setAlign(ui::Label::Align::Center);
    time_.setText(hhmm(alarm::get().hour, alarm::get().minute));
    screen_.add(&time_);

    text_.setFont(ctx.ui_font);
    text_.setAlign(ui::TextView::Align::Center);
    screen_.add(&text_);

    dismiss_.setFont(ctx.ui_font);
    dismiss_.setLabel(tr(ALARM_DISMISS));
    dismiss_.onClick([this] {
        if (!armed_) return;
        alarm::dismiss();
        if (ctx_.pop) ctx_.pop();
    });
    screen_.add(&dismiss_);
}

void AlarmApp::onLayout()
{
    PageApp::onLayout();
    namespace m = ui::metrics;
    const gfx::Font* font = ctx_.ui_font;
    const int lh = (font && font->valid()) ? font->lineHeight() : 0;
    const int w = m::screenW() - 2 * m::kMargin;
    // Above the strip shared with the swipe up.
    const int buttonY = m::screenH() - 56 - kButtonH;
    const int y = m::bodyTop() + (m::isLandscape() ? 8 : 120);
    time_.setBounds({m::kMargin, y, w, lh + 8});
    text_.setBounds({0, y + lh + 24, m::screenW(), buttonY - 16 - (y + lh + 24)});
    dismiss_.setBounds({m::kMargin, buttonY, w, kButtonH});
}

void AlarmApp::onResume()
{
    // Dismissed or given up while another page covered this one.
    if (alarm::state() == State::Idle) { if (ctx_.pop) ctx_.pop(); return; }
    armed_ = false;
    settled_us_ = 0;
    show();
}

void AlarmApp::onPause() { alarm::snooze(); }   // only while it rings

void AlarmApp::onTick()
{
    if (alarm::state() != shown_) {
        if (alarm::state() == State::Idle) { if (ctx_.pop) ctx_.pop(); return; }
        show();
    }
    if (armed_) return;
    const int64_t now = hal::sys::nowUs();
    if (core::DisplayManager::instance().hasPending()) { settled_us_ = 0; return; }
    if (settled_us_ == 0) { settled_us_ = now; return; }
    armed_ = now - settled_us_ >= kArmUs;
}

void AlarmApp::show()
{
    shown_ = alarm::state();
    if (shown_ == State::Snoozed) {
        const int64_t t = alarm::snoozedUntil();
        text_.setLines({formatArg(tr(ALARM_SNOOZED), hhmm(t / 3600 % 24, t / 60 % 60))});
    } else {
        text_.setLines({tr(ALARM_RINGING)});
    }
}

}  // namespace apps
