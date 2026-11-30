// Browser: the RTC is the browser's local clock. 설정 -> 시간 can still move
// it; the difference is kept for the page's lifetime.
#include "hal_rtc.h"

#include <ctime>

#include <sys/time.h>

namespace {
time_t s_offset_s = 0;

hal::rtc::DateTime fromTm(const struct tm& tm)
{
    hal::rtc::DateTime d;
    d.year = tm.tm_year + 1900;
    d.month = tm.tm_mon + 1;
    d.day = tm.tm_mday;
    d.hour = tm.tm_hour;
    d.minute = tm.tm_min;
    d.second = tm.tm_sec;
    d.weekday = tm.tm_wday;
    return d;
}

hal::rtc::DateTime localNow()
{
    const time_t t = time(nullptr);
    struct tm tm = {};
    localtime_r(&t, &tm);
    return fromTm(tm);
}
}  // namespace

namespace hal::rtc {

esp_err_t init() { return ESP_OK; }
bool timeInvalid() { return false; }

bool get(DateTime& out)
{
    const time_t t = toUnix(localNow()) + s_offset_s;
    struct tm tm = {};
    gmtime_r(&t, &tm);   // toUnix() treats the wall clock as UTC, as the device does
    out = fromTm(tm);
    return true;
}

bool set(const DateTime& dt)
{
    s_offset_s = toUnix(dt) - toUnix(localNow());
    return true;
}

bool setUnix(time_t t)
{
    struct tm tm = {};
    gmtime_r(&t, &tm);
    return set(fromTm(tm));
}

// Same days-from-civil arithmetic as main/hal/hal_rtc.cpp.
time_t toUnix(const DateTime& d)
{
    int y = d.year;
    const unsigned m = static_cast<unsigned>(d.month);
    const unsigned day = static_cast<unsigned>(d.day);
    y -= m <= 2;
    const int era = (y >= 0 ? y : y - 399) / 400;
    const unsigned yoe = static_cast<unsigned>(y - era * 400);
    const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + day - 1;
    const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    const long long days = static_cast<long long>(era) * 146097 + static_cast<long long>(doe) - 719468;
    return static_cast<time_t>(days * 86400 + d.hour * 3600 + d.minute * 60 + d.second);
}

}  // namespace hal::rtc

// The firmware also sets the C library clock (main.cpp at boot from the RTC,
// 설정 -> 시간 on save). The browser's clock cannot be moved, so this accepts
// the call and leaves it; hal::rtc above carries the user's time instead.
extern "C" int settimeofday(const struct timeval*, const struct timezone*) { return 0; }
