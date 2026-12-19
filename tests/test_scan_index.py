"""Isolated Windows scan regressions. No known-folder lookup or desktop control."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from time import perf_counter
from threading import Event
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from backend.bridge import Api, Debounce
from backend.service import Desktop, Failure, digest
from backend.windows import WindowsShell, com


def roots(base):
    return {kind: base / kind for kind in ("user", "public")}


def probe(base):
    shell = WindowsShell()
    shell.roots = lambda: roots(base)
    desktop = Desktop(shell, base / "data")
    counts = dict(roots=0, children=0, classified=0, parsed=0, icons=0)
    counts.update(root_stat=0, entry_stat=0, dependency_stat=0, data_stat=0)
    original = Path.iterdir
    original_stat = Path.stat
    folders = set(roots(base).values())

    def metadata(path, **kwargs):
        if path in folders:
            counts["root_stat"] += 1
        elif path.parent in folders:
            counts["entry_stat"] += 1
        elif path.name in ("desktop.ini", "demo.txt"):
            counts["dependency_stat"] += 1
        elif path.is_relative_to(base / "data"):
            counts["data_stat"] += 1
        return original_stat(path, **kwargs)


    def enumerate_root(path):
        assert path in roots(base).values()
        counts["roots"] += 1
        for child in original(path):
            counts["children"] += 1
            yield child

    def count(obj, attr, key):
        fn = getattr(obj, attr)

        def call(*args, **kwargs):
            counts[key] += 1
            return fn(*args, **kwargs)
        setattr(obj, attr, call)

    count(shell, "icon", "icons")
    count(shell, "inspect_lnk", "parsed")
    count(desktop, "_classify_path", "classified")
    with patch.object(Path, "iterdir", enumerate_root), patch.object(Path, "stat", metadata):
        for _ in range(2):
            start = perf_counter()
            items = desktop.scan()["items"]
            ms = round((perf_counter() - start) * 1000, 3)
            print(json.dumps(dict(pid=os.getpid(), ms=ms, **counts,
                                  shown=sum(bool(i["iconUrl"]) for i in items))))
            counts = dict.fromkeys(counts, 0)


def shortcut(path, target, icon=None):
    import pythoncom
    from win32com.shell import shell
    with com():
        link = pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None,
                                          pythoncom.CLSCTX_INPROC_SERVER, shell.IID_IShellLink)
        link.SetPath(str(target))
        if icon:
            link.SetIconLocation(str(icon), 0)
        link.QueryInterface(pythoncom.IID_IPersistFile).Save(str(path), 0)


class Incremental(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.data = self.base / "data"
        self.shell = Mock()
        self.shell.roots.return_value = roots(self.base)
        self.shell.icon.side_effect = lambda p: p.name
        self.shell.inspect_lnk.return_value = (None, False, True, True)
        self.user, self.public = roots(self.base).values()
        self.file = self.user / "a.lnk"
        for root in (self.user, self.public):
            root.mkdir()
            (root / self.file.name).touch()
        self.app = Desktop(self.shell, self.data)
        self.key = digest("user", self.file)

    def reopen(self):
        self.app = Desktop(self.shell, self.data)
        return {(i["source"], i["name"]): i for i in self.app.scan()["items"]}

    def test_real_shell_separate_processes(self):
        target = self.base / "demo.txt"
        target.write_text("offline")
        for root in (self.user, self.public):
            for n in range(12):
                shortcut(root / f"{n}.lnk", target)
            (root / "a.lnk").unlink()
            nested = root / "folder"
            nested.mkdir()
            (nested / "excluded.txt").touch()
        for label, total, changed, links in (("cold", 26, 26, 24), ("warm", 26, 0, 0),
                                              ("add", 27, 1, 1)):
            if label == "add":
                shortcut(self.public / "added.lnk", target)
            lines = subprocess.check_output(
                [sys.executable, "-B", "-m", "tests.test_scan_index", str(self.base)],
                cwd=Path(__file__).resolve().parents[1], text=True).splitlines()
            first, again = map(json.loads, lines)
            print(label, first, again)
            keys = ("roots", "children", "classified", "parsed", "icons")
            self.assertEqual([first[k] for k in keys], [2, total, changed, links, changed])
            self.assertEqual([again[k] for k in keys], [0] * 5)
            self.assertEqual(first["shown"], total)
            self.assertEqual(first["dependency_stat"], 3)
            self.assertEqual(again["entry_stat"], total)

    def test_offline_rename_replacement_delete_and_corrupt_cache(self):
        self.app.scan()
        self.app.assign(self.key, "work")
        self.app.set_pinned("item", self.key, True)
        moved = self.file.rename(self.user / "new.lnk")
        self.file.touch()
        (self.public / self.file.name).unlink()
        first = self.reopen()
        self.assertEqual(len(first), 2)
        original = first["user", moved.name]
        replacement = first["user", self.file.name]
        self.assertEqual(original["id"], self.key)
        self.assertEqual(original["targetId"], "work")
        self.assertTrue(original["pinned"])
        self.assertNotEqual(replacement["id"], self.key)
        self.assertIsNone(replacement["targetId"])
        self.assertFalse(replacement["pinned"])
        self.app.launch(self.key)
        self.shell.open.assert_called_once_with(moved)
        self.app.cache.file.write_bytes(b"truncated")
        self.assertEqual(first, self.reopen())
        count = self.shell.icon.call_count
        self.assertEqual(first, self.reopen())
        self.assertEqual(self.shell.icon.call_count, count)

    def test_file_and_folder_identity_matrix(self):
        for directory in (False, True):
            for offline in (False, True):
                for reverse in (False, True):
                    with self.subTest(folder=directory, offline=offline, reverse=reverse):
                        with tempfile.TemporaryDirectory() as tmp:
                            self.identity_case(Path(tmp), directory, offline, reverse)

    def identity_case(self, base, directory, offline, reverse):
        shell = Mock()
        shell.roots.return_value = roots(base)
        shell.icon.return_value = "fixture"
        create = Path.mkdir if directory else Path.touch
        for root in roots(base).values():
            root.mkdir()
            create(root / "original")
        a = base / "user" / "original"
        b = base / "user" / "renamed"
        key = digest("user", a)
        data = base / "data"
        app = Desktop(shell, data)
        app.scan()
        app.assign(key, "work")
        app.set_pinned("item", key, True)
        (a / "inside" if directory else a).write_text("edit")
        if offline:
            app = Desktop(shell, data)
        edited = next(i for i in app.scan()["items"] if i["id"] == key)
        self.assertEqual(edited["targetId"], "work")
        self.assertTrue(edited["pinned"])
        a.rename(b)
        create(a)
        def restart():
            output = subprocess.check_output(
                [sys.executable, "-B", "-m", "tests.test_scan_index", str(base),
                 "reverse" if reverse else "forward"],
                cwd=Path(__file__).resolve().parents[1], text=True)
            return json.loads(output)

        if offline:
            items = restart()
        else:
            items = app.scan()["items"]
        by_path = {(i["source"], i["name"]): i for i in items}
        self.assertEqual(len(by_path), 3)
        self.assertEqual(len({i["id"] for i in items}), 3)
        moved = by_path["user", "renamed"]
        self.assertEqual(moved["id"], key)
        self.assertEqual(moved["targetId"], "work")
        self.assertTrue(moved["pinned"])
        for source in ("user", "public"):
            item = by_path[source, "original"]
            self.assertIsNone(item["targetId"])
            self.assertFalse(item["pinned"])
        for damage in ("valid", "absent", "corrupt"):
            if damage == "absent":
                app.cache.file.unlink()
            elif damage == "corrupt":
                app.cache.file.write_text("broken")
            actual = restart() if damage == "valid" else Desktop(shell, data).scan()["items"]
            self.assertEqual(actual, items)
        b.rename(base / "away")
        self.assertFalse(any(i["targetId"] for i in Desktop(shell, data).scan()["items"]))
        (base / "away").rename(b)
        self.assertEqual(Desktop(shell, data).scan()["items"], items)

    def test_same_size_same_time_replace_and_stale_launch(self):
        self.app.scan()
        self.app.assign(self.key, "work")
        old = self.file.stat()  # Preserve size and mtime across replacement.
        new = self.base / "replacement"
        new.touch()
        os.utime(new, ns=(old.st_atime_ns, old.st_mtime_ns))
        os.replace(new, self.file)
        with self.assertRaises(Failure):
            self.app.launch(self.key)
        item = self.reopen()["user", self.file.name]
        self.assertNotEqual(item["id"], self.key)
        self.assertIsNone(item["targetId"])
        self.assertEqual(self.shell.icon.call_count, 3)
        self.assertEqual(self.shell.inspect_lnk.call_count, 3)

    def test_root_errors_and_duplicate_events(self):
        self.app.scan()
        self.app.assign(self.key, "work")
        self.user.rename(self.base / "offline")
        self.assertEqual(len(self.reopen()), 1)
        (self.base / "offline").rename(self.user)
        self.assertEqual(self.reopen()["user", self.file.name]["targetId"], "work")
        self.assertEqual(self.shell.icon.call_count, 2)
        token = self.user.stat()
        extra = self.user / "extra.lnk"
        extra.touch()
        os.utime(self.user, ns=(token.st_atime_ns, token.st_mtime_ns))
        event = SimpleNamespace(event_type="created", src_path=str(extra))
        self.app.invalidate_membership(event)
        self.assertEqual(len(self.app.scan()["items"]), 3)
        with patch.object(Path, "iterdir", side_effect=AssertionError):
            self.app.invalidate_membership(event)
            self.app.scan()
        self.assertEqual(self.shell.inspect_lnk.call_count, 3)
        extra.write_text("changed")
        self.reopen()
        self.assertEqual(self.shell.inspect_lnk.call_count, 4)

    def test_same_name_isolation_hardlinks_and_recovery(self):
        other = self.user / "alias.lnk"
        os.link(self.file, other)
        self.app.scan()
        self.app.assign(self.key, "work")
        renamed = self.file.rename(self.user / "moved.lnk")
        items = self.reopen()
        # Two live names share a file index. Never guess which one inherited the assignment.
        self.assertTrue(all(i["targetId"] is None for i in items.values()))
        self.assertEqual(len({i["id"] for i in items.values()}), 3)
        renamed.rename(self.file)
        self.assertEqual(self.reopen()["user", self.file.name]["targetId"], "work")

    def test_shell_failure_retries_and_target_disappearance(self):
        target = self.base / "target.txt"
        target.touch()
        self.shell.icon.side_effect = PermissionError
        self.shell.inspect_lnk.side_effect = OSError
        self.assertTrue(all(i["missing"] and not i["iconUrl"] for i in self.app.scan()["items"]))
        self.shell.icon.side_effect = lambda p: p.name
        self.shell.inspect_lnk.side_effect = lambda p: (str(target), False, False, True)
        self.assertTrue(all("missing" not in i for i in self.reopen().values()))
        target.unlink()
        self.assertTrue(all(i["missing"] for i in self.reopen().values()))
        self.assertEqual(self.shell.inspect_lnk.call_count, 4)
        self.assertEqual(self.shell.icon.call_count, 6)

    def test_dependencies_and_delayed_event(self):
        target = self.base / "target.txt"
        target.touch()
        icon = self.base / "source.ico"
        icon.touch()
        folder = self.user / "custom"
        folder.mkdir()
        ini = folder / "desktop.ini"
        ini.write_text("initial")
        shortcut(self.file, target, icon)
        link_info = self.file.stat()
        shell = self.shell
        shell.inspect_lnk.side_effect = WindowsShell().inspect_lnk
        version = ["first"]
        shell.icon.side_effect = lambda path: version[0]
        pending = Debounce()
        api = Api(self.app, lambda: True, lambda: pending.change(1), Event())

        def read(label, expected, parses=0):
            shell.icon.reset_mock()
            shell.inspect_lnk.reset_mock()
            rows = api.get_workspace()["data"]["items"]
            actual = [call.args[0] for call in shell.icon.call_args_list]
            print(label, "parsed", shell.inspect_lnk.call_count, "icons", len(actual))
            self.assertCountEqual(actual, expected)
            self.assertEqual(shell.inspect_lnk.call_count, parses)
            return next(i for i in rows if i["id"] == self.key)

        read("initial", [self.file, folder, self.public / self.file.name], 2)
        target.unlink()
        version[0] = None
        lost = read("target deleted", [self.file])
        self.assertTrue(lost["missing"])
        self.assertIsNone(lost["iconUrl"])
        version[0] = "restored"
        target.write_text("restored")
        restored = read("target restored", [self.file])
        self.assertNotIn("missing", restored)
        self.assertEqual(restored["iconUrl"], "restored")
        version[0] = "changed"
        icon.write_bytes(b"changed")
        self.assertEqual(read("icon source", [self.file])["iconUrl"], "changed")
        ini.write_text("updated desktop.ini")
        read("folder ini", [folder])
        self.assertEqual(link_info.st_mtime_ns, self.file.stat().st_mtime_ns)
        self.assertEqual(link_info.st_size, self.file.stat().st_size)
        shell.icon.reset_mock()
        self.assertTrue(api.assign_item(self.key, "work")["ok"])
        self.assertEqual(shell.icon.call_count, 0)
        self.assertEqual(shell.inspect_lnk.call_count, 0)
        self.assertTrue(pending.due(1.3))
        self.assertEqual(read("delayed unchanged", [])["targetId"], "work")
        self.assertTrue(api.assign_item(self.key, "media")["ok"])
        added = self.public / "new.lnk"
        shortcut(added, target)
        self.assertTrue(pending.due(1.3))
        self.assertEqual(read("delayed add", [added], 1)["targetId"], "media")
        read("repeated event", [])

    def test_external_import_reuses_inspection(self):
        external = self.base / "outside.lnk"
        external.touch()
        self.app.picker = lambda mode: [str(external)]
        self.app.scan()
        self.app.pick_external_items("work")
        self.assertEqual(self.reopen()["external", external.name]["targetId"], "work")
        self.assertEqual(self.shell.inspect_lnk.call_count, 3)
        self.assertEqual(self.shell.icon.call_count, 3)

    def test_failed_cache_write_and_legacy_migration(self):
        self.data.mkdir()
        (self.data / "assignments.json").write_text(json.dumps({self.key: "work"}))
        self.app.cache.file.parent.touch()
        self.app.scan()
        self.assertFalse(self.app.cache.file.exists())
        self.file.rename(self.user / "renamed.lnk")
        self.assertEqual(self.reopen()["user", "renamed.lnk"]["targetId"], "work")


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    if len(sys.argv) == 2:
        probe(directory)
    else:
        fixture = Mock()
        fixture.roots.return_value = roots(directory)
        fixture.icon.return_value = "fixture"
        iterdir = Path.iterdir

        def ordered(root):
            return iter(sorted(iterdir(root), reverse=sys.argv[2] == "reverse"))

        with patch.object(Path, "iterdir", ordered):
            print(json.dumps(Desktop(fixture, directory / "data").scan()["items"]))
