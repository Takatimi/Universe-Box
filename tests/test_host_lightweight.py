"""Unit tests for Python & WebView2 host lightweight optimizations."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from threading import Event
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from backend.__main__ import (
    ACTIVE_POLL_SECONDS,
    BOOT_POLL_SECONDS,
    DOM_GUARD_SCRIPT,
    IDLE_HIDDEN_POLL_SECONDS,
    IDLE_UNFOCUSED_POLL_SECONDS,
    _WakeEvent,
    _next_wait_seconds,
)
from backend.appearance import install_caption
from backend.bridge import Debounce
from backend.navigation import secure_window
from backend.service import Desktop, IconCache
from backend.tray import TrayController, invoke_ui
from backend.windows import WindowsShell, _ShellIconCache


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


class HostLightweightTests(unittest.TestCase):
    def test_tray_webview_visibility_memory_level_and_resource_disposal(self):
        class FakeMemoryLevel:
            Normal = "Normal"
            Low = "Low"

        class FakeIcon:
            def __init__(self, path):
                self.path = path
                self.disposed = False

            def Dispose(self):
                self.disposed = True

        class FakeMenu:
            def __init__(self):
                self.items = []
                self.Items = SimpleNamespace(Add=self.items.append)
                self.disposed = False

            def Dispose(self):
                self.disposed = True

        class FakeMenuItem:
            def __init__(self, text):
                self.text = text
                self.Click = EventSlot()

        class FakeNotifyIcon:
            def __init__(self):
                self.DoubleClick = EventSlot()
                self.Visible = False
                self.Icon = None
                self.ContextMenuStrip = None
                self.disposed = False

            def Dispose(self):
                self.disposed = True

        core = SimpleNamespace(
            MemoryUsageTargetLevel=FakeMemoryLevel.Normal,
            IsSuspended=False,
            Resume=Mock(),
        )
        webview_ctrl = SimpleNamespace(Visible=True, CoreWebView2=core)
        form = SimpleNamespace(
            FormClosing=EventSlot(),
            InvokeRequired=False,
            ShowInTaskbar=True,
            WindowState="Normal",
            Visible=True,
            browser=SimpleNamespace(webview=webview_ctrl),
            Hide=Mock(),
            Show=Mock(),
            Activate=Mock(),
            Close=Mock(),
        )
        visibility_events = []
        created_icons = []
        created_menus = []
        created_notifies = []

        def make_icon(path):
            ic = FakeIcon(path)
            created_icons.append(ic)
            return ic

        def make_menu():
            m = FakeMenu()
            created_menus.append(m)
            return m

        def make_notify():
            n = FakeNotifyIcon()
            created_notifies.append(n)
            return n

        forms_mod = SimpleNamespace(
            ContextMenuStrip=make_menu,
            NotifyIcon=make_notify,
            ToolStripMenuItem=FakeMenuItem,
            FormWindowState=SimpleNamespace(Minimized="Minimized", Normal="Normal"),
        )
        wv_core_mod = SimpleNamespace(CoreWebView2MemoryUsageTargetLevel=FakeMemoryLevel)
        icon_path = Path(__file__).resolve().parents[1] / "assets/icons/universe-box.ico"

        with patch.dict(
            "sys.modules",
            {
                "System": SimpleNamespace(Action=lambda fn: fn),
                "System.Drawing": SimpleNamespace(Icon=make_icon),
                "System.Windows.Forms": forms_mod,
                "Microsoft": SimpleNamespace(),
                "Microsoft.Web": SimpleNamespace(),
                "Microsoft.Web.WebView2": SimpleNamespace(),
                "Microsoft.Web.WebView2.Core": wv_core_mod,
            },
        ):
            tray = TrayController(
                form,
                icon_path,
                on_exit=Mock(),
                on_visibility_change=visibility_events.append,
            )
            tray.install()
            self.assertEqual(len(form.FormClosing.handlers), 1)
            self.assertEqual(len(created_notifies[0].DoubleClick.handlers), 1)

            # Hide to tray: WebView2 Visible=False + Low memory + form.Hide() without ShowInTaskbar flip
            tray.hide_to_tray()
            self.assertTrue(tray.is_hidden)
            self.assertFalse(webview_ctrl.Visible)
            self.assertEqual(core.MemoryUsageTargetLevel, FakeMemoryLevel.Low)
            self.assertTrue(form.ShowInTaskbar)
            form.Hide.assert_called_once()
            self.assertEqual(visibility_events, [False])

            # Simulate suspended renderer before restore: show_from_tray resumes & restores Normal + Visible=True
            core.IsSuspended = True
            tray.show_from_tray()
            self.assertFalse(tray.is_hidden)
            core.Resume.assert_called_once()
            self.assertEqual(core.MemoryUsageTargetLevel, FakeMemoryLevel.Normal)
            self.assertTrue(webview_ctrl.Visible)
            self.assertTrue(form.ShowInTaskbar)
            form.Show.assert_called_once()
            form.Activate.assert_called_once()
            self.assertEqual(visibility_events, [False, True])

            # Exit disposes NotifyIcon, ContextMenuStrip, Icon, and detaches ALL event listeners
            tray.exit_app()
            self.assertEqual(len(form.FormClosing.handlers), 0)
            self.assertEqual(len(created_notifies[0].DoubleClick.handlers), 0)
            self.assertTrue(all(len(it.Click.handlers) == 0 for it in created_menus[0].items))
            self.assertTrue(created_notifies[0].disposed)
            self.assertIsNone(created_notifies[0].Icon)
            self.assertIsNone(created_notifies[0].ContextMenuStrip)
            self.assertTrue(created_menus[0].disposed)
            self.assertTrue(created_icons[0].disposed)
            form.Close.assert_called_once()

            # Repeated dispose is safe and idempotent
            tray.dispose()

    def test_invoke_ui_direct_and_cross_thread_wait_handle_close(self):
        called = []
        direct_form = SimpleNamespace(InvokeRequired=False, Invoke=Mock())
        invoke_ui(direct_form, lambda: called.append("direct"))
        self.assertEqual(called, ["direct"])
        direct_form.Invoke.assert_not_called()

        wait_handle = SimpleNamespace(WaitOne=Mock(), Close=Mock())
        ar = SimpleNamespace(AsyncWaitHandle=wait_handle)
        def begin(action):
            action()
            return ar
        end = Mock()
        cross_form = SimpleNamespace(InvokeRequired=True, BeginInvoke=begin, EndInvoke=end, Invoke=Mock())
        with patch.dict("sys.modules", {"System": SimpleNamespace(Action=lambda fn: fn)}):
            invoke_ui(cross_form, lambda: called.append("cross"))
        self.assertEqual(called, ["direct", "cross"])
        wait_handle.WaitOne.assert_called_once()
        end.assert_called_once_with(ar)
        wait_handle.Close.assert_called_once()
        cross_form.Invoke.assert_not_called()

    @unittest.skipUnless(sys.platform == "win32", "WinForms handle verification requires Windows")
    def test_real_winforms_invoke_ui_does_not_accumulate_kernel_handles(self):
        probe = (
            "import ctypes, threading\n"
            "import clr\n"
            "clr.AddReference('System.Windows.Forms')\n"
            "import System, System.Windows.Forms as WinForms\n"
            "from backend.tray import invoke_ui\n"
            "k32 = ctypes.windll.kernel32\n"
            "k32.GetCurrentProcess.restype = ctypes.c_void_p\n"
            "k32.GetProcessHandleCount.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint32)]\n"
            "def hcnt():\n"
            "    c = ctypes.c_uint32()\n"
            "    k32.GetProcessHandleCount(k32.GetCurrentProcess(), ctypes.byref(c))\n"
            "    return c.value\n"
            "ready = threading.Event()\n"
            "box = [None]\n"
            "def ui():\n"
            "    f = WinForms.Form()\n"
            "    f.ShowInTaskbar = False\n"
            "    f.Opacity = 0\n"
            "    _ = f.Handle\n"
            "    box[0] = f\n"
            "    ready.set()\n"
            "    WinForms.Application.Run(f)\n"
            "t = threading.Thread(target=ui, daemon=True)\n"
            "t.start()\n"
            "assert ready.wait(5)\n"
            "f = box[0]\n"
            "invoke_ui(f, lambda: None)\n"
            "System.GC.Collect(); System.GC.WaitForPendingFinalizers()\n"
            "before = hcnt()\n"
            "for _ in range(30):\n"
            "    invoke_ui(f, lambda: None)\n"
            "after = hcnt()\n"
            "invoke_ui(f, f.Close)\n"
            "t.join(3)\n"
            "assert after - before <= 2, f'handle delta too high: {before} -> {after}'\n"
            "print('HANDLES-OK')\n"
        )
        proc = subprocess.run(
            [sys.executable, "-B", "-c", probe],
            cwd=str(Path(__file__).resolve().parents[1]),
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(proc.returncode, 0, f"probe failed:\n{proc.stdout}\n{proc.stderr}")
        self.assertEqual(proc.stdout.strip(), "HANDLES-OK")

    def test_appearance_install_caption_idempotent_and_detaches_on_close(self):
        form = SimpleNamespace(
            IsHandleCreated=True,
            ContainsFocus=True,
            Handle=SimpleNamespace(ToInt64=lambda: 123),
            Activated=EventSlot(),
            Deactivate=EventSlot(),
            HandleCreated=EventSlot(),
            SystemColorsChanged=EventSlot(),
            FormClosed=EventSlot(),
        )
        sys_forms = SimpleNamespace(SystemInformation=SimpleNamespace(HighContrast=False))
        with patch.dict("sys.modules", {"System.Windows.Forms": sys_forms}), \
                patch("backend.appearance.set_caption") as set_cap:
            install_caption(form)
            install_caption(form)  # Second call is a no-op (no duplicate listeners)
            self.assertEqual(len(form.Activated.handlers), 1)
            self.assertEqual(len(form.Deactivate.handlers), 1)
            self.assertEqual(len(form.HandleCreated.handlers), 1)
            self.assertEqual(len(form.SystemColorsChanged.handlers), 1)
            self.assertEqual(len(form.FormClosed.handlers), 1)
            self.assertEqual(set_cap.call_count, 1)

            form.FormClosed.fire()
            self.assertEqual(len(form.Activated.handlers), 0)
            self.assertEqual(len(form.Deactivate.handlers), 0)
            self.assertEqual(len(form.HandleCreated.handlers), 0)
            self.assertEqual(len(form.SystemColorsChanged.handlers), 0)
            self.assertEqual(len(form.FormClosed.handlers), 0)

    def test_secure_window_disposes_old_icon_and_hooks_minimize_memory_level(self):
        class FakeIcon:
            def __init__(self, path):
                self.path = path
                self.disposed = False

            def Dispose(self):
                self.disposed = True

        class FakeMemoryLevel:
            Normal = "Normal"
            Low = "Low"

        old_icon = FakeIcon("old.ico")
        core = SimpleNamespace(
            MemoryUsageTargetLevel=FakeMemoryLevel.Normal,
            NavigationStarting=EventSlot(),
            FrameNavigationStarting=EventSlot(),
            NewWindowRequested=EventSlot(),
            Settings=SimpleNamespace(AreDefaultContextMenusEnabled=True),
        )
        control = SimpleNamespace(AllowExternalDrop=False, CoreWebView2=core)
        form = SimpleNamespace(
            Icon=old_icon,
            Controls=[control],
            InvokeRequired=False,
            WindowState="Normal",
            Visible=True,
            Resize=EventSlot(),
            FormClosed=EventSlot(),
        )
        vis_events = []
        icon_path = Path(__file__).resolve().parents[1] / "assets/icons/universe-box.ico"
        wv_core_mod = SimpleNamespace(CoreWebView2MemoryUsageTargetLevel=FakeMemoryLevel)

        with patch.dict(
            "sys.modules",
            {
                "System.Drawing": SimpleNamespace(Icon=FakeIcon),
                "Microsoft": SimpleNamespace(),
                "Microsoft.Web": SimpleNamespace(),
                "Microsoft.Web.WebView2": SimpleNamespace(),
                "Microsoft.Web.WebView2.Core": wv_core_mod,
            },
        ):
            secure_window(form, "http://127.0.0.1/app", icon_path, on_visibility_change=vis_events.append)
            self.assertTrue(old_icon.disposed)
            self.assertIsNot(form.Icon, old_icon)
            self.assertEqual(len(form.Resize.handlers), 1)
            self.assertEqual(len(form.FormClosed.handlers), 1)

            # Minimize sets Low memory target and notifies visibility False
            form.WindowState = "Minimized"
            form.Resize.fire()
            self.assertEqual(core.MemoryUsageTargetLevel, FakeMemoryLevel.Low)
            self.assertEqual(vis_events, [False])

            # Restore sets Normal memory target and notifies visibility True
            form.WindowState = "Normal"
            form.Resize.fire()
            self.assertEqual(core.MemoryUsageTargetLevel, FakeMemoryLevel.Normal)
            self.assertEqual(vis_events, [False, True])

            # Hidden form resize while restoring from minimized does not flip back to Normal
            form.WindowState = "Minimized"
            form.Resize.fire()
            form.Visible = False
            form.WindowState = "Normal"
            form.Resize.fire()
            self.assertEqual(core.MemoryUsageTargetLevel, FakeMemoryLevel.Low)

            # FormClosed detaches Resize and FormClosed handlers
            form.FormClosed.fire()
            self.assertEqual(len(form.Resize.handlers), 0)
            self.assertEqual(len(form.FormClosed.handlers), 0)

    def test_icon_cache_bounds_lru_eviction_and_desktop_pruning(self):
        cache = IconCache(max_entries=2, max_bytes=10)
        cache.put("a", (1,), "12345")
        cache.put("b", (1,), "12345")
        self.assertEqual(len(cache), 2)
        self.assertEqual(cache.total_bytes, 10)
        # Touch 'a' so 'b' becomes LRU
        self.assertEqual(cache.get("a", (1,)), (True, "12345"))
        cache.put("c", (1,), "12345")
        self.assertEqual(len(cache), 2)
        self.assertEqual(cache.get("b", (1,)), (False, None))
        self.assertEqual(cache.get("a", (1,)), (True, "12345"))
        self.assertEqual(cache.get("c", (1,)), (True, "12345"))
        # Oversized icon (> max_bytes) is skipped without evicting existing entries
        cache.put("huge", (1,), "x" * 20)
        self.assertEqual(len(cache), 2)
        self.assertEqual(cache.get("huge", (1,)), (False, None))

        # Desktop scan respects icon cache cap and prunes deleted files
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            user = base / "user"
            user.mkdir()
            for name in ("a.txt", "b.txt", "c.txt"):
                (user / name).write_text("hi")
            shell = Mock()
            shell.roots.return_value = {"user": user}
            shell.icon.side_effect = lambda p: f"icon:{p.name}"
            desktop = Desktop(shell, base / "data", icon_cache_entries=2, icon_cache_bytes=1024)
            desktop.scan()
            self.assertLessEqual(len(desktop._icon_cache), 2)
            self.assertEqual(shell.icon.call_count, 3)

            # Removing files prunes stale keys from cache
            (user / "b.txt").unlink()
            (user / "c.txt").unlink()
            desktop.scan()
            self.assertEqual(len(desktop._icon_cache), 1)

    def test_shell_icon_cache_deduplication_and_ico_bypass(self):
        cache = _ShellIconCache(max_entries=2, max_bytes=20)
        cache.put(10, "data:a")
        cache.put(20, "data:b")
        self.assertEqual(cache.get(10), "data:a")
        cache.put(30, "data:c")
        self.assertIsNone(cache.get(20))
        self.assertEqual(cache.get(10), "data:a")
        self.assertEqual(cache.get(30), "data:c")

        ws = WindowsShell(icon_cache_entries=8, icon_cache_bytes=4096)
        fake_img = Mock()
        fake_img.save.side_effect = lambda buf, fmt: buf.write(b"PNGDATA")
        destroyed = []

        def fake_shget(path_str, attrs, flags):
            return 1, (999, 50, 0, "", "")

        fake_win32gui = SimpleNamespace(DestroyIcon=destroyed.append)
        fake_shell = SimpleNamespace(SHGetFileInfo=fake_shget)
        fake_shellcon = SimpleNamespace(SHGFI_ICON=1, SHGFI_LARGEICON=2)
        with patch("backend.windows.com") as mock_com, \
                patch("backend.windows.render", return_value=fake_img) as mock_render, \
                patch.dict(
                    "sys.modules",
                    {
                        "win32gui": fake_win32gui,
                        "win32com": SimpleNamespace(),
                        "win32com.shell": SimpleNamespace(shell=fake_shell, shellcon=fake_shellcon),
                    },
                ):
            mock_com.return_value.__enter__ = Mock(return_value=None)
            mock_com.return_value.__exit__ = Mock(return_value=False)

            icon1 = ws.icon(Path("a.txt"))
            icon2 = ws.icon(Path("b.txt"))
            self.assertEqual(icon1, icon2)
            self.assertIs(icon1, icon2)  # Shared string reference in memory
            self.assertEqual(mock_render.call_count, 1)  # Rendered once for shared iIcon
            self.assertEqual(len(destroyed), 2)  # Both HICONs destroyed immediately

            # .ico bypasses iIcon cache so in-place edits are never stale
            ws.icon(Path("custom.ico"))
            self.assertEqual(mock_render.call_count, 2)
            self.assertEqual(len(destroyed), 3)

    def test_adaptive_pump_wait_debounce_and_dom_guard_idempotency(self):
        self.assertEqual(_next_wait_seconds(False, False, None, False, False), BOOT_POLL_SECONDS)
        self.assertEqual(_next_wait_seconds(True, True, None, False, True), 0.0)
        self.assertEqual(_next_wait_seconds(True, True, None, False, True, sync_backoff=True), BOOT_POLL_SECONDS)
        self.assertEqual(_next_wait_seconds(True, False, None, False, True), IDLE_HIDDEN_POLL_SECONDS)
        self.assertEqual(_next_wait_seconds(True, False, None, False, False), IDLE_UNFOCUSED_POLL_SECONDS)
        self.assertEqual(_next_wait_seconds(True, False, None, True, False), ACTIVE_POLL_SECONDS)
        # Pending file change while hidden shortens wait to debounce deadline
        self.assertAlmostEqual(_next_wait_seconds(True, False, 0.08, False, True), 0.08)

        db = Debounce()
        self.assertIsNone(db.remaining(10.0))
        db.change(10.0)
        self.assertAlmostEqual(db.remaining(10.05), 0.15)
        self.assertEqual(db.remaining(10.3), 0.0)

        woke = Event()
        sig = _WakeEvent(woke.set)
        sig.set()
        self.assertTrue(sig.is_set())
        self.assertTrue(woke.is_set())

        node = shutil.which("node")
        if node:
            script = r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(0, 'utf8');
let count = 0;
const ctx = vm.createContext({ window: { addEventListener() { count++; } } });
vm.runInContext(src, ctx);
const first = count;
vm.runInContext(src, ctx);
assert.equal(count, first, 'DOM_GUARD_SCRIPT must not duplicate listeners on reload');
console.log('GUARD-IDEMPOTENT-OK');
"""
            proc = subprocess.run(
                [node, "-e", script],
                input=DOM_GUARD_SCRIPT,
                capture_output=True,
                text=True,
                timeout=10,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertEqual(proc.stdout.strip(), "GUARD-IDEMPOTENT-OK")


if __name__ == "__main__":
    unittest.main()
