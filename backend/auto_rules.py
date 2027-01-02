"""Lightweight auto-classification rules stored independently in auto_rules.json."""
import json
import os
from pathlib import Path
import re
import tempfile
import threading
import time
import uuid

from .service import (
    Failure,
    TARGET_ID_RE,
    _check_regular_not_reparse,
)


AUTO_RULES_VERSION = 1
MAX_AUTO_RULES = 64
MAX_RULE_NAME_LENGTH = 48
MAX_RULE_EXTENSIONS = 32
MAX_RULE_KEYWORDS = 32
MAX_KEYWORD_LENGTH = 48

RULE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
EXTENSION_RE = re.compile(r"^\.[a-z0-9]{1,16}$")
VALID_MATCH_MODES = frozenset({"any", "all"})

_STORED_ROOT_KEYS = frozenset({"version", "autoApplyOnNew", "rules"})
_RULE_KEYS = frozenset(
    {"id", "name", "enabled", "targetId", "extensions", "keywords", "matchMode"}
)
_SAVE_PAYLOAD_KEYS = frozenset({"autoApplyOnNew", "rules"})
_PREVIEW_PAYLOAD_KEYS = frozenset({"rules"})
_APPLY_PAYLOAD_KEYS = frozenset({"itemIds", "ruleId"})


def _has_control_chars(text):
    return any(ord(ch) < 32 or ord(ch) == 127 for ch in text)


def _validate_rule_id(value):
    if type(value) is not str or not RULE_ID_RE.fullmatch(value):
        raise Failure("INVALID_ARGUMENT", "规则 ID 格式无效")
    return value


def _validate_rule_name(value):
    if type(value) is not str:
        raise Failure("INVALID_ARGUMENT", "规则名称必须为字符串")
    cleaned = value.strip()
    if not (1 <= len(cleaned) <= MAX_RULE_NAME_LENGTH) or _has_control_chars(cleaned):
        raise Failure(
            "INVALID_ARGUMENT",
            f"规则名称长度必须为 1 至 {MAX_RULE_NAME_LENGTH} 个字符且不含控制字符",
        )
    return cleaned


def _validate_target_id(value):
    if type(value) is not str or not TARGET_ID_RE.fullmatch(value):
        raise Failure("INVALID_ARGUMENT", "目标星球 ID 格式无效")
    return value


def _validate_extensions(value):
    if type(value) is not list:
        raise Failure("INVALID_ARGUMENT", "扩展名列表必须为数组")
    if len(value) > MAX_RULE_EXTENSIONS:
        raise Failure(
            "INVALID_ARGUMENT",
            f"每条规则最多支持 {MAX_RULE_EXTENSIONS} 个扩展名",
        )
    deduped = []
    seen = set()
    for entry in value:
        if type(entry) is not str:
            raise Failure("INVALID_ARGUMENT", "扩展名必须为字符串")
        cleaned = entry.strip().lower()
        if not cleaned:
            raise Failure("INVALID_ARGUMENT", "扩展名不能为空")
        if not cleaned.startswith("."):
            cleaned = "." + cleaned
        if not EXTENSION_RE.fullmatch(cleaned):
            raise Failure("INVALID_ARGUMENT", "扩展名格式无效")
        if cleaned not in seen:
            seen.add(cleaned)
            deduped.append(cleaned)
    return deduped


def _validate_keywords(value):
    if type(value) is not list:
        raise Failure("INVALID_ARGUMENT", "关键词列表必须为数组")
    if len(value) > MAX_RULE_KEYWORDS:
        raise Failure(
            "INVALID_ARGUMENT",
            f"每条规则最多支持 {MAX_RULE_KEYWORDS} 个关键词",
        )
    deduped = []
    seen = set()
    for entry in value:
        if type(entry) is not str:
            raise Failure("INVALID_ARGUMENT", "关键词必须为字符串")
        cleaned = entry.strip()
        if not (1 <= len(cleaned) <= MAX_KEYWORD_LENGTH) or _has_control_chars(cleaned):
            raise Failure(
                "INVALID_ARGUMENT",
                f"关键词长度必须为 1 至 {MAX_KEYWORD_LENGTH} 个字符且不含控制字符",
            )
        key = cleaned.casefold()
        if key not in seen:
            seen.add(key)
            deduped.append(cleaned)
    return deduped


