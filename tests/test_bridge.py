from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import Mock, patch
from urllib.parse import urlsplit

from backend.__main__ import pump_once
from backend.bridge import Api, Debounce, dispatch
from backend.ui import bundle, serve
from backend.navigation import restrict_navigation, secure_window


class Bridge(unittest.TestCase):
    def test_form_icon(self):
        drawing = Mock()
        form = Mock(Controls=[Mock()], Invoke=lambda install: install())
        icon = Path(__file__).resolve().parents[1] / "assets/icons/universe-box.ico"
        with patch.dict("sys.modules", {"System": Mock(Action=lambda f: f),
                                        "System.Drawing": drawing}), \
                patch("backend.navigation.restrict_navigation") as restrict:
            secure_window(form, "app", icon)
        drawing.Icon.assert_called_once_with(str(icon))
        self.assertIs(form.Icon, drawing.Icon.return_value)
        restrict.assert_called_once_with(form.Controls[0].CoreWebView2, "app")

    def test_api(self):
        sync = Event()
        desktop, changed = Mock(), Mock()
        ready = Mock(return_value=False)
        api = Api(desktop, ready, changed, sync)
        self.assertEqual(api.get_workspace()["error"]["code"], "NOT_READY")
        desktop.scan.assert_not_called()
        ready.return_value = True
        desktop.scan.return_value = {}
        self.assertEqual(api.get_workspace(), dict(ok=True, data={}))
        self.assertTrue(sync.is_set())
        api.assign_item("id", None)
        changed.assert_called_once()
        desktop.launch.side_effect = PermissionError("secret")
        result = api.launch_item("id")
        self.assertNotIn("secret", str(result))
        self.assertEqual(result["error"]["code"], "ACCESS_DENIED")

    def test_surface_and_invalid_arguments(self):
        desktop = Mock()
        api = Api(desktop, lambda: True, Mock(), Event())
        self.assertEqual(
            {k for k in dir(api) if not k.startswith("_")},
            {
                "get_workspace",
                "assign_item",
                "launch_item",
                "create_target",
                "update_target",
                "delete_target",
                "reorder_targets",
                "set_pinned",
                "pick_external_items",
                "remove_external_item",
            },
        )
        for method, args in [(api.get_workspace, ("extra",)), (api.assign_item, ()),
                             (api.assign_item, ("a",)), (api.assign_item, ("a", "b", 1)),
                             (api.assign_item, (None, 123)), (api.assign_item, ("a", {})),
                             (api.launch_item, ()), (api.launch_item, ({},)),
                             (api.launch_item, ("a", "b")),
                             (api.create_target, ()), (api.create_target, ("x",)),
                             (api.create_target, ("x", "main", 123)),
                             (api.create_target, ("x", "main", None, "extra")),
                             (api.update_target, ()), (api.update_target, ("t", "not-dict")),
                             (api.update_target, ("t", {}, "extra")),
                             (api.delete_target, ()), (api.delete_target, ("t",)),
                             (api.delete_target, ("t", 123)),
                             (api.delete_target, ("t", None, "extra")),
                             (api.reorder_targets, ()), (api.reorder_targets, ("not-list",)),
                             (api.reorder_targets, (["a"], "extra")),
                             (api.set_pinned, ()), (api.set_pinned, ("item", "id", "yes")),
                             (api.set_pinned, ("item", "id", True, "extra")),
                             (api.pick_external_items, ()), (api.pick_external_items, (123,)),
                             (api.pick_external_items, (None, 123)),
                             (api.pick_external_items, (None, "file", "extra")),
                             (api.remove_external_item, ()), (api.remove_external_item, (123,)),
                             (api.remove_external_item, ("id", "extra"))]:
            result = method(*args)
            self.assertFalse(result["ok"])
            self.assertEqual(result["error"]["code"], "INVALID_ARGUMENT")
        self.assertFalse(desktop.mock_calls)

    def test_events(self):
        queue = Debounce()
        for n in range(50):
            queue.change(n / 1000)
        self.assertFalse(queue.due(.2))
        self.assertTrue(queue.due(.3))
        self.assertFalse(queue.due(.4))
        win = Mock()
        self.assertTrue(dispatch(win, "window-visibility-changed", dict(visible=False)))
        self.assertIn('"visible": false', win.run_js.call_args.args[0])
        win.run_js.side_effect = RuntimeError("closed")
        self.assertFalse(dispatch(win, "desktop-changed", None))

    def test_pump_resilience(self):
        win = Mock()
        win.native.Handle.ToInt64.side_effect = RuntimeError("disposed")
        gui = Mock(IsWindowVisible=Mock(return_value=True),
                   IsIconic=Mock(return_value=False),
                   GetForegroundWindow=Mock(return_value=42))
        sync = Event()
        sync.set()
        pending = Debounce()
        pending.change(0.0)
        # Native handle error does not raise or drop sync/pending.
        self.assertIsNone(pump_once(win, gui, lambda: True, sync, pending, None, 1.0))
        self.assertTrue(sync.is_set())
        self.assertIsNotNone(pending.deadline)

        # trusted() error also preserves state without crashing.
        win.native.Handle.ToInt64.side_effect = None
        win.native.Handle.ToInt64.return_value = 42
        bad_trusted = Mock(side_effect=RuntimeError("url unavailable"))
        self.assertIsNone(pump_once(win, gui, bad_trusted, sync, pending, None, 1.0))
        self.assertTrue(sync.is_set())
        self.assertIsNotNone(pending.deadline)

        # Failed dispatch keeps sync set and re-arms pending desktop-changed.
        win.run_js.side_effect = RuntimeError("webview suspended")
        self.assertIsNone(pump_once(win, gui, lambda: True, sync, pending, None, 1.0))
        self.assertTrue(sync.is_set())
        self.assertIsNotNone(pending.deadline)

        # Healthy dispatch updates visibility, clears sync, and flushes pending.
        win.run_js.reset_mock()
        win.run_js.side_effect = None
        self.assertTrue(pump_once(win, gui, lambda: True, sync, pending, None, 2.0))
        self.assertFalse(sync.is_set())
        self.assertIsNone(pending.deadline)
        self.assertEqual(win.run_js.call_count, 2)

    def test_error_sanitization(self):
        desktop = Mock()
        desktop.scan.side_effect = OSError(r"C:\Users\secret\desktop")
        desktop.launch.side_effect = RuntimeError(r"C:\Users\secret\boom")
        api = Api(desktop, lambda: True, Mock(), Event())
        for res in (api.get_workspace(), api.launch_item("a")):
            self.assertFalse(res["ok"])
            self.assertNotIn("secret", res["error"]["message"])
            self.assertNotIn("C:\\", res["error"]["message"])
        self.assertEqual(api.get_workspace()["error"]["code"], "IO_ERROR")
        self.assertEqual(api.launch_item("a")["error"]["code"], "INTERNAL")

    def test_navigation(self):
        class Hook:
            def __iadd__(self, handler):
                self.handler = handler
                return self

        core = Mock(NavigationStarting=Hook(), FrameNavigationStarting=Hook(),
                    NewWindowRequested=Hook())
        app = "http://127.0.0.1:8123/token/index.html"
        restrict_navigation(core, app)
        for destination in [app, app + "?mock=1", "file:///x", "https://example.invalid"]:
            args = Mock(Uri=destination, Cancel=False, Handled=False)
            core.NavigationStarting.handler(None, args)
            self.assertEqual(args.Cancel, destination != app)
            core.FrameNavigationStarting.handler(None, args)
            self.assertTrue(args.Cancel)
            core.NewWindowRequested.handler(None, args)
            self.assertTrue(args.Handled)

    def test_origin(self):
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            (folder / "index.html").write_bytes(b"hello")
            (folder / "assets" / "fake.png").mkdir(parents=True)
            (folder / "secret.txt").write_bytes(b"secret")
            self.assertEqual(list(bundle(folder).keys()), ["index.html"])
            with serve(folder) as address:
                url = urlsplit(address)
                conn = HTTPConnection(url.hostname, url.port, timeout=3)
                for path, host, status in [(url.path, url.netloc, 200),
                        (url.path, "other.invalid", 404), ("/index.html", url.netloc, 404),
                        (url.path.replace("index.html", "../secret.txt"), url.netloc, 404)]:
                    conn.request("GET", path, headers={"Host": host})
                    response = conn.getresponse()
                    self.assertEqual(response.status, status)
                    self.assertNotIn(b"secret", response.read())
                    conn.close()

