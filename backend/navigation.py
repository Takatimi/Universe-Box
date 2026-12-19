import json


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

                # Legacy 2-message protocol (arm_external_drop + "FilesDropped"):
                # Short-circuit immediately when not ready (never call trusted() pre-load).
                if msg == '"FilesDropped"':
                    if _is_trusted_source(args):
                        paths = _extract_allowed_paths(args, allowed_types)
                        drop_store.bind_files(paths)
                elif msg.startswith("[") and _is_ready_flag(loaded_ready):
                    if str(_get_source(args)) == url:
                        payload = json.loads(msg)
                        if (
                            isinstance(payload, list)
                            and len(payload) == 3
                            and payload[0] == "arm_external_drop"
                            and isinstance(payload[1], str)
                            and (trusted is None or trusted())
                        ):
                            params = json.loads(payload[1])
                            if isinstance(params, list) and len(params) == 2:
                                nonce, target_id = params[0], params[1]
                                drop_store.arm(nonce, target_id)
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


def secure_window(form, url, icon_path, trusted=None, drop_store=None, loaded_ready=None):
    # WinForms controls and WebView2 event registration require the UI thread.
    from System import Action
    from System.Drawing import Icon

    def install():
        form.Icon = Icon(str(icon_path))
        controls = list(form.Controls)
        while controls:
            control = controls.pop()
            if hasattr(control, "CoreWebView2"):
                control.AllowExternalDrop = True
                restrict_navigation(control.CoreWebView2, url)
                if trusted is not None and drop_store is not None:
                    browser = getattr(form, "browser", None)
                    orig_handler = getattr(browser, "on_script_notify", None)
                    if (
                        getattr(browser, "webview", None) is control
                        and callable(orig_handler)
                        and hasattr(control, "WebMessageReceived")
                    ):
                        try:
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
                        except Exception:
                            pass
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

    form.Invoke(Action(install))
