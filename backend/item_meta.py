"""Per-item alias and note metadata stored independently in item_meta.json."""
import json
import os
from pathlib import Path
import tempfile
import threading
import time

from .service import Failure, _check_regular_not_reparse, valid


ITEM_META_VERSION = 1
MAX_ALIAS_LENGTH = 80
MAX_NOTE_LENGTH = 200

_SET_META_KEYS = frozenset({"item_id", "alias", "note"})
_STORED_ROOT_KEYS = frozenset({"version", "items"})
_STORED_ITEM_KEYS = frozenset({"alias", "note"})


def _validate_alias(value):
    if value is None:
        return ""
    if type(value) is not str:
        raise Failure("INVALID_ARGUMENT", "别名必须为字符串或空")
    cleaned = value.strip()
    if len(cleaned) > MAX_ALIAS_LENGTH:
        raise Failure("INVALID_ARGUMENT", f"别名长度不能超过 {MAX_ALIAS_LENGTH} 个字符")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in cleaned):
        raise Failure("INVALID_ARGUMENT", "别名包含非法控制字符")
    return cleaned


def _validate_note(value):
    if value is None:
        return ""
    if type(value) is not str:
        raise Failure("INVALID_ARGUMENT", "备注必须为字符串或空")
    cleaned = value.strip()
    if len(cleaned) > MAX_NOTE_LENGTH:
        raise Failure("INVALID_ARGUMENT", f"备注长度不能超过 {MAX_NOTE_LENGTH} 个字符")
    if any((ord(ch) < 32 and ch not in ("\n", "\r", "\t")) or ord(ch) == 127 for ch in cleaned):
        raise Failure("INVALID_ARGUMENT", "备注包含非法控制字符")
    return cleaned


def _default_stored():
    return dict(version=ITEM_META_VERSION, items={})


def _copy_items(items):
    return {
        item_id: dict(alias=entry["alias"], note=entry["note"])
        for item_id, entry in items.items()
    }


def _public_meta(stored):
    return dict(
        version=ITEM_META_VERSION,
        items=_copy_items(stored["items"]),
    )


def _parse_stored_meta(raw):
    if type(raw) is not dict or raw.keys() != _STORED_ROOT_KEYS:
        return None
    if type(raw["version"]) is not int or raw["version"] != ITEM_META_VERSION:
        return None
    raw_items = raw["items"]
    if type(raw_items) is not dict:
        return None

    items = {}
    for item_id, entry in raw_items.items():
        if not valid(item_id) or type(entry) is not dict:
            return None
        if not set(entry.keys()).issubset(_STORED_ITEM_KEYS):
            return None
        raw_alias = entry.get("alias", "")
        raw_note = entry.get("note", "")
        if type(raw_alias) is not str or type(raw_note) is not str:
            return None
        try:
            alias = _validate_alias(raw_alias)
            note = _validate_note(raw_note)
        except Failure:
            return None
        if alias or note:
            items[item_id] = dict(alias=alias, note=note)

    return dict(version=ITEM_META_VERSION, items=items)


class ItemMetaManager:
    """Manages item_meta.json persistence with zero-write defaults and safe degradation."""

    def __init__(self, data_dir):
        self._data_dir = data_dir
        self._lock = threading.RLock()

    @property
    def path(self):
        return Path(self._data_dir) / "item_meta.json"

    def _read_unlocked(self):
        try:
            _check_regular_not_reparse(self.path)
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            parsed = _parse_stored_meta(raw)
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
            dir=path.parent, prefix=".item_meta-", suffix=".tmp"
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

    def get_meta(self):
        with self._lock:
            return _public_meta(self._read_unlocked())

    def set_meta(self, payload):
        if type(payload) is not dict:
            raise Failure("INVALID_ARGUMENT", "条目元数据参数无效")
        if not set(payload.keys()).issubset(_SET_META_KEYS):
            raise Failure("INVALID_ARGUMENT", "条目元数据包含不支持的参数")

        item_id = payload.get("item_id")
        if not valid(item_id):
            raise Failure("INVALID_ARGUMENT", "条目 ID 无效")

        has_alias = "alias" in payload
        has_note = "note" in payload
        if not has_alias and not has_note:
            raise Failure("INVALID_ARGUMENT", "至少需要提供别名或备注参数")

        new_alias = _validate_alias(payload["alias"]) if has_alias else None
        new_note = _validate_note(payload["note"]) if has_note else None

        with self._lock:
            stored = self._read_unlocked()
            existing = stored["items"].get(item_id, {"alias": "", "note": ""})
            final_alias = new_alias if has_alias else existing["alias"]
            final_note = new_note if has_note else existing["note"]

            if not final_alias and not final_note:
                stored["items"].pop(item_id, None)
            else:
                stored["items"][item_id] = dict(alias=final_alias, note=final_note)

            self._write_unlocked(stored)
            return dict(
                item_id=item_id,
                alias=final_alias,
                note=final_note,
                items=_copy_items(stored["items"]),
            )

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
