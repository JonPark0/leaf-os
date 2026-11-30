#!/usr/bin/env python3
"""Build the fonts and language packs the browser emulator can put on its SD card.

    python3 web/tools/build_sd_extras.py --out build/web/site/sd-extras [--cache DIR] [--version V]

Writes <out>/index.json and the files it lists (<out>/fonts/*.m5f, <out>/lang/*.lang),
plus <out>/licenses/. The page (web/shell/leaf.js) installs a group's files at
/sd/<path>. The font set is the one docs/LANGUAGE_PACKS.md lists for the SD card:
ko-{gothic,myeongjo,pen} 20-32 px, ja/sc/tc-sans 22-28 px, ja/sc/tc-serif 24 px,
all 1-bit, made with tools/fontgen from Google Fonts' files at a pinned commit.

Needs freetype-py (tools/fontgen/requirements.txt).
"""
import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FONTGEN = ROOT / "tools" / "fontgen" / "fontgen.py"

# google/fonts at a fixed commit; each file checked by SHA-256.
FONTS_COMMIT = "5026800714d07231937d92eb4cceabf06e05d74e"
SOURCES = {
    "NanumGothic-Regular.ttf": ("ofl/nanumgothic/NanumGothic-Regular.ttf",
        "76f45ef4a6bcff344c837c95a7dcc26e017e38b5846d5ae0cdcb5b86be2e2d31"),
    "NanumMyeongjo-Regular.ttf": ("ofl/nanummyeongjo/NanumMyeongjo-Regular.ttf",
        "7ed9e8653a8ed04285d51dc343ffea6eb3d9c73afc27383ea8929ee4ffd03205"),
    "NanumPenScript-Regular.ttf": ("ofl/nanumpenscript/NanumPenScript-Regular.ttf",
        "6f0d1ab29c7894010dc88831fb7a0a51edb79136e450344183de5b1a8b52bd43"),
    "NotoSansJP.ttf": ("ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf",
        "c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f"),
    "NotoSansSC.ttf": ("ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf",
        "a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da"),
    "NotoSansTC.ttf": ("ofl/notosanstc/NotoSansTC%5Bwght%5D.ttf",
        "864727d210d54f2537bbe23b3a839436c3992af72de9322af5270897246bd44f"),
    "NotoSerifJP.ttf": ("ofl/notoserifjp/NotoSerifJP%5Bwght%5D.ttf",
        "2fd527ba12b6a44ec30d796d633360da0aeba6c5d4af1304ce12bb4dc15a7dfc"),
    "NotoSerifSC.ttf": ("ofl/notoserifsc/NotoSerifSC%5Bwght%5D.ttf",
        "050080d9255a86808f2945bffac582b31ef32bc36411ce29563b4961670c66f9"),
    "NotoSerifTC.ttf": ("ofl/notoseriftc/NotoSerifTC%5Bwght%5D.ttf",
        "0077e18f57c6908f4a000969880940bdb0dad057c0e8d98b49dc364c3d1b09c6"),
}

KO_RANGES = "ui,korean"
JA_RANGES = "ui,cjk-symbols,kana,cjk-common,fullwidth"
ZH_RANGES = "ui,cjk-symbols,cjk-common,fullwidth"   # Simplified / Traditional: no kana

# (group, output name, source, px, ranges)
FONTS = (
    [("ko", f"ko-{fam}-{px}.m5f", src, px, KO_RANGES)
     for fam, src in (("gothic", "NanumGothic-Regular.ttf"),
                      ("myeongjo", "NanumMyeongjo-Regular.ttf"),
                      ("pen", "NanumPenScript-Regular.ttf"))
     for px in (20, 22, 24, 28, 32)]
    + [(sc, f"{sc}-sans-{px}.m5f", f"NotoSans{tag}.ttf", px, rng)
       for sc, tag, rng in (("ja", "JP", JA_RANGES), ("sc", "SC", ZH_RANGES), ("tc", "TC", ZH_RANGES))
       for px in (22, 24, 28)]
    + [(sc, f"{sc}-serif-24.m5f", f"NotoSerif{tag}.ttf", 24, rng)
       for sc, tag, rng in (("ja", "JP", JA_RANGES), ("sc", "SC", ZH_RANGES), ("tc", "TC", ZH_RANGES))]
)

