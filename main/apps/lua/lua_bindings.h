/*
 * Host libraries exposed to an SD Lua app: g / sys / store / http / json, and
 * at level 2 led / buzzer / imu / mic.
 * See docs/APP_KIT.md for the surface. luaapp_open() also opens the safe
 * standard libs and installs the runaway-script hook.
 */
#pragma once

struct lua_State;

namespace apps {

// Level of the Lua surface in docs/APP_KIT.md. Raised when a binding is added;
// an app.txt `api` above it is not run.
constexpr int kLuaApiLevel = 2;

// Open safe stdlibs (base/table/string/math/utf8/coroutine, minus
// dofile/loadfile/load) + the host libs, and install the timeout hook.
void luaapp_open(lua_State* L);

}  // namespace apps
