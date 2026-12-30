"""Unit tests for Feature 3: item context menu utilities, item_meta.json, and missing item repair."""
import ctypes
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

from backend.bridge import Api
from backend.item_meta import (
    ITEM_META_VERSION,
    ItemMetaManager,
    MAX_ALIAS_LENGTH,
    MAX_NOTE_LENGTH,
)
from backend.launch_profiles import LaunchProfileManager
from backend.service import Desktop, Failure, SCHEMA_VERSION, digest
from backend.windows import (
    CF_UNICODETEXT,
    ERROR_CANCELLED,
    GMEM_MOVEABLE,
    SW_SHOWNORMAL,
    _bind_clipboard_apis,
    _bind_shell_execute,
    copy_text_to_clipboard,
    inspect_lnk,
    open_as_admin,
    reveal_in_explorer,
)


class _FakeShell:
    def __init__(self, user_dir, public_dir):
        self._roots = {"user": user_dir, "public": public_dir}
        self.checked = []
        self.opened = []
        self.revealed = []
        self.admin_opened = []
        self.copied = []
        self.check_hook = None
        self.open_hook = None
        self.admin_hook = None
        self.copy_hook = None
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

    def reveal(self, path):
        abs_path = os.path.abspath(str(path))
        self.revealed.append(abs_path)
        return abs_path

    def open_as_admin(self, path):
        self.admin_opened.append(path)
        if self.admin_hook:
            return self.admin_hook(path)
        return dict(ok=True, cancelled=False)

    def copy_text(self, text):
        if self.copy_hook:
            self.copy_hook(text)
        self.copied.append(text)
        return True


