import importlib.util
import os
from pathlib import Path
from threading import Event
from time import monotonic

from .appearance import APP_ID, install_caption, set_process_identity
from .bridge import Api, Debounce, dispatch, watch
from .navigation import secure_window
from .service import Desktop, PendingDropStore
from .tray import TrayController
from .ui import serve
from .windows import WindowsShell


DOM_GUARD_SCRIPT = """
(() => {
    const hasFiles = e => {
        const dt = e.dataTransfer
        if (!dt) return false
        if ((dt.files?.length ?? 0) > 0) return true
        const types = dt.types ? Array.from(dt.types) : []
        return types.some(t => t === 'Files')
    }
    const hasUriList = e => {
        const dt = e.dataTransfer
        if (!dt) return false
        const types = dt.types ? Array.from(dt.types) : []
        return types.some(t => String(t).toLowerCase() === 'text/uri-list')
    }
    for (const type of ['dragover', 'drop']) {
        window.addEventListener(type, e => {
            if (hasUriList(e) && !hasFiles(e)) {
                e.preventDefault()
                if (type === 'dragover' && e.dataTransfer) {
                    try { e.dataTransfer.dropEffect = 'none' } catch {}
                }
                e.stopImmediatePropagation()
            }
        }, true)
        window.addEventListener(type, e => {
            if (!hasFiles(e) || e.defaultPrevented) return
            e.preventDefault()
            if (type === 'dragover' && e.dataTransfer) {
                try { e.dataTransfer.dropEffect = 'none' } catch {}
            }
        }, false)
    }
    window.addEventListener('click', e => {
        if (e.target.closest?.('a[href]')) e.preventDefault()
    }, true)
})()
"""


def make_picker(window_getter, webview_mod):
    def pick(mode):
        window = window_getter()
        if window is None:
            return None
        dialog_type = (
            webview_mod.FileDialog.FOLDER
            if mode == "folder"
            else webview_mod.FileDialog.OPEN
        )
        return window.create_file_dialog(dialog_type, allow_multiple=(mode != "folder"))

    return pick


def _is_active(window, win32gui):
    hwnd = window.native.Handle.ToInt64()
    return bool(win32gui.IsWindowVisible(hwnd) and not win32gui.IsIconic(hwnd)
                and win32gui.GetForegroundWindow() == hwnd)


def make_drop_trusted(window_getter, url, guarded, loaded, stop):
    """Non-blocking UI-thread trust check; never calls Window.get_current_url()."""

    def is_trusted():
        if not guarded.is_set() or not loaded.is_set() or stop.is_set():
            return False
        window = window_getter()
        browser = getattr(getattr(window, "native", None), "browser", None)
        current = getattr(browser, "url", None)
        if current is None:
            return False
        return str(current) == url

    return is_trusted


def pump_once(window, win32gui, trusted, sync, pending, previous, now):
    try:
        active = _is_active(window, win32gui)
        is_trusted = bool(trusted())
    except Exception:
        return previous
    if not is_trusted:
        return previous
    if sync.is_set() or previous != active:
        if dispatch(window, "window-visibility-changed", {"visible": active}):
            sync.clear()
            previous = active
    if pending.due(now):
        if not dispatch(window, "desktop-changed", None):
            pending.change(now)
    return previous


def claim_session(name):
    """A simultaneous desktop and login launch share one tray and workspace writer."""
    import win32api
    import win32event
    import winerror

    wake = win32event.CreateEvent(None, False, False, name)
    if win32api.GetLastError() == winerror.ERROR_ALREADY_EXISTS:
        win32event.SetEvent(wake)
        wake.Close()
        return None
    return wake


def main():
    packages = dict(webview="pywebview", pythonnet="pythonnet", win32api="pywin32",
                    PIL="Pillow", watchdog="watchdog")
    missing = [p for m, p in packages.items() if not importlib.util.find_spec(m)]
    if missing:
        raise SystemExit("缺少运行依赖，请使用离线兼容 wheel: " + ", ".join(missing))
    wake = claim_session("Local\\" + APP_ID + ".Show")
    if wake is None:
        return
    set_process_identity()
    import webview
    import win32event
    import win32gui

    window_holder = [None]
    tray_holder = [None]
    drop_store = PendingDropStore()
    desktop = Desktop(
        WindowsShell(),
        Path(os.environ["LOCALAPPDATA"]) / "Universe Box",
        picker=make_picker(lambda: window_holder[0], webview),
        drop_store=drop_store,
    )
    sync, stop, loaded = Event(), Event(), Event()
    pending = Debounce()

    def changed():
        pending.change(monotonic())

    guarded = Event()

    def trusted():
        if not guarded.is_set() or stop.is_set():
            return False
        try:
            return window.get_current_url() == url
        except Exception:
            return False

    def on_load():
        if not guarded.is_set() and window.get_current_url() == bootstrap:
            try:
                drop_trusted = make_drop_trusted(lambda: window_holder[0], url, guarded, loaded, stop)
                secure_window(
                    window.native,
                    url,
                    icon_path,
                    trusted=drop_trusted,
                    drop_store=drop_store,
                    loaded_ready=loaded,
                )
                try:
                    tray = TrayController(window.native, icon_path, on_exit=stop.set)
                    tray.install()
                    tray_holder[0] = tray
                except Exception:
                    tray_holder[0] = None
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
        window.run_js(DOM_GUARD_SCRIPT)
        loaded.set()
        sync.set()

    def pump():
        previous = None
        while not stop.wait(0.1):
            if not loaded.is_set():
                continue
            if win32event.WaitForSingleObject(wake, 0) == win32event.WAIT_OBJECT_0:
                tray = tray_holder[0]
                if tray is not None:
                    try:
                        tray.show_from_tray()
                    except Exception:
                        pass  # The form may already be closing.
            previous = pump_once(window, win32gui, trusted, sync, pending, previous, monotonic())

    root = Path(__file__).resolve().parents[1]
    icon_path = root / "assets/icons/universe-box.ico"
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
        window_holder[0] = window
        window.events.before_show += lambda: install_caption(window.native)
        window.events.loaded += on_load
        window.events.closed += stop.set
        observer = watch(desktop.shell.roots(), changed, desktop.invalidate_membership)
        try:
            webview.start(pump, gui="edgechromium", debug=False, icon=str(icon_path))
        finally:
            stop.set()
            if tray_holder[0] is not None:
                tray_holder[0].dispose()
            observer.stop()
            observer.join()


if __name__ == "__main__":
    main()

