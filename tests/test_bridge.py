from http.client import HTTPConnection
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import Mock, patch
from urllib.parse import urlsplit

from backend.__main__ import DOM_GUARD_SCRIPT, make_drop_trusted, pump_once
from backend.bridge import Api, Debounce, dispatch
from backend.ui import bundle, serve
from backend.navigation import (
    UB_EXTERNAL_DROP_TYPE,
    _same_clr_object,
    attach_native_drop,
    restrict_navigation,
    secure_window,
)
from backend.service import PendingDropStore


class Bridge(unittest.TestCase):
    def test_form_icon(self):
        drawing = Mock()
        control = Mock(AllowExternalDrop=False)
        form = Mock(Controls=[control], Invoke=lambda install: install())
        icon = Path(__file__).resolve().parents[1] / "assets/icons/universe-box.ico"
        drop_store = PendingDropStore()
        trusted = lambda: True
        loaded_ready = Event()
        with patch.dict("sys.modules", {"System": Mock(Action=lambda f: f),
                                        "System.Drawing": drawing}), \
                patch("backend.navigation.restrict_navigation") as restrict, \
                patch("backend.navigation.attach_native_drop") as attach:
            secure_window(
                form,
                "app",
                icon,
                trusted=trusted,
                drop_store=drop_store,
                loaded_ready=loaded_ready,
            )
        drawing.Icon.assert_called_once_with(str(icon))
        self.assertIs(form.Icon, drawing.Icon.return_value)
        self.assertTrue(control.AllowExternalDrop)
        restrict.assert_called_once_with(control.CoreWebView2, "app")
        attach.assert_called_once_with(
            control.CoreWebView2, "app", trusted, drop_store, loaded_ready=loaded_ready
        )

        # When form.browser.webview is control and has on_script_notify, secure_window wraps WebMessageReceived
        orig_notify = Mock()
        form.browser.webview = control
        form.browser.on_script_notify = orig_notify
        with patch.dict("sys.modules", {"System": Mock(Action=lambda f: f),
                                        "System.Drawing": drawing}), \
                patch("backend.navigation.restrict_navigation"), \
                patch("backend.navigation.attach_native_drop") as attach_wrapped:
            secure_window(
                form,
                "app",
                icon,
                trusted=trusted,
                drop_store=drop_store,
                loaded_ready=loaded_ready,
            )
        attach_wrapped.assert_called_once_with(
            control.CoreWebView2,
            "app",
            trusted,
            drop_store,
            loaded_ready=loaded_ready,
            webview_control=control,
            orig_handler=orig_notify,
        )

    def test_secure_window_clr_wrapper_equality_unbinds_on_script_notify(self):
        import json

        class MultiHook:
            def __init__(self):
                self.handlers = []

            def __iadd__(self, fn):
                self.handlers.append(fn)
                return self

            def __isub__(self, fn):
                self.handlers.remove(fn)
                return self

            def fire(self, sender, args):
                for fn in list(self.handlers):
                    fn(sender, args)

        class SharedNativeWebView:
            def __init__(self, native_id):
                self.native_id = native_id
                self.AllowExternalDrop = False
                self.WebMessageReceived = MultiHook()
                self.CoreWebView2 = Mock(WebMessageReceived=MultiHook())

        class ClrWrapper:
            """Simulates pythonnet returning distinct Python wrappers for the same CLR control."""

            def __init__(self, native):
                self._native = native

            @property
            def AllowExternalDrop(self):
                return self._native.AllowExternalDrop

            @AllowExternalDrop.setter
            def AllowExternalDrop(self, val):
                self._native.AllowExternalDrop = val

            @property
            def CoreWebView2(self):
                return self._native.CoreWebView2

            @property
            def WebMessageReceived(self):
                return self._native.WebMessageReceived

            @WebMessageReceived.setter
            def WebMessageReceived(self, hook):
                self._native.WebMessageReceived = hook

            def Equals(self, other):
                return isinstance(other, ClrWrapper) and self._native.native_id == other._native.native_id

            def __eq__(self, other):
                # Deliberately identity-only __eq__ to prove CLR .Equals() drives matching.
                return self is other

        class FakeWebViewFile:
            def __init__(self, path):
                self.Path = path

        class ForgedObject:
            def __init__(self, path):
                self.Path = path

        class StrictEdgeBrowser:
            """Mimics pywebview EdgeChrome.on_script_notify without swallowing JSONDecodeError."""

            def __init__(self, webview_wrapper):
                self.webview = webview_wrapper
                self.calls = []
                self.errors = []
                self.webview.WebMessageReceived += self.on_script_notify

            def on_script_notify(self, sender, args):
                try:
                    raw = args.get_WebMessageAsJson()
                    func_name, func_param, value_id = json.loads(raw)
                    parsed_param = json.loads(func_param)
                    self.calls.append((func_name, parsed_param, value_id))
                except Exception as exc:
                    self.errors.append(exc)
                    raise

        native_a = SharedNativeWebView("webview-1")
        native_other = SharedNativeWebView("webview-2")
        wrapper_browser = ClrWrapper(native_a)
        wrapper_control = ClrWrapper(native_a)
        wrapper_other = ClrWrapper(native_other)

        self.assertIsNot(wrapper_browser, wrapper_control)
        self.assertTrue(wrapper_browser.Equals(wrapper_control))
        self.assertTrue(_same_clr_object(wrapper_browser, wrapper_control))
        self.assertFalse(_same_clr_object(wrapper_browser, wrapper_other))
        self.assertFalse(_same_clr_object(None, wrapper_control))
        self.assertFalse(_same_clr_object(wrapper_browser, None))

        browser = StrictEdgeBrowser(wrapper_browser)
        self.assertEqual(len(native_a.WebMessageReceived.handlers), 1)

        form = Mock(
            Controls=[wrapper_control],
            browser=browser,
            Invoke=lambda install: install(),
        )
        icon = Path(__file__).resolve().parents[1] / "assets/icons/universe-box.ico"
        url = "http://127.0.0.1:8123/token/index.html"
        now = [500.0]
        store = PendingDropStore(ttl=3.0, clock=lambda: now[0])
        loaded_ready = Event()
        loaded_ready.set()

        with patch.dict("sys.modules", {"System": Mock(Action=lambda f: f), "System.Drawing": Mock()}), \
                patch("backend.navigation.restrict_navigation") as restrict, \
                patch("backend.navigation._webview_file_types", return_value=(FakeWebViewFile,)):
            secure_window(
                form,
                url,
                icon,
                trusted=lambda: True,
                drop_store=store,
                loaded_ready=loaded_ready,
            )

        restrict.assert_called_once_with(native_a.CoreWebView2, url)
        self.assertTrue(native_a.AllowExternalDrop)
        # Wrapped branch must be hit: original on_script_notify removed, single wrapper bound, fallback CoreWebView2 untouched
        self.assertEqual(len(native_a.WebMessageReceived.handlers), 1)
        self.assertNotIn(browser.on_script_notify, native_a.WebMessageReceived.handlers)
        self.assertEqual(len(native_a.CoreWebView2.WebMessageReceived.handlers), 0)

        def make_args(msg_json, objs=None, source=url):
            return Mock(
                Source=source,
                WebMessageAsJson=msg_json,
                AdditionalObjects=objs,
                get_Source=lambda: source,
                get_WebMessageAsJson=lambda: msg_json,
                get_AdditionalObjects=lambda: objs,
            )

        # 1. Single-event atomic ub-external-drop: consumed ONCE, ZERO on_script_notify calls, ZERO exceptions
        native_a.WebMessageReceived.fire(
            None,
            make_args(
                json.dumps({"type": UB_EXTERNAL_DROP_TYPE, "nonce": "nonce-clr-0001", "targetId": "work"}),
                objs=[FakeWebViewFile(r"C:\Docs\clr.pdf"), ForgedObject(r"C:\evil.exe")],
            ),
        )
        self.assertEqual(len(browser.calls), 0)
        self.assertEqual(len(browser.errors), 0)
        self.assertEqual(store.consume("nonce-clr-0001", "work"), (r"C:\Docs\clr.pdf",))
        self.assertIsNone(store.consume("nonce-clr-0001", "work"))

        # 2. Legacy '"FilesDropped"': silently dropped, ZERO writes, ZERO on_script_notify calls, ZERO exceptions
        native_a.WebMessageReceived.fire(
            None,
            make_args('"FilesDropped"', objs=[FakeWebViewFile(r"C:\Docs\legacy.pdf")]),
        )
        self.assertEqual(len(browser.calls), 0)
        self.assertEqual(len(browser.errors), 0)
        self.assertEqual(len(store._batches), 0)

        # 3. Standard pywebview.api RPC: forwarded ONCE to original on_script_notify, ZERO exceptions
        native_a.WebMessageReceived.fire(
            None,
            make_args(json.dumps(["get_workspace", "[]", "42"])),
        )
        self.assertEqual(browser.calls, [("get_workspace", [], "42")])
        self.assertEqual(len(browser.errors), 0)

    def test_attach_native_drop_filters_source_trusted_and_types(self):
        import json

        class Hook:
            def __iadd__(self, handler):
                self.handler = handler
                return self

        class FakeWebViewFile:
            def __init__(self, path):
                self.Path = path

        class FakeWebViewHandle:
            def __init__(self, path):
                self.Path = path

        class ForgedObject:
            def __init__(self, path):
                self.Path = path

        core = Mock(WebMessageReceived=Hook())
        url = "http://127.0.0.1:8123/token/index.html"
        trusted_flag = [True]
        now = [100.0]
        store = PendingDropStore(ttl=3.0, clock=lambda: now[0])
        attach_native_drop(
            core,
            url,
            lambda: trusted_flag[0],
            store,
            file_types=(FakeWebViewFile, FakeWebViewHandle),
        )
        handler = core.WebMessageReceived.handler

        def send_atomic(nonce, target_id, objs, source=url):
            msg = json.dumps({"type": UB_EXTERNAL_DROP_TYPE, "nonce": nonce, "targetId": target_id})
            handler(None, Mock(Source=source, WebMessageAsJson=msg, AdditionalObjects=objs))

        def send_legacy_arm(nonce, target_id, source=url):
            msg = json.dumps(["arm_external_drop", json.dumps([nonce, target_id]), "1"])
            handler(None, Mock(Source=source, WebMessageAsJson=msg, AdditionalObjects=None))

        def send_legacy_files(objs, source=url):
            handler(None, Mock(Source=source, WebMessageAsJson='"FilesDropped"', AdditionalObjects=objs))

        # Untrusted or wrong source ignored
        trusted_flag[0] = False
        send_atomic("nonce-untrusted-1", "work", [FakeWebViewFile(r"C:\a.txt")])
        self.assertIsNone(store.consume("nonce-untrusted-1", "work"))

        trusted_flag[0] = True
        send_atomic("nonce-bad-src-1", "work", [FakeWebViewFile(r"C:\a.txt")], source="https://evil.invalid/")
        self.assertIsNone(store.consume("nonce-bad-src-1", "work"))

        # Legacy 2-message protocol (arm_external_drop + "FilesDropped") is retired and binds nothing
        send_legacy_arm("nonce-legacy-001", "work")
        send_legacy_files([FakeWebViewFile(r"C:\Docs\legacy.pdf")])
        self.assertIsNone(store._pending_arm)
        self.assertEqual(len(store._batches), 0)
        self.assertIsNone(store.consume("nonce-legacy-001", "work"))

        # Valid single-event file + folder handle accepted even right after legacy messages; forged objects filtered out
        send_atomic(
            "nonce-valid-001",
            "work",
            [
                FakeWebViewFile(r"C:\Docs\report.pdf"),
                FakeWebViewHandle(r"C:\Docs\Folder"),
                ForgedObject(r"C:\Windows\System32\cmd.exe"),
                r"C:\Windows\win.ini",
            ],
        )
        self.assertEqual(
            store.consume("nonce-valid-001", "work"),
            (r"C:\Docs\report.pdf", r"C:\Docs\Folder"),
        )

        # Forged-only AdditionalObjects binds empty placeholder -> consume returns None
        send_atomic(
            "nonce-forged-002",
            "work",
            [ForgedObject(r"C:\Windows\System32\cmd.exe"), "plain-string"],
        )
        self.assertIsNone(store.consume("nonce-forged-002", "work"))

        # Unrelated/malformed WebMessage does not raise
        handler(None, Mock(Source=url, WebMessageAsJson="{bad-json", AdditionalObjects=None))
        handler(None, Mock(Source=url, WebMessageAsJson='["other_fn","[]","2"]', AdditionalObjects=None))

    def test_web_message_ui_thread_never_blocks_before_loaded_and_intercepts_atomic_drop(self):
        import json
        import time

        class MultiHook:
            def __init__(self):
                self.handlers = []

            def __iadd__(self, fn):
                self.handlers.append(fn)
                return self

            def __isub__(self, fn):
                self.handlers.remove(fn)
                return self

            def fire(self, sender, args):
                for fn in list(self.handlers):
                    fn(sender, args)

        class FakeWebViewFile:
            def __init__(self, path):
                self.Path = path

        class FakeWebViewHandle:
            def __init__(self, path):
                self.Path = path

        class ForgedObject:
            def __init__(self, path):
                self.Path = path

        url = "http://127.0.0.1:8123/token/index.html"
        loaded_ready = Event()  # NOT set yet -> simulates pre-loaded startup phase!
        blocking_trusted = Mock(side_effect=AssertionError("must never call trusted/get_current_url before loaded"))
        orig_notify = Mock()

        webview_ctrl = Mock(WebMessageReceived=MultiHook())
        webview_ctrl.WebMessageReceived += orig_notify
        core = Mock(WebMessageReceived=MultiHook())
        now = [200.0]
        store = PendingDropStore(ttl=3.0, clock=lambda: now[0])

        attach_native_drop(
            core,
            url,
            blocking_trusted,
            store,
            file_types=(FakeWebViewFile, FakeWebViewHandle),
            loaded_ready=loaded_ready,
            webview_control=webview_ctrl,
            orig_handler=orig_notify,
        )
        # pywebview's original handler was unbound and replaced by our single wrapper
        self.assertEqual(len(webview_ctrl.WebMessageReceived.handlers), 1)
        self.assertNotIn(orig_notify, webview_ctrl.WebMessageReceived.handlers)

        # Pre-loaded arrival of FilesDropped, commit_external_drop, ub-external-drop, and get_workspace:
        # Must return immediately, NEVER invoke blocking_trusted, NEVER enqueue anything, zero exceptions!
        t0 = time.monotonic()
        webview_ctrl.WebMessageReceived.fire(
            None,
            Mock(Source=url, WebMessageAsJson='"FilesDropped"', AdditionalObjects=[FakeWebViewFile(r"C:\a.txt")]),
        )
        webview_ctrl.WebMessageReceived.fire(
            None,
            Mock(
                Source=url,
                WebMessageAsJson=json.dumps(["commit_external_drop", json.dumps(["nonce-pre-0001", "work"]), "1"]),
                AdditionalObjects=None,
            ),
        )
        webview_ctrl.WebMessageReceived.fire(
            None,
            Mock(
                Source=url,
                WebMessageAsJson=json.dumps({"type": UB_EXTERNAL_DROP_TYPE, "nonce": "nonce-pre-0002", "targetId": "work"}),
                AdditionalObjects=[FakeWebViewFile(r"C:\b.txt")],
            ),
        )
        webview_ctrl.WebMessageReceived.fire(
            None,
            Mock(Source=url, WebMessageAsJson='["get_workspace","[]","2"]', AdditionalObjects=None),
        )
        elapsed = time.monotonic() - t0
        self.assertLess(elapsed, 0.5)
        blocking_trusted.assert_not_called()
        self.assertIsNone(store._pending_arm)
        self.assertEqual(len(store._batches), 0)
        # Both legacy '"FilesDropped"' and atomic ub-external-drop were intercepted (NOT forwarded to orig_notify);
        # only standard pywebview RPC calls (commit_external_drop, get_workspace) were forwarded cleanly.
        self.assertEqual(orig_notify.call_count, 2)

        # Now page finishes loaded: switch trusted to non-blocking True and set loaded_ready
        orig_notify.reset_mock()
        trusted_ok = Mock(return_value=True)
        webview_ctrl2 = Mock(WebMessageReceived=MultiHook())
        webview_ctrl2.WebMessageReceived += orig_notify
        attach_native_drop(
            core,
            url,
            trusted_ok,
            store,
            file_types=(FakeWebViewFile, FakeWebViewHandle),
            loaded_ready=loaded_ready,
            webview_control=webview_ctrl2,
            orig_handler=orig_notify,
        )
        loaded_ready.set()

        # Normal pywebview bridge call forwards to orig_notify without calling trusted_ok
        webview_ctrl2.WebMessageReceived.fire(
            None,
            Mock(Source=url, WebMessageAsJson='["get_workspace","[]","3"]', AdditionalObjects=None),
        )
        self.assertEqual(orig_notify.call_count, 1)
        trusted_ok.assert_not_called()

        # Post-loaded legacy '"FilesDropped"' is dropped silently (NOT forwarded, NOT bound)
        webview_ctrl2.WebMessageReceived.fire(
            None,
            Mock(Source=url, WebMessageAsJson='"FilesDropped"', AdditionalObjects=[FakeWebViewFile(r"C:\legacy.pdf")]),
        )
        self.assertEqual(orig_notify.call_count, 1)  # NOT incremented (zero pywebview error!)
        self.assertIsNone(store._pending_arm)
        self.assertEqual(len(store._batches), 0)
        trusted_ok.assert_not_called()

        # Post-loaded standard pywebview RPC (commit_external_drop) is forwarded ONCE to pywebview
        webview_ctrl2.WebMessageReceived.fire(
            None,
            Mock(
                Source=url,
                WebMessageAsJson=json.dumps(["commit_external_drop", json.dumps(["nonce-rpc-0001", "work"]), "4"]),
                AdditionalObjects=None,
            ),
        )
        self.assertEqual(orig_notify.call_count, 2)
        self.assertIsNone(store._pending_arm)
        self.assertEqual(len(store._batches), 0)

        # Single-event atomic ub-external-drop binds directly, filters forged objects, and NEVER calls orig_notify
        webview_ctrl2.WebMessageReceived.fire(
            None,
            Mock(
                Source=url,
                WebMessageAsJson=json.dumps({"type": UB_EXTERNAL_DROP_TYPE, "nonce": "nonce-atom-001", "targetId": "work"}),
                AdditionalObjects=[
                    FakeWebViewFile(r"C:\Docs\a.pdf"),
                    FakeWebViewHandle(r"C:\Docs\Dir"),
                    ForgedObject(r"C:\evil.exe"),
                    "plain-str",
                ],
            ),
        )
        self.assertEqual(orig_notify.call_count, 2)  # NOT incremented!
        self.assertEqual(
            store.consume("nonce-atom-001", "work"),
            (r"C:\Docs\a.pdf", r"C:\Docs\Dir"),
        )

        # Untrusted source ub-external-drop is still intercepted (never forwarded to orig_notify) and rejected
        webview_ctrl2.WebMessageReceived.fire(
            None,
            Mock(
                Source="https://evil.invalid/",
                WebMessageAsJson=json.dumps({"type": UB_EXTERNAL_DROP_TYPE, "nonce": "nonce-atom-evil", "targetId": "work"}),
                AdditionalObjects=[FakeWebViewFile(r"C:\Docs\evil.pdf")],
            ),
        )
        self.assertEqual(orig_notify.call_count, 2)  # Still NOT forwarded!
        self.assertIsNone(store.consume("nonce-atom-evil", "work"))

    def test_make_drop_trusted_is_non_blocking_and_checks_events_and_browser_url(self):
        url = "http://127.0.0.1:8123/token/index.html"
        guarded, loaded, stop = Event(), Event(), Event()
        win = Mock()
        win.get_current_url.side_effect = AssertionError("drop_trusted must never call blocking get_current_url()")
        win.native.browser.url = url

        drop_trusted = make_drop_trusted(lambda: win, url, guarded, loaded, stop)
        self.assertFalse(drop_trusted())
        guarded.set()
        self.assertFalse(drop_trusted())
        loaded.set()
        self.assertTrue(drop_trusted())

        win.native.browser.url = "https://evil.invalid/"
        self.assertFalse(drop_trusted())
        win.native.browser.url = None
        self.assertFalse(drop_trusted())
        win.native.browser.url = url
        stop.set()
        self.assertFalse(drop_trusted())
        win.get_current_url.assert_not_called()

    def test_pywebview_webview2_delegate_unbind_without_gui(self):
        import sys

        probe = (
            "import json; "
            "from threading import Event; "
            "from unittest.mock import Mock; "
            "import webview.platforms.edgechromium as ec; "
            "import System.Windows.Forms as WinForms; "
            "from System.Reflection import BindingFlags; "
            "from backend.navigation import UB_EXTERNAL_DROP_TYPE, _same_clr_object, attach_native_drop; "
            "from backend.service import PendingDropStore; "
            "form = WinForms.Form()\n"
            "wv = ec.WebView2()\n"
            "form.Controls.Add(wv)\n"
            "try:\n"
            "    ctl = list(form.Controls)[0]\n"
            "    assert wv is not ctl, 'pythonnet should return distinct wrapper from form.Controls'\n"
            "    assert wv.Equals(ctl) is True\n"
            "    assert _same_clr_object(wv, ctl) is True\n"
            "    class FakeFile:\n"
            "        def __init__(self, path): self.Path = path\n"
            "    class FakeBrowser:\n"
            "        def __init__(self):\n"
            "            self.calls = []\n"
            "            self.errors = []\n"
            "        def on_script_notify(self, s, a):\n"
            "            try:\n"
            "                fn, param, vid = json.loads(a.get_WebMessageAsJson())\n"
            "                self.calls.append((fn, json.loads(param), vid))\n"
            "            except Exception as exc:\n"
            "                self.errors.append(exc)\n"
            "                raise\n"
            "    b = FakeBrowser()\n"
            "    f = wv.GetType().GetField('WebMessageReceived', "
            "BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public)\n"
            "    assert f is not None\n"
            "    wv.WebMessageReceived += b.on_script_notify\n"
            "    before_inv = list(f.GetValue(wv).GetInvocationList())\n"
            "    assert len(before_inv) == 1\n"
            "    orig_del = before_inv[0]\n"
            "    url = 'http://127.0.0.1:8123/t/index.html'\n"
            "    ready = Event(); ready.set()\n"
            "    store = PendingDropStore()\n"
            "    # Unbind via the distinct wrapper ctl (as secure_window does when iterating form.Controls)\n"
            "    wrapped = attach_native_drop(Mock(), url, "
            "lambda: True, store, file_types=(FakeFile,), loaded_ready=ready, "
            "webview_control=ctl, orig_handler=b.on_script_notify)\n"
            "    after_inv = list(f.GetValue(wv).GetInvocationList())\n"
            "    assert len(after_inv) == 1\n"
            "    assert not orig_del.Equals(after_inv[0]), 'original on_script_notify delegate must be unbound'\n"
            "    # Direct invocation through wrapped handler verifies zero errors & single dispatch\n"
            "    def mk(msg, objs=None):\n"
            "        return Mock(Source=url, WebMessageAsJson=msg, AdditionalObjects=objs, "
            "get_Source=lambda: url, get_WebMessageAsJson=lambda: msg, get_AdditionalObjects=lambda: objs)\n"
            "    wrapped(None, mk(json.dumps({'type': UB_EXTERNAL_DROP_TYPE, 'nonce': 'nonce-real-clr1', 'targetId': 'work'}), [FakeFile(r'C:\\a.txt')]))\n"
            "    assert b.calls == [] and b.errors == []\n"
            "    assert store.consume('nonce-real-clr1', 'work') == (r'C:\\a.txt',)\n"
            "    wrapped(None, mk('\"FilesDropped\"', [FakeFile(r'C:\\legacy.txt')]))\n"
            "    assert b.calls == [] and b.errors == [] and len(store._batches) == 0\n"
            "    wrapped(None, mk(json.dumps(['get_workspace', '[]', '1'])))\n"
            "    assert b.calls == [('get_workspace', [], '1')] and b.errors == []\n"
            "    print('UNBIND-WRAP-OK')\n"
            "finally:\n"
            "    wv.Dispose()\n"
            "    form.Dispose()\n"
        )
        proc = subprocess.run(
            [sys.executable, "-B", "-c", probe],
            cwd=str(Path(__file__).resolve().parents[1]),
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(proc.returncode, 0, f"probe failed:\n{proc.stdout}\n{proc.stderr}")
        self.assertEqual(proc.stdout.strip(), "UNBIND-WRAP-OK")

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
                "get_settings",
                "get_hotkey_settings",
                "set_hotkey_settings",
                "get_launch_profiles",
                "set_launch_profile",
                "launch_target_group",
                "get_item_meta",
                "set_item_meta",
                "get_usage_stats",
                "set_sort_mode",
                "clear_usage_stats",
                "get_auto_rules",
                "save_auto_rules",
                "preview_auto_classify",
                "apply_auto_classify",
                "export_config",
                "pick_import_config",
                "import_config",
                "reveal_item_in_explorer",
                "open_item_as_admin",
                "copy_item_path",
                "relocate_missing_item",
                "cleanup_missing_items",
                "hide_to_tray",
                "save_appearance",
                "reset_appearance",
                "set_autostart",
                "assign_item",
                "assign_items_batch",
                "launch_item",
                "create_target",
                "update_target",
                "delete_target",
                "reorder_targets",
                "set_pinned",
                "pick_external_items",
                "commit_external_drop",
                "remove_external_item",
            },
        )
        self.assertFalse(hasattr(api, "arm_external_drop"))
        for method, args in [(api.get_workspace, ("extra",)), (api.assign_item, ()),
                             (api.assign_item, ("a",)), (api.assign_item, ("a", "b", 1)),
                             (api.assign_item, (None, 123)), (api.assign_item, ("a", {})),
                             (api.assign_items_batch, ()), (api.assign_items_batch, ("not-dict",)),
                             (api.assign_items_batch, ([],)),
                             (api.assign_items_batch, ({"item_ids": ["a"], "target_id": None}, "extra")),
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
                             (api.commit_external_drop, ()), (api.commit_external_drop, ("nonce-1234",)),
                             (api.commit_external_drop, (123, "work")),
                             (api.commit_external_drop, ("nonce-1234", 123)),
                             (api.commit_external_drop, ("nonce-1234", "work", r"C:\evil.exe")),
                             (api.remove_external_item, ()), (api.remove_external_item, (123,)),
                             (api.remove_external_item, ("id", "extra")),
                             (api.get_hotkey_settings, ("extra",)),
                             (api.set_hotkey_settings, ()), (api.set_hotkey_settings, ("Alt+Space",)),
                             (api.set_hotkey_settings, ({},)),
                             (api.set_hotkey_settings, ({"enabled": True}, "extra")),
                             (api.get_launch_profiles, ("extra",)),
                             (api.set_launch_profile, ()),
                             (api.set_launch_profile, ("work",)),
                             (api.set_launch_profile, ({},)),
                             (api.set_launch_profile, ({"target_id": "work"},)),
                             (api.set_launch_profile, ({"target_id": "work", "item_ids": []}, "extra")),
                             (api.launch_target_group, ()),
                             (api.launch_target_group, ("work",)),
                             (api.launch_target_group, ({},)),
                             (api.launch_target_group, ({"target_id": "work"}, "extra")),
                             (api.get_item_meta, ("extra",)),
                             (api.set_item_meta, ()),
                             (api.set_item_meta, ("id",)),
                             (api.set_item_meta, ({},)),
                             (api.set_item_meta, ({"item_id": "a" * 64, "alias": "x"}, "extra")),
                             (api.get_usage_stats, ("extra",)),
                             (api.set_sort_mode, ()),
                             (api.set_sort_mode, ("most_used",)),
                             (api.set_sort_mode, ({},)),
                             (api.set_sort_mode, ({"sort_mode": "invalid"},)),
                             (api.set_sort_mode, ({"sort_mode": "recent"}, "extra")),
                             (api.clear_usage_stats, ("not-dict",)),
                             (api.clear_usage_stats, ({"item_id": "bad-id"},)),
                             (api.clear_usage_stats, ({"item_id": 123},)),
                             (api.clear_usage_stats, ({"item_id": None},)),
                             (api.clear_usage_stats, ({"unknown": 1},)),
                             (api.clear_usage_stats, ({}, "extra")),
                             (api.get_auto_rules, ("extra",)),
                             (api.save_auto_rules, ()),
                             (api.save_auto_rules, ("not-dict",)),
                             (api.save_auto_rules, ([],)),
                             (api.save_auto_rules, ({},)),
                             (api.save_auto_rules, ({"rules": []}, "extra")),
                             (api.preview_auto_classify, ("not-dict",)),
                             (api.preview_auto_classify, ([],)),
                             (api.preview_auto_classify, ({"unknown": 1},)),
                             (api.preview_auto_classify, ({}, "extra")),
                             (api.apply_auto_classify, ("not-dict",)),
                             (api.apply_auto_classify, ([],)),
                             (api.apply_auto_classify, ({"unknown": 1},)),
                             (api.apply_auto_classify, ({}, "extra")),
                             (api.export_config, ("not-dict",)),
                             (api.export_config, ([],)),
                             (api.export_config, ({"unknown": 1},)),
                             (api.export_config, ({"includeUsageStats": "yes"},)),
                             (api.export_config, ({"sections": []},)),
                             (api.export_config, ({"sections": ["cache"]},)),
                             (api.export_config, ({}, "extra")),
                             (api.pick_import_config, ("not-dict",)),
                             (api.pick_import_config, ([],)),
                             (api.pick_import_config, ({"unknown": 1},)),
                             (api.pick_import_config, ({"path": 123},)),
                             (api.pick_import_config, ({}, "extra")),
                             (api.import_config, ()),
                             (api.import_config, ("not-dict",)),
                             (api.import_config, ([],)),
                             (api.import_config, ({},)),
                             (api.import_config, ({"path": 123},)),
                             (api.import_config, ({"path": r"C:\a.json", "unknown": 1},)),
                             (api.import_config, ({"path": r"C:\a.json", "sections": []},)),
                             (api.import_config, ({"path": r"C:\a.json", "sections": ["bad"]},)),
                             (api.import_config, ({"path": r"C:\a.json"}, "extra")),
                             (api.reveal_item_in_explorer, ()),
                             (api.reveal_item_in_explorer, (123,)),
                             (api.reveal_item_in_explorer, ("a" * 64, "extra")),
                             (api.open_item_as_admin, ()),
                             (api.open_item_as_admin, (123,)),
                             (api.open_item_as_admin, ("a" * 64, "extra")),
                             (api.copy_item_path, ()),
                             (api.copy_item_path, (123,)),
                             (api.copy_item_path, ("a" * 64, "extra")),
                             (api.relocate_missing_item, ()),
                             (api.relocate_missing_item, ("id",)),
                             (api.relocate_missing_item, ({"item_id": "a" * 64}, "extra")),
                             (api.cleanup_missing_items, ("not-dict",)),
                             (api.cleanup_missing_items, ({}, "extra")),
                             (api.hide_to_tray, ("extra",))]:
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

    def test_dom_guard_drag_drop_boundaries(self):
        node = shutil.which("node")
        self.assertIsNotNone(node, "node runtime is required to execute DOM_GUARD_SCRIPT")
        harness = r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const guardSource = fs.readFileSync(0, 'utf8');

