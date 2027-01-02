#include "lua_app.h"
#include "hal_sys.h"

#include <cstdio>
#include <cstring>
#include <sys/stat.h>
#include <utility>

#include <esp_log.h>

#include "lua.hpp"

#include "app_alarm/alarm_service.h"
#include "display_manager.h"
#include "hal_buzzer.h"
#include "hal_led.h"
#include "hal_mic.h"
#include "mic_prompt.h"
#include "settings.h"
#include "font.h"
#include "i18n.h"
#include "iconset.h"
#include "kernel.h"
#include "lua_bindings.h"
#include "metrics.h"

namespace apps {
namespace {
constexpr char TAG[] = "lua_app";
constexpr long kMaxSheet = 256 * 1024;             // icon.m5i, as the catalog's file limit
constexpr int64_t kCallbackBudgetUs = 9'000'000;   // per-callback watchdog
}  // namespace

LuaApp* LuaApp::s_active_ = nullptr;

LuaApp::LuaApp(std::string dir, appstore::AppManifest manifest)
    : manifest_(std::move(manifest)), meta_{""}, dir_(std::move(dir))
{
    meta_ = AppMeta{manifest_.id.c_str()};
}

LuaApp::~LuaApp()
{
    pending_.reset();
    if (L_) { lua_close(L_); L_ = nullptr; co_ = nullptr; }
    if (s_active_ == this) s_active_ = nullptr;
}

void LuaApp::armDeadline() { deadline_us_ = hal::sys::nowUs() + kCallbackBudgetUs; }
bool LuaApp::timedOut() const { return hal::sys::nowUs() > deadline_us_; }

// A small bottom-right "loading…" chip. While a callback waits for http.get
// it is part of the normal paint, over the app's on_draw output.
core::Rect LuaApp::busyBox()
{
    constexpr int bw = 176, bh = 48;
    return {core::screenW() - bw - 14, core::screenH() - bh - 14, bw, bh};
}

void LuaApp::drawBusy(core::Framebuffer& fb) const
{
    const core::Rect box = busyBox();
    const int bh = box.h;
    fb.fillRect(box, core::kBlack);                                   // 2px frame
    fb.fillRect({box.x + 2, box.y + 2, box.w - 4, box.h - 4}, core::kWhite);

    int tx = box.x + 14;
    if (const gfx::IconSet* is = gfx::uiIcons()) {
        const gfx::Icon ic = is->find("clock");
        if (ic) { is->draw(fb, tx, box.y + (bh - ic.h) / 2, ic, core::kBlack); tx += ic.w + 10; }
    }
    const gfx::Font* f = ctx_.ui_font;
    if (f && f->valid())
        f->draw(fb, tx, box.y + (bh - f->lineHeight()) / 2 + f->ascent(),
                core::i18n::tr(core::i18n::LUA_LOADING), core::kBlack);
}

// Where http.get has to block (on_draw, the top level, inside a C call), the
// chip is painted and flushed synchronously first; the next normal repaint
// paints over it. Once per callback (busy_shown_ is cleared in callCb).
void LuaApp::showBusy()
{
    if (busy_shown_) return;
    busy_shown_ = true;
    auto& dm = core::DisplayManager::instance();
    drawBusy(dm.fb());
    dm.invalidate(busyBox(), core::RefreshHint::Feedback);
    dm.flush();
}

void LuaApp::fail(const std::string& where)
{
    const char* msg = L_ ? lua_tostring(L_, -1) : nullptr;
    error_ = where + ": " + (msg ? msg : "?");
    ESP_LOGE(TAG, "%s", error_.c_str());
    if (L_) lua_pop(L_, 1);
    setFullscreen(false);   // the message, and a way out
}

// pcall a global function `name` with `nargs` already on the stack (pushed by
// the caller). Returns true if the callback asked for a repaint. Missing
// callback: cleans the args and returns false.
bool LuaApp::callCb(const char* name, int nargs, int /*nres*/)
{
    if (!L_) return false;                                    // newstate failed
    if (!error_.empty()) { lua_pop(L_, nargs); return false; }
    lua_getglobal(L_, name);
    if (!lua_isfunction(L_, -1)) { lua_pop(L_, nargs + 1); return false; }
    if (nargs) lua_insert(L_, -(nargs + 1));   // move fn below the args

    s_active_ = this;
    busy_shown_ = false;
    armDeadline();
    if (lua_pcall(L_, nargs, 1, 0) != LUA_OK) { fail(name); return false; }
    const bool repaint = lua_toboolean(L_, -1);
    lua_pop(L_, 1);
    return repaint;
}

// ---- callbacks in the coroutine ---------------------------------------------

// Like callCb, but in co_, so http.get inside can wait for its answer.
bool LuaApp::runCb(const char* name, int nargs)
{
    if (!L_) return false;
    if (!error_.empty()) { lua_pop(L_, nargs); return false; }
    lua_getglobal(L_, name);
    if (!lua_isfunction(L_, -1)) { lua_pop(L_, nargs + 1); return false; }
    if (nargs) lua_insert(L_, -(nargs + 1));   // move fn below the args
    if (!co_) {
        co_ = lua_newthread(L_);                 // inherits the watchdog hook
        co_ref_ = luaL_ref(L_, LUA_REGISTRYINDEX);
    }
    lua_xmove(L_, co_, nargs + 1);
    co_cb_ = name;
    return resume(nargs);
}

bool LuaApp::resume(int nargs)
{
    s_active_ = this;
    busy_shown_ = false;
    armDeadline();
    int nres = 0;
    co_running_ = true;
    const int st = lua_resume(co_, L_, nargs, &nres);
    co_running_ = false;

    if (st == LUA_YIELD && pending_) {          // waiting in http.get
        lua_pop(co_, nres);
        return false;
    }
    if (st == LUA_YIELD) {                      // coroutine.yield() outside a coroutine
        lua_pop(co_, nres);
        lua_pushstring(L_, "attempt to yield from outside a coroutine");
        resetCoroutine();
        fail(co_cb_);
        return false;
    }
    if (st != LUA_OK) {
        lua_xmove(co_, L_, 1);                  // the error
        resetCoroutine();
        fail(co_cb_);
        return false;
    }
    const bool repaint = nres > 0 && lua_toboolean(co_, -nres);
    lua_settop(co_, 0);
    return repaint;
}

void LuaApp::resetCoroutine()
{
    pending_.reset();
    lua_closethread(co_, L_);
    lua_settop(co_, 0);
}

bool LuaApp::canWait(lua_State* L) const
{
    return co_running_ && L == co_ && !pending_ && lua_isyieldable(L);
}

bool LuaApp::startRequest(const std::string& url, int timeout_ms, size_t max_body)
{
    pending_ = hal::http::getAsync(url, timeout_ms, max_body);
    if (!pending_) return false;
    // Show what the callback set up before the request (a "loading" line, as
    // the weather app does), with the chip over it.
    screen_.invalidateRect({0, 0, core::screenW(), core::screenH()});
    return true;
}

void LuaApp::finishRequest()
{
    const hal::http::Response r = hal::http::take(*pending_);
    pending_.reset();
    screen_.invalidateRect(busyBox());
    // The results of http.get, as its blocking form returns them.
    if (!r.ok) {
        lua_pushnil(co_);
        lua_pushstring(co_, r.error.c_str());
    } else {
        lua_pushlstring(co_, r.body.data(), r.body.size());
        lua_pushinteger(co_, r.status);
    }
    if (resume(2)) screen_.invalidateAll();
    runQueued();
}

// on_show / on_hide that came while a callback waited, in order. on_hide runs
// as it would have then: the device parts do not answer in it.
void LuaApp::runQueued()
{
    while (!pending_ && !queued_.empty()) {
        const char* name = queued_.front();
        queued_.pop_front();
        const bool hide = std::strcmp(name, "on_hide") == 0;
        const bool was_front = front_;
        if (hide) front_ = false;
        runCb(name, 0);
        if (hide) {
            front_ = was_front;
            releaseDevices();
        } else {
            screen_.invalidateAll();
        }
    }
}

void LuaApp::showOrHide(const char* name)
{
    if (pending_ || !queued_.empty()) queued_.push_back(name);
    else runCb(name, 0);
}

void LuaApp::onCreate(const AppContext& ctx)
{
    App::onCreate(ctx);
    screen_.setBackground(core::kWhite);

    screen_.add(&view_);

    makeBackButton(back_, ctx);
    back_.onClick([this] { leave(); });
    screen_.add(&back_);              // on top of the Lua canvas

    // Optional per-app icon sheet.
    FILE* f = std::fopen((dir_ + "/icon.m5i").c_str(), "rb");
    if (f) {
        std::fseek(f, 0, SEEK_END);
        long n = std::ftell(f);
        std::fseek(f, 0, SEEK_SET);
        if (n > 0 && n <= kMaxSheet) {
            icon_blob_.resize(static_cast<size_t>(n));
            if (std::fread(icon_blob_.data(), 1, icon_blob_.size(), f) == icon_blob_.size())
                app_icons_.load(icon_blob_.data(), icon_blob_.size());
        }
        std::fclose(f);
    }

    if (manifest_.api > kLuaApiLevel) {
        char msg[96];
        std::snprintf(msg, sizeof(msg), core::i18n::tr(core::i18n::LUA_NEEDS_FIRMWARE),
                      manifest_.api, kLuaApiLevel);
        error_ = msg;
        ESP_LOGW(TAG, "%s needs Lua API %d, firmware has %d",
                 manifest_.id.c_str(), manifest_.api, kLuaApiLevel);
        return;
    }

    L_ = luaL_newstate();
    if (!L_) { error_ = "out of memory (luaL_newstate)"; return; }
    luaapp_open(L_);

    const std::string path = dir_ + "/" + manifest_.entry;
    s_active_ = this;
    armDeadline();
    if (luaL_loadfilex(L_, path.c_str(), "t") != LUA_OK) { fail("load"); return; }
    if (lua_pcall(L_, 0, 0, 0) != LUA_OK) { fail("run"); return; }
}

void LuaApp::onLayout()
{
    view_.setBounds({0, 0, core::screenW(), core::screenH()});
    back_.setBounds(ui::metrics::backButton());
}

void LuaApp::onResume()
{
    // The card may have gone while a page covered this one (only the top app
    // hears onSystemChanged).
    if (dirGone()) { leave(); return; }
    // A prompt that never opened (dropped for another push in the same tick)
    // was not a no.
    if (mic_prompted_ && MicPromptApp::shownCount() == prompt_serial_) mic_prompted_ = false;
    front_ = true;
    showOrHide("on_show");
    screen_.invalidateAll();
}

void LuaApp::onPause()
{
    front_ = false;
    showOrHide("on_hide");
    releaseDevices();
}

void LuaApp::onDestroy()
{
    front_ = false;
    // A request still running finishes on its own; its task holds the rest.
    pending_.reset();
    queued_.clear();
    // Finalizers run in lua_close; with front_ off they cannot turn anything
    // on, and releasing after it catches anything they tried.
    if (L_) { lua_close(L_); L_ = nullptr; co_ = nullptr; }
    releaseDevices();
}

void LuaApp::leave()
{
    front_ = false;
    releaseDevices();
    if (ctx_.pop) ctx_.pop();
}

bool LuaApp::dirGone() const
{
    struct stat st{};
    return ::stat(dir_.c_str(), &st) != 0;
}

void LuaApp::onTick()
{
    idleDevices();
    if (pending_) {
        if (hal::http::done(*pending_)) finishRequest();
        return;                                  // no on_tick while waiting
    }
    if (runCb("on_tick", 0)) screen_.invalidateAll();
}

std::string LuaApp::displayName() const
{
    if (core::i18n::lang() == core::i18n::En && !manifest_.name_en.empty()) return manifest_.name_en;
    return manifest_.name.empty() ? manifest_.id : manifest_.name;
}

// ---- device parts -----------------------------------------------------------

LuaApp::Access LuaApp::ledSet(uint8_t r, uint8_t g, uint8_t b)
{
    if (!appstore::usesPart(manifest_, "led")) return Access::NoPermission;
    if (!front_) return Access::Unavailable;
    hal::led::set(r, g, b);
    led_on_ = true;
    return Access::Ok;
}

LuaApp::Access LuaApp::ledOff()
{
    if (!appstore::usesPart(manifest_, "led")) return Access::NoPermission;
    if (!front_) return Access::Unavailable;
    hal::led::off();
    led_on_ = false;
    return Access::Ok;
}

LuaApp::Access LuaApp::tone(int hz, int ms)
{
    if (!appstore::usesPart(manifest_, "buzzer")) return Access::NoPermission;
    if (!front_) return Access::Unavailable;
    hal::buzzer::tone(hz, ms);
    tone_on_ = true;
    return Access::Ok;
}

LuaApp::Access LuaApp::toneStop()
{
    if (!appstore::usesPart(manifest_, "buzzer")) return Access::NoPermission;
    if (!front_) return Access::Unavailable;
    hal::buzzer::stop();
    tone_on_ = false;
    return Access::Ok;
}

LuaApp::Access LuaApp::imuRead(hal::imu::Sample& out)
{
    if (!appstore::usesPart(manifest_, "imu")) return Access::NoPermission;
    if (!front_) return Access::Unavailable;
    // Counted as on before the read: a read that fails may still have woken it.
    imu_on_ = true;
    imu_last_us_ = hal::sys::nowUs();
    if (!hal::imu::read(out)) return Access::Unavailable;   // wakes it (and loads it the first time)
    return Access::Ok;
}

LuaApp::Access LuaApp::micLevel(int& out)
{
    if (!appstore::usesPart(manifest_, "mic")) return Access::NoPermission;
    if (!front_) return Access::Unavailable;
    switch (core::Settings::instance().micPermission(manifest_.id)) {
        case core::Settings::kDenied:
            return Access::Denied;
        case core::Settings::kNotAsked:
            // Ask once per run: a Back from the prompt is a no for now, so an
            // app that asks again in on_show does not bring it straight back.
            if (mic_prompted_ || !ctx_.push) return Access::Denied;
            mic_prompted_ = true;
            prompt_serial_ = MicPromptApp::shownCount();
            ctx_.push(new MicPromptApp(manifest_.id, displayName()));
            return Access::Asking;
        case core::Settings::kAllowed:
            break;
    }
    if (!mic_on_) {
        if (hal::mic::start() != ESP_OK) return Access::Unavailable;
        mic_on_ = true;
        // Let the level's 50 ms window fill, so the first reading is real.
        hal::sys::delayMs(kMicWarmMs);
    }
    mic_last_us_ = hal::sys::nowUs();
    out = hal::mic::level();
    return Access::Ok;
}

LuaApp::Access LuaApp::alarmGet(core::Alarm& out)
{
    if (!appstore::usesPart(manifest_, "alarm")) return Access::NoPermission;
    out = alarm::get();
    return Access::Ok;
}

LuaApp::Access LuaApp::alarmSet(const core::Alarm& a)
{
    if (!appstore::usesPart(manifest_, "alarm")) return Access::NoPermission;
    if (!front_) return Access::Unavailable;
    alarm::set(a);
    return Access::Ok;
}

bool LuaApp::setFullscreen(bool on)
{
    if (on && !front_) return false;
    if (on == full_) return true;
    full_ = on;
    core::Kernel::instance().statusBar().setVisible(!on);
    back_.setVisible(!on);
    screen_.invalidateAll();
    return true;
}

void LuaApp::releaseDevices()
{
    setFullscreen(false);
    if (led_on_)  { hal::led::off(); led_on_ = false; }
    if (tone_on_) { hal::buzzer::stop(); tone_on_ = false; }
    if (mic_on_)  { hal::mic::stop(); mic_on_ = false; }
    if (imu_on_)  { hal::imu::release(hal::imu::User::App); imu_on_ = false; }
}

void LuaApp::idleDevices()
{
    const int64_t now = hal::sys::nowUs();
    if (mic_on_ && now - mic_last_us_ > kIdleUs) { hal::mic::stop(); mic_on_ = false; }
    if (imu_on_ && now - imu_last_us_ > kIdleUs) { hal::imu::release(hal::imu::User::App); imu_on_ = false; }
}

void LuaApp::onSystemChanged()
{
    if (dirGone()) {                                // card / folder gone
        ESP_LOGI(TAG, "%s vanished — leaving", dir_.c_str());
        leave();
    }
}

void LuaApp::paint(core::Framebuffer& fb)
{
    if (!error_.empty()) {
        fb.fillRect({0, 0, core::screenW(), core::screenH()}, core::kWhite);
        const gfx::Font* f = ctx_.ui_font;
        if (f && f->valid()) {
            int y = bodyTop();
            std::string s = error_;
            size_t pos;
            while ((pos = s.find('\n')) != std::string::npos || !s.empty()) {
                std::string ln = (pos == std::string::npos) ? s : s.substr(0, pos);
                f->draw(fb, 12, y + f->ascent(), ln.c_str(), core::kBlack);
                y += f->lineHeight();
                if (pos == std::string::npos) break;
                s.erase(0, pos + 1);
            }
        }
        return;
    }
    s_active_ = this;
    cur_fb_ = &fb;
    armDeadline();
    callCb("on_draw", 0);
    cur_fb_ = nullptr;
    if (pending_) drawBusy(fb);
}

bool LuaApp::touch(int x, int y, ui::TouchPhase phase)
{
    if (!error_.empty() || !L_) return false;
    if (pending_) return true;                   // dropped while a callback waits
    const char* ph = phase == ui::TouchPhase::Down ? "down"
                   : phase == ui::TouchPhase::Move ? "move" : "up";
    lua_pushinteger(L_, x);
    lua_pushinteger(L_, y);
    lua_pushstring(L_, ph);
    if (runCb("on_touch", 3)) screen_.invalidateAll();
    return true;   // the Lua canvas consumes the gesture
}

}  // namespace apps
