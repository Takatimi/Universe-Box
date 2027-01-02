"""Native Windows global hotkey support using RegisterHotKey + WM_HOTKEY."""
from dataclasses import dataclass
import ctypes
import json
import os
from pathlib import Path
import sys
import tempfile
import threading

from .service import Failure, _check_regular_not_reparse
from .tray import find_webview_control, invoke_ui


DEFAULT_ACCELERATOR = "Alt+Space"
DEFAULTS = dict(
    enabled=True,
    accelerator=DEFAULT_ACCELERATOR,
    focus_search=True,
)
ALLOWED_PAYLOAD_KEYS = frozenset(DEFAULTS.keys())

WM_HOTKEY = 0x0312
WM_NCDESTROY = 0x0082

MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
MOD_SHIFT = 0x0004
MOD_WIN = 0x0008
MOD_NOREPEAT = 0x4000

ERROR_HOTKEY_ALREADY_REGISTERED = 1409

HOTKEY_IDS = (0x5542, 0x5543)
SUBCLASS_ID = 0x5542

_MODIFIER_ORDER = (
    ("Ctrl", MOD_CONTROL),
    ("Alt", MOD_ALT),
    ("Shift", MOD_SHIFT),
    ("Win", MOD_WIN),
)
_MODIFIER_ALIASES = {
    "ctrl": ("Ctrl", MOD_CONTROL),
    "control": ("Ctrl", MOD_CONTROL),
    "alt": ("Alt", MOD_ALT),
    "option": ("Alt", MOD_ALT),
    "shift": ("Shift", MOD_SHIFT),
    "win": ("Win", MOD_WIN),
    "meta": ("Win", MOD_WIN),
    "super": ("Win", MOD_WIN),
    "cmd": ("Win", MOD_WIN),
    "command": ("Win", MOD_WIN),
}


def _build_key_table():
    table = {}
    for code in range(ord("A"), ord("Z") + 1):
        ch = chr(code)
        table[ch.lower()] = (ch, code)
        table[f"key{ch.lower()}"] = (ch, code)
    for digit in range(10):
        ch = str(digit)
        vk = ord(ch)
        table[ch] = (ch, vk)
        table[f"digit{ch}"] = (ch, vk)
    for num in range(1, 13):
        name = f"F{num}"
        table[name.lower()] = (name, 0x6F + num)

    named = (
        (("space", "spacebar"), ("Space", 0x20)),
        (("up", "arrowup"), ("Up", 0x26)),
        (("down", "arrowdown"), ("Down", 0x28)),
        (("left", "arrowleft"), ("Left", 0x25)),
        (("right", "arrowright"), ("Right", 0x27)),
        (("home",), ("Home", 0x24)),
        (("end",), ("End", 0x23)),
        (("pageup", "pgup"), ("PageUp", 0x21)),
        (("pagedown", "pgdn"), ("PageDown", 0x22)),
        (("insert", "ins"), ("Insert", 0x2D)),
        (("delete", "del"), ("Delete", 0x2E)),
        (("backspace",), ("Backspace", 0x08)),
        (("tab",), ("Tab", 0x09)),
        (("enter", "return"), ("Enter", 0x0D)),
        (("`", "backquote", "grave", "tilde", "~"), ("`", 0xC0)),
        (("-", "minus"), ("-", 0xBD)),
        (("=", "equal", "plus"), ("=", 0xBB)),
        (("[", "bracketleft"), ("[", 0xDB)),
        (("]", "bracketright"), ("]", 0xDD)),
        (("\\", "backslash"), ("\\", 0xDC)),
        ((";", "semicolon"), (";", 0xBA)),
        (("'", "quote"), ("'", 0xDE)),
        ((",", "comma"), (",", 0xBC)),
        ((".", "period"), (".", 0xBE)),
        (("/", "slash"), ("/", 0xBF)),
    )
    for aliases, entry in named:
        for alias in aliases:
            table[alias] = entry
    return table