function createHarness() {
  const captureListeners = new Map();
  const bubbleListeners = new Map();
  const fakeWindow = {
    addEventListener(type, fn, capture) {
      const bucket = capture ? captureListeners : bubbleListeners;
      if (!bucket.has(type)) bucket.set(type, []);
      bucket.get(type).push(fn);
    },
  };
  const ctx = vm.createContext({ window: fakeWindow });
  vm.runInContext(guardSource, ctx);
  return { captureListeners, bubbleListeners, ctx };
}

function dispatch(harness, type, { dataTransfer = null, target = null, onTarget = null } = {}) {
  const event = {
    type,
    dataTransfer,
    target: target || { closest: () => null },
    defaultPrevented: false,
    immediatePropagationStopped: false,
    propagationStopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
    stopImmediatePropagation() {
      this.immediatePropagationStopped = true;
      this.propagationStopped = true;
    },
  };
  for (const fn of harness.captureListeners.get(type) || []) {
    fn(event);
    if (event.immediatePropagationStopped) break;
  }
  let targetCalled = false;
  if (!event.propagationStopped && onTarget) {
    targetCalled = true;
    onTarget(event);
  }
  if (!event.propagationStopped) {
    for (const fn of harness.bubbleListeners.get(type) || []) {
      fn(event);
      if (event.immediatePropagationStopped) break;
    }
  }
  return { event, targetCalled };
}

