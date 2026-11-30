/*
 * Checks on the strings a language pack (/sd/lang/<code>.lang) supplies in
 * place of the built-in ones. Host-clean (tests/test_pack_text.cpp).
 */
#pragma once

#include <cstring>
#include <string>

namespace core::pack_text {

// The printf conversions in `s`, in order ("%04d %s %%" -> "ds"), read the way
// printf would: flags (a space among them), width, precision and length are
// skipped. A '%' at the very end gives '!'.
inline std::string signature(const char* s)
{
    std::string sig;
    for (const char* p = s; *p; ++p) {
        if (*p != '%') continue;
        ++p;
        while (*p && std::strchr("-+ #0123456789.lhz", *p)) ++p;
        if (!*p) { sig.push_back('!'); break; }
        if (*p != '%') sig.push_back(*p);
    }
    return sig;
}

// `s` holds a conversion as this firmware writes them: % [-0-9.]* [hlz]* and
// one of d i u x X c s f. A '%' followed by a space ("30% or more") is not one,
// so such text is not taken for a format.
inline bool hasConversion(const char* s)
{
    for (const char* p = s; *p; ++p) {
        if (*p != '%') continue;
        if (p[1] == '%') { ++p; continue; }
        const char* q = p + 1;
        while (*q && std::strchr("-0123456789.", *q)) ++q;
        while (*q && std::strchr("hlz", *q)) ++q;
        if (*q && std::strchr("diuxXcsf", *q)) return true;
    }
    return false;
}

// Whether a pack's `value` for `key` may replace the built-in. A key that is
// used as a printf format (its name ends in _FMT, or its built-in English holds
// a conversion) takes only a value with the same conversions: a pack must not
// make snprintf read arguments that are not there.
inline bool acceptable(const char* key, const char* builtin_en, const char* value)
{
    const size_t n = std::strlen(key);
    const bool fmt = (n > 4 && std::strcmp(key + n - 4, "_FMT") == 0) || hasConversion(builtin_en);
    return !fmt || signature(value) == signature(builtin_en);
}

// A value is one line in the file; "\n" in it is a line break, as in the
// built-in strings.
inline std::string unescape(const std::string& v)
{
    std::string out;
    out.reserve(v.size());
    for (size_t i = 0; i < v.size(); ++i) {
        if (v[i] == '\\' && i + 1 < v.size() && v[i + 1] == 'n') {
            out.push_back('\n');
            ++i;
        } else {
            out.push_back(v[i]);
        }
    }
    return out;
}

}  // namespace core::pack_text
