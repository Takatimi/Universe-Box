"""Offline independent QA regression tests for Universe Box M1 (Python 3.12 stdlib only).

Exports the target baseline commit (`master`, verified against 9853a4f) via
`git archive` into an isolated `$env:TEMP` directory, tests backend bridge
permissions, navigation/origin isolation, and file security boundaries without
touching the real Windows Desktop or mutating workspace product files, and
cleans up all temporary files automatically.
"""

from __future__ import annotations

import http.client
import importlib
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

REPO_ROOT = Path(__file__).resolve().parents[2]
TARGET_REF = os.environ.get("UBOX_QA_TARGET_REF", "9853a4f")


class FakeShell:
    """In-memory / temp-dir shell adapter for isolated desktop security testing."""

    def __init__(self, user_dir: Path, public_dir: Path):
        self._roots = {"user": user_dir, "public": public_dir}
        self.opened: list[Path] = []
        self.icon_calls: list[Path] = []
        self.check_hook = None
        self.open_hook = None
        self.icon_hook = None

    def roots(self) -> dict[str, Path]:
        return dict(self._roots)

    def icon(self, path: Path) -> str | None:
        self.icon_calls.append(path)
        if self.icon_hook:
            return self.icon_hook(path)
        # Distinct deterministic icon per full path to verify dual-desktop isolation.
        tag = f"{path.parent.name}:{path.name}".encode("utf-8").hex()
        return f"data:image/png;base64,{tag}"

    def check(self, path: Path) -> None:
        if self.check_hook:
            self.check_hook(path)

    def open(self, path: Path) -> None:
        if self.open_hook:
            self.open_hook(path)
        self.opened.append(path)


