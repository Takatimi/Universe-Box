from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from backend.ui import verify_build

ROOT = Path(__file__).resolve().parents[1]
ICONS = ROOT / "assets" / "icons"
SIZES = (16, 20, 24, 32, 40, 48, 64, 96, 128, 256)


class Icons(unittest.TestCase):
    def test_favicon(self):
        html = (ROOT / "index.html").read_text(encoding="utf8")
        source = "./assets/icons/universe-box.ico"
        self.assertIn(source, html)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "assets/icons").mkdir(parents=True)
            shutil.copy(ICONS / "universe-box.ico", root / source)
            dist = root / "dist"
            (dist / "assets").mkdir(parents=True)
            hashed = "./assets/universe-box-ABC.ico"
            (dist / "index.html").write_text(html.replace(source, hashed), encoding="utf8")
            shutil.copy(root / source, dist / hashed)
            verify_build(root)
            (dist / hashed).write_bytes(b"stale")
            with self.assertRaises(ValueError):
                verify_build(root)

    def test_transparency(self):
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow required for pixel checks")

        def check(image, size):
            self.assertEqual(image.size, (size, size))
            self.assertEqual(image.mode, "RGBA")
            alpha = image.getchannel("A")
            self.assertEqual(alpha.getextrema(), (0, 255))
            for x in (0, size - 1):
                for y in (0, size - 1):
                    self.assertEqual(alpha.getpixel((x, y)), 0)

        with Image.open(ICONS / "universe-box.png") as png:
            check(png, 1254)
        with Image.open(ICONS / "universe-box.ico") as ico:
            self.assertEqual(ico.ico.sizes(), {(s, s) for s in SIZES})
            for size in SIZES:
                check(ico.ico.getimage((size, size)), size)

    def test_rebuild(self):
        with tempfile.TemporaryDirectory() as tmp:
            scripts = Path(tmp) / "scripts"
            scripts.mkdir()
            dest = Path(tmp) / "assets" / "icons"
            dest.mkdir(parents=True)
            shutil.copy(ICONS / "universe-box.png", dest)
            script = shutil.copy(ROOT / "scripts" / "build-icon.ps1", scripts)
            subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive",
                            "-File", script], cwd=tmp, check=True)
            self.assertEqual((dest / "universe-box.ico").read_bytes(),
                             (ICONS / "universe-box.ico").read_bytes())
