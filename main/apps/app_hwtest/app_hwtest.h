#pragma once

#include <cstdint>

#include "page_app.h"
#include "app_common.h"
#include "widget.h"
#include "widgets/button.h"
#include "widgets/label.h"

namespace apps {

// "하드웨어 점검" (설정 -> 시스템 상태): the status LED, the buzzer, the
// microphone and the IMU on one page, to check each driver on the device and
// the emulator's controls. Everything it turns on goes off again when the
// page is covered or closed. See docs/design/peripherals.md §5.
class HwTestApp : public PageApp {
public:
    HwTestApp() : PageApp("hwtest") {}
    void onCreate(const AppContext& ctx) override;
    void onLayout() override;
    bool supportsLandscape() const override { return true; }
    void onResume() override;
    void onPause() override;
    void onDestroy() override;
    void onTick() override;

    // A horizontal bar, 0..1000.
    class LevelBar : public ui::Widget {
    public:
        void setValue(int v);
        void draw(core::Framebuffer& fb) override;

    private:
        int value_ = 0;
    };

    // Where a ball would roll on the screen as it is held: x and y of the
    // reaction to gravity, so flat is the centre and upright is the bottom.
    class TiltBox : public ui::Widget {
    public:
        void setTilt(float fx, float fy);   // -1..1 across the box
        void draw(core::Framebuffer& fb) override;

    protected:
        void onResized(core::Rect) override { dx_ = dy_ = 0; }   // until the next reading

    private:
        int dx_ = 0, dy_ = 0;   // dot offset from the centre, px
    };

private:
    void releaseHardware();
    void refreshMic();
    void refreshImu();

    ui::Label  led_name_;
    ui::Button led_[4];
    ui::Label  tone_name_;
    ui::Button tone_[3];
    ui::Label  mic_name_;
    ui::Label  mic_value_;
    LevelBar   mic_bar_;
    ui::Label  imu_name_;
    ui::Label  acc_[3];    // x, y, z: a column each, so a large font cuts nothing
    ui::Label  gyro_[3];
    TiltBox    tilt_;

    bool    mic_ok_ = false;
    int64_t next_sample_us_ = 0;
};

}  // namespace apps
