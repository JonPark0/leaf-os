#include "app_sysinfo.h"

#include <cstdio>
#include <cstdint>


#include "app_hwtest/app_hwtest.h"
#include "hal_power.h"
#include "hal_storage.h"
#include "hal_sys.h"
#include "i18n.h"
#include "settings.h"

namespace apps {
namespace {
using namespace core::i18n;

std::string humanBytes(uint64_t b)
{
    char s[24];
    if (b >= (1ull << 30))      std::snprintf(s, sizeof(s), "%.1f GB", b / double(1ull << 30));
    else if (b >= (1ull << 20)) std::snprintf(s, sizeof(s), "%.0f MB", b / double(1ull << 20));
    else                        std::snprintf(s, sizeof(s), "%.0f KB", b / 1024.0);
    return s;
}
}  // namespace

void SysInfoApp::onCreate(const AppContext& ctx)
{
    setupPage(ctx, tr(SET_SYSINFO));

    body_.setFont(ctx.ui_font);
    body_.setAlign(ui::TextView::Align::Center);
    screen_.add(&body_);

    auto addToggle = [&](ui::Label& name, ui::Checkbox& cb, Msg label,
                         bool checked, void (core::Settings::*setter)(bool)) {
        name.setFont(ctx.ui_font);
        name.setText(tr(label));
        name.setAlign(ui::Label::Align::Left);
        screen_.add(&name);

        cb.setFont(ctx.ui_font);
        cb.setChecked(checked);
        cb.onToggle([setter](bool on) {
            (core::Settings::instance().*setter)(on);
            // The status bar picks up the new style on the next screen change
            // (a Screen::invalidateAll here would force a ~4 s full flash).
        });
        screen_.add(&cb);
    };

    const core::Settings& st = core::Settings::instance();
    addToggle(batt_cb_name_, batt_cb_, DISP_BATT_GAUGE,
              st.batteryGauge(), &core::Settings::setBatteryGauge);
    addToggle(bri_cb_name_, bri_cb_, DISP_BRIGHT_GAUGE,
              st.brightnessGauge(), &core::Settings::setBrightnessGauge);

    hwtest_.setFont(ctx.ui_font);
    hwtest_.setLabel(tr(SYS_HWTEST));
    hwtest_.onClick([this] {
        if (ctx_.push) ctx_.push(new HwTestApp());
    });
    screen_.add(&hwtest_);

    rebuild();
}

// The text above the switches and the button; in landscape beside them.
void SysInfoApp::onLayout()
{
    PageApp::onLayout();
    namespace m = ui::metrics;
    constexpr int kRowH = 56, kGap = 12;
    const bool wide = m::isLandscape();
    const int top = bodyTop() + 8;
    const int textW = wide ? m::screenW() / 2 : m::screenW();
    body_.setBounds({0, top, textW, wide ? m::screenH() - m::kMargin - top : 352});

    const int x = wide ? textW + m::kMargin : m::kMargin;
    const int y = wide ? top : top + 364;
    const int right = m::screenW() - m::kMargin;
    const int checkW = wide ? 80 : 130;
    const int checkX = wide ? right - checkW : 330;
    auto row = [&](int i) { return y + i * (kRowH + kGap); };
    batt_cb_name_.setBounds({x, row(0), checkX - 14 - x, kRowH});
    batt_cb_.setBounds({checkX, row(0), checkW, kRowH});
    bri_cb_name_.setBounds({x, row(1), checkX - 14 - x, kRowH});
    bri_cb_.setBounds({checkX, row(1), checkW, kRowH});
    hwtest_.setBounds({x, row(2), right - x, kRowH});
}

void SysInfoApp::onResume() { rebuild(); }

void SysInfoApp::rebuild()
{
    char b[80];
    std::vector<std::string> L;

    const int mv = hal::power::batteryMilliVolts();
    L.push_back(tr(SYS_BATTERY));
    std::snprintf(b, sizeof(b), "%d%%    %d.%02d V",
                  hal::power::batteryPercent(), mv / 1000, (mv % 1000) / 10);
    L.push_back(b);
    L.push_back("");

    L.push_back(tr(SYS_STORAGE));
    if (hal::storage::state() == hal::storage::State::Mounted) {
        uint64_t total = 0, freeb = 0;
        hal::storage::usage(&total, &freeb);
        std::snprintf(b, sizeof(b), "%s / %s %s",
                      humanBytes(total - freeb).c_str(), humanBytes(total).c_str(),
                      tr(SYS_USED));
        L.push_back(b);
    } else {
        L.push_back(tr(SYS_NONE));
    }
    L.push_back("");

    L.push_back(tr(SYS_MEMORY));
    std::snprintf(b, sizeof(b), "heap %s  ·  PSRAM %s  %s",
                  humanBytes(hal::sys::freeHeapBytes()).c_str(),
                  humanBytes(hal::sys::freePsramBytes()).c_str(),
                  tr(SYS_FREE));
    L.push_back(b);
    L.push_back("");

    L.push_back(tr(SYS_UPTIME));
    const int64_t sec = hal::sys::nowUs() / 1000000;
    std::snprintf(b, sizeof(b), tr(SYS_UPTIME_FMT),
                  static_cast<int>(sec / 3600), static_cast<int>((sec % 3600) / 60));
    L.push_back(b);

    body_.setLines(std::move(L));
}

}  // namespace apps
