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


def attach_native_drop(core, url, trusted, drop_store, file_types=None):
    """Bind CoreWebView2.WebMessageReceived on UI thread for fail-closed native drop pairing."""
    allowed_types = file_types if file_types is not None else _webview_file_types()

    def on_web_message(sender, args):
        try:
            if not trusted():
                return
            source = getattr(args, "Source", None)
            if source is None and hasattr(args, "get_Source"):
                source = args.get_Source()
            if str(source) != url:
                return
            msg = getattr(args, "WebMessageAsJson", None)
            if msg is None and hasattr(args, "get_WebMessageAsJson"):
                msg = args.get_WebMessageAsJson()
            if not isinstance(msg, str):
                return

            if msg == '"FilesDropped"':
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
                drop_store.bind_files(paths)
                return

            payload = json.loads(msg)
            if (
                isinstance(payload, list)
                and len(payload) == 3
                and payload[0] == "arm_external_drop"
                and isinstance(payload[1], str)
            ):
                params = json.loads(payload[1])
                if isinstance(params, list) and len(params) == 2:
                    nonce, target_id = params[0], params[1]
                    drop_store.arm(nonce, target_id)
        except Exception:
            pass

    core.WebMessageReceived += on_web_message


def secure_window(form, url, icon_path, trusted=None, drop_store=None):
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
                    attach_native_drop(control.CoreWebView2, url, trusted, drop_store)
                return
            controls.extend(control.Controls)
        raise RuntimeError("WebView2 control unavailable")

    form.Invoke(Action(install))
