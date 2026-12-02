/*
 * Saved Wi-Fi networks: /sd/.wifi/known.txt, one "ssid<TAB>password" per
 * line (the password may be empty for an open network). Shared by 설정 ->
 * Wi-Fi, which adds and forgets networks, and the auto-join, which picks one
 * in range.
 *
 * parse / format / pick are host-clean (tests/test_wifi.cpp); load / save
 * touch the SD card.
 */
#pragma once

#include <string>
#include <vector>

namespace apps::known_networks {

struct Net {
    std::string ssid;
    std::string pass;   // empty: open network
};

// Reads the file's text. Blank lines and lines without an SSID are skipped,
// CR before LF is dropped, and a repeated SSID keeps its first place and its
// last password. `lines`, when given, gets the number of non-blank lines, so
// a caller can tell the file needs rewriting (lines != result size).
std::vector<Net> parse(const std::string& text, int* lines = nullptr);

// The file's text for `nets`.
std::string format(const std::vector<Net>& nets);

// The saved network to join: the first SSID of `in_range` (strongest first)
// that is saved, other than `skip`. SSIDs compare exactly, case included.
// nullptr when none is in range.
const Net* pick(const std::vector<Net>& known, const std::vector<std::string>& in_range,
                const std::string& skip);

// The card's list. Empty without a card or a file. Also reads the older
// /sd/wifi/known.txt, and rewrites the file once when it moved or had
// repeats.
std::vector<Net> load();

// Rewrites the card's list. No-op without a card.
void save(const std::vector<Net>& nets);

}  // namespace apps::known_networks