_KEY_TABLE = _build_key_table()


@dataclass(frozen=True)
class ParsedAccelerator:
    canonical: str
    modifiers: int
    vk: int


def parse_accelerator(raw):
    """Validate and normalize a Windows global hotkey accelerator string."""
    if not isinstance(raw, str):
        raise Failure("INVALID_ARGUMENT", "快捷键格式无效，请输入如 Alt+Space 的组合键")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in raw):
        raise Failure("INVALID_ARGUMENT", "快捷键不能为空或包含非法字符")
    text = raw.strip()
    if not text or len(text) > 64:
        raise Failure("INVALID_ARGUMENT", "快捷键不能为空或包含非法字符")

    parts = text.split("+")
    mods = {}
    main_key = None
    for part in parts:
        token = part.strip()
        if not token:
            raise Failure("INVALID_ARGUMENT", "快捷键格式无效，存在多余的加号或空按键")
        low = token.lower()
        mod_entry = _MODIFIER_ALIASES.get(low)
        if mod_entry is not None:
            name, bit = mod_entry
            if name in mods:
                raise Failure("INVALID_ARGUMENT", "快捷键包含重复的修饰键")
            mods[name] = bit
            continue
        key_entry = _KEY_TABLE.get(low)
        if key_entry is not None:
            if main_key is not None:
                raise Failure("INVALID_ARGUMENT", "快捷键只能包含一个主键")
            main_key = key_entry
            continue
        raise Failure(
            "INVALID_ARGUMENT",
            "快捷键包含不支持的按键，请使用修饰键搭配字母、数字、F1-F12、空格、方向键或常见符号",
        )

    if not mods:
        raise Failure("INVALID_ARGUMENT", "快捷键必须包含至少一个修饰键（Alt、Ctrl、Shift 或 Win）")
    if main_key is None:
        raise Failure("INVALID_ARGUMENT", "快捷键必须包含一个主键，不能仅使用修饰键")

    ordered_names = [name for name, _ in _MODIFIER_ORDER if name in mods]
    mod_mask = 0
    for name in ordered_names:
        mod_mask |= mods[name]
    key_name, vk = main_key
    canonical = "+".join((*ordered_names, key_name))
    return ParsedAccelerator(canonical=canonical, modifiers=mod_mask, vk=vk)


def normalize_accelerator(raw):
    return parse_accelerator(raw).canonical


