---
title: "LEAF OS — an open-source e-reader OS for the M5Stack PaperMono-Lite"
description: "LEAF OS is an open-source e-reader operating system for the M5Stack PaperMono-Lite (ESP32-S3, e-paper). An EPUB and TXT reader, a file manager, Wi-Fi, Lua apps from an on-device app store, over-the-air updates, and a browser emulator built from the same sources."
nav_order: 1
nav_title: "Home"
---

# LEAF OS
{: .fs-9 }

An e-reader OS for the M5Stack PaperMono-Lite, with Lua apps.
{: .fs-6 .fw-300 }

[Try it in the browser](https://jonpark0.github.io/leaf-os/emulator/){: .btn .btn-primary .fs-5 .mb-4 .mb-md-0 .mr-2 }
[Get started](getting-started.md){: .btn .fs-5 .mb-4 .mb-md-0 .mr-2 }
[GitHub](https://github.com/JonPark0/leaf-os){: .btn .fs-5 .mb-4 .mb-md-0 }

---

**LEAF OS** (*Lightweight/Lua EPD Application Framework*) turns the
[M5Stack PaperMono-Lite](https://docs.m5stack.com/), an ESP32-S3 board with a
480 × 800 e-paper touch screen, into a small reading device you can extend.
It is written in C++ on ESP-IDF 5.5 and released under the MIT license.

<div class="screens">
  <figure><img src="assets/screens/en/home.png" alt="Home screen: Books, Files, Apps and Settings, then the SD apps Clock, Weather, Level and Sound meter" width="180" height="300"><figcaption>Home</figcaption></figure>
  <figure><img src="assets/screens/en/reader.png" alt="The reader showing the first page of an EPUB book, page 1 of 14" width="180" height="300"><figcaption>Reader</figcaption></figure>
  <figure><img src="assets/screens/en/store.png" alt="The app store listing Clock, Weather, Level and Sound meter as installed" width="180" height="300"><figcaption>App store</figcaption></figure>
  <figure><img src="assets/screens/en/level.png" alt="The Level app: a bubble in a ring, X 0.0° and Y 0.0°" width="180" height="300"><figcaption>A Lua app</figcaption></figure>
</div>

- **Reading.** EPUB and TXT books from the SD card, with a bookshelf that pins the
  book you were reading and your place kept per book. Text size, margins and line
  spacing are set from the reader, the typeface in settings.
- **A real system.** Home, a file manager, Wi-Fi with saved networks, time by NTP,
  quick settings from a pull-down, swipe up to go home, and refresh handling made for
  e-paper.
- **Lua apps.** Apps are folders of Lua on the SD card. They draw with a small API,
  fetch from the hosts they declare, keep state, and (at API level 2) use the status
  LED, buzzer, motion sensor and microphone, each only when declared, the microphone
  only after the user agrees. An app store on the device installs them from the
  project's catalog. See the [Lua app kit](APP_KIT.md).
- **Updates over Wi-Fi.** 설정 → 펌웨어 업데이트 checks a feed and installs the
  latest release; an image that fails to start rolls back.
- **Languages.** Korean and English built in; Japanese and Chinese (Simplified and
  Traditional) from language packs and fonts on the SD card.
- **In the browser.** The same sources build to WebAssembly: the
  [emulator](https://jonpark0.github.io/leaf-os/emulator/) runs the real firmware
  with an SD card, the LED, the buzzer, a microphone, motion and a battery.

## Where to go next

| I want to | Read |
|---|---|
| Install it on a device, or update it | [Getting started](getting-started.md) |
| Know what each screen and gesture does | [Using LEAF OS](guide.md) |
| Write an app | [Lua app kit](APP_KIT.md) |
| Add a language or a font | [Language packs and fonts](LANGUAGE_PACKS.md) |
| Understand the code | [Architecture](ARCHITECTURE.md) and the [design notes](design.md) |
| See what is planned | [Roadmap](ROADMAP.md) |
