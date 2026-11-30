#!/bin/sh
# Rebuild the icon sheets of the sample SD apps that use the Dazzle line set
# or icons/LEAF (the weather app's comes from draw_cloud.py). Run from the
# repository root with icongen's requirements installed.
set -e
python3 tools/icongen/icongen.py --src "icons/Dazzle Line Icons" --size 48 96 \
    --out apps/sound/icon.m5i --pick mic=microphone-svgrepo-com
python3 tools/icongen/icongen.py --src icons/LEAF --size 48 96 \
    --out apps/level/icon.m5i --pick level=level
