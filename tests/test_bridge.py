from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import Mock
from urllib.parse import urlsplit

from backend.bridge import Api, Debounce, dispatch
from backend.ui import serve


class Bridge(unittest.TestCase):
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

    def test_events(self):
        queue = Debounce()
        for n in range(50):
            queue.change(n / 1000)
        self.assertFalse(queue.due(.2))
        self.assertTrue(queue.due(.3))
        self.assertFalse(queue.due(.4))
        win = Mock()
        dispatch(win, "window-visibility-changed", dict(visible=False))
        self.assertIn('"visible": false', win.run_js.call_args.args[0])

    def test_origin(self):
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            (folder / "index.html").write_bytes(b"hello")
            (folder / "secret.txt").write_bytes(b"secret")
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

