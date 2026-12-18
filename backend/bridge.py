import json
from pathlib import Path
import threading

from .service import Failure, MESSAGES


def _error(code):
    if code not in MESSAGES:
        code = "INTERNAL"
    return dict(ok=False, error=dict(code=code, message=MESSAGES[code]))


class Api:
    def __init__(self, desktop, trusted, changed, sync):
        self._desktop = desktop
        self._trusted = trusted
        self._changed = changed
        self._sync = sync

    def _call(self, function, *args):
        try:
            if not self._trusted():
                raise Failure("NOT_READY")
            result = function(*args)
            if function == self._desktop.assign:
                self._changed()
            return dict(ok=True, data=result)
        except Failure as exc:
            code = str(exc)
        except PermissionError:
            code = "ACCESS_DENIED"
        except OSError:
            code = "IO_ERROR"
        except Exception:
            code = "INTERNAL"
        return _error(code)

    def get_workspace(self, *extra):
        if extra:
            return _error("INVALID_ARGUMENT")
        result = self._call(self._desktop.scan)
        if result["ok"]:
            self._sync.set()
        return result

    def assign_item(self, itemId=None, targetId=..., *extra):
        if (extra or not isinstance(itemId, str) or
                (targetId is not None and not isinstance(targetId, str))):
            return _error("INVALID_ARGUMENT")
        return self._call(self._desktop.assign, itemId, targetId)

    def launch_item(self, itemId=None, *extra):
        if extra or not isinstance(itemId, str):
            return _error("INVALID_ARGUMENT")
        return self._call(self._desktop.launch, itemId)


def dispatch(window, name, detail):
    try:
        window.run_js(f"window.dispatchEvent(new CustomEvent({json.dumps(name)},"
                      f"{{detail:{json.dumps(detail)}}}))")
        return True
    except Exception:
        return False


class Debounce:
    def __init__(self):
        self.lock = threading.Lock()
        self.deadline = None

    def change(self, now):
        with self.lock:
            self.deadline = now + 0.2

    def due(self, now):
        with self.lock:
            if self.deadline is None or now < self.deadline:
                return False
            self.deadline = None
            return True


def watch(roots, changed):
    from watchdog.events import FileSystemEventHandler
    from watchdog.observers import Observer

    class Handler(FileSystemEventHandler):
        def on_any_event(self, event):
            if event.event_type in ("created", "deleted", "modified", "moved"):
                changed()

    observer = Observer()
    for root in set(roots.values()):
        if Path(root).is_dir():
            observer.schedule(Handler(), str(root), recursive=False)
    observer.start()
    return observer

