// Browser: a simulated station. The page's own network connection is the
// "Wi-Fi": joining any listed network succeeds while the browser is online,
// and requests then go out through fetch() (hal_http). The scan shows a fixed
// list of open networks: a password typed here would be kept in this site's
// browser storage for nothing, so the emulator never asks for one.
#include "hal_wifi.h"

#include <cstring>
#include <string>

#include <emscripten.h>

#include "hal_sys.h"
#include "settings.h"

EM_JS(int, js_online, (), { return navigator.onLine ? 1 : 0; });

namespace {
using hal::wifi::Status;

constexpr int64_t kJoinUs = 600'000;
constexpr int64_t kScanUs = 1'200'000;

struct FakeAp { const char* ssid; int8_t rssi; bool secured; };
constexpr FakeAp kAps[] = {
    {"Browser Wi-Fi", -42, false},
    {"LEAF-Home",     -58, false},
    {"Office-5G",     -71, false},
};

Status   s_status = Status::Off;
bool     s_want_conn = false;   // connect() asked to stay connected
Status   s_reported = Status::Off;
int64_t  s_join_at_us = 0;
int64_t  s_scan_done_us = 0;
bool     s_scanning = false;
bool     s_ntp_pending = false;
uint32_t s_ntp_syncs = 0;
}  // namespace

namespace hal::wifi {

esp_err_t init() { return ESP_OK; }

esp_err_t connect(const char* ssid, const char* /*pass*/)
{
    if (ssid == nullptr || ssid[0] == '\0') return ESP_ERR_INVALID_ARG;
    s_want_conn = true;
    s_status = Status::Connecting;
    s_join_at_us = hal::sys::nowUs() + kJoinUs;
    return ESP_OK;
}

esp_err_t connectSaved()
{
    const auto& st = core::Settings::instance();
    if (st.wifiSsid().empty()) return ESP_ERR_INVALID_STATE;
    return connect(st.wifiSsid().c_str(), st.wifiPass().c_str());
}

void disconnect()
{
    s_want_conn = false;
    s_status = Status::Off;
    s_join_at_us = 0;
}

Status status() { return s_status; }
bool connected() { return s_status == Status::Connected; }

bool ipString(char out[16])
{
    if (!connected()) { out[0] = '\0'; return false; }
    std::strcpy(out, "192.168.4.2");
    return true;
}

int8_t rssi() { return connected() ? kAps[0].rssi : 0; }

esp_err_t scanStart()
{
    s_scanning = true;
    s_scan_done_us = hal::sys::nowUs() + kScanUs;
    return ESP_OK;
}

bool scanBusy() { return s_scanning; }

int scanCollect(ScanResult* out, int max)
{
    int n = 0;
    for (const FakeAp& ap : kAps) {
        if (n >= max) break;
        std::strncpy(out[n].ssid, ap.ssid, sizeof(out[n].ssid) - 1);
        out[n].ssid[sizeof(out[n].ssid) - 1] = '\0';
        out[n].rssi = ap.rssi;
        out[n].secured = ap.secured;
        ++n;
    }
    return n;
}

void syncTimeSoon() { s_ntp_pending = true; }
uint32_t ntpSyncCount() { return s_ntp_syncs; }

bool poll()
{
    const int64_t now = hal::sys::nowUs();
    if (s_status == Status::Connecting && now >= s_join_at_us) {
        s_status = js_online() ? Status::Connected : Status::Failed;
        if (s_status == Status::Connected) s_ntp_pending = true;   // as after got-IP
    }
    if (s_status == Status::Connected && !js_online()) s_status = Status::Failed;
    // Back online: rejoin, as the device's retry does when the AP returns.
    if (s_status == Status::Failed && s_want_conn && js_online()) {
        s_status = Status::Connecting;
        s_join_at_us = now + kJoinUs;
    }
    if (s_scanning && now >= s_scan_done_us) s_scanning = false;
    // The browser's clock is already right; a sync just counts as done.
    if (s_ntp_pending && s_status == Status::Connected) {
        s_ntp_pending = false;
        ++s_ntp_syncs;
    }
    const bool changed = s_status != s_reported;
    s_reported = s_status;
    return changed;
}

}  // namespace hal::wifi
