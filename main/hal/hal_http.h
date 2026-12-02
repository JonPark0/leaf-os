/*
 * HTTP(S) GET for SD apps, the app catalog and the updater: blocking, or on a
 * task of its own (getAsync). HTTPS is verified against the certificate bundle
 * when it is enabled in the build.
 */
#pragma once

#include <cstddef>
#include <functional>
#include <memory>
#include <string>

namespace hal::http {

struct Response {
    bool        ok = false;  // false: no HTTP exchange happened, see `error`
    int         status = 0;
    std::string body;
    std::string error;
};

// Reading stops once `max_body` bytes have arrived, so `body` can end up
// slightly longer than that but never much longer. Blocks for up to
// `timeout_ms` per network operation.
Response get(const std::string& url, int timeout_ms, size_t max_body);

// The same GET without waiting for it: it runs on a task of its own (in the
// browser, as a fetch the page does not wait for). The caller polls done() and
// then take()s the response once. Dropping the last reference before it is
// done is fine: the request finishes on its own and its response is freed.
// nullptr if the request could not be started.
struct Pending;
std::shared_ptr<Pending> getAsync(const std::string& url, int timeout_ms, size_t max_body);
bool     done(const Pending& p);
Response take(Pending& p);   // only after done(); moves the response out

struct Download {
    bool        ok = false;   // 200 response written in full, within max_bytes
    int         status = 0;
    size_t      size = 0;     // bytes written
    std::string sha256;       // lower-case hex of the bytes written
    std::string error;        // set when !ok
};

// Receives each chunk of a body; return false to stop (the result's error is
// then "sink").
using Sink = std::function<bool(const char* data, size_t n)>;

// Stream a GET into `sink`, hashing on the way. Fails on a non-200 status, a
// short body, or once more than `max_bytes` arrive. Blocks for the whole body.
Download stream(const std::string& url, size_t max_bytes, int timeout_ms, const Sink& sink);

// Stream a GET into `path` (created or truncated), hashing on the way. Fails
// on a non-200 status or once more than `max_bytes` arrive; the partial file
// is left for the caller to remove.
Download download(const std::string& url, const std::string& path,
                  size_t max_bytes, int timeout_ms);

}  // namespace hal::http
