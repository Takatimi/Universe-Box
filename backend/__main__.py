import importlib.util
import os
from pathlib import Path
from threading import Event
from time import monotonic

from .appearance import APP_ID, install_caption, set_process_identity
from .bridge import Api, Debounce, dispatch, watch
from .hotkey import HotkeyManager
from .navigation import secure_window
from .service import Desktop, Failure, PendingDropStore
from .tray import TrayController
from .ui import serve
from .windows import WindowsShell


DOM_GUARD_SCRIPT = """
(() => {
    if (window.__ubDomGuardInstalled) return
    window.__ubDomGuardInstalled = true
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


def make_config_file_dialog(window_getter, webview_mod):
    def dialog(mode, *, default_filename=None):
        window = window_getter()
        if window is None:
            return None
        file_types = ("Universe Box 备份 (*.json)",)
        if mode == "save":
            return window.create_file_dialog(
                webview_mod.FileDialog.SAVE,
                save_filename=default_filename or "universe-box-backup.json",
                file_types=file_types,
            )
        if mode == "open":
            return window.create_file_dialog(
                webview_mod.FileDialog.OPEN,
                allow_multiple=False,
                file_types=file_types,
            )
        raise ValueError(f"Unsupported config file dialog mode: {mode}")

    return dialog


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


ACTIVE_POLL_SECONDS = 0.15
IDLE_UNFOCUSED_POLL_SECONDS = 0.25
IDLE_HIDDEN_POLL_SECONDS = 0.5
BOOT_POLL_SECONDS = 0.1


class _WakeEvent(Event):
    def __init__(self, on_set):
        super().__init__()
        self._on_set = on_set

    def set(self):
        super().set()
        self._on_set()


def _next_wait_seconds(loaded, sync_pending, pending_remaining, active, hidden, sync_backoff=False):
    """Adaptive pump sleep that minimizes background wakeups without delaying events or exit."""
    if not loaded:
        return BOOT_POLL_SECONDS
    if sync_pending:
        return BOOT_POLL_SECONDS if sync_backoff else 0.0
    if hidden:
        base = IDLE_HIDDEN_POLL_SECONDS
    elif active:
        base = ACTIVE_POLL_SECONDS
    else:
        base = IDLE_UNFOCUSED_POLL_SECONDS
    if pending_remaining is not None:
        return min(base, max(0.01, pending_remaining))
    return base


def toggle_window_for_hotkey(form, tray, hotkey_manager, hotkey_show, focus_search):
    if tray is None or not getattr(tray, "_installed", False):
        return None
    hwnd = hotkey_manager.hwnd
    if hwnd is None:
        return None
    if not tray.is_hidden and hotkey_manager.is_window_active(hwnd):
        hotkey_show.clear()
        tray.hide_to_tray()
        return "hidden"
    tray.show_from_tray()
    hotkey_manager.focus_restored_window(form, hwnd)
    if focus_search:
        hotkey_show.set()
    return "shown"


def pump_once(window, win32gui, trusted, sync, pending, previous, now, hotkey_show=None):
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
    if hotkey_show is not None and hotkey_show.is_set():
        if dispatch(window, "ub:hotkey-show", {"focusSearch": True}):
            hotkey_show.clear()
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
    try:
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
        wakeup = Event()
        sync = _WakeEvent(wakeup.set)
        hotkey_show = _WakeEvent(wakeup.set)
        stop = _WakeEvent(wakeup.set)
        loaded = _WakeEvent(wakeup.set)
        pending = Debounce()
        hotkey_manager = HotkeyManager(desktop.data_dir)

        def on_exit():
            hotkey_manager.dispose()
            stop.set()

        def hide_to_tray_action():
            tray = tray_holder[0]
            if tray is None or not getattr(tray, "_installed", False):
                raise Failure("NOT_READY")
            hotkey_show.clear()
            tray.hide_to_tray()
            return dict(ok=True)

        def changed():
            pending.change(monotonic())
            wakeup.set()

        def on_visibility_change(_visible):
            sync.set()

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
                        on_visibility_change=on_visibility_change,
                    )
                    try:
                        tray = TrayController(
                            window.native,
                            icon_path,
                            on_exit=on_exit,
                            on_visibility_change=on_visibility_change,
                        )
                        tray.install()
                        tray_holder[0] = tray
                    except Exception:
                        tray_holder[0] = None
                    try:
                        hotkey_manager.attach(
                            window.native,
                            on_trigger=lambda focus_search: toggle_window_for_hotkey(
                                window.native,
                                tray_holder[0],
                                hotkey_manager,
                                hotkey_show,
                                focus_search,
                            ),
                        )
                    except Exception:
                        pass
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
            sync_backoff = False
            while not stop.is_set():
                tray = tray_holder[0]
                hidden = bool(getattr(tray, "is_hidden", False))
                rem = pending.remaining(monotonic()) if loaded.is_set() else None
                timeout = _next_wait_seconds(
                    loaded.is_set(),
                    sync.is_set() or hotkey_show.is_set(),
                    rem,
                    bool(previous),
                    hidden,
                    sync_backoff=sync_backoff,
                )
                if timeout > 0:
                    wakeup.wait(timeout)
                wakeup.clear()
                if stop.is_set():
                    return
                if not loaded.is_set():
                    continue
                if win32event.WaitForSingleObject(wake, 0) == win32event.WAIT_OBJECT_0:
                    tray = tray_holder[0]
                    if tray is not None:
                        try:
                            tray.show_from_tray()
                        except Exception:
                            pass  # The form may already be closing.
                if stop.is_set():
                    return
                previous = pump_once(
                    window,
                    win32gui,
                    trusted,
                    sync,
                    pending,
                    previous,
                    monotonic(),
                    hotkey_show=hotkey_show,
                )
                sync_backoff = sync.is_set() or hotkey_show.is_set()

        root = Path(__file__).resolve().parents[1]
        icon_path = root / "assets/icons/universe-box.ico"
        dist = root / "dist"
        if not (dist / "index.html").is_file():
            raise SystemExit("缺少正式前端产物 dist/index.html，请先执行 npm run build")
        with serve(dist) as url:
            api = Api(
                desktop,
                trusted,
                changed,
                sync,
                hotkey=hotkey_manager,
                hide_to_tray=hide_to_tray_action,
                config_file_dialog=make_config_file_dialog(lambda: window_holder[0], webview),
            )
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
                hotkey_manager.dispose()
                if tray_holder[0] is not None:
                    tray_holder[0].dispose()
                observer.stop()
                observer.join()
    finally:
        try:
            wake.Close()
        except Exception:
            pass


if __name__ == "__main__":
    main()