class Win32HotkeyBackend:
    """Thin ctypes wrapper for native Win32 RegisterHotKey and comctl32 subclassing."""

    def __init__(self):
        self._loaded = False
        self._user32 = None
        self._comctl32 = None
        self._subclass_proc_type = None

    def _ensure_apis(self):
        if self._loaded:
            return
        import ctypes.wintypes as wt

        lresult = ctypes.c_ssize_t
        wparam = ctypes.c_size_t
        lparam = ctypes.c_ssize_t
        uint_ptr = ctypes.c_size_t
        dword_ptr = ctypes.c_size_t

        subclass_proc = ctypes.WINFUNCTYPE(
            lresult, wt.HWND, wt.UINT, wparam, lparam, uint_ptr, dword_ptr
        )

        user32 = ctypes.WinDLL("user32", use_last_error=True)
        user32.RegisterHotKey.argtypes = [wt.HWND, ctypes.c_int, wt.UINT, wt.UINT]
        user32.RegisterHotKey.restype = wt.BOOL
        user32.UnregisterHotKey.argtypes = [wt.HWND, ctypes.c_int]
        user32.UnregisterHotKey.restype = wt.BOOL
        user32.IsWindowVisible.argtypes = [wt.HWND]
        user32.IsWindowVisible.restype = wt.BOOL
        user32.IsIconic.argtypes = [wt.HWND]
        user32.IsIconic.restype = wt.BOOL
        user32.GetForegroundWindow.argtypes = []
        user32.GetForegroundWindow.restype = wt.HWND
        user32.SetForegroundWindow.argtypes = [wt.HWND]
        user32.SetForegroundWindow.restype = wt.BOOL

        comctl32 = ctypes.WinDLL("comctl32", use_last_error=True)
        comctl32.SetWindowSubclass.argtypes = [wt.HWND, subclass_proc, uint_ptr, dword_ptr]
        comctl32.SetWindowSubclass.restype = wt.BOOL
        comctl32.RemoveWindowSubclass.argtypes = [wt.HWND, subclass_proc, uint_ptr]
        comctl32.RemoveWindowSubclass.restype = wt.BOOL
        comctl32.DefSubclassProc.argtypes = [wt.HWND, wt.UINT, wparam, lparam]
        comctl32.DefSubclassProc.restype = lresult

        self._user32 = user32
        self._comctl32 = comctl32
        self._subclass_proc_type = subclass_proc
        self._loaded = True

    def register(self, hwnd, hotkey_id, modifiers, vk):
        self._ensure_apis()
        ctypes.set_last_error(0)
        ok = bool(self._user32.RegisterHotKey(hwnd, int(hotkey_id), int(modifiers) | MOD_NOREPEAT, int(vk)))
        if ok:
            return True, 0
        return False, int(ctypes.get_last_error())

    def unregister(self, hwnd, hotkey_id):
        self._ensure_apis()
        return bool(self._user32.UnregisterHotKey(hwnd, int(hotkey_id)))

    def attach_subclass(self, hwnd, on_hotkey):
        self._ensure_apis()
        comctl32 = self._comctl32

        def proc(h, msg, wp, lp, uid, refdata):
            if msg == WM_HOTKEY:
                try:
                    on_hotkey(int(wp))
                except Exception:
                    pass
                return 0
            if msg == WM_NCDESTROY:
                try:
                    comctl32.RemoveWindowSubclass(h, callback, uid)
                except Exception:
                    pass
            return comctl32.DefSubclassProc(h, msg, wp, lp)

        callback = self._subclass_proc_type(proc)
        if not comctl32.SetWindowSubclass(hwnd, callback, SUBCLASS_ID, 0):
            raise OSError(ctypes.get_last_error(), "SetWindowSubclass failed")
        return (hwnd, callback, SUBCLASS_ID)

    def detach_subclass(self, token):
        if token is None:
            return
        self._ensure_apis()
        hwnd, callback, uid = token
        try:
            self._comctl32.RemoveWindowSubclass(hwnd, callback, uid)
        except Exception:
            pass

    def is_window_active(self, hwnd):
        self._ensure_apis()
        return bool(
            self._user32.IsWindowVisible(hwnd)
            and not self._user32.IsIconic(hwnd)
            and self._user32.GetForegroundWindow() == hwnd
        )

    def bring_to_foreground(self, hwnd):
        self._ensure_apis()
        try:
            self._user32.SetForegroundWindow(hwnd)
        except Exception:
            pass


def _extract_hwnd(form):
    handle = getattr(form, "Handle", None)
    if handle is None:
        return None
    to_int64 = getattr(handle, "ToInt64", None)
    if callable(to_int64):
        return int(to_int64())
    return int(handle)


def _valid_stored_config(value):
    if type(value) is not dict or value.keys() != DEFAULTS.keys():
        return None
    if type(value["enabled"]) is not bool or type(value["focus_search"]) is not bool:
        return None
    try:
        parsed = parse_accelerator(value["accelerator"])
    except Failure:
        return None
    return dict(
        enabled=value["enabled"],
        accelerator=parsed.canonical,
        focus_search=value["focus_search"],
    )


