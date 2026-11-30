# Lua `http.get` without freezing the screen

Status: design, 2026-11-30.

## Goal

Today `http.get` runs on the input task: for up to 8 s per request nothing
else happens. Back does not respond, the system gestures do not fire, and the
screen keeps whatever it showed before the request (plus the "불러오는 중..."
chip). The weather app makes two requests the first time it looks up a city,
so it can freeze for up to 16 s.

Run the request on a worker task and let the rest of the system carry on,
without changing what a Lua app sees: `http.get` still returns
`body, status` or `nil, err` to the line that called it. The Lua API stays at
level 1, and `apps/weather` works unchanged.

Out of scope: more than one request at a time, POST or headers, streaming,
progress, and the app catalog's own requests (they stay blocking in
`app_store`).

## 1. How a callback waits

Lua 5.4 coroutines let a C function suspend the Lua code that called it and
resume it later with results. The host uses that:

- `on_show`, `on_hide`, `on_touch` and `on_tick` each run in a fresh coroutine
  (`lua_newthread` + `lua_resume`) instead of `lua_pcall`.
- `http.get` checks the permission and Wi-Fi as now, hands the request to the
  worker and yields (`lua_yieldk` with a continuation).
- Each tick, `LuaApp::onTick` checks the worker. When the response is in, it
  resumes the coroutine; the continuation pushes `body, status` (or
  `nil, err`) as the return values of `http.get`, and the Lua code goes on
  from there. Another `http.get` in the same callback waits the same way.
- When the coroutine returns, its first value means "repaint", as today.

`on_draw` and the top-level chunk keep running with `lua_pcall`. They cannot
yield (the draw is synchronous, and the chunk runs inside `onCreate`), so an
`http.get` there blocks as it does today. `docs/APP_KIT.md` already says not to
call it from `on_draw`. The same blocking fallback applies wherever
`lua_isyieldable()` is false, e.g. inside a `table.sort` comparator.

## 2. One callback at a time

Apps today never see two callbacks overlap. To keep that true while a callback
waits:

- `on_touch` and `on_tick` are not called. Touches on the Lua canvas are
  dropped, as they effectively were while the input task was blocked. The host
  widgets still work: the back button, the status bar pull-down and the
  swipe-up.
- `on_show` / `on_hide` that arrive meanwhile (the app is covered by quick
  settings and shown again) are remembered and run, in order, after the waiting
  callback finishes. A hide followed by a show cancel out.
- `on_draw` still runs when the screen needs a repaint, so the app can show its
  own "loading" state. The weather app already sets `W.msg = "불러오는 중..."`
  before it fetches, so that now appears on screen.

## 3. The worker

`hal::http` gets an asynchronous form next to the blocking one (hal is the only
layer that may create FreeRTOS tasks):

```cpp
namespace hal::http {
class Pending;   // a request in flight; shared by the caller and the worker
std::shared_ptr<Pending> getAsync(const std::string& url, int timeout_ms, size_t max_body);
bool     done(const Pending&);
Response take(Pending&);
}
```

- One task per request, created with `spawnPinned` and ended when the request
  is done. About 10 KB of stack, checked on the device with the stack
  high-water mark after an HTTPS request; a priority below the input and render
  tasks, so a TLS handshake never delays a touch or a refresh.
- The worker owns its share of `Pending`. If the app is closed while the request
  runs, `lua_close` drops the coroutine and the app's share; the worker finishes
  (at most the timeout), writes into its own copy and frees it. Nothing points
  back into the app.
- One Lua request at a time: `LuaApp` has at most one waiting callback, so this
  needs no queue.

## 4. Lifecycle

| Event while waiting | What happens |
|---|---|
| Back / swipe up / SD removed | the app is destroyed as now; the request finishes on its own and is discarded |
| Covered (quick settings, 설정) | the request keeps running; `on_hide` waits its turn; the callback resumes when the app is in front again (`onTick` only runs then) |
| Response arrives | resumed on the next tick, at most 16 ms later |
| Lua error after resuming | shown on screen as any Lua error |

The per-callback watchdog (9 s) does not count time spent waiting: it is armed
again on each resume, as it is now after a blocking request.

## 5. The loading chip

The host still shows the chip while a request is out, but as part of the
normal paint: `LuaApp::paint` draws it over the `on_draw` output and the host
invalidates its rectangle when a request starts or ends. The synchronous
`flush()` in `showBusy()` goes away.

## 6. What apps can notice

Within API level 1:

- The screen and Back respond during a request.
- `on_draw` can run while a callback is waiting, and sees the app's state as
  that callback left it before `http.get`. An app should not leave half-built
  state that its `on_draw` cannot draw. The weather app sets a message first and
  draws it, so it is fine.
- Touches on the Lua canvas during a request are lost. Before, they were lost
  or delivered late, after the freeze.

`docs/APP_KIT.md` describes this in place of "Blocks the UI while it runs".

## 7. Size and memory

A little code in `lua_app.cpp` and `hal_http.cpp`; no new library. The worker's
stack exists only while a request runs. If the app is closed in the middle of
one and the app catalog then makes its own request, two TLS sessions can
overlap for up to 8 s; the device test checks the free heap for that case.

## 8. Tests

- Host: none new. The yield/resume logic needs the Lua core and the host
  bindings, which tests/ does not build. If it stays small enough, the
  "one callback at a time" bookkeeping (§2) moves into a host-clean helper
  with its own test.
- Device: the weather app on a city it has not looked up yet (both requests; the screen shows
  "불러오는 중..." and Back works during them); Back, swipe up and pull-down
  during a request; quick settings over the app during a request, then back
  (the result is applied); Wi-Fi off (`nil, "offline"` at once); a host not in
  `net` (`nil, "permission"`); an app that calls `http.get` from `on_draw`
  (still works, blocking); the free heap before and after ten requests.
