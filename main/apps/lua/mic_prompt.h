#pragma once

#include <cstdint>
#include <string>

#include "page_app.h"
#include "app_common.h"
#include "widgets/button.h"
#include "widgets/label.h"
#include "widgets/text_view.h"

namespace apps {

// "마이크 · <앱 이름> · 이 앱이 마이크를 사용하려고 합니다 · 거부 · 허용": asked
// once per SD app, the first time it calls mic.level() (LuaApp::micLevel). The
// answer goes to Settings::setMicPermission and the page closes; Back closes
// it without one, and the app then hears "denied" until it is opened again.
//
// The app's name has a line of its own, cut to fit, so a name cannot push the
// question off the page; and the buttons take a tap only once the page has
// been on the panel for a moment, so a tap meant for the app underneath
// cannot answer it.
class MicPromptApp : public PageApp {
public:
    MicPromptApp(std::string app_id, std::string app_name)
        : PageApp("micask"), app_id_(std::move(app_id)), app_name_(std::move(app_name)) {}
    void onCreate(const AppContext& ctx) override;
    void onLayout() override;
    bool supportsLandscape() const override { return true; }
    void onResume() override;
    void onTick() override;

    // How many prompts have opened since boot: LuaApp compares it to tell
    // whether the one it asked for opened (a push in the same tick as
    // another is dropped).
    static uint32_t shownCount() { return s_shown_; }

private:
    void answer(bool allow);

    static uint32_t s_shown_;

    std::string app_id_;
    std::string app_name_;
    ui::Label    name_;
    ui::TextView text_;
    ui::Button   allow_;
    ui::Button   deny_;
    bool    armed_ = false;
    int64_t settled_us_ = 0;   // when the panel last had nothing pending
};

}  // namespace apps
