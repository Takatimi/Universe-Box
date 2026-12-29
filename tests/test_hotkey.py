"""Unit and Win32 integration tests for Feature 1: global hotkey toggle & hide_to_tray."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from threading import Event
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from backend.__main__ import pump_once, toggle_window_for_hotkey
from backend.bridge import Api, Debounce
from backend.hotkey import (
    DEFAULT_ACCELERATOR,
    DEFAULTS,
    ERROR_HOTKEY_ALREADY_REGISTERED,
    HotkeyManager,
    MOD_ALT,
    MOD_CONTROL,
    MOD_NOREPEAT,
    MOD_SHIFT,
    MOD_WIN,
    normalize_accelerator,
    parse_accelerator,
)
from backend.service import Failure


class EventSlot:
    def __init__(self):
        self.handlers = []

    def __iadd__(self, fn):
        self.handlers.append(fn)
        return self

    def __isub__(self, fn):
        if fn in self.handlers:
            self.handlers.remove(fn)
        return self

    def fire(self, sender=None, args=None):
        for fn in list(self.handlers):
            fn(sender, args)


class FakeHotkeyBackend:
    """In-memory deterministic Win32 backend for RegisterHotKey/UnregisterHotKey/WM_HOTKEY tests."""

    def __init__(self, occupied=None, fail_errors=None):
        self.occupied = set(occupied or ())  # set of (modifiers, vk) held by "other apps"
        self.fail_errors = dict(fail_errors or {})  # (modifiers, vk) -> win32 error code
        self.registered = {}  # (hwnd, hotkey_id) -> (modifiers, vk)
        self.subclass_callbacks = {}  # hwnd -> callback
        self.active = False
        self.foreground_calls = []
        self.register_calls = []
        self.unregister_calls = []
        self.detach_calls = []

    def register(self, hwnd, hotkey_id, modifiers, vk):
        self.register_calls.append((hwnd, hotkey_id, modifiers, vk))
        combo = (modifiers, vk)
        if combo in self.fail_errors:
            return False, self.fail_errors[combo]
        if combo in self.occupied or combo in self.registered.values():
            return False, ERROR_HOTKEY_ALREADY_REGISTERED
        self.registered[(hwnd, hotkey_id)] = combo
        return True, 0

    def unregister(self, hwnd, hotkey_id):
        self.unregister_calls.append((hwnd, hotkey_id))
        return self.registered.pop((hwnd, hotkey_id), None) is not None

    def attach_subclass(self, hwnd, on_hotkey):
        self.subclass_callbacks[hwnd] = on_hotkey
        return (hwnd, on_hotkey)

    def detach_subclass(self, token):
        self.detach_calls.append(token)
        if token is not None:
            hwnd, cb = token
            if self.subclass_callbacks.get(hwnd) is cb:
                del self.subclass_callbacks[hwnd]

    def is_window_active(self, hwnd):
        return bool(self.active)

    def bring_to_foreground(self, hwnd):
        self.foreground_calls.append(hwnd)

    def emit_wm_hotkey(self, hwnd, hotkey_id):
        cb = self.subclass_callbacks.get(hwnd)
        if cb is not None:
            cb(hotkey_id)


def make_fake_form(hwnd=1001, with_webview_focus=True):
    focus = Mock()
    wv = SimpleNamespace(Focus=focus, CoreWebView2=SimpleNamespace()) if with_webview_focus else None
    form = SimpleNamespace(
        Handle=SimpleNamespace(ToInt64=lambda: hwnd),
        InvokeRequired=False,
        HandleDestroyed=EventSlot(),
        HandleCreated=EventSlot(),
        FormClosed=EventSlot(),
        browser=SimpleNamespace(webview=wv) if wv is not None else None,
    )
    return form, focus


class HotkeyTests(unittest.TestCase):
    def setUp(self):
        self.base = Path(self.enterContext(tempfile.TemporaryDirectory(prefix="ubox-hotkey-")))
        self.data_dir = self.base / "appdata"
        self.backend = FakeHotkeyBackend()
        self.manager = HotkeyManager(self.data_dir, backend=self.backend, platform="win32")
        self.form, self.wv_focus = make_fake_form(hwnd=2026)
        self.trusted = True
        self.changed = Mock()
        self.sync = Event()
        self.tray_hidden_calls = []

        def fake_hide():
            self.tray_hidden_calls.append(True)
            return {"ok": True}

        self.api = Api(
            SimpleNamespace(data_dir=self.data_dir),
            lambda: self.trusted,
            self.changed,
            self.sync,
            hotkey=self.manager,
            hide_to_tray=fake_hide,
        )

    def tearDown(self):
        self.manager.dispose()

    def test_parse_and_normalize_valid_accelerators(self):
        cases = [
            ("Alt+Space", "Alt+Space", MOD_ALT, 0x20),
            ("  alt + spacebar ", "Alt+Space", MOD_ALT, 0x20),
            ("shift+control+k", "Ctrl+Shift+K", MOD_CONTROL | MOD_SHIFT, ord("K")),
            ("win+alt+ctrl+shift+f12", "Ctrl+Alt+Shift+Win+F12",
             MOD_CONTROL | MOD_ALT | MOD_SHIFT | MOD_WIN, 0x7B),
            ("Cmd+Digit7", "Win+7", MOD_WIN, ord("7")),
            ("Option+KeyA", "Alt+A", MOD_ALT, ord("A")),
            ("Ctrl+ArrowUp", "Ctrl+Up", MOD_CONTROL, 0x26),
            ("Alt+`", "Alt+`", MOD_ALT, 0xC0),
            ("Ctrl+Backquote", "Ctrl+`", MOD_CONTROL, 0xC0),
            ("Ctrl+Slash", "Ctrl+/", MOD_CONTROL, 0xBF),
            ("Alt+Equal", "Alt+=", MOD_ALT, 0xBB),
            ("Ctrl+Minus", "Ctrl+-", MOD_CONTROL, 0xBD),
            ("Shift+F1", "Shift+F1", MOD_SHIFT, 0x70),
        ]
        for raw, canonical, mods, vk in cases:
            parsed = parse_accelerator(raw)
            self.assertEqual(parsed.canonical, canonical)
            self.assertEqual(parsed.modifiers, mods)
            self.assertEqual(parsed.vk, vk)
            self.assertEqual(normalize_accelerator(raw), canonical)

    def test_reject_invalid_accelerators_and_bridge_payloads(self):
        bad_accels = [
            "",
            "   ",
            None,
            123,
            "Space",
            "A",
            "F1",
            "Up",
            "/",
            "Alt",
            "Ctrl+Shift",
            "Alt+",
            "+Space",
            "Alt++Space",
            "Alt+Alt+Space",
            "Ctrl+Control+A",
            "Alt+A+B",
            "Alt+F13",
            "Alt+Escape",
            "Alt+UnknownKey",
            "Alt+Space\n",
            "Ctrl+" + "A" * 80,
        ]
        for bad in bad_accels:
            with self.assertRaises(Failure) as ctx:
                parse_accelerator(bad)
            self.assertEqual(ctx.exception.code, "INVALID_ARGUMENT")
            self.assertTrue(ctx.exception.message)

        self.manager.attach(self.form)
        for bad_payload in (
            None,
            "Alt+Space",
            [],
            {},
            {"enabled": 1},
            {"enabled": "true"},
            {"focus_search": 0},
            {"accelerator": "Space"},
            {"accelerator": ""},
            {"enabled": False, "accelerator": "Space"},
            {"enabled": True, "accelerator": "Alt+Space", "extra": 1},
        ):
            res = self.api.set_hotkey_settings(bad_payload)
            self.assertFalse(res["ok"], f"Expected failure for {bad_payload!r}")
            self.assertEqual(res["error"]["code"], "INVALID_ARGUMENT")
            self.assertTrue(res["error"]["message"])
            self.assertNotIn("\\", res["error"]["message"])
        # Invalid calls must never create hotkey.json or trigger desktop scan
        self.assertFalse(self.manager.path.exists())
        self.changed.assert_not_called()

    def test_persistence_zero_write_on_missing_corrupt_recovery_and_isolation(self):
        # Missing directory and file -> zero write on get() and attach()
        self.assertFalse(self.data_dir.exists())
        self.manager.attach(self.form)
        res = self.api.get_hotkey_settings()
        self.assertTrue(res["ok"])
        self.assertEqual(
            res["data"],
            dict(
                enabled=True,
                accelerator="Alt+Space",
                focus_search=True,
                registered=True,
                status="active",
                error=None,
                default_accelerator=DEFAULT_ACCELERATOR,
            ),
        )
        self.assertFalse(self.manager.path.exists())
        self.assertFalse(self.data_dir.exists())

        # Create untouched workspace.json (schemaVersion 2) and appearance.json
        self.data_dir.mkdir(parents=True)
        ws_file = self.data_dir / "workspace.json"
        ap_file = self.data_dir / "appearance.json"
        ws_bytes = json.dumps({"schemaVersion": 2, "targets": [], "assignments": {}}).encode("utf-8")
        ap_bytes = b'{"theme":"deep_space"}'
        ws_file.write_bytes(ws_bytes)
        ap_file.write_bytes(ap_bytes)

        # Save new normalized accelerator -> persists hotkey.json cleanly
        res2 = self.api.set_hotkey_settings(
            {"enabled": True, "accelerator": "shift + ctrl + k", "focus_search": False}
        )
        self.assertTrue(res2["ok"])
        self.assertEqual(res2["data"]["accelerator"], "Ctrl+Shift+K")
        self.assertFalse(res2["data"]["focus_search"])
        self.assertEqual(res2["data"]["status"], "active")
        self.assertTrue(res2["data"]["registered"])
        self.assertEqual(
            json.loads(self.manager.path.read_text(encoding="utf-8")),
            {"enabled": True, "accelerator": "Ctrl+Shift+K", "focus_search": False},
        )
        self.assertFalse(list(self.data_dir.glob("*.tmp")))
        self.assertEqual(ws_file.read_bytes(), ws_bytes)
        self.assertEqual(ap_file.read_bytes(), ap_bytes)
        self.changed.assert_not_called()

        # Reloading fresh manager reads persisted settings
        reloaded = HotkeyManager(self.data_dir, backend=FakeHotkeyBackend(), platform="win32")
        reloaded.attach(make_fake_form(hwnd=3030)[0])
        snap = reloaded.get()
        self.assertEqual(snap["accelerator"], "Ctrl+Shift+K")
        self.assertFalse(snap["focus_search"])
        self.assertEqual(snap["status"], "active")
        reloaded.dispose()

        # Corrupt hotkey.json falls back to defaults without overwriting the file on read
        for bad_bytes in (
            b"{broken",
            b'{"enabled":true}',
            b'{"enabled":"yes","accelerator":"Alt+Space","focus_search":true}',
            b'{"enabled":true,"accelerator":"SingleKey","focus_search":true}',
            b"\xff\xfe",
        ):
            self.manager.path.write_bytes(bad_bytes)
            fresh = HotkeyManager(self.data_dir, backend=FakeHotkeyBackend(), platform="win32")
            fresh.attach(make_fake_form(hwnd=4040)[0])
            self.assertEqual(fresh.get()["accelerator"], DEFAULTS["accelerator"])
            self.assertEqual(fresh.get()["enabled"], DEFAULTS["enabled"])
            self.assertEqual(fresh.get()["focus_search"], DEFAULTS["focus_search"])
            self.assertEqual(self.manager.path.read_bytes(), bad_bytes)
            fresh.dispose()

    def test_startup_conflict_degrades_gracefully(self):
        alt_space = (MOD_ALT, 0x20)
        backend = FakeHotkeyBackend(occupied={alt_space})
        mgr = HotkeyManager(self.data_dir, backend=backend, platform="win32")
        api = Api(SimpleNamespace(data_dir=self.data_dir), lambda: True, Mock(), Event(), hotkey=mgr)

        snap = mgr.attach(self.form)
        self.assertEqual(snap["status"], "conflict")
        self.assertFalse(snap["registered"])
        self.assertTrue(snap["enabled"])
        self.assertEqual(snap["accelerator"], "Alt+Space")
        self.assertIn("Alt+Space", snap["error"])
        self.assertEqual(snap["default_accelerator"], "Alt+Space")
        self.assertEqual(api.get_hotkey_settings()["data"], snap)
        # No file written on startup conflict
        self.assertFalse(mgr.path.exists())

        # Switching to a free hotkey recovers cleanly to active
        res = api.set_hotkey_settings({"enabled": True, "accelerator": "Ctrl+Alt+Space", "focus_search": True})
        self.assertTrue(res["ok"])
        self.assertEqual(res["data"]["status"], "active")
        self.assertTrue(res["data"]["registered"])
        self.assertIsNone(res["data"]["error"])
        self.assertEqual(res["data"]["accelerator"], "Ctrl+Alt+Space")
        mgr.dispose()

    def test_runtime_conflict_and_disk_error_rollback_preserves_old_hotkey(self):
        occupied_combo = (MOD_CONTROL | MOD_ALT, ord("K"))
        err_combo = (MOD_CONTROL | MOD_ALT, ord("E"))
        backend = FakeHotkeyBackend(
            occupied={occupied_combo},
            fail_errors={err_combo: 87},
        )
        triggers = []
        mgr = HotkeyManager(self.data_dir, backend=backend, platform="win32")
        api = Api(SimpleNamespace(data_dir=self.data_dir), lambda: True, Mock(), Event(), hotkey=mgr)
        mgr.attach(self.form, on_trigger=triggers.append)

        # Persist initial Alt+Space
        self.assertEqual(
            api.set_hotkey_settings({"enabled": True, "accelerator": "Alt+Space", "focus_search": True})["data"]["status"],
            "active",
        )
        old_key = next(iter(backend.registered.keys()))
        self.assertEqual(backend.registered[old_key], (MOD_ALT, 0x20))

        # Attempt to switch to occupied Ctrl+Alt+K -> conflict, old Alt+Space preserved atomically!
        res = api.set_hotkey_settings(
            {"enabled": True, "accelerator": "Ctrl+Alt+K", "focus_search": False}
        )
        self.assertTrue(res["ok"])
        data = res["data"]
        self.assertEqual(data["status"], "conflict")
        self.assertIn("Ctrl+Alt+K", data["error"])
        self.assertIn("Alt+Space", data["error"])
        self.assertEqual(data["accelerator"], "Alt+Space")
        self.assertTrue(data["enabled"])
        self.assertTrue(data["focus_search"])
        self.assertTrue(data["registered"])
        self.assertEqual(data["default_accelerator"], "Alt+Space")

        # Old hotkey is STILL registered and STILL fires WM_HOTKEY
        self.assertEqual(backend.registered, {old_key: (MOD_ALT, 0x20)})
        backend.emit_wm_hotkey(old_key[0], old_key[1])
        self.assertEqual(triggers, [True])
        # hotkey.json was NOT overwritten with conflicting key
        self.assertEqual(json.loads(mgr.path.read_text(encoding="utf-8"))["accelerator"], "Alt+Space")
        # Subsequent get_hotkey_settings reports the preserved active hotkey
        self.assertEqual(api.get_hotkey_settings()["data"]["status"], "active")
        self.assertEqual(api.get_hotkey_settings()["data"]["accelerator"], "Alt+Space")

        # Non-conflict Win32 error also preserves old hotkey
        res_err = api.set_hotkey_settings(
            {"enabled": True, "accelerator": "Ctrl+Alt+E", "focus_search": True}
        )
        self.assertTrue(res_err["ok"])
        self.assertEqual(res_err["data"]["status"], "error")
        self.assertEqual(res_err["data"]["accelerator"], "Alt+Space")
        self.assertTrue(res_err["data"]["registered"])
        self.assertEqual(backend.registered, {old_key: (MOD_ALT, 0x20)})

        # Disk write failure during valid switch rolls back candidate registration and preserves old hotkey
        with patch("backend.hotkey.os.replace", side_effect=PermissionError("secret")):
            res_io = api.set_hotkey_settings(
                {"enabled": True, "accelerator": "Ctrl+Alt+M", "focus_search": True}
            )
        self.assertFalse(res_io["ok"])
        self.assertEqual(res_io["error"]["code"], "ACCESS_DENIED")
        self.assertNotIn("secret", res_io["error"]["message"])
        self.assertEqual(backend.registered, {old_key: (MOD_ALT, 0x20)})
        self.assertFalse(list(self.data_dir.glob("*.tmp")))

        # Disabling unregisters cleanly; re-enabling registers cleanly
        res_off = api.set_hotkey_settings({"enabled": False})
        self.assertTrue(res_off["ok"])
        self.assertEqual(res_off["data"]["status"], "disabled")
        self.assertFalse(res_off["data"]["registered"])
        self.assertEqual(backend.registered, {})

        res_on = api.set_hotkey_settings({"enabled": True, "accelerator": "Ctrl+Alt+M", "focus_search": False})
        self.assertTrue(res_on["ok"])
        self.assertEqual(res_on["data"]["status"], "active")
        self.assertTrue(res_on["data"]["registered"])
        self.assertEqual(list(backend.registered.values()), [(MOD_CONTROL | MOD_ALT, ord("M"))])

        # Updating only focus_search when already active does not re-register
        reg_count = len(backend.register_calls)
        res_focus = api.set_hotkey_settings({"focus_search": True})
        self.assertTrue(res_focus["ok"])
        self.assertTrue(res_focus["data"]["focus_search"])
        self.assertEqual(len(backend.register_calls), reg_count)

        mgr.dispose()

    def test_toggle_behavior_pump_event_and_hide_to_tray_bridge(self):
        tray = SimpleNamespace(
            _installed=True,
            is_hidden=True,
            show_from_tray=Mock(side_effect=lambda: setattr(tray, "is_hidden", False)),
            hide_to_tray=Mock(side_effect=lambda: setattr(tray, "is_hidden", True)),
        )
        hotkey_show = Event()
        self.manager.attach(
            self.form,
            on_trigger=lambda fs: toggle_window_for_hotkey(
                self.form, tray, self.manager, hotkey_show, fs
            ),
        )
        active_id = next(iter(self.backend.registered.keys()))[1]

        # 1. Hidden in tray -> WM_HOTKEY shows window, focuses WebView2, sets hotkey_show
        self.backend.active = False
        self.backend.emit_wm_hotkey(2026, active_id)
        tray.show_from_tray.assert_called_once()
        tray.hide_to_tray.assert_not_called()
        self.assertEqual(self.backend.foreground_calls, [2026])
        self.wv_focus.assert_called_once()
        self.assertTrue(hotkey_show.is_set())

        # pump_once dispatches ub:hotkey-show with focusSearch: true without desktop-changed
        scripts = []
        win = SimpleNamespace(
            native=self.form,
            run_js=scripts.append,
        )
        gui = SimpleNamespace(
            IsWindowVisible=lambda h: True,
            IsIconic=lambda h: False,
            GetForegroundWindow=lambda: 2026,
        )
        sync = Event()
        pending = Debounce()
        pump_once(win, gui, lambda: True, sync, pending, True, 1.0, hotkey_show=hotkey_show)
        self.assertFalse(hotkey_show.is_set())
        self.assertEqual(len(scripts), 1)
        self.assertIn('new CustomEvent("ub:hotkey-show",{detail:{"focusSearch": true}})', scripts[0])

        # 2. Visible and foreground active -> WM_HOTKEY hides to tray and clears hotkey_show
        hotkey_show.set()
        self.backend.active = True
        self.backend.emit_wm_hotkey(2026, active_id)
        tray.hide_to_tray.assert_called_once()
        self.assertTrue(tray.is_hidden)
        self.assertFalse(hotkey_show.is_set())

        # 3. Visible but NOT foreground (or minimized) with focus_search=False -> restores without ub:hotkey-show
        self.api.set_hotkey_settings({"focus_search": False})
        tray.is_hidden = False
        self.backend.active = False
        self.backend.emit_wm_hotkey(2026, active_id)
        self.assertEqual(tray.show_from_tray.call_count, 2)
        self.assertFalse(hotkey_show.is_set())

        # 4. Bridge hide_to_tray() + trust check
        res = self.api.hide_to_tray()
        self.assertEqual(res, {"ok": True, "data": {"ok": True}})
        self.assertEqual(len(self.tray_hidden_calls), 1)

        self.trusted = False
        self.assertEqual(self.api.get_hotkey_settings()["error"]["code"], "NOT_READY")
        self.assertEqual(
            self.api.set_hotkey_settings({"enabled": False})["error"]["code"],
            "NOT_READY",
        )
        self.assertEqual(self.api.hide_to_tray()["error"]["code"], "NOT_READY")

    def test_dispose_unregisters_detaches_events_and_is_idempotent(self):
        triggers = []
        self.manager.attach(self.form, on_trigger=triggers.append)
        self.assertEqual(len(self.backend.registered), 1)
        self.assertEqual(len(self.form.HandleDestroyed.handlers), 1)
        self.assertEqual(len(self.form.HandleCreated.handlers), 1)
        self.assertEqual(len(self.form.FormClosed.handlers), 1)

        active_id = next(iter(self.backend.registered.keys()))[1]
        self.manager.dispose()
        self.assertEqual(self.backend.registered, {})
        self.assertEqual(self.backend.subclass_callbacks, {})
        self.assertEqual(len(self.form.HandleDestroyed.handlers), 0)
        self.assertEqual(len(self.form.HandleCreated.handlers), 0)
        self.assertEqual(len(self.form.FormClosed.handlers), 0)

        # Late WM_HOTKEY does nothing; repeated dispose is safe
        self.backend.emit_wm_hotkey(2026, active_id)
        self.assertEqual(triggers, [])
        self.manager.dispose()

    @unittest.skipUnless(sys.platform == "win32", "Real Win32 RegisterHotKey requires Windows")
    def test_real_win32_register_toggle_conflict_rollback_and_exit_cleanup(self):
        probe = r"""
