"""Offline unit and integration tests for Universe Box M2 backend."""
import json
import math
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from threading import Event
from types import SimpleNamespace
from unittest.mock import Mock, patch

from backend.__main__ import make_picker
from backend.bridge import Api
from backend.service import (
    Desktop,
    Failure,
    MAX_TARGETS,
    PendingDropStore,
    _check_no_cycle,
    digest,
)
from backend.tray import TrayController
from backend.windows import LNK_MAGIC, WindowsShell, check_aumid, inspect_lnk


class _FakeShell:
    def __init__(self, user_dir, public_dir):
        self._roots = {"user": user_dir, "public": public_dir}
        self.opened = []
        self.check_hook = None
        self.open_hook = None
        self.lnk_map = {}
        self.inspect_calls = 0

    def roots(self):
        return dict(self._roots)

    def icon(self, path):
        return f"data:image/png;base64,{path.name}"

    def inspect_lnk(self, path):
        self.inspect_calls += 1
        if path in self.lnk_map:
            return self.lnk_map[path]
        return inspect_lnk(path)

    def check(self, path):
        if self.check_hook:
            self.check_hook(path)

    def open(self, path):
        if self.open_hook:
            self.open_hook(path)
        self.opened.append(path)


class M2BackendTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="ubox-m2-")
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.user_dir = self.base / "user"
        self.public_dir = self.base / "public"
        self.external_dir = self.base / "external"
        self.data_dir = self.base / "appdata"
        for d in (self.user_dir, self.public_dir, self.external_dir, self.data_dir):
            d.mkdir(parents=True)
        self.a_file = self.user_dir / "Alpha.txt"
        self.b_file = self.user_dir / "Beta.txt"
        self.a_file.write_text("alpha", encoding="utf-8")
        self.b_file.write_text("beta", encoding="utf-8")
        self.a_id = digest("user", self.a_file)
        self.b_id = digest("user", self.b_file)

        self.shell = _FakeShell(self.user_dir, self.public_dir)
        self.picker_mock = Mock(return_value=None)
        self.now = [100.0]
        self.drop_store = PendingDropStore(ttl=3.0, clock=lambda: self.now[0])
        self.desktop = Desktop(
            self.shell,
            self.data_dir,
            picker=self.picker_mock,
            drop_store=self.drop_store,
        )
        self.trusted = True
        self.changes = 0
        self.sync = Event()
        self.api = Api(self.desktop, lambda: self.trusted, self._changed, self.sync)

    def _changed(self):
        self.changes += 1

    def _assert_err(self, res, code):
        self.assertFalse(res["ok"])
        self.assertEqual(res["error"]["code"], code)
        msg = res["error"]["message"]
        self.assertIsInstance(msg, str)
        self.assertTrue(len(msg) > 0)
        for forbidden in ("\\", ":/", "Traceback", str(self.base)):
            self.assertNotIn(forbidden, msg)

    # ------------------------------------------------------------------
    # 1. workspace.json atomic persistence & assignments.json migration
    # ------------------------------------------------------------------

    def test_legacy_assignments_migration_preserves_backup(self):
        legacy_path = self.data_dir / "assignments.json"
        legacy_payload = json.dumps({self.a_id: "work", self.b_id: "media"}).encode("utf-8")
        legacy_path.write_bytes(legacy_payload)

        res = self.api.get_workspace()
        self.assertTrue(res["ok"])
        ws = res["data"]
        self.assertEqual(ws["schemaVersion"], 2)
        by_id = {i["id"]: i for i in ws["items"]}
        self.assertEqual(by_id[self.a_id]["targetId"], "work")
        self.assertEqual(by_id[self.b_id]["targetId"], "media")

        # workspace.json created, legacy assignments.json preserved byte-for-byte
        ws_file = self.data_dir / "workspace.json"
        self.assertTrue(ws_file.is_file())
        self.assertEqual(legacy_path.read_bytes(), legacy_payload)

        # Further writes update workspace.json only, never touching legacy backup
        res2 = self.api.assign_item(self.a_id, "tools")
        self.assertTrue(res2["ok"])
        self.assertEqual(legacy_path.read_bytes(), legacy_payload)

        fresh = Desktop(self.shell, self.data_dir)
        fresh_items = {i["id"]: i for i in fresh.scan()["items"]}
        self.assertEqual(fresh_items[self.a_id]["targetId"], "tools")
        self.assertEqual(fresh_items[self.b_id]["targetId"], "media")

    def test_corrupt_legacy_and_corrupt_workspace_preserved(self):
        legacy_path = self.data_dir / "assignments.json"
        bad_bytes = b"{not-valid-json"
        legacy_path.write_bytes(bad_bytes)
        self._assert_err(self.api.get_workspace(), "IO_ERROR")
        self.assertEqual(legacy_path.read_bytes(), bad_bytes)
        self.assertFalse((self.data_dir / "workspace.json").exists())
        legacy_path.unlink()

        # Corrupt workspace.json with cycle / invalid parentId / bad schema
        ws_file = self.data_dir / "workspace.json"
        for bad_obj in (
            {"schemaVersion": 99, "targets": []},
            {
                "schemaVersion": 2,
                "targets": [
                    {"id": "main", "name": "主星球", "role": "main", "parentId": "main", "order": 0, "pinned": False}
                ],
            },
            {
                "schemaVersion": 2,
                "targets": [
                    {"id": "main", "name": "主星球", "role": "main", "parentId": None, "order": 0, "pinned": False},
                    {"id": "s1", "name": "S1", "role": "satellite", "parentId": "s2", "order": 0, "pinned": False},
                    {"id": "s2", "name": "S2", "role": "satellite", "parentId": "s1", "order": 1, "pinned": False},
                ],
            },
        ):
            raw = json.dumps(bad_obj).encode("utf-8")
            ws_file.write_bytes(raw)
            self._assert_err(self.api.get_workspace(), "IO_ERROR")
            self.assertEqual(ws_file.read_bytes(), raw)

    def test_corrupt_workspace_target_fields_return_io_error_while_api_returns_invalid_argument(self):
        ws_file = self.data_dir / "workspace.json"
        base_main = {"id": "main", "name": "主星球", "role": "main", "parentId": None, "order": 0, "pinned": False}
        corrupt_cases = (
            {**base_main, "name": "   "},
            {**base_main, "name": "a" * 25},
            {**base_main, "name": "bad\nname"},
            {**base_main, "name": 123},
            {**base_main, "planetTheme": "bad theme!"},
            {**base_main, "planetTheme": ""},
            {**base_main, "planetTheme": 42},
            {**base_main, "orbitIndex": -1},
            {**base_main, "orbitIndex": 16},
            {**base_main, "orbitIndex": True},
            {**base_main, "orbitRadius": 0.1},
            {**base_main, "orbitRadius": 5.0},
            {**base_main, "orbitSpeed": 0.1},
            {**base_main, "orbitSpeed": 9.9},
        )
        for bad_target in corrupt_cases:
            raw = json.dumps({"schemaVersion": 2, "targets": [bad_target]}).encode("utf-8")
            ws_file.write_bytes(raw)
            self._assert_err(self.api.get_workspace(), "IO_ERROR")
            self.assertEqual(ws_file.read_bytes(), raw)

        # Corrupt legacy assignments.json (invalid target value) also returns IO_ERROR and preserves file
        ws_file.unlink()
        legacy_path = self.data_dir / "assignments.json"
        bad_legacy = json.dumps({self.a_id: "nonexistent_target"}).encode("utf-8")
        legacy_path.write_bytes(bad_legacy)
        self._assert_err(self.api.get_workspace(), "IO_ERROR")
        self.assertEqual(legacy_path.read_bytes(), bad_legacy)
        self.assertFalse(ws_file.exists())
        legacy_path.unlink()

        # Normal API calls with invalid target.name or planetTheme still return INVALID_ARGUMENT
        self.assertTrue(self.api.get_workspace()["ok"])
        for bad_name in ("   ", "a" * 25, "bad\nname"):
            self._assert_err(self.api.create_target(bad_name, "satellite", "main"), "INVALID_ARGUMENT")
            self._assert_err(self.api.update_target("work", {"name": bad_name}), "INVALID_ARGUMENT")
        for bad_theme in ("bad theme!", "", 42):
            self._assert_err(self.api.update_target("work", {"planetTheme": bad_theme}), "INVALID_ARGUMENT")

    def test_atomic_save_cleans_temp_file_on_permanent_failure(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        with patch("os.replace", side_effect=PermissionError("locked")):
            self._assert_err(self.api.assign_item(self.a_id, "work"), "ACCESS_DENIED")
        leftovers = [p.name for p in self.data_dir.iterdir() if p.suffix == ".tmp"]
        self.assertEqual(leftovers, [])

    # ------------------------------------------------------------------
    # 2. Target tree CRUD, cycle/parent guards, reorder, and persistence
    # ------------------------------------------------------------------

    def test_target_tree_crud_and_orbit_customization(self):
        # Pre-scan writes blocked with NOT_READY
        self._assert_err(self.api.create_target("新主星", "main"), "NOT_READY")
        self.assertTrue(self.api.get_workspace()["ok"])

        # Create second main planet
        r_main2 = self.api.create_target("  副主星  ", "main", None)
        self.assertTrue(r_main2["ok"])
        main2 = next(t for t in r_main2["data"]["targets"] if t["name"] == "副主星")
        self.assertEqual(main2["role"], "main")
        self.assertIsNone(main2["parentId"])

        # Create satellite under main2
        r_sat = self.api.create_target("项目星", "satellite", main2["id"])
        self.assertTrue(r_sat["ok"])
        sat = next(t for t in r_sat["data"]["targets"] if t["name"] == "项目星")
        self.assertEqual(sat["role"], "satellite")
        self.assertEqual(sat["parentId"], main2["id"])

        # Update orbitIndex, orbitRadius, orbitSpeed, planetTheme & re-parent to main
        r_upd = self.api.update_target(
            sat["id"],
            {
                "name": "研发星",
                "parentId": "main",
                "orbitIndex": 2,
                "orbitRadius": 1.35,
                "orbitSpeed": 1.75,
                "planetTheme": "ringed",
            },
        )
        self.assertTrue(r_upd["ok"])
        updated = next(t for t in r_upd["data"]["targets"] if t["id"] == sat["id"])
        self.assertEqual(updated["name"], "研发星")
        self.assertEqual(updated["parentId"], "main")
        self.assertEqual(updated["orbitIndex"], 2)
        self.assertEqual(updated["orbitRadius"], 1.35)
        self.assertEqual(updated["orbitSpeed"], 1.75)
        self.assertEqual(updated["planetTheme"], "ringed")

        # Persists across reload
        fresh = Desktop(self.shell, self.data_dir)
        reloaded = next(t for t in fresh.scan()["targets"] if t["id"] == sat["id"])
        self.assertEqual(reloaded["orbitIndex"], 2)
        self.assertEqual(reloaded["orbitRadius"], 1.35)
        self.assertEqual(reloaded["orbitSpeed"], 1.75)
        self.assertEqual(reloaded["planetTheme"], "ringed")

        # Clearing optional fields with None removes them
        r_clr = self.api.update_target(
            sat["id"], {"orbitIndex": None, "orbitRadius": None, "orbitSpeed": None, "planetTheme": None}
        )
        self.assertTrue(r_clr["ok"])
        cleared = next(t for t in r_clr["data"]["targets"] if t["id"] == sat["id"])
        for opt in ("orbitIndex", "orbitRadius", "orbitSpeed", "planetTheme"):
            self.assertNotIn(opt, cleared)

    def test_update_target_forbids_self_ref_cycle_and_non_main_parent(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        # Self-reference
        self._assert_err(self.api.update_target("work", {"parentId": "work"}), "INVALID_ARGUMENT")
        # Pointing satellite to another satellite (non-main)
        self._assert_err(self.api.update_target("work", {"parentId": "tools"}), "INVALID_ARGUMENT")
        # Satellite setting parentId to None
        self._assert_err(self.api.update_target("work", {"parentId": None}), "INVALID_ARGUMENT")
        # Main setting non-null parentId
        self._assert_err(self.api.update_target("main", {"parentId": "work"}), "INVALID_ARGUMENT")
        # Nonexistent parent
        self._assert_err(self.api.update_target("work", {"parentId": "ghost"}), "TARGET_NOT_FOUND")
        # Unknown patch key, empty patch, invalid ranges, NaN/Inf/bool
        for bad_patch in (
            {},
            {"unknown": 1},
            {"name": "   "},
            {"name": "a" * 25},
            {"name": "bad\nname"},
            {"order": -1},
            {"order": True},
            {"orbitIndex": -1},
            {"orbitIndex": 16},
            {"orbitIndex": True},
            {"orbitRadius": 0.49},
            {"orbitRadius": 2.01},
            {"orbitRadius": math.nan},
            {"orbitRadius": math.inf},
            {"orbitRadius": True},
            {"orbitSpeed": 0.24},
            {"orbitSpeed": 4.01},
            {"planetTheme": "bad theme!"},
            {"planetTheme": ""},
        ):
            self._assert_err(self.api.update_target("work", bad_patch), "INVALID_ARGUMENT")

        # Direct cycle guard check on multi-hop synthetic graph
        graph = {
            "a": {"id": "a", "parentId": "b"},
            "b": {"id": "b", "parentId": "c"},
            "c": {"id": "c", "parentId": None},
        }
        with self.assertRaisesRegex(Failure, "INVALID_ARGUMENT"):
            _check_no_cycle(graph, "c", "a")

    def test_delete_target_protects_last_main_and_reparents_children(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        # Cannot delete last main
        self._assert_err(self.api.delete_target("main", None), "TARGET_PROTECTED")

        # Create main2 and a satellite under main2, assign item to main2
        main2 = next(
            t for t in self.api.create_target("主星二号", "main")["data"]["targets"] if t["name"] == "主星二号"
        )
        sat2 = next(
            t
            for t in self.api.create_target("二号卫星", "satellite", main2["id"])["data"]["targets"]
            if t["name"] == "二号卫星"
        )
        self.assertTrue(self.api.assign_item(self.a_id, main2["id"])["ok"])
        self.assertTrue(self.api.assign_item(self.b_id, sat2["id"])["ok"])

        # Cannot reassign to self or nonexistent
        self._assert_err(self.api.delete_target(main2["id"], main2["id"]), "INVALID_ARGUMENT")
        self._assert_err(self.api.delete_target(main2["id"], "nope"), "TARGET_NOT_FOUND")

        # Deleting main2 reassigns its items to 'work' and re-parents sat2 to remaining main
        res = self.api.delete_target(main2["id"], "work")
        self.assertTrue(res["ok"])
        targets_by_id = {t["id"]: t for t in res["data"]["targets"]}
        self.assertNotIn(main2["id"], targets_by_id)
        self.assertEqual(targets_by_id[sat2["id"]]["parentId"], "main")
        items_by_id = {i["id"]: i for i in res["data"]["items"]}
        self.assertEqual(items_by_id[self.a_id]["targetId"], "work")
        self.assertEqual(items_by_id[self.b_id]["targetId"], sat2["id"])

        # Deleting sat2 with reassignTo=None unassigns b_id
        res2 = self.api.delete_target(sat2["id"], None)
        self.assertTrue(res2["ok"])
        items_by_id2 = {i["id"]: i for i in res2["data"]["items"]}
        self.assertIsNone(items_by_id2[self.b_id]["targetId"])

    def test_reorder_targets_same_parent_only(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        main2 = next(
            t for t in self.api.create_target("主星B", "main")["data"]["targets"] if t["name"] == "主星B"
        )
        sat_b = next(
            t
            for t in self.api.create_target("B卫星", "satellite", main2["id"])["data"]["targets"]
            if t["name"] == "B卫星"
        )

        # Cross-parent reorder rejected
        self._assert_err(self.api.reorder_targets(["work", sat_b["id"]]), "INVALID_ARGUMENT")
        # Mixing main and satellite rejected
        self._assert_err(self.api.reorder_targets(["main", "work"]), "INVALID_ARGUMENT")
        # Empty / duplicates / unknown rejected
        self._assert_err(self.api.reorder_targets([]), "INVALID_ARGUMENT")
        self._assert_err(self.api.reorder_targets(["work", "work"]), "INVALID_ARGUMENT")
        self._assert_err(self.api.reorder_targets(["work", "missing"]), "TARGET_NOT_FOUND")

        # Same-parent reorder (partial list puts listed first, remaining preserve relative order)
        res = self.api.reorder_targets(["files", "media"])
        self.assertTrue(res["ok"])
        main_sats = [t["id"] for t in res["data"]["targets"] if t["parentId"] == "main"]
        self.assertEqual(main_sats, ["files", "media", "work", "tools"])

        # Reorder mains (parentId == None)
        res_m = self.api.reorder_targets([main2["id"], "main"])
        self.assertTrue(res_m["ok"])
        mains = [t["id"] for t in res_m["data"]["targets"] if t["role"] == "main"]
        self.assertEqual(mains, [main2["id"], "main"])

    def test_target_limit_exceeded(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        # Default has 5 targets; create until MAX_TARGETS
        for idx in range(MAX_TARGETS - 5):
            r = self.api.create_target(f"星{idx}", "satellite", "main")
            self.assertTrue(r["ok"])
        self._assert_err(self.api.create_target("超限星", "satellite", "main"), "TARGET_LIMIT_EXCEEDED")

    # ------------------------------------------------------------------
    # 3. Pinning and stable sorting
    # ------------------------------------------------------------------

    def test_pinning_items_and_targets_stable_sort(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        # Pin Beta first, then Alpha -> Beta (pinOrder 0) precedes Alpha (pinOrder 1)
        r1 = self.api.set_pinned("item", self.b_id, True)
        self.assertTrue(r1["ok"])
        r2 = self.api.set_pinned("item", self.a_id, True)
        self.assertTrue(r2["ok"])
        names = [i["name"] for i in r2["data"]["items"]]
        self.assertEqual(names, ["Beta.txt", "Alpha.txt"])
        self.assertEqual([i["pinOrder"] for i in r2["data"]["items"]], [0, 1])

        # Idempotent re-pin does not shift pinOrder
        r3 = self.api.set_pinned("item", self.b_id, True)
        self.assertEqual([i["pinOrder"] for i in r3["data"]["items"]], [0, 1])

        # Unpin Beta -> Alpha stays pinned first, Beta unpinned second
        r4 = self.api.set_pinned("item", self.b_id, False)
        self.assertEqual([i["name"] for i in r4["data"]["items"]], ["Alpha.txt", "Beta.txt"])
        self.assertTrue(r4["data"]["items"][0]["pinned"])
        self.assertFalse(r4["data"]["items"][1]["pinned"])
        self.assertNotIn("pinOrder", r4["data"]["items"][1])

        # Pin satellite target 'files' -> moves ahead of 'work' within 'main'
        rt = self.api.set_pinned("target", "files", True)
        self.assertTrue(rt["ok"])
        sats = [t["id"] for t in rt["data"]["targets"] if t["parentId"] == "main"]
        self.assertEqual(sats[0], "files")

    # ------------------------------------------------------------------
    # 4. External items picker, security boundaries, and missing:true
    # ------------------------------------------------------------------

    def test_external_items_pick_launch_missing_and_remove_without_touching_source(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        ext_file = self.external_dir / "Spec.pdf"
        ext_file.write_bytes(b"pdf-content")
        ext_folder = self.external_dir / "Docs"
        ext_folder.mkdir()

        # Cancel dialog -> idempotent no-op
        self.picker_mock.return_value = None
        r_cancel = self.api.pick_external_items("work", "file")
        self.assertTrue(r_cancel["ok"])
        self.assertFalse(any(i["source"] == "external" for i in r_cancel["data"]["items"]))

        # Pick file & assign to 'work'
        self.picker_mock.return_value = [str(ext_file)]
        r_pick = self.api.pick_external_items("work", "file")
        self.assertTrue(r_pick["ok"])
        ext_id = digest("external", ext_file)
        ext_item = next(i for i in r_pick["data"]["items"] if i["id"] == ext_id)
        self.assertEqual(ext_item["source"], "external")
        self.assertEqual(ext_item["kind"], "file")
        self.assertEqual(ext_item["targetId"], "work")
        self.assertIs(ext_item["missing"], False)

        # Duplicate pick -> DUPLICATE_ITEM
        self._assert_err(self.api.pick_external_items("work", "file"), "DUPLICATE_ITEM")

        # Pick folder via mode="folder"
        self.picker_mock.return_value = [str(ext_folder)]
        r_folder = self.api.pick_external_items(None, "folder")
        self.assertTrue(r_folder["ok"])
        folder_id = digest("external", ext_folder)
        folder_item = next(i for i in r_folder["data"]["items"] if i["id"] == folder_id)
        self.assertEqual(folder_item["kind"], "folder")
        self.assertIsNone(folder_item["targetId"])

        # Launch live external file works
        self.assertTrue(self.api.launch_item(ext_id)["ok"])
        self.assertEqual(self.shell.opened[-1], ext_file)

        # Missing external file: retained with missing=True, iconUrl=None; launch blocked; assign/pin/remove allowed
        ext_file.unlink()
        ws_missing = self.api.get_workspace()
        self.assertTrue(ws_missing["ok"])
        m_item = next(i for i in ws_missing["data"]["items"] if i["id"] == ext_id)
        self.assertIs(m_item["missing"], True)
        self.assertIsNone(m_item["iconUrl"])
        self.assertEqual(m_item["targetId"], "work")
        self._assert_err(self.api.launch_item(ext_id), "ITEM_NOT_FOUND")
        self.assertTrue(self.api.assign_item(ext_id, "tools")["ok"])
        self.assertTrue(self.api.set_pinned("item", ext_id, True)["ok"])

        # Remove external folder -> source folder on disk completely untouched
        before = ext_folder.lstat()
        r_rem = self.api.remove_external_item(folder_id)
        self.assertTrue(r_rem["ok"])
        self.assertFalse(any(i["id"] == folder_id for i in r_rem["data"]["items"]))
        self.assertTrue(ext_folder.is_dir())
        self.assertEqual(ext_folder.lstat().st_ino, before.st_ino)

        # Removing desktop item via remove_external_item fails
        self._assert_err(self.api.remove_external_item(self.a_id), "ITEM_NOT_FOUND")

    def test_external_items_reject_unc_relative_and_junction(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        junc = self.external_dir / "escape_junc"
        subprocess.run(["cmd", "/d", "/c", "mklink", "/J", str(junc), str(self.base)], check=True, capture_output=True)
        self.addCleanup(os.rmdir, junc)

        for bad in (
            [r"\\server\share\evil.exe"],
            [r"\\?\UNC\server\share\evil.exe"],
            ["relative\\file.txt"],
            [str(self.external_dir / "nonexistent.txt")],
            [str(junc)],
        ):
            self.picker_mock.return_value = bad
            self._assert_err(self.api.pick_external_items(None, "file"), "UNSUPPORTED_FILE")

    def test_make_picker_maps_file_and_folder_dialogs(self):
        win = Mock()
        win.create_file_dialog.return_value = ("C:\\demo.txt",)
        webview_mod = SimpleNamespace(FileDialog=SimpleNamespace(OPEN="OPEN", FOLDER="FOLDER"))
        picker = make_picker(lambda: win, webview_mod)

        self.assertEqual(picker("file"), ("C:\\demo.txt",))
        win.create_file_dialog.assert_called_with("OPEN", allow_multiple=True)

        picker("folder")
        win.create_file_dialog.assert_called_with("FOLDER", allow_multiple=False)

    # ------------------------------------------------------------------
    # 5. UWP AUMID validation & WinForms Tray lifecycle
    # ------------------------------------------------------------------

    def test_uwp_aumid_validator_and_lnk_fallback(self):
        for good in (
            "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App",
            "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App",
            "AppleInc.iTunes_nzyj5cx40ttqa!iTunes",
        ):
            check_aumid(good)

        for bad in (
            None,
            "",
            "NoBangAtAll",
            "Pkg!App!Extra",
            "Pkg..Evil!App",
            "C:\\Windows\\cmd.exe!App",
            "file:///C:/a!App",
            "Pkg!App; calc.exe",
            "Pkg!App with space",
            "A" * 201 + "!B",
        ):
            with self.assertRaises(ValueError):
                check_aumid(bad)

        # Mock COM IShellLink with empty TargetPath: valid AUMID passes, missing AUMID fails
        lnk = self.user_dir / "Calc.lnk"
        lnk.write_bytes(LNK_MAGIC + b"\x00" * 56)

        fake_link = Mock()
        fake_link.GetPath.return_value = ("", None)
        fake_link.QueryInterface.return_value = Mock()

        class FakeComError(Exception):
            hresult = -1

        with patch("backend.windows.com") as _, \
                patch("backend.windows.extract_lnk_aumid", return_value="Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"), \
                patch.dict("sys.modules", {
                    "pythoncom": Mock(CoCreateInstance=Mock(return_value=fake_link), com_error=FakeComError),
                    "win32com": Mock(),
                    "win32com.shell": Mock(shell=Mock()),
                }):
            WindowsShell().check(lnk)

        with patch("backend.windows.com") as _, \
                patch("backend.windows.extract_lnk_aumid", return_value=None), \
                patch.dict("sys.modules", {
                    "pythoncom": Mock(CoCreateInstance=Mock(return_value=fake_link), com_error=FakeComError),
                    "win32com": Mock(),
                    "win32com.shell": Mock(shell=Mock()),
                }):
            with self.assertRaises(ValueError):
                WindowsShell().check(lnk)

    def test_tray_controller_hide_show_and_exit_lifecycle(self):
        class EventSlot:
            def __init__(self):
                self.handlers = []

            def __iadd__(self, fn):
                self.handlers.append(fn)
                return self

        class FakeMenuItem:
            def __init__(self, text):
                self.text = text
                self.Click = EventSlot()

        class FakeNotifyIcon:
            def __init__(self):
                self.DoubleClick = EventSlot()
                self.Visible = False
                self.disposed = False

            def Dispose(self):
                self.disposed = True

        created_icons = []

        def make_notify():
            n = FakeNotifyIcon()
            created_icons.append(n)
            return n

        form = SimpleNamespace(
            FormClosing=EventSlot(),
            Invoke=lambda fn: fn(),
            ShowInTaskbar=True,
            WindowState="Minimized",
            Hide=Mock(),
            Show=Mock(),
            Activate=Mock(),
            Close=Mock(),
        )
        on_exit = Mock()
        forms_mod = SimpleNamespace(
            ContextMenuStrip=lambda: SimpleNamespace(Items=SimpleNamespace(Add=Mock())),
            NotifyIcon=make_notify,
            ToolStripMenuItem=FakeMenuItem,
            FormWindowState=SimpleNamespace(Minimized="Minimized", Normal="Normal"),
        )
        icon = Path(__file__).resolve().parents[1] / "assets/icons/universe-box.ico"

        with patch.dict(
            "sys.modules",
            {
                "System": SimpleNamespace(Action=lambda fn: fn),
                "System.Drawing": SimpleNamespace(Icon=Mock(return_value="ICON")),
                "System.Windows.Forms": forms_mod,
            },
        ):
            tray = TrayController(form, icon, on_exit=on_exit)
            tray.install()
            self.assertEqual(len(created_icons), 1)
            self.assertTrue(created_icons[0].Visible)

            # Clicking X cancels close and hides to tray
            closing = SimpleNamespace(Cancel=False)
            form.FormClosing.handlers[0](None, closing)
            self.assertTrue(closing.Cancel)
            self.assertFalse(form.ShowInTaskbar)
            form.Hide.assert_called_once()

            # Double-clicking tray restores window and normalizes minimized state
            created_icons[0].DoubleClick.handlers[0](None, None)
            self.assertTrue(form.ShowInTaskbar)
            self.assertEqual(form.WindowState, "Normal")
            form.Show.assert_called_once()
            form.Activate.assert_called_once()

            # Exiting disposes tray, invokes on_exit, closes form, and allows FormClosing
            tray.exit_app()
            self.assertFalse(created_icons[0].Visible)
            self.assertTrue(created_icons[0].disposed)
            on_exit.assert_called_once()
            form.Close.assert_called_once()

            closing2 = SimpleNamespace(Cancel=False)
            form.FormClosing.handlers[0](None, closing2)
            self.assertFalse(closing2.Cancel)

    # ------------------------------------------------------------------
    # 6. PendingDropStore fail-closed pairing & native external drop
    # ------------------------------------------------------------------

    def test_pending_drop_store_fail_closed_pairing_regressions(self):
        t = [10.0]
        store = PendingDropStore(ttl=3.0, clock=lambda: t[0])

        # Case 1: arm(A) without FilesDropped -> commit(A) rejects, retires A, and enters 3s quarantine
        self.assertTrue(store.arm("nonce-aaaa-1111", "work"))
        self.assertIsNone(store.consume("nonce-aaaa-1111", "work"))
        # Late stray FilesDropped and immediate new arm during quarantine are both rejected
        self.assertFalse(store.bind_files([r"C:\stray.txt"]))
        self.assertFalse(store.arm("nonce-quar-0001", "work"))
        # After quarantine window expires, fresh drop succeeds; retired nonces remain rejected forever
        t[0] += 3.1
        self.assertFalse(store.arm("nonce-aaaa-1111", "work"))
        self.assertFalse(store.arm("nonce-quar-0001", "work"))
        self.assertTrue(store.arm("nonce-clean-001", "work"))
        self.assertTrue(store.bind_files([r"C:\ok.txt"]))
        self.assertEqual(store.consume("nonce-clean-001", "work"), (r"C:\ok.txt",))
        # Replay same nonce fails for both consume AND full re-arm
        self.assertIsNone(store.consume("nonce-clean-001", "work"))
        t[0] += 3.1
        self.assertFalse(store.arm("nonce-clean-001", "work"))

        # Case 2: arm(A) -> arm(B) -> FilesDropped(A) -> FilesDropped(B): STRICT fail-closed quarantine
        self.assertTrue(store.arm("nonce-conf-a001", "work"))
        self.assertFalse(store.arm("nonce-conf-b002", "media"))
        self.assertFalse(store.bind_files([r"C:\fileA.txt"]))
        self.assertFalse(store.bind_files([r"C:\fileB.txt"]))
        self.assertIsNone(store.consume("nonce-conf-a001", "work"))
        self.assertIsNone(store.consume("nonce-conf-b002", "media"))
        self.assertIsNone(store.consume("nonce-conf-a001", "media"))
        self.assertIsNone(store.consume("nonce-conf-b002", "work"))
        # Still quarantined until TTL elapses
        self.assertFalse(store.arm("nonce-during-q1", "tools"))
        t[0] += 3.1
        # After quarantine expires, fresh drop succeeds
        self.assertTrue(store.arm("nonce-after-003", "tools"))
        self.assertTrue(store.bind_files([r"C:\after.txt"]))
        self.assertEqual(store.consume("nonce-after-003", "tools"), (r"C:\after.txt",))

        # Case 2b: 3-way overlapping conflict while quarantined
        self.assertTrue(store.arm("nonce-tri-a0001", "work"))
        self.assertFalse(store.arm("nonce-tri-b0002", "media"))
        self.assertFalse(store.bind_files([r"C:\triA.txt"]))
        self.assertFalse(store.arm("nonce-tri-c0003", "tools"))
        self.assertFalse(store.bind_files([r"C:\triB.txt"]))
        self.assertFalse(store.bind_files([r"C:\triC.txt"]))
        self.assertIsNone(store.consume("nonce-tri-a0001", "work"))
        self.assertIsNone(store.consume("nonce-tri-b0002", "media"))
        self.assertIsNone(store.consume("nonce-tri-c0003", "tools"))

        # Case 3: Unarmed FilesDropped enters quarantine; after TTL, pending_arm expiry also triggers quarantine
        t[0] += 3.1
        self.assertFalse(store.bind_files([r"C:\unarmed.txt"]))
        self.assertFalse(store.arm("nonce-nofile-01", "work"))
        self.assertIsNone(store.consume("nonce-nofile-01", "work"))
        t[0] += 3.1
        self.assertTrue(store.arm("nonce-expire-arm", "work"))
        t[0] += 3.5  # pending_arm expired at +3.0 -> quarantine until +6.0
        self.assertFalse(store.arm("nonce-after-exp", "work"))
        self.assertFalse(store.bind_files([r"C:\late_after_exp.txt"]))
        t[0] += 3.0  # quarantine expired
        self.assertFalse(store.arm("nonce-expire-arm", "work"))

        # Case 4: arm(A)->FilesDropped(A) expires (>3s), then arm(B)->FilesDropped(B), late commit(A) fails, commit(B) succeeds
        self.assertTrue(store.arm("nonce-exp-a0001", "work"))
        self.assertTrue(store.bind_files([r"C:\oldA.txt"]))
        t[0] += 3.5
        self.assertTrue(store.arm("nonce-exp-b0002", "media"))
        self.assertTrue(store.bind_files([r"C:\newB.txt"]))
        self.assertIsNone(store.consume("nonce-exp-a0001", "work"))
        self.assertEqual(store.consume("nonce-exp-b0002", "media"), (r"C:\newB.txt",))

        # Case 5: Target mismatch commit(A, targetB) rejects, burns batch, and enters quarantine
        t[0] += 3.1
        self.assertTrue(store.arm("nonce-mis-a0001", "work"))
        self.assertTrue(store.bind_files([r"C:\targetA.txt"]))
        self.assertIsNone(store.consume("nonce-mis-a0001", "media"))
        self.assertIsNone(store.consume("nonce-mis-a0001", "work"))
        self.assertFalse(store.arm("nonce-mis-after", "work"))

        # Case 6: Empty batch placeholder does not steal an earlier valid batch
        t[0] += 3.1
        self.assertTrue(store.arm("nonce-good-0001", "work"))
        self.assertTrue(store.bind_files([r"C:\good.txt"]))
        self.assertTrue(store.arm("nonce-empty-002", "tools"))
        self.assertTrue(store.bind_files([]))
        self.assertIsNone(store.consume("nonce-empty-002", "tools"))
        self.assertEqual(store.consume("nonce-good-0001", "work"), (r"C:\good.txt",))

        # Case 7: Duplicate arm for already-bound nonce does not overwrite batch; stray FilesDropped invalidates legacy batch
        self.assertTrue(store.arm("nonce-dup-00001", "work"))
        self.assertTrue(store.bind_files([r"C:\keep.txt"]))
        self.assertFalse(store.arm("nonce-dup-00001", "media"))
        self.assertEqual(store.consume("nonce-dup-00001", "work"), (r"C:\keep.txt",))

        self.assertTrue(store.arm("nonce-dup-00002", "work"))
        self.assertTrue(store.bind_files([r"C:\keep2.txt"]))
        self.assertFalse(store.arm("nonce-dup-00002", "media"))
        self.assertFalse(store.bind_files([r"C:\overwrite.txt"]))
        self.assertIsNone(store.consume("nonce-dup-00002", "work"))

    def test_qa_repro_late_drop_quarantine_replay_and_consecutive_valid_drops(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        sample_txt = self.external_dir / "sample.txt"
        sample_txt.write_text("late-payload", encoding="utf-8")
        folder_b = self.external_dir / "folder"
        folder_b.mkdir()
        extra_pdf = self.external_dir / "report.pdf"
        extra_pdf.write_bytes(b"%PDF-1.7")

        sample_id = digest("external", sample_txt)
        folder_id = digest("external", folder_b)
        extra_id = digest("external", extra_pdf)

        # QA Repro 1 (within quarantine): arm(A)->commit(A)[fail]->arm(B)->FilesDropped(sample.txt)->FilesDropped(folder)->commit(B)
        # Must reject with ZERO writes to 'work' (neither sample.txt nor folder written).
        self.assertTrue(self.drop_store.arm("nonce-qa1-a0001", "main"))
        self._assert_err(self.api.commit_external_drop("nonce-qa1-a0001", "main"), "UNSUPPORTED_FILE")
        self.assertFalse(self.drop_store.arm("nonce-qa1-b0002", "work"))
        self.assertFalse(self.drop_store.bind_files([str(sample_txt)]))
        self.assertFalse(self.drop_store.bind_files([str(folder_b)]))
        self._assert_err(self.api.commit_external_drop("nonce-qa1-b0002", "work"), "UNSUPPORTED_FILE")
        ws_after_qa1 = self.api.get_workspace()["data"]
        ext_ids_after_qa1 = {i["id"] for i in ws_after_qa1["items"] if i["source"] == "external"}
        self.assertEqual(ext_ids_after_qa1, set())

        # Lead-requested scenario (>3s after A failed):
        # Sub-case 1: A fails -> wait >3s -> arm(B) -> late FilesDropped(sample.txt) -> FilesDropped(folder) -> commit(B)
        # Stray second FilesDropped invalidates unconsumed legacy batch -> rejected, ZERO write to 'work'!
        self.now[0] += 3.5
        self.assertTrue(self.drop_store.arm("nonce-qa1b-a001", "main"))
        self._assert_err(self.api.commit_external_drop("nonce-qa1b-a001", "main"), "UNSUPPORTED_FILE")
        self.now[0] += 3.5  # > 3.0s quarantine elapsed
        self.assertTrue(self.drop_store.arm("nonce-qa1b-b002", "work"))
        self.assertTrue(self.drop_store.bind_files([str(sample_txt)]))   # late A arrives first
        self.assertFalse(self.drop_store.bind_files([str(folder_b)]))    # B arrives unarmed -> invalidates legacy batch
        self._assert_err(self.api.commit_external_drop("nonce-qa1b-b002", "work"), "UNSUPPORTED_FILE")
        ws_after_qa1b = self.api.get_workspace()["data"]
        self.assertEqual([i for i in ws_after_qa1b["items"] if i["source"] == "external"], [])

        # Sub-case 2 (atomic single-event ub-external-drop via bind_direct):
        # Even if A fails and arrives >3s (or 10 minutes!) late right between B's steps OR before B's drop arrives,
        # A is rejected via consumed_nonces, B recovers in 0 seconds, and 'work' receives ONLY folder!
        self.now[0] += 3.5
        self._assert_err(self.api.commit_external_drop("nonce-dir-a0001", "main"), "UNSUPPORTED_FILE")
        # 0-second recovery for a fresh direct drop B (no 3s wait required):
        self.assertFalse(self.drop_store.bind_direct("nonce-dir-a0001", "main", [str(sample_txt)]))
        self.assertTrue(self.drop_store.bind_direct("nonce-dir-b0002", "work", [str(folder_b)]))
        r_dir_b = self.api.commit_external_drop("nonce-dir-b0002", "work")
        self.assertTrue(r_dir_b["ok"])
        by_id_dir = {i["id"]: i for i in r_dir_b["data"]["items"]}
        self.assertNotIn(sample_id, by_id_dir)
        self.assertEqual(by_id_dir[folder_id]["targetId"], "work")

        # Even 10 minutes (600s) later, late A direct event arriving before B's direct event is rejected,
        # and if B commits before B's direct event arrives, B is cleanly rejected with ZERO contamination.
        self.now[0] += 600.0
        self.assertFalse(self.drop_store.bind_direct("nonce-dir-a0001", "main", [str(sample_txt)]))
        self._assert_err(self.api.commit_external_drop("nonce-dir-c0003", "tools"), "UNSUPPORTED_FILE")
        ws_check = self.api.get_workspace()["data"]
        self.assertNotIn(sample_id, {i["id"] for i in ws_check["items"]})

        # QA Repro 2: Full replay of already-consumed nonce (arm(B)->FilesDropped(folder)->commit(B))
        # Must reject with ZERO second write (both for same target and different target).
        self.now[0] += 3.5
        replay_nonce = "nonce-qa2-b0001"
        self.assertTrue(self.drop_store.arm(replay_nonce, "tools"))
        self.assertTrue(self.drop_store.bind_files([str(folder_b)]))
        r_first = self.api.commit_external_drop(replay_nonce, "tools")
        self.assertTrue(r_first["ok"])
        self.assertEqual(
            next(i for i in r_first["data"]["items"] if i["id"] == folder_id)["targetId"],
            "tools",
        )
        # Attempt full replay with the exact same nonce onto 'media' -> must be rejected, target stays 'tools'!
        self.assertFalse(self.drop_store.arm(replay_nonce, "media"))
        self.assertFalse(self.drop_store.bind_files([str(folder_b)]))
        self._assert_err(self.api.commit_external_drop(replay_nonce, "media"), "UNSUPPORTED_FILE")
        # Also reject direct replay of the same consumed nonce even after quarantine elapses
        self.now[0] += 3.5
        self.assertFalse(self.drop_store.bind_direct(replay_nonce, "media", [str(folder_b)]))
        self._assert_err(self.api.commit_external_drop(replay_nonce, "media"), "UNSUPPORTED_FILE")
        ws_after_qa2 = self.api.get_workspace()["data"]
        self.assertEqual(
            next(i for i in ws_after_qa2["items"] if i["id"] == folder_id)["targetId"],
            "tools",
        )

        # Normal consecutive valid drops (different fresh nonces, 0s gap) NEVER trigger quarantine
        self.now[0] += 3.5
        self.assertTrue(self.drop_store.arm("nonce-seq-00001", "media"))
        self.assertTrue(self.drop_store.bind_files([str(sample_txt)]))
        r_seq1 = self.api.commit_external_drop("nonce-seq-00001", "media")
        self.assertTrue(r_seq1["ok"])

        # Immediately (0s later!) execute second legitimate drop onto 'files'
        self.assertTrue(self.drop_store.arm("nonce-seq-00002", "files"))
        self.assertTrue(self.drop_store.bind_files([str(extra_pdf)]))
        r_seq2 = self.api.commit_external_drop("nonce-seq-00002", "files")
        self.assertTrue(r_seq2["ok"])
        by_id_seq = {i["id"]: i for i in r_seq2["data"]["items"]}
        self.assertEqual(by_id_seq[sample_id]["targetId"], "media")
        self.assertEqual(by_id_seq[extra_id]["targetId"], "files")

        # Bounded consumed_nonces eviction does not leak memory or raise
        tiny_store = PendingDropStore(ttl=3.0, max_consumed=4, clock=lambda: self.now[0])
        for idx in range(10):
            n = f"nonce-cap-000{idx}"
            self.assertTrue(tiny_store.arm(n, "work"))
            self.assertTrue(tiny_store.bind_files([str(sample_txt)]))
            self.assertEqual(tiny_store.consume(n, "work"), (str(sample_txt),))
        self.assertLessEqual(len(tiny_store._consumed_nonces), 4)
        self.assertFalse(tiny_store.arm("nonce-cap-0009", "work"))

    def test_commit_external_drop_files_folders_dedupe_migration_and_security(self):
        # Pre-scan rejected with NOT_READY
        self._assert_err(self.api.arm_external_drop("nonce-pre-00001", "work"), "NOT_READY")
        self._assert_err(self.api.commit_external_drop("nonce-pre-00001", "work"), "NOT_READY")
        self.assertTrue(self.api.get_workspace()["ok"])

        ext_pdf = self.external_dir / "Manual.PDF"
        ext_pdf.write_bytes(b"%PDF-1.7")
        ext_exe = self.external_dir / "Launcher.EXE"
        ext_exe.write_bytes(b"MZ")
        ext_dir = self.external_dir / "Project.v1"
        ext_dir.mkdir()
        pdf_stat_before = ext_pdf.lstat()
        dir_stat_before = ext_dir.lstat()

        # Drop real file + real exe + real folder onto 'work'
        nonce1 = "nonce-drop-0001"
        self.assertTrue(self.drop_store.arm(nonce1, "work"))
        self.assertTrue(self.api.arm_external_drop(nonce1, "work")["ok"])
        self.assertTrue(self.drop_store.bind_files([str(ext_pdf), str(ext_exe), str(ext_dir)]))
        r1 = self.api.commit_external_drop(nonce1, "work")
        self.assertTrue(r1["ok"])
        by_id = {i["id"]: i for i in r1["data"]["items"]}

        pdf_id = digest("external", ext_pdf)
        exe_id = digest("external", ext_exe)
        dir_id = digest("external", ext_dir)
        self.assertEqual(by_id[pdf_id]["targetId"], "work")
        self.assertEqual(by_id[pdf_id]["category"], "file")
        self.assertEqual(by_id[pdf_id]["targetExt"], ".pdf")
        self.assertEqual(by_id[exe_id]["category"], "app")
        self.assertEqual(by_id[exe_id]["targetExt"], ".exe")
        self.assertEqual(by_id[dir_id]["category"], "folder")
        self.assertIsNone(by_id[dir_id]["targetExt"])

        # Disk originals untouched & never executed
        self.assertEqual(ext_pdf.lstat().st_ino, pdf_stat_before.st_ino)
        self.assertEqual(ext_pdf.lstat().st_mtime_ns, pdf_stat_before.st_mtime_ns)
        self.assertEqual(ext_dir.lstat().st_ino, dir_stat_before.st_ino)
        self.assertEqual(self.shell.opened, [])

        # Re-dropping same external item onto SAME target -> DUPLICATE_ITEM
        nonce_dup = "nonce-drop-dup1"
        self.drop_store.arm(nonce_dup, "work")
        self.drop_store.bind_files([str(ext_pdf)])
        self._assert_err(self.api.commit_external_drop(nonce_dup, "work"), "DUPLICATE_ITEM")

        # Re-dropping existing external item onto DIFFERENT target -> migrates without duplicate
        nonce_mig = "nonce-drop-mig1"
        self.drop_store.arm(nonce_mig, "tools")
        self.drop_store.bind_files([str(ext_pdf)])
        r_mig = self.api.commit_external_drop(nonce_mig, "tools")
        self.assertTrue(r_mig["ok"])
        matching = [i for i in r_mig["data"]["items"] if i["id"] == pdf_id]
        self.assertEqual(len(matching), 1)
        self.assertEqual(matching[0]["targetId"], "tools")

        # Dropping a real Desktop direct-child reuses desktop itemId (no duplicate external item!)
        nonce_desk = "nonce-drop-dsk1"
        self.drop_store.arm(nonce_desk, "media")
        self.drop_store.bind_files([str(self.a_file)])
        r_desk = self.api.commit_external_drop(nonce_desk, "media")
        self.assertTrue(r_desk["ok"])
        alpha_items = [i for i in r_desk["data"]["items"] if i["name"] == "Alpha.txt"]
        self.assertEqual(len(alpha_items), 1)
        self.assertEqual(alpha_items[0]["id"], self.a_id)
        self.assertEqual(alpha_items[0]["source"], "user")
        self.assertEqual(alpha_items[0]["targetId"], "media")

        # Re-dropping same desktop item onto same target -> DUPLICATE_ITEM
        nonce_desk2 = "nonce-drop-dsk2"
        self.drop_store.arm(nonce_desk2, "media")
        self.drop_store.bind_files([str(self.a_file)])
        self._assert_err(self.api.commit_external_drop(nonce_desk2, "media"), "DUPLICATE_ITEM")

        # Security: reject UNC, relative, nonexistent, and NTFS junction
        junc = self.external_dir / "drop_junc"
        subprocess.run(["cmd", "/d", "/c", "mklink", "/J", str(junc), str(self.base)], check=True, capture_output=True)
        self.addCleanup(os.rmdir, junc)

        for idx, bad_paths in enumerate([
            [r"\\server\share\evil.exe"],
            [r"\\?\UNC\server\share\evil.exe"],
            ["relative\\file.txt"],
            [str(self.external_dir / "missing.txt")],
            [str(junc)],
        ]):
            nonce_bad = f"nonce-bad-000{idx}"
            self.drop_store.arm(nonce_bad, "work")
            self.drop_store.bind_files(bad_paths)
            self._assert_err(self.api.commit_external_drop(nonce_bad, "work"), "UNSUPPORTED_FILE")

        # Partial valid + partial invalid/duplicate keeps valid item and skips invalid
        extra_txt = self.external_dir / "Notes.txt"
        extra_txt.write_text("hi", encoding="utf-8")
        nonce_mix = "nonce-mix-00001"
        self.drop_store.arm(nonce_mix, "files")
        self.drop_store.bind_files([r"\\server\share\no.exe", str(extra_txt), str(junc)])
        r_mix = self.api.commit_external_drop(nonce_mix, "files")
        self.assertTrue(r_mix["ok"])
        notes_id = digest("external", extra_txt)
        self.assertEqual(
            next(i for i in r_mix["data"]["items"] if i["id"] == notes_id)["targetId"],
            "files",
        )

        # Invalid nonce / nonexistent target rejected cleanly
        self._assert_err(self.api.commit_external_drop("bad", "work"), "INVALID_ARGUMENT")
        self._assert_err(self.api.commit_external_drop("nonce-ghost-001", "nonexistent"), "TARGET_NOT_FOUND")

    # ------------------------------------------------------------------
    # 7. Four-category filter & real .lnk inspection matrix
    # ------------------------------------------------------------------

    def test_four_category_classification_and_real_lnk_matrix(self):
        import pythoncom
        from win32com.shell import shell as win_shell

        def create_real_lnk(lnk_path, target_path):
            pythoncom.CoInitializeEx(pythoncom.COINIT_APARTMENTTHREADED)
            try:
                link = pythoncom.CoCreateInstance(
                    win_shell.CLSID_ShellLink,
                    None,
                    pythoncom.CLSCTX_INPROC_SERVER,
                    win_shell.IID_IShellLink,
                )
                link.SetPath(str(target_path))
                link.QueryInterface(pythoncom.IID_IPersistFile).Save(str(lnk_path), 0)
            finally:
                pythoncom.CoUninitialize()

        # Real target files/folders in external_dir (never touching real desktop)
        tgt_exe = self.external_dir / "App.EXE"
        tgt_exe.write_bytes(b"MZ")
        tgt_pdf = self.external_dir / "Spec.PDF"
        tgt_pdf.write_bytes(b"%PDF")
        tgt_docx = self.external_dir / "Plan.DOCX"
        tgt_docx.write_bytes(b"PK")
        tgt_noext = self.external_dir / "Makefile"
        tgt_noext.write_text("all:", encoding="utf-8")
        tgt_dir = self.external_dir / "WorkDir.v2"
        tgt_dir.mkdir()
        tgt_del_exe = self.external_dir / "OldApp.exe"
        tgt_del_exe.write_bytes(b"MZ")
        tgt_del_dir = self.external_dir / "OldFolder"
        tgt_del_dir.mkdir()
        tgt_del_pdf = self.external_dir / "OldDoc.pdf"
        tgt_del_pdf.write_bytes(b"%PDF")

        # Direct desktop items
        (self.user_dir / "DirectFolder.exe").mkdir()  # Folder named .exe must still be folder/null!
        (self.user_dir / "DirectApp.EXE").write_bytes(b"MZ")
        (self.user_dir / "DirectScript.bat").write_text("@echo off", encoding="utf-8")
        (self.user_dir / "README").write_text("no ext", encoding="utf-8")
        (self.user_dir / "Site.url").write_text("[InternetShortcut]\nURL=https://example.invalid\n", encoding="utf-8")

        # Real .lnk files on mock desktop
        lnk_exe = self.user_dir / "ToExe.lnk"
        lnk_dir = self.user_dir / "ToDir.lnk"
        lnk_pdf = self.user_dir / "ToPdf.lnk"
        lnk_docx = self.user_dir / "ToDocx.lnk"
        lnk_noext = self.user_dir / "ToNoExt.lnk"
        lnk_chain = self.user_dir / "ToChain.lnk"
        lnk_broken_exe = self.user_dir / "BrokenExe.lnk"
        lnk_broken_dir = self.user_dir / "BrokenDir.lnk"
        lnk_broken_pdf = self.user_dir / "BrokenPdf.lnk"
        lnk_corrupt = self.user_dir / "Corrupt.lnk"
        lnk_uwp = self.user_dir / "StoreUwp.lnk"
        lnk_unc = self.user_dir / "UncTarget.lnk"

        create_real_lnk(lnk_exe, tgt_exe)
        create_real_lnk(lnk_dir, tgt_dir)
        create_real_lnk(lnk_pdf, tgt_pdf)
        create_real_lnk(lnk_docx, tgt_docx)
        create_real_lnk(lnk_noext, tgt_noext)
        create_real_lnk(lnk_broken_exe, tgt_del_exe)
        create_real_lnk(lnk_broken_dir, tgt_del_dir)
        create_real_lnk(lnk_broken_pdf, tgt_del_pdf)
        lnk_chain.write_bytes(LNK_MAGIC + b"\x00" * 56)
        lnk_corrupt.write_bytes(b"NOT_A_LNK")
        lnk_uwp.write_bytes(LNK_MAGIC + b"\x00" * 56)
        lnk_unc.write_bytes(LNK_MAGIC + b"\x00" * 56)

        # Delete targets of broken shortcuts AFTER creating real .lnk files
        tgt_del_exe.unlink()
        tgt_del_dir.rmdir()
        tgt_del_pdf.unlink()

        # Override synthetic UWP, UNC, and crafted 1-hop chained .lnk (Windows SetPath auto-dereferences .lnk)
        self.shell.lnk_map[lnk_chain] = (str(lnk_exe), False, False, True)
        self.shell.lnk_map[lnk_uwp] = (None, False, True, True)
        self.shell.lnk_map[lnk_unc] = (r"\\nonexistent-host.invalid\share\secret.exe", False, False, True)

        # Guard that Path.lstat is NEVER invoked on UNC paths during scan
        real_lstat = Path.lstat

        def guarded_lstat(p):
            if str(p).startswith("\\\\") and not str(p).lower().startswith("\\\\?\\"):
                raise AssertionError(f"UNC path must never be lstat'd: {p}")
            return real_lstat(p)

        with patch.object(Path, "lstat", guarded_lstat):
            res = self.api.get_workspace()
        self.assertTrue(res["ok"])
        by_name = {i["name"]: i for i in res["data"]["items"]}

        expected = {
            "DirectFolder.exe": ("folder", "folder", None, None),
            "DirectApp.EXE": ("file", "app", ".exe", None),
            "DirectScript.bat": ("file", "file", ".bat", None),
            "README": ("file", "file", None, None),
            "Site.url": ("shortcut", "file", ".url", None),
            "ToExe.lnk": ("shortcut", "app", ".exe", None),
            "ToDir.lnk": ("shortcut", "folder", None, None),
            "ToPdf.lnk": ("shortcut", "file", ".pdf", None),
            "ToDocx.lnk": ("shortcut", "file", ".docx", None),
            "ToNoExt.lnk": ("shortcut", "file", None, None),
            "ToChain.lnk": ("shortcut", "file", ".lnk", None),
            "BrokenExe.lnk": ("shortcut", "app", ".exe", True),
            "BrokenDir.lnk": ("shortcut", "folder", None, True),
            "BrokenPdf.lnk": ("shortcut", "file", ".pdf", True),
            "Corrupt.lnk": ("shortcut", "file", None, True),
            "StoreUwp.lnk": ("shortcut", "other", None, None),
            "UncTarget.lnk": ("shortcut", "file", None, True),
        }
        for name, (kind, cat, ext, missing) in expected.items():
            item = by_name[name]
            self.assertEqual(item["kind"], kind, f"{name} kind mismatch")
            self.assertEqual(item["category"], cat, f"{name} category mismatch")
            self.assertEqual(item["targetExt"], ext, f"{name} targetExt mismatch")
            self.assertEqual(item.get("missing"), missing, f"{name} missing mismatch")

        # Zero path leakage anywhere in serialized items payload
        serialized_items = json.dumps(res["data"]["items"], ensure_ascii=False)
        for forbidden in (str(self.base), "nonexistent-host.invalid", ":\\", "\\\\"):
            self.assertNotIn(forbidden, serialized_items)

        # .lnk inspection cache: second scan with unchanged .lnk files makes 0 additional inspect_lnk calls
        calls_after_first = self.shell.inspect_calls
        self.assertGreater(calls_after_first, 0)
        res2 = self.api.get_workspace()
        self.assertTrue(res2["ok"])
        self.assertEqual(self.shell.inspect_calls, calls_after_first)

    def test_legacy_v2_workspace_json_without_category_and_target_ext_loads_cleanly(self):
        legacy_ext_live = self.external_dir / "LegacyApp.exe"
        legacy_ext_live.write_bytes(b"MZ")
        legacy_ext_gone = self.external_dir / "GoneReport.pdf"
        live_id = digest("external", legacy_ext_live)
        gone_id = digest("external", legacy_ext_gone)

        # Old M2 schemaVersion: 2 workspace.json with NO category / targetExt fields in externalItems
        ws_payload = {
            "schemaVersion": 2,
            "targets": [
                {"id": "main", "name": "主星球", "role": "main", "parentId": None, "order": 0, "pinned": False},
                {"id": "work", "name": "办公", "role": "satellite", "parentId": "main", "order": 0, "pinned": False},
            ],
            "assignments": {live_id: "work", gone_id: "work"},
            "pinnedItems": {},
            "nextPinOrder": 0,
            "externalItems": {
                live_id: {"path": str(legacy_ext_live), "name": "LegacyApp.exe", "kind": "file"},
                gone_id: {"path": str(legacy_ext_gone), "name": "GoneReport.pdf", "kind": "file"},
            },
        }
        (self.data_dir / "workspace.json").write_text(json.dumps(ws_payload), encoding="utf-8")

        res = self.api.get_workspace()
        self.assertTrue(res["ok"])
        by_id = {i["id"]: i for i in res["data"]["items"]}
        self.assertEqual(by_id[live_id]["category"], "app")
        self.assertEqual(by_id[live_id]["targetExt"], ".exe")
        self.assertIs(by_id[live_id]["missing"], False)
        self.assertEqual(by_id[gone_id]["category"], "file")
        self.assertEqual(by_id[gone_id]["targetExt"], ".pdf")
        self.assertIs(by_id[gone_id]["missing"], True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
