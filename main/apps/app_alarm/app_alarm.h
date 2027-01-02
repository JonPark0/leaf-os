#pragma once

#include <cstdint>

#include "alarm.h"
#include "page_app.h"
#include "widgets/button.h"
#include "widgets/label.h"
#include "widgets/text_view.h"

namespace apps {

// "알람": opened by the alarm service when the alarm rings. 해제 ends it. Leaving
// the page any other way (Back, swipe up, a page over it) while it rings
// snoozes, as turning the device face down does; the page then stays and says
// when it rings again. 해제 takes a tap only once the page has been on the
// panel for a moment, so a tap meant for the app underneath cannot end the alarm.
class AlarmApp : public PageApp {
public:
    static constexpr const char* kId = "alarm";

    AlarmApp() : PageApp(kId) {}
    void onCreate(const AppContext& ctx) override;
    void onLayout() override;
    bool supportsLandscape() const override { return true; }
    void onResume() override;
    void onPause() override;
    void onTick() override;

private:
    void show();

    ui::Label    time_;
    ui::TextView text_;
    ui::Button   dismiss_;
    core::AlarmClock::State shown_ = core::AlarmClock::State::Idle;
    bool    armed_ = false;
    int64_t settled_us_ = 0;   // when the panel last had nothing pending
};

}  // namespace apps