def _validate_match_mode(value):
    if type(value) is not str or value not in VALID_MATCH_MODES:
        raise Failure("INVALID_ARGUMENT", "匹配模式仅支持 any 或 all")
    return value


def _generate_rule_id(used_ids):
    candidate = f"rule-{uuid.uuid4().hex[:12]}"
    while candidate in used_ids:
        candidate = f"rule-{uuid.uuid4().hex[:12]}"
    return candidate


def validate_rules_list(raw_rules, *, existing_target_ids=None, generate_missing_ids=True):
    """Validate and normalize a full list of AutoClassifyRule entries atomically."""
    if type(raw_rules) is not list:
        raise Failure("INVALID_ARGUMENT", "规则列表必须为数组")
    if len(raw_rules) > MAX_AUTO_RULES:
        raise Failure(
            "INVALID_ARGUMENT",
            f"自动归类规则数量不能超过 {MAX_AUTO_RULES} 条",
        )

    explicit_ids = set()
    for raw in raw_rules:
        if type(raw) is not dict:
            raise Failure("INVALID_ARGUMENT", "规则条目必须为对象")
        if not set(raw.keys()).issubset(_RULE_KEYS):
            raise Failure("INVALID_ARGUMENT", "规则包含不支持的字段")
        if "id" in raw and raw["id"] is not None:
            rid = _validate_rule_id(raw["id"])
            if rid in explicit_ids:
                raise Failure("INVALID_ARGUMENT", "规则 ID 不能重复")
            explicit_ids.add(rid)

    used_ids = set(explicit_ids)
    normalized = []
    for raw in raw_rules:
        if "id" in raw and raw["id"] is not None:
            rule_id = raw["id"]
        else:
            if not generate_missing_ids:
                raise Failure("INVALID_ARGUMENT", "规则缺少有效 ID")
            rule_id = _generate_rule_id(used_ids)
            used_ids.add(rule_id)

        if "name" not in raw:
            raise Failure("INVALID_ARGUMENT", "规则缺少名称")
        name = _validate_rule_name(raw["name"])

        if "enabled" in raw:
            if type(raw["enabled"]) is not bool:
                raise Failure("INVALID_ARGUMENT", "规则启用标志必须为布尔值")
            enabled = raw["enabled"]
        else:
            enabled = True

        if "targetId" not in raw:
            raise Failure("INVALID_ARGUMENT", "规则缺少目标星球 ID")
        target_id = _validate_target_id(raw["targetId"])
        if existing_target_ids is not None and target_id not in existing_target_ids:
            raise Failure("TARGET_NOT_FOUND", "规则目标星球不存在")

        extensions = _validate_extensions(raw["extensions"]) if "extensions" in raw else []
        keywords = _validate_keywords(raw["keywords"]) if "keywords" in raw else []
        if not extensions and not keywords:
            raise Failure("INVALID_ARGUMENT", "每条规则至少需要配置一个扩展名或关键词")

        match_mode = (
            _validate_match_mode(raw["matchMode"]) if "matchMode" in raw else "any"
        )

        normalized.append(
            dict(
                id=rule_id,
                name=name,
                enabled=enabled,
                targetId=target_id,
                extensions=extensions,
                keywords=keywords,
                matchMode=match_mode,
            )
        )

    return normalized


def _default_stored():
    return dict(version=AUTO_RULES_VERSION, autoApplyOnNew=False, rules=[])


def _copy_rule(rule):
    return dict(
        id=rule["id"],
        name=rule["name"],
        enabled=rule["enabled"],
        targetId=rule["targetId"],
        extensions=list(rule["extensions"]),
        keywords=list(rule["keywords"]),
        matchMode=rule["matchMode"],
    )


