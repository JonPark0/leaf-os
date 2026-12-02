/*
 * Joins a saved network on its own (docs/design/wifi-known-networks.md).
 *
 * The station only ever tries the last network (core::Settings). When it gives
 * up, when there is no last network, and every kRetryUs while Wi-Fi is on and
 * not connected, this scans once and joins the strongest network in range that
 * /sd/.wifi/known.txt lists. Nothing happens while the last network works,
 * while Wi-Fi is off, without a card, or while 설정 -> Wi-Fi is open (it scans
 * and joins on its own, and two scans at once fail).
 *
 * tick() runs from the kernel's tick callback.
 */
#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "hal_wifi.h"
#include "known_networks.h"

namespace apps {

class WifiAutoJoin {
public:
    static constexpr int64_t kRetryUs = 10LL * 60 * 1000 * 1000;   // 10 minutes

    // `wifi_page_open`: 설정 -> Wi-Fi is the foreground app.
    void tick(bool wifi_page_open);

private:
    enum class State : uint8_t { Idle, Scanning, Joining };

    void startScan(const std::string& skip);
    void finishScan();

    State   state_ = State::Idle;
    hal::wifi::Status last_status_ = hal::wifi::Status::Off;
    bool    tried_ = false;          // an attempt has been made since boot
    int64_t last_try_us_ = 0;
    std::string skip_;               // the network that just failed
    std::string join_ssid_, join_pass_;
    std::vector<known_networks::Net> known_;   // read when the scan starts
};

}  // namespace apps