# Language packs from tools/langgen/samples, by group.
PACKS = {"ja": "ja.lang", "sc": "zh-Hans.lang", "tc": "zh-Hant.lang"}

GROUPS = [
    ("ko", "Korean fonts", "Nanum Gothic, Myeongjo and Pen at 20-32 px, for the system and reader fonts."),
    ("ja", "Japanese", "The Japanese language pack with Noto Sans JP at 22-28 px and Noto Serif JP at 24 px."),
    ("sc", "Chinese (Simplified)", "The Simplified Chinese language pack with Noto Sans SC at 22-28 px and Noto Serif SC at 24 px."),
    ("tc", "Chinese (Traditional)", "The Traditional Chinese language pack with Noto Sans TC at 22-28 px and Noto Serif TC at 24 px."),
]

LICENSES = ["Nanum_Gothic", "Nanum_Myeongjo", "Nanum_Pen_Script", "Noto_Sans_JP", "Noto_Sans_SC",
            "Noto_Sans_TC", "Noto_Serif_JP", "Noto_Serif_SC", "Noto_Serif_TC"]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(name: str, cache: Path) -> Path:
    rel, want = SOURCES[name]
    dst = cache / name
    if dst.exists() and sha256(dst) == want:
        return dst
    url = f"https://raw.githubusercontent.com/google/fonts/{FONTS_COMMIT}/{rel}"
    last = None
    for attempt in range(3):
        try:
            tmp = dst.with_suffix(".part")
            with urllib.request.urlopen(url, timeout=120) as r, tmp.open("wb") as f:
                shutil.copyfileobj(r, f)
            got = sha256(tmp)
            if got != want:
                raise ValueError(f"{name}: sha256 {got}, expected {want}")
            tmp.replace(dst)
            return dst
        except Exception as e:  # network or hash: try again, then give up
            last = e
            print(f"download {attempt + 1}/3 failed: {url}: {e}", file=sys.stderr)
    raise SystemExit(f"could not fetch {name}: {last}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--cache", type=Path, default=None, help="keep downloaded font sources here")
    ap.add_argument("--version", default="dev", help="the firmware version the extras go with")
    args = ap.parse_args()

    out: Path = args.out
    cache: Path = args.cache or (out.parent / "sd-extras-cache")
    if out.exists():
        shutil.rmtree(out)
    (out / "fonts").mkdir(parents=True)
    (out / "lang").mkdir()
    (out / "licenses").mkdir()
    cache.mkdir(parents=True, exist_ok=True)

    files = {gid: [] for gid, _, _ in GROUPS}

    def add(gid: str, rel: str):
        p = out / rel
        files[gid].append({"path": rel, "size": p.stat().st_size, "sha256": sha256(p)})

    for gid, code in ((g, p) for g, p in PACKS.items()):
        shutil.copyfile(ROOT / "tools" / "langgen" / "samples" / code, out / "lang" / code)
        add(gid, f"lang/{code}")

    for gid, name, src, px, ranges in FONTS:
        ttf = fetch(src, cache)
        subprocess.run([sys.executable, str(FONTGEN), "--font", str(ttf), "--size", str(px),
                        "--ranges", ranges, "--bpp", "1", "--out", str(out / "fonts" / name)],
                       check=True, stdout=subprocess.DEVNULL)
        add(gid, f"fonts/{name}")
        print(f"{name}: {(out / 'fonts' / name).stat().st_size} bytes")

    for lic in LICENSES:
        shutil.copyfile(ROOT / "fonts" / lic / "OFL.txt", out / "licenses" / f"{lic}-OFL.txt")

    index = {
        "schema": 1,
        "version": args.version,
        "groups": [{"id": gid, "name": name, "note": note, "files": files[gid]}
                   for gid, name, note in GROUPS],
        "licenses": sorted(f"licenses/{p.name}" for p in (out / "licenses").iterdir()),
    }
    (out / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1) + "\n",
                                    encoding="utf-8")
    total = sum(f["size"] for g in files.values() for f in g)
    print(f"wrote {out / 'index.json'}: {sum(len(g) for g in files.values())} files, {total} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