def _public_config(stored):
    return dict(
        version=AUTO_RULES_VERSION,
        autoApplyOnNew=stored["autoApplyOnNew"],
        rules=[_copy_rule(r) for r in stored["rules"]],
        maxRules=MAX_AUTO_RULES,
    )


def _parse_stored_config(raw):
    if type(raw) is not dict or raw.keys() != _STORED_ROOT_KEYS:
        return None
    if type(raw["version"]) is not int or raw["version"] != AUTO_RULES_VERSION:
        return None
    if type(raw["autoApplyOnNew"]) is not bool:
        return None
    try:
        rules = validate_rules_list(
            raw["rules"], existing_target_ids=None, generate_missing_ids=False
        )
    except Failure:
        return None
    return dict(
        version=AUTO_RULES_VERSION,
        autoApplyOnNew=raw["autoApplyOnNew"],
        rules=rules,
    )


def _item_extensions(item):
    """Extract normalized matchable file extensions for a workspace item."""
    if item.get("kind") == "folder":
        return ()
    exts = []
    target_ext = item.get("targetExt")
    if isinstance(target_ext, str):
        norm = target_ext.strip().lower()
        if EXTENSION_RE.fullmatch(norm):
            exts.append(norm)
    name = item.get("name")
    if isinstance(name, str) and name:
        suffix = Path(name).suffix.lower()
        if EXTENSION_RE.fullmatch(suffix) and suffix not in exts:
            exts.append(suffix)
    return tuple(exts)


def _match_rule(item, rule, item_exts, haystacks):
    """Evaluate a single enabled rule against an item.

    Semantics:
    - Extension condition (active when rule['extensions'] is non-empty):
      matches if any extension in rule['extensions'] matches item_exts.
    - Keyword condition (active when rule['keywords'] is non-empty):
      matches if any keyword in rule['keywords'] is a case-insensitive substring
      of the item's name/filename or alias.
    - matchMode == 'any': satisfied if any active condition matches.
    - matchMode == 'all': satisfied only if all active (non-empty) conditions match.
    """
    rule_exts = rule["extensions"]
    rule_kws = rule["keywords"]

    matched_ext = None
    if rule_exts and item_exts:
        for ext in rule_exts:
            if ext in item_exts:
                matched_ext = ext
                break

    matched_kw = None
    if rule_kws:
        for kw in rule_kws:
            kw_folded = kw.casefold()
            if any(kw_folded in text for text in haystacks):
                matched_kw = kw
                break

    if rule["matchMode"] == "all":
        ext_ok = (matched_ext is not None) if rule_exts else True
        kw_ok = (matched_kw is not None) if rule_kws else True
        if not (ext_ok and kw_ok):
            return None
    else:
        if matched_ext is None and matched_kw is None:
            return None

    if matched_ext is not None and matched_kw is not None:
        return "both", f"{matched_ext} + {matched_kw}"
    if matched_ext is not None:
        return "extension", matched_ext
    return "keyword", matched_kw


def evaluate_rules(items, rules, valid_target_ids, meta_items=None):
    """Pure read-only evaluation of rules over unassigned non-missing workspace items."""
    active_rules = [
        r for r in rules if r["enabled"] and r["targetId"] in valid_target_ids
    ]
    suggestions = []
    total_unassigned = 0

    for item in items:
        if item.get("targetId") is not None or item.get("missing") is True:
            continue
        total_unassigned += 1
        if not active_rules:
            continue

        item_exts = _item_extensions(item)
        name_text = (item.get("name") or "").casefold()
        alias_text = ""
        if meta_items:
            meta = meta_items.get(item["id"])
            if isinstance(meta, dict):
                alias_text = (meta.get("alias") or "").casefold()
        haystacks = (name_text, alias_text) if alias_text else (name_text,)

        for rule in active_rules:
            matched = _match_rule(item, rule, item_exts, haystacks)
            if matched is not None:
                matched_by, matched_value = matched
                suggestions.append(
                    dict(
                        itemId=item["id"],
                        ruleId=rule["id"],
                        ruleName=rule["name"],
                        targetId=rule["targetId"],
                        matchedBy=matched_by,
                        matchedValue=matched_value,
                    )
                )
                break

    return dict(
        suggestions=suggestions,
        totalUnassigned=total_unassigned,
        matchedCount=len(suggestions),
    )


