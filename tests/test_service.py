import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from backend.service import Desktop, Failure, digest


class Cases(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.roots = {s: self.base / s for s in ("user", "public")}
        for root in self.roots.values():
            root.mkdir()
            (root / "A.txt").write_text("hello")
        self.file = self.roots["user"] / "A.txt"
        self.shell = Mock()
        self.shell.roots.return_value = self.roots
        self.shell.icon.side_effect = lambda p: p.parent.name
        self.app = Desktop(self.shell, self.base)
        self.key = digest("user", self.file)

    def test_names_cache(self):
        self.assertEqual(digest("user", r"\\?\C:\A"), digest("user", "c:/a"))
        items = self.app.scan()["items"]
        self.assertEqual(len(set(i["id"] for i in items)), 2)
        self.assertTrue(all(i["source"] == i["iconUrl"] for i in items))
        self.app.scan()
        self.assertEqual(self.shell.icon.call_count, 2)
        self.file.write_text("longer")
        self.app.scan()
        self.assertEqual(self.shell.icon.call_count, 3)

    def test_assign(self):
        before = self.file.stat()
        self.app.scan()
        self.app.assign(self.key, "work")
        with patch("os.replace", side_effect=PermissionError):
            self.app.assign(self.key, "work")
            with self.assertRaises(PermissionError):
                self.app.assign(self.key, "media")
        fresh = Desktop(self.shell, self.base)
        self.assertEqual([i["targetId"] for i in fresh.scan()["items"]], [None, "work"])
        fresh.assign(self.key, None)
        self.assertEqual(self.file.stat().st_mtime_ns, before.st_mtime_ns)
        self.assertEqual(self.file.stat().st_ino, before.st_ino)
        self.assertEqual(self.file.stat().st_size, before.st_size)
        self.assertEqual(self.file.read_text(), "hello")
        self.app.file.write_text("{")
        with self.assertRaisesRegex(Failure, "IO_ERROR"):
            self.app.scan()

    def test_launch(self):
        with self.assertRaisesRegex(Failure, "NOT_READY"):
            self.app.launch(self.key)
        self.app.scan()
        for bad in ("../", str(self.file), [], None, "a"*5000):
            with self.assertRaisesRegex(Failure, "INVALID_ARGUMENT"):
                self.app.launch(bad)
        self.app.launch(self.key)
        self.shell.open.assert_called_once_with(self.file)
        self.shell.check.side_effect = lambda p: p.unlink()
        with self.assertRaisesRegex(Failure, "ITEM_NOT_FOUND"):
            self.app.launch(self.key)
        self.shell.open.assert_called_once()

    def test_missing_and_invalid(self):
        self.shell.icon.side_effect = PermissionError("private")
        self.assertTrue(all(i["iconUrl"] is None for i in self.app.scan()["items"]))
        with self.assertRaisesRegex(Failure, "TARGET_NOT_FOUND"):
            self.app.assign(self.key, "invalid")
        self.shell.check.side_effect = ValueError()
        with self.assertRaisesRegex(Failure, "LAUNCH_FAILED"):
            self.app.launch(self.key)
        self.shell.open.assert_not_called()

    def test_junction(self):
        nested = self.roots["user"] / "folder"
        nested.mkdir()
        (nested / "inner").touch()
        self.assertEqual(len(self.app.scan()["items"]), 3)
        (nested / "inner").unlink()
        nested.rmdir()
        subprocess.run(["cmd", "/d", "/c", "mklink", "/J", str(nested), str(self.base)],
                       check=True, capture_output=True)
        self.addCleanup(os.rmdir, nested)
        with self.assertRaisesRegex(Failure, "ITEM_NOT_FOUND"):
            self.app.launch(digest("user", nested))
        self.assertEqual(len(self.app.scan()["items"]), 2)

    def test_hardening_persistence_and_digest(self):
        self.assertEqual(digest("user", r"\\?\C:\a\..\B.txt"), digest("user", "c:/b.txt"))
        self.assertEqual(digest("public", r"\\?\UNC\Server\Share\A"), digest("public", r"\\server\share\a"))
        self.app.scan()
        calls = []
        real_replace = os.replace

        def flaky_replace(src, dst):
            calls.append(src)
            if len(calls) < 3:
                raise PermissionError("AV lock")
            return real_replace(src, dst)

        with patch("os.replace", side_effect=flaky_replace):
            res = self.app.assign(self.key, "tools")
        self.assertEqual(len(calls), 3)
        self.assertEqual(next(i["targetId"] for i in res["items"] if i["id"] == self.key), "tools")
        self.assertEqual([p.name for p in self.base.iterdir() if p.is_file()], ["assignments.json"])

        self.app.file.unlink()
        self.app.file.mkdir()
        with self.assertRaisesRegex(Failure, "IO_ERROR"):
            self.app.scan()

        special = self.roots["user"] / "a & b % ^ - (1).txt"
        special.write_text("ok")
        self.app.file.rmdir()
        items = self.app.scan()["items"]
        skey = digest("user", special)
        self.assertTrue(any(i["id"] == skey and i["name"] == special.name for i in items))
        self.app.launch(skey)
        self.shell.open.assert_called_with(special)

    def test_scan_isolates_single_root_failure(self):
        missing_public = self.base / "missing_public"
        self.shell.roots.return_value = {"user": self.roots["user"], "public": missing_public}
        items = self.app.scan()["items"]
        self.assertEqual([i["source"] for i in items], ["user"])

        self.shell.roots.return_value = {"user": self.base / "missing_user", "public": missing_public}
        with self.assertRaises(FileNotFoundError):
            self.app.scan()

