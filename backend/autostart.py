"""Manage one current-user Startup link. Never resolve or execute a link on read."""
from pathlib import Path
import stat
import sys
import tempfile

from .appearance import APP_ID
from .service import Failure
from .windows import check_lnk_header, com, extract_lnk_aumid


NAME = "Universe Box.lnk"
MARKER = "Universe Box | Managed login startup"
ICON = "assets/icons/universe-box.ico"
ARGS = "-m backend"


def _folder():
    from win32com.shell import shell, shellcon

    return Path(shell.SHGetFolderPath(0, shellcon.CSIDL_STARTUP, 0, 0))


def _approved():
    """Respect Task Manager's Startup toggle. Never change Windows approval."""
    import winreg

    key = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder"
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as handle:
            value, kind = winreg.QueryValueEx(handle, NAME)
    except FileNotFoundError:
        return True
    if kind != winreg.REG_BINARY or len(value) < 4:
        raise ValueError()
    return int.from_bytes(value[:4], "little") in (2, 6)


def _link():
    import pythoncom
    from win32com.shell import shell

    return pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None, pythoncom.CLSCTX_INPROC_SERVER,
                                      shell.IID_IShellLink)


def _write(path, root, pythonw):
    import pythoncom
    from win32com.propsys import propsys, pscon

    link = _link()
    # The Shell quotes the executable independently. No paths in the argument string.
    link.SetPath(str(pythonw))
    link.SetArguments(ARGS)
    link.SetWorkingDirectory(str(root))
    link.SetIconLocation(str(root / ICON), 0)
    link.SetDescription(MARKER)
    store = link.QueryInterface(propsys.IID_IPropertyStore)
    store.SetValue(pscon.PKEY_AppUserModel_ID, propsys.PROPVARIANTType(APP_ID))
    store.Commit()
    link.QueryInterface(pythoncom.IID_IPersistFile).Save(str(path), True)


def _inspect(path, root, pythonw):
    import pythoncom

    try:
        info = path.lstat()
    except FileNotFoundError:
        return "missing", None
    if (info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or not stat.S_ISREG(info.st_mode) or info.st_nlink != 1):
        return "conflict", None
    try:
        check_lnk_header(path)
        link = _link()
        link.QueryInterface(pythoncom.IID_IPersistFile).Load(str(path), 0)
        target = Path(link.GetPath(4)[0])  # SLGP_RAWPATH
        cwd = Path(link.GetWorkingDirectory())
        icon, index = link.GetIconLocation()
        if (link.GetDescription() != MARKER or extract_lnk_aumid(link) != APP_ID
                or link.GetArguments() != ARGS or not cwd.is_absolute() or len(cwd.drive) != 2
                or target not in (pythonw, cwd / ".venv/Scripts/pythonw.exe")
                or index != 0 or Path(icon) != cwd / ICON):
            return "conflict", None
    except (ValueError, pythoncom.com_error):
        return "conflict", None
    return ("current" if cwd == root and target == pythonw else "stale"), info


def _local_file(path):
    return path.is_absolute() and len(path.drive) == 2 and path.is_file() and path.resolve(strict=True) == path


class Autostart:
    def __init__(self):
        self.root = Path(__file__).resolve().parents[1]
        self.pythonw = Path(sys.executable).with_name("pythonw.exe")

    def _path(self):
        folder = _folder()
        if (not folder.is_absolute() or len(folder.drive) != 2 or not folder.is_dir()
                or folder.resolve(strict=True) != folder):
            raise OSError()
        return folder / NAME

    def _ready(self):
        return all(_local_file(path) for path in (
            self.pythonw, self.root / ICON, self.root / "backend/__main__.py",
            self.root / "dist/index.html"))

    def status(self):
        def result(enabled=False, supported=True, conflict=False, error=None):
            return dict(enabled=enabled, supported=supported, conflict=conflict, error=error)

        if sys.platform != "win32":
            return result(supported=False, error="仅 Windows 支持登录自启")
        try:
            with com():
                kind, _ = _inspect(self._path(), self.root, self.pythonw)
                if kind == "conflict":
                    return result(conflict=True, error="启动文件夹存在同名项目，已保留")
                if not _approved():
                    return result(error="Windows 已禁用此启动项，请在任务管理器中启用")
                if not self._ready():
                    return result(supported=False, error="应用启动文件不可用")
                if kind == "stale":
                    return result(error="启动项指向旧版本，请重新开启")
                return result(enabled=kind == "current")
        except Exception:
            return result(supported=False, error="无法读取 Windows 启动项")

    def set(self, enabled):
        if type(enabled) is not bool:
            raise Failure("INVALID_ARGUMENT")
        if sys.platform != "win32":
            raise Failure("UNSUPPORTED_FILE")
        try:
            with com():
                self._change(enabled)
        except (Failure, OSError):
            raise
        except Exception:
            raise Failure("IO_ERROR") from None

    def _change(self, enabled):
        path = self._path()
        kind, before = _inspect(path, self.root, self.pythonw)
        if kind == "conflict":
            raise Failure("DUPLICATE_ITEM")

        def check_unchanged():
            now = path.lstat()
            if (now.st_ino, now.st_mtime_ns, now.st_size, now.st_nlink) != (
                    before.st_ino, before.st_mtime_ns, before.st_size, before.st_nlink):
                raise Failure("IO_ERROR")

        if not enabled:
            if before:
                check_unchanged()
                path.unlink()
            return
        if not _approved() or not self._ready():
            raise Failure("ACCESS_DENIED")
        if kind == "current":
            return
        # Keep incomplete files out of the Startup folder's runnable links.
        with tempfile.TemporaryDirectory(dir=path.parent) as directory:
            temp = Path(directory) / NAME
            _write(temp, self.root, self.pythonw)
            if _inspect(temp, self.root, self.pythonw)[0] != "current":
                raise Failure("IO_ERROR")
            if before:
                check_unchanged()
                temp.replace(path)
            else:
                temp.rename(path)  # Windows refuses to overwrite a racing creator.
