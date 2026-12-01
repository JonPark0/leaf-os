# LEAF OS in the browser: the firmware's own sources (main/, components/lua)
# built with Emscripten, with main/hal/ and the SSD1677 driver replaced by the
# browser versions in web/. See docs/design/web-emulator.md.
#
#   emcmake cmake -S web -B build/web && cmake --build build/web
#
# The page (web/shell) and the module land in build/web/site/.
cmake_minimum_required(VERSION 3.20)
project(leaf_os_web C CXX)

if(NOT EMSCRIPTEN)
    message(FATAL_ERROR "Configure with emcmake (Emscripten).")
endif()

set(CMAKE_C_STANDARD 17)
set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_EXTENSIONS ON)          # gnu++23, as ESP-IDF 5.5 builds main/
if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif()

get_filename_component(ROOT "${CMAKE_CURRENT_SOURCE_DIR}/.." ABSOLUTE)
set(MAIN "${ROOT}/main")
set(WEB  "${CMAKE_CURRENT_SOURCE_DIR}")
set(SITE "${CMAKE_BINARY_DIR}/site")

# --- third-party code the firmware gets from ESP-IDF -------------------------
# cJSON (IDF's `json` component) and the tinfl part of miniz (ESP32-S3 ROM),
# at pinned versions, checked by hash.
set(DEPS "${CMAKE_BINARY_DIR}/deps")
if(DEFINED ENV{SSL_CERT_FILE})
    set(CMAKE_TLS_CAINFO "$ENV{SSL_CERT_FILE}")
endif()
# file(DOWNLOAD) skips a file that already has the hash and re-fetches one
# that does not (a partial or empty file from an earlier failure).
function(fetch_dep url sha256)
    get_filename_component(name "${url}" NAME)
    foreach(attempt 1 2 3)
        file(DOWNLOAD "${url}" "${DEPS}/${name}" EXPECTED_HASH SHA256=${sha256}
             TIMEOUT 60 STATUS st)
        list(GET st 0 code)
        if(code EQUAL 0)
            return()
        endif()
        message(WARNING "download ${attempt}/3 failed: ${url}: ${st}")
    endforeach()
    message(FATAL_ERROR "download failed: ${url}")
endfunction()
set(GH "https://raw.githubusercontent.com")
fetch_dep("${GH}/DaveGamble/cJSON/v1.7.18/cJSON.c"
          75c51de8fa40ac9d7a99319c6330719bd692eb81c0a869265f3d4c682533f9b9)
fetch_dep("${GH}/DaveGamble/cJSON/v1.7.18/cJSON.h"
          0578cc29132912edbc88f83207a8fc76e5db3db0605497e909a9384ef3cc474b)
fetch_dep("${GH}/richgel999/miniz/3.0.2/miniz_tinfl.c"
          9b7edc1fab708166e10f5e90a618a91c95a91496c4692e38160fdae810c1149a)
fetch_dep("${GH}/richgel999/miniz/3.0.2/miniz_tinfl.h"
          040aad2d9ca23c487652c150277d950be12e72c5453ae1f7c6713ed2efd16b4e)
fetch_dep("${GH}/richgel999/miniz/3.0.2/miniz_common.h"
          8b60e76e726dfcf41a338c3a4c54c70038041a21e6314aa54fd3b7f729ea3412)

# --- sources ---------------------------------------------------------------
# Everything main/ builds on the device except hal/ (replaced below) and the
# EMBED_FILES symbols (assets.cpp; the browser reads the same files instead).
file(GLOB FIRMWARE_SRC CONFIGURE_DEPENDS
    "${MAIN}/*.cpp"
    "${MAIN}/core/*.cpp"
    "${MAIN}/gfx/*.cpp"
    "${MAIN}/book/*.cpp"
    "${MAIN}/ui/*.cpp"
    "${MAIN}/ui/widgets/*.cpp"
    "${MAIN}/apps/*.cpp"
    "${MAIN}/apps/*/*.cpp"
    "${MAIN}/appstore/*.cpp"
    "${MAIN}/ota/*.cpp")
list(REMOVE_ITEM FIRMWARE_SRC "${MAIN}/assets.cpp")

set(LUA "${ROOT}/components/lua/src")
set(LUA_SRC
    lapi.c lcode.c lctype.c ldebug.c ldo.c ldump.c lfunc.c lgc.c llex.c lmem.c
    lobject.c lopcodes.c lparser.c lstate.c lstring.c ltable.c ltm.c lundump.c
    lvm.c lzio.c lauxlib.c lbaselib.c lcorolib.c lmathlib.c lstrlib.c ltablib.c
    lutf8lib.c)
list(TRANSFORM LUA_SRC PREPEND "${LUA}/")

file(GLOB WEB_SRC CONFIGURE_DEPENDS "${WEB}/*.cpp" "${WEB}/hal/*.cpp")

add_executable(leaf_os
    ${FIRMWARE_SRC} ${LUA_SRC} ${WEB_SRC}
    "${DEPS}/cJSON.c" "${DEPS}/miniz_tinfl.c")