class HotkeyManager:
    """Manages hotkey.json persistence and native RegisterHotKey lifecycle."""

    def __init__(self, data_dir, backend=None, platform=None):
        self.data_dir = data_dir
        self._backend = backend if backend is not None else Win32HotkeyBackend()
        self._platform = platform if platform is not None else sys.platform
        self._lock = threading.RLock()
        self._loaded = False
        self._config = DEFAULTS.copy()
        self._form = None
        self._hwnd = None
        self._subclass_token = None
        self._on_trigger = None
        self._active_id = None
        self._active_parsed = None
        self._registered = False
        self._status = "disabled"
        self._error = None
        self._disposed = False
        self._form_handlers = ()
        # Lock-free immutable snapshot read on UI thread inside WM_HOTKEY.
        self._dispatch_state = (None, True)

    @property
    def path(self):
        return Path(self.data_dir) / "hotkey.json"

    @property
    def hwnd(self):
        return self._hwnd

    def _read_config(self):
        try:
            _check_regular_not_reparse(self.path)
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            parsed = _valid_stored_config(raw)
            if parsed is not None:
                return parsed
        except (FileNotFoundError, ValueError, RecursionError, UnicodeDecodeError, Failure, OSError):
            pass
        return DEFAULTS.copy()

    def _write_config(self, config):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            _check_regular_not_reparse(self.path)
        except FileNotFoundError:
            pass
        fd, temp = tempfile.mkstemp(dir=self.path.parent, suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as stream:
                json.dump(config, stream, ensure_ascii=False)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temp, self.path)
        finally:
            Path(temp).unlink(missing_ok=True)

    def _ensure_loaded(self):
        if self._loaded:
            return
        self._config = self._read_config()
        self._loaded = True
        if not self._config["enabled"]:
            self._status = "disabled"
            self._error = None
        elif self._platform != "win32":
            self._status = "error"
            self._error = "仅 Windows 支持全局快捷键"
        elif self._hwnd is None:
            self._status = "error"
            self._error = "全局快捷键尚未就绪"

    def _snapshot(self, status=None, error=...):
        return dict(
            enabled=self._config["enabled"],
            accelerator=self._config["accelerator"],
            focus_search=self._config["focus_search"],
            registered=self._registered,
            status=self._status if status is None else status,
            error=self._error if error is ... else error,
            default_accelerator=DEFAULT_ACCELERATOR,
        )

    def _on_wm_hotkey(self, wparam):
        active_id, focus_search = self._dispatch_state
        if active_id is None or wparam != active_id:
            return
        callback = self._on_trigger
        if callable(callback):
            callback(focus_search)

    def _run_on_ui(self, fn):
        form = self._form
        if form is None:
            return fn()
        result = [None]
        error = [None]

        def runner():
            try:
                result[0] = fn()
            except Exception as exc:
                error[0] = exc

        invoke_ui(form, runner)
        if error[0] is not None:
            raise error[0]
        return result[0]

    def _register_initial_on_ui(self, hwnd):
        if not self._config["enabled"]:
            self._active_id = None
            self._active_parsed = None
            self._registered = False
            self._status = "disabled"
            self._error = None
            self._dispatch_state = (None, self._config["focus_search"])
            return

        parsed = parse_accelerator(self._config["accelerator"])
        hotkey_id = HOTKEY_IDS[0]
        ok, err_code = self._backend.register(hwnd, hotkey_id, parsed.modifiers, parsed.vk)
        if ok:
            self._active_id = hotkey_id
            self._active_parsed = parsed
            self._registered = True
            self._status = "active"
            self._error = None
            self._dispatch_state = (hotkey_id, self._config["focus_search"])
        else:
            self._active_id = None
            self._active_parsed = None
            self._registered = False
            self._dispatch_state = (None, self._config["focus_search"])
            if err_code == ERROR_HOTKEY_ALREADY_REGISTERED:
                self._status = "conflict"
                self._error = f"快捷键 {parsed.canonical} 已被其他程序占用，请在设置中更换其他组合键"
            else:
                self._status = "error"
                self._error = f"快捷键 {parsed.canonical} 注册失败，请在设置中重试或更换组合键"

    def _detach_hwnd_on_ui(self):
        hwnd = self._hwnd
        active_id = self._active_id
        token = self._subclass_token
        self._dispatch_state = (None, False)
        self._active_id = None
        self._active_parsed = None
        self._registered = False
        self._subclass_token = None
        self._hwnd = None

        if hwnd is not None and active_id is not None:
            try:
                self._backend.unregister(hwnd, active_id)
            except Exception:
                pass
        if token is not None:
            try:
                self._backend.detach_subclass(token)
            except Exception:
                pass

    def _detach_form_events_on_ui(self, form):
        handlers = self._form_handlers
        self._form_handlers = ()
        if form is None:
            return
        for attr, handler in handlers:
            try:
                slot = getattr(form, attr)
                slot -= handler
            except Exception:
                pass

    def attach(self, form, on_trigger=None):
        """Attach WM_HOTKEY subclassing and register initial hotkey on the host Form."""
        with self._lock:
            self._ensure_loaded()
            if self._form is not None:
                self.dispose()
            self._form = form
            self._on_trigger = on_trigger
            self._disposed = False

            if self._platform != "win32":
                self._registered = False
                self._status = "disabled" if not self._config["enabled"] else "error"
                self._error = None if not self._config["enabled"] else "仅 Windows 支持全局快捷键"
                return self._snapshot()

            def on_handle_destroyed(sender, args):
                self._detach_hwnd_on_ui()

            def on_handle_created(sender, args):
                if self._disposed or self._form is None:
                    return
                new_hwnd = _extract_hwnd(self._form)
                if not new_hwnd:
                    return
                try:
                    self._subclass_token = self._backend.attach_subclass(new_hwnd, self._on_wm_hotkey)
                    self._hwnd = new_hwnd
                    self._register_initial_on_ui(new_hwnd)
                except Exception:
                    self._hwnd = None
                    self._registered = False
                    self._status = "error"
                    self._error = "全局快捷键挂载失败"

            def on_form_closed(sender, args):
                self._disposed = True
                self._detach_hwnd_on_ui()
                self._detach_form_events_on_ui(self._form)
                self._form = None
                self._on_trigger = None

            def setup():
                hwnd = _extract_hwnd(form)
                if not hwnd:
                    self._hwnd = None
                    self._registered = False
                    self._status = "disabled" if not self._config["enabled"] else "error"
                    self._error = None if not self._config["enabled"] else "主窗口句柄不可用"
                    return
                self._subclass_token = self._backend.attach_subclass(hwnd, self._on_wm_hotkey)
                self._hwnd = hwnd
                installed = []
                for attr, handler in (
                    ("HandleDestroyed", on_handle_destroyed),
                    ("HandleCreated", on_handle_created),
                    ("FormClosed", on_form_closed),
                ):
                    if hasattr(form, attr):
                        try:
                            slot = getattr(form, attr)
                            slot += handler
                            installed.append((attr, handler))
                        except Exception:
                            pass
                self._form_handlers = tuple(installed)
                self._register_initial_on_ui(hwnd)

            self._run_on_ui(setup)
            return self._snapshot()

    def get(self):
        with self._lock:
            self._ensure_loaded()
            return self._snapshot()

    def set(self, payload):
        if type(payload) is not dict or not payload:
            raise Failure("INVALID_ARGUMENT", "快捷键参数无效")
        if not set(payload.keys()).issubset(ALLOWED_PAYLOAD_KEYS):
            raise Failure("INVALID_ARGUMENT", "快捷键参数包含不支持的字段")

        if "enabled" in payload and type(payload["enabled"]) is not bool:
            raise Failure("INVALID_ARGUMENT", "启用状态参数必须为布尔值")
        if "focus_search" in payload and type(payload["focus_search"]) is not bool:
            raise Failure("INVALID_ARGUMENT", "聚焦搜索框参数必须为布尔值")

        parsed_override = None
        if "accelerator" in payload:
            parsed_override = parse_accelerator(payload["accelerator"])

        with self._lock:
            self._ensure_loaded()
            old_config = self._config.copy()
            old_id = self._active_id
            old_parsed = self._active_parsed
            old_registered = self._registered

            new_enabled = payload.get("enabled", old_config["enabled"])
            new_focus = payload.get("focus_search", old_config["focus_search"])
            new_parsed = (
                parsed_override
                if parsed_override is not None
                else parse_accelerator(old_config["accelerator"])
            )
            new_config = dict(
                enabled=new_enabled,
                accelerator=new_parsed.canonical,
                focus_search=new_focus,
            )

            # Case 1: Disabling hotkey
            if not new_enabled:
                self._write_config(new_config)
                if old_id is not None and self._hwnd is not None:
                    self._dispatch_state = (None, new_focus)
                    hwnd = self._hwnd
                    self._run_on_ui(lambda: self._backend.unregister(hwnd, old_id))
                self._config = new_config
                self._active_id = None
                self._active_parsed = None
                self._registered = False
                self._status = "disabled"
                self._error = None
                self._dispatch_state = (None, new_focus)
                return self._snapshot()

            # Case 2: Enabling with the exact hotkey already registered -> no re-register needed
            if old_registered and old_parsed == new_parsed and old_id is not None:
                self._write_config(new_config)
                self._config = new_config
                self._status = "active"
                self._error = None
                self._dispatch_state = (old_id, new_focus)
                return self._snapshot()

            # Case 3: Platform or window not ready
            if self._platform != "win32":
                return self._snapshot(status="error", error="仅 Windows 支持全局快捷键")
            if self._hwnd is None:
                return self._snapshot(status="error", error="全局快捷键尚未就绪")

            # Case 4: Atomic registration on alternate ID so old hotkey stays active if new one conflicts
            candidate_id = HOTKEY_IDS[1] if old_id == HOTKEY_IDS[0] else HOTKEY_IDS[0]
            hwnd = self._hwnd
            ok, err_code = self._run_on_ui(
                lambda: self._backend.register(hwnd, candidate_id, new_parsed.modifiers, new_parsed.vk)
            )
            if not ok:
                is_conflict = err_code == ERROR_HOTKEY_ALREADY_REGISTERED
                status = "conflict" if is_conflict else "error"
                if is_conflict:
                    if old_registered:
                        msg = (
                            f"快捷键 {new_parsed.canonical} 已被其他程序占用，"
                            f"已保留原快捷键 {old_config['accelerator']}"
                        )
                    else:
                        msg = f"快捷键 {new_parsed.canonical} 已被其他程序占用，请更换其他组合键"
                else:
                    if old_registered:
                        msg = (
                            f"快捷键 {new_parsed.canonical} 注册失败，"
                            f"已保留原快捷键 {old_config['accelerator']}"
                        )
                    else:
                        msg = f"快捷键 {new_parsed.canonical} 注册失败，请重试或更换组合键"
                return self._snapshot(status=status, error=msg)

            # New hotkey registered: persist atomically; rollback new registration if disk write fails.
            try:
                self._write_config(new_config)
            except Exception:
                try:
                    self._run_on_ui(lambda: self._backend.unregister(hwnd, candidate_id))
                except Exception:
                    pass
                raise

            self._dispatch_state = (candidate_id, new_focus)
            if old_id is not None:
                try:
                    self._run_on_ui(lambda: self._backend.unregister(hwnd, old_id))
                except Exception:
                    pass
            self._config = new_config
            self._active_id = candidate_id
            self._active_parsed = new_parsed
            self._registered = True
            self._status = "active"
            self._error = None
            return self._snapshot()

    def reload_from_disk(self):
        """Reload hotkey.json into memory and re-apply native registration without aborting imports.

        Returns (snapshot, warning_message_or_none).
        """
        with self._lock:
            old_id = self._active_id
            old_parsed = self._active_parsed
            old_registered = self._registered

            new_config = self._read_config()
            self._loaded = True
            new_enabled = new_config["enabled"]
            new_focus = new_config["focus_search"]
            new_parsed = parse_accelerator(new_config["accelerator"])

            if not new_enabled:
                if old_id is not None and self._hwnd is not None:
                    self._dispatch_state = (None, new_focus)
                    hwnd = self._hwnd
                    try:
                        self._run_on_ui(lambda: self._backend.unregister(hwnd, old_id))
                    except Exception:
                        pass
                self._config = new_config
                self._active_id = None
                self._active_parsed = None
                self._registered = False
                self._status = "disabled"
                self._error = None
                self._dispatch_state = (None, new_focus)
                return self._snapshot(), None

            if self._platform != "win32":
                self._config = new_config
                self._active_id = None
                self._active_parsed = None
                self._registered = False
                self._status = "error"
                self._error = "仅 Windows 支持全局快捷键"
                self._dispatch_state = (None, new_focus)
                return self._snapshot(), "当前平台不支持全局快捷键，已仅保存配置"

            if self._hwnd is None:
                self._config = new_config
                self._active_id = None
                self._active_parsed = None
                self._registered = False
                self._status = "error"
                self._error = "全局快捷键尚未就绪"
                self._dispatch_state = (None, new_focus)
                return self._snapshot(), None

            if old_registered and old_parsed == new_parsed and old_id is not None:
                self._config = new_config
                self._status = "active"
                self._error = None
                self._dispatch_state = (old_id, new_focus)
                return self._snapshot(), None

            candidate_id = HOTKEY_IDS[1] if old_id == HOTKEY_IDS[0] else HOTKEY_IDS[0]
            hwnd = self._hwnd
            ok, err_code = self._run_on_ui(
                lambda: self._backend.register(hwnd, candidate_id, new_parsed.modifiers, new_parsed.vk)
            )
            if ok:
                self._dispatch_state = (candidate_id, new_focus)
                if old_id is not None:
                    try:
                        self._run_on_ui(lambda: self._backend.unregister(hwnd, old_id))
                    except Exception:
                        pass
                self._config = new_config
                self._active_id = candidate_id
                self._active_parsed = new_parsed
                self._registered = True
                self._status = "active"
                self._error = None
                return self._snapshot(), None

            # Registration failed (e.g., occupied by another app): keep imported config on disk & memory,
            # clear stale registration, and surface a non-fatal warning.
            self._dispatch_state = (None, new_focus)
            if old_id is not None:
                try:
                    self._run_on_ui(lambda: self._backend.unregister(hwnd, old_id))
                except Exception:
                    pass
            self._config = new_config
            self._active_id = None
            self._active_parsed = None
            self._registered = False
            if err_code == ERROR_HOTKEY_ALREADY_REGISTERED:
                self._status = "conflict"
                msg = f"快捷键 {new_parsed.canonical} 已被其他程序占用，请在设置中更换其他组合键"
            else:
                self._status = "error"
                msg = f"快捷键 {new_parsed.canonical} 注册失败，请在设置中重试或更换组合键"
            self._error = msg
            return self._snapshot(), msg

    def is_window_active(self, hwnd=None):
        target = self._hwnd if hwnd is None else hwnd
        if not target:
            return False
        return bool(self._backend.is_window_active(target))

    def focus_restored_window(self, form, hwnd=None):
        target = self._hwnd if hwnd is None else hwnd
        if target:
            try:
                self._backend.bring_to_foreground(target)
            except Exception:
                pass
        control = find_webview_control(form)
        if control is not None:
            focus = getattr(control, "Focus", None)
            if callable(focus):
                try:
                    focus()
                except Exception:
                    pass

    def dispose(self):
        with self._lock:
            self._disposed = True
            form = self._form
            self._dispatch_state = (None, False)
            if form is None and self._hwnd is None and self._subclass_token is None and self._active_id is None:
                self._on_trigger = None
                return

            def cleanup():
                self._detach_hwnd_on_ui()
                self._detach_form_events_on_ui(form)

            try:
                if form is not None:
                    invoke_ui(form, cleanup)
                else:
                    cleanup()
            except Exception:
                cleanup()
            self._form = None
            self._on_trigger = None
