# Host-native unit tests for the hardware-independent layers (book/, and later
# gfx/text_layout). NOT part of the firmware build.
#
#   cmake -S tests -B build/host && cmake --build build/host && ctest --test-dir build/host
#
# Needs any host C++17 compiler (g++, clang, or MSVC). The ESP-IDF cross
# toolchain cannot build these.
cmake_minimum_required(VERSION 3.16)
project(m5papermono_lite_tests C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
enable_testing()

set(BOOK_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../main/book)

# Host-clean sources only. zip_reader.cpp / epub_parser.cpp need the ESP32-S3
# ROM inflate, so they are excluded from the host build.
set(BOOK_SRC
    ${BOOK_DIR}/txt_parser.cpp
    ${BOOK_DIR}/xml_lite.cpp
    ${BOOK_DIR}/xhtml_parser.cpp)

add_executable(test_book
    test_main.cpp
    test_txt_parser.cpp
    test_xhtml_parser.cpp
    ${BOOK_SRC})
target_include_directories(test_book PRIVATE ${BOOK_DIR} ${CMAKE_CURRENT_SOURCE_DIR})

if(MSVC)
    target_compile_options(test_book PRIVATE /W4 /utf-8)
else()
    target_compile_options(test_book PRIVATE -Wall -Wextra)
endif()

add_test(NAME book COMMAND test_book)

# appstore/: app.txt parsing, catalog rules, URL host checks.
set(APPSTORE_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../main/appstore)
set(CORE_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../main/core)

add_executable(test_appstore
    test_main.cpp
    test_appstore.cpp
    ${APPSTORE_DIR}/manifest.cpp
    ${APPSTORE_DIR}/catalog.cpp
    ${APPSTORE_DIR}/url.cpp
    ${CORE_DIR}/kv.cpp)
target_include_directories(test_appstore PRIVATE ${APPSTORE_DIR} ${CORE_DIR} ${CMAKE_CURRENT_SOURCE_DIR})

if(MSVC)
    target_compile_options(test_appstore PRIVATE /W4 /utf-8)
else()
    target_compile_options(test_appstore PRIVATE -Wall -Wextra)
endif()

add_test(NAME appstore COMMAND test_appstore)

# core/pack_text.h: what a language pack may put in place of a built-in string.
add_executable(test_pack_text
    test_main.cpp
    test_pack_text.cpp)
target_include_directories(test_pack_text PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/../main/core
                           ${CMAKE_CURRENT_SOURCE_DIR})

if(MSVC)
    target_compile_options(test_pack_text PRIVATE /W4 /utf-8)
else()
    target_compile_options(test_pack_text PRIVATE -Wall -Wextra)
endif()

add_test(NAME pack_text COMMAND test_pack_text)

# ota/: firmware version comparison and feed rules.
set(OTA_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../main/ota)

add_executable(test_ota
    test_main.cpp
    test_ota.cpp
    ${OTA_DIR}/firmware_feed.cpp)
target_include_directories(test_ota PRIVATE ${OTA_DIR} ${CMAKE_CURRENT_SOURCE_DIR})

if(MSVC)
    target_compile_options(test_ota PRIVATE /W4 /utf-8)
else()
    target_compile_options(test_ota PRIVATE -Wall -Wextra)
endif()

add_test(NAME ota COMMAND test_ota)

# ui/: text wrap, pagination and ellipsis (the font is reached via a callback),
# and the system gesture arbiter. widget.h pulls in core/framebuffer.h and
# core/geometry.h, which are host-clean.
set(UI_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../main/ui)

add_executable(test_ui
    test_main.cpp
    test_ui.cpp
    test_gesture.cpp
    ${UI_DIR}/text_wrap.cpp
    ${UI_DIR}/gesture.cpp)
target_include_directories(test_ui PRIVATE ${UI_DIR} ${CMAKE_CURRENT_SOURCE_DIR}/../main/core
                           ${CMAKE_CURRENT_SOURCE_DIR})

if(MSVC)
    target_compile_options(test_ui PRIVATE /W4 /utf-8)
else()
    target_compile_options(test_ui PRIVATE -Wall -Wextra)
endif()

add_test(NAME ui COMMAND test_ui)

# hal/sensor_math.h: the microphone level and the BMI270 decoding (header-only).
add_executable(test_sensor
    test_main.cpp
    test_sensor.cpp)
target_include_directories(test_sensor PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/../main/hal
                           ${CMAKE_CURRENT_SOURCE_DIR})

if(MSVC)
    target_compile_options(test_sensor PRIVATE /W4 /utf-8)
else()
    target_compile_options(test_sensor PRIVATE -Wall -Wextra)
endif()

add_test(NAME sensor COMMAND test_sensor)

# apps/app_wifi/known_networks: the saved-network list and the auto-join's choice.
set(WIFI_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../main/apps/app_wifi)
add_executable(test_wifi
    test_main.cpp
    test_wifi.cpp
    ${WIFI_DIR}/known_networks.cpp)
target_include_directories(test_wifi PRIVATE ${WIFI_DIR} ${CMAKE_CURRENT_SOURCE_DIR})

if(MSVC)
    target_compile_options(test_wifi PRIVATE /W4 /utf-8)
else()
    target_compile_options(test_wifi PRIVATE -Wall -Wextra)
endif()

add_test(NAME wifi COMMAND test_wifi)

# core/orientation.h and the framebuffer that turns with it.
add_executable(test_orientation
    test_main.cpp
    test_orientation.cpp
    ${CORE_DIR}/framebuffer.cpp)
target_include_directories(test_orientation PRIVATE ${CORE_DIR} ${CMAKE_CURRENT_SOURCE_DIR}/../main/hal
                           ${CMAKE_CURRENT_SOURCE_DIR}/stubs ${CMAKE_CURRENT_SOURCE_DIR})

if(MSVC)
    target_compile_options(test_orientation PRIVATE /W4 /utf-8)
else()
    target_compile_options(test_orientation PRIVATE -Wall -Wextra)
endif()

add_test(NAME orientation COMMAND test_orientation)

# gfx/: line breaking and the page table.
set(GFX_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../main/gfx)
add_executable(test_paginator
    test_main.cpp
    test_paginator.cpp
    ${GFX_DIR}/font.cpp
    ${GFX_DIR}/text_layout.cpp
    ${GFX_DIR}/paginator.cpp
    ${CORE_DIR}/framebuffer.cpp)
target_include_directories(test_paginator PRIVATE ${GFX_DIR} ${BOOK_DIR} ${CORE_DIR}
                           ${CMAKE_CURRENT_SOURCE_DIR}/../main/hal
                           ${CMAKE_CURRENT_SOURCE_DIR}/stubs ${CMAKE_CURRENT_SOURCE_DIR})

if(MSVC)
    target_compile_options(test_paginator PRIVATE /W4 /utf-8)
else()
    target_compile_options(test_paginator PRIVATE -Wall -Wextra)
endif()

add_test(NAME paginator COMMAND test_paginator)

# apps/: the calculator, in the firmware's Lua.
set(LUA_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../components/lua/src)
file(GLOB LUA_SRC ${LUA_DIR}/*.c)
add_executable(test_calculator
    test_main.cpp
    test_calculator.cpp
    ${LUA_SRC})
target_include_directories(test_calculator PRIVATE ${LUA_DIR} ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_definitions(test_calculator PRIVATE
    CALCULATOR="${CMAKE_CURRENT_SOURCE_DIR}/../apps/calculator/main.lua")
add_test(NAME calculator COMMAND test_calculator)

# core/alarm.h: when the alarm rings, snoozes and stops (header-only).
add_executable(test_alarm
    test_main.cpp
    test_alarm.cpp)
target_include_directories(test_alarm PRIVATE ${CORE_DIR} ${CMAKE_CURRENT_SOURCE_DIR})

if(MSVC)
    target_compile_options(test_alarm PRIVATE /W4 /utf-8)
else()
    target_compile_options(test_alarm PRIVATE -Wall -Wextra)
endif()

add_test(NAME alarm COMMAND test_alarm)