import ctypes, ctypes.wintypes as wt, json, tempfile, threading
from pathlib import Path
from types import SimpleNamespace
import clr
clr.AddReference('System.Windows.Forms')
import System
import System.Windows.Forms as WinForms

from backend.__main__ import toggle_window_for_hotkey
from backend.hotkey import (
    ERROR_HOTKEY_ALREADY_REGISTERED,
    HotkeyManager,
    MOD_ALT,
    MOD_CONTROL,
    MOD_NOREPEAT,
    MOD_SHIFT,
    WM_HOTKEY,
    parse_accelerator,
)
from backend.tray import invoke_ui

user32 = ctypes.WinDLL('user32', use_last_error=True)
user32.RegisterHotKey.argtypes = [wt.HWND, ctypes.c_int, wt.UINT, wt.UINT]
user32.RegisterHotKey.restype = wt.BOOL
user32.UnregisterHotKey.argtypes = [wt.HWND, ctypes.c_int]
user32.UnregisterHotKey.restype = wt.BOOL
user32.PostMessageW.argtypes = [wt.HWND, wt.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
user32.PostMessageW.restype = wt.BOOL
user32.GetGuiResources.argtypes = [wt.HANDLE, wt.DWORD]
user32.GetGuiResources.restype = wt.DWORD
kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
kernel32.GetCurrentProcess.restype = wt.HANDLE

def gui_handles():
    proc_h = kernel32.GetCurrentProcess()
    return (user32.GetGuiResources(proc_h, 0), user32.GetGuiResources(proc_h, 1))

ready = threading.Event()
shown_ev = threading.Event()
hidden_ev = threading.Event()
box = [None]
tray_actions = []

class FakeTray:
    def __init__(self):
        self._installed = True
        self.is_hidden = True
    def show_from_tray(self):
        self.is_hidden = False
        tray_actions.append('show')
    def hide_to_tray(self):
        self.is_hidden = True
        tray_actions.append('hide')

with tempfile.TemporaryDirectory(prefix='ubox-win32-hk-') as tmp:
    data_dir = Path(tmp) / 'data'
    candidates = ['Ctrl+Alt+Shift+F11', 'Ctrl+Alt+Shift+F10', 'Ctrl+Alt+Shift+F9', 'Ctrl+Alt+Shift+F8']
    chosen = []

    def ui():
        # Hidden invisible WinForms windows (no visible GUI pops up)
        form = WinForms.Form()
        form.ShowInTaskbar = False
        form.Opacity = 0
        form.WindowState = WinForms.FormWindowState.Minimized
        hwnd = form.Handle.ToInt64()

        rival = WinForms.Form()
        rival.ShowInTaskbar = False
        rival.Opacity = 0
        rival.WindowState = WinForms.FormWindowState.Minimized
        rival_hwnd = rival.Handle.ToInt64()

        # Find two unoccupied rare combos on this machine
        free = []
        for acc in candidates:
            p = parse_accelerator(acc)
            if user32.RegisterHotKey(rival_hwnd, 0x7700 + len(free), p.modifiers | MOD_NOREPEAT, p.vk):
                user32.UnregisterHotKey(rival_hwnd, 0x7700 + len(free))
                free.append(acc)
            if len(free) == 2:
                break
        assert len(free) == 2, f'Need 2 free rare combos, got {free}'
        chosen.extend(free)
        chosen_a, chosen_b = chosen[0], chosen[1]

        # Seed hotkey.json with chosen_a so startup registers chosen_a
        data_dir.mkdir(parents=True, exist_ok=True)
        (data_dir / 'hotkey.json').write_text(
            json.dumps({'enabled': True, 'accelerator': chosen_a, 'focus_search': True}),
            encoding='utf-8',
        )
        # Rival holds chosen_b to trigger a real OS-level ERROR_HOTKEY_ALREADY_REGISTERED
        pb = parse_accelerator(chosen_b)
        assert user32.RegisterHotKey(rival_hwnd, 0x7799, pb.modifiers | MOD_NOREPEAT, pb.vk)

        tray = FakeTray()
        hotkey_show = threading.Event()
        mgr = HotkeyManager(data_dir)
        # Override is_window_active only after first show so we can deterministically test both branches
        # without making the test window visible on the user's screen.
        active_flag = [False]
        mgr.is_window_active = lambda _h=None: active_flag[0]
        snap = mgr.attach(
            form,
            on_trigger=lambda fs: (
                toggle_window_for_hotkey(form, tray, mgr, hotkey_show, fs),
                (hidden_ev.set() if tray.is_hidden else shown_ev.set()),
            ),
        )
        assert snap['status'] == 'active' and snap['registered'] is True, snap
        box[0] = (form, rival, hwnd, rival_hwnd, mgr, tray, hotkey_show, active_flag)
        ready.set()
        WinForms.Application.Run()

    t = threading.Thread(target=ui, daemon=True)
    t.start()
    assert ready.wait(5), 'UI thread did not start'
    form, rival, hwnd, rival_hwnd, mgr, tray, hotkey_show, active_flag = box[0]
    chosen_a, chosen_b = chosen[0], chosen[1]

    # 1. Verify chosen_a is genuinely registered in Windows (rival attempt fails with 1409)
    pa = parse_accelerator(chosen_a)
    res_check = [None]
    def check_registered():
        ctypes.set_last_error(0)
        ok = bool(user32.RegisterHotKey(rival_hwnd, 0x7788, pa.modifiers | MOD_NOREPEAT, pa.vk))
        res_check[0] = (ok, ctypes.get_last_error())
    invoke_ui(form, check_registered)
    assert res_check[0] == (False, ERROR_HOTKEY_ALREADY_REGISTERED), f'Expected 1409, got {res_check[0]}'

    # 2. Post WM_HOTKEY while hidden -> triggers show_from_tray + focus_search flag
    active_id = mgr._active_id
    user32.PostMessageW(hwnd, WM_HOTKEY, active_id, 0)
    assert shown_ev.wait(3), 'WM_HOTKEY did not trigger show_from_tray'
    assert hotkey_show.is_set() is True

    # 3. Post WM_HOTKEY while active -> triggers hide_to_tray + clears hotkey_show, HWND unchanged
    active_flag[0] = True
    user32.PostMessageW(hwnd, WM_HOTKEY, active_id, 0)
    assert hidden_ev.wait(3), 'WM_HOTKEY did not trigger hide_to_tray'
    assert hotkey_show.is_set() is False
    assert tray_actions == ['show', 'hide']
    hwnd_after = [None]
    invoke_ui(form, lambda: hwnd_after.__setitem__(0, form.Handle.ToInt64()))
    assert hwnd_after[0] == hwnd, 'HWND must remain unique and unchanged'

    # 4. Real Win32 conflict rollback: attempt to switch from chosen_a -> rival-held chosen_b
    conflict_res = mgr.set({'enabled': True, 'accelerator': chosen_b, 'focus_search': False})
    assert conflict_res['status'] == 'conflict', conflict_res
    assert conflict_res['accelerator'] == chosen_a, conflict_res
    assert conflict_res['registered'] is True
    assert json.loads((data_dir / 'hotkey.json').read_text(encoding='utf-8'))['accelerator'] == chosen_a

    # Verify chosen_a is STILL registered in Windows after conflict rollback
    invoke_ui(form, check_registered)
    assert res_check[0] == (False, ERROR_HOTKEY_ALREADY_REGISTERED), f'Old hotkey lost: {res_check[0]}'

    # 4b. Repeated WM_HOTKEY toggle & hotkey disable/enable cycles leak zero GDI/USER handles
    gdi_before, user_before = gui_handles()
    for _ in range(10):
        shown_ev.clear()
        hidden_ev.clear()
        active_flag[0] = False
        user32.PostMessageW(hwnd, WM_HOTKEY, active_id, 0)
        assert shown_ev.wait(3)
        active_flag[0] = True
        user32.PostMessageW(hwnd, WM_HOTKEY, active_id, 0)
        assert hidden_ev.wait(3)
    gdi_after, user_after = gui_handles()
    assert gdi_after == gdi_before, f'GDI handle delta: {gdi_before} -> {gdi_after}'
    assert user_after == user_before, f'USER handle delta: {user_before} -> {user_after}'

    # 5. Exit cleanup: dispose() unregisters chosen_a completely (0 residue in Windows)
    mgr.dispose()
    freed_check = [None]
    def check_freed_and_exit():
        ctypes.set_last_error(0)
        ok = bool(user32.RegisterHotKey(rival_hwnd, 0x7788, pa.modifiers | MOD_NOREPEAT, pa.vk))
        if ok:
            user32.UnregisterHotKey(rival_hwnd, 0x7788)
        user32.UnregisterHotKey(rival_hwnd, 0x7799)
        freed_check[0] = ok
        rival.Close()
        form.Close()
        WinForms.Application.ExitThread()
    invoke_ui(form, check_freed_and_exit)
    t.join(3)
    assert freed_check[0] is True, 'Hotkey was not unregistered on exit'
    print('WIN32-HOTKEY-OK')
"""
        proc = subprocess.run(
            [sys.executable, "-B", "-c", probe],
            cwd=str(Path(__file__).resolve().parents[1]),
            capture_output=True,
            text=True,
            timeout=20,
        )
        self.assertEqual(proc.returncode, 0, f"probe failed:\n{proc.stdout}\n{proc.stderr}")
        self.assertEqual(proc.stdout.strip(), "WIN32-HOTKEY-OK")


if __name__ == "__main__":
    unittest.main()
