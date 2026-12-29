import json

from .tray import invoke_ui, set_webview_memory_level


def restrict_navigation(core, url):
    def navigate(sender, args):
        if args.Uri != url:
            args.Cancel = True

    def frame(sender, args):
        args.Cancel = True

    def popup(sender, args):
        args.Handled = True

    core.NavigationStarting += navigate
    core.FrameNavigationStarting += frame
    core.NewWindowRequested += popup
    core.Settings.AreDefaultContextMenusEnabled = False


def _webview_file_types():
    from Microsoft.Web.WebView2.Core import (
        CoreWebView2File,
        CoreWebView2FileSystemHandle,
    )
    return (CoreWebView2File, CoreWebView2FileSystemHandle)


UB_EXTERNAL_DROP_TYPE = "ub-external-drop"


def _is_ready_flag(loaded_ready):
    if loaded_ready is None:
        return True
    if hasattr(loaded_ready, "is_set"):
        return bool(loaded_ready.is_set())
    if callable(loaded_ready):
        return bool(loaded_ready())
    return bool(loaded_ready)


def _get_source(args):
    source = getattr(args, "Source", None)
    if source is None and hasattr(args, "get_Source"):
        source = args.get_Source()
    return source


def _get_web_message_json(args):
    msg = getattr(args, "WebMessageAsJson", None)
    if msg is None and hasattr(args, "get_WebMessageAsJson"):
        msg = args.get_WebMessageAsJson()
    return msg


def _extract_allowed_paths(args, allowed_types):
    raw_objs = getattr(args, "AdditionalObjects", None)
    if raw_objs is None and hasattr(args, "get_AdditionalObjects"):
        raw_objs = args.get_AdditionalObjects()
    paths = []
    if raw_objs is not None:
        for obj in list(raw_objs):
            if isinstance(obj, allowed_types):
                path_val = getattr(obj, "Path", None)
                if isinstance(path_val, str) and path_val:
                    paths.append(path_val)
    return paths


def attach_native_drop(
    core,
    url,
    trusted,
    drop_store,
    file_types=None,
    loaded_ready=None,
    webview_control=None,
    orig_handler=None,
):
    """Bind WebMessageReceived on UI thread without blocking on loaded; intercept ub-external-drop cleanly."""
    allowed_types = file_types if file_types is not None else _webview_file_types()

    def _is_trusted_source(args):
        # Non-blocking readiness check MUST happen before trusted() so UI thread never blocks on events.loaded.
        if not _is_ready_flag(loaded_ready):
            return False
        if str(_get_source(args)) != url:
            return False
        if trusted is not None and not trusted():
            return False
        return True

    def on_web_message(sender, args):
        intercepted = False
        try:
            msg = _get_web_message_json(args)
            if isinstance(msg, str):
                # Single-event atomic drop envelope: {"type": "ub-external-drop", "nonce": ..., "targetId": ...}
                if msg.startswith("{"):
                    try:
                        payload = json.loads(msg)
                    except Exception:
                        payload = None
                    if isinstance(payload, dict) and payload.get("type") == UB_EXTERNAL_DROP_TYPE:
                        # Always consume so pywebview's on_script_notify never raises/logs an exception.
                        intercepted = True
                        if _is_trusted_source(args):
                            paths = _extract_allowed_paths(args, allowed_types)
                            drop_store.bind_direct(payload.get("nonce"), payload.get("targetId"), paths)
                        return

                # Legacy 2-message protocol (arm_external_drop + "FilesDropped") is retired:
                # Ignore and drop '"FilesDropped"' without binding any path or forwarding to pywebview.
                if msg == '"FilesDropped"':
                    intercepted = True
                    return
        except Exception:
            pass
        finally:
            if not intercepted and orig_handler is not None:
                orig_handler(sender, args)

    if webview_control is not None and orig_handler is not None:
        webview_control.WebMessageReceived -= orig_handler
        webview_control.WebMessageReceived += on_web_message
        return on_web_message

    core.WebMessageReceived += on_web_message
    return on_web_message


