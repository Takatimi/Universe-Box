"""Unit tests for Feature 4: usage_stats.json persistence, launch tracking, sort mode, and Feature 3 synergy."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

from backend.bridge import Api
from backend.item_meta import ItemMetaManager
from backend.launch_profiles import LaunchProfileManager
from backend.service import Desktop, SCHEMA_VERSION, digest
from backend.usage_stats import (
    DEFAULT_SORT_MODE,
    USAGE_STATS_VERSION,
    UsageStatsManager,
)
from backend.windows import inspect_lnk


class _FakeShell:
    def __init__(self, user_dir, public_dir):
        self._roots = {"user": user_dir, "public": public_dir}
        self.checked = []
        self.opened = []
        self.admin_opened = []
        self.check_hook = None
        self.open_hook = None
        self.admin_hook = None
        self.lnk_map = {}

    def roots(self):
        return dict(self._roots)

    def icon(self, path):
        return f"data:image/png;base64,{path.name}"

    def inspect_lnk(self, path):
        if path in self.lnk_map:
            return self.lnk_map[path]
        return inspect_lnk(path)

    def check(self, path):
        self.checked.append(path)
        if self.check_hook:
            self.check_hook(path)

    def open(self, path):
        if self.open_hook:
            self.open_hook(path)
        self.opened.append(path)

    def open_as_admin(self, path):
        self.admin_opened.append(path)
        if self.admin_hook:
            return self.admin_hook(path)
        return dict(ok=True, cancelled=False)


class Feature4UsageStatsTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="ubox-feat4-")
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.user_dir = self.base / "user"
        self.public_dir = self.base / "public"
        self.ext_dir = self.base / "external"
        self.reloc_dir = self.base / "relocated"
        self.data_dir = self.base / "appdata"
        for d in (self.user_dir, self.public_dir, self.ext_dir, self.reloc_dir, self.data_dir):
            d.mkdir(parents=True)

        self.alpha_file = self.user_dir / "Alpha.txt"
        self.beta_exe = self.user_dir / "Beta.exe"
        self.gamma_dir = self.user_dir / "GammaDir"
        self.alpha_file.write_text("alpha", encoding="utf-8")
        self.beta_exe.write_bytes(b"MZ")
        self.gamma_dir.mkdir()

        self.broken_lnk = self.user_dir / "BrokenApp.lnk"
        self.broken_lnk.write_bytes(b"fake-lnk")

        self.alpha_id = digest("user", self.alpha_file)
        self.beta_id = digest("user", self.beta_exe)
        self.gamma_id = digest("user", self.gamma_dir)
        self.broken_lnk_id = digest("user", self.broken_lnk)

        self.shell = _FakeShell(self.user_dir, self.public_dir)
        self.shell.lnk_map[self.broken_lnk] = (
            str(self.ext_dir / "MissingTarget.exe"),
            False,
            False,
            True,
        )

        self.clock = [1735522800000]
        self.picker = Mock(return_value=None)
        self.desktop = Desktop(self.shell, self.data_dir, picker=self.picker)
        self.launch_profiles = LaunchProfileManager(self.desktop, sleep=lambda _s: None)
        self.item_meta = ItemMetaManager(self.data_dir)
        self.usage_stats = UsageStatsManager(self.data_dir, clock_ms=lambda: self.clock[0])
        self.trusted = True
        self.changes = 0
        self.sync = threading.Event()
        self.api = Api(
            self.desktop,
            lambda: self.trusted,
            self._changed,
            self.sync,
            launch_profiles=self.launch_profiles,
            item_meta=self.item_meta,
            usage_stats=self.usage_stats,
        )

    def _changed(self):
        self.changes += 1

    def _assert_err(self, res, code):
        self.assertFalse(res["ok"])
        self.assertNotIn("data", res)
        self.assertEqual(res["error"]["code"], code)
        msg = res["error"]["message"]
        self.assertIsInstance(msg, str)
        self.assertTrue(len(msg) > 0)
        for forbidden in ("\\", ":/", "Traceback", str(self.base)):
            self.assertNotIn(forbidden, msg)

    # ------------------------------------------------------------------
    # 1. Zero-write defaults, set_sort_mode, clear_usage_stats & isolation
    # ------------------------------------------------------------------

    def test_zero_write_defaults_sort_mode_clear_and_config_isolation(self):
        threads_before = threading.active_count()
        self.assertTrue(self.api.get_workspace()["ok"])
        self.assertTrue(self.api.assign_item(self.alpha_id, "work")["ok"])

        ws_path = self.data_dir / "workspace.json"
        hotkey_path = self.data_dir / "hotkey.json"
        appearance_path = self.data_dir / "appearance.json"
        profiles_path = self.data_dir / "launch_profiles.json"
        meta_path = self.data_dir / "item_meta.json"

        ws_bytes = ws_path.read_bytes()
        self.assertEqual(json.loads(ws_bytes)["schemaVersion"], SCHEMA_VERSION)
        hotkey_bytes = b'{"enabled":true,"accelerator":"Alt+Space","focus_search":true}'
        appearance_bytes = b'{"theme":"deep_space","accent":null,"stardust_density":50,"soft_motion":true}'
        profiles_bytes = json.dumps(
            {"version": 1, "targets": {"work": {"item_ids": [self.alpha_id], "delay_ms": 250}}}
        ).encode("utf-8")
        meta_bytes = json.dumps(
            {"version": 1, "items": {self.alpha_id: {"alias": "Alpha", "note": ""}}}
        ).encode("utf-8")
        hotkey_path.write_bytes(hotkey_bytes)
        appearance_path.write_bytes(appearance_bytes)
        profiles_path.write_bytes(profiles_bytes)
        meta_path.write_bytes(meta_bytes)

        # First-time missing: get_usage_stats returns default with zero write
        res_initial = self.api.get_usage_stats()
        self.assertEqual(
            res_initial,
            dict(
                ok=True,
                data=dict(
                    version=USAGE_STATS_VERSION,
                    sort_mode=DEFAULT_SORT_MODE,
                    items={},
                ),
            ),
        )
        self.assertFalse(self.usage_stats.path.exists())

        # set_sort_mode validates and persists all allowed modes
        for mode in ("most_used", "recent", "default", "most_used"):
            res_mode = self.api.set_sort_mode({"sort_mode": mode})
            self.assertEqual(
                res_mode,
                dict(ok=True, data=dict(version=1, sort_mode=mode, items={})),
            )
            on_disk = json.loads(self.usage_stats.path.read_text(encoding="utf-8"))
            self.assertEqual(on_disk, {"version": 1, "sort_mode": mode, "items": {}})

        # Invalid sort_mode values rejected with INVALID_ARGUMENT without mutating disk
        disk_before = self.usage_stats.path.read_bytes()
        for bad_payload in (
            None,
            "most_used",
            123,
            {},
            {"sort_mode": ""},
            {"sort_mode": "DEFAULT"},
            {"sort_mode": "most_used "},
            {"sort_mode": "name"},
            {"sort_mode": None},
            {"sort_mode": 1},
            {"sort_mode": True},
            {"sort_mode": "recent", "extra": 1},
        ):
            self._assert_err(self.api.set_sort_mode(bad_payload), "INVALID_ARGUMENT")
        self._assert_err(self.api.set_sort_mode({"sort_mode": "recent"}, "extra"), "INVALID_ARGUMENT")
        self.assertEqual(self.usage_stats.path.read_bytes(), disk_before)

        # Seed usage stats via launches
        self.clock[0] = 1735522800000
        self.assertEqual(self.api.launch_item(self.alpha_id), dict(ok=True, data=None))
        self.clock[0] = 1735522805000
        self.assertEqual(self.api.launch_item(self.beta_id), dict(ok=True, data=None))

        # Fresh manager instance loads persisted sort_mode and items cleanly
        fresh_mgr = UsageStatsManager(self.data_dir, clock_ms=lambda: self.clock[0])
        fresh_api = Api(self.desktop, lambda: True, Mock(), threading.Event(), usage_stats=fresh_mgr)
        self.assertEqual(
            fresh_api.get_usage_stats(),
            dict(
                ok=True,
                data=dict(
                    version=1,
                    sort_mode="most_used",
                    items={
                        self.alpha_id: {"launch_count": 1, "last_opened_at": 1735522800000},
                        self.beta_id: {"launch_count": 1, "last_opened_at": 1735522805000},
                    },
                ),
            ),
        )

        # clear_usage_stats single-item clear preserves other items and sort_mode
        res_clear_one = self.api.clear_usage_stats({"item_id": self.alpha_id})
        self.assertEqual(
            res_clear_one,
            dict(
                ok=True,
                data=dict(
                    version=1,
                    sort_mode="most_used",
                    items={
                        self.beta_id: {"launch_count": 1, "last_opened_at": 1735522805000},
                    },
                ),
            ),
        )
        # Clearing a nonexistent valid sha is idempotent
        res_clear_unknown = self.api.clear_usage_stats({"item_id": "f" * 64})
        self.assertEqual(res_clear_unknown, res_clear_one)

        # clear_usage_stats global clear (no args, None, {}) clears all items and preserves sort_mode
        res_clear_all = self.api.clear_usage_stats()
        self.assertEqual(
            res_clear_all,
            dict(ok=True, data=dict(version=1, sort_mode="most_used", items={})),
        )
        self.assertEqual(
            json.loads(self.usage_stats.path.read_text(encoding="utf-8")),
            {"version": 1, "sort_mode": "most_used", "items": {}},
        )
        self.assertEqual(self.api.launch_item(self.alpha_id), dict(ok=True, data=None))
        self.assertEqual(
            self.api.clear_usage_stats({}),
            dict(ok=True, data=dict(version=1, sort_mode="most_used", items={})),
        )

        # Invalid clear_usage_stats payloads rejected
        for bad_clear in (
            "not-dict",
            123,
            [],
            {"item_id": None},
            {"item_id": 123},
            {"item_id": True},
            {"item_id": ""},
            {"item_id": "bad-id"},
            {"item_id": "../evil"},
            {"item_id": self.alpha_id, "extra": 1},
            {"unknown": 1},
        ):
            self._assert_err(self.api.clear_usage_stats(bad_clear), "INVALID_ARGUMENT")
        self._assert_err(self.api.clear_usage_stats({}, "extra"), "INVALID_ARGUMENT")

        # Existing config files untouched byte-for-byte
        self.assertEqual(ws_path.read_bytes(), ws_bytes)
        self.assertEqual(hotkey_path.read_bytes(), hotkey_bytes)
        self.assertEqual(appearance_path.read_bytes(), appearance_bytes)
        self.assertEqual(profiles_path.read_bytes(), profiles_bytes)
        self.assertEqual(meta_path.read_bytes(), meta_bytes)

        # Untrusted origin rejected with NOT_READY
        self.trusted = False
        self._assert_err(self.api.get_usage_stats(), "NOT_READY")
        self._assert_err(self.api.set_sort_mode({"sort_mode": "recent"}), "NOT_READY")
        self._assert_err(self.api.clear_usage_stats(), "NOT_READY")
        self.assertEqual(threading.active_count(), threads_before)

    # ------------------------------------------------------------------
    # 2. Automatic counting on launch_item, open_item_as_admin & group launch
    # ------------------------------------------------------------------

    def test_launch_item_and_admin_counting_only_on_success(self):
        self.assertTrue(self.api.get_workspace()["ok"])

        # Add external file that goes missing
        ext_gone = self.ext_dir / "Gone.txt"
        ext_gone.write_text("bye", encoding="utf-8")
        self.picker.return_value = [str(ext_gone)]
        self.assertTrue(self.api.pick_external_items("work", "file")["ok"])
        ext_gone_id = digest("external", ext_gone)
        ext_gone.unlink()
        self.assertTrue(self.api.get_workspace()["ok"])

        # Failed ordinary launches: missing external, shell.open OSError, PermissionError, check ValueError
        self._assert_err(self.api.launch_item(ext_gone_id), "ITEM_NOT_FOUND")
        self.shell.open_hook = lambda _p: (_ for _ in ()).throw(OSError("launch boom"))
        self._assert_err(self.api.launch_item(self.alpha_id), "LAUNCH_FAILED")
        self.shell.open_hook = lambda _p: (_ for _ in ()).throw(PermissionError("denied"))
        self._assert_err(self.api.launch_item(self.alpha_id), "ACCESS_DENIED")
        self.shell.open_hook = None
        self.shell.check_hook = lambda _p: (_ for _ in ()).throw(ValueError("broken lnk"))
        self._assert_err(self.api.launch_item(self.broken_lnk_id), "LAUNCH_FAILED")
        self.shell.check_hook = None

        # UAC cancelled & unsupported & failed admin opens do NOT count or create usage_stats.json
        self.shell.admin_hook = lambda _p: dict(ok=False, cancelled=True)
        res_uac_cancel = self.api.open_item_as_admin(self.beta_id)
        self.assertEqual(res_uac_cancel, dict(ok=True, data=dict(ok=False, cancelled=True)))
        self.shell.admin_hook = None
        self._assert_err(self.api.open_item_as_admin(self.gamma_id), "UNSUPPORTED")
        self._assert_err(self.api.open_item_as_admin(ext_gone_id), "NOT_FOUND")

        # Still zero write because zero successful opens happened!
        self.assertFalse(self.usage_stats.path.exists())
        self.assertEqual(self.api.get_usage_stats()["data"]["items"], {})

        # Successful ordinary launches increment count & advance last_opened_at
        self.clock[0] = 1735522801000
        self.assertEqual(self.api.launch_item(self.alpha_id), dict(ok=True, data=None))
        self.clock[0] = 1735522802000
        self.assertEqual(self.api.launch_item(self.alpha_id), dict(ok=True, data=None))

        # Successful admin launch increments count & updates last_opened_at
        self.clock[0] = 1735522803000
        res_admin_ok = self.api.open_item_as_admin(self.beta_id)
        self.assertEqual(res_admin_ok, dict(ok=True, data=dict(ok=True, cancelled=False)))

        # Another admin launch on same item (alpha) accumulates on top of ordinary launches
        self.clock[0] = 1735522804000
        self.assertEqual(
            self.api.open_item_as_admin(self.alpha_id),
            dict(ok=True, data=dict(ok=True, cancelled=False)),
        )

        # UAC cancelled afterwards does NOT alter existing stats
        self.shell.admin_hook = lambda _p: dict(ok=False, cancelled=True)
        self.clock[0] = 1735522899000
        self.assertEqual(
            self.api.open_item_as_admin(self.alpha_id),
            dict(ok=True, data=dict(ok=False, cancelled=True)),
        )
        self.shell.admin_hook = None

        stats = self.api.get_usage_stats()["data"]
        self.assertEqual(stats["version"], 1)
        self.assertEqual(stats["sort_mode"], "default")
        self.assertEqual(
            stats["items"],
            {
                self.alpha_id: {"launch_count": 3, "last_opened_at": 1735522804000},
                self.beta_id: {"launch_count": 1, "last_opened_at": 1735522803000},
            },
        )

    def test_launch_target_group_merges_into_single_atomic_write_and_skips_non_launched(self):
        self.assertTrue(self.api.get_workspace()["ok"])

        ext_ok = self.ext_dir / "ExtOk.txt"
        ext_missing = self.ext_dir / "ExtMissing.txt"
        ext_ok.write_text("ok", encoding="utf-8")
        ext_missing.write_text("gone", encoding="utf-8")
        self.picker.return_value = [str(ext_ok), str(ext_missing)]
        self.assertTrue(self.api.pick_external_items("work", "file")["ok"])
        ext_ok_id = digest("external", ext_ok)
        ext_missing_id = digest("external", ext_missing)
        ext_missing.unlink()

        for iid in (self.alpha_id, self.beta_id, self.gamma_id, self.broken_lnk_id):
            self.assertTrue(self.api.assign_item(iid, "work")["ok"])

        # Case 1: Group with ONLY missing / failed items performs ZERO writes to usage_stats.json
        self.shell.open_hook = lambda p: (_ for _ in ()).throw(PermissionError("no")) if p == self.beta_exe else None
        with patch.object(
            self.usage_stats,
            "_write_unlocked",
            wraps=self.usage_stats._write_unlocked,
        ) as spy_write_zero:
            res_none = self.api.launch_target_group(
                {
                    "target_id": "work",
                    "item_ids": [ext_missing_id, self.beta_id, self.broken_lnk_id],
                    "delay_ms": 0,
                }
            )
            self.assertTrue(res_none["ok"])
            self.assertEqual(res_none["data"]["launched"], 0)
            self.assertEqual(res_none["data"]["skipped_missing"], 2)
            self.assertEqual(res_none["data"]["failed"], 1)
            self.assertEqual(spy_write_zero.call_count, 0)
        self.assertFalse(self.usage_stats.path.exists())

        # Case 2: Mixed group (3 launched + 2 skipped_missing + 1 failed) -> EXACTLY 1 atomic write!
        self.clock[0] = 1735522900000
        with patch.object(
            self.usage_stats,
            "_write_unlocked",
            wraps=self.usage_stats._write_unlocked,
        ) as spy_write_once:
            res_mix = self.api.launch_target_group(
                {
                    "target_id": "work",
                    "item_ids": [
                        self.broken_lnk_id,
                        self.alpha_id,
                        ext_missing_id,
                        self.beta_id,
                        self.gamma_id,
                        ext_ok_id,
                    ],
                    "delay_ms": 0,
                }
            )
            self.assertTrue(res_mix["ok"])
            data = res_mix["data"]
            self.assertEqual(data["target_id"], "work")
            self.assertEqual(data["total"], 6)
            self.assertEqual(data["launched"], 3)
            self.assertEqual(data["skipped_missing"], 2)
            self.assertEqual(data["failed"], 1)
            self.assertEqual(spy_write_once.call_count, 1)
        self.shell.open_hook = None

        stats = self.api.get_usage_stats()["data"]
        self.assertEqual(
            stats["items"],
            {
                self.alpha_id: {"launch_count": 1, "last_opened_at": 1735522900000},
                self.gamma_id: {"launch_count": 1, "last_opened_at": 1735522900000},
                ext_ok_id: {"launch_count": 1, "last_opened_at": 1735522900000},
            },
        )
        # Skipped/failed items not present
        self.assertNotIn(self.beta_id, stats["items"])
        self.assertNotIn(ext_missing_id, stats["items"])
        self.assertNotIn(self.broken_lnk_id, stats["items"])

        # Case 3: Second batch run increments existing counts in a single atomic write
        self.clock[0] = 1735522950000
        with patch.object(
            self.usage_stats,
            "_write_unlocked",
            wraps=self.usage_stats._write_unlocked,
        ) as spy_write_second:
            res_second = self.api.launch_target_group(
                {"target_id": "work", "item_ids": [self.alpha_id, self.beta_id], "delay_ms": 0}
            )
            self.assertTrue(res_second["ok"])
            self.assertEqual(res_second["data"]["launched"], 2)
            self.assertEqual(spy_write_second.call_count, 1)

        stats2 = self.api.get_usage_stats()["data"]["items"]
        self.assertEqual(stats2[self.alpha_id], {"launch_count": 2, "last_opened_at": 1735522950000})
        self.assertEqual(stats2[self.beta_id], {"launch_count": 1, "last_opened_at": 1735522950000})
        self.assertEqual(stats2[self.gamma_id], {"launch_count": 1, "last_opened_at": 1735522900000})

    # ------------------------------------------------------------------
    # 3. Corrupt/reparse degradation & non-blocking stats write failures
    # ------------------------------------------------------------------

    def test_corrupt_reparse_degradation_and_write_failure_never_blocks_open(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        self.assertTrue(self.api.assign_item(self.alpha_id, "work")["ok"])

        bad_blobs = [
            b"{corrupt-json",
            b"\xff\xfe\x00",
            b"[]",
            json.dumps({"version": 2, "sort_mode": "default", "items": {}}).encode("utf-8"),
            json.dumps({"version": True, "sort_mode": "default", "items": {}}).encode("utf-8"),
            json.dumps({"version": 1, "sort_mode": "bad", "items": {}}).encode("utf-8"),
            json.dumps({"version": 1, "sort_mode": "default", "items": {}, "extra": 1}).encode("utf-8"),
            json.dumps({"version": 1, "sort_mode": "default", "items": []}).encode("utf-8"),
            json.dumps(
                {"version": 1, "sort_mode": "default", "items": {"not-sha": {"launch_count": 1, "last_opened_at": 0}}}
            ).encode("utf-8"),
            json.dumps(
                {"version": 1, "sort_mode": "default", "items": {self.alpha_id: {"launch_count": 0, "last_opened_at": 0}}}
            ).encode("utf-8"),
            json.dumps(
                {"version": 1, "sort_mode": "default", "items": {self.alpha_id: {"launch_count": -1, "last_opened_at": 0}}}
            ).encode("utf-8"),
            json.dumps(
                {"version": 1, "sort_mode": "default", "items": {self.alpha_id: {"launch_count": True, "last_opened_at": 0}}}
            ).encode("utf-8"),
            json.dumps(
                {"version": 1, "sort_mode": "default", "items": {self.alpha_id: {"launch_count": 1, "last_opened_at": -5}}}
            ).encode("utf-8"),
            json.dumps(
                {"version": 1, "sort_mode": "default", "items": {self.alpha_id: {"launch_count": 1, "last_opened_at": False}}}
            ).encode("utf-8"),
            json.dumps(
                {"version": 1, "sort_mode": "default", "items": {self.alpha_id: {"launch_count": 1, "last_opened_at": 1.5}}}
            ).encode("utf-8"),
            json.dumps(
                {"version": 1, "sort_mode": "default", "items": {self.alpha_id: {"launch_count": 1}}}
            ).encode("utf-8"),
            json.dumps(
                {
                    "version": 1,
                    "sort_mode": "default",
                    "items": {self.alpha_id: {"launch_count": 1, "last_opened_at": 0, "extra": 1}},
                }
            ).encode("utf-8"),
        ]
        for blob in bad_blobs:
            self.usage_stats.path.write_bytes(blob)
            degraded = self.api.get_usage_stats()
            self.assertEqual(
                degraded,
                dict(ok=True, data=dict(version=1, sort_mode="default", items={})),
            )
            # Corrupt bytes preserved untouched on read
            self.assertEqual(self.usage_stats.path.read_bytes(), blob)

        # Atomic write failure on set_sort_mode/clear_usage_stats preserves original file and zero .tmp
        self.assertTrue(self.api.set_sort_mode({"sort_mode": "recent"})["ok"])
        before_bytes = self.usage_stats.path.read_bytes()
        with patch("backend.usage_stats.os.replace", side_effect=PermissionError(r"C:\secret\locked")):
            self._assert_err(self.api.set_sort_mode({"sort_mode": "most_used"}), "ACCESS_DENIED")
            self._assert_err(self.api.clear_usage_stats(), "ACCESS_DENIED")
            # Launch APIs MUST STILL SUCCEED despite stats write failure!
            self.assertEqual(self.api.launch_item(self.alpha_id), dict(ok=True, data=None))
            self.assertEqual(
                self.api.open_item_as_admin(self.beta_id),
                dict(ok=True, data=dict(ok=True, cancelled=False)),
            )
            group_res = self.api.launch_target_group({"target_id": "work", "delay_ms": 0})
            self.assertTrue(group_res["ok"])
            self.assertEqual(group_res["data"]["launched"], 1)

        self.assertEqual(self.usage_stats.path.read_bytes(), before_bytes)
        self.assertFalse(list(self.data_dir.glob("*.tmp")))

        # NTFS junction (reparse point) at usage_stats.json:
        # read degrades, explicit writes fail safely, opens still succeed!
        self.usage_stats.path.unlink()
        outside = self.base / "outside_usage_dir"
        outside.mkdir()
        subprocess.run(
            ["cmd", "/d", "/c", "mklink", "/J", str(self.usage_stats.path), str(outside)],
            check=True,
            capture_output=True,
        )
        self.addCleanup(os.rmdir, self.usage_stats.path)

        self.assertEqual(
            self.api.get_usage_stats(),
            dict(ok=True, data=dict(version=1, sort_mode="default", items={})),
        )
        self._assert_err(self.api.set_sort_mode({"sort_mode": "most_used"}), "IO_ERROR")
        self._assert_err(self.api.clear_usage_stats(), "IO_ERROR")

        self.shell.opened.clear()
        self.shell.admin_opened.clear()
        self.assertEqual(self.api.launch_item(self.alpha_id), dict(ok=True, data=None))
        self.assertEqual(self.shell.opened, [self.alpha_file])
        self.assertEqual(
            self.api.open_item_as_admin(self.beta_id),
            dict(ok=True, data=dict(ok=True, cancelled=False)),
        )
        self.assertEqual(self.shell.admin_opened, [self.beta_exe])
        group_junc = self.api.launch_target_group({"target_id": "work", "delay_ms": 0})
        self.assertTrue(group_junc["ok"])
        self.assertEqual(group_junc["data"]["launched"], 1)
        self.assertFalse(list(self.data_dir.glob("*.tmp")))

    # ------------------------------------------------------------------
    # 4. Feature 3 synergy: relocate_missing_item & cleanup_missing_items
    # ------------------------------------------------------------------

    def test_relocate_missing_item_preserves_usage_stats_in_place(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        old_file = self.ext_dir / "MovedApp.exe"
        old_file.write_bytes(b"MZ")
        self.picker.return_value = [str(old_file)]
        self.assertTrue(self.api.pick_external_items("work", "file")["ok"])
        ext_id = digest("external", old_file)

        self.assertTrue(self.api.set_sort_mode({"sort_mode": "most_used"})["ok"])
        self.clock[0] = 1735523000000
        self.assertEqual(self.api.launch_item(ext_id), dict(ok=True, data=None))
        self.clock[0] = 1735523005000
        self.assertEqual(self.api.launch_item(ext_id), dict(ok=True, data=None))

        # Move file so it becomes missing, then relocate in place
        new_file = self.reloc_dir / "MovedAppV2.exe"
        old_file.rename(new_file)
        self.assertTrue(self.api.get_workspace()["ok"])

        reloc = self.api.relocate_missing_item({"item_id": ext_id, "new_path": str(new_file)})
        self.assertTrue(reloc["ok"])
        self.assertEqual(reloc["data"]["item_id"], ext_id)

        # Stats intact after relocation
        stats_after_reloc = self.api.get_usage_stats()["data"]
        self.assertEqual(stats_after_reloc["sort_mode"], "most_used")
        self.assertEqual(
            stats_after_reloc["items"][ext_id],
            {"launch_count": 2, "last_opened_at": 1735523005000},
        )

        # Subsequent launch on relocated item continues incrementing same item_id
        self.clock[0] = 1735523099000
        self.assertEqual(self.api.launch_item(ext_id), dict(ok=True, data=None))
        self.assertEqual(
            self.api.get_usage_stats()["data"]["items"][ext_id],
            {"launch_count": 3, "last_opened_at": 1735523099000},
        )

    def test_cleanup_missing_items_prunes_dangling_usage_stats_with_zero_write_when_absent_or_unchanged(self):
        self.assertTrue(self.api.get_workspace()["ok"])

        # Sub-case A: usage_stats.json absent -> cleanup keeps zero write
        ext_absent = self.ext_dir / "TempAbsent.txt"
        ext_absent.write_text("x", encoding="utf-8")
        self.picker.return_value = [str(ext_absent)]
        self.assertTrue(self.api.pick_external_items("work", "file")["ok"])
        ext_absent.unlink()
        self.assertFalse(self.usage_stats.path.exists())
        res_a = self.api.cleanup_missing_items()
        self.assertTrue(res_a["ok"])
        self.assertEqual(res_a["data"]["removed_count"], 1)
        self.assertFalse(self.usage_stats.path.exists())

        # Sub-case B: usage_stats.json exists with live items + missing items
        ext_live = self.ext_dir / "LiveKeep.txt"
        ext_miss_with_stats = self.ext_dir / "MissTracked.exe"
        ext_miss_no_stats = self.ext_dir / "MissUntracked.pdf"
        ext_live.write_text("live", encoding="utf-8")
        ext_miss_with_stats.write_bytes(b"MZ")
        ext_miss_no_stats.write_text("pdf", encoding="utf-8")

        self.picker.return_value = [str(ext_live), str(ext_miss_with_stats), str(ext_miss_no_stats)]
        self.assertTrue(self.api.pick_external_items("work", "file")["ok"])
        live_id = digest("external", ext_live)
        miss_tracked_id = digest("external", ext_miss_with_stats)
        miss_untracked_id = digest("external", ext_miss_no_stats)

        self.assertTrue(self.api.set_sort_mode({"sort_mode": "recent"})["ok"])
        self.clock[0] = 1735523100000
        self.assertEqual(self.api.launch_item(live_id), dict(ok=True, data=None))
        self.clock[0] = 1735523105000
        self.assertEqual(self.api.launch_item(miss_tracked_id), dict(ok=True, data=None))
        self.clock[0] = 1735523110000
        self.assertEqual(self.api.launch_item(self.alpha_id), dict(ok=True, data=None))

        ext_miss_with_stats.unlink()
        ext_miss_no_stats.unlink()

        # Cleaning an untracked missing external item performs ZERO writes to usage_stats.json
        with patch.object(
            self.usage_stats,
            "_write_unlocked",
            wraps=self.usage_stats._write_unlocked,
        ) as spy_noop_write:
            res_untracked = self.api.cleanup_missing_items({"item_ids": [miss_untracked_id]})
            self.assertTrue(res_untracked["ok"])
            self.assertEqual(res_untracked["data"]["removed_ids"], [miss_untracked_id])
            self.assertEqual(spy_noop_write.call_count, 0)

        # Cleaning the tracked missing external item prunes only its stats entry and preserves sort_mode + live items
        with patch.object(
            self.usage_stats,
            "_write_unlocked",
            wraps=self.usage_stats._write_unlocked,
        ) as spy_prune_write:
            res_tracked = self.api.cleanup_missing_items()
            self.assertTrue(res_tracked["ok"])
            self.assertEqual(res_tracked["data"]["removed_ids"], [miss_tracked_id])
            self.assertEqual(spy_prune_write.call_count, 1)

        final_stats = self.api.get_usage_stats()["data"]
        self.assertEqual(final_stats["sort_mode"], "recent")
        self.assertNotIn(miss_tracked_id, final_stats["items"])
        self.assertEqual(
            final_stats["items"],
            {
                live_id: {"launch_count": 1, "last_opened_at": 1735523100000},
                self.alpha_id: {"launch_count": 1, "last_opened_at": 1735523110000},
            },
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