const first = createHarness();
// Running the IIFE script again in the same context must not throw.
assert.doesNotThrow(() => vm.runInContext(guardSource, first.ctx));

const fresh = createHarness();

// 1. Pure text/uri-list (without Files): strictly blocked in capture phase with dropEffect='none'.
for (const types of [['text/uri-list'], ['text/uri-list', 'text/plain'], ['application/x-universe-item', 'TEXT/URI-LIST']]) {
  const over = dispatch(fresh, 'dragover', {
    dataTransfer: { types, files: [], dropEffect: 'link' },
    onTarget: () => {},
  });
  assert.equal(over.event.defaultPrevented, true);
  assert.equal(over.event.immediatePropagationStopped, true);
  assert.equal(over.event.dataTransfer.dropEffect, 'none');
  assert.equal(over.targetCalled, false);

  const drop = dispatch(fresh, 'drop', {
    dataTransfer: { types, files: [], dropEffect: 'link' },
    onTarget: () => {},
  });
  assert.equal(drop.event.defaultPrevented, true);
  assert.equal(drop.event.immediatePropagationStopped, true);
  assert.equal(drop.targetCalled, false);
}

// 2. OS Files drag over valid drop target: passes capture phase so target handles & sets dropEffect='copy'.
{
  const over = dispatch(fresh, 'dragover', {
    dataTransfer: { types: ['Files'], files: [], dropEffect: 'none' },
    onTarget: e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
  });
  assert.equal(over.targetCalled, true);
  assert.equal(over.event.defaultPrevented, true);
  assert.equal(over.event.dataTransfer.dropEffect, 'copy');

  const drop = dispatch(fresh, 'drop', {
    dataTransfer: { types: ['Files', 'text/uri-list'], files: [{ name: 'doc.pdf' }], dropEffect: 'copy' },
    onTarget: e => {
      e.preventDefault();
      e.stopPropagation();
    },
  });
  assert.equal(drop.targetCalled, true);
  assert.equal(drop.event.defaultPrevented, true);
}

