---
title: "Using LEAF OS: home, gestures, the reader, apps and settings"
description: "How LEAF OS works on the M5Stack PaperMono-Lite. The home screen, the pull-down and swipe-up gestures, quick settings, the bookshelf and reader, the file manager, the app store, and every settings page."
nav_order: 3
nav_title: "Using LEAF OS"
---

# Using LEAF OS
{: .no_toc }

1. TOC
{:toc}

Screens are in Korean or English, from 설정 → 언어 / Language. This page gives
both names where they differ.

## Touch, keys and the screen

Everything acts when your finger lifts, with one refresh: an e-paper panel cannot
animate. The side keys `A` and `B` change the front-light's brightness.

Changes use a fast partial refresh. With 설정 → 화면 / 글꼴 → 부분 새로고침만 /
Partial refresh only off, every so often the panel does a full refresh, which
flashes black once, to clear the ghosting partial refreshes leave. 빠른 설정 →
화면 지우기 / Clear screen does one on demand.

## Home

<div class="screens">
  <figure><img src="assets/screens/en/home.png" alt="Home screen" width="180" height="300"><figcaption>Home</figcaption></figure>
  <figure><img src="assets/screens/en/quick-settings.png" alt="Quick settings: brightness, Wi-Fi, Clear screen, battery and time, Settings" width="180" height="300"><figcaption>Quick settings</figcaption></figure>
</div>

The top row holds the system: 책 / Books, 파일 / Files, 앱 / Apps and 설정 /
Settings. Below the line are the Lua apps on the SD card.

The status bar shows the time, the brightness, Wi-Fi and the battery.

## Gestures

| Gesture | Where it starts | Does |
|---|---|---|
| Pull down | the status bar | opens 빠른 설정 / Quick settings |
| Swipe up | the bottom edge (40 px) | goes home, closing every app on the way |

Taps keep working everywhere. 설정 → 제스처 / Gestures turns both off. The
[design note](design/gestures.md) has the exact rules.

**Quick settings** has the brightness, Wi-Fi on or off, 화면 방향 / Orientation,
화면 지우기 / Clear screen, the battery and time, and a way into 설정.

Orientation steps through portrait, landscape (the device's right edge up) and
landscape flipped (its left edge up) and 자동 / Auto. Auto follows how you hold
the device: hold it the new way for about a second and the screen turns. Lying
flat, upside down or shaken, it stays as it is, and it waits while an app such
as 수평계 uses the motion sensor. 설정 → 화면 / 글꼴 has it too. Every system
screen and the reader turn; the reader keeps your place. SD apps turn
if they say they can, as the four bundled ones do; the others stay in portrait.

## Books and the reader

<div class="screens">
  <figure><img src="assets/screens/en/bookshelf.png" alt="The bookshelf: EPUB and TXT books with their type" width="180" height="300"><figcaption>Bookshelf</figcaption></figure>
  <figure><img src="assets/screens/en/reader.png" alt="A page of an EPUB book" width="180" height="300"><figcaption>Reading</figcaption></figure>
  <figure><img src="assets/screens/en/reader-menu.png" alt="The reader with the status bar, Back and Settings shown" width="180" height="300"><figcaption>Centre tap</figcaption></figure>
</div>

책 / Books lists the `.epub` and `.txt` files in `/Books` and at the card's root,
with the book you read last at the top. A book also opens from 파일 / Files.

- Tap the right third of the page for the next page, the left third for the
  previous one.
- Tap the centre for the status bar, Back and 설정 / Settings: text size, margin
  and line spacing. A `.txt` book also has 줄마다 문단 / Split at lines: turn it on
  for a file with one paragraph per line and no blank lines between them. The typeface is in 설정 → 화면 / 글꼴.
- Your place is kept per book, in a hidden `.<book>.pos` file beside it, and
  survives a change of font or size.

EPUB images show as `[그림]` / `[image]`; the reader is for text.

## Files

파일 / Files browses the SD card: folders first, `..` to go up, each file with its
type and size. Names starting with a dot are hidden. Removing the card closes it.

## Apps

<div class="screens">
  <figure><img src="assets/screens/en/store.png" alt="The app store" width="180" height="300"><figcaption>App store</figcaption></figure>
  <figure><img src="assets/screens/en/level.png" alt="The Level app" width="180" height="300"><figcaption>Level (Lua)</figcaption></figure>
</div>

앱 / Apps is the app store. It needs Wi-Fi. It lists the apps in the
[catalog](https://jonpark0.github.io/leaf-os/catalog/v1/index.json), and each
app's page shows who made it, its size, the hosts it may reach (인터넷 접속 /
Internet access) and the parts of the device it uses (기기 사용 / Uses on the
device), then installs, updates or deletes it. An update that adds a host or a
part marks it as new. Installed apps appear on the home screen.

An app that wants the microphone asks the first time, once. Deleting the app
forgets the answer.

The clock's 설정 / Settings has the 12 or 24 h display, three faces for the digits
and the alarm; a tap on the time hides everything else. The alarm rings in any
app, as long as the device is on. Turn the device face down, or leave the page,
and it rings again after 5 minutes; 해제 / Dismiss ends it. Unanswered, it stops
after 10 minutes.

Apps from elsewhere go in `/sd/apps/<id>/` by hand; see the
[Lua app kit](APP_KIT.md).

## Settings

<div class="screens">
  <figure><img src="assets/screens/en/settings.png" alt="The settings list" width="180" height="300"><figcaption>Settings</figcaption></figure>
</div>

| Page | Holds |
|---|---|
| 화면 / 글꼴 · Display & Fonts | brightness; system font and size; reader font and size; touch padding; orientation; partial refresh only (experimental, on by default); the battery and brightness gauges in the status bar; restore defaults |
| 제스처 · Gestures | the pull-down and swipe-up, on or off |
| Wi-Fi | scan, join, forget, Wi-Fi on or off. Joined networks are remembered on the card, and when the last one is out of reach the strongest remembered network in range is joined on its own |
| 시간 설정 · Date & Time | set the clock, or NTP sync over Wi-Fi |
| 언어 / Language | 한국어, English, and the packs on the card |
| 시스템 상태 · System status | battery, SD card, memory, uptime; 하드웨어 점검 / Hardware check tries the LED, buzzer, microphone and motion sensor |
| 전원 · Power | restart, power off (tap twice; not while on USB) |
| 펌웨어 업데이트 · Firmware update | check for and install a new release |
| 정보 · About | version, hardware and open-source notices |

A change of system font or language takes a restart: 설정 then shows
재시작하여 적용 / Restart to apply at the top.
