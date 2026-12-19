import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from threading import Event
import unittest
from unittest.mock import Mock, patch

from backend.appearance import APP_ID
from backend.autostart import ICON, NAME, Autostart, _approved
from backend.bridge import Api
from backend.settings import DEFAULTS, Settings
from backend.windows import com


CUSTOM = dict(theme="nebula", accent="#0aaBCF", stardust_density=100, soft_motion=False)


class Preferences(unittest.TestCase):
    def setUp(self):
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.startup = Mock()
        self.startup.status.return_value = dict(enabled=False, supported=True, conflict=False, error=None)
        self.settings = Settings(self.base, self.startup)
        self.trusted = True
        self.api = Api(Mock(), lambda: self.trusted, Mock(), Event(), self.settings)

    def test_strict_inputs_and_trust(self):
        for field, values in dict(theme=["red", {}, None], accent=["#fff", "ffff00", "#ffffff\n", 1],
                                  stardust_density=[True, 1.2, 1.0, -1, 101, "42"],
                                  soft_motion=[1, None, "true"]).items():
            for value in values:
                result = self.api.save_appearance(dict(DEFAULTS, **{field: value}))
                self.assertEqual(result["error"]["code"], "INVALID_ARGUMENT")
        for value in [None, 0, 1, "true", {}, []]:
            self.assertEqual(self.api.set_autostart(value)["error"]["code"], "INVALID_ARGUMENT")
        for result in (self.api.save_appearance({}), self.api.save_appearance(dict(DEFAULTS, extra=1)),
                       self.api.set_autostart(True, "bad"), self.api.save_appearance(CUSTOM, 1),
                       self.api.get_settings(1), self.api.reset_appearance(1)):
            self.assertEqual(result["error"]["code"], "INVALID_ARGUMENT")
        self.trusted = False
        for result in (self.api.get_settings(), self.api.set_autostart(True),
                       self.api.save_appearance(CUSTOM), self.api.reset_appearance()):
            self.assertEqual(result["error"]["code"], "NOT_READY")
        self.assertFalse(self.settings.path.exists())
        self.startup.set.assert_not_called()
        self.startup.status.assert_not_called()

    def test_independent_restart_reset_and_failure(self):
        files = [self.base / name for name in ("workspace.json", "assignments.json")]
        for path in files:
            path.write_bytes(b"untouched")
        self.assertEqual(self.api.get_settings()["data"]["appearance"], DEFAULTS)
        self.assertFalse(self.settings.path.exists())
        for theme in ("aurora", "amber"):
            self.assertTrue(self.api.save_appearance(dict(DEFAULTS, theme=theme, stardust_density=0))["ok"])
        self.assertEqual(self.api.save_appearance(CUSTOM)["data"]["appearance"], CUSTOM)
        self.assertEqual(Settings(self.base, self.startup).get()["appearance"], CUSTOM)
        with patch("backend.settings.os.replace", side_effect=PermissionError("secret")):
            self.assertEqual(self.api.reset_appearance()["error"]["code"], "ACCESS_DENIED")
        self.assertEqual(self.api.get_settings()["data"]["appearance"], CUSTOM)
        self.assertFalse(list(self.base.glob("*.tmp")))
        self.startup.status.return_value["enabled"] = True
        self.assertEqual(self.api.reset_appearance()["data"]["appearance"], DEFAULTS)
        self.assertEqual(json.loads(self.settings.path.read_text()), DEFAULTS)
        self.startup.set.assert_not_called()
        for path in files:
            self.assertEqual(path.read_bytes(), b"untouched")
        for bad in (b"{", b'{"theme":"amber"}', b"\xff"):
            self.settings.path.write_bytes(bad)
            self.assertEqual(self.api.get_settings()["data"]["appearance"], DEFAULTS)
            self.assertEqual(self.settings.path.read_bytes(), bad)


