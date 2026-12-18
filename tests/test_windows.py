import tempfile
import unittest
from pathlib import Path

from backend.windows import WindowsShell


class Links(unittest.TestCase):
    def test_url(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "test.url"
            for uri in ["", "file:///C:/a", "javascript:alert(1)", "http://"]:
                path.write_text("[InternetShortcut]\nURL=" + uri)
                with self.assertRaises(ValueError):
                    WindowsShell().check(path)
            path.write_text("[InternetShortcut]\nURL=https://example.invalid")
            WindowsShell().check(path)

