/*
 * Brings the system up to the point where the kernel loop can start: hardware
 * through hal::*, settings, language and fonts, Wi-Fi, the kernel and the home
 * screen. The device then runs Kernel::run() (main.cpp); the browser build
 * drives Kernel::stepInput() / stepRender() from its own loop (web/).
 */
#pragma once

void leafBoot();
