import importlib.util
import os
from pathlib import Path
from threading import Event
from time import monotonic

from .bridge import Api, Debounce, dispatch, watch
from .navigation import secure_window
from .service import Desktop
from .ui import serve
from .windows import WindowsShell


def main():
    packages = dict(webview="pywebview", pythonnet="pythonnet", win32api="pywin32",
                    PIL="Pillow", watchdog="watchdog")
    missing = [p for m, p in packages.items() if not importlib.util.find_spec(m)]
    if missing:
        raise SystemExit("缺少运行依赖，请使用离线兼容 wheel: " + ", ".join(missing))
    import webview
    import win32gui

    desktop = Desktop(WindowsShell(), Path(os.environ["LOCALAPPDATA"]) / "Universe Box")
    sync, stop, loaded = Event(), Event(), Event()
    pending = Debounce()

    def changed():
        pending.change(monotonic())

    guarded = Event()

    def trusted():
        return guarded.is_set() and not stop.is_set() and window.get_current_url() == url

    def on_load():
        if not guarded.is_set() and window.get_current_url() == bootstrap:
            try:
                secure_window(window.native, url, root / "assets/icons/universe-box.ico")
                guarded.set()
                window.load_url(url)
            except Exception:
                guarded.clear()
                window.destroy()
                raise
            return
        if not trusted():
            window.destroy()
            return
        window.run_js("""
            for (const type of ['dragover', 'drop']) {
                window.addEventListener(type, e => {
                    e.preventDefault()
                    if (e.dataTransfer?.types.some(t => ['Files', 'text/uri-list'].includes(t))) {
                        e.stopImmediatePropagation()
                    }
                }, true)
            }
            window.addEventListener('click', e => {
                if (e.target.closest?.('a[href]')) e.preventDefault()
            }, true)
        """)
        loaded.set()
        sync.set()

    def pump():
        previous = None
        while not stop.wait(0.1):
            if not loaded.is_set():
                continue
            hwnd = window.native.Handle.ToInt64()
            active = bool(win32gui.IsWindowVisible(hwnd) and not win32gui.IsIconic(hwnd)
                          and win32gui.GetForegroundWindow() == hwnd)
            if (sync.is_set() or previous != active) and trusted():
                sync.clear()
                dispatch(window, "window-visibility-changed", {"visible": active})
                previous = active
            if pending.due(monotonic()) and trusted():
                dispatch(window, "desktop-changed", None)

    root = Path(__file__).resolve().parents[1]
    dist = root / "dist"
    if not (dist / "index.html").is_file():
        raise SystemExit("缺少正式前端产物 dist/index.html，请先执行 npm run build")
    with serve(dist) as url:
        api = Api(desktop, trusted, changed, sync)
        webview.settings["ALLOW_FILE_URLS"] = False
        webview.settings["ALLOW_DOWNLOADS"] = False
        webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = False
        bootstrap = url.removesuffix("index.html") + "bootstrap.html"
        window = webview.create_window("Universe Box", url=bootstrap, js_api=api,
                                       width=1100, height=740)
        window.events.loaded += on_load
        window.events.closed += stop.set
        observer = watch(desktop.shell.roots(), changed)
        try:
            webview.start(pump, gui="edgechromium", debug=False)
        finally:
            stop.set()
            observer.stop()
            observer.join()


if __name__ == "__main__":
    main()

