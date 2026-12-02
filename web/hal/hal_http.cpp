// Browser: requests go through fetch(), so they follow the browser's CORS
// rules (the app catalog and the update feed are on the page's own site; a Lua
// app's API must allow cross-origin reads). The firmware waits for the answer
// as it does on the device: Asyncify suspends the call until fetch settles.
#include "hal_http.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>

#include <emscripten.h>

#include "display_manager.h"

EM_JS_DEPS(leaf_http, "$stringToNewUTF8");

// Fetches `url`. Returns the HTTP status, or -1 with *err set (malloc'd).
// The body (malloc'd, possibly empty) goes to *body / *len, cut at max_body
// when max_body > 0.
EM_ASYNC_JS(int, js_fetch, (const char* url, int timeout_ms, int max_body,
                            uint8_t** body, int* len, char** err), {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout_ms > 0 ? timeout_ms : 8000);
    try {
        const res = await fetch(UTF8ToString(url), { signal: ctrl.signal, cache: 'no-store' });
        let bytes = new Uint8Array(await res.arrayBuffer());
        clearTimeout(timer);
        if (max_body > 0 && bytes.length > max_body) bytes = bytes.subarray(0, max_body);
        const p = _malloc(bytes.length > 0 ? bytes.length : 1);
        HEAPU8.set(bytes, p);
        HEAPU32[body >> 2] = p;
        HEAP32[len >> 2] = bytes.length;
        return res.status;
    } catch (e) {
        clearTimeout(timer);
        // Blocked by CORS, offline, DNS, or the timeout: the device reports
        // these as connection-level failures too.
        HEAPU32[err >> 2] = stringToNewUTF8('ESP_FAIL');
        return -1;
    }
});

// getAsync: the fetch runs while the firmware carries on; the page keeps its
// outcome under an id until the firmware takes it or drops it.
EM_JS(void, js_fetch_start, (int id, const char* url, int timeout_ms, int max_body), {
    const reqs = Module.leafHttpReqs || (Module.leafHttpReqs = new Map());
    const req = { done: false, status: -1, bytes: null };
    reqs.set(id, req);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout_ms > 0 ? timeout_ms : 8000);
    fetch(UTF8ToString(url), { signal: ctrl.signal, cache: 'no-store' })
        .then(async (res) => {
            let bytes = new Uint8Array(await res.arrayBuffer());
            if (max_body > 0 && bytes.length > max_body) bytes = bytes.subarray(0, max_body);
            req.status = res.status;
            req.bytes = bytes;
        })
        .catch(() => {})            // CORS, offline, DNS or the timeout: status stays -1
        .finally(() => { clearTimeout(timer); req.done = true; });
});

EM_JS(int, js_fetch_done, (int id), {
    const req = Module.leafHttpReqs && Module.leafHttpReqs.get(id);
    return req && req.done ? 1 : 0;
});

// Returns the status (-1: failed) and hands over the body (malloc'd) once.
EM_JS(int, js_fetch_take, (int id, uint8_t** body, int* len), {
    const req = Module.leafHttpReqs.get(id);
    Module.leafHttpReqs.delete(id);
    if (req.status < 0) return -1;
    const n = req.bytes.length;
    const p = _malloc(n > 0 ? n : 1);
    HEAPU8.set(req.bytes, p);
    HEAPU32[body >> 2] = p;
    HEAP32[len >> 2] = n;
    return req.status;
});

EM_JS(void, js_fetch_drop, (int id), {
    if (Module.leafHttpReqs) Module.leafHttpReqs.delete(id);
});

// Lower-case hex SHA-256 of [data, data+n) into out[65].
EM_ASYNC_JS(int, js_sha256, (const uint8_t* data, int n, char* out), {
    if (!globalThis.crypto || !crypto.subtle) return 0;
    const copy = HEAPU8.slice(data, data + n);   // the heap may move while we wait
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', copy));
    let hex = "";
    for (const b of digest) hex += b.toString(16).padStart(2, '0');
    stringToUTF8(hex, out, 65);
    return 1;
});