// 3. OS Files drag over blank area (no target prevents default): bubble fallback prevents navigation & sets dropEffect='none'.
for (const dt of [
  { types: ['Files'], files: [], dropEffect: 'copy' },
  { types: [], files: [{ name: 'secret.lnk' }], dropEffect: 'copy' },
  { types: { 0: 'Files', length: 1, [Symbol.iterator]: function* () { yield 'Files'; } }, files: [], dropEffect: 'copy' },
]) {
  const over = dispatch(fresh, 'dragover', { dataTransfer: { ...dt } });
  assert.equal(over.event.defaultPrevented, true);
  assert.equal(over.event.dataTransfer.dropEffect, 'none');

  const drop = dispatch(fresh, 'drop', { dataTransfer: { ...dt } });
  assert.equal(drop.event.defaultPrevented, true);
}

// 4. Internal drag over blank area: NOT preventDefaulted by backend guard (BUG-M2-QA-04).
for (const types of [['application/x-universe-item', 'text/plain'], ['text/plain']]) {
  const blankOver = dispatch(fresh, 'dragover', {
    dataTransfer: { types, files: [], dropEffect: 'move' },
  });
  assert.equal(blankOver.event.defaultPrevented, false);
  assert.equal(blankOver.event.immediatePropagationStopped, false);
  assert.equal(blankOver.event.dataTransfer.dropEffect, 'move');
}

