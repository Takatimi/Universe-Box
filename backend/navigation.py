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


def secure_window(form, url, icon_path):
    # WinForms controls and WebView2 event registration require the UI thread.
    from System import Action
    from System.Drawing import Icon

    def install():
        form.Icon = Icon(str(icon_path))
        controls = list(form.Controls)
        while controls:
            control = controls.pop()
            if hasattr(control, "CoreWebView2"):
                control.AllowExternalDrop = False
                restrict_navigation(control.CoreWebView2, url)
                return
            controls.extend(control.Controls)
        raise RuntimeError("WebView2 control unavailable")

    form.Invoke(Action(install))
