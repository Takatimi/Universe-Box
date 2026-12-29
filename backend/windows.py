"""Windows-only adapters. Load native dependencies only on host startup."""
import base64
import configparser
import io
import re
import stat
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from .service import Failure


LNK_MAGIC = b"\x4c\x00\x00\x00\x01\x14\x02\x00\x00\x00\x00\x00\xc0\x00\x00\x00\x00\x00\x00\x46"
AUMID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{1,127}![A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
PKEY_APPUSERMODEL_ID = ("{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}", 5)


def check_lnk_header(path):
    if path.stat().st_size < 76:
        raise ValueError()
    with path.open("rb") as fh:
        if fh.read(20) != LNK_MAGIC:
            raise ValueError()


def check_target(target):
    if not isinstance(target, str) or not target.strip():
        raise ValueError()
    path = Path(target)
    if not path.is_absolute() or len(path.drive) != 2 or not path.exists():
        raise ValueError()


def check_aumid(aumid):
    if not isinstance(aumid, str) or len(aumid) > 200 or ".." in aumid:
        raise ValueError()
    if not AUMID_RE.fullmatch(aumid):
        raise ValueError()


def extract_lnk_aumid(link):
    from win32com.propsys import propsys
    import pythoncom

    store = link.QueryInterface(propsys.IID_IPropertyStore)
    key = (pythoncom.MakeIID(PKEY_APPUSERMODEL_ID[0]), PKEY_APPUSERMODEL_ID[1])
    prop = store.GetValue(key)
    value = prop.GetValue() if prop is not None else None
    return value if isinstance(value, str) else None


def inspect_lnk(path, *, include_icon=False):
    """Read-only 1-hop .lnk inspection without calling Resolve() or touching network paths.

    Returns (raw_target_path, is_dir_attr, is_uwp, valid_lnk), optionally with a local icon hint.
    """
    try:
        check_lnk_header(path)
    except (OSError, ValueError):
        return None, False, False, False

    import pythoncom
    from win32com.shell import shell

    with com():
        try:
            link = pythoncom.CoCreateInstance(
                shell.CLSID_ShellLink,
                None,
                pythoncom.CLSCTX_INPROC_SERVER,
                shell.IID_IShellLink,
            )
            # STGM_READ = 0: strictly read-only, never modifies .lnk or triggers Resolve().
            link.QueryInterface(pythoncom.IID_IPersistFile).Load(str(path), 0)
            target, find_data = link.GetPath(0)
            icon = ()
            if include_icon:
                try:
                    icon = (link.GetIconLocation()[0] or None,)
                except Exception:
                    pass
            attrs = int(find_data[0]) if find_data and len(find_data) > 0 else 0
            is_dir_attr = bool(attrs & stat.FILE_ATTRIBUTE_DIRECTORY)
            if isinstance(target, str) and target.strip():
                return (target.strip(), is_dir_attr, False, True) + icon
            aumid = extract_lnk_aumid(link)
            try:
                check_aumid(aumid)
                return (None, False, True, True) + icon
            except ValueError:
                return None, False, False, False
        except Exception:
            return None, False, False, False


def _decode_url(raw):
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            return raw.decode("utf-16")
        except UnicodeDecodeError:
            raise ValueError() from None
    if b"\x00" in raw:
        raise ValueError()
    for encoding in ("utf-8-sig", "gb18030", "mbcs"):
        try:
            return raw.decode(encoding)
        except (LookupError, UnicodeDecodeError):
            continue
    raise ValueError()


def check_url(path):
    if path.stat().st_size > 65536:
        raise ValueError()
    raw = path.read_bytes()
    parser = configparser.ConfigParser(interpolation=None)
    try:
        parser.read_string(_decode_url(raw))
        raw_url = parser["InternetShortcut"]["URL"].strip()
        if not raw_url or any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in raw_url):
            raise ValueError()
        url = urlsplit(raw_url)
        if url.scheme not in ("https", "http") or not url.hostname:
            raise ValueError()
    except (configparser.Error, KeyError):
        raise ValueError() from None