// 5. Internal dragover/drop on valid planet/satellite target: passes through to frontend.
{
  const targetOver = dispatch(fresh, 'dragover', {
    dataTransfer: { types: ['application/x-universe-item', 'text/plain'], files: [], dropEffect: 'none' },
    onTarget: e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    },
  });
  assert.equal(targetOver.targetCalled, true);
  assert.equal(targetOver.event.defaultPrevented, true);
  assert.equal(targetOver.event.dataTransfer.dropEffect, 'move');

  const targetDrop = dispatch(fresh, 'drop', {
    dataTransfer: { types: ['application/x-universe-item', 'text/plain'], files: [], dropEffect: 'move' },
    onTarget: e => {
      e.preventDefault();
    },
  });
  assert.equal(targetDrop.targetCalled, true);
  assert.equal(targetDrop.event.defaultPrevented, true);
}

// 6. Click guard on a[href] preserved.
{
  const linkClick = dispatch(fresh, 'click', { target: { closest: sel => sel === 'a[href]' } });
  assert.equal(linkClick.event.defaultPrevented, true);
  const btnClick = dispatch(fresh, 'click', { target: { closest: () => null } });
  assert.equal(btnClick.event.defaultPrevented, false);
}

process.stdout.write('DOM-GUARD-OK');
"""
        proc = subprocess.run(
            [node, "-e", harness],
            input=DOM_GUARD_SCRIPT,
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(proc.returncode, 0, f"node failed:\n{proc.stdout}\n{proc.stderr}")
        self.assertEqual(proc.stdout.strip(), "DOM-GUARD-OK")