def _same_clr_object(a, b):
    """Compare two objects safely across pythonnet CLR wrapper instances."""
    if a is None or b is None:
        return False
    if a is b:
        return True
    for left, right in ((a, b), (b, a)):
        equals = getattr(left, "Equals", None)
        if callable(equals):
            try:
                result = equals(right)
            except Exception:
                continue
            if isinstance(result, bool):
                return result
    try:
        return (a == b) is True
    except Exception:
        return False


def _attach_minimize_memory_hook(form, control, on_visibility_change=None):
    """Lower WebView2 memory target when minimized and detach listeners on FormClosed."""
    if getattr(form, "_ub_minimize_hook_installed", False) is True:
        return
    if not hasattr(form, "Resize"):
        return

    last_minimized = [None]

    def on_resize(sender, args):
        is_min = str(getattr(form, "WindowState", "")) == "Minimized"
        if is_min == last_minimized[0]:
            return
        last_minimized[0] = is_min
        core = getattr(control, "CoreWebView2", None)
        if is_min:
            set_webview_memory_level(core, low=True)
            if callable(on_visibility_change):
                try:
                    on_visibility_change(False)
                except Exception:
                    pass
        elif getattr(form, "Visible", True) is not False:
            set_webview_memory_level(core, low=False)
            if callable(on_visibility_change):
                try:
                    on_visibility_change(True)
                except Exception:
                    pass

    def on_closed(sender, args):
        try:
            form.Resize -= on_resize
        except Exception:
            pass
        try:
            form.FormClosed -= on_closed
        except Exception:
            pass
        try:
            form._ub_minimize_hook_installed = False
        except Exception:
            pass

    try:
        form.Resize += on_resize
    except Exception:
        return
    try:
        form.FormClosed += on_closed
    except Exception:
        pass
    try:
        form._ub_minimize_hook_installed = True
    except Exception:
        pass


def secure_window(
    form,
    url,
    icon_path,
    trusted=None,
    drop_store=None,
    loaded_ready=None,
    on_visibility_change=None,
):
    # WinForms controls and WebView2 event registration require the UI thread.
    from System.Drawing import Icon

    def install():
        old_icon = getattr(form, "Icon", None)
        new_icon = Icon(str(icon_path))
        form.Icon = new_icon
        if (
            old_icon is not None
            and old_icon is not new_icon
            and type(old_icon) is type(new_icon)
            and callable(getattr(old_icon, "Dispose", None))
        ):
            try:
                old_icon.Dispose()
            except Exception:
                pass
        controls = list(form.Controls)
        while controls:
            control = controls.pop()
            if hasattr(control, "CoreWebView2"):
                control.AllowExternalDrop = True
                restrict_navigation(control.CoreWebView2, url)
                _attach_minimize_memory_hook(form, control, on_visibility_change=on_visibility_change)
                if trusted is not None and drop_store is not None:
                    browser = getattr(form, "browser", None)
                    browser_webview = getattr(browser, "webview", None)
                    orig_handler = getattr(browser, "on_script_notify", None)
                    if (
                        _same_clr_object(browser_webview, control)
                        and callable(orig_handler)
                        and hasattr(control, "WebMessageReceived")
                    ):
                        attach_native_drop(
                            control.CoreWebView2,
                            url,
                            trusted,
                            drop_store,
                            loaded_ready=loaded_ready,
                            webview_control=control,
                            orig_handler=orig_handler,
                        )
                        return
                    attach_native_drop(
                        control.CoreWebView2,
                        url,
                        trusted,
                        drop_store,
                        loaded_ready=loaded_ready,
                    )
                return
            controls.extend(control.Controls)
        raise RuntimeError("WebView2 control unavailable")

    invoke_ui(form, install)
