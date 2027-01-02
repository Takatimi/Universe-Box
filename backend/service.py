import collections
import hashlib
import json
import math
import ntpath
import os
import re
import stat
import tempfile
import threading
import time
import uuid
from dataclasses import dataclass
from pathlib import Path

from .scan_index import Record, ScanIndex, binding, match_ids, validate_bindings

TARGETS = dict(main="主星球", work="办公", tools="工具", media="影音", files="文件")
DEFAULT_TARGETS = (
    dict(id="main", name="主星球", role="main", parentId=None, order=0, pinned=False),
    dict(id="work", name="办公", role="satellite", parentId="main", order=0, pinned=False),
    dict(id="tools", name="工具", role="satellite", parentId="main", order=1, pinned=False),
    dict(id="media", name="影音", role="satellite", parentId="main", order=2, pinned=False),
    dict(id="files", name="文件", role="satellite", parentId="main", order=3, pinned=False),
)
MAX_TARGETS = 64
SCHEMA_VERSION = 2
TARGET_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
THEME_RE = re.compile(r"^[A-Za-z0-9_-]{1,32}$")
NONCE_RE = re.compile(r"^[A-Za-z0-9_-]{8,128}$")
CATEGORIES = frozenset({"app", "file", "folder", "other"})
DROP_TTL_SECONDS = 3.0
MAX_PENDING_DROPS = 8
MAX_CONSUMED_NONCES = 1024
MAX_ICON_CACHE_ENTRIES = 256
MAX_ICON_CACHE_BYTES = 4 * 1024 * 1024
PATCH_KEYS = frozenset({"name", "parentId", "order", "orbitIndex", "orbitRadius", "orbitSpeed", "planetTheme"})

MESSAGES = dict(
    NOT_READY="请先加载桌面",
    INVALID_ARGUMENT="参数无效",
    ITEM_NOT_FOUND="项目已变更，请刷新",
    TARGET_NOT_FOUND="目标不存在",
    ACCESS_DENIED="访问被拒绝",
    IO_ERROR="桌面或归类数据读写失败",
    LAUNCH_FAILED="无法打开项目，请检查快捷方式",
    INTERNAL="内部错误",
    TARGET_LIMIT_EXCEEDED="星球数量已达上限",
    TARGET_PROTECTED="至少需要保留一个主星球",
    DUPLICATE_ITEM="所选项目已存在",
    UNSUPPORTED_FILE="所选项目不受支持",
    UNSUPPORTED="当前条目不支持此操作",
    NOT_FOUND="目标文件或路径不存在",
    BUSY="正在执行场景启动，请稍候",
    INVALID_BACKUP="备份文件格式无效或版本不兼容",
    BACKUP_TOO_LARGE="备份文件超过大小限制（最大 4 MB）",
)
SKIP = stat.FILE_ATTRIBUTE_REPARSE_POINT | stat.FILE_ATTRIBUTE_HIDDEN | stat.FILE_ATTRIBUTE_SYSTEM


class Failure(Exception):
    def __init__(self, code, message=None):
        super().__init__(code)
        self.code = code
        self.message = message


def _norm_path_key(path):
    raw = str(path)
    lower = raw.lower()
    if lower.startswith("\\\\?\\unc\\"):
        raw = "\\\\" + raw[8:]
    elif lower.startswith("\\\\?\\"):
        raw = raw[4:]
    return ntpath.normcase(ntpath.normpath(raw))


def digest(source, path):
    name = _norm_path_key(path)
    return hashlib.sha256((source + "\0" + name).encode("utf-16le", "surrogatepass")).hexdigest()


def _sanitize_ext(suffix):
    if not isinstance(suffix, str):
        return None
    ext = suffix.lower()
    if not (2 <= len(ext) <= 32) or not ext.startswith("."):
        return None
    if any(ch in "\\/:" or ord(ch) < 32 or ord(ch) == 127 for ch in ext):
        return None
    return ext


def _try_local_target_path(raw):
    try:
        return _normalize_external_path(raw)
    except ValueError:
        return None


def _dependency(path, probes, stamps):
    # One stat per distinct local dependency per read, even for shared shortcut targets.
    if path not in probes:
        try:
            probes[path] = path.lstat()
        except OSError:
            probes[path] = None
    info = probes[path]
    if info is None:
        stamps.append(0)
    else:
        stamps.extend((1, info.st_dev, info.st_ino, info.st_mtime_ns, info.st_size,
                       info.st_file_attributes))
    return info


def _evaluate_lnk_meta(lnk_info, probe):
    """Compute (category, target_ext, missing) from 1-hop .lnk inspection without network I/O."""
    raw_target, is_dir_attr, is_uwp, valid_lnk = lnk_info[:4]
    if len(lnk_info) == 5 and lnk_info[4]:
        icon = _try_local_target_path(ntpath.expandvars(lnk_info[4]))
        if icon:
            probe(icon)
    if not valid_lnk:
        return "file", None, True
    if is_uwp:
        return "other", None, False
    target_path = _try_local_target_path(raw_target)
    if target_path is None:
        # UNC, relative, or malformed target: never stat/exists; classify safely as file/null/missing.
        return "file", None, True

    target_exists = False
    target_is_dir = False
    try:
        st = probe(target_path)
        if st is None:
            pass
        elif not (st.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT):
            if stat.S_ISDIR(st.st_mode):
                probe(target_path / "desktop.ini")
                target_exists = True
                target_is_dir = True
            elif stat.S_ISREG(st.st_mode):
                target_exists = True
                target_is_dir = False
        else:
            # Local reparse point (e.g. Windows App Execution Alias): safe local check.
            if target_path.exists():
                target_exists = True
                target_is_dir = target_path.is_dir()
    except OSError:
        target_exists = False

    if target_exists:
        if target_is_dir:
            return "folder", None, False
        ext = _sanitize_ext(target_path.suffix)
        if ext == ".exe":
            return "app", ".exe", False
        return "file", ext, False

    if is_dir_attr:
        return "folder", None, True
    ext = _sanitize_ext(target_path.suffix)
    if ext == ".exe":
        return "app", ".exe", True
    return "file", ext, True


def _fallback_category_and_ext(name, kind):
    if kind == "folder":
        return "folder", None
    ext = _sanitize_ext(Path(name).suffix)
    if ext == ".exe":
        return "app", ".exe"
    if kind == "shortcut" and ext == ".lnk":
        return "file", None
    return "file", ext


def _valid_nonce(value):
    return isinstance(value, str) and bool(NONCE_RE.fullmatch(value))


@dataclass(frozen=True)
class DropBatch:
    paths: tuple
    target_id: object
    created_at: float
    poisoned: bool = False
    direct: bool = False


