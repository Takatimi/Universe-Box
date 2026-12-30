"""Per-item local usage frequency, recency, and sort mode stored in usage_stats.json."""
import json
import os
from pathlib import Path
import tempfile
import threading
import time

from .service import Failure, _check_regular_not_reparse, valid


USAGE_STATS_VERSION = 1
DEFAULT_SORT_MODE = "default"
VALID_SORT_MODES = frozenset({"default", "most_used", "recent"})

_STORED_ROOT_KEYS = frozenset({"version", "sort_mode", "items"})
_STORED_ITEM_KEYS = frozenset({"launch_count", "last_opened_at"})
_SET_SORT_MODE_KEYS = frozenset({"sort_mode"})
_CLEAR_USAGE_KEYS = frozenset({"item_id"})


def _validate_sort_mode(value):
    if type(value) is not str or value not in VALID_SORT_MODES:
        raise Failure("INVALID_ARGUMENT", "排序模式无效")
    return value


def _default_stored():
    return dict(version=USAGE_STATS_VERSION, sort_mode=DEFAULT_SORT_MODE, items={})


def _copy_items(items):
    return {
        item_id: dict(
            launch_count=entry["launch_count"],
            last_opened_at=entry["last_opened_at"],
        )
        for item_id, entry in items.items()
    }


def _public_stats(stored):
    return dict(
        version=USAGE_STATS_VERSION,
        sort_mode=stored["sort_mode"],
        items=_copy_items(stored["items"]),
    )


def _parse_stored_stats(raw):
    if type(raw) is not dict or raw.keys() != _STORED_ROOT_KEYS:
        return None
    if type(raw["version"]) is not int or raw["version"] != USAGE_STATS_VERSION:
        return None
    sort_mode = raw["sort_mode"]
    if type(sort_mode) is not str or sort_mode not in VALID_SORT_MODES:
        return None
    raw_items = raw["items"]
    if type(raw_items) is not dict:
        return None

    items = {}
    for item_id, entry in raw_items.items():
        if not valid(item_id) or type(entry) is not dict:
            return None
        if entry.keys() != _STORED_ITEM_KEYS:
            return None
        launch_count = entry["launch_count"]
        last_opened_at = entry["last_opened_at"]
        if type(launch_count) is not int or launch_count < 1:
            return None
        if type(last_opened_at) is not int or last_opened_at < 0:
            return None
        items[item_id] = dict(
            launch_count=launch_count,
            last_opened_at=last_opened_at,
        )

    return dict(version=USAGE_STATS_VERSION, sort_mode=sort_mode, items=items)


def _default_clock_ms():
    return max(0, int(time.time() * 1000))


class UsageStatsManager:
    """Manages usage_stats.json persistence with zero-write defaults and safe degradation."""

    def __init__(self, data_dir, *, clock_ms=None):
        self._data_dir = data_dir
        self._clock_ms = clock_ms if clock_ms is not None else _default_clock_ms
        self._lock = threading.RLock()

    @property
    def path(self):
        return Path(self._data_dir) / "usage_stats.json"

    def _now_ms(self):
        raw = self._clock_ms()
        if type(raw) is bool:
            return 0
        try:
            value = int(raw)
        except (TypeError, ValueError):
            return 0
        return max(0, value)

    def _read_unlocked(self):
        try:
            _check_regular_not_reparse(self.path)
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            parsed = _parse_stored_stats(raw)
            if parsed is not None:
                return parsed
        except (
            FileNotFoundError,
            ValueError,
            RecursionError,
            UnicodeDecodeError,
            Failure,
            OSError,
        ):
            pass
        return _default_stored()

    def _write_unlocked(self, data):
        path = self.path
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            _check_regular_not_reparse(path)
        except FileNotFoundError:
            pass
        fd, temp = tempfile.mkstemp(
            dir=path.parent, prefix=".usage_stats-", suffix=".tmp"
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as stream:
                json.dump(data, stream, ensure_ascii=False)
                stream.flush()
                os.fsync(stream.fileno())
            for attempt in range(4):
                try:
                    os.replace(temp, path)
                    temp = None
                    return
                except PermissionError:
                    if attempt == 3:
                        raise
                    time.sleep(0.02)
        finally:
            if temp is not None:
                try:
                    os.unlink(temp)
                except OSError:
                    pass

    def get_stats(self):
        with self._lock:
            return _public_stats(self._read_unlocked())

    def set_sort_mode(self, payload):
        if type(payload) is not dict:
            raise Failure("INVALID_ARGUMENT", "排序模式参数无效")
        if payload.keys() != _SET_SORT_MODE_KEYS:
            raise Failure("INVALID_ARGUMENT", "排序模式参数无效")
        sort_mode = _validate_sort_mode(payload["sort_mode"])

        with self._lock:
            stored = self._read_unlocked()
            stored["sort_mode"] = sort_mode
            self._write_unlocked(stored)
            return _public_stats(stored)

    def clear_stats(self, payload=None):
        target_item_id = None
        if payload is not None:
            if type(payload) is not dict:
                raise Failure("INVALID_ARGUMENT", "清理使用统计参数无效")
            if not set(payload.keys()).issubset(_CLEAR_USAGE_KEYS):
                raise Failure("INVALID_ARGUMENT", "清理使用统计包含不支持的参数")
            if "item_id" in payload:
                raw_item_id = payload["item_id"]
                if not valid(raw_item_id):
                    raise Failure("INVALID_ARGUMENT", "条目 ID 无效")
                target_item_id = raw_item_id

        with self._lock:
            stored = self._read_unlocked()
            if target_item_id is None:
                stored["items"] = {}
            else:
                stored["items"].pop(target_item_id, None)
            self._write_unlocked(stored)
            return _public_stats(stored)

    def record_launches(self, item_ids):
        valid_ids = [iid for iid in item_ids if valid(iid)]
        if not valid_ids:
            return False
        with self._lock:
            now_ms = self._now_ms()
            stored = self._read_unlocked()
            items = stored["items"]
            for iid in valid_ids:
                existing = items.get(iid)
                prev_count = existing["launch_count"] if existing is not None else 0
                items[iid] = dict(
                    launch_count=prev_count + 1,
                    last_opened_at=now_ms,
                )
            self._write_unlocked(stored)
            return True

    def record_launches_safe(self, item_ids):
        try:
            return self.record_launches(item_ids)
        except Exception:
            return False

    def remove_items(self, item_ids):
        to_remove = {iid for iid in item_ids if valid(iid)}
        if not to_remove:
            return 0
        with self._lock:
            path = self.path
            try:
                _check_regular_not_reparse(path)
            except (FileNotFoundError, Failure, OSError):
                return 0
            stored = self._read_unlocked()
            removed = 0
            for iid in to_remove:
                if iid in stored["items"]:
                    del stored["items"][iid]
                    removed += 1
            if removed > 0:
                self._write_unlocked(stored)
            return removed
