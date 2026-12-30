"""Per-planet scene launch profiles and sequential safe group launcher."""
import json
import os
from pathlib import Path
import tempfile
import threading
import time

from .service import (
    Failure,
    MESSAGES,
    TARGET_ID_RE,
    _check_regular_not_reparse,
    valid,
)


LAUNCH_PROFILES_VERSION = 1
DEFAULT_DELAY_MS = 250
MIN_DELAY_MS = 0
MAX_DELAY_MS = 5000
MISSING_ITEM_MESSAGE = "目标文件或路径已失联"
BUSY_MESSAGE = MESSAGES["BUSY"]

_SET_PROFILE_KEYS = frozenset({"target_id", "item_ids", "delay_ms"})
_LAUNCH_GROUP_KEYS = frozenset({"target_id", "item_ids", "delay_ms"})
_STORED_ROOT_KEYS = frozenset({"version", "targets"})
_STORED_TARGET_KEYS = frozenset({"item_ids", "delay_ms"})


def _is_valid_target_id(value):
    return isinstance(value, str) and bool(TARGET_ID_RE.fullmatch(value))


def _validate_delay_ms(value):
    if type(value) is not int or not (MIN_DELAY_MS <= value <= MAX_DELAY_MS):
        raise Failure(
            "INVALID_ARGUMENT",
            f"启动间隔必须为 {MIN_DELAY_MS} 至 {MAX_DELAY_MS} 之间的整数毫秒",
        )
    return value


def _validate_item_ids(value):
    if type(value) is not list:
        raise Failure("INVALID_ARGUMENT", "启动条目列表必须为数组")
    deduped = []
    seen = set()
    for entry in value:
        if not valid(entry):
            raise Failure("INVALID_ARGUMENT", "启动条目列表中包含无效的条目 ID")
        if entry not in seen:
            seen.add(entry)
            deduped.append(entry)
    return deduped


def _default_stored():
    return dict(version=LAUNCH_PROFILES_VERSION, targets={})


def _parse_stored_profiles(raw):
    if type(raw) is not dict or raw.keys() != _STORED_ROOT_KEYS:
        return None
    if type(raw["version"]) is not int or raw["version"] != LAUNCH_PROFILES_VERSION:
        return None
    raw_targets = raw["targets"]
    if type(raw_targets) is not dict:
        return None

    targets = {}
    for target_id, cfg in raw_targets.items():
        if not _is_valid_target_id(target_id) or type(cfg) is not dict:
            return None
        if not set(cfg.keys()).issubset(_STORED_TARGET_KEYS) or "item_ids" not in cfg:
            return None
        raw_ids = cfg["item_ids"]
        if type(raw_ids) is not list:
            return None
        deduped = []
        seen = set()
        for item_id in raw_ids:
            if not valid(item_id):
                return None
            if item_id not in seen:
                seen.add(item_id)
                deduped.append(item_id)
        delay_ms = cfg.get("delay_ms", DEFAULT_DELAY_MS)
        if type(delay_ms) is not int or not (MIN_DELAY_MS <= delay_ms <= MAX_DELAY_MS):
            return None
        targets[target_id] = dict(item_ids=deduped, delay_ms=delay_ms)

    return dict(version=LAUNCH_PROFILES_VERSION, targets=targets)


def _public_profiles(stored):
    return dict(
        version=LAUNCH_PROFILES_VERSION,
        default_delay_ms=DEFAULT_DELAY_MS,
        targets={
            tid: dict(item_ids=list(cfg["item_ids"]), delay_ms=cfg["delay_ms"])
            for tid, cfg in stored["targets"].items()
        },
    )


def _sanitized_failure_message(exc):
    if isinstance(exc, PermissionError):
        return MESSAGES["ACCESS_DENIED"]
    if isinstance(exc, Failure):
        code = getattr(exc, "code", None) or str(exc)
        if code in MESSAGES:
            return getattr(exc, "message", None) or MESSAGES[code]
    return MESSAGES["LAUNCH_FAILED"]


