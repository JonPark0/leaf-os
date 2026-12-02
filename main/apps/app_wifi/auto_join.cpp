#include "auto_join.h"

#include <utility>
#include <vector>

#include <esp_log.h>

#include "hal_storage.h"
#include "hal_sys.h"
#include "known_networks.h"
#include "settings.h"

namespace apps {
namespace {
constexpr char TAG[] = "wifi_auto";
constexpr int kMaxScan = 24;
}  // namespace

void WifiAutoJoin::tick(bool wifi_page_open)
{
    using hal::wifi::Status;
    const auto& st = core::Settings::instance();
    const Status s = hal::wifi::status();
    const Status prev = last_status_;
    last_status_ = s;

    const bool allowed = st.wifiAutoConnect() && !wifi_page_open &&
                         hal::storage::state() == hal::storage::State::Mounted;
    if (!allowed) {
        // A scan already started finishes on its own; its results are left.
        // A join already started is the station's now, as if the page made it.
        if (state_ == State::Scanning && !hal::wifi::scanBusy()) state_ = State::Idle;
        if (state_ == State::Joining) state_ = State::Idle;
        return;
    }

    const int64_t now = hal::sys::nowUs();
    switch (state_) {
        case State::Idle: {
            if (s != Status::Failed && s != Status::Off) return;   // connected or trying
            // The last network just gave up: try another one at once, not that one.
            if (s == Status::Failed && prev != Status::Failed) {
                startScan(st.wifiSsid());
                return;
            }
            // No last network (at boot, or Wi-Fi just switched on), and then
            // every kRetryUs, any saved network.
            if (!tried_ || now - last_try_us_ >= kRetryUs) startScan("");
            return;
        }
        case State::Scanning:
            if (!hal::wifi::scanBusy()) finishScan();
            return;
        case State::Joining:
            if (s == Status::Connected) {
                ESP_LOGI(TAG, "joined '%s'", join_ssid_.c_str());
                core::Settings::instance().setWifi(join_ssid_, join_pass_);
                state_ = State::Idle;
            } else if (s == Status::Failed || s == Status::Off) {
                // The next network waits for the retry, so a wrong saved
                // password cannot make it cycle through them.
                ESP_LOGW(TAG, "'%s' failed", join_ssid_.c_str());
                state_ = State::Idle;
            }
            return;
    }
}

void WifiAutoJoin::startScan(const std::string& skip)
{
    tried_ = true;
    last_try_us_ = hal::sys::nowUs();
    known_ = known_networks::load();
    if (known_.empty()) return;
    if (hal::wifi::scanStart() != ESP_OK) return;
    skip_ = skip;
    state_ = State::Scanning;
}

void WifiAutoJoin::finishScan()
{
    state_ = State::Idle;
    static hal::wifi::ScanResult res[kMaxScan];
    const int n = hal::wifi::scanCollect(res, kMaxScan);
    std::vector<std::string> in_range;
    in_range.reserve(n);
    for (int i = 0; i < n; ++i) in_range.emplace_back(res[i].ssid);

    const std::vector<known_networks::Net> known = std::move(known_);
    known_.clear();
    const known_networks::Net* k = known_networks::pick(known, in_range, skip_);
    if (!k) {
        ESP_LOGI(TAG, "no saved network in range (%d seen)", n);
        return;
    }
    int rssi = 0;
    for (int i = 0; i < n; ++i)
        if (k->ssid == res[i].ssid) { rssi = res[i].rssi; break; }
    ESP_LOGI(TAG, "auto-join: '%s' %d dBm", k->ssid.c_str(), rssi);
    join_ssid_ = k->ssid;
    join_pass_ = k->pass;
    if (hal::wifi::connect(join_ssid_.c_str(), join_pass_.c_str()) != ESP_OK) return;
    last_status_ = hal::wifi::status();
    state_ = State::Joining;
}

}  // namespace apps
