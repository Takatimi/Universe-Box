import unittest
from unittest.mock import patch

from backend.appearance import DEFAULT_COLOR, set_caption


class Caption(unittest.TestCase):
    def render(self, active=True, contrast=False, fail=None):
        calls = []

        def write(hwnd, attribute, data, size):
            self.assertEqual(hwnd.value, 123)
            self.assertEqual(size, 4)
            calls.append((attribute, data._obj.value))
            return -1 if attribute == fail else 0

        with patch("backend.appearance.ctypes.windll", create=True) as dll:
            dll.dwmapi.DwmSetWindowAttribute.side_effect = write
            set_caption(123, active, contrast)
        return calls

    def test_native_colors(self):
        self.assertEqual(self.render(), [(20, 1), (35, 0x1C100B), (36, 0xFFFAF5)])
        self.assertEqual(self.render(False), [(20, 1), (35, 0x18100D), (36, 0xD8C5B5)])

    def test_system_colors(self):
        defaults = [(35, DEFAULT_COLOR), (36, DEFAULT_COLOR)]
        self.assertEqual(self.render(contrast=True), [(20, 0), *defaults])
        for attribute in (35, 36):
            self.assertEqual(self.render(fail=attribute)[-2:], defaults)
