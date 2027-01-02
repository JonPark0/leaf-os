#include "app_display.h"

#include <algorithm>
#include <cstdio>
#include <cstring>
#include <strings.h>

#include "display_manager.h"
#include "hal_power.h"
#include "hal_storage.h"
#include "i18n.h"
#include "lang_pack.h"
#include "settings.h"
#include "widgets/list_view.h"

namespace apps {
namespace {
using namespace core::i18n;

constexpr int kReadSizes[] = {16, 20, 22, 24, 28, 32};
// By DisplayApp::Row.
constexpr Msg kRowMsg[] = {DISP_BRIGHTNESS, DISP_UI_FAMILY, DISP_UI_SIZE, DISP_READ_FAMILY,
                           DISP_READ_SIZE};
constexpr int kDefaultBright  = 60;
constexpr int kDefaultUiSize   = 22;
constexpr int kDefaultReadSize = 22;

// The UI script: a language pack's "# font" tag, else "ko".
const char* activeScript()
{
    const core::Settings& st = core::Settings::instance();
    if (!st.langCode().empty() && core::langPackFont()[0] != '\0')
        return core::langPackFont();
    return "ko";
}

const char* familyLabel(const std::string& canonical)
{
    if (canonical.empty())                      return tr(FAMILY_DEFAULT);
    if (canonical == "gothic")                  return tr(FAMILY_GOTHIC);
    if (canonical == "myeongjo")                return tr(FAMILY_MYEONGJO);
    if (canonical == "pen")                     return tr(FAMILY_PEN);
    if (canonical == "sans")                    return tr(FAMILY_SANS);
    if (canonical == "serif")                   return tr(FAMILY_SERIF);
    return canonical.c_str();
}

// Effective list-row padding on/off right now: explicit user choice, else the
// active pack's "# ui_pad", else on for built-in ko/en. Mirrors main.cpp.
bool currentRowPad()
{
    const core::Settings& st = core::Settings::instance();
    if (st.uiRowPad() >= 0) return st.uiRowPad() != 0;
    if (core::langPackUiPad() >= 0) return core::langPackUiPad() != 0;
    return st.langCode().empty();
}

// Step to the neighbouring preset. If `cur` isn't a preset, snap to the nearest
// one first so the first tap always moves in the asked direction.
int stepPreset(const int* presets, int n, int cur, int dir)
{
    if (n == 0) return cur;
    int idx = 0, bestd = 1 << 30;
    for (int i = 0; i < n; ++i) {
        const int d = std::abs(presets[i] - cur);
        if (d < bestd) { bestd = d; idx = i; }
    }
    if (bestd != 0) {                       // not an exact preset: snap, don't step
        // move toward the requested direction if the snap didn't already
        if (dir > 0 && presets[idx] <= cur && idx + 1 < n) ++idx;
        if (dir < 0 && presets[idx] >= cur && idx > 0)     --idx;
        return presets[idx];
    }
    return presets[std::clamp(idx + dir, 0, n - 1)];
}

void setPartialOnly(bool on)
{
    core::Settings::instance().setPartialOnly(on);
    core::DisplayManager::instance().setPartialOnly(on);
}
}  // namespace

void DisplayApp::rescan()
{
    sd_fonts_.clear();
    families_.clear();
    script_ = activeScript();

    if (hal::storage::state() == hal::storage::State::Mounted) {
        const std::string dir = std::string(hal::storage::mountPoint()) + "/fonts";
        static gfx::SdFont buf[64];
        const int n = gfx::scanSdFonts(dir.c_str(), buf, 64);
        sd_fonts_.assign(buf, buf + n);

        const char* fam[8];
        const int fn = gfx::familiesFor(buf, n, script_, fam, 8);
        for (int i = 0; i < fn; ++i) families_.emplace_back(fam[i]);
    }
}

void DisplayApp::onCreate(const AppContext& ctx)
{
    rescan();
    setupPage(ctx, tr(SET_DISPLAY));

    for (int r = 0; r < kRowCount; ++r) {
        name_[r].setFont(ctx.ui_font);
        name_[r].setText(tr(kRowMsg[r]));
        name_[r].setAlign(ui::Label::Align::Left);
        screen_.add(&name_[r]);

        minus_[r].setFont(ctx.ui_font);
        minus_[r].setLabel("-");
        minus_[r].onClick([this, r] { bump(r, -1); });
        screen_.add(&minus_[r]);

        value_[r].setFont(ctx.ui_font);
        value_[r].setAlign(ui::Label::Align::Center);
        screen_.add(&value_[r]);

        plus_[r].setFont(ctx.ui_font);
        plus_[r].setLabel("+");
        plus_[r].onClick([this, r] { bump(r, +1); });
        screen_.add(&plus_[r]);
    }

    pad_name_.setFont(ctx.ui_font);
    pad_name_.setText(tr(DISP_TOUCH_PAD));
    pad_name_.setAlign(ui::Label::Align::Left);
    screen_.add(&pad_name_);

    pad_.setFont(ctx.ui_font);
    pad_.setChecked(currentRowPad());
    pad_.onToggle([](bool on) {
        core::Settings::instance().setUiRowPad(on);
        ui::ListView::setGlobalRowPadding(on ? 12 : 0);
    });
    screen_.add(&pad_);

    partial_name_.setFont(ctx.ui_font);
    partial_name_.setText(tr(DISP_PARTIAL));
    partial_name_.setAlign(ui::Label::Align::Left);
    screen_.add(&partial_name_);

    partial_.setFont(ctx.ui_font);
    partial_.setChecked(core::Settings::instance().partialOnly());
    partial_.onToggle([](bool on) { setPartialOnly(on); });
    screen_.add(&partial_);

    orient_name_.setFont(ctx.ui_font);
    orient_name_.setText(tr(ORIENT_TITLE));
    orient_name_.setAlign(ui::Label::Align::Left);
    screen_.add(&orient_name_);

    orient_.setFont(ctx.ui_font);
    orient_.onClick([this] { stepOrientation(); refresh(); });
    screen_.add(&orient_);

    defaults_.setFont(ctx.ui_font);
    defaults_.setLabel(tr(DISP_RESTORE));
    defaults_.onClick([this] { applyDefaults(); });
    screen_.add(&defaults_);

    note_.setFont(ctx.ui_font);
    note_.setText(tr(DISP_RESTART_NOTE));
    note_.setAlign(ui::Label::Align::Left);
    screen_.add(&note_);

    refresh();
}

// One column in portrait. In landscape two of five rows: brightness, the system
// font, the orientation and the refresh on the left, the reader font and the rest on the
// right, and the note below both.
void DisplayApp::onLayout()
{
    PageApp::onLayout();
    namespace m = ui::metrics;
    constexpr int kNoteH = 30;
    const int top = bodyTop();

    if (!m::isLandscape()) {
        constexpr int kRowH = 60, kGap = 10;
        auto rowY = [&](int i) { return top + i * (kRowH + kGap); };
        for (int r = 0; r < kRowCount; ++r) {
            name_[r].setBounds({16, rowY(r), 130, kRowH});
            minus_[r].setBounds({150, rowY(r), 60, kRowH});
            value_[r].setBounds({214, rowY(r), 130, kRowH});
            plus_[r].setBounds({348, rowY(r), 60, kRowH});
        }
        pad_name_.setBounds({16, rowY(kRowCount), 300, kRowH});
        pad_.setBounds({330, rowY(kRowCount), 130, kRowH});
        orient_name_.setBounds({16, rowY(kRowCount + 1), 130, kRowH});
        orient_.setBounds({150, rowY(kRowCount + 1), 258, kRowH});
        partial_name_.setBounds({16, rowY(kRowCount + 2), 310, kRowH});
        partial_.setBounds({330, rowY(kRowCount + 2), 130, kRowH});
        const int by = rowY(kRowCount + 3) + 4;
        defaults_.setBounds({16, by, 200, 52});
        note_.setBounds({16, by + 64, 448, kNoteH});
        return;
    }

    constexpr int kRows = 5, kGap = 8, kColGap = 24, kStepW = 48, kMinValueW = 88;
    const int colW = (m::screenW() - 2 * m::kMargin - kColGap) / 2;
    const int noteY = m::screenH() - m::kMargin / 2 - kNoteH;
    const int rowH = std::clamp((noteY - top) / kRows - kGap, 48, 64);
    auto cell = [&](int col, int row) {
        return core::Rect{m::kMargin + col * (colW + kColGap), top + row * (rowH + kGap), colW, rowH};
    };
    // The names get the room they need, the values the rest.
    int nameW = 0;
    if (const gfx::Font* font = ctx_.ui_font; font && font->valid()) {
        for (Msg msg : kRowMsg) nameW = std::max(nameW, font->measure(tr(msg)));
        nameW = std::max(nameW, font->measure(tr(ORIENT_TITLE)));
    }
    nameW = std::clamp(nameW + 8, 120, colW - 2 * kStepW - kMinValueW - 8);
    auto name = [&](const core::Rect& c) { return core::Rect{c.x, c.y, nameW, c.h}; };
    auto controls = [&](const core::Rect& c) { return core::Rect{c.x + nameW, c.y, c.w - nameW, c.h}; };

    const core::Rect cells[kRowCount] = {cell(0, 0), cell(0, 1), cell(0, 2), cell(1, 0), cell(1, 1)};
    for (int r = 0; r < kRowCount; ++r) {
        const core::Rect c = controls(cells[r]);
        name_[r].setBounds(name(cells[r]));
        minus_[r].setBounds({c.x, c.y, kStepW, c.h});
        value_[r].setBounds({c.x + kStepW + 4, c.y, c.w - 2 * kStepW - 8, c.h});
        plus_[r].setBounds({c.right() - kStepW, c.y, kStepW, c.h});
    }
    orient_name_.setBounds(name(cell(0, 3)));
    orient_.setBounds(controls(cell(0, 3)));
    const core::Rect p = cell(1, 2);
    pad_name_.setBounds({p.x, p.y, p.w - 88, p.h});
    pad_.setBounds({p.right() - 80, p.y, 80, p.h});
    const core::Rect q = cell(0, 4);
    partial_name_.setBounds({q.x, q.y, q.w - 88, q.h});
    partial_.setBounds({q.right() - 80, q.y, 80, q.h});
    defaults_.setBounds(cell(1, 3));
    note_.setBounds({m::kMargin, noteY, m::screenW() - 2 * m::kMargin, kNoteH});
}

// Cycle a family setting through the faces present for the script. `get`/`set`
// read and write the relevant core::Settings field.
static std::string cycleFamily(const std::vector<std::string>& fams,
                               const std::string& cur, int dir)
{
    if (fams.empty()) return cur;
    int idx = 0;
    for (size_t i = 0; i < fams.size(); ++i) if (fams[i] == cur) { idx = static_cast<int>(i); break; }
    idx = (idx + dir + static_cast<int>(fams.size())) % static_cast<int>(fams.size());
    return fams[idx];
}

void DisplayApp::bump(int row, int delta)
{
    core::Settings& st = core::Settings::instance();
    switch (row) {
        case kBright: {
            int p = std::clamp(hal::power::brightnessPercent() + delta * 10, 0, 100);
            hal::power::setBrightnessPercent(p);
            st.setBrightnessPerMille(hal::power::brightness());
            break;
        }
        case kUiFamily:
            st.setUiFontFamily(cycleFamily(families_, st.uiFontFamily(), delta));
            break;
        case kUiSize: {
            int sizes[16];
            const int sn = gfx::sizesFor(sd_fonts_.data(), static_cast<int>(sd_fonts_.size()),
                                         script_, st.uiFontFamily().c_str(), sizes, 16);
            if (sn == 0) { st.setUiFontSize(kDefaultUiSize); break; }
            st.setUiFontSize(stepPreset(sizes, sn, st.uiFontSize(), delta));
            break;
        }
        case kReadFamily:
            st.setReadFontFamily(cycleFamily(families_, st.readFontFamily(), delta));
            break;
        case kReadSize:
            st.setReadFontSize(stepPreset(kReadSizes,
                static_cast<int>(sizeof(kReadSizes) / sizeof(int)), st.readFontSize(), delta));
            break;
    }
    refresh();
}

void DisplayApp::applyDefaults()
{
    core::Settings& st = core::Settings::instance();
    hal::power::setBrightnessPercent(kDefaultBright);
    st.setBrightnessPerMille(hal::power::brightness());
    st.setUiFontFamily("");
    st.setUiFontSize(kDefaultUiSize);
    st.setReadFontFamily("");
    st.setReadFontSize(kDefaultReadSize);

    const bool d = (core::langPackUiPad() >= 0) ? core::langPackUiPad() != 0
                                                : st.langCode().empty();
    st.setUiRowPad(d);
    ui::ListView::setGlobalRowPadding(d ? 12 : 0);
    pad_.setChecked(d);
    setPartialOnly(true);
    partial_.setChecked(true);
    refresh();
}

void DisplayApp::refresh()
{
    core::Settings& st = core::Settings::instance();
    char b[24];

    std::snprintf(b, sizeof(b), "%d%%", hal::power::brightnessPercent());
    value_[kBright].setText(b);

    value_[kUiFamily].setText(familyLabel(st.uiFontFamily()));
    std::snprintf(b, sizeof(b), "%dpx", st.uiFontSize() ? st.uiFontSize() : kDefaultUiSize);
    value_[kUiSize].setText(b);

    value_[kReadFamily].setText(familyLabel(st.readFontFamily()));
    std::snprintf(b, sizeof(b), "%dpx", st.readFontSize());
    value_[kReadSize].setText(b);

    orient_.setLabel(orientationName(st.orientation()));
}

}  // namespace apps