@unittest.skipUnless(sys.platform == "win32", "Windows Shell")
class Startup(unittest.TestCase):
    def setUp(self):
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.folder = self.base / "Startup"
        self.folder.mkdir()
        self.link = self.folder / NAME
        self.enterContext(patch("backend.autostart._folder", return_value=self.folder))
        self.approved = self.enterContext(patch("backend.autostart._approved", return_value=True))
        self.root = self.base / "应用 & Universe Box"
        (self.root / ICON).parent.mkdir(parents=True)
        shutil.copy(Path(__file__).resolve().parents[1] / ICON, self.root / ICON)
        (self.root / "dist").mkdir()
        (self.root / "dist/index.html").touch()
        (self.root / "backend").mkdir()
        (self.root / "backend/__init__.py").touch()
        (self.root / "backend/__main__.py").write_text(
            "from pathlib import Path\nPath('started').write_text(str(Path.cwd()), encoding='utf8')\n")
        self.startup = Autostart()
        self.startup.root = self.root
        self.settings = Settings(self.base / "data", self.startup)
        self.api = Api(Mock(), lambda: True, Mock(), Event(), self.settings)

    def status(self):
        return self.api.get_settings()["data"]["autostart"]

    def test_concurrent_launch_signals_existing_session(self):
        from uuid import uuid4
        import win32event
        from backend.__main__ import claim_session

        name = "Local\\UniverseBox.Test." + uuid4().hex
        first = claim_session(name)
        try:
            self.assertIsNone(claim_session(name))
            self.assertEqual(win32event.WaitForSingleObject(first, 0), win32event.WAIT_OBJECT_0)
            self.assertEqual(win32event.WaitForSingleObject(first, 0), win32event.WAIT_TIMEOUT)
        finally:
            first.Close()
        claim_session(name).Close()

    def test_real_link_and_headless_fixture(self):
        from win32com.client import Dispatch
        from win32com.propsys import propsys, pscon

        self.assertEqual(self.status(), dict(enabled=False, supported=True, conflict=False, error=None))
        self.assertFalse(self.link.exists())
        self.assertTrue(self.api.set_autostart(True)["data"]["autostart"]["enabled"])
        before = self.link.read_bytes()
        self.assertTrue(self.api.set_autostart(True)["ok"])
        self.assertTrue(self.api.save_appearance(CUSTOM)["ok"])
        self.assertTrue(self.api.reset_appearance()["data"]["autostart"]["enabled"])
        self.assertEqual(self.link.read_bytes(), before)
        self.assertEqual(list(self.folder.iterdir()), [self.link])
        with com():
            shortcut = Dispatch("WScript.Shell").CreateShortcut(str(self.link))
            self.assertEqual(Path(shortcut.TargetPath), Path(sys.executable).with_name("pythonw.exe"))
            self.assertEqual(shortcut.Arguments, "-m backend")
            self.assertEqual(Path(shortcut.WorkingDirectory), self.root)
            self.assertEqual(Path(shortcut.IconLocation.split(",")[0]), self.root / ICON)
            store = propsys.SHGetPropertyStoreFromParsingName(str(self.link))
            self.assertEqual(store.GetValue(pscon.PKEY_AppUserModel_ID).GetValue(), APP_ID)
            subprocess.run([shortcut.TargetPath, *shortcut.Arguments.split()],
                           cwd=shortcut.WorkingDirectory, check=True, timeout=15)
            del store, shortcut
        self.assertEqual((self.root / "started").read_text(encoding="utf8"), str(self.root))
        self.assertFalse(self.api.set_autostart(False)["data"]["autostart"]["enabled"])
        self.assertFalse(self.link.exists())
        self.assertTrue(self.api.set_autostart(False)["ok"])

    def test_conflict_tamper_and_external_removal(self):
        from win32com.client import Dispatch

        self.link.mkdir()
        self.assertTrue(self.status()["conflict"])
        self.assertFalse(self.api.set_autostart(False)["ok"])
        self.link.rmdir()
        self.link.write_bytes(b"unrelated")
        for enabled in (True, False):
            self.assertFalse(self.api.set_autostart(enabled)["ok"])
            self.assertEqual(self.link.read_bytes(), b"unrelated")
        self.link.unlink()
        self.assertTrue(self.api.set_autostart(True)["ok"])
        with com():
            link = Dispatch("WScript.Shell").CreateShortcut(str(self.link))
            link.Arguments = "-m other"
            link.Save()
            del link
        before = self.link.read_bytes()
        self.assertTrue(self.status()["conflict"])
        for enabled in (True, False):
            self.assertFalse(self.api.set_autostart(enabled)["ok"])
            self.assertEqual(self.link.read_bytes(), before)
        self.link.unlink()
        self.assertFalse(self.status()["enabled"])

    def test_disabled_stale_and_io_errors(self):
        with patch("backend.autostart._write", side_effect=OSError("private path")):
            self.assertEqual(self.api.set_autostart(True)["error"]["code"], "IO_ERROR")
        self.assertEqual(list(self.folder.iterdir()), [])
        self.assertTrue(self.api.set_autostart(True)["ok"])
        self.approved.return_value = False
        self.assertFalse(self.status()["enabled"])
        self.assertTrue(self.status()["error"])
        self.assertFalse(self.api.set_autostart(True)["ok"])
        self.approved.return_value = True
        old = self.link.read_bytes()
        self.startup.root = self.root.rename(self.base / "updated")
        self.assertFalse(self.status()["enabled"])
        self.assertEqual(self.link.read_bytes(), old)
        self.assertTrue(self.api.set_autostart(True)["data"]["autostart"]["enabled"])
        self.assertEqual(list(self.folder.iterdir()), [self.link])
        with patch("backend.autostart._folder", side_effect=PermissionError("private path")):
            self.assertFalse(self.status()["supported"])
            self.assertNotIn("private path", str(self.status()))
            self.assertFalse(self.api.set_autostart(False)["ok"])
        self.assertTrue(self.status()["enabled"])

    def test_racing_creator_is_never_overwritten(self):
        from backend.autostart import _write

        def race(*args):
            _write(*args)
            self.link.write_bytes(b"other")

        with patch("backend.autostart._write", side_effect=race):
            self.assertFalse(self.api.set_autostart(True)["ok"])
        self.assertEqual(self.link.read_bytes(), b"other")
        self.assertTrue(self.status()["conflict"])

    def test_approval_read_only(self):
        import winreg

        with patch("winreg.OpenKey") as opened, patch("winreg.QueryValueEx") as query:
            query.side_effect = FileNotFoundError()
            self.assertTrue(_approved())
            query.side_effect = None
            for state, enabled in [(2, True), (3, False), (6, True), (7, False)]:
                query.return_value = (state.to_bytes(4, "little") + bytes(8), winreg.REG_BINARY)
                self.assertEqual(_approved(), enabled)
            self.assertEqual(opened.call_args.args[0], winreg.HKEY_CURRENT_USER)
            self.assertEqual(query.call_args.args[1], NAME)
