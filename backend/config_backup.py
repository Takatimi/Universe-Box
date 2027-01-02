"""Local JSON configuration backup, preview, and atomic import (UniverseBoxBackupV1)."""
from contextlib import ExitStack
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import shutil
import stat
import tempfile
import time

from . import __version__ as APP_VERSION
from .auto_rules import (
    AutoRulesManager,
    _parse_stored_config as _parse_auto_rules,
)
from .hotkey import (
    HotkeyManager,
    _valid_stored_config as _parse_hotkey,
)
from .item_meta import (
    ItemMetaManager,
    _parse_stored_meta as _parse_item_meta,
)
from .launch_profiles import (
    LaunchProfileManager,
    _parse_stored_profiles as _parse_launch_profiles,
)
from .scan_index import validate_bindings
from .service import (
    CATEGORIES,
    Failure,
    MAX_TARGETS,
    SCHEMA_VERSION,
    TARGET_ID_RE,
    _check_regular_not_reparse,
    _default_state,
    _is_int,
    _norm_path_key,
    _normalize_external_path,
    _sanitize_ext,
    _validate_tree,
    external_identity,
    valid,
)
from .settings import (
    DEFAULTS as APPEARANCE_DEFAULTS,
    Settings,
    valid_appearance,
)
from .usage_stats import (
    UsageStatsManager,
    _parse_stored_stats as _parse_usage_stats,
)


BACKUP_FORMAT = "universe-box-backup"
BACKUP_VERSION = 1
MAX_BACKUP_BYTES = 4 * 1024 * 1024
PRE_IMPORT_BACKUP_DIRNAME = ".pre-import-backup"

ALL_SECTIONS = (
    "workspace",
    "appearance",
    "hotkey",
    "launchProfiles",
    "itemMeta",
    "autoRules",
    "usageStats",
)
ALL_SECTIONS_SET = frozenset(ALL_SECTIONS)
DEFAULT_EXPORT_SECTIONS = (
    "workspace",
    "appearance",
    "hotkey",
    "launchProfiles",
    "itemMeta",
    "autoRules",
)

SECTION_FILENAMES = {
    "workspace": "workspace.json",
    "appearance": "appearance.json",
    "hotkey": "hotkey.json",
    "launchProfiles": "launch_profiles.json",
    "itemMeta": "item_meta.json",
    "autoRules": "auto_rules.json",
    "usageStats": "usage_stats.json",
}
_PROTECTED_INTERNAL_FILES = frozenset(SECTION_FILENAMES.values()) | frozenset({"assignments.json"})

_TOP_LEVEL_KEYS = frozenset({"format", "backupVersion", "appVersion", "exportedAt", "sections"})
_EXPORT_PAYLOAD_KEYS = frozenset({"path", "includeUsageStats", "sections"})
_PICK_IMPORT_PAYLOAD_KEYS = frozenset({"path"})
_IMPORT_PAYLOAD_KEYS = frozenset({"path", "sections"})

_WORKSPACE_KEYS = frozenset(
    {
        "schemaVersion",
        "targets",
        "assignments",
        "pinnedItems",
        "nextPinOrder",
        "externalItems",
        "desktopBindings",
    }
)
_TARGET_KEYS = frozenset(
    {
        "id",
        "name",
        "role",
        "parentId",
        "order",
        "pinned",
        "orbitIndex",
        "orbitRadius",
        "orbitSpeed",
        "planetTheme",
    }
)
_EXTERNAL_ITEM_KEYS = frozenset({"path", "name", "kind", "category", "targetExt"})
_APPEARANCE_KEYS = frozenset(APPEARANCE_DEFAULTS.keys())
_APPEARANCE_ALLOWED_IMPORT_KEYS = _APPEARANCE_KEYS | frozenset({"launchOnLogin"})

_DRIVE_ABS_RE = re.compile(r"^[A-Za-z]:[\\/]")
_RESERVED_DEVICE_NAMES = frozenset(
    {"CON", "PRN", "AUX", "NUL"}
    | {f"COM{i}" for i in range(1, 10)}
    | {f"LPT{i}" for i in range(1, 10)}
)


def _has_control_chars(text):
    return any(ord(ch) < 32 or ord(ch) == 127 for ch in text)


