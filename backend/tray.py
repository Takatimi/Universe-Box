"""WinForms system tray integration for Universe Box (no extra third-party deps)."""


def invoke_ui(form, fn):
    """Run fn on the WinForms UI thread while releasing any cross-thread WaitHandle immediately."""
    invoke_required = getattr(form, "InvokeRequired", None)
    if invoke_required is False:
        fn()
        return

    from System import Action

    action = Action(fn)
    if invoke_required is True:
        begin = getattr(form, "BeginInvoke", None)
        end = getattr(form, "EndInvoke", None)
        if callable(begin) and callable(end):
            ar = begin(action)
            wait_handle = getattr(ar, "AsyncWaitHandle", None)
            try:
                if wait_handle is not None:
                    wait_handle.WaitOne()
                end(ar)
            finally:
                if wait_handle is not None:
                    try:
                        wait_handle.Close()
                    except Exception:
                        pass
            return

    form.Invoke(action)


def find_webview_control(form):
    """Locate the WinForms WebView2 control attached to the host form, if present."""
    browser = getattr(form, "browser", None)
    webview = getattr(browser, "webview", None)
    if webview is not None and hasattr(webview, "CoreWebView2"):
        return webview
    direct = getattr(form, "webview", None)
    if direct is not None and hasattr(direct, "CoreWebView2"):
        return direct
    raw_controls = getattr(form, "Controls", None)
    if raw_controls is None:
        return None
    try:
        controls = list(raw_controls)
    except TypeError:
        return None
    while controls:
        control = controls.pop()
        if hasattr(control, "CoreWebView2"):
            return control
        children = getattr(control, "Controls", None)
        if children is not None:
            try:
                controls.extend(children)
            except TypeError:
                pass
    return None


def set_webview_memory_level(core, low):
    """Hint WebView2's memory coordinator to trim background memory when hidden/minimized."""
    if core is None or not hasattr(core, "MemoryUsageTargetLevel"):
        return False
    try:
        from Microsoft.Web.WebView2.Core import CoreWebView2MemoryUsageTargetLevel
    except Exception:
        return False
    try:
        level = (
            CoreWebView2MemoryUsageTargetLevel.Low
            if low
            else CoreWebView2MemoryUsageTargetLevel.Normal
        )
        core.MemoryUsageTargetLevel = level
        return True
    except Exception:
        return False


def resume_webview_if_suspended(core):
    """Ensure a suspended CoreWebView2 is resumed before showing or closing."""
    if core is None:
        return False
    try:
        if getattr(core, "IsSuspended", False) is True:
            resume = getattr(core, "Resume", None)
            if callable(resume):
                resume()
                return True
    except Exception:
        pass
    return False


def set_webview_tray_state(form, hidden):
    """Align WebView2 visibility and memory target level with tray hide/restore state."""
    control = find_webview_control(form)
    if control is None:
        return False
    core = getattr(control, "CoreWebView2", None)
    if hidden:
        if hasattr(control, "Visible"):
            try:
                control.Visible = False
            except Exception:
                pass
        set_webview_memory_level(core, low=True)
    else:
        resume_webview_if_suspended(core)
        set_webview_memory_level(core, low=False)
        if hasattr(control, "Visible"):
            try:
                control.Visible = True
            except Exception:
                pass
    return True


