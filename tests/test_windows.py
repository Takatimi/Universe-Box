import tempfile
import unittest
from pathlib import Path

from backend.windows import LNK_MAGIC, WindowsShell, check_lnk_header, check_target


class Links(unittest.TestCase):
    def test_link_target(self):
        for target in (None, "", " ", ".", "relative.exe", "//invalid/share/a.exe"):
            with self.assertRaises(ValueError):
                check_target(target)
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "a & b.exe"
            with self.assertRaises(ValueError):
                check_target(str(target))
            target.touch()
            check_target(str(target))

    def test_url(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "test.url"
            for uri in ["", "file:///C:/a", "javascript:alert(1)", "ms-msdt:id", "http://",
                        "https://example.invalid/\nnext"]:
                path.write_text("[InternetShortcut]\nURL=" + uri)
                with self.assertRaises(ValueError):
                    WindowsShell().check(path)
            path.write_text("[InternetShortcut]\nURL=HTTPS://example.invalid")
            WindowsShell().check(path)

    def test_lnk_header(self):
        with tempfile.TemporaryDirectory() as tmp:
            lnk = Path(tmp) / "bad.lnk"
            lnk.write_bytes(LNK_MAGIC[:10])
            with self.assertRaises(ValueError):
                WindowsShell().check(lnk)
            lnk.write_bytes(b"NOT_LNK!" + b"\x00" * 80)
            with self.assertRaises(ValueError):
                WindowsShell().check(lnk)
            lnk.write_bytes(LNK_MAGIC + b"\x00" * 56)
            check_lnk_header(lnk)