namespace {
struct Fetched {
    int status = -1;
    uint8_t* body = nullptr;
    int len = 0;
    std::string error;
    ~Fetched() { std::free(body); }
};

void fetchInto(Fetched& f, const std::string& url, int timeout_ms, int max_body)
{
    // On the device the render task keeps refreshing while the UI task waits
    // here, so a screen that says "checking..." before a request shows it. The
    // browser has one loop, suspended for the whole request: put pending
    // changes on the screen first.
    auto& dm = core::DisplayManager::instance();
    if (dm.hasPending()) dm.flush();

    char* err = nullptr;
    f.status = js_fetch(url.c_str(), timeout_ms, max_body, &f.body, &f.len, &err);
    if (err) { f.error = err; std::free(err); }
}
}  // namespace

namespace hal::http {

Response get(const std::string& url, int timeout_ms, size_t max_body)
{
    Response r;
    Fetched f;
    fetchInto(f, url, timeout_ms, static_cast<int>(max_body));
    if (f.status < 0) { r.error = f.error; return r; }
    r.ok = true;
    r.status = f.status;
    r.body.assign(reinterpret_cast<const char*>(f.body), static_cast<size_t>(f.len));
    return r;
}

struct Pending {
    int id = 0;
    bool taken = false;
    ~Pending() { if (!taken) js_fetch_drop(id); }
};

std::shared_ptr<Pending> getAsync(const std::string& url, int timeout_ms, size_t max_body)
{
    static int next_id = 1;
    auto p = std::make_shared<Pending>();
    p->id = next_id++;
    js_fetch_start(p->id, url.c_str(), timeout_ms, static_cast<int>(max_body));
    return p;
}

bool done(const Pending& p) { return p.taken || js_fetch_done(p.id); }

Response take(Pending& p)
{
    Response r;
    if (p.taken) { r.error = "ESP_FAIL"; return r; }
    p.taken = true;
    Fetched f;
    f.status = js_fetch_take(p.id, &f.body, &f.len);
    if (f.status < 0) { r.error = "ESP_FAIL"; return r; }
    r.ok = true;
    r.status = f.status;
    r.body.assign(reinterpret_cast<const char*>(f.body), static_cast<size_t>(f.len));
    return r;
}

Download stream(const std::string& url, size_t max_bytes, int timeout_ms, const Sink& sink)
{
    Download d;
    Fetched f;
    // One byte past the limit, so "too large" is still detected.
    fetchInto(f, url, timeout_ms, static_cast<int>(max_bytes + 1));
    if (f.status < 0) { d.error = f.error; return d; }
    d.status = f.status;
    if (f.status != 200) { d.error = "HTTP " + std::to_string(f.status); return d; }
    if (static_cast<size_t>(f.len) > max_bytes) { d.error = "too large"; return d; }

    constexpr int kChunk = 4096;   // hand the body over in pieces, as the device reads it
    for (int off = 0; off < f.len; off += kChunk) {
        const int n = f.len - off < kChunk ? f.len - off : kChunk;
        if (!sink(reinterpret_cast<const char*>(f.body) + off, static_cast<size_t>(n))) {
            d.error = "sink";
            return d;
        }
    }
    char hex[65] = "";
    if (!js_sha256(f.body, f.len, hex)) { d.error = "no SHA-256 in this browser"; return d; }
    d.size = static_cast<size_t>(f.len);
    d.sha256 = hex;
    d.ok = true;
    return d;
}

Download download(const std::string& url, const std::string& path,
                  size_t max_bytes, int timeout_ms)
{
    FILE* out = std::fopen(path.c_str(), "wb");
    if (!out) {
        Download d;
        d.error = "cannot write";
        return d;
    }
    Download d = stream(url, max_bytes, timeout_ms, [out](const char* data, size_t n) {
        return std::fwrite(data, 1, n, out) == n;
    });
    if (d.error == "sink") d.error = "cannot write";   // as the device reports it
    if (std::fclose(out) != 0 && d.ok) {
        d.ok = false;
        d.error = "cannot write";
    }
    return d;
}

}  // namespace hal::http
