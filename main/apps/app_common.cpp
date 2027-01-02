#include "app_common.h"

#include <iterator>

#include "kernel.h"

namespace apps {

using core::OrientationSetting;

const char* orientationName(OrientationSetting v)
{
    using namespace core::i18n;
    switch (v) {
        case OrientationSetting::Landscape:        return tr(ORIENT_LAND);
        case OrientationSetting::LandscapeFlipped: return tr(ORIENT_LAND_FLIP);
        case OrientationSetting::Auto:             return tr(ORIENT_AUTO);
        case OrientationSetting::Portrait:         break;
    }
    return tr(ORIENT_PORTRAIT);
}

void applyOrientationSetting()
{
    auto& kernel = core::Kernel::instance();
    const OrientationSetting v = core::Settings::instance().orientation();
    kernel.setAutoOrientation(v == OrientationSetting::Auto);
    core::Orientation o = core::Orientation::Portrait;
    switch (v) {
        case OrientationSetting::Auto:             return;   // from the one it has now
        case OrientationSetting::Landscape:        o = core::Orientation::Landscape; break;
        case OrientationSetting::LandscapeFlipped: o = core::Orientation::LandscapeFlipped; break;
        case OrientationSetting::Portrait:         break;
    }
    kernel.setWantedOrientation(o);
}

void stepOrientation()
{
    auto& st = core::Settings::instance();
    const size_t n = std::size(kOrientationChoices);
    size_t i = 0;
    while (i < n && kOrientationChoices[i] != st.orientation()) ++i;
    st.setOrientation(kOrientationChoices[(i + 1) % n]);
    applyOrientationSetting();
}

}  // namespace apps
