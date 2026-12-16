"""Offline checks for the preparation command and local proxy's font boundary."""
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
spec = importlib.util.spec_from_file_location("wb_server", ROOT / "jailbreak/weread-beauty/server.py")
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class FontTests(unittest.TestCase):
    def test_only_prepared_fonts_are_served(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            ink = root / "ink"
            ink.mkdir()
            (ink / "文楷.woff").write_bytes(b"wOFFdata")
            (ink / "unprepared.ttf").write_bytes(b"source")
            (ink / "link.woff").symlink_to(ink / "文楷.woff")
            (ink / "wrong.woff.tmp").write_bytes(b"wOFF")
            faces = server.ink_fonts(root)
            self.assertEqual([face[0] for face in faces.values()], ["文楷"])
            url = next(iter(faces))
            self.assertEqual(server.ink_font_data(root, url), b"wOFFdata")
            self.assertIsNone(server.ink_font_data(root, "/__wb__/ink-fonts/../unprepared.ttf"))
            self.assertIsNone(server.ink_font_data(root, url + "0"))
            self.assertEqual(server.list_local_fonts(root), [])
            (ink / "fzys-v1.table").write_bytes(b'invalid";alert(1)')
            self.assertNotIn(b"__WB_INK_SYSTEM__", server.ink_preamble(root))

    @unittest.skipUnless(importlib.util.find_spec("fontTools"), "requires optional fontTools")
    def test_woff_uses_target_shapes_and_omits_missing_characters(self):
        from fontTools.fontBuilder import FontBuilder
        from fontTools.pens.ttGlyphPen import TTGlyphPen
        from fontTools.ttLib import TTFont
        from prepare_ink_font import build, reference_slots

        with self.assertRaises(ValueError):
            reference_slots(b"unknown reference")
        fb = FontBuilder(1000, isTTF=True)
        fb.setupGlyphOrder([".notdef", "narrow", "wide"])
        source = {ord(c): "narrow" for c in "一丂1。★α𠀀"}
        source.update({ord(c): "wide" for c in "丁A，℃①𠮷"})
        fb.setupCharacterMap(source, uvs=[(ord("𠀀"), 0xE0100, "wide")])
        glyphs = {}
        for name, width in [(".notdef", 0), ("narrow", 250), ("wide", 750)]:
            pen = TTGlyphPen(None)
            if width:
                pen.moveTo((0, 0))
                pen.lineTo((width, 500))
                pen.lineTo((width, 0))
                pen.closePath()
            glyphs[name] = pen.glyph()
        fb.setupGlyf(glyphs)
        fb.setupHorizontalMetrics({n: (1000, 0) for n in glyphs})
        fb.setupHorizontalHeader(ascent=800, descent=-200)
        fb.setupNameTable({"familyName": "Example", "styleName": "Regular"})
        fb.setupOS2(fsType=0)
        fb.setupPost()
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            build(fb.font, {0x4e01: 0x4e00, 0x4e00: 0x4e01, 0x4e02: 0x4e03},
                  "Demo", folder, None)
            with TTFont(folder / "Demo.woff") as prepared:
                cm = prepared.getBestCmap()
                expected = dict(source)
                expected[0x4e00], expected[0x4e01] = "wide", "narrow"
                del expected[0x4e02]  # Missing target must not expose the old glyph.
                self.assertEqual(cm, expected)
                self.assertEqual(prepared["cmap"].getcmap(3, 1).cmap,
                                 {k: v for k, v in expected.items() if k <= 0xffff})
                self.assertEqual(prepared["cmap"].getcmap(0, 5).uvsDict,
                                 {0xE0100: [(ord("𠀀"), "wide")]})
                self.assertEqual(prepared["glyf"][cm[0x4e00]].xMax, 750)
                self.assertEqual(prepared["glyf"][cm[0x4e01]].xMax, 250)


if __name__ == "__main__":
    unittest.main()
