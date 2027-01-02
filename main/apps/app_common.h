/*
 * Small shared helpers for app screens: a standard back button and the content
 * rectangle below the status bar.
 */
#pragma once

#include <cstdio>
#include <string>

#include "app.h"
#include "geometry.h"
#include "i18n.h"
#include "metrics.h"
#include "settings.h"
#include "status_bar.h"
#include "widgets/button.h"

namespace apps {

inline core::Rect contentRect() { return ui::metrics::content(); }

// Places `btn` as a back control just under the status bar and wires it to pop.
// A null label uses the translated default ("← 뒤로" / "← Back").
inline void makeBackButton(ui::Button& btn, const AppContext& ctx, const char* label = nullptr)
{
    btn.setFont(ctx.ui_font);
    btn.setLabel(label ? label : core::i18n::tr(core::i18n::BACK));
    btn.setBounds(ui::metrics::backButton());
    btn.onClick([ctx] { if (ctx.pop) ctx.pop(); });
}

// The screen orientation setting (quick settings, 화면).
// Hands the saved value to the kernel, which turns the screen on its next tick.
void applyOrientationSetting();
// Saves and applies the next choice.
void stepOrientation();
const char* orientationName(core::OrientationSetting v);
inline constexpr core::OrientationSetting kOrientationChoices[] = {
    core::OrientationSetting::Portrait,
    core::OrientationSetting::Landscape,
    core::OrientationSetting::LandscapeFlipped,
    core::OrientationSetting::Auto,
};

inline int bodyTop() { return ui::metrics::bodyTop(); }

// printf-style `fmt` with one "%s" (e.g. a translated "Author: %s").
inline std::string formatArg(const char* fmt, const std::string& arg)
{
    char buf[160];
    std::snprintf(buf, sizeof(buf), fmt, arg.c_str());
    return buf;
}

// `err` from hal_http (or code built on it) as one line that fits the screen:
// connection-level failures (no route, timeout, captive portal) read as "can't
// reach the internet"; anything else is put into `fmt` ("...: %s").
inline std::string netFailText(const char* fmt, const std::string& err)
{
    if (err.rfind("ESP_ERR_HTTP_", 0) == 0 || err.rfind("ESP_ERR_ESP_TLS_", 0) == 0 ||
        err == "ESP_FAIL" || err == "connection closed" || err == "read failed")
        return core::i18n::tr(core::i18n::STORE_NET_FAIL);
    return formatArg(fmt, err);
}

}  // namespace apps
