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

    def run_script(self, name, *args, ok=True):
        result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive",
                                 "-File", self.base / "scripts" / (name + ".ps1"), *args],
                                cwd=self.base, capture_output=True)
        self.assertEqual(result.returncode == 0, ok, result.stderr.decode("mbcs", "replace"))

    def test_shortcut(self):
        args = ("shortcut", "-Desktop", self.base, "-Root", ROOT, "-Pythonw", sys.executable)
        self.run_script(*args)
        self.run_script(*args)
        link = self.base / "Universe Box.lnk"
        link.write_bytes(b"unrelated")
        self.run_script(*args, ok=False)
        self.assertEqual(link.read_bytes(), b"unrelated")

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