def _is_reparse_or_link(st):
    return bool(
        (getattr(st, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)
        or stat.S_ISLNK(st.st_mode)
    )


def _has_reserved_device_component(parts):
    for part in parts:
        if not part:
            continue
        if ":" in part:
            return True
        base = part.split(".", 1)[0].rstrip(" .").upper()
        if base in _RESERVED_DEVICE_NAMES:
            return True
    return False


def _has_traversal_segment(raw):
    cleaned = raw[4:] if raw.lower().startswith("\\\\?\\") else raw
    segments = re.split(r"[\\/]+", cleaned)
    return any(seg == ".." for seg in segments)


def _strip_extended_drive_prefix(raw):
    lower = raw.lower()
    if lower.startswith("\\\\?\\unc\\") or lower.startswith("\\\\.\\"):
        return None
    if lower.startswith("\\\\?\\"):
        stripped = raw[4:]
        if stripped.startswith("\\"):
            return None
        return stripped
    if raw.startswith("\\\\"):
        return None
    return raw


def _validate_backup_path(raw_path, *, must_exist=False, data_dir=None, for_write=False):
    """Validate a local .json backup file path, rejecting symlinks, device names, UNC, and traversal."""
    if type(raw_path) is not str or not raw_path.strip():
        raise Failure("INVALID_ARGUMENT", "备份文件路径无效")
    if _has_control_chars(raw_path):
        raise Failure("INVALID_ARGUMENT", "备份文件路径包含非法字符")
    if "://" in raw_path:
        raise Failure("INVALID_ARGUMENT", "不支持协议或远程路径")
    if _has_traversal_segment(raw_path):
        raise Failure("INVALID_ARGUMENT", "备份文件路径不允许包含越界目录引用")

    stripped = _strip_extended_drive_prefix(raw_path)
    if stripped is None or not _DRIVE_ABS_RE.match(stripped):
        raise Failure("INVALID_ARGUMENT", "仅支持本地绝对文件路径")

    try:
        path = _normalize_external_path(stripped)
    except ValueError:
        raise Failure("INVALID_ARGUMENT", "仅支持本地绝对文件路径") from None

    name = path.name
    if not name or name != name.rstrip(" .") or path.suffix.lower() != ".json" or not path.stem or path.stem.rstrip(" .") == "":
        raise Failure("INVALID_ARGUMENT", "备份文件必须为有效的 .json 文件")

    # parts[0] is drive root (e.g. 'C:\\'); inspect all path components after drive root.
    if _has_reserved_device_component(path.parts[1:]):
        raise Failure("INVALID_ARGUMENT", "备份路径包含受限设备名或非法字符")

    parent = path.parent
    if for_write and data_dir is not None:
        norm_target = _norm_path_key(path)
        data_root = Path(data_dir)
        norm_data = _norm_path_key(data_root)
        norm_cache = _norm_path_key(data_root / "cache")
        norm_pre = _norm_path_key(data_root / PRE_IMPORT_BACKUP_DIRNAME)
        if (
            norm_target.startswith(norm_cache + "\\")
            or norm_target == norm_cache
            or norm_target.startswith(norm_pre + "\\")
            or norm_target == norm_pre
        ):
            raise Failure("INVALID_ARGUMENT", "不能导出到应用内部缓存或预备份目录")
        if _norm_path_key(parent) == norm_data and name.lower() in _PROTECTED_INTERNAL_FILES:
            raise Failure("INVALID_ARGUMENT", "不能直接覆盖应用内部配置文件")

    try:
        parent_st = parent.lstat()
    except FileNotFoundError:
        raise Failure("IO_ERROR", "备份文件所在目录不存在") from None
    except PermissionError:
        raise Failure("ACCESS_DENIED") from None
    except OSError:
        raise Failure("IO_ERROR", "无法访问备份文件所在目录") from None

    if _is_reparse_or_link(parent_st):
        raise Failure("INVALID_ARGUMENT", "不支持符号链接或重解析点目录")
    if not stat.S_ISDIR(parent_st.st_mode):
        raise Failure("INVALID_ARGUMENT", "备份文件父路径不是有效目录")

    # Reject symlink/reparse point ancestors up to drive root.
    cur = parent.parent
    while cur != cur.parent:
        try:
            anc_st = cur.lstat()
        except OSError:
            break
        if _is_reparse_or_link(anc_st):
            raise Failure("INVALID_ARGUMENT", "不支持符号链接或重解析点目录")
        cur = cur.parent

    try:
        st = path.lstat()
    except FileNotFoundError:
        if must_exist:
            raise Failure("IO_ERROR", "备份文件不存在或无法读取") from None
        st = None
    except PermissionError:
        raise Failure("ACCESS_DENIED") from None
    except OSError:
        raise Failure("IO_ERROR", "无法访问备份文件") from None

    if st is not None:
        if _is_reparse_or_link(st):
            raise Failure("INVALID_ARGUMENT", "不支持符号链接或重解析点文件")
        if not stat.S_ISREG(st.st_mode):
            raise Failure("INVALID_ARGUMENT", "备份路径必须为常规文件")

    return path


def _validate_external_item_path(raw):
    """Validate an external item path inside a backup workspace section."""
    if type(raw) is not str or not raw.strip():
        raise ValueError("empty external path")
    if _has_control_chars(raw):
        raise ValueError("control chars in external path")
    if "://" in raw:
        raise ValueError("protocol URI rejected")
    if _has_traversal_segment(raw):
        raise ValueError("traversal in external path")

    stripped = _strip_extended_drive_prefix(raw)
    if stripped is None or not _DRIVE_ABS_RE.match(stripped):
        raise ValueError("non-local or scheme path rejected")

    path = _normalize_external_path(stripped)
    if _has_reserved_device_component(path.parts[1:]):
        raise ValueError("reserved device name in external path")
    return path


def _reject_json_constant(token):
    raise ValueError(f"non-standard JSON constant: {token}")


def _validate_iso_timestamp(value):
    if type(value) is not str:
        return None
    cleaned = value.strip()
    if not cleaned or len(cleaned) > 64 or _has_control_chars(cleaned):
        return None
    candidate = cleaned[:-1] + "+00:00" if cleaned.endswith("Z") else cleaned
    try:
        dt = datetime.fromisoformat(candidate)
    except ValueError:
        return None
    if dt.tzinfo is None:
        return None
    return cleaned


def _format_utc_iso(dt):
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _parse_workspace_section(raw, warnings):
    if type(raw) is not dict:
        raise Failure("INVALID_BACKUP", "备份中的工作区数据格式无效")
    if not set(raw.keys()).issubset(_WORKSPACE_KEYS):
        raise Failure("INVALID_BACKUP", "备份中的工作区包含不支持的字段")

    sv = raw.get("schemaVersion")
    if not _is_int(sv) or not (1 <= sv <= SCHEMA_VERSION):
        raise Failure("INVALID_BACKUP", f"不支持的工作区版本（仅支持 schemaVersion <= {SCHEMA_VERSION}）")

    raw_targets = raw.get("targets")
    if type(raw_targets) is not list or not raw_targets or len(raw_targets) > MAX_TARGETS:
        raise Failure("INVALID_BACKUP", f"备份中的星球数量无效（需为 1 至 {MAX_TARGETS} 个）")

    prepared_targets = []
    for idx, entry in enumerate(raw_targets):
        if type(entry) is not dict:
            raise Failure("INVALID_BACKUP", "备份中的星球条目格式无效")
        if not set(entry.keys()).issubset(_TARGET_KEYS):
            raise Failure("INVALID_BACKUP", "备份中的星球包含不支持的字段")
        item = dict(entry)
        if sv == 1:
            tid = item.get("id")
            if "role" not in item:
                item["role"] = "main" if tid == "main" else "satellite"
            if "parentId" not in item:
                item["parentId"] = None if item["role"] == "main" else "main"
            if "order" not in item:
                item["order"] = idx
            if "pinned" not in item:
                item["pinned"] = False
        prepared_targets.append(item)

    try:
        targets = _validate_tree(prepared_targets)
    except ValueError as exc:
        raise Failure("INVALID_BACKUP", f"备份中的星球结构无效（{exc}）") from None

    target_ids = {t["id"] for t in targets}

    raw_assignments = raw.get("assignments", {})
    if type(raw_assignments) is not dict:
        raise Failure("INVALID_BACKUP", "备份中的归类映射格式无效")
    assignments = {}
    for k, v in raw_assignments.items():
        if not valid(k) or type(v) is not str or v not in target_ids:
            raise Failure("INVALID_BACKUP", "备份中的归类映射包含无效条目或不存在的星球")
        assignments[k] = v

    raw_pinned = raw.get("pinnedItems", {})
    if type(raw_pinned) is not dict:
        raise Failure("INVALID_BACKUP", "备份中的置顶数据格式无效")
    pinned_items = {}
    max_pin = -1
    for k, v in raw_pinned.items():
        if not valid(k) or not _is_int(v) or v < 0:
            raise Failure("INVALID_BACKUP", "备份中的置顶条目格式无效")
        pinned_items[k] = v
        if v > max_pin:
            max_pin = v

    if "nextPinOrder" in raw:
        raw_next_pin = raw["nextPinOrder"]
        if not _is_int(raw_next_pin) or raw_next_pin < 0:
            raise Failure("INVALID_BACKUP", "备份中的置顶序号格式无效")
        next_pin = max(raw_next_pin, max_pin + 1)
    else:
        next_pin = max_pin + 1

    raw_ext = raw.get("externalItems", {})
    if type(raw_ext) is not dict:
        raise Failure("INVALID_BACKUP", "备份中的外部项数据格式无效")
    external_items = {}
    missing_external_count = 0
    for k, meta in raw_ext.items():
        if not valid(k) or type(meta) is not dict:
            raise Failure("INVALID_BACKUP", "备份中的外部项格式无效")
        if not set(meta.keys()).issubset(_EXTERNAL_ITEM_KEYS):
            raise Failure("INVALID_BACKUP", "备份中的外部项包含不支持的字段")
        try:
            epath = _validate_external_item_path(meta.get("path"))
        except ValueError:
            raise Failure("INVALID_BACKUP", "备份中的外部项路径包含不安全协议或非法路径") from None

        ename = meta.get("name")
        ekind = meta.get("kind")
        if (
            type(ename) is not str
            or not ename
            or len(ename) > 255
            or _has_control_chars(ename)
            or "/" in ename
            or "\\" in ename
            or ename in (".", "..")
            or ekind not in ("file", "folder", "shortcut")
        ):
            raise Failure("INVALID_BACKUP", "备份中的外部项元数据无效")

        entry = dict(path=str(epath), name=ename, kind=ekind)
        if "category" in meta and meta["category"] is not None:
            if meta["category"] not in CATEGORIES:
                raise Failure("INVALID_BACKUP", "备份中的外部项分类无效")
            entry["category"] = meta["category"]
        if "targetExt" in meta:
            tex = meta["targetExt"]
            if tex is not None and _sanitize_ext(tex) != tex:
                raise Failure("INVALID_BACKUP", "备份中的外部项扩展名无效")
            entry["targetExt"] = tex

        # Read-only existence probe to warn user about missing paths without failing import.
        try:
            external_identity(epath)
        except (Failure, OSError):
            missing_external_count += 1

        external_items[k] = entry

    if "desktopBindings" in raw:
        try:
            validate_bindings(raw["desktopBindings"])
        except ValueError:
            raise Failure("INVALID_BACKUP", "备份中的桌面绑定数据无效") from None

    if sv < SCHEMA_VERSION:
        warnings.append(f"工作区备份版本为 v{sv}，导入时将自动规范化为 v{SCHEMA_VERSION}")
    if missing_external_count > 0:
        warnings.append(f"包含 {missing_external_count} 个本机不可访问的外部路径，导入后将标记为失联")

    return dict(
        schemaVersion=SCHEMA_VERSION,
        targets=targets,
        assignments=assignments,
        pinnedItems=pinned_items,
        nextPinOrder=next_pin,
        externalItems=external_items,
    )


def _parse_appearance_section(raw, warnings):
    if type(raw) is not dict:
        raise Failure("INVALID_BACKUP", "备份中的外观配置格式无效")
    keys = set(raw.keys())
    if not keys.issubset(_APPEARANCE_ALLOWED_IMPORT_KEYS) or not _APPEARANCE_KEYS.issubset(keys):
        raise Failure("INVALID_BACKUP", "备份中的外观配置缺少必要字段或包含非法字段")
    if "launchOnLogin" in raw:
        if type(raw["launchOnLogin"]) is not bool:
            raise Failure("INVALID_BACKUP", "备份中的开机自启字段类型无效")
        warnings.append("已忽略备份中的开机自启设置，将保留当前本机自启状态")
    visual = {k: raw[k] for k in _APPEARANCE_KEYS}
    if not valid_appearance(visual):
        raise Failure("INVALID_BACKUP", "备份中的外观配置值无效")
    return visual


def _parse_hotkey_section(raw):
    parsed = _parse_hotkey(raw)
    if parsed is None:
        raise Failure("INVALID_BACKUP", "备份中的快捷键配置无效")
    return parsed


def _parse_launch_profiles_section(raw):
    parsed = _parse_launch_profiles(raw)
    if parsed is None:
        raise Failure("INVALID_BACKUP", "备份中的启动方案配置无效")
    return parsed


def _parse_item_meta_section(raw):
    parsed = _parse_item_meta(raw)
    if parsed is None:
        raise Failure("INVALID_BACKUP", "备份中的条目别名备注配置无效")
    return parsed


def _parse_auto_rules_section(raw):
    parsed = _parse_auto_rules(raw)
    if parsed is None:
        raise Failure("INVALID_BACKUP", "备份中的自动归类规则配置无效")
    return parsed


def _parse_usage_stats_section(raw):
    parsed = _parse_usage_stats(raw)
    if parsed is None:
        raise Failure("INVALID_BACKUP", "备份中的使用统计配置无效")
    return parsed


def _build_summary(sections):
    ws = sections.get("workspace")
    auto_rules = sections.get("autoRules")
    launch_profiles = sections.get("launchProfiles")
    item_meta = sections.get("itemMeta")
    usage_stats = sections.get("usageStats")

    if isinstance(ws, dict):
        target_count = len(ws.get("targets") or ())
        assignment_count = len(ws.get("assignments") or {})
        pinned_items_count = len(ws.get("pinnedItems") or {})
        pinned_targets_count = sum(1 for t in (ws.get("targets") or ()) if t.get("pinned") is True)
        pinned_count = pinned_items_count + pinned_targets_count
        external_count = len(ws.get("externalItems") or {})
    else:
        target_count = 0
        assignment_count = 0
        pinned_count = 0
        external_count = 0

    return dict(
        targetCount=target_count,
        assignmentCount=assignment_count,
        pinnedCount=pinned_count,
        externalCount=external_count,
        ruleCount=len(auto_rules["rules"]) if isinstance(auto_rules, dict) else 0,
        launchProfileCount=len(launch_profiles["targets"]) if isinstance(launch_profiles, dict) else 0,
        itemMetaCount=len(item_meta["items"]) if isinstance(item_meta, dict) else 0,
        usageStatsCount=len(usage_stats["items"]) if isinstance(usage_stats, dict) else 0,
        hasAppearance="appearance" in sections,
        hasHotkey="hotkey" in sections,
    )


def _read_and_validate_backup(path):
    """Strictly read-only parse & validate a UniverseBoxBackupV1 JSON file."""
    try:
        st = path.lstat()
    except FileNotFoundError:
        raise Failure("IO_ERROR", "备份文件不存在或无法读取") from None
    except PermissionError:
        raise Failure("ACCESS_DENIED") from None
    except OSError:
        raise Failure("IO_ERROR", "无法读取备份文件") from None

    if _is_reparse_or_link(st):
        raise Failure("INVALID_ARGUMENT", "不支持符号链接或重解析点文件")
    if not stat.S_ISREG(st.st_mode):
        raise Failure("INVALID_ARGUMENT", "备份路径必须为常规文件")
    if st.st_size > MAX_BACKUP_BYTES:
        raise Failure("BACKUP_TOO_LARGE")

    try:
        with path.open("rb") as fh:
            raw_bytes = fh.read(MAX_BACKUP_BYTES + 1)
    except PermissionError:
        raise Failure("ACCESS_DENIED") from None
    except OSError:
        raise Failure("IO_ERROR", "无法读取备份文件") from None

    if len(raw_bytes) > MAX_BACKUP_BYTES:
        raise Failure("BACKUP_TOO_LARGE")

    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise Failure("INVALID_BACKUP", "备份文件不是有效的 UTF-8 编码") from None

    try:
        obj = json.loads(text, parse_constant=_reject_json_constant)
    except (ValueError, RecursionError):
        raise Failure("INVALID_BACKUP", "备份文件不是有效的 JSON 格式") from None

    if type(obj) is not dict or set(obj.keys()) != _TOP_LEVEL_KEYS:
        raise Failure("INVALID_BACKUP", "备份文件顶层结构无效")
    if obj["format"] != BACKUP_FORMAT:
        raise Failure("INVALID_BACKUP", "不是受支持的 Universe Box 备份文件")
    if not _is_int(obj["backupVersion"]) or obj["backupVersion"] != BACKUP_VERSION:
        raise Failure("INVALID_BACKUP", "备份文件版本不兼容")

    raw_app_ver = obj["appVersion"]
    if type(raw_app_ver) is not str or not (1 <= len(raw_app_ver.strip()) <= 64) or _has_control_chars(raw_app_ver):
        raise Failure("INVALID_BACKUP", "备份文件应用版本字段无效")
    app_version = raw_app_ver.strip()

    exported_at = _validate_iso_timestamp(obj["exportedAt"])
    if exported_at is None:
        raise Failure("INVALID_BACKUP", "备份文件导出时间格式无效")

    raw_sections = obj["sections"]
    if type(raw_sections) is not dict or not raw_sections:
        raise Failure("INVALID_BACKUP", "备份文件缺少有效配置分区")
    if not set(raw_sections.keys()).issubset(ALL_SECTIONS_SET):
        raise Failure("INVALID_BACKUP", "备份文件包含不支持的配置分区")

    warnings = []
    parsed_sections = {}
    if "workspace" in raw_sections:
        parsed_sections["workspace"] = _parse_workspace_section(raw_sections["workspace"], warnings)
    if "appearance" in raw_sections:
        parsed_sections["appearance"] = _parse_appearance_section(raw_sections["appearance"], warnings)
    if "hotkey" in raw_sections:
        parsed_sections["hotkey"] = _parse_hotkey_section(raw_sections["hotkey"])
    if "launchProfiles" in raw_sections:
        parsed_sections["launchProfiles"] = _parse_launch_profiles_section(raw_sections["launchProfiles"])
    if "itemMeta" in raw_sections:
        parsed_sections["itemMeta"] = _parse_item_meta_section(raw_sections["itemMeta"])
    if "autoRules" in raw_sections:
        parsed_sections["autoRules"] = _parse_auto_rules_section(raw_sections["autoRules"])
    if "usageStats" in raw_sections:
        parsed_sections["usageStats"] = _parse_usage_stats_section(raw_sections["usageStats"])

    available_sections = [name for name in ALL_SECTIONS if name in parsed_sections]
    return dict(
        backupVersion=BACKUP_VERSION,
        appVersion=app_version,
        exportedAt=exported_at,
        availableSections=available_sections,
        sections=parsed_sections,
        summary=_build_summary(parsed_sections),
        warnings=warnings,
    )


def _atomic_write_bytes(path, payload_bytes, *, prefix=".ubox-"):
    """Write bytes atomically via same-directory temp file + fsync + os.replace."""
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        st = path.lstat()
    except FileNotFoundError:
        st = None
    if st is not None:
        if _is_reparse_or_link(st) or not stat.S_ISREG(st.st_mode):
            raise Failure("IO_ERROR", "目标配置文件不是常规文件")

    fd, temp_name = tempfile.mkstemp(dir=path.parent, prefix=prefix, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(payload_bytes)
            stream.flush()
            os.fsync(stream.fileno())
        for attempt in range(4):
            try:
                os.replace(temp_name, path)
                temp_name = None
                return
            except PermissionError:
                if attempt == 3:
                    raise
                time.sleep(0.02)
    finally:
        if temp_name is not None:
            try:
                os.unlink(temp_name)
            except OSError:
                pass


def _atomic_write_json(path, data, *, indent=None, prefix=".ubox-"):
    if indent is None:
        text = json.dumps(data, ensure_ascii=False)
    else:
        text = json.dumps(data, ensure_ascii=False, indent=indent) + "\n"
    encoded = text.encode("utf-8")
    _atomic_write_bytes(path, encoded, prefix=prefix)
    return len(encoded)


def _validate_requested_sections(raw_sections, *, label):
    if type(raw_sections) is not list or not raw_sections:
        raise Failure("INVALID_ARGUMENT", f"{label}分区列表必须为非空数组")
    deduped = []
    seen = set()
    for entry in raw_sections:
        if type(entry) is not str or entry not in ALL_SECTIONS_SET:
            raise Failure("INVALID_ARGUMENT", f"{label}包含不支持的配置分区")
        if entry not in seen:
            seen.add(entry)
            deduped.append(entry)
    return deduped


def _unwrap_dialog_path(selected):
    if selected is None:
        return None
    if type(selected) is str:
        return selected if selected.strip() else None
    if isinstance(selected, (list, tuple)):
        if not selected:
            return None
        first = selected[0]
        if type(first) is str and first.strip():
            return first
        return None
    return None


class ConfigBackupManager:
    """Manages local JSON configuration export, read-only import preview, and atomic restore."""

    def __init__(
        self,
        desktop,
        *,
        settings=None,
        hotkey=None,
        launch_profiles=None,
        item_meta=None,
        auto_rules=None,
        usage_stats=None,
        file_dialog=None,
        clock=None,
        app_version=None,
    ):
        self._desktop = desktop
        self._settings = settings if settings is not None else Settings(desktop.data_dir)
        self._hotkey = hotkey if hotkey is not None else HotkeyManager(desktop.data_dir)
        self._launch_profiles = (
            launch_profiles
            if launch_profiles is not None
            else LaunchProfileManager(desktop)
        )
        self._item_meta = (
            item_meta
            if item_meta is not None
            else ItemMetaManager(desktop.data_dir)
        )
        self._auto_rules = (
            auto_rules
            if auto_rules is not None
            else AutoRulesManager(desktop, item_meta=self._item_meta)
        )
        self._usage_stats = (
            usage_stats
            if usage_stats is not None
            else UsageStatsManager(desktop.data_dir)
        )
        self._file_dialog = file_dialog
        self._clock = clock if clock is not None else (lambda: datetime.now(timezone.utc))
        self._app_version = app_version if app_version is not None else APP_VERSION

    @property
    def data_dir(self):
        return Path(self._desktop.data_dir)

    @property
    def pre_import_backup_dir(self):
        return self.data_dir / PRE_IMPORT_BACKUP_DIRNAME

    def _now_utc(self):
        dt = self._clock()
        if dt.tzinfo is None:
            return dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)

    def _read_workspace_readonly(self):
        """Read workspace state strictly read-only without triggering legacy migration writes."""
        try:
            _check_regular_not_reparse(self._desktop.file)
            obj = json.loads(self._desktop.file.read_text(encoding="utf-8"))
            state = self._desktop._validate_state(obj)
        except FileNotFoundError:
            try:
                legacy = self._desktop._load_legacy_assignments()
            except FileNotFoundError:
                state = _default_state()
            else:
                state = _default_state()
                state["assignments"] = legacy
        except (Failure, ValueError, RecursionError, UnicodeDecodeError):
            raise Failure("IO_ERROR", "工作区配置已损坏，无法读取") from None
        return state

    def _export_workspace_section(self):
        state = self._read_workspace_readonly()
        # Exclude machine-local desktopBindings and cache/desktop-v1.json from portable backups.
        return dict(
            schemaVersion=SCHEMA_VERSION,
            targets=[dict(t) for t in state["targets"]],
            assignments=dict(state["assignments"]),
            pinnedItems=dict(state["pinnedItems"]),
            nextPinOrder=state["nextPinOrder"],
            externalItems={k: dict(v) for k, v in state["externalItems"].items()},
        )

    def _read_sections_readonly(self, section_names):
        """Read requested configuration sections strictly read-only with zero disk writes."""
        out = {}
        for name in section_names:
            if name == "workspace":
                out["workspace"] = self._export_workspace_section()
            elif name == "appearance":
                with self._settings.lock:
                    out["appearance"] = dict(self._settings._read())
            elif name == "hotkey":
                with self._hotkey._lock:
                    out["hotkey"] = dict(self._hotkey._read_config())
            elif name == "launchProfiles":
                with self._launch_profiles._lock:
                    stored = self._launch_profiles._read_unlocked()
                    out["launchProfiles"] = dict(
                        version=stored["version"],
                        targets={
                            tid: dict(item_ids=list(cfg["item_ids"]), delay_ms=cfg["delay_ms"])
                            for tid, cfg in stored["targets"].items()
                        },
                    )
            elif name == "itemMeta":
                with self._item_meta._lock:
                    stored = self._item_meta._read_unlocked()
                    out["itemMeta"] = dict(
                        version=stored["version"],
                        items={
                            iid: dict(alias=entry["alias"], note=entry["note"])
                            for iid, entry in stored["items"].items()
                        },
                    )
            elif name == "autoRules":
                with self._auto_rules._lock:
                    stored = self._auto_rules._read_unlocked()
                    out["autoRules"] = dict(
                        version=stored["version"],
                        autoApplyOnNew=stored["autoApplyOnNew"],
                        rules=[
                            dict(
                                id=r["id"],
                                name=r["name"],
                                enabled=r["enabled"],
                                targetId=r["targetId"],
                                extensions=list(r["extensions"]),
                                keywords=list(r["keywords"]),
                                matchMode=r["matchMode"],
                            )
                            for r in stored["rules"]
                        ],
                    )
            elif name == "usageStats":
                with self._usage_stats._lock:
                    stored = self._usage_stats._read_unlocked()
                    out["usageStats"] = dict(
                        version=stored["version"],
                        sort_mode=stored["sort_mode"],
                        items={
                            iid: dict(
                                launch_count=entry["launch_count"],
                                last_opened_at=entry["last_opened_at"],
                            )
                            for iid, entry in stored["items"].items()
                        },
                    )
        return out

    def _build_backup_document(self, section_names, now_dt):
        exported_at = _format_utc_iso(now_dt)
        sections = self._read_sections_readonly(section_names)
        doc = dict(
            format=BACKUP_FORMAT,
            backupVersion=BACKUP_VERSION,
            appVersion=str(self._app_version),
            exportedAt=exported_at,
            sections=sections,
        )
        return doc, exported_at

    def export_config(self, payload=None):
        raw_path = None
        include_usage_stats = None
        requested_sections = None

        if payload is not None:
            if type(payload) is not dict:
                raise Failure("INVALID_ARGUMENT", "导出配置参数无效")
            if not set(payload.keys()).issubset(_EXPORT_PAYLOAD_KEYS):
                raise Failure("INVALID_ARGUMENT", "导出配置包含不支持的参数")
            if "path" in payload and payload["path"] is not None:
                if type(payload["path"]) is not str:
                    raise Failure("INVALID_ARGUMENT", "导出文件路径必须为字符串")
                raw_path = payload["path"]
            if "includeUsageStats" in payload and payload["includeUsageStats"] is not None:
                if type(payload["includeUsageStats"]) is not bool:
                    raise Failure("INVALID_ARGUMENT", "是否包含使用统计必须为布尔值")
                include_usage_stats = payload["includeUsageStats"]
            if "sections" in payload and payload["sections"] is not None:
                requested_sections = _validate_requested_sections(payload["sections"], label="导出")

        if requested_sections is None:
            sections_included = list(DEFAULT_EXPORT_SECTIONS)
            if include_usage_stats is True:
                sections_included.append("usageStats")
        else:
            sections_included = list(requested_sections)
            if include_usage_stats is True and "usageStats" not in sections_included:
                sections_included.append("usageStats")
            elif include_usage_stats is False and "usageStats" in sections_included:
                sections_included = [s for s in sections_included if s != "usageStats"]
                if not sections_included:
                    raise Failure("INVALID_ARGUMENT", "至少需要选择一个配置分区进行导出")

        now_dt = self._now_utc()
        if raw_path is None:
            if self._file_dialog is None:
                raise Failure("IO_ERROR", "文件保存对话框不可用")
            default_name = f"universe-box-backup-{now_dt.strftime('%Y%m%d')}.json"
            selected = self._file_dialog("save", default_filename=default_name)
            raw_path = _unwrap_dialog_path(selected)
            if raw_path is None:
                return dict(cancelled=True)

        target_path = _validate_backup_path(
            raw_path,
            must_exist=False,
            data_dir=self.data_dir,
            for_write=True,
        )

        with self._desktop.lock:
            doc, exported_at = self._build_backup_document(sections_included, now_dt)

        byte_size = _atomic_write_json(target_path, doc, indent=2, prefix=".ubox-export-")
        summary = _build_summary(doc["sections"])
        return dict(
            cancelled=False,
            path=str(target_path),
            byteSize=byte_size,
            exportedAt=exported_at,
            sectionsIncluded=list(sections_included),
            summary=summary,
        )

    def pick_import_config(self, payload=None):
        raw_path = None
        if payload is not None:
            if type(payload) is not dict:
                raise Failure("INVALID_ARGUMENT", "导入预览参数无效")
            if not set(payload.keys()).issubset(_PICK_IMPORT_PAYLOAD_KEYS):
                raise Failure("INVALID_ARGUMENT", "导入预览包含不支持的参数")
            if "path" in payload and payload["path"] is not None:
                if type(payload["path"]) is not str:
                    raise Failure("INVALID_ARGUMENT", "导入文件路径必须为字符串")
                raw_path = payload["path"]

        if raw_path is None:
            if self._file_dialog is None:
                raise Failure("IO_ERROR", "文件选择对话框不可用")
            selected = self._file_dialog("open")
            raw_path = _unwrap_dialog_path(selected)
            if raw_path is None:
                return dict(cancelled=True)

        target_path = _validate_backup_path(raw_path, must_exist=True)
        parsed = _read_and_validate_backup(target_path)
        return dict(
            cancelled=False,
            path=str(target_path),
            backupVersion=parsed["backupVersion"],
            appVersion=parsed["appVersion"],
            exportedAt=parsed["exportedAt"],
            availableSections=parsed["availableSections"],
            summary=parsed["summary"],
            warnings=parsed["warnings"],
        )

    def _write_pre_import_backup_locked(self, now_dt):
        """Snapshot current local configs into %LOCALAPPDATA%\\Universe Box\\.pre-import-backup\\ (keep latest 1)."""
        backup_dir = self.pre_import_backup_dir
        self.data_dir.mkdir(parents=True, exist_ok=True)
        try:
            dir_st = backup_dir.lstat()
        except FileNotFoundError:
            backup_dir.mkdir(parents=True, exist_ok=True)
        else:
            if _is_reparse_or_link(dir_st) or not stat.S_ISDIR(dir_st.st_mode):
                raise Failure("IO_ERROR", "预备份目录不可用")

        doc, _ = self._build_backup_document(ALL_SECTIONS, now_dt)
        stamp = now_dt.strftime("%Y%m%dT%H%M%S") + f"{now_dt.microsecond:06d}Z"
        backup_file = backup_dir / f"pre-import-{stamp}.json"
        seq = 1
        while backup_file.exists():
            backup_file = backup_dir / f"pre-import-{stamp}-{seq}.json"
            seq += 1

        _atomic_write_json(backup_file, doc, indent=2, prefix=".pre-import-")

        # Keep only the most recent 1 pre-import backup inside .pre-import-backup.
        for child in list(backup_dir.iterdir()):
            if child == backup_file:
                continue
            try:
                child_st = child.lstat()
                if stat.S_ISDIR(child_st.st_mode) and not _is_reparse_or_link(child_st):
                    shutil.rmtree(child, ignore_errors=True)
                else:
                    child.unlink(missing_ok=True)
            except OSError:
                pass

        return backup_file

    def _section_path(self, section_name):
        return self.data_dir / SECTION_FILENAMES[section_name]

    def _capture_prior_files(self, section_names):
        prior = {}
        for name in section_names:
            path = self._section_path(name)
            try:
                _check_regular_not_reparse(path)
                prior[name] = path.read_bytes()
            except FileNotFoundError:
                prior[name] = None
        return prior

    def _rollback_files(self, written_sections, prior_files):
        for name in reversed(written_sections):
            path = self._section_path(name)
            original = prior_files.get(name)
            try:
                if original is None:
                    path.unlink(missing_ok=True)
                else:
                    _atomic_write_bytes(path, original, prefix=".rollback-")
            except Exception:
                pass

    def import_config(self, payload):
        if type(payload) is not dict:
            raise Failure("INVALID_ARGUMENT", "导入配置参数无效")
        if not set(payload.keys()).issubset(_IMPORT_PAYLOAD_KEYS):
            raise Failure("INVALID_ARGUMENT", "导入配置包含不支持的参数")
        if "path" not in payload or type(payload["path"]) is not str:
            raise Failure("INVALID_ARGUMENT", "缺少有效的备份文件路径")

        requested_sections = None
        if "sections" in payload and payload["sections"] is not None:
            requested_sections = _validate_requested_sections(payload["sections"], label="导入")

        with self._desktop.lock:
            # Second-stage validation inside the lock to close TOCTOU windows.
            target_path = _validate_backup_path(payload["path"], must_exist=True)
            parsed = _read_and_validate_backup(target_path)

            available = parsed["availableSections"]
            available_set = set(available)
            warnings = list(parsed["warnings"])

            if requested_sections is None:
                to_import = list(available)
                skipped_sections = []
            else:
                to_import = [s for s in requested_sections if s in available_set]
                missing_requested = [s for s in requested_sections if s not in available_set]
                not_selected = [s for s in available if s not in requested_sections]
                skipped_sections = not_selected + missing_requested
                if missing_requested:
                    warnings.append(
                        f"备份文件中不包含所选分区：{', '.join(missing_requested)}"
                    )
                if not to_import:
                    raise Failure("INVALID_ARGUMENT", "备份文件中不包含任何所选配置分区")

            now_dt = self._now_utc()
            backup_file = self._write_pre_import_backup_locked(now_dt)

            with ExitStack() as stack:
                stack.enter_context(self._settings.lock)
                stack.enter_context(self._hotkey._lock)
                stack.enter_context(self._launch_profiles._lock)
                stack.enter_context(self._item_meta._lock)
                stack.enter_context(self._auto_rules._lock)
                stack.enter_context(self._usage_stats._lock)

                prior_files = self._capture_prior_files(to_import)
                written_sections = []
                try:
                    for section_name in to_import:
                        section_data = parsed["sections"][section_name]
                        if section_name == "workspace":
                            payload_to_write = dict(section_data)
                            payload_to_write["desktopBindings"] = {}
                        else:
                            payload_to_write = section_data
                        _atomic_write_json(
                            self._section_path(section_name),
                            payload_to_write,
                            prefix=f".{section_name}-",
                        )
                        written_sections.append(section_name)
                except Exception:
                    self._rollback_files(written_sections, prior_files)
                    raise Failure("IO_ERROR", "写入配置失败，已自动回滚到导入前状态") from None

            # Refresh in-memory state immediately after successful atomic disk writes.
            if "workspace" in to_import or self._desktop.index is None:
                snapshot = self._desktop.scan(skip_auto_apply=True)
            else:
                snapshot = self._desktop._snapshot_from_cache(self._read_workspace_readonly())

            with self._settings.lock:
                appearance_data = dict(self._settings._read())

            if "hotkey" in to_import:
                hotkey_data, hotkey_warning = self._hotkey.reload_from_disk()
                if hotkey_warning:
                    warnings.append(hotkey_warning)
            else:
                hotkey_data = self._hotkey.get()

            auto_rules_data = self._auto_rules.get_rules()

            return dict(
                importedSections=to_import,
                skippedSections=skipped_sections,
                backupPath=str(backup_file),
                warnings=warnings,
                snapshot=snapshot,
                appearance=appearance_data,
                hotkey=hotkey_data,
                autoRules=auto_rules_data,
            )
