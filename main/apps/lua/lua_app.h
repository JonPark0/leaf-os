/*
 * LuaApp — hosts one SD-card Lua app (/sd/apps/<id>/<entry>).
 *
 * Immediate-mode: the app defines optional globals that the host calls —
 *   on_show()            entered / resumed
 *   on_hide()            paused
 *   on_draw()            paint (use the `g` table; only valid here)
 *   on_touch(x,y,phase)  phase = "down" | "move" | "up"
 *   on_tick()            once per kernel tick while foregrounded
 * Any callback returning a truthy value asks the host to repaint.
 *
 * on_show / on_hide / on_touch / on_tick run in a coroutine, so http.get can
 * wait for its response without holding up the system: the callback is
 * suspended there and resumed on a later tick with the result. Meanwhile
 * on_draw still runs, touches on the canvas are dropped, on_tick is not
 * called, and on_show / on_hide wait their turn. on_draw and the script's top
 * level cannot wait that way, so http.get there blocks.
 *
 * An app with `rotate = yes` runs in landscape too. A turn keeps the script
 * running: g.w() / g.h() and the axes of imu.read() follow the screen, and
 * on_draw runs again.
 *
 * The Lua state gets base/table/string/math/utf8/coroutine plus the host
 * libraries g / sys / store / http / json / led / buzzer / imu / mic (see
 * lua_bindings). io / os / package / debug and dofile/loadfile/load are
 * removed — the SD app is sandboxed. http.get only reaches the hosts listed in
 * the manifest's `net`, the device parts only those in its `uses` (the
 * microphone also needs the user's yes, asked once), and an app whose `api` is
 * above kLuaApiLevel is not run.
 *
 * The device parts answer only while the app is in front: not from on_hide, a
 * finalizer run when the state closes, or after the app asked to leave (Back,
 * the card going). Whatever it turned on — its LED colour, a tone, the
 * microphone, the IMU — the host turns off when it leaves the front; the
 * microphone and the IMU also stop once the app has not read them for kIdleUs.
 */
#pragma once

#include <cstdint>
#include <deque>
#include <memory>
#include <string>
#include <vector>

#include "alarm.h"
#include "app.h"
#include "app_common.h"
#include "hal_http.h"
#include "hal_imu.h"
#include "iconset.h"
#include "manifest.h"
#include "widget.h"
#include "widgets/button.h"

struct lua_State;

namespace apps {

class LuaApp : public App {
public:
    LuaApp(std::string dir, appstore::AppManifest manifest);
    ~LuaApp() override;

    void onCreate(const AppContext& ctx) override;
    void onLayout() override;
    bool supportsLandscape() const override { return manifest_.rotate; }
    void onResume() override;
    void onPause() override;
    void onDestroy() override;
    void onTick() override;
    void onSystemChanged() override;

    ui::Screen* screen() override { return &screen_; }
    const AppMeta& meta() const override { return meta_; }
    bool onBack() override { return false; }

    // --- accessors for lua_bindings -----------------------------------------
    static LuaApp* active() { return s_active_; }
    core::Framebuffer* activeFb() const { return cur_fb_; }
    const gfx::Font*   uiFont()  const { return ctx_.ui_font; }
    const gfx::IconSet* appIcons() const { return app_icons_.valid() ? &app_icons_ : nullptr; }
    const std::string& appDir()  const { return dir_; }
    const appstore::AppManifest& manifest() const { return manifest_; }
    bool  timedOut() const;           // deadline hook helper
    void  armDeadline();              // reset the per-callback watchdog
    void  showBusy();                 // corner "loading…" hint before a blocking call

    // http.get without blocking: true if `L` is the callback's own coroutine
    // and it can yield, i.e. the request can wait for its answer.
    bool canWait(lua_State* L) const;
    // Starts the request the callback then waits for; false if no task could
    // be started (http.get then blocks instead).
    bool startRequest(const std::string& url, int timeout_ms, size_t max_body);

    // --- device parts (API level 2), for lua_bindings ------------------------
    // What a call came to: done, or why not (the Lua side returns nil and the
    // reason as a string).
    enum class Access { Ok, NoPermission, Denied, Asking, Unavailable };
    Access ledSet(uint8_t r, uint8_t g, uint8_t b);
    Access ledOff();
    Access tone(int hz, int ms);
    Access toneStop();
    Access imuRead(hal::imu::Sample& out);
    Access micLevel(int& out);
    Access alarmGet(core::Alarm& out);
    Access alarmSet(const core::Alarm& a);

    // The status bar and the back button away, or back; while in front only.
    bool setFullscreen(bool on);
    static constexpr int64_t kIdleUs = 1'000'000;
    static constexpr int kMicWarmMs = 60;

private:
    class LuaView : public ui::Widget {
    public:
        explicit LuaView(LuaApp* a) : app_(a) {}
        void draw(core::Framebuffer& fb) override { app_->paint(fb); }
        bool onTouch(int x, int y, ui::TouchPhase p) override { return app_->touch(x, y, p); }
    private:
        LuaApp* app_;
    };

    void paint(core::Framebuffer& fb);
    static core::Rect busyBox();
    void drawBusy(core::Framebuffer& fb) const;
    std::string displayName() const;   // name / name_en for the UI language
    void leave();            // stop answering, then pop (Back, the card going)
    bool dirGone() const;    // the app's folder is no longer on the card
    void releaseDevices();   // everything off: the app left the front
    void idleDevices();      // the mic / IMU off when not read for kIdleUs
    bool touch(int x, int y, ui::TouchPhase phase);
    bool callCb(const char* name, int nargs, int nres = 0);  // pcall global; true => repaint
    bool runCb(const char* name, int nargs);   // the same in the coroutine
    bool resume(int nargs);                    // run co_ on; true => repaint
    void resetCoroutine();
    void finishRequest();                      // the response is in: resume
    void runQueued();                          // on_show / on_hide that waited
    void showOrHide(const char* name);
    void fail(const std::string& where);

    static LuaApp* s_active_;

    appstore::AppManifest manifest_;     // backs AppMeta's const char*
    AppMeta     meta_;
    std::string dir_;
    ui::Screen  screen_;
    LuaView     view_{this};
    ui::Button  back_;
    lua_State*  L_ = nullptr;
    gfx::IconSet app_icons_;
    std::vector<uint8_t> icon_blob_;   // backs app_icons_
    std::string error_;
    core::Framebuffer* cur_fb_ = nullptr;   // set only for the duration of paint()
    int64_t deadline_us_ = 0;
    bool    busy_shown_ = false;            // one loading hint per callback

    // The coroutine on_show / on_hide / on_touch / on_tick run in, kept in the
    // registry and reused; and the request it waits for, if any.
    lua_State* co_ = nullptr;
    int     co_ref_ = -1;
    const char* co_cb_ = "";                // the callback it runs, for errors
    bool    co_running_ = false;
    std::shared_ptr<hal::http::Pending> pending_;
    std::deque<const char*> queued_;        // "on_show" / "on_hide" while waiting

    bool    front_ = false;                 // in front and not leaving: devices answer
    uint32_t prompt_serial_ = 0;            // MicPromptApp::shownCount() when it asked

    // What this app turned on, so the host turns off only that.
    bool    full_ = false;                  // the status bar is hidden
    bool    led_on_ = false;
    bool    tone_on_ = false;
    bool    mic_on_ = false;
    bool    imu_on_ = false;
    int64_t mic_last_us_ = 0;
    int64_t imu_last_us_ = 0;
    bool    mic_prompted_ = false;          // asked this run; no answer means no
};

}  // namespace apps
