#include "mic_prompt.h"

#include <algorithm>

#include "display_manager.h"
#include "hal_sys.h"
#include "i18n.h"
#include "settings.h"

namespace apps {
namespace {
using namespace core::i18n;

constexpr int kMinButtonH = 56;
constexpr int kButtonPad  = 24;   // above the font's line height
constexpr int kGap        = 16;
// Nothing pending for the panel, then this long for the refresh to show it,
// before a tap counts.
constexpr int64_t kArmUs = 1'000'000;
}  // namespace

uint32_t MicPromptApp::s_shown_ = 0;

void MicPromptApp::onCreate(const AppContext& ctx)
{
    ++s_shown_;
    setupPage(ctx, tr(USE_MIC));

    const gfx::Font* font = ctx.ui_font;

    // The app's name on its own line; Label cuts it with "..." to fit.
    name_.setFont(font);
    name_.setAlign(ui::Label::Align::Center);
    name_.setText(app_name_);
    screen_.add(&name_);

    text_.setFont(font);
    text_.setAlign(ui::TextView::Align::Center);
    text_.setLines({tr(MIC_ASK), "", tr(MIC_ASK_NOTE)});
    screen_.add(&text_);

    // Deny on the left, Allow on the right, as the phone prompts people know.
    deny_.setFont(font);
    deny_.setLabel(tr(MIC_DENY));
    deny_.onClick([this] { if (armed_) answer(false); });
    screen_.add(&deny_);

    allow_.setFont(font);
    allow_.setLabel(tr(MIC_ALLOW));
    allow_.onClick([this] { if (armed_) answer(true); });
    screen_.add(&allow_);
}

void MicPromptApp::onLayout()
{
    PageApp::onLayout();
    const gfx::Font* font = ctx_.ui_font;
    const int lh      = (font && font->valid()) ? font->lineHeight() : 0;
    const int buttonH = std::max(kMinButtonH, lh + kButtonPad);
    const int left    = ui::metrics::kMargin;
    const int fullW   = ui::metrics::screenW() - 2 * ui::metrics::kMargin;
    int y = ui::metrics::bodyTop() + kGap;
    const int buttonY = ui::metrics::screenH() - ui::metrics::kMargin - buttonH;

    name_.setBounds({left, y, fullW, lh + 8});
    y += lh + 8 + kGap / 2;
    text_.setBounds({0, y, ui::metrics::screenW(), buttonY - kGap - y});

    const int half = (fullW - kGap) / 2;
    deny_.setBounds({left, buttonY, half, buttonH});
    allow_.setBounds({left + fullW - half, buttonY, half, buttonH});
}

void MicPromptApp::onResume()
{
    armed_ = false;
    settled_us_ = 0;
}

void MicPromptApp::onTick()
{
    if (armed_) return;
    const int64_t now = hal::sys::nowUs();
    if (core::DisplayManager::instance().hasPending()) { settled_us_ = 0; return; }
    if (settled_us_ == 0) { settled_us_ = now; return; }
    armed_ = now - settled_us_ >= kArmUs;
}

void MicPromptApp::answer(bool allow)
{
    core::Settings::instance().setMicPermission(
        app_id_, allow ? core::Settings::kAllowed : core::Settings::kDenied);
    if (ctx_.pop) ctx_.pop();
}

}  // namespace apps
