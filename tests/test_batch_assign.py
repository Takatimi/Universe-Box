"""Unit tests for Feature 5: batch item assignment (assign_items_batch)."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

from backend.bridge import Api
from backend.hotkey import HotkeyManager
from backend.item_meta import ItemMetaManager
from backend.launch_profiles import LaunchProfileManager
from backend.service import Desktop, SCHEMA_VERSION, digest
from backend.settings import Settings
from backend.usage_stats import UsageStatsManager
from backend.windows import inspect_lnk


class _FakeShell:
    def __init__(self, user_dir, public_dir):
        self._roots = {"user": user_dir, "public": public_dir}
        self.roots_calls = 0
        self.icon_calls = 0
        self.lnk_map = {}

    def roots(self):
        self.roots_calls += 1
        return dict(self._roots)

    def icon(self, path):
        self.icon_calls += 1
        return f"data:image/png;base64,{path.name}"

    def inspect_lnk(self, path):
        if path in self.lnk_map:
            return self.lnk_map[path]
        return inspect_lnk(path)

    def check(self, path):
        return None

    def open(self, path):
        return None


class Feature5BatchAssignTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="ubox-feat5-")
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.user_dir = self.base / "user"
        self.public_dir = self.base / "public"
        self.ext_dir = self.base / "external"
        self.data_dir = self.base / "appdata"
        for d in (self.user_dir, self.public_dir, self.ext_dir, self.data_dir):
            d.mkdir(parents=True)

        self.alpha_file = self.user_dir / "Alpha.txt"
        self.beta_exe = self.user_dir / "Beta.exe"
        self.gamma_dir = self.user_dir / "GammaDir"
        self.pub_doc = self.public_dir / "Shared.md"
        self.ext_file = self.ext_dir / "Spec.pdf"
        self.ext_missing_file = self.ext_dir / "TempGone.txt"

        self.alpha_file.write_text("alpha", encoding="utf-8")
        self.beta_exe.write_bytes(b"MZ")
        self.gamma_dir.mkdir()
        self.pub_doc.write_text("# shared", encoding="utf-8")
        self.ext_file.write_text("spec", encoding="utf-8")
        self.ext_missing_file.write_text("gone soon", encoding="utf-8")

        self.alpha_id = digest("user", self.alpha_file)
        self.beta_id = digest("user", self.beta_exe)
        self.gamma_id = digest("user", self.gamma_dir)
        self.pub_id = digest("public", self.pub_doc)

        self.shell = _FakeShell(self.user_dir, self.public_dir)
        self.picker = Mock(return_value=None)
        self.desktop = Desktop(self.shell, self.data_dir, picker=self.picker)
        self.settings = Settings(
            self.data_dir,
            startup=Mock(status=Mock(return_value=dict(enabled=False, supported=True))),
        )
        self.hotkey = HotkeyManager(self.data_dir)
        self.launch_profiles = LaunchProfileManager(self.desktop, sleep=lambda _s: None)
        self.item_meta = ItemMetaManager(self.data_dir)
        self.usage_stats = UsageStatsManager(self.data_dir, clock_ms=lambda: 1735522800000)
        self.trusted = True
        self.changes = 0
        self.sync = threading.Event()
        self.api = Api(
            self.desktop,
            lambda: self.trusted,
            self._changed,
            self.sync,
            settings=self.settings,
            hotkey=self.hotkey,
            launch_profiles=self.launch_profiles,
            item_meta=self.item_meta,
            usage_stats=self.usage_stats,
        )

    def _changed(self):
        self.changes += 1

    def _assert_err(self, res, code):
        self.assertIsInstance(res, dict)
        self.assertFalse(res.get("ok"), f"expected error {code}, got {res!r}")
        self.assertIn("error", res)
        self.assertEqual(res["error"]["code"], code)
        self.assertIsInstance(res["error"]["message"], str)
        self.assertTrue(len(res["error"]["message"]) > 0)

    def _item_map(self, snapshot):
        return {item["id"]: item for item in snapshot["items"]}

    def _add_external_items(self):
        self.picker.return_value = [str(self.ext_file), str(self.ext_missing_file)]
        res = self.api.pick_external_items(None, "file")
        self.assertTrue(res["ok"], res)
        ext_live_id = digest("external", self.ext_file)
        ext_missing_id = digest("external", self.ext_missing_file)
        self.ext_missing_file.unlink()
        ws = self.api.get_workspace()
        self.assertTrue(ws["ok"])
        items = self._item_map(ws["data"])
        self.assertFalse(items[ext_live_id]["missing"])
        self.assertTrue(items[ext_missing_id]["missing"])
        return ext_live_id, ext_missing_id

    def test_batch_assign_to_main_satellite_and_unassign(self):
        ws = self.api.get_workspace()
        self.assertTrue(ws["ok"])
        ext_live_id, ext_missing_id = self._add_external_items()

        # Create custom main planet and custom satellite under it
        res_main2 = self.api.create_target("项目星", "main")
        self.assertTrue(res_main2["ok"])
        custom_main = next(t for t in res_main2["data"]["targets"] if t["name"] == "项目星")
        res_sat2 = self.api.create_target("文档卫", "satellite", custom_main["id"])
        self.assertTrue(res_sat2["ok"])
        custom_sat = next(t for t in res_sat2["data"]["targets"] if t["name"] == "文档卫")

        # 1. Batch assign to default main planet
        res1 = self.api.assign_items_batch(
            {"item_ids": [self.alpha_id, self.pub_id], "target_id": "main"}
        )
        self.assertTrue(res1["ok"], res1)
        data1 = res1["data"]
        self.assertEqual(data1["target_id"], "main")
        self.assertEqual(data1["updated_ids"], [self.alpha_id, self.pub_id])
        self.assertEqual(data1["updated_count"], 2)
        self.assertEqual(data1["skipped_ids"], [])
        self.assertEqual(data1["snapshot"]["schemaVersion"], SCHEMA_VERSION)
        items1 = self._item_map(data1["snapshot"])
        self.assertEqual(items1[self.alpha_id]["targetId"], "main")
        self.assertEqual(items1[self.pub_id]["targetId"], "main")
        self.assertIsNone(items1[self.beta_id]["targetId"])

        # 2. Batch assign mixed desktop + live/missing external items to default satellite ("work")
        res2 = self.api.assign_items_batch(
            {
                "item_ids": [self.beta_id, self.gamma_id, ext_live_id, ext_missing_id],
                "target_id": "work",
            }
        )
        self.assertTrue(res2["ok"], res2)
        data2 = res2["data"]
        self.assertEqual(data2["target_id"], "work")
        self.assertEqual(
            data2["updated_ids"],
            [self.beta_id, self.gamma_id, ext_live_id, ext_missing_id],
        )
        self.assertEqual(data2["updated_count"], 4)
        self.assertEqual(data2["skipped_ids"], [])
        items2 = self._item_map(data2["snapshot"])
        for iid in (self.beta_id, self.gamma_id, ext_live_id, ext_missing_id):
            self.assertEqual(items2[iid]["targetId"], "work")
        self.assertEqual(items2[self.alpha_id]["targetId"], "main")
        self.assertTrue(items2[ext_missing_id]["missing"])

        # 3. Move items to custom main and custom satellite
        res3 = self.api.assign_items_batch(
            {"item_ids": [self.alpha_id, self.beta_id], "target_id": custom_main["id"]}
        )
        self.assertTrue(res3["ok"], res3)
        items3 = self._item_map(res3["data"]["snapshot"])
        self.assertEqual(items3[self.alpha_id]["targetId"], custom_main["id"])
        self.assertEqual(items3[self.beta_id]["targetId"], custom_main["id"])

        res4 = self.api.assign_items_batch(
            {"item_ids": [self.beta_id, ext_live_id], "target_id": custom_sat["id"]}
        )
        self.assertTrue(res4["ok"], res4)
        items4 = self._item_map(res4["data"]["snapshot"])
        self.assertEqual(items4[self.beta_id]["targetId"], custom_sat["id"])
        self.assertEqual(items4[ext_live_id]["targetId"], custom_sat["id"])

        # 4. Batch unassign (target_id: None) returns selected items to desktop staging
        res5 = self.api.assign_items_batch(
            {"item_ids": [self.alpha_id, self.beta_id, ext_live_id], "target_id": None}
        )
        self.assertTrue(res5["ok"], res5)
        data5 = res5["data"]
        self.assertIsNone(data5["target_id"])
        self.assertEqual(data5["updated_ids"], [self.alpha_id, self.beta_id, ext_live_id])
        self.assertEqual(data5["updated_count"], 3)
        self.assertEqual(data5["skipped_ids"], [])
        items5 = self._item_map(data5["snapshot"])
        for iid in (self.alpha_id, self.beta_id, ext_live_id):
            self.assertIsNone(items5[iid]["targetId"])
        # Unselected items retain their assignments
        self.assertEqual(items5[self.pub_id]["targetId"], "main")
        self.assertEqual(items5[self.gamma_id]["targetId"], "work")
        self.assertEqual(items5[ext_missing_id]["targetId"], "work")

        # Cached snapshot must match a fresh full scan exactly
        fresh_ws = self.api.get_workspace()
        self.assertTrue(fresh_ws["ok"])
        self.assertEqual(data5["snapshot"], fresh_ws["data"])

        # Backward compatibility: single assign_item still works identically
        single_res = self.api.assign_item(self.alpha_id, "tools")
        self.assertTrue(single_res["ok"])
        self.assertEqual(self._item_map(single_res["data"])[self.alpha_id]["targetId"], "tools")

    def test_dedup_order_preservation_blank_ignoring_and_partial_skip(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        unknown_hex = "f" * 64
        unknown_plain = "ghost-item-01"

        res = self.api.assign_items_batch(
            {
                "item_ids": [
                    self.gamma_id,
                    "",
                    unknown_plain,
                    self.alpha_id,
                    "   ",
                    self.gamma_id,
                    unknown_hex,
                    unknown_plain,
                    self.beta_id,
                    self.alpha_id,
                ],
                "target_id": "media",
            }
        )
        self.assertTrue(res["ok"], res)
        data = res["data"]
        self.assertEqual(data["target_id"], "media")
        self.assertEqual(data["updated_ids"], [self.gamma_id, self.alpha_id, self.beta_id])
        self.assertEqual(data["updated_count"], 3)
        self.assertEqual(data["skipped_ids"], [unknown_plain, unknown_hex])
        items = self._item_map(data["snapshot"])
        for iid in (self.gamma_id, self.alpha_id, self.beta_id):
            self.assertEqual(items[iid]["targetId"], "media")
        self.assertIsNone(items[self.pub_id]["targetId"])

        # All-unknown batch succeeds with 0 updates, 0 disk writes, and does not trigger changed()
        changes_before = self.changes
        with patch("os.replace", wraps=os.replace) as mock_replace, patch.object(
            self.desktop, "_save", wraps=self.desktop._save
        ) as mock_save:
            res_skip_only = self.api.assign_items_batch(
                {"item_ids": [unknown_plain, unknown_hex, unknown_plain], "target_id": "tools"}
            )
        self.assertTrue(res_skip_only["ok"], res_skip_only)
        self.assertEqual(res_skip_only["data"]["updated_ids"], [])
        self.assertEqual(res_skip_only["data"]["updated_count"], 0)
        self.assertEqual(res_skip_only["data"]["skipped_ids"], [unknown_plain, unknown_hex])
        self.assertEqual(mock_save.call_count, 0)
        self.assertEqual(mock_replace.call_count, 0)
        self.assertEqual(self.changes, changes_before)

    def test_validation_rejections_and_zero_disk_writes(self):
        # Before get_workspace(): valid payload returns NOT_READY with zero disk writes
        with patch("os.replace", wraps=os.replace) as mock_replace:
            self._assert_err(
                self.api.assign_items_batch({"item_ids": [self.alpha_id], "target_id": "work"}),
                "NOT_READY",
            )
        self.assertEqual(mock_replace.call_count, 0)
        self.assertFalse(self.desktop.file.exists())

        # Scan once and seed one assignment so workspace.json exists with known bytes
        self.assertTrue(self.api.get_workspace()["ok"])
        self.assertTrue(self.api.assign_item(self.alpha_id, "work")["ok"])
        bytes_before = self.desktop.file.read_bytes()
        changes_before = self.changes

        invalid_payloads = [
            None,
            "not-a-dict",
            [],
            123,
            {},
            {"item_ids": [self.alpha_id]},  # missing target_id
            {"target_id": "work"},  # missing item_ids
            {"item_ids": [], "target_id": "work"},  # empty list
            {"item_ids": ["", "   ", "\t"], "target_id": "work"},  # only blank strings
            {"item_ids": "not-a-list", "target_id": "work"},  # non-array
            {"item_ids": None, "target_id": "work"},  # non-array
            {"item_ids": {self.alpha_id: True}, "target_id": "work"},  # non-array
            {"item_ids": [123], "target_id": "work"},  # illegal element type
            {"item_ids": [None, self.alpha_id], "target_id": "work"},  # falsy non-str before blank filter
            {"item_ids": [False, self.alpha_id], "target_id": "work"},  # falsy bool
            {"item_ids": [0, self.alpha_id], "target_id": "work"},  # falsy int
            {"item_ids": ["", 123], "target_id": "work"},  # blank + illegal element type
            {"item_ids": [self.alpha_id, {}], "target_id": "work"},  # dict element
            {"item_ids": [self.alpha_id], "target_id": 123},  # non-str target_id
            {"item_ids": [self.alpha_id], "target_id": True},  # bool target_id
            {"item_ids": [self.alpha_id], "target_id": ["work"]},  # list target_id
            {"item_ids": [self.alpha_id], "target_id": "work", "extra": 1},  # unknown key
        ]

        with patch("os.replace", wraps=os.replace) as mock_replace, patch.object(
            self.desktop, "_save", wraps=self.desktop._save
        ) as mock_save:
            for bad in invalid_payloads:
                self._assert_err(self.api.assign_items_batch(bad), "INVALID_ARGUMENT")

            # Extra positional argument
            self._assert_err(
                self.api.assign_items_batch({"item_ids": [self.alpha_id], "target_id": "work"}, "extra"),
                "INVALID_ARGUMENT",
            )

            # Nonexistent target_id returns TARGET_NOT_FOUND with zero writes
            self._assert_err(
                self.api.assign_items_batch(
                    {"item_ids": [self.alpha_id, self.beta_id], "target_id": "planet-does-not-exist"}
                ),
                "TARGET_NOT_FOUND",
            )
            self._assert_err(
                self.api.assign_items_batch({"item_ids": [self.alpha_id], "target_id": ""}),
                "TARGET_NOT_FOUND",
            )

            # Untrusted caller returns NOT_READY with zero writes
            self.trusted = False
            try:
                self._assert_err(
                    self.api.assign_items_batch({"item_ids": [self.alpha_id], "target_id": "tools"}),
                    "NOT_READY",
                )
            finally:
                self.trusted = True

        self.assertEqual(mock_save.call_count, 0)
        self.assertEqual(mock_replace.call_count, 0)
        self.assertEqual(self.changes, changes_before)
        self.assertEqual(self.desktop.file.read_bytes(), bytes_before)

    def test_single_atomic_write_zero_extra_scan_and_idempotent_zero_write(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        ext_live_id, _ = self._add_external_items()

        roots_before = self.shell.roots_calls
        icons_before = self.shell.icon_calls

        # Batch assigning 5 distinct items must execute EXACTLY 1 atomic write and 0 full scans
        with patch("os.replace", wraps=os.replace) as mock_replace, patch.object(
            self.desktop, "_save", wraps=self.desktop._save
        ) as mock_save, patch.object(
            self.desktop, "scan", side_effect=AssertionError("assign_items_batch must not trigger full scan")
        ):
            res = self.api.assign_items_batch(
                {
                    "item_ids": [
                        self.alpha_id,
                        self.beta_id,
                        self.gamma_id,
                        self.pub_id,
                        ext_live_id,
                    ],
                    "target_id": "work",
                }
            )

        self.assertTrue(res["ok"], res)
        self.assertEqual(res["data"]["updated_count"], 5)
        self.assertEqual(mock_save.call_count, 1)
        self.assertEqual(mock_replace.call_count, 1)
        self.assertEqual(self.shell.roots_calls, roots_before)
        self.assertEqual(self.shell.icon_calls, icons_before)

        # Re-assigning the exact same items to the same target is idempotent with 0 disk writes
        with patch("os.replace", wraps=os.replace) as mock_replace, patch.object(
            self.desktop, "_save", wraps=self.desktop._save
        ) as mock_save, patch.object(
            self.desktop, "scan", side_effect=AssertionError("idempotent batch assign must not scan")
        ):
            res_idem = self.api.assign_items_batch(
                {
                    "item_ids": [self.alpha_id, self.beta_id, ext_live_id],
                    "target_id": "work",
                }
            )

        self.assertTrue(res_idem["ok"], res_idem)
        self.assertEqual(res_idem["data"]["updated_ids"], [self.alpha_id, self.beta_id, ext_live_id])
        self.assertEqual(res_idem["data"]["updated_count"], 3)
        self.assertEqual(mock_save.call_count, 0)
        self.assertEqual(mock_replace.call_count, 0)

        # Batch unassigning all 5 items executes EXACTLY 1 atomic write and 0 full scans
        with patch("os.replace", wraps=os.replace) as mock_replace, patch.object(
            self.desktop, "_save", wraps=self.desktop._save
        ) as mock_save, patch.object(
            self.desktop, "scan", side_effect=AssertionError("batch unassign must not scan")
        ):
            res_unassign = self.api.assign_items_batch(
                {
                    "item_ids": [
                        self.alpha_id,
                        self.beta_id,
                        self.gamma_id,
                        self.pub_id,
                        ext_live_id,
                    ],
                    "target_id": None,
                }
            )

        self.assertTrue(res_unassign["ok"], res_unassign)
        self.assertEqual(res_unassign["data"]["updated_count"], 5)
        self.assertEqual(mock_save.call_count, 1)
        self.assertEqual(mock_replace.call_count, 1)

        # Repeating batch unassign when already unassigned performs 0 disk writes
        with patch("os.replace", wraps=os.replace) as mock_replace, patch.object(
            self.desktop, "_save", wraps=self.desktop._save
        ) as mock_save:
            res_unassign_idem = self.api.assign_items_batch(
                {"item_ids": [self.alpha_id, self.beta_id], "target_id": None}
            )
        self.assertTrue(res_unassign_idem["ok"], res_unassign_idem)
        self.assertEqual(res_unassign_idem["data"]["updated_count"], 2)
        self.assertEqual(mock_save.call_count, 0)
        self.assertEqual(mock_replace.call_count, 0)

        # Atomic write failure returns sanitized ACCESS_DENIED and leaves workspace.json intact
        bytes_before_err = self.desktop.file.read_bytes()
        with patch("os.replace", side_effect=PermissionError(r"C:\secret\locked")):
            err_res = self.api.assign_items_batch(
                {"item_ids": [self.alpha_id, self.beta_id], "target_id": "files"}
            )
        self._assert_err(err_res, "ACCESS_DENIED")
        self.assertNotIn("secret", err_res["error"]["message"])
        self.assertEqual(self.desktop.file.read_bytes(), bytes_before_err)
        # Ensure no leftover .workspace-*.tmp files
        leftovers = [p.name for p in self.data_dir.iterdir() if p.name.startswith(".workspace-")]
        self.assertEqual(leftovers, [])

    def test_preserves_schema_v2_pins_and_five_existing_config_files(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        ext_live_id, _ = self._add_external_items()

        # Pin items and a target in workspace.json
        self.assertTrue(self.api.set_pinned("item", self.alpha_id, True)["ok"])
        self.assertTrue(self.api.set_pinned("item", ext_live_id, True)["ok"])
        self.assertTrue(self.api.set_pinned("target", "tools", True)["ok"])

        # Populate all 5 auxiliary config files
        self.assertTrue(
            self.api.save_appearance(
                {
                    "theme": "aurora",
                    "accent": "#38bdf8",
                    "stardust_density": 60,
                    "soft_motion": False,
                }
            )["ok"]
        )
        self.assertTrue(
            self.api.set_hotkey_settings(
                {"enabled": False, "accelerator": "Ctrl+Shift+K", "focus_search": False}
            )["ok"]
        )
        self.assertTrue(self.api.assign_item(self.alpha_id, "work")["ok"])
        self.assertTrue(
            self.api.set_launch_profile(
                {"target_id": "work", "item_ids": [self.alpha_id], "delay_ms": 300}
            )["ok"]
        )
        self.assertTrue(
            self.api.set_item_meta(
                {"item_id": self.alpha_id, "alias": "主入口", "note": "重要配置"}
            )["ok"]
        )
        self.assertTrue(self.api.set_sort_mode({"sort_mode": "most_used"})["ok"])
        self.assertTrue(self.api.launch_item(self.alpha_id)["ok"])

        aux_files = {
            "appearance.json": self.data_dir / "appearance.json",
            "hotkey.json": self.data_dir / "hotkey.json",
            "launch_profiles.json": self.data_dir / "launch_profiles.json",
            "item_meta.json": self.data_dir / "item_meta.json",
            "usage_stats.json": self.data_dir / "usage_stats.json",
        }
        before_bytes = {}
        before_mtimes = {}
        for name, path in aux_files.items():
            self.assertTrue(path.is_file(), f"expected {name} to exist")
            before_bytes[name] = path.read_bytes()
            before_mtimes[name] = path.stat().st_mtime_ns

        ws_raw_before = json.loads(self.desktop.file.read_text(encoding="utf-8"))
        self.assertEqual(ws_raw_before["schemaVersion"], SCHEMA_VERSION)
        pinned_before = dict(ws_raw_before["pinnedItems"])
        next_pin_before = ws_raw_before["nextPinOrder"]
        targets_before = list(ws_raw_before["targets"])
        external_before = dict(ws_raw_before["externalItems"])

        # Perform batch assign and batch unassign
        res1 = self.api.assign_items_batch(
            {"item_ids": [self.alpha_id, self.beta_id, ext_live_id], "target_id": "tools"}
        )
        self.assertTrue(res1["ok"], res1)
        items1 = self._item_map(res1["data"]["snapshot"])
        self.assertTrue(items1[self.alpha_id]["pinned"])
        self.assertEqual(items1[self.alpha_id]["pinOrder"], pinned_before[self.alpha_id])
        self.assertTrue(items1[ext_live_id]["pinned"])
        self.assertEqual(items1[ext_live_id]["pinOrder"], pinned_before[ext_live_id])

        res2 = self.api.assign_items_batch(
            {"item_ids": [self.alpha_id, ext_live_id], "target_id": None}
        )
        self.assertTrue(res2["ok"], res2)

        # Verify workspace.json preserves SCHEMA_VERSION = 2, pins, targets, externalItems
        ws_raw_after = json.loads(self.desktop.file.read_text(encoding="utf-8"))
        self.assertEqual(ws_raw_after["schemaVersion"], SCHEMA_VERSION)
        self.assertEqual(ws_raw_after["pinnedItems"], pinned_before)
        self.assertEqual(ws_raw_after["nextPinOrder"], next_pin_before)
        self.assertEqual(ws_raw_after["targets"], targets_before)
        self.assertEqual(ws_raw_after["externalItems"], external_before)
        self.assertEqual(ws_raw_after["assignments"], {self.beta_id: "tools"})

        # Verify all 5 auxiliary config files are completely untouched (bytes + mtime_ns)
        for name, path in aux_files.items():
            self.assertEqual(path.read_bytes(), before_bytes[name], f"{name} bytes changed")
            self.assertEqual(path.stat().st_mtime_ns, before_mtimes[name], f"{name} mtime changed")

    def test_cross_process_restart_persistence(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        ext_live_id, _ = self._add_external_items()
        self.assertTrue(self.api.set_pinned("item", self.beta_id, True)["ok"])

        res = self.api.assign_items_batch(
            {
                "item_ids": [self.alpha_id, self.beta_id, self.pub_id, ext_live_id],
                "target_id": "media",
            }
        )
        self.assertTrue(res["ok"], res)

        # Unassign one item in a second batch call
        res_unassign = self.api.assign_items_batch(
            {"item_ids": [self.pub_id], "target_id": None}
        )
        self.assertTrue(res_unassign["ok"], res_unassign)

        # Verify in a completely separate Python process that persistence survives restart
        probe = (
            "import json, sys\n"
            "from pathlib import Path\n"
            "from backend.service import Desktop, SCHEMA_VERSION\n"
            "user_dir, public_dir, data_dir = map(Path, sys.argv[1:4])\n"
            "class Shell:\n"
            "    def roots(self): return {'user': user_dir, 'public': public_dir}\n"
            "    def icon(self, p): return f'icon:{p.name}'\n"
            "desktop = Desktop(Shell(), data_dir)\n"
            "snap = desktop.scan()\n"
            "assert snap['schemaVersion'] == SCHEMA_VERSION\n"
            "out = {i['id']: {'targetId': i['targetId'], 'pinned': i['pinned']} for i in snap['items']}\n"
            "print(json.dumps(out))\n"
        )
        proc = subprocess.run(
            [
                sys.executable,
                "-B",
                "-c",
                probe,
                str(self.user_dir),
                str(self.public_dir),
                str(self.data_dir),
            ],
            cwd=str(Path(__file__).resolve().parents[1]),
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(proc.returncode, 0, f"subprocess failed:\n{proc.stdout}\n{proc.stderr}")
        loaded = json.loads(proc.stdout)
        self.assertEqual(loaded[self.alpha_id], {"targetId": "media", "pinned": False})
        self.assertEqual(loaded[self.beta_id], {"targetId": "media", "pinned": True})
        self.assertEqual(loaded[ext_live_id], {"targetId": "media", "pinned": False})
        self.assertEqual(loaded[self.pub_id], {"targetId": None, "pinned": False})
        self.assertEqual(loaded[self.gamma_id], {"targetId": None, "pinned": False})


if __name__ == "__main__":
    unittest.main()