class PendingDropStore:
    """Fail-closed nonce+targetId binding store for single-event atomic ub-external-drop."""

    def __init__(
        self,
        ttl=DROP_TTL_SECONDS,
        maxlen=MAX_PENDING_DROPS,
        max_consumed=MAX_CONSUMED_NONCES,
        clock=time.monotonic,
    ):
        self._ttl = float(ttl)
        self._maxlen = int(maxlen)
        self._max_consumed = int(max_consumed)
        self._clock = clock
        self._lock = threading.Lock()
        self._pending_arm = None
        self._batches = collections.OrderedDict()
        self._consumed_nonces = collections.OrderedDict()

    def _retire_nonce(self, nonce, now):
        if not _valid_nonce(nonce):
            return
        if nonce in self._consumed_nonces:
            self._consumed_nonces.move_to_end(nonce)
            self._consumed_nonces[nonce] = now
            return
        while len(self._consumed_nonces) >= self._max_consumed:
            self._consumed_nonces.popitem(last=False)
        self._consumed_nonces[nonce] = now

    def _prune(self, now):
        expired = [k for k, b in self._batches.items() if (now - b.created_at) > self._ttl]
        for k in expired:
            del self._batches[k]
            self._retire_nonce(k, now)

    def _store_batch(self, nonce, batch, now):
        while len(self._batches) >= self._maxlen:
            evicted_nonce, _ = self._batches.popitem(last=False)
            self._retire_nonce(evicted_nonce, now)
        self._batches[nonce] = batch

    def arm(self, nonce, target_id):
        """Legacy 2-message drop arming is retired; always reject without mutating state."""
        return False

    def bind_files(self, paths):
        """Legacy 'FilesDropped' binding is retired; always reject without mutating state."""
        return False

    def bind_direct(self, nonce, target_id, paths):
        """Atomically bind (nonce, target_id, paths) from a single WebMessageReceived event."""
        if not _valid_nonce(nonce) or (target_id is not None and not isinstance(target_id, str)):
            return False
        now = self._clock()
        cleaned = tuple(p for p in (paths or ()) if isinstance(p, str) and p)
        with self._lock:
            self._prune(now)
            if nonce in self._consumed_nonces or nonce in self._batches:
                return False
            self._store_batch(nonce, DropBatch(cleaned, target_id, now, poisoned=False, direct=True), now)
            return True

    def consume(self, nonce, target_id):
        if not _valid_nonce(nonce) or (target_id is not None and not isinstance(target_id, str)):
            return None
        now = self._clock()
        with self._lock:
            self._prune(now)
            batch = self._batches.pop(nonce, None)
            if batch is None:
                self._retire_nonce(nonce, now)
                return None
            self._retire_nonce(nonce, now)
            if not batch.direct or batch.poisoned:
                return None
            if (now - batch.created_at) > self._ttl:
                return None
            if batch.target_id != target_id:
                return None
            if not batch.paths:
                return None
            return batch.paths


def identity(path):
    s = path.lstat()
    if s.st_file_attributes & SKIP:
        raise Failure("ITEM_NOT_FOUND")
    return (s.st_dev, s.st_ino, getattr(s, "st_birthtime_ns", s.st_ctime_ns),
            s.st_mtime_ns, s.st_size, s.st_file_attributes, stat.S_ISDIR(s.st_mode))


def external_identity(path):
    s = path.lstat()
    if s.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise Failure("ITEM_NOT_FOUND")
    if not (stat.S_ISREG(s.st_mode) or stat.S_ISDIR(s.st_mode)):
        raise Failure("ITEM_NOT_FOUND")
    return (s.st_dev, s.st_ino, getattr(s, "st_birthtime_ns", s.st_ctime_ns),
            s.st_mtime_ns, s.st_size, s.st_file_attributes, stat.S_ISDIR(s.st_mode))


def valid(value):
    return isinstance(value, str) and bool(re.fullmatch("[0-9a-f]{64}", value))


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _is_finite_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _validate_name(name):
    if not isinstance(name, str):
        raise Failure("INVALID_ARGUMENT")
    cleaned = name.strip()
    if not (1 <= len(cleaned) <= 24) or any(ord(ch) < 32 or ord(ch) == 127 for ch in cleaned):
        raise Failure("INVALID_ARGUMENT")
    return cleaned


def _validate_target_optional(field, value):
    if value is None:
        return None
    if field == "orbitIndex":
        if not _is_int(value) or not (0 <= value <= 15):
            raise Failure("INVALID_ARGUMENT")
        return value
    if field == "orbitRadius":
        if not _is_finite_number(value) or not (0.5 <= float(value) <= 2.0):
            raise Failure("INVALID_ARGUMENT")
        return float(value)
    if field == "orbitSpeed":
        if not _is_finite_number(value) or not (0.25 <= float(value) <= 4.0):
            raise Failure("INVALID_ARGUMENT")
        return float(value)
    if field == "planetTheme":
        if not isinstance(value, str) or not THEME_RE.fullmatch(value):
            raise Failure("INVALID_ARGUMENT")
        return value
    raise Failure("INVALID_ARGUMENT")


def _check_no_cycle(targets_by_id, target_id, new_parent_id):
    if new_parent_id == target_id:
        raise Failure("INVALID_ARGUMENT")
    seen = {target_id}
    cur = new_parent_id
    while cur is not None:
        if cur in seen:
            raise Failure("INVALID_ARGUMENT")
        seen.add(cur)
        parent_obj = targets_by_id.get(cur)
        if parent_obj is None:
            raise Failure("TARGET_NOT_FOUND")
        cur = parent_obj.get("parentId")


def _validate_tree(targets):
    if not isinstance(targets, list) or not targets or len(targets) > MAX_TARGETS:
        raise ValueError("invalid targets list")
    by_id = {}
    cleaned_targets = []
    for raw in targets:
        if not isinstance(raw, dict):
            raise ValueError("invalid target")
        tid = raw.get("id")
        if not isinstance(tid, str) or not TARGET_ID_RE.fullmatch(tid) or tid in by_id:
            raise ValueError("invalid target id")
        try:
            name = _validate_name(raw.get("name"))
        except Failure:
            raise ValueError("invalid target name") from None
        role = raw.get("role")
        if role not in ("main", "satellite"):
            raise ValueError("invalid target role")
        parent_id = raw.get("parentId")
        if parent_id is not None and not isinstance(parent_id, str):
            raise ValueError("invalid parentId")
        order = raw.get("order", 0)
        if not _is_int(order) or order < 0:
            raise ValueError("invalid order")
        pinned = raw.get("pinned", False)
        if not isinstance(pinned, bool):
            raise ValueError("invalid pinned")
        entry = dict(id=tid, name=name, role=role, parentId=parent_id, order=order, pinned=pinned)
        for opt in ("orbitIndex", "orbitRadius", "orbitSpeed", "planetTheme"):
            if opt in raw and raw[opt] is not None:
                try:
                    entry[opt] = _validate_target_optional(opt, raw[opt])
                except Failure:
                    raise ValueError(f"invalid target {opt}") from None
        by_id[tid] = entry
        cleaned_targets.append(entry)

    main_count = 0
    for t in cleaned_targets:
        if t["role"] == "main":
            if t["parentId"] is not None:
                raise ValueError("main target must have null parentId")
            main_count += 1
        else:
            pid = t["parentId"]
            if not pid or pid not in by_id or by_id[pid]["role"] != "main":
                raise ValueError("satellite must reference existing main target")
            try:
                _check_no_cycle(by_id, t["id"], pid)
            except Failure:
                raise ValueError("target cycle detected") from None
    if main_count < 1:
        raise ValueError("at least one main target required")
    return cleaned_targets


def _normalize_external_path(raw):
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("empty path")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in raw):
        raise ValueError("control chars")
    lower = raw.lower()
    if lower.startswith("\\\\?\\unc\\") or raw.startswith("\\\\") and not lower.startswith("\\\\?\\"):
        raise ValueError("UNC path rejected")
    if lower.startswith("\\\\?\\"):
        raw = raw[4:]
    if raw.startswith("\\\\"):
        raise ValueError("UNC path rejected")
    norm = ntpath.normpath(raw)
    path = Path(norm)
    if not path.is_absolute() or len(path.drive) != 2 or not path.drive[0].isalpha() or path.drive[1] != ":":
        raise ValueError("not local drive path")
    return path


def _default_state():
    return dict(
        schemaVersion=SCHEMA_VERSION,
        targets=[dict(t) for t in DEFAULT_TARGETS],
        assignments={},
        pinnedItems={},
        nextPinOrder=0,
        externalItems={},
    )


def _check_regular_not_reparse(path):
    st = path.lstat()
    if st.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT or not stat.S_ISREG(st.st_mode):
        raise Failure("IO_ERROR")


