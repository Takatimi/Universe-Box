"""Windows-only adapters. Load native dependencies only on host startup."""
import base64
import collections
import configparser
import ctypes
from ctypes import wintypes
import io
import os
import re
import stat
import subprocess
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from .service import Failure


CF_UNICODETEXT = 13
GMEM_MOVEABLE = 0x0002
SW_SHOWNORMAL = 1
ERROR_CANCELLED = 1223
SE_ERR_ACCESSDENIED = 5
ERROR_FILE_NOT_FOUND = 2
ERROR_PATH_NOT_FOUND = 3


LNK_MAGIC = b"\x4c\x00\x00\x00\x01\x14\x02\x00\x00\x00\x00\x00\xc0\x00\x00\x00\x00\x00\x00\x46"
AUMID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{1,127}![A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
PKEY_APPUSERMODEL_ID = ("{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}", 5)
MAX_SHELL_ICON_ENTRIES = 128
MAX_SHELL_ICON_BYTES = 2 * 1024 * 1024
_UNCACHED_ICON_SUFFIXES = frozenset({".ico", ".cur"})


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


class _ShellIconCache:
    """Thread-safe bounded LRU cache keyed by Windows system image list iIcon."""

    def __init__(self, max_entries=MAX_SHELL_ICON_ENTRIES, max_bytes=MAX_SHELL_ICON_BYTES):
        self.max_entries = max(1, int(max_entries))
        self.max_bytes = max(1, int(max_bytes))
        self._lock = threading.Lock()
        self._entries = collections.OrderedDict()
        self._total_bytes = 0

    def __len__(self):
        with self._lock:
            return len(self._entries)

    @property
    def total_bytes(self):
        with self._lock:
            return self._total_bytes

    def get(self, icon_index):
        with self._lock:
            value = self._entries.get(icon_index)
            if value is None:
                return None
            self._entries.move_to_end(icon_index)
            return value

    def put(self, icon_index, data_url):
        if not isinstance(data_url, str):
            return
        size = len(data_url)
        if size > self.max_bytes:
            return
        with self._lock:
            old = self._entries.pop(icon_index, None)
            if old is not None:
                self._total_bytes -= len(old)
            while self._entries and (
                len(self._entries) >= self.max_entries
                or self._total_bytes + size > self.max_bytes
            ):
                _, evicted = self._entries.popitem(last=False)
                self._total_bytes -= len(evicted)
            self._entries[icon_index] = data_url
            self._total_bytes += size


class WindowsShell:
    def __init__(self, icon_cache_entries=MAX_SHELL_ICON_ENTRIES, icon_cache_bytes=MAX_SHELL_ICON_BYTES):
        self._icon_cache = _ShellIconCache(max_entries=icon_cache_entries, max_bytes=icon_cache_bytes)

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

    def reveal(self, path):
        return reveal_in_explorer(path)

    def open_as_admin(self, path):
        return open_as_admin(path)

    def copy_text(self, text):
        return copy_text_to_clipboard(text)

    def icon(self, path):
        import win32gui
        from win32com.shell import shell, shellcon
        suffix = Path(path).suffix.lower()
        cacheable_suffix = suffix not in _UNCACHED_ICON_SUFFIXES
        with com():
            result, info = shell.SHGetFileInfo(str(path), 0,
                shellcon.SHGFI_ICON | shellcon.SHGFI_LARGEICON)
            if not result or not info[0]:
                return None
            handle = info[0]
            icon_index = info[1] if len(info) > 1 else 0
            try:
                if cacheable_suffix and isinstance(icon_index, int) and icon_index > 0:
                    cached = self._icon_cache.get(icon_index)
                    if cached is not None:
                        return cached
                image = render(handle)
                buf = io.BytesIO()
                image.save(buf, "PNG")
                data_url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
                if cacheable_suffix and isinstance(icon_index, int) and icon_index > 0:
                    self._icon_cache.put(icon_index, data_url)
                return data_url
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


def _explorer_executable():
    sys_root = os.environ.get("SystemRoot") or r"C:\Windows"
    candidate = os.path.join(sys_root, "explorer.exe")
    return candidate if os.path.isfile(candidate) else "explorer.exe"


def reveal_in_explorer(path, *, popen=subprocess.Popen):
    """Reveal a verified local file or folder in Windows Explorer without shell injection."""
    abs_path = os.path.abspath(str(path))
    if not abs_path or any(ord(ch) < 32 or ord(ch) == 127 for ch in abs_path):
        raise Failure("INVALID_ARGUMENT")
    popen([_explorer_executable(), f"/select,{abs_path}"], shell=False)
    return abs_path


def _bind_shell_execute(shell32):
    fn = shell32.ShellExecuteW
    fn.argtypes = [
        wintypes.HWND,
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
        ctypes.c_int,
    ]
    fn.restype = ctypes.c_void_p
    return fn


def open_as_admin(path, *, shell32=None, get_last_error=None, set_last_error=None):
    """Launch a verified local item elevated via standard Windows UAC ShellExecuteW('runas')."""
    abs_path = os.path.abspath(str(path))
    if not abs_path or any(ord(ch) < 32 or ord(ch) == 127 for ch in abs_path):
        raise Failure("INVALID_ARGUMENT")
    workdir = os.path.dirname(abs_path) or None

    if shell32 is None:
        shell32 = ctypes.WinDLL("shell32", use_last_error=True)
        execute_fn = _bind_shell_execute(shell32)
    else:
        execute_fn = shell32.ShellExecuteW

    if set_last_error is None:
        set_last_error = ctypes.set_last_error
    if get_last_error is None:
        get_last_error = ctypes.get_last_error

    set_last_error(0)
    try:
        rc = execute_fn(None, "runas", abs_path, None, workdir, SW_SHOWNORMAL)
    except OSError as exc:
        if getattr(exc, "winerror", None) == ERROR_CANCELLED:
            return dict(ok=False, cancelled=True)
        raise Failure("LAUNCH_FAILED") from None

    code = int(rc or 0)
    if code > 32:
        return dict(ok=True, cancelled=False)

    last_error = int(get_last_error() or 0)
    if last_error == ERROR_CANCELLED:
        return dict(ok=False, cancelled=True)
    if code in (ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND):
        raise Failure("NOT_FOUND")
    if code == SE_ERR_ACCESSDENIED:
        raise Failure("ACCESS_DENIED")
    raise Failure("LAUNCH_FAILED")


def _bind_clipboard_apis(user32, kernel32):
    user32.OpenClipboard.argtypes = [wintypes.HWND]
    user32.OpenClipboard.restype = wintypes.BOOL
    user32.EmptyClipboard.argtypes = []
    user32.EmptyClipboard.restype = wintypes.BOOL
    user32.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
    user32.SetClipboardData.restype = wintypes.HANDLE
    user32.CloseClipboard.argtypes = []
    user32.CloseClipboard.restype = wintypes.BOOL

    kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = wintypes.HGLOBAL
    kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalLock.restype = wintypes.LPVOID
    kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalUnlock.restype = wintypes.BOOL
    kernel32.GlobalFree.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalFree.restype = wintypes.HGLOBAL


def copy_text_to_clipboard(
    text,
    *,
    retries=5,
    retry_delay=0.02,
    sleep=time.sleep,
    user32=None,
    kernel32=None,
    memmove=ctypes.memmove,
):
    """Write Unicode text to the Windows clipboard via pure Win32 APIs with safe handle cleanup."""
    if not isinstance(text, str):
        raise Failure("INVALID_ARGUMENT")
    encoded = text.encode("utf-16-le") + b"\x00\x00"

    if user32 is None or kernel32 is None:
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        _bind_clipboard_apis(user32, kernel32)

    attempts = max(1, int(retries))
    opened = False
    for attempt in range(attempts):
        if user32.OpenClipboard(None):
            opened = True
            break
        if attempt < attempts - 1 and retry_delay > 0:
            sleep(retry_delay)

    if not opened:
        raise Failure("IO_ERROR", "剪贴板被占用，无法复制路径")

    try:
        if not user32.EmptyClipboard():
            raise Failure("IO_ERROR", "清空剪贴板失败")
        hglobal = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(encoded))
        if not hglobal:
            raise Failure("IO_ERROR", "分配剪贴板内存失败")
        transferred = False
        try:
            ptr = kernel32.GlobalLock(hglobal)
            if not ptr:
                raise Failure("IO_ERROR", "锁定剪贴板内存失败")
            try:
                memmove(ptr, encoded, len(encoded))
            finally:
                kernel32.GlobalUnlock(hglobal)
            if not user32.SetClipboardData(CF_UNICODETEXT, hglobal):
                raise Failure("IO_ERROR", "写入剪贴板失败")
            transferred = True
        finally:
            if not transferred:
                kernel32.GlobalFree(hglobal)
    finally:
        user32.CloseClipboard()
    return True


