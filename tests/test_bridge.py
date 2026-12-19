from http.client import HTTPConnection
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import Mock, patch
from urllib.parse import urlsplit

from backend.__main__ import DOM_GUARD_SCRIPT, pump_once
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
  const fakeWindow = {
    addEventListener(type, fn, capture) {
      assert.equal(capture, true, `guard listener for ${type} must use capture phase`);
      if (!captureListeners.has(type)) captureListeners.set(type, []);
      captureListeners.get(type).push(fn);
    },
  };
  const ctx = vm.createContext({ window: fakeWindow });
  vm.runInContext(guardSource, ctx);
  return { captureListeners, ctx };
}

function dispatch(captureListeners, type, { dataTransfer = null, target = null, onTarget = null } = {}) {
  const event = {
    type,
    dataTransfer,
    target: target || { closest: () => null },
    defaultPrevented: false,
    immediatePropagationStopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopImmediatePropagation() {
      this.immediatePropagationStopped = true;
    },
  };
  for (const fn of captureListeners.get(type) || []) {
    fn(event);
    if (event.immediatePropagationStopped) break;
  }
  let targetCalled = false;
  if (!event.immediatePropagationStopped && onTarget) {
    targetCalled = true;
    onTarget(event);
  }
  return { event, targetCalled };
}

const { captureListeners, ctx } = createHarness();

// Running the IIFE script again in the same context must not throw.
assert.doesNotThrow(() => vm.runInContext(guardSource, ctx));

// Use a fresh single-registration harness for exact event assertions.
const fresh = createHarness().captureListeners;

// 1. External Files dragover/drop: blocked in capture phase with dropEffect='none'.
{
  const over = dispatch(fresh, 'dragover', {
    dataTransfer: { types: ['Files'], files: [], dropEffect: 'copy' },
    onTarget: () => {},
  });
  assert.equal(over.event.defaultPrevented, true);
  assert.equal(over.event.immediatePropagationStopped, true);
  assert.equal(over.event.dataTransfer.dropEffect, 'none');
  assert.equal(over.targetCalled, false);

  const drop = dispatch(fresh, 'drop', {
    dataTransfer: { types: ['Files'], files: [{ name: 'doc.pdf' }], dropEffect: 'copy' },
    onTarget: () => {},
  });
  assert.equal(drop.event.defaultPrevented, true);
  assert.equal(drop.event.immediatePropagationStopped, true);
  assert.equal(drop.targetCalled, false);
}

// 2. External text/uri-list (even combined with internal/plain types): blocked in capture phase.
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

// 3. External drop carrying files even if types is empty: blocked in capture phase.
{
  const drop = dispatch(fresh, 'drop', {
    dataTransfer: { types: [], files: [{ name: 'secret.lnk' }], dropEffect: 'copy' },
    onTarget: () => {},
  });
  assert.equal(drop.event.defaultPrevented, true);
  assert.equal(drop.event.immediatePropagationStopped, true);
  assert.equal(drop.targetCalled, false);
}

// 4. DOMStringList-like types (iterable without .some): handled cleanly and blocked.
{
  const domStringList = { 0: 'Files', length: 1, [Symbol.iterator]: function* () { yield 'Files'; } };
  const over = dispatch(fresh, 'dragover', {
    dataTransfer: { types: domStringList, files: [], dropEffect: 'copy' },
    onTarget: () => {},
  });
  assert.equal(over.event.defaultPrevented, true);
  assert.equal(over.event.immediatePropagationStopped, true);
  assert.equal(over.event.dataTransfer.dropEffect, 'none');
  assert.equal(over.targetCalled, false);
}

// 5. Internal drag over blank area: NOT preventDefaulted by backend guard (BUG-M2-QA-04).
for (const types of [['application/x-universe-item', 'text/plain'], ['text/plain']]) {
  const blankOver = dispatch(fresh, 'dragover', {
    dataTransfer: { types, files: [], dropEffect: 'move' },
  });
  assert.equal(blankOver.event.defaultPrevented, false);
  assert.equal(blankOver.event.immediatePropagationStopped, false);
  assert.equal(blankOver.event.dataTransfer.dropEffect, 'move');
}

// 6. Internal dragover/drop on valid planet/satellite target: passes through to frontend.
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

// 7. Click guard on a[href] preserved.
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