target_include_directories(leaf_os PRIVATE
    "${WEB}/shim" "${WEB}/hal"
    "${MAIN}" "${MAIN}/hal" "${MAIN}/core" "${MAIN}/gfx" "${MAIN}/book"
    "${MAIN}/ui" "${MAIN}/apps" "${MAIN}/appstore" "${MAIN}/ota"
    "${ROOT}/components/ssd1677_otp/include"
    "${LUA}" "${DEPS}")

# The version the firmware would report: `git describe`, as the device build.
execute_process(
    COMMAND git describe --tags --always --dirty
    WORKING_DIRECTORY "${ROOT}"
    OUTPUT_VARIABLE LEAF_VERSION OUTPUT_STRIP_TRAILING_WHITESPACE
    ERROR_QUIET)
if(NOT LEAF_VERSION)
    set(LEAF_VERSION "dev")
endif()
target_compile_definitions(leaf_os PRIVATE LEAF_VERSION="${LEAF_VERSION}")

set_source_files_properties(${LUA_SRC} "${DEPS}/cJSON.c" "${DEPS}/miniz_tinfl.c"
    PROPERTIES COMPILE_OPTIONS "-w")
target_compile_options(leaf_os PRIVATE
    $<$<COMPILE_LANGUAGE:CXX>:-Wall -Wextra -Wno-unused-parameter>)

# --- the SD card -------------------------------------------------------------
# Seeded on first run from what the build packs at /sd-seed (web/shell/leaf.js
# copies it into the browser's storage at /sd): sample books and the Lua apps.
# The copy is made when CMake configures; a change to any of those files
# configures again.
set(SD "${CMAKE_BINARY_DIR}/sd-seed")
file(REMOVE_RECURSE "${SD}")
file(MAKE_DIRECTORY "${SD}/Books" "${SD}/apps")
file(GLOB SAMPLE_BOOKS "${ROOT}/examples/*.epub" "${ROOT}/examples/*.txt")
file(GLOB_RECURSE APP_FILES "${ROOT}/apps/*")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${SAMPLE_BOOKS} ${APP_FILES})
file(COPY ${SAMPLE_BOOKS} DESTINATION "${SD}/Books")
file(GLOB APP_DIRS LIST_DIRECTORIES true "${ROOT}/apps/*")
foreach(d ${APP_DIRS})
    if(IS_DIRECTORY "${d}")
        file(COPY "${d}" DESTINATION "${SD}/apps")
    endif()
endforeach()
# The firmware's own headless provisioning (/sd/.wifi.txt, main.cpp) joins the
# simulated network on the first boot.
file(WRITE "${SD}/.wifi.txt" "Browser Wi-Fi\n\n")
# Which build this seed came from, packed with it, so the page never marks a
# card current against a newer version.txt than the seed it copied.
file(WRITE "${SD}/.seed-version" "${LEAF_VERSION}\n")

# --- link ----------------------------------------------------------------------
set(LINK_FLAGS
    -sMODULARIZE=1 -sEXPORT_NAME=createLeafOS -sENVIRONMENT=web
    -sASYNCIFY=1 -sASYNCIFY_STACK_SIZE=131072
    -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=33554432 -sSTACK_SIZE=1048576
    -sFORCE_FILESYSTEM=1 -lidbfs.js
    "-sEXPORTED_FUNCTIONS=['_main','_malloc','_free','_leaf_touch','_leaf_key','_leaf_storage_changed','_leaf_card_set','_leaf_imu_set','_leaf_battery_set']"
    "-sEXPORTED_RUNTIME_METHODS=['FS','IDBFS','HEAPU8','HEAP16','ccall']"
    "--embed-file=${MAIN}/assets@/assets"
    "--preload-file=${SD}@/sd-seed")
target_link_options(leaf_os PRIVATE ${LINK_FLAGS})
# Packed files are link inputs too: relink when the seed or the assets change.
file(GLOB_RECURSE SD_SEED_FILES "${SD}/*")
file(GLOB EMBEDDED_ASSETS "${MAIN}/assets/*")
set_property(TARGET leaf_os APPEND PROPERTY LINK_DEPENDS ${SD_SEED_FILES} ${EMBEDDED_ASSETS})
set_target_properties(leaf_os PROPERTIES
    OUTPUT_NAME "leaf-os"
    SUFFIX ".js"
    RUNTIME_OUTPUT_DIRECTORY "${SITE}")

# The page itself, copied on every build so an edit to web/shell/ shows up.
# index.html gets the version in its asset URLs (style.css?v=..., leaf.js?v=...,
# which passes it on to the module's files), so a browser never mixes files
# from two deploys; configure_file re-runs when index.html changes.
file(WRITE "${CMAKE_BINARY_DIR}/version.txt" "${LEAF_VERSION}\n")
configure_file("${WEB}/shell/index.html" "${CMAKE_BINARY_DIR}/index.html" @ONLY)
add_custom_target(site_page ALL
    COMMAND ${CMAKE_COMMAND} -E copy_directory "${WEB}/shell" "${SITE}"
    COMMAND ${CMAKE_COMMAND} -E copy "${CMAKE_BINARY_DIR}/index.html" "${SITE}/index.html"
    COMMAND ${CMAKE_COMMAND} -E copy_if_different "${CMAKE_BINARY_DIR}/version.txt" "${SITE}"
    VERBATIM)
