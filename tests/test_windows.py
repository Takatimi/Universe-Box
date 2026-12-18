import tempfile
import unittest
from pathlib import Path

from backend.windows import WindowsShell, check_target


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
            for uri in ["", "file:///C:/a", "javascript:alert(1)", "http://"]:
                path.write_text("[InternetShortcut]\nURL=" + uri)
                with self.assertRaises(ValueError):
                    WindowsShell().check(path)
            path.write_text("[InternetShortcut]\nURL=https://example.invalid")
            WindowsShell().check(path)

