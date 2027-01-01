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
        case OrientationSetting::Portrait:         break;
    }
    return tr(ORIENT_PORTRAIT);
}

void applyOrientationSetting()
{
    core::Orientation o = core::Orientation::Portrait;
    switch (core::Settings::instance().orientation()) {
        case OrientationSetting::Landscape:        o = core::Orientation::Landscape; break;
        case OrientationSetting::LandscapeFlipped: o = core::Orientation::LandscapeFlipped; break;
        case OrientationSetting::Portrait:         break;
    }
    core::Kernel::instance().setWantedOrientation(o);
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
