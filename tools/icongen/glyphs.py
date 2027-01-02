#!/usr/bin/env python3
"""glyphs -- add characters of a TrueType font to an .m5i icon sheet.

    python icongen.py --src ../../icons/LEAF --size 48 96 \\
        --out ../../apps/calculator/icon.m5i --pick calculator=calculator
    python glyphs.py --font NanumGothic-Regular.ttf --out ../../apps/calculator/icon.m5i \\
        --set b 56 "0123456789,.-+e" --set s 34 "0123456789,.-+e=()%C×÷←"

    python glyphs.py --out ../../apps/clock/icon.m5i \\
        --face sp 118 Inter.ttf 32,300 --face sl 205 Inter.ttf 32,300

For SD apps that show large numbers: g.text only has the system font. Each
character becomes an icon named <set><character> (signs by name, see NAMES), as
wide as its advance and as high as the set, with the digits centred in it. The
widths are printed as a Lua table for the app, since g.icon does not return
them.

--face is for a clock: 0-9, colon and minus cut to the digits' height, the
digits all as wide as the widest. Its last value sets a variable font's axes, in
the font's order, or is "-".
"""
import argparse
import struct
from pathlib import Path

from icongen import ENTRY_FMT, ENTRY_SIZE, HEADER_FMT, HEADER_SIZE, MAGIC

NAMES = {"×": "x", "÷": "div", "←": "back", "%": "pct", ".": "dot", ",": "comma",
         "+": "plus", "-": "minus", "−": "minus", "=": "eq", "(": "lp", ")": "rp", ":": "colon"}


def read_sheet(path):
    if not path.exists():
        return 1, 1, 48, []
    data = path.read_bytes()
    magic, version, flags, count, cell = struct.unpack_from(HEADER_FMT, data)
    assert magic == MAGIC
    icons = []
    for i in range(count):
        name, w, h, stride, _, off = struct.unpack_from(ENTRY_FMT, data, HEADER_SIZE + i * ENTRY_SIZE)
        icons.append((name.rstrip(b"\0").decode(), w, h, data[off:off + stride * h]))
    return version, flags, cell, icons


def write_sheet(path, version, flags, cell, icons):
    off = HEADER_SIZE + len(icons) * ENTRY_SIZE
    table, bits = b"", b""
    for name, w, h, rows in icons:
        table += struct.pack(ENTRY_FMT, name.encode(), w, h, (w + 7) // 8, 0, off + len(bits))
        bits += rows
    head = struct.pack(HEADER_FMT, MAGIC, version, flags, len(icons), cell).ljust(HEADER_SIZE, b"\0")
    path.write_bytes(head + table + bits)


def render(font, px, ch):
    """The character in a cell of its advance by px + px/4, digits centred."""
    from PIL import Image, ImageDraw
    h = px + px // 4
    top, bottom = font.getbbox("0", anchor="ls")[1::2]
    base = (h - (bottom - top)) // 2 - top
    w = round(font.getlength(ch))
    im = Image.new("L", (w, h), 255)
    ImageDraw.Draw(im).text((0, base), ch, font=font, fill=0, anchor="ls")
    return pack(im)


def pack(im):
    w, h = im.size
    stride = (w + 7) // 8
    rows = bytearray(stride * h)
    for y in range(h):
        for x in range(w):
            if im.getpixel((x, y)) < 128:
                rows[y * stride + (x >> 3)] |= 0x80 >> (x & 7)
    return w, h, bytes(rows)


def face(path, height, axes):
    """{name: (w, h, rows)} with digits `height` px tall."""
    from PIL import Image, ImageDraw, ImageFont

    def at(px):
        font = ImageFont.truetype(str(path), px)
        if axes != "-":
            font.set_variation_by_axes([float(a) for a in axes.split(",")])
        boxes = [font.getbbox(c, anchor="ls") for c in "0123456789"]
        return font, min(b[1] for b in boxes), max(b[3] for b in boxes)

    px = height
    while at(px + 1)[2] - at(px + 1)[1] <= height:
        px += 1
    font, top, _ = at(px)
    digit_w = max(round(font.getlength(c)) for c in "0123456789")
    out = {}
    for ch in "0123456789:-":
        x0, _, x1, _ = font.getbbox(ch, anchor="ls")
        w = digit_w if ch != ":" else round(font.getlength(ch))
        im = Image.new("L", (w, height), 255)
        ImageDraw.Draw(im).text(((w - (x1 - x0)) // 2 - x0, -top), ch, font=font, fill=0, anchor="ls")
        out[NAMES.get(ch, ch)] = pack(im)
    return out


def main():
    from PIL import ImageFont
    ap = argparse.ArgumentParser()
    ap.add_argument("--font", type=Path, help="for --set")
    ap.add_argument("--out", type=Path, required=True, help="the sheet to add to")
    ap.add_argument("--set", nargs=3, action="append", default=[],
                    metavar=("PREFIX", "PX", "CHARS"))
    ap.add_argument("--face", nargs=4, action="append", default=[],
                    metavar=("PREFIX", "HEIGHT", "FONT", "AXES"))
    args = ap.parse_args()

    version, flags, cell, icons = read_sheet(args.out)
    new, widths, heights = [], [], []
    for prefix, px, chars in args.set:
        font = ImageFont.truetype(str(args.font), int(px))
        row = []
        for ch in chars:
            name = NAMES.get(ch, ch)
            w, h, rows = render(font, int(px), ch)
            new.append((prefix + name, w, h, rows))
            row.append(f'["{name}"] = {w}' if not name.isalpha() else f"{name} = {w}")
        widths.append(f"  {prefix} = {{{', '.join(row)}}},")
        heights.append(f"{prefix} = {h}")
    for prefix, height, path, axes in args.face:
        glyphs = face(path, int(height), axes)
        new += [(prefix + n, *g) for n, g in glyphs.items()]
        widths.append(f"  {prefix} = {{digit = {glyphs['0'][0]}, colon = {glyphs['colon'][0]}}},")
        heights.append(f"{prefix} = {height}")
    names = {n[0] for n in new}
    write_sheet(args.out, version, flags, cell, [i for i in icons if i[0] not in names] + new)
    print("local WIDTH = {\n" + "\n".join(widths) + "\n}")
    print(f"local HEIGHT = {{{', '.join(heights)}}}")


if __name__ == "__main__":
    main()