class IconCache:
    """Bounded LRU cache for item icon data URLs keyed by (item_id, stamp)."""

    def __init__(self, max_entries=MAX_ICON_CACHE_ENTRIES, max_bytes=MAX_ICON_CACHE_BYTES):
        self.max_entries = max(1, int(max_entries))
        self.max_bytes = max(1, int(max_bytes))
        self._entries = collections.OrderedDict()
        self._total_bytes = 0

    @staticmethod
    def _size_of(value):
        return len(value) if isinstance(value, str) else 0

    def __len__(self):
        return len(self._entries)

    @property
    def total_bytes(self):
        return self._total_bytes

    def get(self, key, stamp):
        hit = self._entries.get(key)
        if hit is None:
            return False, None
        cached_stamp, icon = hit
        if cached_stamp != stamp:
            self._remove(key)
            return False, None
        self._entries.move_to_end(key)
        return True, icon

    def _remove(self, key):
        removed = self._entries.pop(key, None)
        if removed is not None:
            self._total_bytes -= self._size_of(removed[1])

    def put(self, key, stamp, icon):
        size = self._size_of(icon)
        self._remove(key)
        if size > self.max_bytes:
            return
        while self._entries and (
            len(self._entries) >= self.max_entries
            or self._total_bytes + size > self.max_bytes
        ):
            _, (_, evicted_icon) = self._entries.popitem(last=False)
            self._total_bytes -= self._size_of(evicted_icon)
        self._entries[key] = (stamp, icon)
        self._total_bytes += size

    def prune(self, active_keys):
        stale = [k for k in self._entries if k not in active_keys]
        for k in stale:
            self._remove(k)


