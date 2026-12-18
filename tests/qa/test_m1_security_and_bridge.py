"""Independent QA regression tests for Universe Box M1.

Exports the target baseline commit (default: `HEAD`) via `git archive` into an
isolated `$env:TEMP` directory, tests backend bridge permissions, navigation and
origin isolation, file security boundaries, pump/scan resilience, and frontend
M1 regression fixes (REG-M1-01..05) without touching the real Windows Desktop or
mutating workspace product files, and cleans up all temporary files automatically.
"""

from __future__ import annotations

import http.client
import importlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

REPO_ROOT = Path(__file__).resolve().parents[2]
TARGET_REF = os.environ.get("UBOX_QA_TARGET_REF", "HEAD")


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
    _backend_main = None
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
        cls._backend_main = importlib.import_module("backend.__main__")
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

        # REG-M1-05 fixed: GBK/ANSI-encoded .url with Chinese IconFile is decoded safely.
        gbk_url = self.user_desktop / "cn_ansi.url"
        gbk_url.write_bytes(
            "[InternetShortcut]\r\nURL=https://example.com\r\nIconFile=C:\\桌面\\app.ico\r\n".encode("gbk")
        )
        check_url(gbk_url)

        # NUL-byte or dangerous-scheme GBK .url files remain blocked.
        nul_url = self.user_desktop / "nul_byte.url"
        nul_url.write_bytes(b"[InternetShortcut]\r\nURL=https://example.com\x00\r\n")
        with self.assertRaises(ValueError):
            check_url(nul_url)

        gbk_evil = self.user_desktop / "cn_evil.url"
        gbk_evil.write_bytes(
            "[InternetShortcut]\r\nURL=file:///C:/桌面/secret.txt\r\n".encode("gbk")
        )
        with self.assertRaises(ValueError):
            check_url(gbk_evil)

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

    # ------------------------------------------------------------------
    # 4. Backend resilience (RSK-M1-01, RSK-M1-04) & real watchdog check
    # ------------------------------------------------------------------

    def test_pump_once_resilient_to_window_and_trusted_exceptions(self) -> None:
        pump_once = self._backend_main.pump_once
        pending = self._backend_bridge.Debounce()
        sync = threading.Event()
        sync.set()

        class BrokenHandle:
            def ToInt64(self):
                raise RuntimeError("cross-thread WinForms handle disposed")

        broken_win = SimpleNamespace(
            native=SimpleNamespace(Handle=BrokenHandle()),
            run_js=lambda code: (_ for _ in ()).throw(RuntimeError("webview closing")),
        )
        fake_win32gui = SimpleNamespace(
            IsWindowVisible=lambda h: True,
            IsIconic=lambda h: False,
            GetForegroundWindow=lambda: h_ok,
        )
        h_ok = 4242

        # Handle exception must not crash pump_once; preserves previous state.
        prev = pump_once(broken_win, fake_win32gui, lambda: True, sync, pending, True, 1.0)
        self.assertIs(prev, True)

        # trusted() exception must not crash pump_once.
        ok_win = SimpleNamespace(
            native=SimpleNamespace(Handle=SimpleNamespace(ToInt64=lambda: h_ok)),
            run_js=lambda code: None,
        )
        prev2 = pump_once(
            ok_win,
            fake_win32gui,
            lambda: (_ for _ in ()).throw(RuntimeError("url unavailable")),
            sync,
            pending,
            False,
            2.0,
        )
        self.assertIs(prev2, False)

        # Normal tick dispatches visibility and clears sync.
        scripts: list[str] = []
        good_win = SimpleNamespace(
            native=SimpleNamespace(Handle=SimpleNamespace(ToInt64=lambda: h_ok)),
            run_js=lambda code: scripts.append(code),
        )
        prev3 = pump_once(good_win, fake_win32gui, lambda: True, sync, pending, None, 3.0)
        self.assertIs(prev3, True)
        self.assertFalse(sync.is_set())
        self.assertEqual(len(scripts), 1)

    def test_scan_isolates_single_desktop_root_failure(self) -> None:
        (self.user_desktop / "Personal.txt").write_text("ok", encoding="utf-8")
        # Remove public desktop directory to simulate missing/inaccessible PublicDesktop.
        shutil.rmtree(self.public_desktop)

        ws = self.api.get_workspace()
        self.assertTrue(ws["ok"])
        names = [item["name"] for item in ws["data"]["items"]]
        self.assertEqual(names, ["Personal.txt"])

        # When BOTH roots are inaccessible, scan must fail with sanitized IO_ERROR.
        shutil.rmtree(self.user_desktop)
        ws_both_bad = self.api.get_workspace()
        self._assert_sanitized_error(ws_both_bad, "IO_ERROR")

    def test_real_watchdog_observer_and_debounce_in_temp_dir(self) -> None:
        if not importlib.util.find_spec("watchdog"):
            self.skipTest("watchdog not installed in this Python interpreter")

        events = []
        done = threading.Event()

        def on_change():
            events.append(time.monotonic())
            done.set()

        observer = self._backend_bridge.watch({"user": self.user_desktop}, on_change)
        try:
            for idx in range(5):
                (self.user_desktop / f"batch_{idx}.txt").write_text(str(idx), encoding="utf-8")
            self.assertTrue(done.wait(timeout=3.0), "watchdog did not detect temp file creation")
        finally:
            observer.stop()
            observer.join(timeout=3.0)

        self.assertGreaterEqual(len(events), 1)

    # ------------------------------------------------------------------
    # 5. Frontend regression verification (REG-M1-01 ~ REG-M1-04)
    # ------------------------------------------------------------------

    def _run_node(self, script: str) -> str:
        node = shutil.which("node")
        if not node:
            self.skipTest("node runtime not available")
        proc = subprocess.run(
            [node, "--input-type=module", "-e", script],
            cwd=self._export_root,
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(proc.returncode, 0, msg=f"node failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
        return proc.stdout.strip()

    def test_reg_m1_01_multi_orbit_collision_free_layout(self) -> None:
        script = r"""
import assert from 'node:assert/strict';
import {
  deriveSolarSystem,
  minOrbitSeparationCqw,
  MAX_PLANET_DIAMETER_CQW,
  SUN_RADIUS_CQW,
  ORBIT_LANES,
} from './src/orbitLayout.ts';

function verifyNoCollision(targets) {
  const bodies = deriveSolarSystem(targets);
  const sats = bodies.filter(b => !b.isStar);
  for (const s of sats) {
    assert.ok(s.radiusCqw - MAX_PLANET_DIAMETER_CQW / 2 > SUN_RADIUS_CQW, `inner clearance failed for ${s.id}`);
    assert.ok(s.radiusCqw + MAX_PLANET_DIAMETER_CQW / 2 < 50, `outer clearance failed for ${s.id}`);
  }
  for (let i = 0; i < sats.length; i++) {
    for (let j = i + 1; j < sats.length; j++) {
      const sep = minOrbitSeparationCqw(sats[i], sats[j]);
      const needed = (sats[i].sizeScale + sats[j].sizeScale) * 3.7;
      assert.ok(sep > needed, `collision between ${sats[i].id} and ${sats[j].id}: sep=${sep} <= ${needed}`);
    }
  }
}

verifyNoCollision([{id:'main'},{id:'work'},{id:'tools'},{id:'media'},{id:'files'}]);
const twelve = [{id:'main'}, ...Array.from({length: 12}, (_, i) => ({id: `sat-${i+1}`}))];
verifyNoCollision(twelve);
assert.equal(ORBIT_LANES.length, 4);
console.log('REG-M1-01-OK');
"""
        out = self._run_node(script)
        self.assertEqual(out, "REG-M1-01-OK")

    def test_reg_m1_02_pause_lifecycle_invokes_pause_on_hide_blur_pagehide(self) -> None:
        orbit_tsx = (self._export_root / "src" / "Orbit.tsx").read_text(encoding="utf-8")
        self.assertIn("bindOrbitPauseLifecycle", orbit_tsx)
        self.assertIn("anim.pause()", orbit_tsx)

        script = r"""
import assert from 'node:assert/strict';
import { bindOrbitPauseLifecycle } from './src/orbitMotion.ts';

function makeTarget() {
  const map = new Map();
  return {
    addEventListener(t, fn) { (map.get(t) ?? map.set(t, new Set()).get(t)).add(fn); },
    removeEventListener(t, fn) { map.get(t)?.delete(fn); },
    emit(t) { for (const fn of map.get(t) ?? []) fn(); },
    count(t) { return map.get(t)?.size ?? 0; },
  };
}

const anim = {
  animationName: 'orbit',
  planetId: 'work',
  playbackRate: 1,
  playState: 'running',
  pauseCalls: 0,
  playCalls: 0,
  pause() { this.pauseCalls++; this.playState = 'paused'; },
  play() { this.playCalls++; this.playState = 'running'; },
};

let hidden = false;
let focused = true;
let reduced = false;
let rafCalls = 0;

const docTarget = makeTarget();
const doc = {
  get hidden() { return hidden; },
  hasFocus: () => focused,
  addEventListener: docTarget.addEventListener,
  removeEventListener: docTarget.removeEventListener,
};
const win = makeTarget();
const mediaTarget = makeTarget();
const reducedMedia = {
  get matches() { return reduced; },
  addEventListener: mediaTarget.addEventListener,
  removeEventListener: mediaTarget.removeEventListener,
};

const cleanup = bindOrbitPauseLifecycle({
  doc,
  win,
  reducedMedia,
  getAnimations: () => [anim],
  visible: true,
  dragging: false,
  pausedIds: new Set(),
  requestFrame: () => { rafCalls++; return rafCalls; },
  cancelFrame: () => {},
});

// Blur -> immediate pause, zero rAF
win.emit('blur');
assert.equal(anim.playState, 'paused');
assert.equal(anim.playbackRate, 0);
assert.equal(rafCalls, 0);

// Focus -> resumes
win.emit('focus');
assert.equal(anim.playState, 'running');

// Pagehide -> immediate pause
win.emit('pagehide');
assert.equal(anim.playState, 'paused');
win.emit('pageshow');
assert.equal(anim.playState, 'running');

// Document hidden -> immediate pause
hidden = true;
docTarget.emit('visibilitychange');
assert.equal(anim.playState, 'paused');
hidden = false;
docTarget.emit('visibilitychange');
assert.equal(anim.playState, 'running');

// Reduced motion -> immediate pause
reduced = true;
mediaTarget.emit('change');
assert.equal(anim.playState, 'paused');

cleanup();
assert.equal(win.count('blur'), 0);
assert.equal(win.count('pagehide'), 0);
assert.equal(docTarget.count('visibilitychange'), 0);
console.log('REG-M1-02-OK');
"""
        out = self._run_node(script)
        self.assertEqual(out, "REG-M1-02-OK")

    def test_reg_m1_03_preview_html_self_contained_and_synced(self) -> None:
        preview = self._export_root / "preview" / "preview.html"
        self.assertTrue(preview.is_file(), "preview/preview.html missing")
        html = preview.read_text(encoding="utf-8")

        self.assertRegex(html, r"Content-Security-Policy")
        self.assertRegex(html, r'href="data:image/x-icon;base64,[A-Za-z0-9+/=]+"')
        self.assertNotRegex(html, r'(?:src|href)="\./assets/')
        self.assertNotRegex(html, r'<script[^>]+src="')
        self.assertNotRegex(html, r'<link[^>]+rel="stylesheet"')

        for marker in ("orbit-track", "planet-rig", "star-ring", "terminator", "visibilitychange", "pagehide"):
            self.assertIn(marker, html, f"preview.html missing expected multi-orbit marker: {marker}")
        self.assertTrue("max-width:680px" in html or "max-width: 680px" in html)
        self.assertNotIn("border:1px solid #81d9ff38", html)

    def test_reg_m1_04_responsive_small_viewport_guards_and_geometry(self) -> None:
        orbit_css = (self._export_root / "src" / "orbit.css").read_text(encoding="utf-8")
        style_css = (self._export_root / "src" / "style.css").read_text(encoding="utf-8")

        self.assertIn("overflow: hidden", style_css)
        self.assertIn("@container (max-width: 340px)", orbit_css)
        self.assertIn("@media (max-width: 680px)", orbit_css)
        self.assertIn("width: min(82cqw, 78cqh)", orbit_css)
        self.assertIn("clamp(14px, 7.4cqw, 26px)", orbit_css)

        # Geometry check at 680px viewport: .sky=340px -> .stage=256px -> .system=min(82% of 680, 78% of 256)=199.68px
        system_px = min(0.82 * 680.0, 0.78 * (340.0 - 48.0 - 36.0))
        cqw = system_px / 100.0
        sun_radius = 0.19 * system_px / 2.0
        max_world_px = min(26.0, max(14.0, 7.4 * cqw)) * 1.05
        max_sat_radius = max_world_px / 2.0

        inner_center = 19.0 * cqw
        outer_center = 44.2 * cqw
        self.assertGreater(inner_center - max_sat_radius, sun_radius)
        self.assertLess(outer_center + max_sat_radius, system_px / 2.0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