class LaunchProfileManager:
    """Manages launch_profiles.json persistence and safe sequential planet launches."""

    def __init__(self, desktop, *, sleep=time.sleep):
        self._desktop = desktop
        self._sleep = sleep
        self._lock = threading.RLock()
        self._busy_lock = threading.Lock()

    @property
    def path(self):
        return Path(self._desktop.data_dir) / "launch_profiles.json"

    def _read_unlocked(self):
        try:
            _check_regular_not_reparse(self.path)
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            parsed = _parse_stored_profiles(raw)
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
            dir=path.parent, prefix=".launch_profiles-", suffix=".tmp"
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

    def get_profiles(self):
        with self._lock:
            return _public_profiles(self._read_unlocked())

    def set_profile(self, payload):
        if type(payload) is not dict:
            raise Failure("INVALID_ARGUMENT", "启动配置参数无效")
        if not set(payload.keys()).issubset(_SET_PROFILE_KEYS):
            raise Failure("INVALID_ARGUMENT", "启动配置包含不支持的参数")

        target_id = payload.get("target_id")
        if not _is_valid_target_id(target_id):
            raise Failure("INVALID_ARGUMENT", "星球标识无效")

        if "item_ids" not in payload:
            raise Failure("INVALID_ARGUMENT", "缺少启动条目列表参数")
        raw_item_ids = payload["item_ids"]

        if "delay_ms" in payload:
            delay_ms = _validate_delay_ms(payload["delay_ms"])
        else:
            delay_ms = DEFAULT_DELAY_MS

        if raw_item_ids is None:
            cleaned_ids = None
        else:
            cleaned_ids = _validate_item_ids(raw_item_ids)

        with self._desktop.lock:
            state = self._desktop._load()
            target_ids = {t["id"] for t in state["targets"]}
            if target_id not in target_ids:
                raise Failure("TARGET_NOT_FOUND", "目标星球不存在")
            if cleaned_ids is not None:
                assignments = state["assignments"]
                external_items = state["externalItems"]
                index = self._desktop.index
                for item_id in cleaned_ids:
                    if assignments.get(item_id) != target_id:
                        raise Failure(
                            "INVALID_ARGUMENT",
                            "包含不属于当前星球的条目，无法保存启动配置",
                        )
                    if index is not None and item_id not in index and item_id not in external_items:
                        raise Failure(
                            "INVALID_ARGUMENT",
                            "包含已不存在的条目，无法保存启动配置",
                        )

        with self._lock:
            stored = self._read_unlocked()
            if cleaned_ids is None:
                stored["targets"].pop(target_id, None)
                configured = False
                effective_delay = DEFAULT_DELAY_MS
                returned_ids = None
            else:
                stored["targets"][target_id] = dict(
                    item_ids=cleaned_ids,
                    delay_ms=delay_ms,
                )
                configured = True
                effective_delay = delay_ms
                returned_ids = list(cleaned_ids)
            self._write_unlocked(stored)
            return dict(
                target_id=target_id,
                configured=configured,
                item_ids=returned_ids,
                delay_ms=effective_delay,
                profiles=_public_profiles(stored),
            )

    def launch_target_group(self, payload):
        if type(payload) is not dict:
            raise Failure("INVALID_ARGUMENT", "场景启动参数无效")
        if not set(payload.keys()).issubset(_LAUNCH_GROUP_KEYS):
            raise Failure("INVALID_ARGUMENT", "场景启动包含不支持的参数")

        target_id = payload.get("target_id")
        if not _is_valid_target_id(target_id):
            raise Failure("INVALID_ARGUMENT", "星球标识无效")

        has_override_ids = "item_ids" in payload
        override_ids = _validate_item_ids(payload["item_ids"]) if has_override_ids else None

        has_override_delay = "delay_ms" in payload
        override_delay = (
            _validate_delay_ms(payload["delay_ms"]) if has_override_delay else None
        )

        with self._desktop.lock:
            self._desktop._require_ready()

        if not self._busy_lock.acquire(blocking=False):
            raise Failure("BUSY", BUSY_MESSAGE)

        try:
            workspace = self._desktop.scan()
            target_ids = {t["id"] for t in workspace["targets"]}
            if target_id not in target_ids:
                raise Failure("TARGET_NOT_FOUND", "目标星球不存在")

            target_items = [
                item for item in workspace["items"] if item.get("targetId") == target_id
            ]
            target_items_by_id = {item["id"]: item for item in target_items}

            with self._lock:
                saved_target = self._read_unlocked()["targets"].get(target_id)

            if has_override_delay:
                delay_ms = override_delay
            elif saved_target is not None:
                delay_ms = saved_target["delay_ms"]
            else:
                delay_ms = DEFAULT_DELAY_MS

            if has_override_ids:
                for item_id in override_ids:
                    if item_id not in target_items_by_id:
                        raise Failure(
                            "INVALID_ARGUMENT",
                            "包含不属于当前星球的条目，已拒绝启动",
                        )
                plan = [target_items_by_id[item_id] for item_id in override_ids]
            elif saved_target is not None:
                plan = [
                    target_items_by_id[item_id]
                    for item_id in saved_target["item_ids"]
                    if item_id in target_items_by_id
                ]
            else:
                plan = list(target_items)

            results = []
            launched = 0
            skipped_missing = 0
            failed = 0
            needs_delay = False

            for item in plan:
                item_id = item["id"]
                item_name = item["name"]
                if item.get("missing"):
                    skipped_missing += 1
                    results.append(
                        dict(
                            id=item_id,
                            name=item_name,
                            status="skipped_missing",
                            error=MISSING_ITEM_MESSAGE,
                        )
                    )
                    continue

                if needs_delay and delay_ms > 0:
                    self._sleep(delay_ms / 1000.0)
                    needs_delay = False

                try:
                    self._desktop.launch(item_id)
                except Failure as exc:
                    if getattr(exc, "code", None) == "ITEM_NOT_FOUND":
                        skipped_missing += 1
                        results.append(
                            dict(
                                id=item_id,
                                name=item_name,
                                status="skipped_missing",
                                error=MISSING_ITEM_MESSAGE,
                            )
                        )
                    else:
                        failed += 1
                        results.append(
                            dict(
                                id=item_id,
                                name=item_name,
                                status="failed",
                                error=_sanitized_failure_message(exc),
                            )
                        )
                except Exception as exc:
                    failed += 1
                    results.append(
                        dict(
                            id=item_id,
                            name=item_name,
                            status="failed",
                            error=_sanitized_failure_message(exc),
                        )
                    )
                else:
                    launched += 1
                    needs_delay = True
                    results.append(
                        dict(
                            id=item_id,
                            name=item_name,
                            status="launched",
                            error=None,
                        )
                    )

            return dict(
                target_id=target_id,
                total=len(plan),
                launched=launched,
                skipped_missing=skipped_missing,
                failed=failed,
                results=results,
            )
        finally:
            self._busy_lock.release()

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
            for cfg in stored["targets"].values():
                before = len(cfg["item_ids"])
                if before:
                    filtered = [iid for iid in cfg["item_ids"] if iid not in to_remove]
                    if len(filtered) != before:
                        cfg["item_ids"] = filtered
                        removed += before - len(filtered)
            if removed > 0:
                self._write_unlocked(stored)
            return removed
