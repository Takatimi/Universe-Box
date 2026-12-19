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
)
SKIP = stat.FILE_ATTRIBUTE_REPARSE_POINT | stat.FILE_ATTRIBUTE_HIDDEN | stat.FILE_ATTRIBUTE_SYSTEM


class Failure(Exception):
    pass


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


def _evaluate_lnk_meta(lnk_info):
    """Compute (category, target_ext, missing) from 1-hop .lnk inspection without network I/O."""
    raw_target, is_dir_attr, is_uwp, valid_lnk = lnk_info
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
        st = target_path.lstat()
        if not (st.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT):
            if stat.S_ISDIR(st.st_mode):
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
    """Fail-closed nonce+targetId binding store for WebView2 UI-thread native drops."""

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
        self._quarantine_until = None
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

    def _is_quarantined(self, now):
        return self._quarantine_until is not None and now < self._quarantine_until

    def _enter_quarantine(self, now, *, deadline=None, invalidate_legacy_batches=False):
        target_deadline = (now + self._ttl) if deadline is None else deadline
        if target_deadline > now and (
            self._quarantine_until is None or target_deadline > self._quarantine_until
        ):
            self._quarantine_until = target_deadline
        if self._pending_arm is not None:
            old_nonce = self._pending_arm[0]
            self._pending_arm = None
            self._retire_nonce(old_nonce, now)
        if invalidate_legacy_batches:
            legacy_keys = [k for k, b in self._batches.items() if not b.direct]
            for k in legacy_keys:
                self._batches.pop(k, None)
                self._retire_nonce(k, now)

    def _prune(self, now):
        if self._quarantine_until is not None and now >= self._quarantine_until:
            self._quarantine_until = None
        if self._pending_arm is not None and (now - self._pending_arm[2]) > self._ttl:
            expired_nonce, _, armed_at = self._pending_arm
            self._pending_arm = None
            self._retire_nonce(expired_nonce, now)
            expired_at = armed_at + self._ttl
            self._enter_quarantine(now, deadline=expired_at + self._ttl)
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
        if not _valid_nonce(nonce) or (target_id is not None and not isinstance(target_id, str)):
            return False
        now = self._clock()
        with self._lock:
            self._prune(now)
            if nonce in self._consumed_nonces or nonce in self._batches:
                # Never reuse a retired/consumed nonce or overwrite an already-bound batch.
                return False
            if self._is_quarantined(now):
                self._retire_nonce(nonce, now)
                return False
            if self._pending_arm is not None:
                # Fail-closed conflict: two consecutive arms without receiving FilesDropped.
                self._enter_quarantine(now)
                self._retire_nonce(nonce, now)
                return False
            self._pending_arm = (nonce, target_id, now)
            return True

    def bind_files(self, paths):
        now = self._clock()
        cleaned = tuple(p for p in (paths or ()) if isinstance(p, str) and p)
        with self._lock:
            self._prune(now)
            if self._is_quarantined(now):
                self._enter_quarantine(now, invalidate_legacy_batches=True)
                return False
            arm = self._pending_arm
            self._pending_arm = None
            if arm is None:
                self._enter_quarantine(now, invalidate_legacy_batches=True)
                return False
            nonce, target_id, armed_at = arm
            if (now - armed_at) > self._ttl or nonce in self._batches or nonce in self._consumed_nonces:
                self._retire_nonce(nonce, now)
                self._enter_quarantine(now, invalidate_legacy_batches=True)
                return False
            self._store_batch(nonce, DropBatch(cleaned, target_id, now, poisoned=False, direct=False), now)
            return True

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
            if self._pending_arm is not None and self._pending_arm[0] == nonce:
                self._enter_quarantine(now)
                return False
            self._store_batch(nonce, DropBatch(cleaned, target_id, now, poisoned=False, direct=True), now)
            return True

    def consume(self, nonce, target_id):
        if not _valid_nonce(nonce) or (target_id is not None and not isinstance(target_id, str)):
            return None
        now = self._clock()
        with self._lock:
            self._prune(now)
            if self._pending_arm is not None and self._pending_arm[0] == nonce:
                # Arm never received FilesDropped -> retire nonce, clear pending_arm, enter quarantine.
                self._enter_quarantine(now)
                return None
            batch = self._batches.pop(nonce, None)
            if batch is None:
                self._retire_nonce(nonce, now)
                self._enter_quarantine(now)
                return None
            self._retire_nonce(nonce, now)
            if batch.poisoned:
                if not batch.direct:
                    self._enter_quarantine(now)
                return None
            if (now - batch.created_at) > self._ttl:
                return None
            if batch.target_id != target_id:
                self._enter_quarantine(now)
                return None
            if not batch.paths:
                return None
            return batch.paths


