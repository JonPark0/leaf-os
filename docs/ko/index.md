---
title: "LEAF OS — M5Stack PaperMono-Lite용 오픈소스 전자책 OS"
description: "LEAF OS는 M5Stack PaperMono-Lite(ESP32-S3, 전자 종이)를 위한 오픈소스 전자책 운영체제입니다. EPUB·TXT 리더, 파일 관리자, Wi-Fi, 기기 안의 앱 스토어에서 받는 Lua 앱, 무선 업데이트, 같은 소스로 만든 브라우저 에뮬레이터를 제공합니다."
lang: ko
nav_exclude: true
permalink: /ko/
---

# LEAF OS
{: .fs-9 }

M5Stack PaperMono-Lite를 위한 전자책 OS입니다. Lua로 앱을 만들어 더할 수 있습니다.
{: .fs-6 .fw-300 }

[브라우저에서 써 보기](https://jonpark0.github.io/leaf-os/emulator/){: .btn .btn-primary .fs-5 .mb-4 .mb-md-0 .mr-2 }
[시작하기](../getting-started.md){: .btn .fs-5 .mb-4 .mb-md-0 .mr-2 }
[English](../){: .btn .fs-5 .mb-4 .mb-md-0 }

---

**LEAF OS**(*Lightweight/Lua EPD Application Framework*)는 480 × 800 전자 종이 터치스크린을 단
ESP32-S3 보드인 [M5Stack PaperMono-Lite](https://docs.m5stack.com/)를 확장할 수 있는 작은 독서
기기로 만듭니다. ESP-IDF 5.5 위에 C++로 작성했고, MIT 라이선스로 공개합니다.

<div class="screens">
  <figure><img src="../assets/screens/ko/home.png" alt="홈 화면: 책, 파일, 앱, 설정과 그 아래 SD 앱 시계, 날씨, 수평계, 소음계" width="180" height="300"><figcaption>홈</figcaption></figure>
  <figure><img src="../assets/screens/ko/reader.png" alt="EPUB 책의 첫 쪽을 연 리더, 1 / 12쪽" width="180" height="300"><figcaption>리더</figcaption></figure>
  <figure><img src="../assets/screens/ko/store.png" alt="시계, 날씨, 수평계, 소음계가 설치됨으로 표시된 앱 스토어" width="180" height="300"><figcaption>앱 스토어</figcaption></figure>
  <figure><img src="../assets/screens/ko/level.png" alt="수평계 앱: 고리 안의 기포와 좌우 0.0°, 앞뒤 0.0°" width="180" height="300"><figcaption>Lua 앱</figcaption></figure>
</div>

- **독서.** SD 카드의 EPUB·TXT 책을 읽습니다. 책장에는 읽던 책이 맨 위에 고정되고, 책마다 읽던
  위치를 기억합니다. 글자 크기·여백·줄 간격은 리더에서, 글꼴은 설정에서 바꿉니다.
- **갖춰진 시스템.** 홈, 파일 관리자, 저장된 네트워크를 기억하는 Wi-Fi, NTP 시간 맞춤, 위에서
  끌어내리는 빠른 설정, 아래에서 밀어 올려 홈으로 가기, 전자 종이에 맞춘 화면 갱신을 갖췄습니다.
- **Lua 앱.** 앱은 SD 카드의 Lua 폴더입니다. 간단한 API로 화면을 그리고, 선언한 호스트에서만
  데이터를 받아오고, 상태를 저장합니다. API 2단계에서는 상태 LED·부저·동작 센서·마이크를 선언한
  경우에만 쓸 수 있고, 마이크는 사용자가 허용해야 합니다. 기기 안의 앱 스토어에서 프로젝트 카탈로그의 앱을 설치합니다.
  [Lua 앱 키트](../APP_KIT.md)를 참고하세요.
- **무선 업데이트.** 설정 → 펌웨어 업데이트에서 최신 릴리스를 받아 설치합니다. 새 이미지가
  시작되지 않으면 이전 버전으로 돌아갑니다.
- **언어.** 한국어와 영어가 들어 있고, 일본어와 중국어(간체·번체)는 SD 카드의 언어 팩과 글꼴로
  더합니다.
- **브라우저에서.** 같은 소스를 WebAssembly로도 빌드합니다.
  [에뮬레이터](https://jonpark0.github.io/leaf-os/emulator/)에서 SD 카드, LED, 부저, 마이크,
  동작 센서, 배터리까지 실제 펌웨어 그대로 돌려 볼 수 있습니다.

## 다음으로 읽을 문서

| 하고 싶은 일 | 문서 (영어) |
|---|---|
| 기기에 설치하거나 업데이트하기 | [Getting started](../getting-started.md) |
| 화면과 제스처 알아보기 | [Using LEAF OS](../guide.md) |
| 앱 만들기 | [Lua app kit](../APP_KIT.md) |
| 언어나 글꼴 더하기 | [Language packs and fonts](../LANGUAGE_PACKS.md) |
| 코드 구조 이해하기 | [Architecture](../ARCHITECTURE.md), [Design notes](../design.md) |
| 앞으로의 계획 보기 | [Roadmap](../ROADMAP.md) |
