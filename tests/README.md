# Host tests

Fast, hardware-free unit tests for the code that builds on both the host and
ESP-IDF: the TXT and XHTML parsers, text layout and widgets (`test_ui`), the
gesture arbiter, the app manifest and catalog, the update feed, language-pack
text, and the sensor maths.

```sh
cmake -S tests -B build/host
cmake --build build/host
ctest --test-dir build/host --output-on-failure
```

## Toolchain

Needs a host C++17 compiler on PATH: `g++`, `clang++`, or MSVC `cl`. The
ESP-IDF Xtensa cross-compiler cannot build these (bare-metal target, no host
libstdc++). CI runs them on every pull request.