class TrayController:
    def __init__(self, form, icon_path, on_exit=None, on_visibility_change=None):
        self._form = form
        self._icon_path = icon_path
        self._on_exit = on_exit
        self._on_visibility_change = on_visibility_change
        self._notify = None
        self._menu = None
        self._icon = None
        self._show_item = None
        self._exit_item = None
        self._show_handler = None
        self._exit_handler = None
        self._dblclick_handler = None
        self._allow_close = False
        self._installed = False
        self._hidden = False

    @property
    def is_hidden(self):
        return self._hidden

    def _notify_visibility(self, visible):
        cb = self._on_visibility_change
        if callable(cb):
            try:
                cb(visible)
            except Exception:
                pass

    def install(self):
        if self._installed:
            return
        from System.Drawing import Icon
        from System.Windows.Forms import ContextMenuStrip, NotifyIcon, ToolStripMenuItem

        def setup():
            menu = ContextMenuStrip()
            show_item = ToolStripMenuItem("显示主窗口")
            exit_item = ToolStripMenuItem("退出")
            show_handler = lambda sender, args: self.show_from_tray()
            exit_handler = lambda sender, args: self.exit_app()
            dblclick_handler = lambda sender, args: self.show_from_tray()
            show_item.Click += show_handler
            exit_item.Click += exit_handler
            menu.Items.Add(show_item)
            menu.Items.Add(exit_item)

            icon = Icon(str(self._icon_path))
            tray = NotifyIcon()
            tray.Icon = icon
            tray.Text = "Universe Box"
            tray.ContextMenuStrip = menu
            tray.DoubleClick += dblclick_handler
            tray.Visible = True

            self._form.FormClosing += self._handle_closing
            self._notify = tray
            self._menu = menu
            self._icon = icon
            self._show_item = show_item
            self._exit_item = exit_item
            self._show_handler = show_handler
            self._exit_handler = exit_handler
            self._dblclick_handler = dblclick_handler
            self._installed = True

        invoke_ui(self._form, setup)

    def _handle_closing(self, sender, args):
        if not self._allow_close:
            args.Cancel = True
            self.hide_to_tray()

    def hide_to_tray(self):
        if not self._installed:
            return

        def hide():
            set_webview_tray_state(self._form, hidden=True)
            self._form.Hide()

        invoke_ui(self._form, hide)
        self._hidden = True
        self._notify_visibility(False)

    def show_from_tray(self):
        if not self._installed:
            return
        from System.Windows.Forms import FormWindowState

        def show():
            set_webview_tray_state(self._form, hidden=False)
            self._form.Show()
            if getattr(self._form, "WindowState", None) == FormWindowState.Minimized:
                self._form.WindowState = FormWindowState.Normal
            self._form.Activate()

        invoke_ui(self._form, show)
        self._hidden = False
        self._notify_visibility(True)

    def exit_app(self):
        self._allow_close = True
        self._hidden = False
        self.dispose()
        if self._on_exit is not None:
            self._on_exit()
        try:
            def close():
                control = find_webview_control(self._form)
                if control is not None:
                    resume_webview_if_suspended(getattr(control, "CoreWebView2", None))
                self._form.Close()

            invoke_ui(self._form, close)
        except Exception:
            pass

    def dispose(self):
        tray = self._notify
        menu = self._menu
        icon = self._icon
        show_item = self._show_item
        exit_item = self._exit_item
        show_handler = self._show_handler
        exit_handler = self._exit_handler
        dblclick_handler = self._dblclick_handler
        was_installed = self._installed

        self._notify = None
        self._menu = None
        self._icon = None
        self._show_item = None
        self._exit_item = None
        self._show_handler = None
        self._exit_handler = None
        self._dblclick_handler = None

        if tray is None and menu is None and icon is None and not was_installed:
            return

        def cleanup():
            if was_installed:
                try:
                    self._form.FormClosing -= self._handle_closing
                except Exception:
                    pass
            if show_item is not None and show_handler is not None:
                try:
                    show_item.Click -= show_handler
                except Exception:
                    pass
            if exit_item is not None and exit_handler is not None:
                try:
                    exit_item.Click -= exit_handler
                except Exception:
                    pass
            if tray is not None:
                if dblclick_handler is not None:
                    try:
                        tray.DoubleClick -= dblclick_handler
                    except Exception:
                        pass
                try:
                    tray.Visible = False
                except Exception:
                    pass
                try:
                    tray.ContextMenuStrip = None
                except Exception:
                    pass
                try:
                    tray.Icon = None
                except Exception:
                    pass
                try:
                    tray.Dispose()
                except Exception:
                    pass
            if menu is not None:
                try:
                    menu.Dispose()
                except Exception:
                    pass
            if icon is not None:
                try:
                    icon.Dispose()
                except Exception:
                    pass

        try:
            invoke_ui(self._form, cleanup)
        except Exception:
            cleanup()
