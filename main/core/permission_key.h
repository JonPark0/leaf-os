/*
 * Where the user's answer to an app's request (the microphone) is kept in NVS.
 * NVS keys are at most 15 characters and app ids up to 32, so the key is the
 * request's name and 8 hex digits of the id's FNV-1a hash. Two ids can share a
 * key, so the stored value names its id too (Settings::micPermission).
 * Host-clean (tests/test_appstore.cpp).
 */
#pragma once

#include <cstdint>
#include <cstdio>
#include <string>

namespace core {

// `what` is a short name of at most 7 characters ("mic").
inline std::string permissionKey(const char* what, const std::string& app_id)
{
    uint32_t h = 2166136261u;
    for (unsigned char c : app_id) {
        h ^= c;
        h *= 16777619u;
    }
    char hex[9];
    std::snprintf(hex, sizeof(hex), "%08x", static_cast<unsigned>(h));
    return std::string(what) + hex;
}

}  // namespace core
