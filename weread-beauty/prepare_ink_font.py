"""Prepare the system font display table or a WOFF for the fzys ink renderer."""
import argparse
import hashlib
import io
import os
from pathlib import Path
import re
import tempfile
import urllib.request

from fontTools.ttLib import TTFont

REFERENCE = "https://cdn.weread.qq.com/app/assets/test-font/fzys_reversed.ttf"
SHA256 = "e1129d381ea3eee6393a86c88d3188fe95c029af2be5537be10fbd8ac1cd9dda"
OUTPUT = Path(__file__).resolve().parent / "jailbreak/weread-beauty/fonts/ink"
MAX_FONT = 64 * 1024 * 1024


def reference_slots(data):
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError("Unsupported fzys reference version")
    # This particular face orders its 20,902 Han glyphs by Unicode from GID 822.
    # Only the destination font supplies outlines.
    with TTFont(io.BytesIO(data)) as ref:
        slots = {key: 0x4E00 + ref.getGlyphID(name) - 822
                 for key, name in ref.getBestCmap().items() if 0x4E00 <= key <= 0x9FFF}
    if set(slots.values()) != set(range(0x4E00, 0x9FA6)) or len(slots) != 20902:
        raise ValueError("Unexpected Han glyph coverage")
    return slots


def build_system(slots, folder):
    # The browser supplies the outlines. This table contains no font or book data.
    table = "".join(chr(slots.get(k, k)) for k in range(0x4E00, 0xA000))
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as tmp:
        name = Path(tmp.name)
    try:
        name.write_bytes(table.encode("utf-8"))
        os.replace(name, folder / "fzys-v1.table")
    finally:
        name.unlink(missing_ok=True)


def build(font, slots, label, folder, license_text):
    if font.flavor or "fvar" in font or "OS/2" not in font or font["OS/2"].fsType:
        raise ValueError("Use a static, unrestricted TTF or OTF with permission to adapt")
    cmap = font.getBestCmap() or {}
    replacements = {key: cmap[cp] for key, cp in slots.items() if cp in cmap}
    if not replacements:
        raise ValueError("No supported Han glyphs")
    expected = {cp: font.getGlyphID(g) for cp, g in cmap.items() if cp not in slots}
    expected.update((cp, font.getGlyphID(g)) for cp, g in replacements.items())
    # Keep the source's BMP, full Unicode and variation tables. An occupied
    # slot with no target glyph must fall back, never show its old character.
    for table in font["cmap"].tables:
        if table.isUnicode() and table.format in (4, 6, 12, 13):
            table.cmap = {cp: glyph for cp, glyph in table.cmap.items() if cp not in slots}
            table.cmap.update(replacements)
    family = "WBInk" + hashlib.sha256(label.encode()).hexdigest()[:12]
    # Remove localized family and style aliases before naming the derived font.
    for key in (1, 2, 3, 4, 6, 16, 17, 18, 21, 22):
        font["name"].removeNames(nameID=key)
    for key, val in [(1, family), (2, "Regular"), (3, family), (4, family), (6, family)]:
        font["name"].setName(val, key, 3, 1, 0x409)
    if license_text:
        font["name"].setName(license_text, 13, 3, 1, 0x409)
    if "CFF " in font:
        cff = font["CFF "].cff
        cff.fontNames[0] = family
        cff.topDictIndex[0].FullName = family
        cff.topDictIndex[0].FamilyName = family
    font.flavor = "woff"
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / (label + ".woff")
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as tmp:
        name = Path(tmp.name)
    try:
        font.save(name)
        with TTFont(name) as result:
            actual = {cp: result.getGlyphID(g) for cp, g in result.getBestCmap().items()}
            if actual != expected or name.stat().st_size > MAX_FONT:
                raise ValueError("Generated font failed validation")
        os.replace(name, target)
    finally:
        name.unlink(missing_ok=True)
    print(target, len(replacements), "WeRead slots,", len(expected) - len(replacements), "unchanged mappings")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("font", type=Path, nargs="?")
    parser.add_argument("label", nargs="?")
    parser.add_argument("--system", action="store_true", help="prepare device fonts only")
    parser.add_argument("--reference", type=Path)
    parser.add_argument("--license-file", type=Path)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    if args.system:
        if args.font or args.label or args.license_file:
            parser.error("--system uses the reader's built-in fonts, no input font required")
    elif not args.font or not re.fullmatch(r"[\w -]{1,48}", args.label or "") or not args.label.strip():
        parser.error("Provide a font and display name, or use --system")
    elif args.font.suffix.lower() not in (".ttf", ".otf") or args.font.stat().st_size > MAX_FONT:
        parser.error("Expected a TTF or OTF up to 64 MiB")
    if args.reference:
        with args.reference.open("rb") as src:
            slots = reference_slots(src.read(12 * 1024 * 1024))
    else:
        with urllib.request.urlopen(REFERENCE, timeout=30) as src:
            slots = reference_slots(src.read(12 * 1024 * 1024))
    if args.system:
        build_system(slots, args.output)
        return
    notice = None
    if args.license_file:
        if args.license_file.stat().st_size > 16384:
            parser.error("License text too long")
        notice = args.license_file.read_text(encoding="utf-8")
    with TTFont(args.font, recalcTimestamp=False) as font:
        build(font, slots, args.label, args.output, notice)


if __name__ == "__main__":
    main()
