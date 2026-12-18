"""WinForms system tray integration for Universe Box (no extra third-party deps)."""


class TrayController:
    def __init__(self, form, icon_path, on_exit=None):
        self._form = form
        self._icon_path = icon_path
        self._on_exit = on_exit
        self._notify = None
        self._allow_close = False
        self._installed = False

    def install(self):
        if self._installed:
            return
        from System import Action
        from System.Drawing import Icon
        from System.Windows.Forms import ContextMenuStrip, NotifyIcon, ToolStripMenuItem

        def setup():
            menu = ContextMenuStrip()
            show_item = ToolStripMenuItem("显示主窗口")
            exit_item = ToolStripMenuItem("退出")
            show_item.Click += lambda sender, args: self.show_from_tray()
            exit_item.Click += lambda sender, args: self.exit_app()
            menu.Items.Add(show_item)
            menu.Items.Add(exit_item)

            tray = NotifyIcon()
            tray.Icon = Icon(str(self._icon_path))
            tray.Text = "Universe Box"
            tray.ContextMenuStrip = menu
            tray.DoubleClick += lambda sender, args: self.show_from_tray()
            tray.Visible = True

            self._form.FormClosing += self._handle_closing
            self._notify = tray
            self._installed = True

        self._form.Invoke(Action(setup))

    def _handle_closing(self, sender, args):
        if not self._allow_close:
            args.Cancel = True
            self.hide_to_tray()

    def hide_to_tray(self):
        if not self._installed:
            return
        from System import Action

        def hide():
            self._form.ShowInTaskbar = False
            self._form.Hide()

        self._form.Invoke(Action(hide))

    def show_from_tray(self):
        if not self._installed:
            return
        from System import Action
        from System.Windows.Forms import FormWindowState

        def show():
            self._form.ShowInTaskbar = True
            self._form.Show()
            if getattr(self._form, "WindowState", None) == FormWindowState.Minimized:
                self._form.WindowState = FormWindowState.Normal
            self._form.Activate()

        self._form.Invoke(Action(show))

    def exit_app(self):
        self._allow_close = True
        self.dispose()
        if self._on_exit is not None:
            self._on_exit()
        try:
            from System import Action
            self._form.Invoke(Action(lambda: self._form.Close()))
        except Exception:
            pass

    def dispose(self):
        tray = self._notify
        self._notify = None
        if tray is None:
            return
        try:
            from System import Action

            def cleanup():
                tray.Visible = False
                tray.Dispose()

            self._form.Invoke(Action(cleanup))
        except Exception:
            try:
                tray.Visible = False
                tray.Dispose()
            except Exception:
                pass
