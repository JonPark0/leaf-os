# Joining saved Wi-Fi networks on its own

Status: design, 2026-11-30.

## Goal

The device remembers every network the user has joined in
`/sd/.wifi/known.txt`, but it only ever connects to the last one, the network
in NVS (`core::Settings::wifiSsid`). Away from that network, for example at
the office after setting up at home, it tries five times over about 18 s,
gives up (설정 → Wi-Fi shows "연결 실패") and stays offline until the user picks
a network there, even when a saved network is in range.

When the station gives up, or when there is no saved network at boot, scan
once and join the strongest saved network in range. Nothing changes while the
last network works.

Out of scope: hidden networks, choosing between networks by anything but
signal strength, enterprise (802.1X) networks, and keeping a network list in
NVS without an SD card.

## 1. When it runs

The auto-join starts a scan when Wi-Fi is on (`Settings::wifiAutoConnect()`),
the SD card is mounted, `known.txt` lists a network, and one of these happens:

| Trigger | Typical case |
|---|---|
| Wi-Fi is on and NVS has no network (at boot, or when it is switched on) | a card set up on another device, or NVS cleared |
| `hal::wifi::status()` becomes `Failed` (at boot, after switching on, or after losing the link) | the last network is out of range |
| every 10 minutes while on, not connected and nothing else is trying | the user walks into range later |

`/sd/.wifi.txt` provisioning at boot (`provisionWifiFromSd`) still runs first.

It does not run while 설정 → Wi-Fi is the foreground app: that screen scans and
joins on its own, and two scans at once fail ("STA is connecting").

## 2. Picking a network

From the scan (strongest first, hidden networks already dropped) take the
first SSID that is in `known.txt`, skipping the network that just failed. An
open network matches too, with an empty password. No match: stay `Failed` and
wait for the next trigger.

The choice is a pure function, `pickKnown(known, scan, skip_ssid)`, in a
host-clean file with a test.

## 3. Joining

`hal::wifi::connect(ssid, pass)` as 설정 → Wi-Fi does. On `Connected`, the
network is written to NVS (`Settings::setWifi`), so the next boot goes straight
to it and the 설정 list shows its name. If it fails, the next candidate is not
tried at once; the 10-minute retry covers it, so a wrong saved password cannot
make the device cycle through networks.

## 4. Where the code goes

- `known.txt` reading moves out of `WifiApp` into
  `apps/app_wifi/known_networks.{h,cpp}`: parse (host-clean, `ssid\tpassword`
  lines, duplicates collapsed, the old `/sd/wifi/known.txt` still read once),
  load and save. `WifiApp` uses it; its behaviour does not change.
- `apps::WifiAutoJoin`, a small state machine (idle, scanning, joining) ticked
  from the `Kernel::onTick` callback in `main.cpp`. It uses only the existing
  `hal::wifi` calls (`scanStart`, `scanBusy`, `scanCollect`, `connect`,
  `status`). The kernel does not change.

## 5. What the user sees

Nothing new on screen. The status bar's Wi-Fi mark comes on when the join
succeeds, and 설정 shows the new network's name. The serial log records each
attempt ("auto-join: 'office' -62 dBm").

## 6. Power

A scan takes about 2 s of radio time. The 10-minute retry while out of range
costs about 0.3% radio duty; it stops as soon as Wi-Fi is switched off.

## 7. Tests

- Host (`tests/test_wifi.cpp`, new): parsing (tabs, no password, CRLF lines,
  duplicates keep the last password, blank lines); `pickKnown` (strongest
  known wins, the failed SSID is skipped, nothing known in range, an open
  network, SSIDs that differ only in case are different).
- Device: boot away from the NVS network with another saved one in range
  (joins it within about 25 s, NVS updated); walk out of range and back
  (joins again within 10 minutes); Wi-Fi off (no scans); 설정 → Wi-Fi open
  (no auto-join while it is up); no SD card (nothing happens).
