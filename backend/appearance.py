"""Native Windows shell identity and non-client area styling."""
import ctypes


APP_ID = "UniverseBox.Desktop"
DWMWA_USE_IMMERSIVE_DARK_MODE = 20
DWMWA_CAPTION_COLOR = 35
DWMWA_TEXT_COLOR = 36
DEFAULT_COLOR = 0xFFFFFFFF


def set_process_identity():
    import pywintypes
    from win32com.shell import shell

    try:
        shell.SetCurrentProcessExplicitAppUserModelID(APP_ID)
    except (OSError, pywintypes.com_error, pywintypes.error):
        pass  # Keep the native window usable without Shell integration.


def set_caption(hwnd, active, high_contrast):
    """COLORREF uses 0x00BBGGRR. Leave unsupported colors to Windows."""
    try:
        set_attribute = ctypes.windll.dwmapi.DwmSetWindowAttribute

        def write(attribute, value):
            data = ctypes.c_uint32(value)
            return set_attribute(ctypes.c_void_p(hwnd), attribute,
                                 ctypes.byref(data), ctypes.sizeof(data)) == 0

        write(DWMWA_USE_IMMERSIVE_DARK_MODE, int(not high_contrast))
        background, text = (0x1C100B, 0xFFFAF5) if active else (0x18100D, 0xD8C5B5)
        if (high_contrast or not write(DWMWA_CAPTION_COLOR, background)
                or not write(DWMWA_TEXT_COLOR, text)):
            write(DWMWA_CAPTION_COLOR, DEFAULT_COLOR)
            write(DWMWA_TEXT_COLOR, DEFAULT_COLOR)
    except (AttributeError, OSError):
        pass


def install_caption(form):
    """Called synchronously on the WinForms thread before the first Show."""
    if getattr(form, "_ub_caption_installed", False) is True:
        return
    from System.Windows.Forms import SystemInformation

    def refresh(active):
        if form.IsHandleCreated:
            set_caption(form.Handle.ToInt64(), active, SystemInformation.HighContrast)

    def on_activated(sender, event):
        refresh(True)

    def on_deactivate(sender, event):
        refresh(False)

    def repaint(sender, event):
        refresh(form.ContainsFocus)

    def on_closed(sender, event):
        for attr, handler in (
            ("Activated", on_activated),
            ("Deactivate", on_deactivate),
            ("HandleCreated", repaint),
            ("SystemColorsChanged", repaint),
            ("FormClosed", on_closed),
        ):
            try:
                event_slot = getattr(form, attr)
                event_slot -= handler
            except Exception:
                pass
        try:
            form._ub_caption_installed = False
        except Exception:
            pass

    form.Activated += on_activated
    form.Deactivate += on_deactivate
    form.HandleCreated += repaint
    form.SystemColorsChanged += repaint
    try:
        form.FormClosed += on_closed
    except Exception:
        pass
    try:
        form._ub_caption_installed = True
    except Exception:
        pass
    refresh(form.ContainsFocus)


def stamp_shortcut(path):
    """Set the ID on the temporary link before shortcut.ps1 publishes it."""
    from win32com.propsys import propsys, pscon

    GPS_READWRITE = 2
    store = propsys.SHGetPropertyStoreFromParsingName(
        path, None, GPS_READWRITE, propsys.IID_IPropertyStore
    )
    store.SetValue(pscon.PKEY_AppUserModel_ID, propsys.PROPVARIANTType(APP_ID))
    store.Commit()


if __name__ == "__main__":
    import sys

    stamp_shortcut(sys.argv[1])
