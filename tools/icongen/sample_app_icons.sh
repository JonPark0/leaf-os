#!/bin/sh
# Rebuild the icon sheets of the sample SD apps that use the Dazzle line set
# or icons/LEAF (the weather app's comes from draw_cloud.py). Run from the
# repository root with icongen's requirements installed.
set -e
python3 tools/icongen/icongen.py --src "icons/Dazzle Line Icons" --size 48 96 \
    --out apps/sound/icon.m5i --pick mic=microphone-svgrepo-com
python3 tools/icongen/icongen.py --src icons/LEAF --size 48 96 \
    --out apps/level/icon.m5i --pick level=level
python3 tools/icongen/icongen.py --src icons/LEAF --size 48 96 \
    --out apps/calculator/icon.m5i --pick calculator=calculator
# The calculator's digits. NANUM is NanumGothic-Regular.ttf (Google Fonts); the
# widths it prints go into apps/calculator/main.lua.
python3 tools/icongen/glyphs.py --font "${NANUM:?set NANUM to NanumGothic-Regular.ttf}" \
    --out apps/calculator/icon.m5i --set b 56 "0123456789,.-+e" --set s 34 "0123456789,.-+e=()%C×÷←"