class AutoRulesManager:
    """Manages auto_rules.json persistence, preview, and atomic rule application."""

    def __init__(self, desktop, item_meta=None):
        self._desktop = desktop
        self._item_meta = item_meta
        self._lock = threading.RLock()

    @property
    def path(self):
        return Path(self._desktop.data_dir) / "auto_rules.json"

    def _read_unlocked(self):
        try:
            _check_regular_not_reparse(self.path)
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            parsed = _parse_stored_config(raw)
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
            dir=path.parent, prefix=".auto_rules-", suffix=".tmp"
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

    def _get_meta_items(self):
        if self._item_meta is None:
            return {}
        try:
            return self._item_meta.get_meta().get("items") or {}
        except Exception:
            return {}

    def get_rules(self):
        with self._lock:
            return _public_config(self._read_unlocked())

    def save_rules(self, payload):
        if type(payload) is not dict:
            raise Failure("INVALID_ARGUMENT", "自动归类规则参数无效")
        if not set(payload.keys()).issubset(_SAVE_PAYLOAD_KEYS):
            raise Failure("INVALID_ARGUMENT", "自动归类规则包含不支持的参数")
        if "rules" not in payload:
            raise Failure("INVALID_ARGUMENT", "缺少规则列表参数")
        if "autoApplyOnNew" in payload and type(payload["autoApplyOnNew"]) is not bool:
            raise Failure("INVALID_ARGUMENT", "新增自动归类开关必须为布尔值")

        # Validate structure/syntax first before acquiring desktop lock
        validate_rules_list(
            payload["rules"], existing_target_ids=None, generate_missing_ids=True
        )

        with self._desktop.lock:
            state = self._desktop._load()
            target_ids = {t["id"] for t in state["targets"]}
            normalized_rules = validate_rules_list(
                payload["rules"],
                existing_target_ids=target_ids,
                generate_missing_ids=True,
            )

            with self._lock:
                existing = self._read_unlocked()
                auto_apply = (
                    payload["autoApplyOnNew"]
                    if "autoApplyOnNew" in payload
                    else existing["autoApplyOnNew"]
                )
                stored = dict(
                    version=AUTO_RULES_VERSION,
                    autoApplyOnNew=auto_apply,
                    rules=normalized_rules,
                )
                self._write_unlocked(stored)
                config = _public_config(stored)

            if self._desktop.index is not None:
                snapshot = self._desktop._snapshot_from_cache(state)
                meta_items = self._get_meta_items()
                evaluated = evaluate_rules(
                    snapshot["items"], normalized_rules, target_ids, meta_items
                )
            else:
                evaluated = dict(suggestions=[], totalUnassigned=0, matchedCount=0)

            return dict(
                config=config,
                suggestions=evaluated["suggestions"],
                totalUnassigned=evaluated["totalUnassigned"],
                matchedCount=evaluated["matchedCount"],
            )

    def preview(self, payload=None):
        draft_rules = None
        if payload is not None:
            if type(payload) is not dict:
                raise Failure("INVALID_ARGUMENT", "自动归类预览参数无效")
            if not set(payload.keys()).issubset(_PREVIEW_PAYLOAD_KEYS):
                raise Failure("INVALID_ARGUMENT", "自动归类预览包含不支持的参数")
            if "rules" in payload and payload["rules"] is not None:
                draft_rules = validate_rules_list(
                    payload["rules"],
                    existing_target_ids=None,
                    generate_missing_ids=True,
                )

        with self._desktop.lock:
            self._desktop._require_ready()
            state = self._desktop._load()
            snapshot = self._desktop._snapshot_from_cache(state)
            target_ids = {t["id"] for t in state["targets"]}

            if draft_rules is not None:
                rules = draft_rules
            else:
                with self._lock:
                    rules = self._read_unlocked()["rules"]

            meta_items = self._get_meta_items()
            return evaluate_rules(snapshot["items"], rules, target_ids, meta_items)

    def apply(self, payload=None):
        requested_item_ids = None
        filter_rule_id = None
        if payload is not None:
            if type(payload) is not dict:
                raise Failure("INVALID_ARGUMENT", "执行自动归类参数无效")
            if not set(payload.keys()).issubset(_APPLY_PAYLOAD_KEYS):
                raise Failure("INVALID_ARGUMENT", "执行自动归类包含不支持的参数")
            if "itemIds" in payload and payload["itemIds"] is not None:
                raw_ids = payload["itemIds"]
                if type(raw_ids) is not list:
                    raise Failure("INVALID_ARGUMENT", "条目 ID 列表必须为数组")
                requested_item_ids = []
                seen = set()
                for entry in raw_ids:
                    if type(entry) is not str or not entry.strip():
                        raise Failure("INVALID_ARGUMENT", "条目 ID 列表包含非法元素")
                    cleaned = entry.strip()
                    if cleaned not in seen:
                        seen.add(cleaned)
                        requested_item_ids.append(cleaned)
            if "ruleId" in payload and payload["ruleId"] is not None:
                filter_rule_id = _validate_rule_id(payload["ruleId"])

        with self._desktop.lock:
            self._desktop._require_ready()
            state = self._desktop._load()
            snapshot_before = self._desktop._snapshot_from_cache(state)
            target_ids = {t["id"] for t in state["targets"]}

            with self._lock:
                rules = self._read_unlocked()["rules"]

            meta_items = self._get_meta_items()
            evaluated = evaluate_rules(
                snapshot_before["items"], rules, target_ids, meta_items
            )
            suggestions = evaluated["suggestions"]
            if filter_rule_id is not None:
                suggestions = [s for s in suggestions if s["ruleId"] == filter_rule_id]

            items_by_id = {item["id"]: item for item in snapshot_before["items"]}
            suggestion_by_item = {s["itemId"]: s for s in suggestions}
            assignments = state["assignments"]

            applied_ids = []
            skipped_ids = []
            dirty = False

            if requested_item_ids is not None:
                for item_id in requested_item_ids:
                    sug = suggestion_by_item.get(item_id)
                    if sug is None:
                        skipped_ids.append(item_id)
                        continue
                    live_item = items_by_id.get(item_id)
                    target_id = sug["targetId"]
                    if (
                        live_item is None
                        or live_item.get("missing") is True
                        or item_id in assignments
                        or target_id not in target_ids
                    ):
                        skipped_ids.append(item_id)
                        continue
                    assignments[item_id] = target_id
                    applied_ids.append(item_id)
                    dirty = True
            else:
                for sug in suggestions:
                    item_id = sug["itemId"]
                    live_item = items_by_id.get(item_id)
                    target_id = sug["targetId"]
                    if (
                        live_item is None
                        or live_item.get("missing") is True
                        or item_id in assignments
                        or target_id not in target_ids
                    ):
                        skipped_ids.append(item_id)
                        continue
                    assignments[item_id] = target_id
                    applied_ids.append(item_id)
                    dirty = True

            if dirty:
                self._desktop._save(state)
                snapshot = self._desktop._snapshot_from_cache(state)
            else:
                snapshot = snapshot_before

            return dict(
                appliedCount=len(applied_ids),
                appliedIds=applied_ids,
                skippedIds=skipped_ids,
                snapshot=snapshot,
            )

    def evaluate_auto_apply_candidates(self, items, valid_target_ids):
        """Evaluate saved rules for newly appearing desktop items when autoApplyOnNew is enabled.

        Caller MUST hold self._desktop.lock. Pure read-only; returns dict[itemId, targetId].
        """
        with self._lock:
            stored = self._read_unlocked()
            if not stored["autoApplyOnNew"] or not stored["rules"]:
                return {}
            rules = stored["rules"]

        meta_items = self._get_meta_items()
        evaluated = evaluate_rules(items, rules, valid_target_ids, meta_items)
        return {s["itemId"]: s["targetId"] for s in evaluated["suggestions"]}