class M1SecurityAndBridgeQA(unittest.TestCase):
    """Independent QA suite verifying M1 bridge permissions, navigation, and file security."""

    _tmp_archive_dir: tempfile.TemporaryDirectory[str]
    _export_root: Path
    _resolved_sha: str
    _backend_bridge = None
    _backend_navigation = None
    _backend_service = None
    _backend_ui = None
    _backend_windows = None

    @classmethod
    def setUpClass(cls) -> None:
        cls._resolved_sha = subprocess.check_output(
            ["git", "rev-parse", "--short", TARGET_REF],
            cwd=REPO_ROOT,
            text=True,
        ).strip()

        cls._tmp_archive_dir = tempfile.TemporaryDirectory(prefix="ubox-qa-m1-archive-")
        export_root = Path(cls._tmp_archive_dir.name) / f"src-{cls._resolved_sha}"
        archive_zip = Path(cls._tmp_archive_dir.name) / "target.zip"

        subprocess.run(
            ["git", "archive", "--format=zip", "-o", str(archive_zip), TARGET_REF],
            cwd=REPO_ROOT,
            check=True,
            capture_output=True,
        )
        with zipfile.ZipFile(archive_zip) as zf:
            zf.extractall(export_root)
        archive_zip.unlink()

        cls._export_root = export_root
        sys.path.insert(0, str(export_root))

        # Ensure clean import from the archived snapshot only.
        for mod_name in list(sys.modules):
            if mod_name == "backend" or mod_name.startswith("backend."):
                del sys.modules[mod_name]

        cls._backend_bridge = importlib.import_module("backend.bridge")
        cls._backend_navigation = importlib.import_module("backend.navigation")
        cls._backend_service = importlib.import_module("backend.service")
        cls._backend_ui = importlib.import_module("backend.ui")
        cls._backend_windows = importlib.import_module("backend.windows")

    @classmethod
    def tearDownClass(cls) -> None:
        if str(cls._export_root) in sys.path:
            sys.path.remove(str(cls._export_root))
        for mod_name in list(sys.modules):
            if mod_name == "backend" or mod_name.startswith("backend."):
                del sys.modules[mod_name]
        cls._tmp_archive_dir.cleanup()

    def setUp(self) -> None:
        self._work_tmp = tempfile.TemporaryDirectory(prefix="ubox-qa-m1-case-")
        self.base = Path(self._work_tmp.name)
        self.user_desktop = self.base / "user_desktop"
        self.public_desktop = self.base / "public_desktop"
        self.outside_dir = self.base / "outside_secret"
        self.data_dir = self.base / "appdata"
        for d in (self.user_desktop, self.public_desktop, self.outside_dir, self.data_dir):
            d.mkdir(parents=True, exist_ok=True)
        self.shell = FakeShell(self.user_desktop, self.public_desktop)
        self.desktop = self._backend_service.Desktop(self.shell, self.data_dir)
        self.trusted_flag = True
        self.changed_count = 0
        self.sync_event = threading.Event()
        self.api = self._backend_bridge.Api(
            self.desktop,
            lambda: self.trusted_flag,
            self._on_changed,
            self.sync_event,
        )

    def tearDown(self) -> None:
        self._work_tmp.cleanup()

    def _on_changed(self) -> None:
        self.changed_count += 1

    def _assert_sanitized_error(self, response: dict, expected_code: str) -> None:
        self.assertIsInstance(response, dict)
        self.assertEqual(response.get("ok"), False)
        self.assertNotIn("data", response)
        err = response.get("error")
        self.assertIsInstance(err, dict)
        self.assertEqual(err.get("code"), expected_code)
        msg = err.get("message")
        self.assertIsInstance(msg, str)
        self.assertTrue(len(msg) > 0)
        for forbidden in ("\\", ":/", "Traceback", "File \"", str(self.base), "SecretUser"):
            self.assertNotIn(forbidden, msg)

    # ------------------------------------------------------------------
    # 1. Bridge surface, positional argument fuzzing & error sanitization
    # ------------------------------------------------------------------

    def test_api_public_surface_whitelist(self) -> None:
        public_attrs = {name for name in dir(self.api) if not name.startswith("_")}
        self.assertEqual(public_attrs, {"get_workspace", "assign_item", "launch_item"})

    def test_positional_args_missing_extra_and_bad_types(self) -> None:
        (self.user_desktop / "App.txt").write_text("demo", encoding="utf-8")
        ws = self.api.get_workspace()
        self.assertTrue(ws["ok"])
        valid_id = ws["data"]["items"][0]["id"]

        bad_calls = [
            lambda: self.api.get_workspace("extra"),
            lambda: self.api.get_workspace(None),
            lambda: self.api.assign_item(),
            lambda: self.api.assign_item(valid_id),  # missing targetId
            lambda: self.api.assign_item(valid_id, "work", "extra"),
            lambda: self.api.assign_item(123, "work"),
            lambda: self.api.assign_item(None, "work"),
            lambda: self.api.assign_item(valid_id, 123),
            lambda: self.api.assign_item(valid_id, ["work"]),
            lambda: self.api.launch_item(),
            lambda: self.api.launch_item(valid_id, "extra"),
            lambda: self.api.launch_item(None),
            lambda: self.api.launch_item(42),
            lambda: self.api.launch_item({"itemId": valid_id}),
        ]
        for call in bad_calls:
            self._assert_sanitized_error(call(), "INVALID_ARGUMENT")
        self.assertEqual(self.shell.opened, [])

    def test_untrusted_origin_rejected_with_not_ready(self) -> None:
        (self.user_desktop / "App.txt").write_text("demo", encoding="utf-8")
        ws = self.api.get_workspace()
        valid_id = ws["data"]["items"][0]["id"]

        self.trusted_flag = False
        self._assert_sanitized_error(self.api.get_workspace(), "NOT_READY")
        self._assert_sanitized_error(self.api.assign_item(valid_id, "work"), "NOT_READY")
        self._assert_sanitized_error(self.api.launch_item(valid_id), "NOT_READY")
        self.assertEqual(self.shell.opened, [])

    def test_error_sanitization_blocks_paths_and_tracebacks(self) -> None:
        (self.user_desktop / "Secret.txt").write_text("x", encoding="utf-8")
        ws = self.api.get_workspace()
        valid_id = ws["data"]["items"][0]["id"]

        self.shell.open_hook = lambda p: (_ for _ in ()).throw(
            PermissionError(r"C:\Users\SecretUser\Desktop\Secret.txt")
        )
        self._assert_sanitized_error(self.api.launch_item(valid_id), "ACCESS_DENIED")

        self.shell.open_hook = lambda p: (_ for _ in ()).throw(
            OSError(r"D:\Private\Secret.txt failed")
        )
        self._assert_sanitized_error(self.api.launch_item(valid_id), "LAUNCH_FAILED")

        self.shell.open_hook = lambda p: (_ for _ in ()).throw(
            RuntimeError(r"Traceback C:\Windows\System32\boom")
        )
        self._assert_sanitized_error(self.api.launch_item(valid_id), "INTERNAL")

    # ------------------------------------------------------------------
    # 2. Navigation guards, loopback origin isolation & CustomEvent dispatch
    # ------------------------------------------------------------------

    def test_navigation_guards_block_external_frames_and_popups(self) -> None:
        class EventSlot:
            def __init__(self):
                self.handlers = []

            def __iadd__(self, fn):
                self.handlers.append(fn)
                return self

        core = SimpleNamespace(
            NavigationStarting=EventSlot(),
            FrameNavigationStarting=EventSlot(),
            NewWindowRequested=EventSlot(),
            Settings=SimpleNamespace(AreDefaultContextMenusEnabled=True),
        )
        app_url = "http://127.0.0.1:54321/token/index.html"
        self._backend_navigation.restrict_navigation(core, app_url)

        self.assertFalse(core.Settings.AreDefaultContextMenusEnabled)

        same_nav = SimpleNamespace(Uri=app_url, Cancel=False)
        core.NavigationStarting.handlers[0](None, same_nav)
        self.assertFalse(same_nav.Cancel)

        ext_nav = SimpleNamespace(Uri="https://evil.example/phish", Cancel=False)
        core.NavigationStarting.handlers[0](None, ext_nav)
        self.assertTrue(ext_nav.Cancel)

        file_nav = SimpleNamespace(Uri="file:///C:/Windows/win.ini", Cancel=False)
        core.NavigationStarting.handlers[0](None, file_nav)
        self.assertTrue(file_nav.Cancel)

        frame_nav = SimpleNamespace(Uri=app_url, Cancel=False)
        core.FrameNavigationStarting.handlers[0](None, frame_nav)
        self.assertTrue(frame_nav.Cancel)

        popup = SimpleNamespace(Uri="https://evil.example", Handled=False)
        core.NewWindowRequested.handlers[0](None, popup)
        self.assertTrue(popup.Handled)

    def test_loopback_origin_headers_and_path_isolation(self) -> None:
        dist = self.base / "dist"
        (dist / "assets").mkdir(parents=True)
        (dist / "index.html").write_text("<!doctype html><html></html>", encoding="utf-8")
        (dist / "assets" / "app.js").write_text("console.log(1)", encoding="utf-8")

        with self._backend_ui.serve(dist) as url:
            parts = urlsplit(url)
            conn = http.client.HTTPConnection(parts.hostname, parts.port, timeout=3)
            try:
                conn.request("GET", parts.path, headers={"Host": parts.netloc})
                resp = conn.getresponse()
                resp.read()
                self.assertEqual(resp.status, 200)
                csp = resp.getheader("Content-Security-Policy") or ""
                self.assertIn("default-src 'none'", csp)
                self.assertIn("frame-ancestors 'none'", csp)
                self.assertEqual(resp.getheader("X-Content-Type-Options"), "nosniff")
                self.assertEqual(resp.getheader("Cache-Control"), "no-store")

                # Wrong Host header rejected
                conn.request("GET", parts.path, headers={"Host": "evil.example"})
                resp_host = conn.getresponse()
                resp_host.read()
                self.assertEqual(resp_host.status, 404)

                # Wrong token prefix rejected
                conn.request("GET", "/wrong/index.html", headers={"Host": parts.netloc})
                resp_prefix = conn.getresponse()
                resp_prefix.read()
                self.assertEqual(resp_prefix.status, 404)

                # Traversal rejected
                prefix = parts.path.rsplit("/", 1)[0]
                conn.request("GET", f"{prefix}/../index.html", headers={"Host": parts.netloc})
                resp_trav = conn.getresponse()
                resp_trav.read()
                self.assertEqual(resp_trav.status, 404)
            finally:
                conn.close()

    def test_dispatch_custom_event_payloads(self) -> None:
        scripts: list[str] = []
        fake_win = SimpleNamespace(run_js=lambda code: scripts.append(code))
        self._backend_bridge.dispatch(fake_win, "window-visibility-changed", {"visible": False})
        self._backend_bridge.dispatch(fake_win, "desktop-changed", None)
        self.assertIn('new CustomEvent("window-visibility-changed",{detail:{"visible": false}})', scripts[0])
        self.assertIn('new CustomEvent("desktop-changed",{detail:null})', scripts[1])

    # ------------------------------------------------------------------
    # 3. File security: dual desktop, digest, Junction/TOCTOU, shortcuts
    # ------------------------------------------------------------------

    def test_dual_desktop_same_name_distinct_ids_and_icon_isolation(self) -> None:
        (self.user_desktop / "Shared.lnk").write_bytes(b"user-lnk")
        (self.public_desktop / "Shared.lnk").write_bytes(b"public-lnk")

        ws = self.api.get_workspace()
        self.assertTrue(ws["ok"])
        items = ws["data"]["items"]
        self.assertEqual(len(items), 2)

        by_source = {i["source"]: i for i in items}
        self.assertEqual(set(by_source.keys()), {"user", "public"})
        self.assertNotEqual(by_source["user"]["id"], by_source["public"]["id"])
        self.assertNotEqual(by_source["user"]["iconUrl"], by_source["public"]["iconUrl"])

        res = self.api.assign_item(by_source["user"]["id"], "work")
        self.assertTrue(res["ok"])
        after = {i["source"]: i for i in res["data"]["items"]}
        self.assertEqual(after["user"]["targetId"], "work")
        self.assertIsNone(after["public"]["targetId"])

    def test_digest_normalization_case_and_extended_prefix(self) -> None:
        digest = self._backend_service.digest
        p_mixed = r"C:\Users\Demo\Desktop\MyApp.lnk"
        p_lower = r"c:\users\demo\desktop\myapp.lnk"
        p_verbatim = r"\\?\C:\Users\Demo\Desktop\MyApp.lnk"
        p_dotdot = r"\\?\C:\Users\Demo\Desktop\sub\..\MyApp.lnk"

        h = digest("user", p_mixed)
        self.assertEqual(h, digest("user", p_lower))
        self.assertEqual(h, digest("user", p_verbatim))
        self.assertEqual(h, digest("user", p_dotdot))
        self.assertNotEqual(h, digest("public", p_mixed))

    def test_ntfs_junction_excluded_and_toctou_swap_blocked(self) -> None:
        (self.outside_dir / "secret.txt").write_text("top-secret", encoding="utf-8")
        junc = self.user_desktop / "escape_junction"
        subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(junc), str(self.outside_dir)],
            check=True,
            capture_output=True,
        )
        legit = self.user_desktop / "swap_me.txt"
        legit.write_text("legit", encoding="utf-8")

        ws = self.api.get_workspace()
        self.assertTrue(ws["ok"])
        names = [i["name"] for i in ws["data"]["items"]]
        self.assertIn("swap_me.txt", names)
        self.assertNotIn("escape_junction", names)

        legit_id = ws["data"]["items"][0]["id"]

        # TOCTOU attack: replace legit file with NTFS Junction pointing outside desktop.
        legit.unlink()
        subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(legit), str(self.outside_dir)],
            check=True,
            capture_output=True,
        )
        res = self.api.launch_item(legit_id)
        self._assert_sanitized_error(res, "ITEM_NOT_FOUND")
        self.assertEqual(self.shell.opened, [])

    def test_toctou_modified_file_blocked_before_launch(self) -> None:
        note = self.user_desktop / "note.txt"
        note.write_text("v1", encoding="utf-8")
        ws = self.api.get_workspace()
        note_id = ws["data"]["items"][0]["id"]

        note.write_text("v2-modified-payload", encoding="utf-8")
        res = self.api.launch_item(note_id)
        self._assert_sanitized_error(res, "ITEM_NOT_FOUND")
        self.assertEqual(self.shell.opened, [])

    def test_path_and_command_injection_ids_rejected(self) -> None:
        (self.user_desktop / "a.txt").write_text("ok", encoding="utf-8")
        self.api.get_workspace()

        payloads = [
            r"..\outside_secret\secret.txt",
            r"C:\Windows\System32\cmd.exe",
            "http://evil.example",
            r"\\server\share\evil.exe",
            "deadbeef & calc.exe",
            "0" * 63,
            "G" * 64,
        ]
        for bad_id in payloads:
            self._assert_sanitized_error(self.api.assign_item(bad_id, "work"), "INVALID_ARGUMENT")
            self._assert_sanitized_error(self.api.launch_item(bad_id), "INVALID_ARGUMENT")
        self.assertEqual(self.shell.opened, [])

    def test_shortcut_target_and_url_validators(self) -> None:
        check_target = self._backend_windows.check_target
        check_url = self._backend_windows.check_url

        existing = self.outside_dir / "real.exe"
        existing.write_bytes(b"MZ")
        check_target(str(existing))

        for bad_target in (
            "",
            "   ",
            "relative\\app.exe",
            r"\\server\share\app.exe",
            str(self.outside_dir / "missing.exe"),
        ):
            with self.assertRaises(ValueError):
                check_target(bad_target)

        good_url = self.user_desktop / "ok.url"
        good_url.write_text("[InternetShortcut]\r\nURL=https://example.com/path\r\n", encoding="utf-8")
        check_url(good_url)

        for name, content in (
            ("file_scheme.url", "[InternetShortcut]\r\nURL=file:///C:/Windows/win.ini\r\n"),
            ("msdt.url", "[InternetShortcut]\r\nURL=ms-msdt:/id PCWDiagnostic\r\n"),
            ("js.url", "[InternetShortcut]\r\nURL=javascript:alert(1)\r\n"),
            ("broken.url", "NOT_AN_INI_FILE"),
        ):
            p = self.user_desktop / name
            p.write_text(content, encoding="utf-8")
            with self.assertRaises(ValueError):
                check_url(p)

        oversize = self.user_desktop / "huge.url"
        oversize.write_bytes(b"[InternetShortcut]\r\nURL=https://example.com/" + b"a" * 70000)
        with self.assertRaises(ValueError):
            check_url(oversize)

        # Confirmed P2 edge case on Chinese Windows: GBK/ANSI-encoded .url with Chinese IconFile
        # raises UnicodeDecodeError (ValueError) in check_url -> LAUNCH_FAILED.
        gbk_url = self.user_desktop / "cn_ansi.url"
        gbk_url.write_bytes(
            "[InternetShortcut]\r\nURL=https://example.com\r\nIconFile=C:\\桌面\\app.ico\r\n".encode("gbk")
        )
        with self.assertRaises(UnicodeDecodeError):
            check_url(gbk_url)

    def test_assign_preserves_source_file_and_corrupt_assignments_preserved(self) -> None:
        src = self.user_desktop / "KeepMe.txt"
        src.write_bytes(b"original-source-bytes")
        before = src.lstat()

        ws = self.api.get_workspace()
        item_id = ws["data"]["items"][0]["id"]

        res1 = self.api.assign_item(item_id, "tools")
        self.assertTrue(res1["ok"])
        res2 = self.api.assign_item(item_id, None)
        self.assertTrue(res2["ok"])

        after = src.lstat()
        self.assertEqual((before.st_ino, before.st_mtime_ns, before.st_size),
                         (after.st_ino, after.st_mtime_ns, after.st_size))
        self.assertEqual(src.read_bytes(), b"original-source-bytes")

        # Corrupt assignments.json -> IO_ERROR and original corrupt bytes preserved untouched.
        corrupt_bytes = b"{broken-json"
        assignments = self.data_dir / "assignments.json"
        assignments.write_bytes(corrupt_bytes)
        res_err = self.api.get_workspace()
        self._assert_sanitized_error(res_err, "IO_ERROR")
        self.assertEqual(assignments.read_bytes(), corrupt_bytes)


if __name__ == "__main__":
    unittest.main(verbosity=2)
