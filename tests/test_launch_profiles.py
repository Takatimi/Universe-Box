"""Unit tests for Feature 2: per-planet scene launch profiles & sequential launcher."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

from backend.bridge import Api
from backend.launch_profiles import (
    BUSY_MESSAGE,
    DEFAULT_DELAY_MS,
    LAUNCH_PROFILES_VERSION,
    MISSING_ITEM_MESSAGE,
    LaunchProfileManager,
)
from backend.service import Desktop, Failure, SCHEMA_VERSION, digest
from backend.windows import inspect_lnk


class _FakeShell:
    def __init__(self, user_dir, public_dir):
        self._roots = {"user": user_dir, "public": public_dir}
        self.checked = []
        self.opened = []
        self.check_hook = None
        self.open_hook = None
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


class LaunchProfilesTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="ubox-launch-")
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.user_dir = self.base / "user"
        self.public_dir = self.base / "public"
        self.ext_dir = self.base / "external"
        self.data_dir = self.base / "appdata"
        for d in (self.user_dir, self.public_dir, self.ext_dir, self.data_dir):
            d.mkdir(parents=True)

        self.a_file = self.user_dir / "Alpha.txt"
        self.b_file = self.user_dir / "Beta.exe"
        self.c_folder = self.user_dir / "GammaDir"
        self.d_other = self.public_dir / "Delta.txt"
        self.a_file.write_text("alpha", encoding="utf-8")
        self.b_file.write_bytes(b"MZ")
        self.c_folder.mkdir()
        self.d_other.write_text("delta", encoding="utf-8")

        self.a_id = digest("user", self.a_file)
        self.b_id = digest("user", self.b_file)
        self.c_id = digest("user", self.c_folder)
        self.d_id = digest("public", self.d_other)

        self.shell = _FakeShell(self.user_dir, self.public_dir)
        self.picker = Mock(return_value=None)
        self.desktop = Desktop(self.shell, self.data_dir, picker=self.picker)
        self.sleeps = []
        self.manager = LaunchProfileManager(self.desktop, sleep=self.sleeps.append)
        self.trusted = True
        self.changes = 0
        self.sync = threading.Event()
        self.api = Api(
            self.desktop,
            lambda: self.trusted,
            self._changed,
            self.sync,
            launch_profiles=self.manager,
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

    def _seed_work_and_tools(self):
        ws = self.api.get_workspace()
        self.assertTrue(ws["ok"])
        for iid in (self.a_id, self.b_id, self.c_id):
            self.assertTrue(self.api.assign_item(iid, "work")["ok"])
        self.assertTrue(self.api.assign_item(self.d_id, "tools")["ok"])

    # ------------------------------------------------------------------
    # 1. Missing config zero-write, corrupt recovery & isolation
    # ------------------------------------------------------------------

    def test_missing_zero_write_corrupt_degradation_and_file_isolation(self):
        self._seed_work_and_tools()
        ws_path = self.data_dir / "workspace.json"
        hotkey_path = self.data_dir / "hotkey.json"
        appearance_path = self.data_dir / "appearance.json"
        hotkey_bytes = b'{"enabled":true,"accelerator":"Alt+Space","focus_search":true}'
        appearance_bytes = b'{"theme":"deep_space","accent":null,"stardust_density":50,"soft_motion":true}'
        hotkey_path.write_bytes(hotkey_bytes)
        appearance_path.write_bytes(appearance_bytes)
        ws_before = ws_path.read_bytes()
        self.assertEqual(json.loads(ws_before)["schemaVersion"], SCHEMA_VERSION)

        # First-time missing: get_launch_profiles & launch_target_group perform zero writes
        res = self.api.get_launch_profiles()
        self.assertEqual(
            res,
            dict(
                ok=True,
                data=dict(
                    version=LAUNCH_PROFILES_VERSION,
                    default_delay_ms=DEFAULT_DELAY_MS,
                    targets={},
                ),
            ),
        )
        self.assertFalse(self.manager.path.exists())

        launch_res = self.api.launch_target_group({"target_id": "work"})
        self.assertTrue(launch_res["ok"])
        self.assertEqual(launch_res["data"]["launched"], 3)
        self.assertFalse(self.manager.path.exists())

        # Corrupt launch_profiles.json payloads safely degrade to defaults and preserve original bytes
        bad_payloads = [
            b"{broken-json",
            b"\xff\xfe\x00",
            b"[]",
            json.dumps({"version": 2, "targets": {}}).encode("utf-8"),
            json.dumps({"version": True, "targets": {}}).encode("utf-8"),
            json.dumps({"version": 1, "targets": {}, "extra": 1}).encode("utf-8"),
            json.dumps({"version": 1, "targets": []}).encode("utf-8"),
            json.dumps({"version": 1, "targets": {"work": {"item_ids": "bad", "delay_ms": 250}}}).encode("utf-8"),
            json.dumps({"version": 1, "targets": {"work": {"item_ids": ["not-a-sha"], "delay_ms": 250}}}).encode("utf-8"),
            json.dumps({"version": 1, "targets": {"work": {"item_ids": [], "delay_ms": -1}}}).encode("utf-8"),
            json.dumps({"version": 1, "targets": {"work": {"item_ids": [], "delay_ms": 5001}}}).encode("utf-8"),
            json.dumps({"version": 1, "targets": {"work": {"item_ids": [], "delay_ms": True}}}).encode("utf-8"),
            json.dumps({"version": 1, "targets": {"../bad": {"item_ids": [], "delay_ms": 250}}}).encode("utf-8"),
        ]
        for raw in bad_payloads:
            self.manager.path.write_bytes(raw)
            degraded = self.api.get_launch_profiles()
            self.assertTrue(degraded["ok"])
            self.assertEqual(degraded["data"]["targets"], {})
            self.assertEqual(degraded["data"]["default_delay_ms"], DEFAULT_DELAY_MS)
            self.assertEqual(self.manager.path.read_bytes(), raw)

        # Valid save recovers cleanly and never touches workspace.json / hotkey.json / appearance.json
        saved = self.api.set_launch_profile(
            {"target_id": "work", "item_ids": [self.b_id, self.a_id], "delay_ms": 400}
        )
        self.assertTrue(saved["ok"])
        self.assertEqual(ws_path.read_bytes(), ws_before)
        self.assertEqual(hotkey_path.read_bytes(), hotkey_bytes)
        self.assertEqual(appearance_path.read_bytes(), appearance_bytes)

        # Atomic write failure preserves existing file and leaves no .tmp artifacts
        before_profiles = self.manager.path.read_bytes()
        with patch("backend.launch_profiles.os.replace", side_effect=PermissionError(r"C:\secret\locked")):
            err_res = self.api.set_launch_profile(
                {"target_id": "work", "item_ids": [self.a_id], "delay_ms": 100}
            )
            self._assert_err(err_res, "ACCESS_DENIED")
        self.assertEqual(self.manager.path.read_bytes(), before_profiles)
        self.assertFalse(list(self.data_dir.glob("*.tmp")))

        # Directory at launch_profiles.json degrades on read and fails safely on write
        self.manager.path.unlink()
        self.manager.path.mkdir()
        self.assertEqual(self.api.get_launch_profiles()["data"]["targets"], {})
        self._assert_err(
            self.api.set_launch_profile({"target_id": "work", "item_ids": [self.a_id]}),
            "IO_ERROR",
        )
        self.manager.path.rmdir()

    # ------------------------------------------------------------------
    # 2. Default mode, custom order/subset, deduplication & restore default
    # ------------------------------------------------------------------

    def test_default_mode_custom_subset_order_stale_filter_and_restore_default(self):
        self._seed_work_and_tools()
        # Pin GammaDir so default workspace order on 'work' is: GammaDir, Alpha.txt, Beta.exe
        self.assertTrue(self.api.set_pinned("item", self.c_id, True)["ok"])
        changes_before = self.changes

        # Default mode launches all items on 'work' in workspace order with 250ms delay
        res_default = self.api.launch_target_group({"target_id": "work"})
        self.assertTrue(res_default["ok"])
        data = res_default["data"]
        self.assertEqual(data["target_id"], "work")
        self.assertEqual(data["total"], 3)
        self.assertEqual(data["launched"], 3)
        self.assertEqual(data["skipped_missing"], 0)
        self.assertEqual(data["failed"], 0)
        self.assertEqual([r["id"] for r in data["results"]], [self.c_id, self.a_id, self.b_id])
        self.assertEqual(self.shell.opened, [self.c_folder, self.a_file, self.b_file])
        self.assertEqual(self.sleeps, [0.25, 0.25])
        self.assertEqual(self.changes, changes_before)

        # Save custom subset & order with duplicates -> deduplicated preserving first occurrence
        set_res = self.api.set_launch_profile(
            {
                "target_id": "work",
                "item_ids": [self.b_id, self.a_id, self.b_id],
                "delay_ms": 600,
            }
        )
        self.assertTrue(set_res["ok"])
        self.assertEqual(set_res["data"]["target_id"], "work")
        self.assertTrue(set_res["data"]["configured"])
        self.assertEqual(set_res["data"]["item_ids"], [self.b_id, self.a_id])
        self.assertEqual(set_res["data"]["delay_ms"], 600)
        self.assertEqual(
            set_res["data"]["profiles"]["targets"]["work"],
            {"item_ids": [self.b_id, self.a_id], "delay_ms": 600},
        )
        # Verify on-disk schema strictly matches spec
        on_disk = json.loads(self.manager.path.read_text(encoding="utf-8"))
        self.assertEqual(
            on_disk,
            {
                "version": 1,
                "targets": {"work": {"item_ids": [self.b_id, self.a_id], "delay_ms": 600}},
            },
        )

        # Fresh manager instance loads persisted profile cleanly
        fresh_sleeps = []
        fresh_mgr = LaunchProfileManager(self.desktop, sleep=fresh_sleeps.append)
        fresh_api = Api(self.desktop, lambda: True, Mock(), threading.Event(), launch_profiles=fresh_mgr)
        self.shell.opened.clear()
        res_custom = fresh_api.launch_target_group({"target_id": "work"})
        self.assertTrue(res_custom["ok"])
        self.assertEqual([r["id"] for r in res_custom["data"]["results"]], [self.b_id, self.a_id])
        self.assertEqual(self.shell.opened, [self.b_file, self.a_file])
        self.assertEqual(fresh_sleeps, [0.6])

        # Partial overrides: override item_ids inherits saved delay_ms; override delay_ms inherits saved item_ids
        fresh_sleeps.clear()
        self.shell.opened.clear()
        res_override_ids = fresh_api.launch_target_group(
            {"target_id": "work", "item_ids": [self.a_id, self.c_id, self.a_id]}
        )
        self.assertTrue(res_override_ids["ok"])
        self.assertEqual([r["id"] for r in res_override_ids["data"]["results"]], [self.a_id, self.c_id])
        self.assertEqual(fresh_sleeps, [0.6])

        fresh_sleeps.clear()
        self.shell.opened.clear()
        res_override_delay = fresh_api.launch_target_group({"target_id": "work", "delay_ms": 120})
        self.assertTrue(res_override_delay["ok"])
        self.assertEqual([r["id"] for r in res_override_delay["data"]["results"]], [self.b_id, self.a_id])
        self.assertEqual(fresh_sleeps, [0.12])

        # Move Beta.exe to 'tools' and verify saved profile automatically ignores moved-away ID
        self.assertTrue(self.api.assign_item(self.b_id, "tools")["ok"])
        self.shell.opened.clear()
        self.sleeps.clear()
        res_filtered = self.api.launch_target_group({"target_id": "work"})
        self.assertTrue(res_filtered["ok"])
        self.assertEqual(res_filtered["data"]["total"], 1)
        self.assertEqual(res_filtered["data"]["launched"], 1)
        self.assertEqual([r["id"] for r in res_filtered["data"]["results"]], [self.a_id])
        self.assertEqual(self.shell.opened, [self.a_file])
        self.assertEqual(self.sleeps, [])

        # Empty custom selection launches 0 items (distinct from default mode)
        self.assertTrue(self.api.assign_item(self.b_id, "work")["ok"])
        empty_set = self.api.set_launch_profile({"target_id": "work", "item_ids": [], "delay_ms": 0})
        self.assertTrue(empty_set["ok"])
        self.assertTrue(empty_set["data"]["configured"])
        self.assertEqual(empty_set["data"]["item_ids"], [])
        self.shell.opened.clear()
        res_empty = self.api.launch_target_group({"target_id": "work"})
        self.assertTrue(res_empty["ok"])
        self.assertEqual(
            res_empty["data"],
            dict(target_id="work", total=0, launched=0, skipped_missing=0, failed=0, results=[]),
        )
        self.assertEqual(self.shell.opened, [])

        # Restore default with item_ids=None removes target from targets
        reset_res = self.api.set_launch_profile({"target_id": "work", "item_ids": None})
        self.assertTrue(reset_res["ok"])
        self.assertFalse(reset_res["data"]["configured"])
        self.assertIsNone(reset_res["data"]["item_ids"])
        self.assertEqual(reset_res["data"]["delay_ms"], DEFAULT_DELAY_MS)
        self.assertNotIn("work", reset_res["data"]["profiles"]["targets"])

        self.shell.opened.clear()
        self.sleeps.clear()
        res_after_reset = self.api.launch_target_group({"target_id": "work"})
        self.assertTrue(res_after_reset["ok"])
        self.assertEqual(res_after_reset["data"]["launched"], 3)
        self.assertEqual(self.sleeps, [0.25, 0.25])

    # ------------------------------------------------------------------
    # 3. Unauthorized IDs, invalid arguments & readiness / trust checks
    # ------------------------------------------------------------------

    def test_reject_unauthorized_ids_invalid_arguments_and_not_ready(self):
        # Before first get_workspace: launch_target_group returns NOT_READY
        self._assert_err(self.api.launch_target_group({"target_id": "work"}), "NOT_READY")

        self._seed_work_and_tools()
        unassigned = self.user_dir / "Unassigned.txt"
        unassigned.write_text("u", encoding="utf-8")
        self.api.get_workspace()
        unassigned_id = digest("user", unassigned)
        fake_valid_sha = "a" * 64

        # Cross-planet, unassigned, nonexistent, and injection IDs rejected in BOTH APIs
        unauthorized_ids = [
            self.d_id,  # belongs to 'tools', not 'work'
            unassigned_id,  # unassigned
            fake_valid_sha,  # nonexistent
            r"C:\Windows\System32\cmd.exe",
            r"..\outside.exe",
            "deadbeef & calc.exe",
            "",
            123,
            None,
        ]
        for bad_id in unauthorized_ids:
            self._assert_err(
                self.api.set_launch_profile({"target_id": "work", "item_ids": [bad_id]}),
                "INVALID_ARGUMENT",
            )
            self._assert_err(
                self.api.launch_target_group({"target_id": "work", "item_ids": [bad_id]}),
                "INVALID_ARGUMENT",
            )

        # Nonexistent target_id returns TARGET_NOT_FOUND
        self._assert_err(
            self.api.set_launch_profile({"target_id": "no-such-planet", "item_ids": []}),
            "TARGET_NOT_FOUND",
        )
        self._assert_err(
            self.api.launch_target_group({"target_id": "no-such-planet"}),
            "TARGET_NOT_FOUND",
        )

        # Invalid delay_ms and malformed payloads rejected with INVALID_ARGUMENT
        for bad_delay in (-1, 5001, True, False, 250.5, "250", None):
            self._assert_err(
                self.api.set_launch_profile(
                    {"target_id": "work", "item_ids": [self.a_id], "delay_ms": bad_delay}
                ),
                "INVALID_ARGUMENT",
            )
            self._assert_err(
                self.api.launch_target_group({"target_id": "work", "delay_ms": bad_delay}),
                "INVALID_ARGUMENT",
            )

        for bad_payload in (
            {"target_id": "", "item_ids": []},
            {"target_id": "../evil", "item_ids": []},
            {"target_id": 123, "item_ids": []},
            {"target_id": "work"},  # missing item_ids
            {"target_id": "work", "item_ids": "not-a-list"},
            {"target_id": "work", "item_ids": [], "unknown": 1},
        ):
            self._assert_err(self.api.set_launch_profile(bad_payload), "INVALID_ARGUMENT")

        for bad_launch in (
            {"target_id": ""},
            {"target_id": "../evil"},
            {"target_id": "work", "item_ids": None},
            {"target_id": "work", "item_ids": "not-a-list"},
            {"target_id": "work", "unknown": 1},
        ):
            self._assert_err(self.api.launch_target_group(bad_launch), "INVALID_ARGUMENT")

        # Boundary delay_ms values 0 and 5000 succeed
        for edge_delay in (0, 5000):
            ok_res = self.api.set_launch_profile(
                {"target_id": "work", "item_ids": [self.a_id], "delay_ms": edge_delay}
            )
            self.assertTrue(ok_res["ok"])
            self.assertEqual(ok_res["data"]["delay_ms"], edge_delay)

        # Untrusted origin rejected with NOT_READY
        self.trusted = False
        self._assert_err(self.api.get_launch_profiles(), "NOT_READY")
        self._assert_err(
            self.api.set_launch_profile({"target_id": "work", "item_ids": None}),
            "NOT_READY",
        )
        self._assert_err(self.api.launch_target_group({"target_id": "work"}), "NOT_READY")
        self.assertEqual(self.shell.opened, [])

    # ------------------------------------------------------------------
    # 4. Missing skip, per-item failure isolation, UWP/.lnk/external & delay
    # ------------------------------------------------------------------

    def test_missing_skip_single_failure_continues_uwp_external_and_exact_delays(self):
        # Add UWP .lnk, broken .lnk, and an external item that later goes missing
        uwp_lnk = self.user_dir / "StoreApp.lnk"
        broken_lnk = self.user_dir / "BrokenApp.lnk"
        uwp_lnk.write_bytes(b"uwp-lnk")
        broken_lnk.write_bytes(b"broken-lnk")
        self.shell.lnk_map[uwp_lnk] = (None, False, True, True)
        self.shell.lnk_map[broken_lnk] = (str(self.ext_dir / "gone.exe"), False, False, True)

        # Existing external item + UWP .lnk + ordinary file + folder + failed items + missing items
        ext_ok = self.ext_dir / "ExternalLive.txt"
        ext_ok.write_text("live", encoding="utf-8")
        ext_file = self.ext_dir / "ExternalDoc.pdf"
        ext_file.write_text("pdf", encoding="utf-8")

        self.assertTrue(self.api.get_workspace()["ok"])
        self.picker.return_value = [str(ext_ok), str(ext_file)]
        self.assertTrue(self.api.pick_external_items("work", "file")["ok"])
        ext_ok_id = digest("external", ext_ok)
        ext_id = digest("external", ext_file)
        uwp_id = digest("user", uwp_lnk)
        broken_id = digest("user", broken_lnk)

        for iid in (self.a_id, self.b_id, self.c_id, uwp_id, broken_id):
            self.assertTrue(self.api.assign_item(iid, "work")["ok"])

        # Delete external file so it becomes missing=True in workspace
        ext_file.unlink()

        # Simulate diverse per-item failures without breaking subsequent items:
        # - Beta.exe raises PermissionError with path
        # - GammaDir fails shell.check with ValueError
        def check_hook(path):
            if path == self.c_folder:
                raise ValueError(r"C:\Users\Secret\Desktop\GammaDir bad")

        def open_hook(path):
            if path == self.b_file:
                raise PermissionError(r"C:\Users\Secret\Desktop\Beta.exe denied")

        self.shell.check_hook = check_hook
        self.shell.open_hook = open_hook

        # Order: broken_lnk (missing), a_file (ok), ext_id (missing), b_file (failed), c_folder (failed), ext_ok (ok), uwp_lnk (ok)
        order = [broken_id, self.a_id, ext_id, self.b_id, self.c_id, ext_ok_id, uwp_id]
        res = self.api.launch_target_group(
            {"target_id": "work", "item_ids": order, "delay_ms": 300}
        )
        self.assertTrue(res["ok"])
        data = res["data"]
        self.assertEqual(data["target_id"], "work")
        self.assertEqual(data["total"], 7)
        self.assertEqual(data["launched"], 3)
        self.assertEqual(data["skipped_missing"], 2)
        self.assertEqual(data["failed"], 2)
        self.assertEqual(
            [(r["id"], r["status"]) for r in data["results"]],
            [
                (broken_id, "skipped_missing"),
                (self.a_id, "launched"),
                (ext_id, "skipped_missing"),
                (self.b_id, "failed"),
                (self.c_id, "failed"),
                (ext_ok_id, "launched"),
                (uwp_id, "launched"),
            ],
        )
        self.assertEqual(data["results"][0]["error"], MISSING_ITEM_MESSAGE)
        self.assertIsNone(data["results"][1]["error"])
        self.assertEqual(data["results"][2]["error"], MISSING_ITEM_MESSAGE)
        self.assertEqual(data["results"][3]["error"], "访问被拒绝")
        self.assertEqual(data["results"][4]["error"], "无法打开项目，请检查快捷方式")
        for r in data["results"]:
            if r["error"] is not None:
                self.assertNotIn("Secret", r["error"])
                self.assertNotIn("C:\\", r["error"])
        self.assertIsNone(data["results"][5]["error"])
        self.assertIsNone(data["results"][6]["error"])

        # Missing/check-failed items were never passed to shell.open; external & UWP still launched
        self.assertEqual(self.shell.opened, [self.a_file, ext_ok, uwp_lnk])
        # Sleep happened twice: between a_file->next attempt and ext_ok->uwp_lnk
        self.assertEqual(self.sleeps, [0.3, 0.3])

        # Mid-batch disappearance (file unlinked after scan, before its turn to launch)
        self.shell.check_hook = None
        self.shell.open_hook = None
        self.shell.opened.clear()
        self.sleeps.clear()

        def unlink_beta_when_alpha_opens(path):
            if path == self.a_file and self.b_file.exists():
                self.b_file.unlink()

        self.shell.open_hook = unlink_beta_when_alpha_opens
        res_mid = self.api.launch_target_group(
            {"target_id": "work", "item_ids": [self.a_id, self.b_id, self.c_id], "delay_ms": 0}
        )
        self.assertTrue(res_mid["ok"])
        self.assertEqual(
            [(r["id"], r["status"]) for r in res_mid["data"]["results"]],
            [
                (self.a_id, "launched"),
                (self.b_id, "skipped_missing"),
                (self.c_id, "launched"),
            ],
        )
        self.assertEqual(res_mid["data"]["launched"], 2)
        self.assertEqual(res_mid["data"]["skipped_missing"], 1)
        self.assertEqual(res_mid["data"]["failed"], 0)
        self.assertEqual(self.sleeps, [])

    # ------------------------------------------------------------------
    # 5. Concurrent re-entrancy guard (BUSY) & non-blocking queries
    # ------------------------------------------------------------------

    def test_concurrent_reentrancy_returns_busy_and_releases_lock(self):
        self._seed_work_and_tools()
        entered_sleep = threading.Event()
        release_sleep = threading.Event()

        def blocking_sleep(_seconds):
            entered_sleep.set()
            release_sleep.wait(timeout=5.0)

        mgr = LaunchProfileManager(self.desktop, sleep=blocking_sleep)
        api = Api(self.desktop, lambda: True, Mock(), threading.Event(), launch_profiles=mgr)
        threads_before = threading.active_count()

        first_result = [None]

        def run_first():
            first_result[0] = api.launch_target_group({"target_id": "work", "delay_ms": 250})

        worker = threading.Thread(target=run_first)
        worker.start()
        self.assertTrue(entered_sleep.wait(timeout=3.0), "first launch did not reach sleep")

        try:
            # Concurrent launch on same or different planet immediately returns BUSY
            busy_same = api.launch_target_group({"target_id": "work"})
            busy_other = api.launch_target_group({"target_id": "tools"})
            for res in (busy_same, busy_other):
                self._assert_err(res, "BUSY")
                self.assertEqual(res["error"]["message"], BUSY_MESSAGE)

            # While launch is sleeping, get_workspace & get_launch_profiles do NOT deadlock
            self.assertTrue(api.get_launch_profiles()["ok"])
            self.assertTrue(api.get_workspace()["ok"])
        finally:
            release_sleep.set()
            worker.join(timeout=5.0)

        self.assertFalse(worker.is_alive())
        self.assertTrue(first_result[0]["ok"])
        self.assertEqual(first_result[0]["data"]["launched"], 3)
        self.assertEqual(threading.active_count(), threads_before)

        # After completion, subsequent launch succeeds normally
        self.shell.opened.clear()
        second = api.launch_target_group({"target_id": "tools", "delay_ms": 0})
        self.assertTrue(second["ok"])
        self.assertEqual(second["data"]["launched"], 1)
        self.assertEqual(self.shell.opened, [self.d_other])

    def test_reparse_point_profiles_file_degrades_on_read_and_refuses_write(self):
        self._seed_work_and_tools()
        outside = self.base / "outside_dir"
        outside.mkdir()
        subprocess.run(
            ["cmd", "/d", "/c", "mklink", "/J", str(self.manager.path), str(outside)],
            check=True,
            capture_output=True,
        )
        self.addCleanup(os.rmdir, self.manager.path)
        self.assertEqual(self.api.get_launch_profiles()["data"]["targets"], {})
        self._assert_err(
            self.api.set_launch_profile({"target_id": "work", "item_ids": [self.a_id]}),
            "IO_ERROR",
        )


if __name__ == "__main__":
    unittest.main()
