"""Isolated Windows scan regressions. No known-folder lookup or desktop control."""
import ctypes
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
from time import perf_counter
from threading import Event
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from backend.bridge import Api, Debounce
from backend.service import DEFAULT_TARGETS, Desktop, Failure, digest
from backend.windows import WindowsShell, com


def legacy_v2_workspace(*, assignments=None, pinned_items=None):
    assignments = dict(assignments or {})
    pinned_items = dict(pinned_items or {})
    return dict(
        schemaVersion=2,
        targets=[dict(t) for t in DEFAULT_TARGETS],
        assignments=assignments,
        pinnedItems=pinned_items,
        nextPinOrder=max(pinned_items.values(), default=-1) + 1,
        externalItems={},
    )


def scan_subprocess(base, order="forward"):
    output = subprocess.check_output(
        [sys.executable, "-B", "-m", "tests.test_scan_index", str(base), order],
        cwd=Path(__file__).resolve().parents[1],
        text=True,
    )
    return json.loads(output)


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

    def test_legacy_absent_path_reuse_three_process_matrix(self):
        for directory in (False, True):
            for mode in ("pinned_only", "assigned_only", "both"):
                with self.subTest(folder=directory, mode=mode):
                    with tempfile.TemporaryDirectory() as tmp:
                        base = Path(tmp)
                        user_root, public_root = roots(base).values()
                        user_root.mkdir()
                        public_root.mkdir()
                        (public_root / "keep.txt").touch()
                        data_dir = base / "data"
                        data_dir.mkdir()
                        target = user_root / ("legacy_dir" if directory else "legacy_file.txt")
                        legacy_key = digest("user", target)
                        assignments = {legacy_key: "work"} if mode in ("assigned_only", "both") else {}
                        pinned = {legacy_key: 0} if mode in ("pinned_only", "both") else {}
                        ws_file = data_dir / "workspace.json"
                        ws_file.write_text(
                            json.dumps(legacy_v2_workspace(assignments=assignments, pinned_items=pinned)),
                            encoding="utf-8",
                        )

                        # Process 1: complete scan confirms legacy path is absent and retains absent key.
                        p1_items = scan_subprocess(base)
                        self.assertFalse(any(i["id"] == legacy_key for i in p1_items))
                        saved_p1 = json.loads(ws_file.read_text(encoding="utf-8"))
                        self.assertIn(legacy_key, saved_p1["desktopBindings"])
                        self.assertIsNone(saved_p1["desktopBindings"][legacy_key])

                        # Process 2: newly created object at the same path gets independent unassigned/unpinned ID.
                        if directory:
                            target.mkdir()
                        else:
                            target.write_text("fresh", encoding="utf-8")
                        p2_by_path = {(i["source"], i["name"]): i for i in scan_subprocess(base)}
                        p2_item = p2_by_path["user", target.name]
                        self.assertNotEqual(p2_item["id"], legacy_key)
                        self.assertIsNone(p2_item["targetId"])
                        self.assertFalse(p2_item["pinned"])
                        self.assertNotIn("pinOrder", p2_item)
                        saved_p2 = json.loads(ws_file.read_text(encoding="utf-8"))
                        self.assertIsNone(saved_p2["desktopBindings"][legacy_key])

                        # Process 3: restart keeps the same independent identity and never regresses to legacy state.
                        p3_by_path = {(i["source"], i["name"]): i for i in scan_subprocess(base)}
                        p3_item = p3_by_path["user", target.name]
                        self.assertEqual(p3_item["id"], p2_item["id"])
                        self.assertNotEqual(p3_item["id"], legacy_key)
                        self.assertIsNone(p3_item["targetId"])
                        self.assertFalse(p3_item["pinned"])
                        self.assertNotIn("pinOrder", p3_item)
                        saved_p3 = json.loads(ws_file.read_text(encoding="utf-8"))
                        self.assertIsNone(saved_p3["desktopBindings"][legacy_key])

    def test_legacy_present_first_scan_compatibility_and_later_replace(self):
        for directory in (False, True):
            for mode in ("pinned_only", "assigned_only", "both"):
                with self.subTest(folder=directory, mode=mode):
                    with tempfile.TemporaryDirectory() as tmp:
                        base = Path(tmp)
                        user_root, public_root = roots(base).values()
                        user_root.mkdir()
                        public_root.mkdir()
                        data_dir = base / "data"
                        data_dir.mkdir()
                        target = user_root / ("compat_dir" if directory else "compat_file.txt")
                        if directory:
                            target.mkdir()
                        else:
                            target.write_text("legacy", encoding="utf-8")
                        legacy_key = digest("user", target)
                        assignments = {legacy_key: "work"} if mode in ("assigned_only", "both") else {}
                        pinned = {legacy_key: 0} if mode in ("pinned_only", "both") else {}
                        ws_file = data_dir / "workspace.json"
                        ws_file.write_text(
                            json.dumps(legacy_v2_workspace(assignments=assignments, pinned_items=pinned)),
                            encoding="utf-8",
                        )

                        # Process 1: legacy item exists -> keeps legacy ID, assignment/pin, and binds physical identity.
                        p1_item = {(i["source"], i["name"]): i for i in scan_subprocess(base)}["user", target.name]
                        self.assertEqual(p1_item["id"], legacy_key)
                        self.assertEqual(p1_item["targetId"], "work" if mode in ("assigned_only", "both") else None)
                        self.assertEqual(p1_item["pinned"], mode in ("pinned_only", "both"))
                        saved_p1 = json.loads(ws_file.read_text(encoding="utf-8"))
                        self.assertIsInstance(saved_p1["desktopBindings"][legacy_key], list)
                        self.assertEqual(len(saved_p1["desktopBindings"][legacy_key]), 6)

                        # Process 2: unchanged restart preserves legacy ID and state.
                        p2_item = {(i["source"], i["name"]): i for i in scan_subprocess(base)}["user", target.name]
                        self.assertEqual(p2_item, p1_item)

                        # Process 3: replacing with a new object at the same path isolates the new object.
                        if directory:
                            target.rmdir()
                            target.mkdir()
                        else:
                            target.unlink()
                            target.write_text("replaced", encoding="utf-8")
                        p3_item = {(i["source"], i["name"]): i for i in scan_subprocess(base)}["user", target.name]
                        self.assertNotEqual(p3_item["id"], legacy_key)
                        self.assertIsNone(p3_item["targetId"])
                        self.assertFalse(p3_item["pinned"])
                        self.assertNotIn("pinOrder", p3_item)

    def test_legacy_absent_cache_missing_corrupt_and_unwritable_recovery(self):
        # Subcases A/B/C: missing or corrupt scan index across processes never causes legacy path reuse.
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            user_root, public_root = roots(base).values()
            user_root.mkdir()
            public_root.mkdir()
            data_dir = base / "data"
            data_dir.mkdir()
            target = user_root / "recover.txt"
            legacy_key = digest("user", target)
            ws_file = data_dir / "workspace.json"
            ws_file.write_text(
                json.dumps(legacy_v2_workspace(assignments={legacy_key: "work"}, pinned_items={legacy_key: 0})),
                encoding="utf-8",
            )
            cache_file = data_dir / "cache" / "desktop-v1.json"

            scan_subprocess(base)
            self.assertTrue(cache_file.is_file())
            self.assertIsNone(json.loads(ws_file.read_text(encoding="utf-8"))["desktopBindings"][legacy_key])

            # Delete cache before Process 2 creates the new file at the same path.
            cache_file.unlink()
            target.write_text("brand new", encoding="utf-8")
            p2 = {(i["source"], i["name"]): i for i in scan_subprocess(base)}["user", target.name]
            self.assertNotEqual(p2["id"], legacy_key)
            self.assertIsNone(p2["targetId"])
            self.assertFalse(p2["pinned"])
            self.assertTrue(cache_file.is_file())

            # Corrupt cache before Process 3.
            cache_file.write_bytes(b"{corrupt-json")
            p3 = {(i["source"], i["name"]): i for i in scan_subprocess(base)}["user", target.name]
            self.assertEqual(p3["id"], p2["id"])
            self.assertIsNone(p3["targetId"])
            self.assertFalse(p3["pinned"])
            self.assertTrue(cache_file.is_file())

            # Delete cache again before Process 4.
            cache_file.unlink()
            p4 = {(i["source"], i["name"]): i for i in scan_subprocess(base)}["user", target.name]
            self.assertEqual(p4["id"], p2["id"])
            self.assertIsNone(p4["targetId"])
            self.assertFalse(p4["pinned"])

        # Subcase D: unwritable cache directory still persists confirmed-absent key in workspace.json.
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            user_root, public_root = roots(base).values()
            user_root.mkdir()
            public_root.mkdir()
            data_dir = base / "data"
            data_dir.mkdir()
            (data_dir / "cache").write_text("not a directory", encoding="utf-8")
            target = user_root / "nocache.txt"
            legacy_key = digest("user", target)
            ws_file = data_dir / "workspace.json"
            ws_file.write_text(
                json.dumps(legacy_v2_workspace(assignments={legacy_key: "work"}, pinned_items={legacy_key: 0})),
                encoding="utf-8",
            )
            scan_subprocess(base)
            self.assertIsNone(json.loads(ws_file.read_text(encoding="utf-8"))["desktopBindings"][legacy_key])
            target.write_text("new", encoding="utf-8")
            p2 = {(i["source"], i["name"]): i for i in scan_subprocess(base)}["user", target.name]
            p3 = {(i["source"], i["name"]): i for i in scan_subprocess(base)}["user", target.name]
            self.assertNotEqual(p2["id"], legacy_key)
            self.assertEqual(p3["id"], p2["id"])
            self.assertIsNone(p3["targetId"])
            self.assertFalse(p3["pinned"])

        # Subcase E: corrupt desktopBindings values in workspace.json fail closed with IO_ERROR and preserve file.
        ws_file = self.data / "workspace.json"
        self.data.mkdir(exist_ok=True)
        for bad_bindings in (
            {self.key: True},
            {self.key: 123},
            {self.key: []},
            {"not-a-valid-hex-id": None},
        ):
            payload = legacy_v2_workspace(assignments={self.key: "work"})
            payload["desktopBindings"] = bad_bindings
            raw = json.dumps(payload).encode("utf-8")
            ws_file.write_bytes(raw)
            with self.assertRaisesRegex(Failure, "IO_ERROR"):
                Desktop(self.shell, self.data).scan()
            self.assertEqual(ws_file.read_bytes(), raw)

        # Subcase F: transient workspace save failure and M1 assignments.json absent-path migration recover cleanly.
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            user_root, public_root = roots(base).values()
            user_root.mkdir()
            public_root.mkdir()
            data_dir = base / "data"
            data_dir.mkdir()
            target = user_root / "m1_absent.txt"
            legacy_key = digest("user", target)
            (data_dir / "assignments.json").write_text(json.dumps({legacy_key: "work"}), encoding="utf-8")
            shell = Mock()
            shell.roots.return_value = roots(base)
            shell.icon.return_value = "fixture"
            with patch("os.replace", side_effect=PermissionError("locked")):
                with self.assertRaises(PermissionError):
                    Desktop(shell, data_dir).scan()
            self.assertFalse((data_dir / "workspace.json").exists())
            Desktop(shell, data_dir).scan()
            ws = json.loads((data_dir / "workspace.json").read_text(encoding="utf-8"))
            self.assertIsNone(ws["desktopBindings"][legacy_key])
            target.write_text("new after m1 migration", encoding="utf-8")
            p2 = {(i["source"], i["name"]): i for i in scan_subprocess(base)}["user", target.name]
            p3 = {(i["source"], i["name"]): i for i in scan_subprocess(base)}["user", target.name]
            self.assertNotEqual(p2["id"], legacy_key)
            self.assertEqual(p3["id"], p2["id"])
            self.assertIsNone(p3["targetId"])
            self.assertFalse(p3["pinned"])

    def test_incomplete_scan_never_marks_legacy_key_absent_and_recovers(self):
        def setup_case(base, *, on_public=False, create_file=True):
            user_root, public_root = roots(base).values()
            user_root.mkdir()
            public_root.mkdir()
            (user_root / "other_user.txt").touch()
            (public_root / "other_public.txt").touch()
            source = "public" if on_public else "user"
            target = (public_root if on_public else user_root) / "legacy.txt"
            if create_file:
                target.write_text("original", encoding="utf-8")
            key = digest(source, target)
            data_dir = base / "data"
            data_dir.mkdir()
            ws_file = data_dir / "workspace.json"
            ws_file.write_text(
                json.dumps(legacy_v2_workspace(assignments={key: "work"}, pinned_items={key: 0})),
                encoding="utf-8",
            )
            shell = Mock()
            shell.roots.return_value = roots(base)
            shell.icon.return_value = "fixture"
            return user_root, public_root, target, key, data_dir, ws_file, shell

        # 1. Single root unreachable (missing directory).
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            user_root, _, target, key, data_dir, ws_file, shell = setup_case(base)
            offline = base / "user_offline"
            user_root.rename(offline)
            app = Desktop(shell, data_dir)
            app.scan()
            self.assertNotIn(key, json.loads(ws_file.read_text(encoding="utf-8")).get("desktopBindings", {}))
            offline.rename(user_root)
            recovered = {(i["source"], i["name"]): i for i in Desktop(shell, data_dir).scan()["items"]}["user", target.name]
            self.assertEqual(recovered["id"], key)
            self.assertEqual(recovered["targetId"], "work")
            self.assertTrue(recovered["pinned"])

        # 2. Single root access denied (PermissionError on iterdir).
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            _, public_root, target, key, data_dir, ws_file, shell = setup_case(base, on_public=True)
            real_iterdir = Path.iterdir

            def deny_public(path):
                if path == public_root:
                    raise PermissionError("access denied")
                return real_iterdir(path)

            app = Desktop(shell, data_dir)
            with patch.object(Path, "iterdir", deny_public):
                app.scan()
            self.assertNotIn(key, json.loads(ws_file.read_text(encoding="utf-8")).get("desktopBindings", {}))
            recovered = {(i["source"], i["name"]): i for i in app.scan()["items"]}["public", target.name]
            self.assertEqual(recovered["id"], key)
            self.assertEqual(recovered["targetId"], "work")
            self.assertTrue(recovered["pinned"])

        # 3. Enumeration interrupted midway (yields first entry then raises OSError).
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            user_root, _, target, key, data_dir, ws_file, shell = setup_case(base)
            real_iterdir = Path.iterdir

            def interrupted_iterdir(path):
                if path == user_root:
                    yield user_root / "other_user.txt"
                    raise OSError("enumeration interrupted")
                yield from real_iterdir(path)

            app = Desktop(shell, data_dir)
            with patch.object(Path, "iterdir", interrupted_iterdir):
                app.scan()
            self.assertNotIn(key, json.loads(ws_file.read_text(encoding="utf-8")).get("desktopBindings", {}))
            recovered = {(i["source"], i["name"]): i for i in app.scan()["items"]}["user", target.name]
            self.assertEqual(recovered["id"], key)
            self.assertEqual(recovered["targetId"], "work")
            self.assertTrue(recovered["pinned"])

        # 4. Entry access failure (PermissionError on lstat).
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            _, _, target, key, data_dir, ws_file, shell = setup_case(base)
            real_lstat = Path.lstat

            def deny_entry(path):
                if path == target:
                    raise PermissionError("entry locked")
                return real_lstat(path)

            app = Desktop(shell, data_dir)
            with patch.object(Path, "lstat", deny_entry):
                app.scan()
            self.assertNotIn(key, json.loads(ws_file.read_text(encoding="utf-8")).get("desktopBindings", {}))
            recovered = {(i["source"], i["name"]): i for i in app.scan()["items"]}["user", target.name]
            self.assertEqual(recovered["id"], key)
            self.assertEqual(recovered["targetId"], "work")
            self.assertTrue(recovered["pinned"])

        # 5. Incomplete root set (shell.roots omits public root).
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            user_root, public_root, target, key, data_dir, ws_file, shell = setup_case(base, on_public=True)
            shell.roots.return_value = {"user": user_root}
            app = Desktop(shell, data_dir)
            app.scan()
            self.assertNotIn(key, json.loads(ws_file.read_text(encoding="utf-8")).get("desktopBindings", {}))
            shell.roots.return_value = {"user": user_root, "public": public_root}
            recovered = {(i["source"], i["name"]): i for i in app.scan()["items"]}["public", target.name]
            self.assertEqual(recovered["id"], key)
            self.assertEqual(recovered["targetId"], "work")
            self.assertTrue(recovered["pinned"])

        # 6. Both roots unreachable raises, then clean complete scan confirms true absence and blocks later reuse.
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            user_root, public_root, target, key, data_dir, ws_file, shell = setup_case(base, create_file=False)
            off_u, off_p = base / "off_u", base / "off_p"
            user_root.rename(off_u)
            public_root.rename(off_p)
            with self.assertRaises(FileNotFoundError):
                Desktop(shell, data_dir).scan()
            self.assertNotIn(key, json.loads(ws_file.read_text(encoding="utf-8")).get("desktopBindings", {}))
            off_u.rename(user_root)
            off_p.rename(public_root)
            Desktop(shell, data_dir).scan()
            self.assertIsNone(json.loads(ws_file.read_text(encoding="utf-8"))["desktopBindings"][key])
            target.write_text("recreated", encoding="utf-8")
            recreated = {(i["source"], i["name"]): i for i in Desktop(shell, data_dir).scan()["items"]}["user", target.name]
            self.assertNotEqual(recreated["id"], key)
            self.assertIsNone(recreated["targetId"])
            self.assertFalse(recreated["pinned"])

        # 7. Standard hidden+system desktop.ini entries must NOT block a complete scan from confirming absence.
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            user_root, public_root, target, key, data_dir, ws_file, shell = setup_case(base, create_file=False)
            inis = [user_root / "desktop.ini", public_root / "desktop.ini"]
            for ini in inis:
                ini.write_text("[.ShellClassInfo]\n", encoding="utf-8")
                ctypes.windll.kernel32.SetFileAttributesW(
                    str(ini), stat.FILE_ATTRIBUTE_HIDDEN | stat.FILE_ATTRIBUTE_SYSTEM
                )
            try:
                Desktop(shell, data_dir).scan()
                self.assertIsNone(json.loads(ws_file.read_text(encoding="utf-8"))["desktopBindings"][key])
                target.write_text("recreated", encoding="utf-8")
                recreated = {(i["source"], i["name"]): i for i in Desktop(shell, data_dir).scan()["items"]}["user", target.name]
                self.assertNotEqual(recreated["id"], key)
                self.assertIsNone(recreated["targetId"])
                self.assertFalse(recreated["pinned"])
            finally:
                for ini in inis:
                    ctypes.windll.kernel32.SetFileAttributesW(str(ini), stat.FILE_ATTRIBUTE_NORMAL)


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
