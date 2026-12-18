import hashlib
import json
import ntpath
import os
import re
import stat
import tempfile
import threading
import time
from pathlib import Path

TARGETS = dict(main="主星球", work="办公", tools="工具", media="影音", files="文件")
MESSAGES = dict(NOT_READY="请先加载桌面", INVALID_ARGUMENT="参数无效",
                ITEM_NOT_FOUND="项目已变更，请刷新", TARGET_NOT_FOUND="目标不存在",
                ACCESS_DENIED="访问被拒绝", IO_ERROR="桌面或归类数据读写失败",
                LAUNCH_FAILED="无法打开项目，请检查快捷方式", INTERNAL="内部错误")
SKIP = stat.FILE_ATTRIBUTE_REPARSE_POINT | stat.FILE_ATTRIBUTE_HIDDEN | stat.FILE_ATTRIBUTE_SYSTEM


class Failure(Exception):
    pass


def digest(source, path):
    raw = str(path)
    lower = raw.lower()
    if lower.startswith("\\\\?\\unc\\"):
        raw = "\\\\" + raw[8:]
    elif lower.startswith("\\\\?\\"):
        raw = raw[4:]
    name = ntpath.normcase(ntpath.normpath(raw))
    return hashlib.sha256((source + "\0" + name).encode("utf-16le", "surrogatepass")).hexdigest()


def identity(path):
    s = path.lstat()
    if s.st_file_attributes & SKIP:
        raise Failure("ITEM_NOT_FOUND")
    return s.st_dev, s.st_ino, s.st_mtime_ns, s.st_size, stat.S_ISDIR(s.st_mode)


def valid(value):
    return isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value)


class Desktop:
    def __init__(self, shell, data):
        self.shell = shell
        self.file = Path(data) / "assignments.json"
        self.index = None
        self.lock = threading.RLock()

    def _load(self):
        try:
            st = self.file.lstat()
            if st.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT or not stat.S_ISREG(st.st_mode):
                raise Failure("IO_ERROR")
            obj = json.loads(self.file.read_text(encoding="utf-8"))
            if isinstance(obj, dict) and all(valid(k) and isinstance(v, str) and v in TARGETS
                                             for k, v in obj.items()):
                return obj
        except FileNotFoundError:
            return {}
        except (ValueError, RecursionError):
            pass
        raise Failure("IO_ERROR")

    def _save(self, data):
        self.file.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=self.file.parent, mode="w", encoding="utf-8",
                                         delete_on_close=False) as tmp:
            json.dump(data, tmp)
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp.close()
            for attempt in range(4):
                try:
                    os.replace(tmp.name, self.file)
                    return
                except PermissionError:
                    if attempt == 3:
                        raise
                    time.sleep(0.02)

    def scan(self):
        with self.lock:
            mapping = self._load()
            entries, items = {}, []
            scanned, last_error = 0, None
            for source, root in self.shell.roots().items():
                try:
                    children = list(root.iterdir())
                except OSError as exc:
                    last_error = exc
                    continue
                scanned += 1
                for path in children:
                    try:
                        stamp = identity(path)
                    except (Failure, OSError):
                        continue
                    key = digest(source, path)
                    if key in entries:
                        raise Failure("IO_ERROR")
                    old = (self.index or {}).get(key)
                    if old and old[2] == stamp:
                        icon = old[3]
                    else:
                        try:
                            icon = self.shell.icon(path)
                        except Exception:
                            icon = None
                    kind = "folder" if stamp[-1] else (
                        "shortcut" if path.suffix.lower() in (".lnk", ".url") else "file")
                    entries[key] = source, path, stamp, icon
                    items.append(dict(id=key, name=path.name, source=source, kind=kind,
                                      iconUrl=icon, targetId=mapping.get(key)))
            if not scanned and last_error is not None:
                raise last_error
            self.index = entries
            items.sort(key=lambda i: (i["name"].casefold(), i["source"]))
            return dict(items=items, targets=[dict(id=k, name=v) for k, v in TARGETS.items()])

    def _resolve(self, key):
        if not valid(key):
            raise Failure("INVALID_ARGUMENT")
        if self.index is None:
            raise Failure("NOT_READY")
        if key in self.index:
            source, path, stamp, _ = self.index[key]
            try:
                if (path.parent == self.shell.roots().get(source) and digest(source, path) == key
                        and identity(path) == stamp):
                    return path
            except FileNotFoundError:
                pass
        raise Failure("ITEM_NOT_FOUND")

    def assign(self, key, target):
        with self.lock:
            self._resolve(key)
            if target is not None:
                if not isinstance(target, str):
                    raise Failure("INVALID_ARGUMENT")
                if target not in TARGETS:
                    raise Failure("TARGET_NOT_FOUND")
            result = self.scan()
            self._resolve(key)
            item = next(i for i in result["items"] if i["id"] == key)
            if item["targetId"] != target:
                data = self._load()
                if target is None:
                    data.pop(key, None)
                else:
                    data[key] = target
                self._save(data)
                item["targetId"] = target
            return result

    def launch(self, key):
        with self.lock:
            path = self._resolve(key)
            try:
                self.shell.check(path)
                self.shell.open(self._resolve(key))
            except PermissionError:
                raise
            except (OSError, ValueError):
                raise Failure("LAUNCH_FAILED") from None