class Desktop:
    def __init__(
        self,
        shell,
        data,
        picker=None,
        drop_store=None,
        icon_cache_entries=MAX_ICON_CACHE_ENTRIES,
        icon_cache_bytes=MAX_ICON_CACHE_BYTES,
    ):
        self.shell = shell
        self.data_dir = Path(data)
        self.file = self.data_dir / "workspace.json"
        self.legacy_file = self.data_dir / "assignments.json"
        self.picker = picker
        self.drop_store = drop_store
        self.index = None
        self.cache = ScanIndex(self.data_dir)
        self._icon_cache = IconCache(max_entries=icon_cache_entries, max_bytes=icon_cache_bytes)
        self._auto_rules = None
        self._has_baseline = False
        self._known_desktop_ids = set()
        self._seen_sources = set()
        self._manual_history_ids = set()
        self.lock = threading.RLock()

    def _validate_state(self, obj):
        if not isinstance(obj, dict) or not _is_int(obj.get("schemaVersion")) or obj.get("schemaVersion") != SCHEMA_VERSION:
            raise ValueError("invalid schema")
        targets = _validate_tree(obj.get("targets"))
        target_ids = {t["id"] for t in targets}

        raw_assignments = obj.get("assignments", {})
        if not isinstance(raw_assignments, dict):
            raise ValueError("invalid assignments")
        assignments = {}
        for k, v in raw_assignments.items():
            if not valid(k) or not isinstance(v, str) or v not in target_ids:
                raise ValueError("invalid assignment entry")
            assignments[k] = v

        raw_pinned = obj.get("pinnedItems", {})
        if not isinstance(raw_pinned, dict):
            raise ValueError("invalid pinnedItems")
        pinned_items = {}
        max_pin = -1
        for k, v in raw_pinned.items():
            if not valid(k) or not _is_int(v) or v < 0:
                raise ValueError("invalid pinnedItem entry")
            pinned_items[k] = v
            if v > max_pin:
                max_pin = v

        next_pin = obj.get("nextPinOrder", max_pin + 1)
        if not _is_int(next_pin) or next_pin < max_pin + 1:
            next_pin = max_pin + 1

        raw_ext = obj.get("externalItems", {})
        if not isinstance(raw_ext, dict):
            raise ValueError("invalid externalItems")
        external_items = {}
        for k, meta in raw_ext.items():
            if not valid(k) or not isinstance(meta, dict):
                raise ValueError("invalid external item")
            epath = _normalize_external_path(meta.get("path"))
            ename = meta.get("name")
            ekind = meta.get("kind")
            if not isinstance(ename, str) or not ename or ekind not in ("file", "folder", "shortcut"):
                raise ValueError("invalid external item meta")
            entry = dict(path=str(epath), name=ename, kind=ekind)
            if "category" in meta and meta["category"] is not None:
                if meta["category"] not in CATEGORIES:
                    raise ValueError("invalid external item category")
                entry["category"] = meta["category"]
            if "targetExt" in meta:
                tex = meta["targetExt"]
                if tex is not None and _sanitize_ext(tex) != tex:
                    raise ValueError("invalid external item targetExt")
                entry["targetExt"] = tex
            external_items[k] = entry

        return dict(
            schemaVersion=SCHEMA_VERSION,
            targets=targets,
            assignments=assignments,
            pinnedItems=pinned_items,
            nextPinOrder=next_pin,
            externalItems=external_items,
            desktopBindings=validate_bindings(obj.get("desktopBindings", {})),
        )

    def _load_legacy_assignments(self):
        _check_regular_not_reparse(self.legacy_file)
        try:
            obj = json.loads(self.legacy_file.read_text(encoding="utf-8"))
        except (ValueError, RecursionError):
            raise Failure("IO_ERROR") from None
        if not isinstance(obj, dict) or not all(
            valid(k) and isinstance(v, str) and v in TARGETS for k, v in obj.items()
        ):
            raise Failure("IO_ERROR")
        return dict(obj)

    def _load(self):
        try:
            _check_regular_not_reparse(self.file)
            obj = json.loads(self.file.read_text(encoding="utf-8"))
            return self._validate_state(obj)
        except FileNotFoundError:
            pass
        except (Failure, ValueError, RecursionError):
            raise Failure("IO_ERROR") from None

        try:
            legacy_assignments = self._load_legacy_assignments()
        except FileNotFoundError:
            return _default_state()

        state = _default_state()
        state["assignments"] = legacy_assignments
        self._save(state)
        return state

    def _bindings(self, data, entries, *, complete=False):
        protected = (data["assignments"].keys() | data["pinnedItems"].keys()) - data["externalItems"].keys()
        rows = {k: v for k, v in data.get("desktopBindings", {}).items() if k in protected}
        for key in protected & entries.keys():
            source, _, stamp, path_id = entries[key]
            rows[key] = binding(source, path_id, stamp)
        if complete:
            for key in protected - rows.keys():
                rows[key] = None
        return rows

    def _save(self, data, entries=None, *, complete=False):
        data["desktopBindings"] = self._bindings(
            data, (self.index or {}) if entries is None else entries, complete=complete
        )
        self.file.parent.mkdir(parents=True, exist_ok=True)
        try:
            _check_regular_not_reparse(self.file)
        except FileNotFoundError:
            pass
        fd, tmp_name = tempfile.mkstemp(dir=self.file.parent, prefix=".workspace-", suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as tmp:
                json.dump(data, tmp, ensure_ascii=False)
                tmp.flush()
                os.fsync(tmp.fileno())
            for attempt in range(4):
                try:
                    os.replace(tmp_name, self.file)
                    tmp_name = None
                    return
                except PermissionError:
                    if attempt == 3:
                        raise
                    time.sleep(0.02)
        finally:
            if tmp_name is not None:
                try:
                    os.unlink(tmp_name)
                except OSError:
                    pass

    def _sort_targets(self, targets):
        mains = sorted(
            (t for t in targets if t["role"] == "main"),
            key=lambda t: (not t["pinned"], t["order"], t["id"]),
        )
        ordered = []
        for main in mains:
            ordered.append(dict(main))
            sats = sorted(
                (t for t in targets if t["parentId"] == main["id"]),
                key=lambda t: (not t["pinned"], t["order"], t["id"]),
            )
            ordered.extend(dict(s) for s in sats)
        return ordered

    def _require_ready(self):
        if self.index is None:
            raise Failure("NOT_READY")

    def _inspect_lnk(self, path):
        fn = getattr(self.shell, "inspect_lnk", None)
        if not callable(fn):
            return None, False, False, False
        res = fn(path)
        if (
            isinstance(res, tuple)
            and len(res) in (4, 5)
            and (len(res) == 4 or res[4] is None or isinstance(res[4], str))
            and (res[0] is None or isinstance(res[0], str))
            and isinstance(res[1], bool)
            and isinstance(res[2], bool)
            and isinstance(res[3], bool)
        ):
            return res
        return None, False, False, False

    def _classify_path(self, path, is_dir, probe):
        if is_dir:
            return "folder", "folder", None, False, None
        suffix_lower = path.suffix.lower()
        if suffix_lower == ".url":
            return "shortcut", "file", ".url", False, None
        if suffix_lower == ".lnk":
            lnk_info = self._inspect_lnk(path)
            category, target_ext, lnk_missing = _evaluate_lnk_meta(lnk_info, probe)
            return "shortcut", category, target_ext, lnk_missing, lnk_info
        ext = _sanitize_ext(path.suffix)
        category = "app" if ext == ".exe" else "file"
        return "file", category, ext, False, None

    def invalidate_membership(self, event):
        with self.lock:
            self.cache.invalidate(event)

    def _describe(self, cached, source, path_id, path, stamp, probes, *, key=None):
        cache_key = path_id if key is None else key
        dependencies = []

        def probe(local):
            return _dependency(local, probes, dependencies)

        if stamp[-1]:
            probe(path / "desktop.ini")
        retry = False
        if (cached and not cached.retry and cached.source == source and cached.path_id == path_id
                and cached.name == path.name and cached.stamp == stamp):
            link = cached.link
            classification = cached.classification
            if link:
                classification = ("shortcut", *_evaluate_lnk_meta(link, probe))
            if tuple(dependencies) == cached.dependencies and classification == cached.classification:
                token = (stamp, cached.dependencies)
                hit, _ = self._icon_cache.get(cache_key, token)
                if not hit:
                    self._icon_cache.put(cache_key, token, cached.icon)
                return cached, *classification
        else:
            try:
                kind, category, ext, missing, link = self._classify_path(path, stamp[-1], probe)
            except Exception:
                if stamp[-1] or path.suffix.lower() != ".lnk":
                    raise
                kind, category, ext, missing, link = "shortcut", "file", None, True, None
                retry = True
            classification = kind, category, ext, missing
        dep_tuple = tuple(dependencies)
        token = (stamp, dep_tuple)
        hit, icon = (False, None) if (retry or (cached and cached.retry)) else self._icon_cache.get(cache_key, token)
        if not hit:
            try:
                icon = self.shell.icon(path)
            except Exception:
                icon, retry = None, True
            else:
                self._icon_cache.put(cache_key, token, icon)
        record = Record(source, path_id, path.name, stamp, icon, link, classification,
                        dep_tuple, retry)
        return record, *classification

    def _evaluate_auto_apply_new(self, candidates, valid_target_ids):
        if not candidates:
            return {}
        manager = self._auto_rules
        if manager is None:
            if not (self.data_dir / "auto_rules.json").exists():
                return {}
            from .auto_rules import AutoRulesManager
            from .item_meta import ItemMetaManager

            manager = AutoRulesManager(self, item_meta=ItemMetaManager(self.data_dir))
        return manager.evaluate_auto_apply_candidates(candidates, valid_target_ids)

    def scan(self, *, prepared=None, skip_auto_apply=False):
        with self.lock:
            state = self._load()
            assignments = state["assignments"]
            pinned_items = state["pinnedItems"]
            external_items = state["externalItems"]

            entries, items, probes = {}, [], {}
            cached = self.cache.load()
            had_prior_cache = not self.cache.dirty
            records, live, paths = {}, {}, {}
            roots = self.shell.roots()
            complete = set(roots) >= {"user", "public"}
            scanned, last_error = 0, None
            scanned_sources = set()
            for source, root in roots.items():
                try:
                    children = self.cache.children(root)
                except OSError as exc:
                    complete = False
                    last_error = exc
                    self.cache.roots.pop(root, None)
                    records.update((k, r) for k, r in cached.items() if r.source == source)
                    continue
                scanned += 1
                scanned_sources.add(source)
                for path in children:
                    path_id = digest(source, path)
                    try:
                        stamp = identity(path)
                    except Failure:
                        continue
                    except OSError:
                        complete = False
                        self.cache.roots.pop(root, None)
                        records.update((k, r) for k, r in cached.items() if r.path_id == path_id)
                        continue
                    if path_id in live:
                        raise Failure("IO_ERROR")
                    live[path_id] = binding(source, path_id, stamp)
                    paths[path_id] = path, stamp
            if not scanned and last_error is not None:
                raise last_error

            ids = match_ids(live, cached, state.get("desktopBindings", {}),
                            assignments.keys() | pinned_items.keys())
            for path_id, (path, stamp) in paths.items():
                key = ids[path_id]
                source = live[path_id][0]
                record, kind, category, target_ext, missing = self._describe(
                    cached.get(key), source, path_id, path, stamp, probes, key=key)
                records[key] = record
                entries[key] = source, path, stamp, path_id
                item = dict(id=key, name=path.name, source=source, kind=kind,
                            category=category, targetExt=target_ext, iconUrl=record.icon,
                            targetId=assignments.get(key), pinned=key in pinned_items)
                if missing:
                    item["missing"] = True
                if key in pinned_items:
                    item["pinOrder"] = pinned_items[key]
                items.append(item)

            for key, meta in external_items.items():
                epath = Path(meta["path"])
                path_id = digest("external", epath)
                try:
                    stamp = external_identity(epath)
                except (Failure, OSError):
                    fb_cat, fb_ext = _fallback_category_and_ext(meta["name"], meta["kind"])
                    item = dict(
                        id=key,
                        name=meta["name"],
                        source="external",
                        kind=meta["kind"],
                        category=meta.get("category", fb_cat),
                        targetExt=meta["targetExt"] if "targetExt" in meta else fb_ext,
                        iconUrl=None,
                        targetId=assignments.get(key),
                        pinned=key in pinned_items,
                        missing=True,
                    )
                    if key in pinned_items:
                        item["pinOrder"] = pinned_items[key]
                    items.append(item)
                    continue

                record, kind, category, target_ext, lnk_missing = self._describe(
                    (prepared or {}).get(key, cached.get(key)), "external", path_id, epath, stamp, probes, key=key)
                records[key] = record
                icon = record.icon
                entries[key] = ("external", epath, stamp, path_id)
                item = dict(
                    id=key,
                    name=epath.name,
                    source="external",
                    kind=kind,
                    category=category,
                    targetExt=target_ext,
                    iconUrl=icon,
                    targetId=assignments.get(key),
                    pinned=key in pinned_items,
                    missing=bool(lnk_missing),
                )
                if key in pinned_items:
                    item["pinOrder"] = pinned_items[key]
                items.append(item)

            desktop_keys = {k for k, (src, *_) in entries.items() if src != "external"}
            if self._has_baseline:
                prior_known = self._known_desktop_ids
                can_auto_apply = True
            elif had_prior_cache:
                prior_known = {k for k, r in cached.items() if r.source != "external"}
                can_auto_apply = True
            else:
                prior_known = None
                can_auto_apply = False

            auto_applied = False
            if not skip_auto_apply and can_auto_apply and desktop_keys:
                allowed_sources = self._seen_sources if self._has_baseline else scanned_sources
                new_candidates = [
                    item
                    for item in items
                    if item["source"] in ("user", "public")
                    and item["source"] in allowed_sources
                    and item["id"] in desktop_keys
                    and item["id"] not in prior_known
                    and item["id"] not in self._manual_history_ids
                    and item["targetId"] is None
                    and item.get("missing") is not True
                ]
                if new_candidates:
                    valid_target_ids = {t["id"] for t in state["targets"]}
                    auto_map = self._evaluate_auto_apply_new(new_candidates, valid_target_ids)
                    if auto_map:
                        for item in new_candidates:
                            assigned_target = auto_map.get(item["id"])
                            if assigned_target is not None and assigned_target in valid_target_ids:
                                state["assignments"][item["id"]] = assigned_target
                                item["targetId"] = assigned_target
                                auto_applied = True

            if auto_applied or self._bindings(state, entries, complete=complete) != state.get("desktopBindings", {}):
                self._save(state, entries, complete=complete)
            self.cache.publish(records)
            self.index = entries
            self._known_desktop_ids.update(desktop_keys)
            if not self._has_baseline and had_prior_cache:
                self._known_desktop_ids.update(prior_known)
            self._seen_sources.update(scanned_sources)
            self._has_baseline = True
            self._icon_cache.prune(entries)
            items.sort(
                key=lambda i: (
                    not i["pinned"],
                    i.get("pinOrder", 0) if i["pinned"] else 0,
                    i["name"].casefold(),
                    i["source"],
                    i["id"],
                )
            )
            return dict(
                items=items,
                targets=self._sort_targets(state["targets"]),
                schemaVersion=SCHEMA_VERSION,
            )

    def _resolve(self, key):
        if not valid(key):
            raise Failure("INVALID_ARGUMENT")
        self._require_ready()
        if key in self.index:
            source, path, stamp, path_id = self.index[key]
            try:
                if source == "external":
                    if digest("external", path) == path_id and external_identity(path) == stamp:
                        return path
                elif (
                    path.parent == self.shell.roots().get(source)
                    and path_id == digest(source, path)
                    and identity(path) == stamp
                ):
                    return path
            except FileNotFoundError:
                pass
        raise Failure("ITEM_NOT_FOUND")

    def assign(self, key, target):
        with self.lock:
            if not valid(key):
                raise Failure("INVALID_ARGUMENT")
            self._require_ready()
            if target is not None and not isinstance(target, str):
                raise Failure("INVALID_ARGUMENT")
            state = self._load()
            target_ids = {t["id"] for t in state["targets"]}
            if target is not None and target not in target_ids:
                raise Failure("TARGET_NOT_FOUND")
            is_external = key in state["externalItems"]
            if not is_external:
                self._resolve(key)
            result = self.scan()
            if not is_external:
                self._resolve(key)
            item = next((i for i in result["items"] if i["id"] == key), None)
            if item is None:
                raise Failure("ITEM_NOT_FOUND")
            self._manual_history_ids.add(key)
            if item["targetId"] != target:
                data = self._load()
                if target is None:
                    data["assignments"].pop(key, None)
                else:
                    data["assignments"][key] = target
                self._save(data)
                item["targetId"] = target
            return result

    def _snapshot_from_cache(self, state):
        records = self.cache.records
        if records is None:
            return self.scan()
        assignments = state["assignments"]
        pinned_items = state["pinnedItems"]
        external_items = state["externalItems"]
        items = []

        for key, (source, path, _stamp, _path_id) in self.index.items():
            if source == "external":
                continue
            record = records.get(key)
            if record is None:
                return self.scan()
            kind, category, target_ext, missing = record.classification
            item = dict(
                id=key,
                name=path.name,
                source=source,
                kind=kind,
                category=category,
                targetExt=target_ext,
                iconUrl=record.icon,
                targetId=assignments.get(key),
                pinned=key in pinned_items,
            )
            if missing:
                item["missing"] = True
            if key in pinned_items:
                item["pinOrder"] = pinned_items[key]
            items.append(item)

        for key, meta in external_items.items():
            if key in self.index and self.index[key][0] == "external":
                record = records.get(key)
                if record is None:
                    return self.scan()
                _, epath, _stamp, _path_id = self.index[key]
                kind, category, target_ext, lnk_missing = record.classification
                item = dict(
                    id=key,
                    name=epath.name,
                    source="external",
                    kind=kind,
                    category=category,
                    targetExt=target_ext,
                    iconUrl=record.icon,
                    targetId=assignments.get(key),
                    pinned=key in pinned_items,
                    missing=bool(lnk_missing),
                )
            else:
                fb_cat, fb_ext = _fallback_category_and_ext(meta["name"], meta["kind"])
                item = dict(
                    id=key,
                    name=meta["name"],
                    source="external",
                    kind=meta["kind"],
                    category=meta.get("category", fb_cat),
                    targetExt=meta["targetExt"] if "targetExt" in meta else fb_ext,
                    iconUrl=None,
                    targetId=assignments.get(key),
                    pinned=key in pinned_items,
                    missing=True,
                )
            if key in pinned_items:
                item["pinOrder"] = pinned_items[key]
            items.append(item)

        items.sort(
            key=lambda i: (
                not i["pinned"],
                i.get("pinOrder", 0) if i["pinned"] else 0,
                i["name"].casefold(),
                i["source"],
                i["id"],
            )
        )
        return dict(
            items=items,
            targets=self._sort_targets(state["targets"]),
            schemaVersion=SCHEMA_VERSION,
        )

    def assign_batch(self, payload):
        if type(payload) is not dict:
            raise Failure("INVALID_ARGUMENT", "批量归类参数无效")
        if not set(payload.keys()).issubset({"item_ids", "target_id"}):
            raise Failure("INVALID_ARGUMENT", "批量归类包含不支持的参数")
        if "item_ids" not in payload:
            raise Failure("INVALID_ARGUMENT", "条目 ID 列表不能为空")
        raw_ids = payload["item_ids"]
        if type(raw_ids) is not list:
            raise Failure("INVALID_ARGUMENT", "条目 ID 列表必须为数组")

        deduped_ids = []
        seen = set()
        for entry in raw_ids:
            if type(entry) is not str:
                raise Failure("INVALID_ARGUMENT", "条目 ID 列表包含非法元素")
            cleaned = entry.strip()
            if not cleaned:
                continue
            if cleaned not in seen:
                seen.add(cleaned)
                deduped_ids.append(cleaned)
        if not deduped_ids:
            raise Failure("INVALID_ARGUMENT", "条目 ID 列表不能为空")

        if "target_id" not in payload:
            raise Failure("INVALID_ARGUMENT", "缺少目标星球参数")
        target_id = payload["target_id"]
        if target_id is not None and type(target_id) is not str:
            raise Failure("INVALID_ARGUMENT", "目标星球 ID 必须为字符串或空")

        with self.lock:
            self._require_ready()
            state = self._load()
            target_ids = {t["id"] for t in state["targets"]}
            if target_id is not None and target_id not in target_ids:
                raise Failure("TARGET_NOT_FOUND", "目标星球不存在")

            known_ids = {
                k for k, (src, *_) in self.index.items() if src != "external"
            } | set(state["externalItems"].keys())

            assignments = state["assignments"]
            updated_ids = []
            skipped_ids = []
            dirty = False

            for item_id in deduped_ids:
                if item_id not in known_ids:
                    skipped_ids.append(item_id)
                    continue
                if target_id is None:
                    if item_id in assignments:
                        del assignments[item_id]
                        dirty = True
                else:
                    if assignments.get(item_id) != target_id:
                        assignments[item_id] = target_id
                        dirty = True
                updated_ids.append(item_id)

            if updated_ids:
                self._manual_history_ids.update(updated_ids)

            if dirty:
                self._save(state)

            snapshot = self._snapshot_from_cache(state)
            return dict(
                target_id=target_id,
                updated_ids=updated_ids,
                updated_count=len(updated_ids),
                skipped_ids=skipped_ids,
                snapshot=snapshot,
            )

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

    def create_target(self, name, role, parent_id=None):
        with self.lock:
            self._require_ready()
            cleaned_name = _validate_name(name)
            if role not in ("main", "satellite"):
                raise Failure("INVALID_ARGUMENT")
            if parent_id is not None and not isinstance(parent_id, str):
                raise Failure("INVALID_ARGUMENT")
            state = self._load()
            if len(state["targets"]) >= MAX_TARGETS:
                raise Failure("TARGET_LIMIT_EXCEEDED")
            by_id = {t["id"]: t for t in state["targets"]}
            if role == "main":
                if parent_id is not None:
                    raise Failure("INVALID_ARGUMENT")
                resolved_parent = None
            else:
                if parent_id is None:
                    first_main = next(
                        (t for t in self._sort_targets(state["targets"]) if t["role"] == "main"),
                        None,
                    )
                    if first_main is None:
                        raise Failure("TARGET_NOT_FOUND")
                    resolved_parent = first_main["id"]
                else:
                    if parent_id not in by_id:
                        raise Failure("TARGET_NOT_FOUND")
                    if by_id[parent_id]["role"] != "main":
                        raise Failure("INVALID_ARGUMENT")
                    resolved_parent = parent_id

            sibling_orders = [t["order"] for t in state["targets"] if t["parentId"] == resolved_parent]
            new_order = max(sibling_orders, default=-1) + 1
            new_id = f"target-{uuid.uuid4().hex[:12]}"
            while new_id in by_id:
                new_id = f"target-{uuid.uuid4().hex[:12]}"
            state["targets"].append(
                dict(
                    id=new_id,
                    name=cleaned_name,
                    role=role,
                    parentId=resolved_parent,
                    order=new_order,
                    pinned=False,
                )
            )
            self._save(state)
            return self.scan()

    def update_target(self, target_id, patch):
        with self.lock:
            self._require_ready()
            if not isinstance(target_id, str) or not isinstance(patch, dict) or not patch:
                raise Failure("INVALID_ARGUMENT")
            if not set(patch.keys()).issubset(PATCH_KEYS):
                raise Failure("INVALID_ARGUMENT")
            state = self._load()
            by_id = {t["id"]: t for t in state["targets"]}
            target = by_id.get(target_id)
            if target is None:
                raise Failure("TARGET_NOT_FOUND")

            updated = dict(target)
            if "name" in patch:
                updated["name"] = _validate_name(patch["name"])
            if "order" in patch:
                val = patch["order"]
                if not _is_int(val) or val < 0:
                    raise Failure("INVALID_ARGUMENT")
                updated["order"] = val
            if "parentId" in patch:
                new_parent = patch["parentId"]
                if target["role"] == "main":
                    if new_parent is not None:
                        raise Failure("INVALID_ARGUMENT")
                    updated["parentId"] = None
                else:
                    if new_parent is None or not isinstance(new_parent, str):
                        raise Failure("INVALID_ARGUMENT")
                    if new_parent == target_id:
                        raise Failure("INVALID_ARGUMENT")
                    if new_parent not in by_id:
                        raise Failure("TARGET_NOT_FOUND")
                    if by_id[new_parent]["role"] != "main":
                        raise Failure("INVALID_ARGUMENT")
                    _check_no_cycle(by_id, target_id, new_parent)
                    updated["parentId"] = new_parent

            for opt in ("orbitIndex", "orbitRadius", "orbitSpeed", "planetTheme"):
                if opt in patch:
                    val = _validate_target_optional(opt, patch[opt])
                    if val is None:
                        updated.pop(opt, None)
                    else:
                        updated[opt] = val

            for idx, item in enumerate(state["targets"]):
                if item["id"] == target_id:
                    state["targets"][idx] = updated
                    break
            self._save(state)
            return self.scan()

    def delete_target(self, target_id, reassign_to):
        with self.lock:
            self._require_ready()
            if not isinstance(target_id, str) or (reassign_to is not None and not isinstance(reassign_to, str)):
                raise Failure("INVALID_ARGUMENT")
            state = self._load()
            by_id = {t["id"]: t for t in state["targets"]}
            target = by_id.get(target_id)
            if target is None:
                raise Failure("TARGET_NOT_FOUND")
            if target["role"] == "main":
                mains = [t for t in state["targets"] if t["role"] == "main"]
                if len(mains) <= 1:
                    raise Failure("TARGET_PROTECTED")
            if reassign_to is not None:
                if reassign_to == target_id:
                    raise Failure("INVALID_ARGUMENT")
                if reassign_to not in by_id:
                    raise Failure("TARGET_NOT_FOUND")

            state["targets"] = [t for t in state["targets"] if t["id"] != target_id]
            for item_id in list(state["assignments"]):
                if state["assignments"][item_id] == target_id:
                    self._manual_history_ids.add(item_id)
                    if reassign_to is None:
                        del state["assignments"][item_id]
                    else:
                        state["assignments"][item_id] = reassign_to

            if target["role"] == "main":
                remaining_mains = [t for t in self._sort_targets(state["targets"]) if t["role"] == "main"]
                if reassign_to is not None and by_id[reassign_to]["role"] == "main":
                    fallback_main = reassign_to
                else:
                    fallback_main = remaining_mains[0]["id"]
                next_order = max(
                    (t["order"] for t in state["targets"] if t["parentId"] == fallback_main),
                    default=-1,
                ) + 1
                for sat in sorted(
                    (t for t in state["targets"] if t["parentId"] == target_id),
                    key=lambda t: (t["order"], t["id"]),
                ):
                    sat["parentId"] = fallback_main
                    sat["order"] = next_order
                    next_order += 1

            self._save(state)
            return self.scan()

    def reorder_targets(self, ordered_ids):
        with self.lock:
            self._require_ready()
            if (
                not isinstance(ordered_ids, list)
                or not ordered_ids
                or not all(isinstance(tid, str) for tid in ordered_ids)
                or len(set(ordered_ids)) != len(ordered_ids)
            ):
                raise Failure("INVALID_ARGUMENT")
            state = self._load()
            by_id = {t["id"]: t for t in state["targets"]}
            for tid in ordered_ids:
                if tid not in by_id:
                    raise Failure("TARGET_NOT_FOUND")
            parent_ids = {by_id[tid]["parentId"] for tid in ordered_ids}
            if len(parent_ids) != 1:
                raise Failure("INVALID_ARGUMENT")
            shared_parent = next(iter(parent_ids))

            siblings = sorted(
                (t for t in state["targets"] if t["parentId"] == shared_parent),
                key=lambda t: (t["order"], t["id"]),
            )
            listed = set(ordered_ids)
            final_ids = list(ordered_ids) + [t["id"] for t in siblings if t["id"] not in listed]
            for idx, tid in enumerate(final_ids):
                by_id[tid]["order"] = idx

            self._save(state)
            return self.scan()

    def set_pinned(self, kind, item_or_target_id, pinned):
        with self.lock:
            self._require_ready()
            if (
                kind not in ("item", "target")
                or not isinstance(item_or_target_id, str)
                or not isinstance(pinned, bool)
            ):
                raise Failure("INVALID_ARGUMENT")
            state = self._load()
            if kind == "target":
                by_id = {t["id"]: t for t in state["targets"]}
                target = by_id.get(item_or_target_id)
                if target is None:
                    raise Failure("TARGET_NOT_FOUND")
                if target["pinned"] != pinned:
                    target["pinned"] = pinned
                    self._save(state)
                return self.scan()

            if not valid(item_or_target_id):
                raise Failure("INVALID_ARGUMENT")
            if item_or_target_id not in state["externalItems"]:
                self._resolve(item_or_target_id)
            changed = False
            if pinned:
                if item_or_target_id not in state["pinnedItems"]:
                    state["pinnedItems"][item_or_target_id] = state["nextPinOrder"]
                    state["nextPinOrder"] += 1
                    changed = True
            else:
                if item_or_target_id in state["pinnedItems"]:
                    del state["pinnedItems"][item_or_target_id]
                    changed = True
            if changed:
                self._save(state)
            return self.scan()

    def pick_external_items(self, target_id, mode="file"):
        with self.lock:
            self._require_ready()
            if (target_id is not None and not isinstance(target_id, str)) or mode not in ("file", "folder"):
                raise Failure("INVALID_ARGUMENT")
            state = self._load()
            if target_id is not None and not any(t["id"] == target_id for t in state["targets"]):
                raise Failure("TARGET_NOT_FOUND")
            picker = self.picker
        if picker is None:
            raise Failure("IO_ERROR")
        selected = picker(mode)
        if not selected:
            return self.scan()
        if isinstance(selected, str):
            selected = [selected]

        with self.lock:
            state = self._load()
            if target_id is not None and not any(t["id"] == target_id for t in state["targets"]):
                raise Failure("TARGET_NOT_FOUND")
            prepared = {}
            added = 0
            duplicates = 0
            unsupported = 0
            existing_paths = {
                _norm_path_key(m["path"]): k for k, m in state["externalItems"].items()
            }
            for raw in selected:
                try:
                    path = _normalize_external_path(raw)
                    stamp = external_identity(path)
                except (Failure, OSError, ValueError):
                    unsupported += 1
                    continue
                norm_key = _norm_path_key(path)
                if norm_key in existing_paths:
                    duplicates += 1
                    continue
                path_id = digest("external", path)
                key = path_id
                seq = 1
                while key in state["externalItems"]:
                    key = hashlib.sha256(f"{path_id}:{seq}".encode("utf-8")).hexdigest()
                    seq += 1
                prepared[key], kind, category, target_ext, _ = self._describe(
                    None, "external", path_id, path, stamp, {}, key=key)
                state["externalItems"][key] = dict(
                    path=str(path),
                    name=path.name,
                    kind=kind,
                    category=category,
                    targetExt=target_ext,
                )
                existing_paths[norm_key] = key
                if target_id is not None:
                    state["assignments"][key] = target_id
                added += 1
            if added == 0:
                if duplicates > 0 and unsupported == 0:
                    raise Failure("DUPLICATE_ITEM")
                raise Failure("UNSUPPORTED_FILE")
            self._save(state)
            return self.scan(prepared=prepared)

    def arm_external_drop(self, nonce, target_id):
        """Legacy 2-message drop registration is retired; always reject without writing pending_arm."""
        with self.lock:
            self._require_ready()
            if not _valid_nonce(nonce) or (target_id is not None and not isinstance(target_id, str)):
                raise Failure("INVALID_ARGUMENT")
            raise Failure("UNSUPPORTED_FILE")

    def commit_external_drop(self, nonce, target_id):
        with self.lock:
            self._require_ready()
            if not _valid_nonce(nonce) or (target_id is not None and not isinstance(target_id, str)):
                raise Failure("INVALID_ARGUMENT")
            state = self._load()
            if target_id is not None and not any(t["id"] == target_id for t in state["targets"]):
                if self.drop_store is not None:
                    self.drop_store.consume(nonce, target_id)
                raise Failure("TARGET_NOT_FOUND")
            if self.drop_store is None:
                raise Failure("IO_ERROR")
            selected = self.drop_store.consume(nonce, target_id)
            if not selected:
                raise Failure("UNSUPPORTED_FILE")

            prepared = {}
            desktop_roots = {}
            for src_name, root_path in self.shell.roots().items():
                try:
                    desktop_roots[_norm_path_key(root_path)] = src_name
                except Exception:
                    pass

            desktop_ids = {(s, p): k for k, (s, p, *_) in self.index.items()}
            refreshed = False
            changed_count = 0
            duplicates = 0
            unsupported = 0
            for raw in selected:
                try:
                    path = _normalize_external_path(raw)
                except ValueError:
                    unsupported += 1
                    continue

                parent_key = _norm_path_key(path.parent)
                if parent_key in desktop_roots:
                    src_name = desktop_roots[parent_key]
                    try:
                        stamp = identity(path)
                    except (Failure, OSError):
                        unsupported += 1
                        continue
                    desk_key = desktop_ids.get((src_name, path))
                    if not refreshed and (desk_key is None or self.index[desk_key][2] != stamp):
                        self.scan()
                        refreshed = True
                        desktop_ids = {(s, p): k for k, (s, p, *_) in self.index.items()}
                        desk_key = desktop_ids.get((src_name, path))
                    if desk_key is None or self.index[desk_key][2] != stamp:
                        unsupported += 1
                        continue
                    self._resolve(desk_key)
                    if state["assignments"].get(desk_key) == target_id:
                        duplicates += 1
                        continue
                    self._manual_history_ids.add(desk_key)
                    if target_id is None:
                        state["assignments"].pop(desk_key, None)
                    else:
                        state["assignments"][desk_key] = target_id
                    changed_count += 1
                    continue

                try:
                    stamp = external_identity(path)
                except (Failure, OSError):
                    unsupported += 1
                    continue
                norm_key = _norm_path_key(path)
                existing_key = next(
                    (k for k, m in state["externalItems"].items() if _norm_path_key(m["path"]) == norm_key),
                    None,
                )
                path_id = digest("external", path)
                if existing_key is not None:
                    ext_key = existing_key
                else:
                    ext_key = path_id
                    seq = 1
                    while ext_key in state["externalItems"]:
                        ext_key = hashlib.sha256(f"{path_id}:{seq}".encode("utf-8")).hexdigest()
                        seq += 1
                if ext_key in state["externalItems"] and state["assignments"].get(ext_key) == target_id:
                    duplicates += 1
                    continue
                prepared[ext_key], kind, category, target_ext, _ = self._describe(
                    self.cache.records.get(ext_key), "external", path_id, path, stamp, {}, key=ext_key)
                meta = dict(
                    path=str(path),
                    name=path.name,
                    kind=kind,
                    category=category,
                    targetExt=target_ext,
                )
                state["externalItems"][ext_key] = meta
                if target_id is None:
                    state["assignments"].pop(ext_key, None)
                else:
                    state["assignments"][ext_key] = target_id
                changed_count += 1

            if changed_count == 0:
                if duplicates > 0 and unsupported == 0:
                    raise Failure("DUPLICATE_ITEM")
                raise Failure("UNSUPPORTED_FILE")
            self._save(state)
            return self.scan(prepared=prepared)

    def remove_external_item(self, item_id):
        with self.lock:
            self._require_ready()
            if not valid(item_id):
                raise Failure("INVALID_ARGUMENT")
            state = self._load()
            if item_id not in state["externalItems"]:
                raise Failure("ITEM_NOT_FOUND")
            del state["externalItems"][item_id]
            state["assignments"].pop(item_id, None)
            state["pinnedItems"].pop(item_id, None)
            self._save(state)
            return self.scan()

    def _probe_local_target(self, target_path):
        try:
            st = target_path.lstat()
        except OSError:
            return False, False
        if not (st.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT):
            if stat.S_ISDIR(st.st_mode):
                return True, True
            if stat.S_ISREG(st.st_mode):
                return True, False
            return False, False
        try:
            if target_path.exists():
                return True, target_path.is_dir()
        except OSError:
            pass
        return False, False

    def _resolve_item_for_action(self, key, *, allow_missing=False, for_admin=False):
        if not valid(key):
            raise Failure("INVALID_ARGUMENT")
        self._require_ready()

        if key in self.index:
            source, path, stamp, path_id = self.index[key]
            try:
                if source == "external":
                    if digest("external", path) != path_id:
                        raise Failure("NOT_FOUND")
                    live_stamp = external_identity(path)
                else:
                    if (
                        path.parent != self.shell.roots().get(source)
                        or path_id != digest(source, path)
                    ):
                        raise Failure("NOT_FOUND")
                    live_stamp = identity(path)
            except (Failure, OSError):
                if allow_missing and source == "external":
                    return path
                raise Failure("NOT_FOUND", "目标文件或路径已失联") from None

            if for_admin and live_stamp != stamp:
                raise Failure("NOT_FOUND", "目标文件已变更，请刷新后重试")

            if live_stamp[-1]:
                if for_admin:
                    raise Failure("UNSUPPORTED", "文件夹不支持以管理员身份运行")
                return path

            suffix_lower = path.suffix.lower()
            if suffix_lower == ".url":
                if for_admin:
                    raise Failure("UNSUPPORTED", "网页快捷方式不支持以管理员身份运行")
                return path

            if suffix_lower == ".lnk":
                lnk_info = self._inspect_lnk(path)
                raw_target, _is_dir_attr, is_uwp, valid_lnk = lnk_info[:4]
                if is_uwp:
                    raise Failure("UNSUPPORTED", "UWP 应用不支持此操作")
                if not valid_lnk:
                    if allow_missing:
                        return path
                    raise Failure("NOT_FOUND", "快捷方式已损坏或目标已失联")
                target_path = _try_local_target_path(raw_target)
                if target_path is None:
                    if allow_missing:
                        return path
                    raise Failure("NOT_FOUND", "快捷方式目标路径不可用或已失联")
                exists, target_is_dir = self._probe_local_target(target_path)
                if not exists:
                    if allow_missing:
                        return target_path
                    raise Failure("NOT_FOUND", "快捷方式指向的目标已失联")
                if for_admin:
                    if target_is_dir:
                        raise Failure("UNSUPPORTED", "文件夹快捷方式不支持以管理员身份运行")
                    return path
                return target_path

            return path

        state = self._load()
        if key in state["externalItems"]:
            epath = Path(state["externalItems"][key]["path"])
            if allow_missing:
                return epath
            raise Failure("NOT_FOUND", "目标文件或路径已失联")
        raise Failure("NOT_FOUND", "目标条目不存在")

    def reveal_item_in_explorer(self, item_id):
        with self.lock:
            path = self._resolve_item_for_action(item_id, allow_missing=False, for_admin=False)
        abs_path = self.shell.reveal(path)
        return dict(path=abs_path if isinstance(abs_path, str) and abs_path else str(path))

    def open_item_as_admin(self, item_id):
        with self.lock:
            path = self._resolve_item_for_action(item_id, allow_missing=False, for_admin=True)
            try:
                self.shell.check(path)
            except PermissionError:
                raise
            except (OSError, ValueError):
                raise Failure("LAUNCH_FAILED") from None
            path = self._resolve_item_for_action(item_id, allow_missing=False, for_admin=True)
        res = self.shell.open_as_admin(path)
        if isinstance(res, dict):
            return dict(ok=bool(res.get("ok")), cancelled=bool(res.get("cancelled")))
        return dict(ok=True, cancelled=False)

    def copy_item_path(self, item_id):
        with self.lock:
            path = self._resolve_item_for_action(item_id, allow_missing=True, for_admin=False)
        text = str(path)
        self.shell.copy_text(text)
        return dict(path=text, copied=True)

    def relocate_missing_item(self, payload):
        if type(payload) is not dict:
            raise Failure("INVALID_ARGUMENT", "重新定位参数无效")
        if not set(payload.keys()).issubset({"item_id", "new_path"}):
            raise Failure("INVALID_ARGUMENT", "重新定位包含不支持的参数")
        item_id = payload.get("item_id")
        if not valid(item_id):
            raise Failure("INVALID_ARGUMENT", "条目 ID 无效")

        has_new_path = "new_path" in payload and payload["new_path"] is not None
        if has_new_path:
            if type(payload["new_path"]) is not str or not payload["new_path"].strip():
                raise Failure("INVALID_ARGUMENT", "新路径无效")

        with self.lock:
            self._require_ready()
            state = self._load()
            if item_id not in state["externalItems"]:
                if item_id in self.index:
                    raise Failure("UNSUPPORTED", "仅支持重新定位外部引用条目")
                raise Failure("NOT_FOUND", "目标条目不存在")
            orig_meta = state["externalItems"][item_id]
            orig_is_dir = orig_meta["kind"] == "folder"
            picker = self.picker

        if has_new_path:
            chosen_raw = payload["new_path"]
        else:
            if picker is None:
                raise Failure("IO_ERROR", "文件选择对话框不可用")
            mode = "folder" if orig_is_dir else "file"
            selected = picker(mode)
            if not selected:
                return dict(cancelled=True)
            if isinstance(selected, str):
                chosen_raw = selected
            elif isinstance(selected, (list, tuple)) and len(selected) > 0 and isinstance(selected[0], str):
                chosen_raw = selected[0]
            else:
                return dict(cancelled=True)

        try:
            new_path = _normalize_external_path(chosen_raw)
        except ValueError:
            raise Failure("INVALID_ARGUMENT", "仅支持本地绝对路径") from None

        try:
            stamp = external_identity(new_path)
        except FileNotFoundError:
            raise Failure("NOT_FOUND", "所选新路径不存在") from None
        except Failure:
            raise Failure("UNSUPPORTED", "不支持符号链接或重解析点路径") from None
        except OSError:
            raise Failure("NOT_FOUND", "无法访问所选新路径") from None

        new_is_dir = bool(stamp[-1])
        if new_is_dir != orig_is_dir:
            raise Failure("INVALID_ARGUMENT", "所选路径类型与原条目不匹配")

        with self.lock:
            self._require_ready()
            state = self._load()
            if item_id not in state["externalItems"]:
                raise Failure("NOT_FOUND", "目标条目不存在")
            new_norm = _norm_path_key(new_path)
            for other_id, other_meta in state["externalItems"].items():
                if other_id != item_id and _norm_path_key(other_meta["path"]) == new_norm:
                    raise Failure("DUPLICATE_ITEM", "目标路径已存在于其他外部条目中")

            path_id = digest("external", new_path)
            prepared_rec, kind, category, target_ext, _ = self._describe(
                None, "external", path_id, new_path, stamp, {}, key=item_id
            )
            state["externalItems"][item_id] = dict(
                path=str(new_path),
                name=new_path.name,
                kind=kind,
                category=category,
                targetExt=target_ext,
            )
            self._save(state)
            snapshot = self.scan(prepared={item_id: prepared_rec})
            return dict(
                cancelled=False,
                item_id=item_id,
                path=str(new_path),
                snapshot=snapshot,
            )

    def cleanup_missing_items(self, payload=None):
        requested_ids = None
        if payload is not None:
            if type(payload) is not dict:
                raise Failure("INVALID_ARGUMENT", "清理失联项参数无效")
            if not set(payload.keys()).issubset({"item_ids"}):
                raise Failure("INVALID_ARGUMENT", "清理失联项包含不支持的参数")
            if "item_ids" in payload and payload["item_ids"] is not None:
                raw_ids = payload["item_ids"]
                if type(raw_ids) is not list:
                    raise Failure("INVALID_ARGUMENT", "条目 ID 列表必须为数组")
                requested_ids = []
                seen = set()
                for entry in raw_ids:
                    if not valid(entry):
                        raise Failure("INVALID_ARGUMENT", "包含无效的条目 ID")
                    if entry not in seen:
                        seen.add(entry)
                        requested_ids.append(entry)

        with self.lock:
            self._require_ready()
            snapshot_before = self.scan()
            missing_external_order = [
                item["id"]
                for item in snapshot_before["items"]
                if item.get("source") == "external" and item.get("missing") is True
            ]
            missing_external_set = set(missing_external_order)

            if requested_ids is None:
                removed_ids = list(missing_external_order)
                skipped_ids = []
            else:
                removed_ids = []
                skipped_ids = []
                for iid in requested_ids:
                    if iid in missing_external_set:
                        removed_ids.append(iid)
                    else:
                        skipped_ids.append(iid)

            if not removed_ids:
                return dict(
                    removed_ids=[],
                    removed_count=0,
                    skipped_ids=skipped_ids,
                    snapshot=snapshot_before,
                )

            state = self._load()
            for iid in removed_ids:
                state["externalItems"].pop(iid, None)
                state["assignments"].pop(iid, None)
                state["pinnedItems"].pop(iid, None)
            self._save(state)
            snapshot = self.scan()
            return dict(
                removed_ids=removed_ids,
                removed_count=len(removed_ids),
                skipped_ids=skipped_ids,
                snapshot=snapshot,
            )
