// Browser: NVS is the page's localStorage, one key per entry
// ("leafos.nvs.<namespace>.<key>"), so settings survive a reload. The page's
// Reset clears them.
#include "hal_nvs.h"

#include <cstdlib>
#include <string>

#include <emscripten.h>

EM_JS_DEPS(leaf_nvs, "$stringToNewUTF8");

EM_JS(char*, js_nvs_get, (const char* key), {
    try {
        const v = localStorage.getItem(UTF8ToString(key));
        return v === null ? 0 : stringToNewUTF8(v);
    } catch (e) {
        return 0;
    }
});
EM_JS(void, js_nvs_set, (const char* key, const char* value), {
    try { localStorage.setItem(UTF8ToString(key), UTF8ToString(value)); } catch (e) {}
});
EM_JS(void, js_nvs_erase, (const char* key), {
    try { localStorage.removeItem(UTF8ToString(key)); } catch (e) {}
});

namespace {
std::string s_ns;

std::string fullKey(const char* key) { return "leafos.nvs." + s_ns + "." + key; }

// Stored as "i:<int>" or "s:<text>", so a key keeps its type as on the device.
bool read(const char* key, char type, std::string* out)
{
    char* v = js_nvs_get(fullKey(key).c_str());
    if (!v) return false;
    const bool ok = v[0] == type && v[1] == ':';
    if (ok) *out = v + 2;
    std::free(v);
    return ok;
}
}  // namespace

namespace hal::nvs {

bool open(const char* ns)
{
    s_ns = ns ? ns : "";
    return true;
}

bool getInt(const char* key, int32_t* out)
{
    std::string v;
    if (!read(key, 'i', &v)) return false;
    *out = static_cast<int32_t>(std::strtol(v.c_str(), nullptr, 10));
    return true;
}

bool getStr(const char* key, std::string* out) { return read(key, 's', out); }

void putInt(const char* key, int32_t value)
{
    js_nvs_set(fullKey(key).c_str(), ("i:" + std::to_string(value)).c_str());
}

void putStr(const char* key, const std::string& value)
{
    js_nvs_set(fullKey(key).c_str(), ("s:" + value).c_str());
}

void erase(const char* key) { js_nvs_erase(fullKey(key).c_str()); }

void commit() {}   // localStorage writes through

}  // namespace hal::nvs