def identity(path):
    s = path.lstat()
    if s.st_file_attributes & SKIP:
        raise Failure("ITEM_NOT_FOUND")
    return s.st_dev, s.st_ino, s.st_mtime_ns, s.st_size, stat.S_ISDIR(s.st_mode)


def external_identity(path):
    s = path.lstat()
    if s.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise Failure("ITEM_NOT_FOUND")
    if not (stat.S_ISREG(s.st_mode) or stat.S_ISDIR(s.st_mode)):
        raise Failure("ITEM_NOT_FOUND")
    return s.st_dev, s.st_ino, s.st_mtime_ns, s.st_size, stat.S_ISDIR(s.st_mode)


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


class Desktop:
    def __init__(self, shell, data, picker=None, drop_store=None):
        self.shell = shell
        self.data_dir = Path(data)
        self.file = self.data_dir / "workspace.json"
        self.legacy_file = self.data_dir / "assignments.json"
        self.picker = picker
        self.drop_store = drop_store
        self.index = None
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
            if digest("external", epath) != k:
                raise ValueError("external item digest mismatch")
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

    def _save(self, data):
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
        try:
            res = fn(path)
        except Exception:
            return None, False, False, False
        if (
            isinstance(res, tuple)
            and len(res) == 4
            and (res[0] is None or isinstance(res[0], str))
            and isinstance(res[1], bool)
            and isinstance(res[2], bool)
            and isinstance(res[3], bool)
        ):
            return res
        return None, False, False, False

    def _classify_path(self, path, is_dir, cached_lnk_info=None):
        if is_dir:
            return "folder", "folder", None, False, None
        suffix_lower = path.suffix.lower()
        if suffix_lower == ".url":
            return "shortcut", "file", ".url", False, None
        if suffix_lower == ".lnk":
            lnk_info = cached_lnk_info if cached_lnk_info is not None else self._inspect_lnk(path)
            category, target_ext, lnk_missing = _evaluate_lnk_meta(lnk_info)
            return "shortcut", category, target_ext, lnk_missing, lnk_info
        ext = _sanitize_ext(path.suffix)
        category = "app" if ext == ".exe" else "file"
        return "file", category, ext, False, None

    def scan(self):
        with self.lock:
            state = self._load()
            assignments = state["assignments"]
            pinned_items = state["pinnedItems"]
            external_items = state["externalItems"]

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
                        cached_lnk = old[4] if len(old) > 4 else None
                    else:
                        try:
                            icon = self.shell.icon(path)
                        except Exception:
                            icon = None
                        cached_lnk = None
                    kind, category, target_ext, lnk_missing, lnk_info = self._classify_path(
                        path, is_dir=stamp[-1], cached_lnk_info=cached_lnk
                    )
                    entries[key] = source, path, stamp, icon, lnk_info
                    item = dict(
                        id=key,
                        name=path.name,
                        source=source,
                        kind=kind,
                        category=category,
                        targetExt=target_ext,
                        iconUrl=icon,
                        targetId=assignments.get(key),
                        pinned=key in pinned_items,
                    )
                    if lnk_missing:
                        item["missing"] = True
                    if key in pinned_items:
                        item["pinOrder"] = pinned_items[key]
                    items.append(item)
            if not scanned and last_error is not None:
                raise last_error

            for key, meta in external_items.items():
                epath = Path(meta["path"])
                try:
                    stamp = external_identity(epath)
                    if digest("external", epath) != key:
                        raise Failure("ITEM_NOT_FOUND")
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

                old = (self.index or {}).get(key)
                if old and old[2] == stamp:
                    icon = old[3]
                    cached_lnk = old[4] if len(old) > 4 else None
                else:
                    try:
                        icon = self.shell.icon(epath)
                    except Exception:
                        icon = None
                    cached_lnk = None
                kind, category, target_ext, lnk_missing, lnk_info = self._classify_path(
                    epath, is_dir=stamp[-1], cached_lnk_info=cached_lnk
                )
                entries[key] = ("external", epath, stamp, icon, lnk_info)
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

            self.index = entries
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
            source, path, stamp, _, _ = self.index[key]
            try:
                if source == "external":
                    if digest("external", path) == key and external_identity(path) == stamp:
                        return path
                elif (
                    path.parent == self.shell.roots().get(source)
                    and digest(source, path) == key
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
            if item["targetId"] != target:
                data = self._load()
                if target is None:
                    data["assignments"].pop(key, None)
                else:
                    data["assignments"][key] = target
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
            added = 0
            duplicates = 0
            unsupported = 0
            for raw in selected:
                try:
                    path = _normalize_external_path(raw)
                    stamp = external_identity(path)
                except (Failure, OSError, ValueError):
                    unsupported += 1
                    continue
                key = digest("external", path)
                if key in state["externalItems"]:
                    duplicates += 1
                    continue
                kind, category, target_ext, _, _ = self._classify_path(path, is_dir=stamp[-1])
                state["externalItems"][key] = dict(
                    path=str(path),
                    name=path.name,
                    kind=kind,
                    category=category,
                    targetExt=target_ext,
                )
                if target_id is not None:
                    state["assignments"][key] = target_id
                added += 1
            if added == 0:
                if duplicates > 0 and unsupported == 0:
                    raise Failure("DUPLICATE_ITEM")
                raise Failure("UNSUPPORTED_FILE")
            self._save(state)
            return self.scan()

    def arm_external_drop(self, nonce, target_id):
        with self.lock:
            self._require_ready()
            if not _valid_nonce(nonce) or (target_id is not None and not isinstance(target_id, str)):
                raise Failure("INVALID_ARGUMENT")
            state = self._load()
            if target_id is not None and not any(t["id"] == target_id for t in state["targets"]):
                raise Failure("TARGET_NOT_FOUND")
            return None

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

            desktop_roots = {}
            for src_name, root_path in self.shell.roots().items():
                try:
                    desktop_roots[_norm_path_key(root_path)] = src_name
                except Exception:
                    pass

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
                        identity(path)
                    except (Failure, OSError):
                        unsupported += 1
                        continue
                    desk_key = digest(src_name, path)
                    if state["assignments"].get(desk_key) == target_id:
                        duplicates += 1
                        continue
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
                ext_key = digest("external", path)
                kind, category, target_ext, _, _ = self._classify_path(path, is_dir=stamp[-1])
                meta = dict(
                    path=str(path),
                    name=path.name,
                    kind=kind,
                    category=category,
                    targetExt=target_ext,
                )
                if ext_key in state["externalItems"]:
                    if state["assignments"].get(ext_key) == target_id:
                        duplicates += 1
                        continue
                    state["externalItems"][ext_key] = meta
                    if target_id is None:
                        state["assignments"].pop(ext_key, None)
                    else:
                        state["assignments"][ext_key] = target_id
                    changed_count += 1
                    continue

                state["externalItems"][ext_key] = meta
                if target_id is not None:
                    state["assignments"][ext_key] = target_id
                changed_count += 1

            if changed_count == 0:
                if duplicates > 0 and unsupported == 0:
                    raise Failure("DUPLICATE_ITEM")
                raise Failure("UNSUPPORTED_FILE")
            self._save(state)
            return self.scan()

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