class Feature3ContextMenuTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="ubox-feat3-")
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.user_dir = self.base / "user"
        self.public_dir = self.base / "public"
        self.ext_dir = self.base / "external"
        self.reloc_dir = self.base / "relocated"
        self.data_dir = self.base / "appdata"
        for d in (self.user_dir, self.public_dir, self.ext_dir, self.reloc_dir, self.data_dir):
            d.mkdir(parents=True)

        self.txt_file = self.user_dir / "Notes.txt"
        self.exe_file = self.user_dir / "Tool.exe"
        self.folder_item = self.user_dir / "DocsFolder"
        self.url_file = self.user_dir / "Site.url"
        self.txt_file.write_text("hello", encoding="utf-8")
        self.exe_file.write_bytes(b"MZ")
        self.folder_item.mkdir()
        self.url_file.write_text("[InternetShortcut]\nURL=https://example.invalid\n", encoding="utf-8")

        self.lnk_target_exe = self.ext_dir / "RealApp.exe"
        self.lnk_target_exe.write_bytes(b"MZ")
        self.lnk_target_dir = self.ext_dir / "RealDir"
        self.lnk_target_dir.mkdir()

        self.good_lnk = self.user_dir / "RealApp.lnk"
        self.dir_lnk = self.user_dir / "RealDir.lnk"
        self.broken_lnk = self.user_dir / "BrokenApp.lnk"
        self.uwp_lnk = self.user_dir / "StoreApp.lnk"
        for p in (self.good_lnk, self.dir_lnk, self.broken_lnk, self.uwp_lnk):
            p.write_bytes(b"fake-lnk")

        self.txt_id = digest("user", self.txt_file)
        self.exe_id = digest("user", self.exe_file)
        self.folder_id = digest("user", self.folder_item)
        self.url_id = digest("user", self.url_file)
        self.good_lnk_id = digest("user", self.good_lnk)
        self.dir_lnk_id = digest("user", self.dir_lnk)
        self.broken_lnk_id = digest("user", self.broken_lnk)
        self.uwp_lnk_id = digest("user", self.uwp_lnk)

        self.shell = _FakeShell(self.user_dir, self.public_dir)
        self.shell.lnk_map[self.good_lnk] = (str(self.lnk_target_exe), False, False, True)
        self.shell.lnk_map[self.dir_lnk] = (str(self.lnk_target_dir), True, False, True)
        self.shell.lnk_map[self.broken_lnk] = (str(self.ext_dir / "MissingTarget.exe"), False, False, True)
        self.shell.lnk_map[self.uwp_lnk] = (None, False, True, True)

        self.picker = Mock(return_value=None)
        self.desktop = Desktop(self.shell, self.data_dir, picker=self.picker)
        self.launch_profiles = LaunchProfileManager(self.desktop, sleep=lambda _s: None)
        self.item_meta = ItemMetaManager(self.data_dir)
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
    # 1. item_meta.json persistence, validation, cleanup & isolation
    # ------------------------------------------------------------------

    def test_item_meta_crud_validation_empty_delete_corrupt_and_isolation(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        ws_path = self.data_dir / "workspace.json"
        hotkey_path = self.data_dir / "hotkey.json"
        appearance_path = self.data_dir / "appearance.json"
        profiles_path = self.data_dir / "launch_profiles.json"

        # Ensure workspace.json exists with schemaVersion=2
        self.assertTrue(self.api.assign_item(self.exe_id, "work")["ok"])
        ws_bytes = ws_path.read_bytes()
        self.assertEqual(json.loads(ws_bytes)["schemaVersion"], SCHEMA_VERSION)
        hotkey_bytes = b'{"enabled":true,"accelerator":"Alt+Space","focus_search":true}'
        appearance_bytes = b'{"theme":"deep_space","accent":null,"stardust_density":50,"soft_motion":true}'
        profiles_bytes = json.dumps(
            {"version": 1, "targets": {"work": {"item_ids": [self.exe_id], "delay_ms": 250}}}
        ).encode("utf-8")
        hotkey_path.write_bytes(hotkey_bytes)
        appearance_path.write_bytes(appearance_bytes)
        profiles_path.write_bytes(profiles_bytes)

        # First-time missing: zero write
        res_empty = self.api.get_item_meta()
        self.assertEqual(res_empty, dict(ok=True, data=dict(version=ITEM_META_VERSION, items={})))
        self.assertFalse(self.item_meta.path.exists())

        # Valid save trims whitespace and accepts exact boundary lengths (80 / 200)
        alias_80 = "A" * MAX_ALIAS_LENGTH
        note_200 = "备" * MAX_NOTE_LENGTH
        res_set = self.api.set_item_meta(
            {"item_id": self.exe_id, "alias": f"  {alias_80}  ", "note": f"\n {note_200} \t"}
        )
        self.assertTrue(res_set["ok"])
        self.assertEqual(res_set["data"]["item_id"], self.exe_id)
        self.assertEqual(res_set["data"]["alias"], alias_80)
        self.assertEqual(res_set["data"]["note"], note_200)
        self.assertEqual(
            res_set["data"]["items"],
            {self.exe_id: {"alias": alias_80, "note": note_200}},
        )

        # Verify on-disk JSON schema strictly matches contract
        on_disk = json.loads(self.item_meta.path.read_text(encoding="utf-8"))
        self.assertEqual(
            on_disk,
            {"version": 1, "items": {self.exe_id: {"alias": alias_80, "note": note_200}}},
        )

        # Other config files untouched byte-for-byte
        self.assertEqual(ws_path.read_bytes(), ws_bytes)
        self.assertEqual(hotkey_path.read_bytes(), hotkey_bytes)
        self.assertEqual(appearance_path.read_bytes(), appearance_bytes)
        self.assertEqual(profiles_path.read_bytes(), profiles_bytes)

        # Update second item with alias only (note=None -> "")
        res_second = self.api.set_item_meta(
            {"item_id": self.txt_id, "alias": "日常笔记", "note": None}
        )
        self.assertTrue(res_second["ok"])
        self.assertEqual(res_second["data"]["alias"], "日常笔记")
        self.assertEqual(res_second["data"]["note"], "")
        self.assertIn(self.exe_id, res_second["data"]["items"])
        self.assertEqual(res_second["data"]["items"][self.txt_id], {"alias": "日常笔记", "note": ""})

        # Partial update of note preserves existing alias
        res_partial = self.api.set_item_meta({"item_id": self.txt_id, "note": "第一行\n第二行"})
        self.assertTrue(res_partial["ok"])
        self.assertEqual(res_partial["data"]["alias"], "日常笔记")
        self.assertEqual(res_partial["data"]["note"], "第一行\n第二行")

        # Clearing both alias and note removes key cleanly from file
        res_clear = self.api.set_item_meta(
            {"item_id": self.txt_id, "alias": "   ", "note": None}
        )
        self.assertTrue(res_clear["ok"])
        self.assertEqual(res_clear["data"]["alias"], "")
        self.assertEqual(res_clear["data"]["note"], "")
        self.assertNotIn(self.txt_id, res_clear["data"]["items"])
        on_disk_after = json.loads(self.item_meta.path.read_text(encoding="utf-8"))
        self.assertNotIn(self.txt_id, on_disk_after["items"])
        self.assertIn(self.exe_id, on_disk_after["items"])

        # Length overflow and invalid types rejected with INVALID_ARGUMENT
        invalid_payloads = [
            {"item_id": "bad-id", "alias": "ok", "note": "ok"},
            {"item_id": self.exe_id},  # neither alias nor note
            {"item_id": self.exe_id, "alias": "x", "extra": 1},
            {"item_id": self.exe_id, "alias": "A" * (MAX_ALIAS_LENGTH + 1), "note": ""},
            {"item_id": self.exe_id, "alias": "", "note": "N" * (MAX_NOTE_LENGTH + 1)},
            {"item_id": self.exe_id, "alias": 123, "note": ""},
            {"item_id": self.exe_id, "alias": True, "note": ""},
            {"item_id": self.exe_id, "alias": "", "note": ["bad"]},
            {"item_id": self.exe_id, "alias": "bad\x00name", "note": ""},
            {"item_id": self.exe_id, "alias": "line1\nline2", "note": ""},
            {"item_id": self.exe_id, "alias": "", "note": "bad\x00note"},
        ]
        for payload in invalid_payloads:
            self._assert_err(self.api.set_item_meta(payload), "INVALID_ARGUMENT")

        # Corrupt item_meta.json degrades safely to default without clobbering bytes
        bad_blobs = [
            b"{corrupt-json",
            b"\xff\xfe\x00",
            b"[]",
            json.dumps({"version": 2, "items": {}}).encode("utf-8"),
            json.dumps({"version": True, "items": {}}).encode("utf-8"),
            json.dumps({"version": 1, "items": {}, "extra": 1}).encode("utf-8"),
            json.dumps({"version": 1, "items": []}).encode("utf-8"),
            json.dumps({"version": 1, "items": {"not-sha": {"alias": "a", "note": ""}}}).encode("utf-8"),
            json.dumps({"version": 1, "items": {self.exe_id: {"alias": 123, "note": ""}}}).encode("utf-8"),
            json.dumps({"version": 1, "items": {self.exe_id: {"alias": "x" * 81, "note": ""}}}).encode("utf-8"),
        ]
        for blob in bad_blobs:
            self.item_meta.path.write_bytes(blob)
            degraded = self.api.get_item_meta()
            self.assertEqual(degraded, dict(ok=True, data=dict(version=1, items={})))
            self.assertEqual(self.item_meta.path.read_bytes(), blob)

        # Atomic write failure leaves original bytes intact and zero .tmp artifacts
        self.assertTrue(
            self.api.set_item_meta({"item_id": self.exe_id, "alias": "工具", "note": "核心"})["ok"]
        )
        before_bytes = self.item_meta.path.read_bytes()
        with patch("backend.item_meta.os.replace", side_effect=PermissionError(r"C:\secret\locked")):
            self._assert_err(
                self.api.set_item_meta({"item_id": self.exe_id, "alias": "新名", "note": ""}),
                "ACCESS_DENIED",
            )
        self.assertEqual(self.item_meta.path.read_bytes(), before_bytes)
        self.assertFalse(list(self.data_dir.glob("*.tmp")))

        # Reparse point (junction) at item_meta.json degrades on read and fails on write
        self.item_meta.path.unlink()
        outside = self.base / "outside_meta_dir"
        outside.mkdir()
        subprocess.run(
            ["cmd", "/d", "/c", "mklink", "/J", str(self.item_meta.path), str(outside)],
            check=True,
            capture_output=True,
        )
        self.addCleanup(os.rmdir, self.item_meta.path)
        self.assertEqual(self.api.get_item_meta()["data"]["items"], {})
        self._assert_err(
            self.api.set_item_meta({"item_id": self.exe_id, "alias": "x", "note": ""}),
            "IO_ERROR",
        )

    # ------------------------------------------------------------------
    # 2. reveal_item_in_explorer, open_item_as_admin & copy_item_path
    # ------------------------------------------------------------------

    def test_reveal_admin_and_copy_path_bridge_semantics(self):
        # Before first get_workspace -> NOT_READY
        for fn in (
            self.api.reveal_item_in_explorer,
            self.api.open_item_as_admin,
            self.api.copy_item_path,
        ):
            self._assert_err(fn(self.exe_id), "NOT_READY")

        self.assertTrue(self.api.get_workspace()["ok"])

        # Add an external file and delete it to create a missing external item
        ext_live = self.ext_dir / "LiveDoc.pdf"
        ext_missing = self.ext_dir / "GoneApp.exe"
        ext_folder = self.ext_dir / "ExtFolder"
        ext_live.write_text("pdf", encoding="utf-8")
        ext_missing.write_bytes(b"MZ")
        ext_folder.mkdir()
        self.picker.return_value = [str(ext_live), str(ext_missing)]
        self.assertTrue(self.api.pick_external_items("work", "file")["ok"])
        self.picker.return_value = [str(ext_folder)]
        self.assertTrue(self.api.pick_external_items("work", "folder")["ok"])
        ext_live_id = digest("external", ext_live)
        ext_missing_id = digest("external", ext_missing)
        ext_folder_id = digest("external", ext_folder)
        ext_missing.unlink()
        self.assertTrue(self.api.get_workspace()["ok"])

        # --- reveal_item_in_explorer ---
        r_exe = self.api.reveal_item_in_explorer(self.exe_id)
        self.assertEqual(r_exe, dict(ok=True, data=dict(path=os.path.abspath(str(self.exe_file)))))
        r_folder = self.api.reveal_item_in_explorer(self.folder_id)
        self.assertEqual(r_folder, dict(ok=True, data=dict(path=os.path.abspath(str(self.folder_item)))))
        r_lnk = self.api.reveal_item_in_explorer(self.good_lnk_id)
        self.assertEqual(r_lnk, dict(ok=True, data=dict(path=os.path.abspath(str(self.lnk_target_exe)))))
        r_ext = self.api.reveal_item_in_explorer(ext_live_id)
        self.assertEqual(r_ext, dict(ok=True, data=dict(path=os.path.abspath(str(ext_live)))))

        self._assert_err(self.api.reveal_item_in_explorer(self.uwp_lnk_id), "UNSUPPORTED")
        self._assert_err(self.api.reveal_item_in_explorer(self.broken_lnk_id), "NOT_FOUND")
        self._assert_err(self.api.reveal_item_in_explorer(ext_missing_id), "NOT_FOUND")
        self._assert_err(self.api.reveal_item_in_explorer("f" * 64), "NOT_FOUND")
        self._assert_err(self.api.reveal_item_in_explorer("bad-id"), "INVALID_ARGUMENT")

        # --- open_item_as_admin ---
        a_exe = self.api.open_item_as_admin(self.exe_id)
        self.assertEqual(a_exe, dict(ok=True, data=dict(ok=True, cancelled=False)))
        self.assertEqual(self.shell.admin_opened[-1], self.exe_file)

        a_txt = self.api.open_item_as_admin(self.txt_id)
        self.assertEqual(a_txt, dict(ok=True, data=dict(ok=True, cancelled=False)))

        a_lnk = self.api.open_item_as_admin(self.good_lnk_id)
        self.assertEqual(a_lnk, dict(ok=True, data=dict(ok=True, cancelled=False)))
        self.assertEqual(self.shell.admin_opened[-1], self.good_lnk)

        # UAC cancelled response passthrough
        self.shell.admin_hook = lambda _p: dict(ok=False, cancelled=True)
        a_cancel = self.api.open_item_as_admin(ext_live_id)
        self.assertEqual(a_cancel, dict(ok=True, data=dict(ok=False, cancelled=True)))
        self.shell.admin_hook = None

        # Folder, folder shortcut, UWP, .url -> UNSUPPORTED
        for unsupported_id in (self.folder_id, self.dir_lnk_id, self.uwp_lnk_id, self.url_id, ext_folder_id):
            self._assert_err(self.api.open_item_as_admin(unsupported_id), "UNSUPPORTED")

        # Missing / broken / unknown -> NOT_FOUND
        for missing_id in (self.broken_lnk_id, ext_missing_id, "f" * 64):
            self._assert_err(self.api.open_item_as_admin(missing_id), "NOT_FOUND")

        # TOCTOU: file modified after scan rejected before UAC
        self.txt_file.write_text("tampered-content", encoding="utf-8")
        self._assert_err(self.api.open_item_as_admin(self.txt_id), "NOT_FOUND")

        # --- copy_item_path ---
        c_exe = self.api.copy_item_path(self.exe_id)
        self.assertEqual(c_exe, dict(ok=True, data=dict(path=str(self.exe_file), copied=True)))
        self.assertEqual(self.shell.copied[-1], str(self.exe_file))

        c_lnk = self.api.copy_item_path(self.good_lnk_id)
        self.assertEqual(c_lnk, dict(ok=True, data=dict(path=str(self.lnk_target_exe), copied=True)))

        # Missing external item still exposes its recorded local path for copy
        c_missing_ext = self.api.copy_item_path(ext_missing_id)
        self.assertEqual(c_missing_ext, dict(ok=True, data=dict(path=str(ext_missing), copied=True)))

        self._assert_err(self.api.copy_item_path(self.uwp_lnk_id), "UNSUPPORTED")
        self._assert_err(self.api.copy_item_path("f" * 64), "NOT_FOUND")
        self._assert_err(self.api.copy_item_path("../evil"), "INVALID_ARGUMENT")

        # Untrusted origin rejected with NOT_READY
        self.trusted = False
        for call in (
            lambda: self.api.get_item_meta(),
            lambda: self.api.set_item_meta({"item_id": self.exe_id, "alias": "a", "note": ""}),
            lambda: self.api.reveal_item_in_explorer(self.exe_id),
            lambda: self.api.open_item_as_admin(self.exe_id),
            lambda: self.api.copy_item_path(self.exe_id),
            lambda: self.api.relocate_missing_item({"item_id": ext_missing_id}),
            lambda: self.api.cleanup_missing_items(),
        ):
            self._assert_err(call(), "NOT_READY")

    # ------------------------------------------------------------------
    # 3. Native Windows helpers: Explorer, ShellExecuteW UAC & Clipboard
    # ------------------------------------------------------------------

    def test_windows_reveal_in_explorer_safe_args_and_no_shell_injection(self):
        captured = []

        def fake_popen(args, **kwargs):
            captured.append((args, kwargs))
            return Mock()

        tricky = self.ext_dir / "App & Demo; calc.exe"
        returned = reveal_in_explorer(tricky, popen=fake_popen)
        expected_abs = os.path.abspath(str(tricky))
        self.assertEqual(returned, expected_abs)
        self.assertEqual(len(captured), 1)
        args, kwargs = captured[0]
        self.assertIsInstance(args, list)
        self.assertTrue(args[0].lower().endswith("explorer.exe"))
        self.assertEqual(args[1], f"/select,{expected_abs}")
        self.assertIs(kwargs.get("shell"), False)

        with self.assertRaises(Failure) as ctx:
            reveal_in_explorer("C:\\bad\npath.exe", popen=fake_popen)
        self.assertEqual(ctx.exception.code, "INVALID_ARGUMENT")

    def test_windows_open_as_admin_shellexecute_params_and_uac_cancel(self):
        calls = []
        last_err = [0]

        class FakeShell32:
            def __init__(self, rc):
                self._rc = rc

            def ShellExecuteW(self, hwnd, verb, file_path, params, workdir, show):
                calls.append((hwnd, verb, file_path, params, workdir, show))
                return self._rc

        # Success (rc > 32)
        res_ok = open_as_admin(
            self.exe_file,
            shell32=FakeShell32(42),
            set_last_error=lambda v: last_err.__setitem__(0, v),
            get_last_error=lambda: last_err[0],
        )
        self.assertEqual(res_ok, dict(ok=True, cancelled=False))
        self.assertEqual(
            calls[-1],
            (
                None,
                "runas",
                os.path.abspath(str(self.exe_file)),
                None,
                os.path.dirname(os.path.abspath(str(self.exe_file))),
                SW_SHOWNORMAL,
            ),
        )

        # UAC cancelled by user (rc == 5 and GetLastError == ERROR_CANCELLED = 1223)
        res_cancel = open_as_admin(
            self.exe_file,
            shell32=FakeShell32(5),
            set_last_error=lambda _v: None,
            get_last_error=lambda: ERROR_CANCELLED,
        )
        self.assertEqual(res_cancel, dict(ok=False, cancelled=True))

        # Access denied (rc == 5 and GetLastError != 1223)
        with self.assertRaises(Failure) as ctx_denied:
            open_as_admin(
                self.exe_file,
                shell32=FakeShell32(5),
                set_last_error=lambda _v: None,
                get_last_error=lambda: 5,
            )
        self.assertEqual(ctx_denied.exception.code, "ACCESS_DENIED")

        # File not found (rc == 2)
        with self.assertRaises(Failure) as ctx_missing:
            open_as_admin(
                self.exe_file,
                shell32=FakeShell32(2),
                set_last_error=lambda _v: None,
                get_last_error=lambda: 2,
            )
        self.assertEqual(ctx_missing.exception.code, "NOT_FOUND")

        # Other ShellExecute error (rc == 31 SE_ERR_NOASSOC)
        with self.assertRaises(Failure) as ctx_fail:
            open_as_admin(
                self.exe_file,
                shell32=FakeShell32(31),
                set_last_error=lambda _v: None,
                get_last_error=lambda: 0,
            )
        self.assertEqual(ctx_fail.exception.code, "LAUNCH_FAILED")

        # Real shell32 binding sanity check (no process launched)
        real_shell32 = ctypes.WinDLL("shell32", use_last_error=True)
        bound = _bind_shell_execute(real_shell32)
        self.assertEqual(len(bound.argtypes), 6)

    def test_windows_clipboard_retry_unicode_and_zero_handle_leak_on_errors(self):
        class FakeClipboardEnv:
            def __init__(self, *, open_failures=0, fail_empty=False, fail_alloc=False,
                         fail_lock=False, fail_memmove=False, fail_set=False):
                self.open_failures = open_failures
                self.fail_empty = fail_empty
                self.fail_alloc = fail_alloc
                self.fail_lock = fail_lock
                self.fail_memmove = fail_memmove
                self.fail_set = fail_set
                self.clipboard_open = False
                self.open_calls = 0
                self.close_calls = 0
                self.alloc_handles = {}
                self.locked_handles = set()
                self.freed_handles = set()
                self.clipboard_data = None
                self._next_handle = 1000

            def OpenClipboard(self, hwnd):
                self.open_calls += 1
                if self.open_calls <= self.open_failures:
                    return 0
                self.clipboard_open = True
                return 1

            def EmptyClipboard(self):
                assert self.clipboard_open
                return 0 if self.fail_empty else 1

            def SetClipboardData(self, fmt, handle):
                assert self.clipboard_open
                assert fmt == CF_UNICODETEXT
                assert handle not in self.locked_handles
                if self.fail_set:
                    return 0
                self.clipboard_data = bytes(self.alloc_handles[handle])
                return handle

            def CloseClipboard(self):
                assert self.clipboard_open
                self.clipboard_open = False
                self.close_calls += 1
                return 1

            def GlobalAlloc(self, flags, size):
                assert flags == GMEM_MOVEABLE
                if self.fail_alloc:
                    return 0
                h = self._next_handle
                self._next_handle += 1
                self.alloc_handles[h] = bytearray(size)
                return h

            def GlobalLock(self, handle):
                if self.fail_lock:
                    return 0
                self.locked_handles.add(handle)
                return handle  # Use handle as synthetic pointer

            def GlobalUnlock(self, handle):
                self.locked_handles.remove(handle)
                return 1

            def GlobalFree(self, handle):
                assert handle not in self.locked_handles
                self.freed_handles.add(handle)
                return 0

            def memmove(self, ptr, data, size):
                if self.fail_memmove:
                    raise OSError("memmove boom")
                self.alloc_handles[ptr][:size] = data[:size]

        # 1. Transient OpenClipboard contention succeeds on retry with Unicode path & zero leak
        env_ok = FakeClipboardEnv(open_failures=2)
        sleeps = []
        sample_path = r"D:\文档\宇宙盒子\Tool.exe"
        ok = copy_text_to_clipboard(
            sample_path,
            retries=5,
            retry_delay=0.01,
            sleep=sleeps.append,
            user32=env_ok,
            kernel32=env_ok,
            memmove=env_ok.memmove,
        )
        self.assertTrue(ok)
        self.assertEqual(env_ok.open_calls, 3)
        self.assertEqual(len(sleeps), 2)
        self.assertFalse(env_ok.clipboard_open)
        self.assertEqual(env_ok.close_calls, 1)
        self.assertEqual(env_ok.locked_handles, set())
        # Once SetClipboardData succeeds, OS owns handle -> GlobalFree must NOT be called
        self.assertEqual(env_ok.freed_handles, set())
        self.assertEqual(env_ok.clipboard_data, sample_path.encode("utf-16-le") + b"\x00\x00")

        # 2. All OpenClipboard retries exhausted -> IO_ERROR, CloseClipboard never called
        env_busy = FakeClipboardEnv(open_failures=10)
        with self.assertRaises(Failure) as ctx_busy:
            copy_text_to_clipboard(
                "x", retries=3, retry_delay=0, sleep=lambda _s: None,
                user32=env_busy, kernel32=env_busy, memmove=env_busy.memmove,
            )
        self.assertEqual(ctx_busy.exception.code, "IO_ERROR")
        self.assertEqual(env_busy.open_calls, 3)
        self.assertEqual(env_busy.close_calls, 0)

        # 3. Every post-Open failure releases clipboard handle AND frees un-transferred HGLOBAL
        for flags, expect_free in (
            (dict(fail_empty=True), False),
            (dict(fail_alloc=True), False),
            (dict(fail_lock=True), True),
            (dict(fail_memmove=True), True),
            (dict(fail_set=True), True),
        ):
            env_err = FakeClipboardEnv(**flags)
            with self.assertRaises((Failure, OSError)):
                copy_text_to_clipboard(
                    sample_path, retries=1, retry_delay=0, sleep=lambda _s: None,
                    user32=env_err, kernel32=env_err, memmove=env_err.memmove,
                )
            self.assertFalse(env_err.clipboard_open, f"clipboard leaked for {flags}")
            self.assertEqual(env_err.close_calls, 1, f"CloseClipboard missed for {flags}")
            self.assertEqual(env_err.locked_handles, set(), f"GlobalUnlock missed for {flags}")
            if expect_free:
                self.assertEqual(
                    env_err.freed_handles,
                    set(env_err.alloc_handles.keys()),
                    f"GlobalFree missed for {flags}",
                )

        # 4. Real user32/kernel32 ctypes binding sanity check (does not touch live clipboard)
        real_user32 = ctypes.WinDLL("user32", use_last_error=True)
        real_kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        _bind_clipboard_apis(real_user32, real_kernel32)
        self.assertEqual(len(real_user32.SetClipboardData.argtypes), 2)
        self.assertEqual(len(real_kernel32.GlobalAlloc.argtypes), 2)

    # ------------------------------------------------------------------
    # 4. relocate_missing_item: in-place item_id preservation & dialogs
    # ------------------------------------------------------------------

    def test_relocate_missing_external_item_preserves_id_planet_pin_profile_and_meta(self):
        self.assertTrue(self.api.get_workspace()["ok"])

        old_file = self.ext_dir / "OldTool.exe"
        old_folder = self.ext_dir / "OldWorkspace"
        other_ext = self.ext_dir / "Other.txt"
        old_file.write_bytes(b"MZ")
        old_folder.mkdir()
        other_ext.write_text("other", encoding="utf-8")

        self.picker.return_value = [str(old_file), str(other_ext)]
        self.assertTrue(self.api.pick_external_items("work", "file")["ok"])
        self.picker.return_value = [str(old_folder)]
        self.assertTrue(self.api.pick_external_items("tools", "folder")["ok"])

        file_id = digest("external", old_file)
        folder_id = digest("external", old_folder)
        other_id = digest("external", other_ext)

        # Pin, configure launch profile, and set item_meta on the external file
        self.assertTrue(self.api.set_pinned("item", file_id, True)["ok"])
        self.assertTrue(
            self.api.set_launch_profile({"target_id": "work", "item_ids": [file_id], "delay_ms": 150})["ok"]
        )
        self.assertTrue(
            self.api.set_item_meta({"item_id": file_id, "alias": "主力工具", "note": "每日必开"})["ok"]
        )

        # Simulate files moving to new locations
        new_file = self.reloc_dir / "NewToolV2.exe"
        new_folder = self.reloc_dir / "NewWorkspaceV2"
        old_file.rename(new_file)
        old_folder.rename(new_folder)

        ws_missing = self.api.get_workspace()
        by_id_missing = {i["id"]: i for i in ws_missing["data"]["items"]}
        self.assertTrue(by_id_missing[file_id]["missing"])
        self.assertTrue(by_id_missing[folder_id]["missing"])
        orig_pin_order = by_id_missing[file_id]["pinOrder"]

        # Desktop item relocation -> UNSUPPORTED
        self._assert_err(
            self.api.relocate_missing_item({"item_id": self.exe_id, "new_path": str(new_file)}),
            "UNSUPPORTED",
        )
        self._assert_err(
            self.api.relocate_missing_item({"item_id": self.broken_lnk_id, "new_path": str(new_file)}),
            "UNSUPPORTED",
        )
        # Unknown valid sha -> NOT_FOUND
        self._assert_err(
            self.api.relocate_missing_item({"item_id": "e" * 64, "new_path": str(new_file)}),
            "NOT_FOUND",
        )

        # Validation failures: nonexistent, UNC, relative, type mismatch, duplicate, junction
        self._assert_err(
            self.api.relocate_missing_item({"item_id": file_id, "new_path": str(self.reloc_dir / "nope.exe")}),
            "NOT_FOUND",
        )
        self._assert_err(
            self.api.relocate_missing_item({"item_id": file_id, "new_path": r"\\server\share\a.exe"}),
            "INVALID_ARGUMENT",
        )
        self._assert_err(
            self.api.relocate_missing_item({"item_id": file_id, "new_path": "relative.exe"}),
            "INVALID_ARGUMENT",
        )
        self._assert_err(
            self.api.relocate_missing_item({"item_id": file_id, "new_path": str(new_folder)}),
            "INVALID_ARGUMENT",
        )
        self._assert_err(
            self.api.relocate_missing_item({"item_id": folder_id, "new_path": str(new_file)}),
            "INVALID_ARGUMENT",
        )
        self._assert_err(
            self.api.relocate_missing_item({"item_id": file_id, "new_path": str(other_ext)}),
            "DUPLICATE_ITEM",
        )
        junc = self.reloc_dir / "junc_dir"
        subprocess.run(
            ["cmd", "/d", "/c", "mklink", "/J", str(junc), str(new_folder)],
            check=True,
            capture_output=True,
        )
        self.addCleanup(os.rmdir, junc)
        self._assert_err(
            self.api.relocate_missing_item({"item_id": folder_id, "new_path": str(junc)}),
            "UNSUPPORTED",
        )

        # Picker cancelled -> { cancelled: True }, zero changes notification
        changes_before = self.changes
        self.picker.reset_mock()
        self.picker.return_value = None
        res_cancel = self.api.relocate_missing_item({"item_id": file_id})
        self.assertEqual(res_cancel, dict(ok=True, data=dict(cancelled=True)))
        self.picker.assert_called_once_with("file")
        self.assertEqual(self.changes, changes_before)

        # Relocate missing file with explicit new_path
        res_reloc_file = self.api.relocate_missing_item(
            {"item_id": file_id, "new_path": str(new_file)}
        )
        self.assertTrue(res_reloc_file["ok"])
        rdata = res_reloc_file["data"]
        self.assertFalse(rdata["cancelled"])
        self.assertEqual(rdata["item_id"], file_id)
        self.assertEqual(rdata["path"], str(new_file))
        self.assertEqual(rdata["snapshot"]["schemaVersion"], SCHEMA_VERSION)
        self.assertEqual(self.changes, changes_before + 1)

        by_id_after = {i["id"]: i for i in rdata["snapshot"]["items"]}
        reloc_item = by_id_after[file_id]
        self.assertEqual(reloc_item["name"], "NewToolV2.exe")
        self.assertEqual(reloc_item["iconUrl"], "data:image/png;base64,NewToolV2.exe")
        self.assertIs(reloc_item["missing"], False)
        self.assertEqual(reloc_item["targetId"], "work")
        self.assertTrue(reloc_item["pinned"])
        self.assertEqual(reloc_item["pinOrder"], orig_pin_order)

        # Launch profile & item_meta preserved for the same item_id
        self.assertEqual(
            self.api.get_launch_profiles()["data"]["targets"]["work"]["item_ids"],
            [file_id],
        )
        self.assertEqual(
            self.api.get_item_meta()["data"]["items"][file_id],
            {"alias": "主力工具", "note": "每日必开"},
        )

        # Launch, group launch, reveal, and copy_path all work on the relocated item_id!
        self.shell.opened.clear()
        self.assertTrue(self.api.launch_item(file_id)["ok"])
        self.assertEqual(self.shell.opened, [new_file])
        self.shell.opened.clear()
        group_res = self.api.launch_target_group({"target_id": "work"})
        self.assertTrue(group_res["ok"])
        self.assertEqual(group_res["data"]["launched"], 1)
        self.assertEqual(self.shell.opened, [new_file])
        self.assertEqual(
            self.api.copy_item_path(file_id)["data"]["path"],
            str(new_file),
        )

        # Relocate missing folder via native picker ("folder" mode)
        self.picker.reset_mock()
        self.picker.return_value = [str(new_folder)]
        res_reloc_dir = self.api.relocate_missing_item({"item_id": folder_id})
        self.assertTrue(res_reloc_dir["ok"])
        self.picker.assert_called_once_with("folder")
        self.assertFalse(res_reloc_dir["data"]["cancelled"])
        self.assertEqual(res_reloc_dir["data"]["item_id"], folder_id)
        self.assertEqual(res_reloc_dir["data"]["path"], str(new_folder))
        dir_item = next(i for i in res_reloc_dir["data"]["snapshot"]["items"] if i["id"] == folder_id)
        self.assertEqual(dir_item["name"], "NewWorkspaceV2")
        self.assertEqual(dir_item["targetId"], "tools")
        self.assertIs(dir_item["missing"], False)

        # Re-picking the relocated file must be rejected as duplicate
        self.picker.return_value = [str(new_file)]
        self._assert_err(self.api.pick_external_items("work", "file"), "DUPLICATE_ITEM")

        # Fresh Desktop instance loads relocated workspace.json (schemaVersion=2) cleanly
        ws_json = json.loads((self.data_dir / "workspace.json").read_text(encoding="utf-8"))
        self.assertEqual(ws_json["schemaVersion"], SCHEMA_VERSION)
        fresh_desktop = Desktop(self.shell, self.data_dir, picker=self.picker)
        fresh_snap = fresh_desktop.scan()
        fresh_by_id = {i["id"]: i for i in fresh_snap["items"]}
        self.assertEqual(fresh_by_id[file_id]["name"], "NewToolV2.exe")
        self.assertIs(fresh_by_id[file_id]["missing"], False)
        self.assertEqual(fresh_by_id[folder_id]["name"], "NewWorkspaceV2")
        self.assertIs(fresh_by_id[folder_id]["missing"], False)
        self.assertIn(other_id, fresh_by_id)

    # ------------------------------------------------------------------
    # 5. cleanup_missing_items: config-only cleanup, zero disk deletion
    # ------------------------------------------------------------------

    def test_cleanup_missing_items_never_deletes_disk_files_and_prunes_dangling_refs(self):
        self.assertTrue(self.api.get_workspace()["ok"])

        ext_live = self.ext_dir / "KeepMe.txt"
        ext_miss_1 = self.ext_dir / "MissingOne.exe"
        ext_miss_2 = self.ext_dir / "MissingTwo.pdf"
        ext_live.write_text("do-not-delete-me", encoding="utf-8")
        ext_miss_1.write_bytes(b"MZ")
        ext_miss_2.write_text("pdf", encoding="utf-8")

        self.picker.return_value = [str(ext_live), str(ext_miss_1), str(ext_miss_2)]
        self.assertTrue(self.api.pick_external_items("work", "file")["ok"])
        ext_live_id = digest("external", ext_live)
        ext_miss_1_id = digest("external", ext_miss_1)
        ext_miss_2_id = digest("external", ext_miss_2)

        # Assign desktop items, pin items, configure launch profile & item_meta
        self.assertTrue(self.api.assign_item(self.exe_id, "work")["ok"])
        self.assertTrue(self.api.assign_item(self.broken_lnk_id, "work")["ok"])
        self.assertTrue(self.api.set_pinned("item", ext_miss_1_id, True)["ok"])
        self.assertTrue(self.api.set_pinned("item", ext_live_id, True)["ok"])
        self.assertTrue(
            self.api.set_launch_profile(
                {
                    "target_id": "work",
                    "item_ids": [self.exe_id, ext_miss_1_id, ext_live_id, ext_miss_2_id],
                    "delay_ms": 300,
                }
            )["ok"]
        )
        self.assertTrue(
            self.api.set_item_meta({"item_id": ext_miss_1_id, "alias": "失联1", "note": "待删"})["ok"]
        )
        self.assertTrue(
            self.api.set_item_meta({"item_id": ext_miss_2_id, "alias": "失联2", "note": "待删"})["ok"]
        )
        self.assertTrue(
            self.api.set_item_meta({"item_id": ext_live_id, "alias": "存活", "note": "保留"})["ok"]
        )

        # Record real disk stats for files that MUST NEVER be deleted or touched
        live_before = ext_live.lstat()
        exe_before = self.exe_file.lstat()
        broken_lnk_before = self.broken_lnk.lstat()

        # Make ext_miss_1 and ext_miss_2 disappear on disk
        ext_miss_1.unlink()
        ext_miss_2.unlink()

        # Partial cleanup with mixed IDs: only confirmed missing external IDs removed
        unknown_sha = "c" * 64
        res_partial = self.api.cleanup_missing_items(
            {
                "item_ids": [
                    ext_miss_1_id,
                    ext_live_id,
                    self.exe_id,
                    self.broken_lnk_id,  # missing desktop .lnk must NOT be removed
                    unknown_sha,
                    ext_miss_1_id,  # duplicate in request
                ]
            }
        )
        self.assertTrue(res_partial["ok"])
        pdata = res_partial["data"]
        self.assertEqual(pdata["removed_ids"], [ext_miss_1_id])
        self.assertEqual(pdata["removed_count"], 1)
        self.assertEqual(
            pdata["skipped_ids"],
            [ext_live_id, self.exe_id, self.broken_lnk_id, unknown_sha],
        )

        partial_ids = {i["id"] for i in pdata["snapshot"]["items"]}
        self.assertNotIn(ext_miss_1_id, partial_ids)
        self.assertIn(ext_miss_2_id, partial_ids)
        self.assertIn(ext_live_id, partial_ids)
        self.assertIn(self.broken_lnk_id, partial_ids)

        # Verify workspace.json, launch_profiles.json, and item_meta.json pruned ext_miss_1_id only
        ws_after_1 = json.loads((self.data_dir / "workspace.json").read_text(encoding="utf-8"))
        self.assertEqual(ws_after_1["schemaVersion"], SCHEMA_VERSION)
        self.assertNotIn(ext_miss_1_id, ws_after_1["externalItems"])
        self.assertNotIn(ext_miss_1_id, ws_after_1["assignments"])
        self.assertNotIn(ext_miss_1_id, ws_after_1["pinnedItems"])
        self.assertIn(ext_live_id, ws_after_1["pinnedItems"])

        self.assertEqual(
            self.api.get_launch_profiles()["data"]["targets"]["work"]["item_ids"],
            [self.exe_id, ext_live_id, ext_miss_2_id],
        )
        meta_after_1 = self.api.get_item_meta()["data"]["items"]
        self.assertNotIn(ext_miss_1_id, meta_after_1)
        self.assertIn(ext_miss_2_id, meta_after_1)
        self.assertIn(ext_live_id, meta_after_1)

        # Full cleanup (no payload) removes remaining missing external item ext_miss_2_id
        res_all = self.api.cleanup_missing_items()
        self.assertTrue(res_all["ok"])
        adata = res_all["data"]
        self.assertEqual(adata["removed_ids"], [ext_miss_2_id])
        self.assertEqual(adata["removed_count"], 1)
        self.assertEqual(adata["skipped_ids"], [])
        all_ids = {i["id"] for i in adata["snapshot"]["items"]}
        self.assertNotIn(ext_miss_2_id, all_ids)
        self.assertIn(ext_live_id, all_ids)
        self.assertIn(self.broken_lnk_id, all_ids)

        self.assertEqual(
            self.api.get_launch_profiles()["data"]["targets"]["work"]["item_ids"],
            [self.exe_id, ext_live_id],
        )
        self.assertEqual(
            self.api.get_item_meta()["data"]["items"],
            {ext_live_id: {"alias": "存活", "note": "保留"}},
        )

        # Calling cleanup again with nothing missing performs zero mutations and returns 0
        changes_before = self.changes
        res_noop = self.api.cleanup_missing_items({})
        self.assertTrue(res_noop["ok"])
        self.assertEqual(res_noop["data"]["removed_ids"], [])
        self.assertEqual(res_noop["data"]["removed_count"], 0)
        self.assertEqual(res_noop["data"]["skipped_ids"], [])
        self.assertEqual(self.changes, changes_before)

        # Real files on disk were NEVER deleted or modified!
        self.assertTrue(ext_live.is_file())
        self.assertEqual(ext_live.read_text(encoding="utf-8"), "do-not-delete-me")
        self.assertEqual(ext_live.lstat().st_ino, live_before.st_ino)
        self.assertTrue(self.exe_file.is_file())
        self.assertEqual(self.exe_file.lstat().st_ino, exe_before.st_ino)
        self.assertTrue(self.broken_lnk.is_file())
        self.assertEqual(self.broken_lnk.lstat().st_ino, broken_lnk_before.st_ino)

        # Invalid cleanup payloads rejected
        for bad in (
            {"unknown": 1},
            {"item_ids": "not-a-list"},
            {"item_ids": ["bad-id"]},
            {"item_ids": [123]},
        ):
            self._assert_err(self.api.cleanup_missing_items(bad), "INVALID_ARGUMENT")

    def test_cleanup_missing_items_zero_write_on_absent_aux_files(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        gone = self.ext_dir / "TempGone.txt"
        gone.write_text("bye", encoding="utf-8")
        self.picker.return_value = [str(gone)]
        self.assertTrue(self.api.pick_external_items("work", "file")["ok"])
        gone.unlink()

        self.assertFalse(self.launch_profiles.path.exists())
        self.assertFalse(self.item_meta.path.exists())

        res = self.api.cleanup_missing_items()
        self.assertTrue(res["ok"])
        self.assertEqual(res["data"]["removed_count"], 1)
        # Neither launch_profiles.json nor item_meta.json should be created if absent
        self.assertFalse(self.launch_profiles.path.exists())
        self.assertFalse(self.item_meta.path.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