@contextmanager
def com():
    import pythoncom
    pythoncom.CoInitializeEx(pythoncom.COINIT_APARTMENTTHREADED)
    try:
        yield
    finally:
        pythoncom.CoUninitialize()


class WindowsShell:
    def roots(self):
        from win32com.shell import shell, shellcon
        with com():
            return {name: Path(shell.SHGetFolderPath(0, folder, 0, 0))
                    for name, folder in (("user", shellcon.CSIDL_DESKTOPDIRECTORY),
                                         ("public", shellcon.CSIDL_COMMON_DESKTOPDIRECTORY))}

    def inspect_lnk(self, path):
        return inspect_lnk(path, include_icon=True)

    def check(self, path):
        if path.is_dir():
            return
        if path.suffix.lower() == ".url":
            check_url(path)
        elif path.suffix.lower() == ".lnk":
            check_lnk_header(path)
            import pythoncom
            from win32com.shell import shell
            with com():
                try:
                    link = pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None,
                        pythoncom.CLSCTX_INPROC_SERVER, shell.IID_IShellLink)
                    link.QueryInterface(pythoncom.IID_IPersistFile).Load(str(path))
                    target, _ = link.GetPath(0)
                    if isinstance(target, str) and target.strip():
                        check_target(target)
                    else:
                        check_aumid(extract_lnk_aumid(link))
                except pythoncom.com_error as exc:
                    raise Failure("ACCESS_DENIED" if exc.hresult == -2147024891
                                  else "LAUNCH_FAILED") from None

    def open(self, path):
        import pywintypes
        import win32api
        with com():
            try:
                rc = win32api.ShellExecute(0, "open", str(path), None, str(path.parent), 1)
                if rc <= 32:
                    raise Failure("ACCESS_DENIED" if rc == 5 else "LAUNCH_FAILED")
            except pywintypes.error as exc:
                raise Failure("ACCESS_DENIED" if exc.winerror == 5 else "LAUNCH_FAILED") from None

    def icon(self, path):
        import win32gui
        from win32com.shell import shell, shellcon
        with com():
            result, info = shell.SHGetFileInfo(str(path), 0,
                shellcon.SHGFI_ICON | shellcon.SHGFI_LARGEICON)
            if not result or not info[0]:
                return None
            handle = info[0]
            try:
                image = render(handle)
                buf = io.BytesIO()
                image.save(buf, "PNG")
                return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
            finally:
                win32gui.DestroyIcon(handle)


def render(handle):
    # Draw on black and white to recover alpha for both masked and ARGB icons.
    import win32gui
    import win32ui
    import win32con
    from PIL import Image, ImageChops
    width = 64
    screen = win32gui.GetDC(0)
    try:
        source = win32ui.CreateDCFromHandle(screen)
        dc = source.CreateCompatibleDC()
        bitmap = win32ui.CreateBitmap()
        bitmap.CreateCompatibleBitmap(source, width, width)
        old = dc.SelectObject(bitmap)
        try:
            def draw(color):
                dc.FillSolidRect((0, 0, width, width), color)
                win32gui.DrawIconEx(dc.GetSafeHdc(), 0, 0, handle, width, width, 0, 0,
                                    win32con.DI_NORMAL)
                return Image.frombytes("RGB", (width, width), bitmap.GetBitmapBits(True),
                                       "raw", "BGRX", 0, 1)
            black, white = draw(0), draw(0xffffff)
            alpha = ImageChops.invert(ImageChops.difference(white, black).getchannel("R"))
            return Image.merge("RGBa", (*black.split(), alpha)).convert("RGBA")
        finally:
            dc.SelectObject(old)
            win32gui.DeleteObject(bitmap.GetHandle())
            dc.DeleteDC()
    finally:
        win32gui.ReleaseDC(0, screen)

