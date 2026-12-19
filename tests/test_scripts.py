from pathlib import Path
import subprocess
import shutil
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class Scripts(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        shutil.copytree(ROOT / "scripts", self.base / "scripts")
        (self.base / "backend").mkdir()
        shutil.copy(ROOT / "backend/appearance.py", self.base / "backend")

    def run_script(self, name, *args, ok=True):
        result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive",
                                 "-File", self.base / "scripts" / (name + ".ps1"), *args],
                                cwd=self.base, capture_output=True)
        self.assertEqual(result.returncode == 0, ok, result.stderr.decode("mbcs", "replace"))

    def test_shortcut(self):
        app = self.base / "Universe Box"
        icon = app / "assets/icons/universe-box.ico"
        icon.parent.mkdir(parents=True)
        pythonw = Path(sys.executable).with_name("pythonw.exe")
        args = ("shortcut", "-Desktop", self.base, "-Root", app, "-Pythonw", pythonw)
        link = self.base / "Universe Box.lnk"
        neighbor = self.base / "Other.lnk"
        neighbor.write_bytes(b"keep")
        self.run_script(*args, ok=False)
        self.assertFalse(link.exists())
        shutil.copy(ROOT / "assets/icons/universe-box.ico", icon)

        def inspect(command):
            subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                            "$ErrorActionPreference='Stop'; "
                            "$link=(New-Object -ComObject WScript.Shell).CreateShortcut("
                            "(Join-Path $PWD 'Universe Box.lnk')); " + command],
                           cwd=self.base, check=True)

        check = (r"$icon=Join-Path $PWD 'Universe Box\assets\icons\universe-box.ico'; "
                 r"if (($link.IconLocation -replace ',\s*0$', '') -ne $icon) { throw 'Bad icon' }")
        self.run_script(*args)
        inspect(check)
        self.check_identity(link, pythonw, app)
        inspect("$link.IconLocation=$link.TargetPath+',0'; $link.Save()")
        self.run_script(*args)
        inspect(check)
        self.check_identity(link, pythonw, app)
        inspect("$link.TargetPath=Join-Path $PWD 'another.exe'; $link.Save()")
        before = link.read_bytes()
        self.run_script(*args, ok=False)
        self.assertEqual(link.read_bytes(), before)
        self.assertEqual(neighbor.read_bytes(), b"keep")
        link.write_bytes(b"unrelated")
        self.run_script(*args, ok=False)
        self.assertEqual(link.read_bytes(), b"unrelated")

    def check_identity(self, link, pythonw, app):
        from backend.appearance import APP_ID
        from win32com.propsys import propsys, pscon
        from win32com.client import Dispatch

        shortcut = Dispatch("WScript.Shell").CreateShortcut(str(link))
        self.assertEqual(Path(shortcut.TargetPath), pythonw)
        self.assertEqual(shortcut.Arguments, "-m backend")
        self.assertEqual(Path(shortcut.WorkingDirectory), app)
        store = propsys.SHGetPropertyStoreFromParsingName(str(link))
        self.assertEqual(store.GetValue(pscon.PKEY_AppUserModel_ID).GetValue(), APP_ID)

    def test_shortcut_prefers_venv(self):
        app = self.base / "Universe Box"
        icon = app / "assets/icons/universe-box.ico"
        icon.parent.mkdir(parents=True)
        shutil.copy(ROOT / "assets/icons/universe-box.ico", icon)
        venv_pythonw = app / ".venv/Scripts/pythonw.exe"
        venv_pythonw.parent.mkdir(parents=True)
        venv_pythonw.write_bytes(b"stub")
        self.run_script("shortcut", "-Desktop", self.base, "-Root", app, "-Python", sys.executable)
        subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                        "$ErrorActionPreference='Stop'; "
                        "$link=(New-Object -ComObject WScript.Shell).CreateShortcut("
                        "(Join-Path $PWD 'Universe Box.lnk')); "
                        "$expected=Join-Path $PWD 'Universe Box\\.venv\\Scripts\\pythonw.exe'; "
                        "if ($link.TargetPath -ne $expected) { throw $link.TargetPath }"],
                       cwd=self.base, check=True)

    def test_rotation(self):
        def git(*args):
            subprocess.run(["git", *args], cwd=self.base, check=True, capture_output=True)
        git("init")
        git("add", "scripts")
        git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
            "commit", "-m", "fixture")
        self.run_script("rotate-rollback", ok=False)
        for _ in range(4):
            self.run_script("rotate-rollback", "-Accepted")
        self.assertEqual(len(list((self.base / ".rollback").glob("*.zip"))), 3)

