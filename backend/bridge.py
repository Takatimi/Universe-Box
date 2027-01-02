import json
from pathlib import Path
import threading

from .auto_rules import AutoRulesManager
from .config_backup import ConfigBackupManager
from .hotkey import HotkeyManager
from .item_meta import ItemMetaManager
from .launch_profiles import LaunchProfileManager
from .service import Desktop, Failure, MESSAGES, valid
from .settings import Settings
from .usage_stats import UsageStatsManager


def _error(code, message=None):
    if code not in MESSAGES:
        code = "INTERNAL"
        message = None
    return dict(ok=False, error=dict(code=code, message=message or MESSAGES[code]))


class Api:
    def __init__(
        self,
        desktop,
        trusted,
        changed,
        sync,
        settings=None,
        hotkey=None,
        hide_to_tray=None,
        launch_profiles=None,
        item_meta=None,
        usage_stats=None,
        auto_rules=None,
        config_backup=None,
        config_file_dialog=None,
    ):
        self._desktop = desktop
        self._trusted = trusted
        self._changed = changed
        self._sync = sync
        self._settings = settings if settings is not None else Settings(desktop.data_dir)
        self._hotkey = hotkey if hotkey is not None else HotkeyManager(desktop.data_dir)
        self._hide_to_tray = hide_to_tray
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
        self._usage_stats = (
            usage_stats
            if usage_stats is not None
            else UsageStatsManager(desktop.data_dir)
        )
        self._auto_rules = (
            auto_rules
            if auto_rules is not None
            else AutoRulesManager(desktop, item_meta=self._item_meta)
        )
        self._config_backup = (
            config_backup
            if config_backup is not None
            else ConfigBackupManager(
                desktop,
                settings=self._settings,
                hotkey=self._hotkey,
                launch_profiles=self._launch_profiles,
                item_meta=self._item_meta,
                auto_rules=self._auto_rules,
                usage_stats=self._usage_stats,
                file_dialog=config_file_dialog,
            )
        )
        if isinstance(desktop, Desktop):
            desktop._auto_rules = self._auto_rules

    def get_settings(self, *extra):
        if extra:
            return _error("INVALID_ARGUMENT")
        return self._call(self._settings.get)

    def get_hotkey_settings(self, *extra):
        if extra:
            return _error("INVALID_ARGUMENT")
        return self._call(self._hotkey.get)

    def set_hotkey_settings(self, payload=None, *extra):
        if extra or type(payload) is not dict:
            return _error("INVALID_ARGUMENT", "快捷键参数无效")
        return self._call(self._hotkey.set, payload)

    def get_launch_profiles(self, *extra):
        if extra:
            return _error("INVALID_ARGUMENT")
        return self._call(self._launch_profiles.get_profiles)

    def set_launch_profile(self, payload=None, *extra):
        if extra or type(payload) is not dict:
            return _error("INVALID_ARGUMENT", "启动配置参数无效")
        return self._call(self._launch_profiles.set_profile, payload)

    def launch_target_group(self, payload=None, *extra):
        if extra or type(payload) is not dict:
            return _error("INVALID_ARGUMENT", "场景启动参数无效")
        return self._call(self._do_launch_target_group, payload)

    def _do_launch_target_group(self, payload):
        result = self._launch_profiles.launch_target_group(payload)
        if isinstance(result, dict):
            launched_ids = [
                entry["id"]
                for entry in (result.get("results") or ())
                if isinstance(entry, dict)
                and entry.get("status") == "launched"
                and valid(entry.get("id"))
            ]
            if launched_ids:
                self._usage_stats.record_launches_safe(launched_ids)
        return result

    def get_usage_stats(self, *extra):
        if extra:
            return _error("INVALID_ARGUMENT")
        return self._call(self._usage_stats.get_stats)

    def set_sort_mode(self, payload=None, *extra):
        if extra or type(payload) is not dict:
            return _error("INVALID_ARGUMENT", "排序模式参数无效")
        return self._call(self._usage_stats.set_sort_mode, payload)

    def clear_usage_stats(self, payload=None, *extra):
        if extra or (payload is not None and type(payload) is not dict):
            return _error("INVALID_ARGUMENT", "清理使用统计参数无效")
        return self._call(self._usage_stats.clear_stats, payload)

    def get_auto_rules(self, *extra):
        if extra:
            return _error("INVALID_ARGUMENT")
        return self._call(self._auto_rules.get_rules)

    def save_auto_rules(self, payload=None, *extra):
        if extra or type(payload) is not dict:
            return _error("INVALID_ARGUMENT", "自动归类规则参数无效")
        return self._call(self._auto_rules.save_rules, payload)

    def preview_auto_classify(self, payload=None, *extra):
        if extra or (payload is not None and type(payload) is not dict):
            return _error("INVALID_ARGUMENT", "自动归类预览参数无效")
        return self._call(self._auto_rules.preview, payload)

    def apply_auto_classify(self, payload=None, *extra):
        if extra or (payload is not None and type(payload) is not dict):
            return _error("INVALID_ARGUMENT", "执行自动归类参数无效")
        return self._call(
            self._auto_rules.apply,
            payload,
            mutates=lambda res: isinstance(res, dict) and res.get("appliedCount", 0) > 0,
        )

    def export_config(self, payload=None, *extra):
        if extra or (payload is not None and type(payload) is not dict):
            return _error("INVALID_ARGUMENT", "导出配置参数无效")
        return self._call(self._config_backup.export_config, payload)

    def pick_import_config(self, payload=None, *extra):
        if extra or (payload is not None and type(payload) is not dict):
            return _error("INVALID_ARGUMENT", "导入预览参数无效")
        return self._call(self._config_backup.pick_import_config, payload)

    def import_config(self, payload=None, *extra):
        if extra or type(payload) is not dict:
            return _error("INVALID_ARGUMENT", "导入配置参数无效")
        return self._call(
            self._config_backup.import_config,
            payload,
            mutates=lambda res: isinstance(res, dict) and bool(res.get("importedSections")),
        )

    def get_item_meta(self, *extra):
        if extra:
            return _error("INVALID_ARGUMENT")
        return self._call(self._item_meta.get_meta)

    def set_item_meta(self, payload=None, *extra):
        if extra or type(payload) is not dict:
            return _error("INVALID_ARGUMENT", "条目元数据参数无效")
        return self._call(self._item_meta.set_meta, payload)

    def reveal_item_in_explorer(self, item_id=None, *extra):
        if extra or type(item_id) is not str:
            return _error("INVALID_ARGUMENT")
        return self._call(self._desktop.reveal_item_in_explorer, item_id)

    def open_item_as_admin(self, item_id=None, *extra):
        if extra or type(item_id) is not str:
            return _error("INVALID_ARGUMENT")
        return self._call(self._do_open_item_as_admin, item_id)

    def _do_open_item_as_admin(self, item_id):
        result = self._desktop.open_item_as_admin(item_id)
        if (
            isinstance(result, dict)
            and result.get("ok") is True
            and result.get("cancelled") is False
        ):
            self._usage_stats.record_launches_safe([item_id])
        return result

    def copy_item_path(self, item_id=None, *extra):
        if extra or type(item_id) is not str:
            return _error("INVALID_ARGUMENT")
        return self._call(self._desktop.copy_item_path, item_id)

    def relocate_missing_item(self, payload=None, *extra):
        if extra or type(payload) is not dict:
            return _error("INVALID_ARGUMENT", "重新定位参数无效")
        return self._call(
            self._desktop.relocate_missing_item,
            payload,
            mutates=lambda res: isinstance(res, dict) and not res.get("cancelled", False),
        )

    def cleanup_missing_items(self, payload=None, *extra):
        if extra or (payload is not None and type(payload) is not dict):
            return _error("INVALID_ARGUMENT", "清理失联项参数无效")
        return self._call(
            self._do_cleanup_missing_items,
            payload,
            mutates=lambda res: isinstance(res, dict) and res.get("removed_count", 0) > 0,
        )

    def _do_cleanup_missing_items(self, payload):
        result = self._desktop.cleanup_missing_items(payload)
        removed_ids = result.get("removed_ids") or []
        if removed_ids:
            self._launch_profiles.remove_items(removed_ids)
            self._item_meta.remove_items(removed_ids)
            self._usage_stats.remove_items(removed_ids)
        return result

    def hide_to_tray(self, *extra):
        if extra:
            return _error("INVALID_ARGUMENT")
        return self._call(self._do_hide_to_tray)

    def _do_hide_to_tray(self):
        if self._hide_to_tray is None:
            raise Failure("NOT_READY")
        result = self._hide_to_tray()
        if isinstance(result, dict):
            return result
        return dict(ok=True)

    def set_autostart(self, enabled=None, *extra):
        if extra or type(enabled) is not bool:
            return _error("INVALID_ARGUMENT")
        return self._call(self._settings.set_autostart, enabled)

    def save_appearance(self, appearance=None, *extra):
        if extra or not isinstance(appearance, dict):
            return _error("INVALID_ARGUMENT")
        return self._call(self._settings.save, appearance)

    def reset_appearance(self, *extra):
        if extra:
            return _error("INVALID_ARGUMENT")
        return self._call(self._settings.reset)

    def _call(self, function, *args, mutates=False):
        try:
            if not self._trusted():
                raise Failure("NOT_READY")
            result = function(*args)
            should_notify = mutates(result) if callable(mutates) else bool(mutates)
            if should_notify:
                self._changed()
            return dict(ok=True, data=result)
        except Failure as exc:
            code = getattr(exc, "code", None) or str(exc)
            return _error(code, getattr(exc, "message", None))
        except PermissionError:
            code = "ACCESS_DENIED"
        except OSError:
            code = "IO_ERROR"
        except Exception:
            code = "INTERNAL"
        return _error(code)

    def get_workspace(self, *extra):
        if extra:
            return _error("INVALID_ARGUMENT")
        result = self._call(self._desktop.scan)
        if result["ok"]:
            self._sync.set()
        return result

    def assign_item(self, itemId=None, targetId=..., *extra):
        if (extra or not isinstance(itemId, str) or
                (targetId is not None and not isinstance(targetId, str))):
            return _error("INVALID_ARGUMENT")
        return self._call(self._desktop.assign, itemId, targetId, mutates=True)

    def assign_items_batch(self, payload=None, *extra):
        if extra or type(payload) is not dict:
            return _error("INVALID_ARGUMENT", "批量归类参数无效")
        return self._call(
            self._desktop.assign_batch,
            payload,
            mutates=lambda res: isinstance(res, dict) and res.get("updated_count", 0) > 0,
        )

    def launch_item(self, itemId=None, *extra):
        if extra or not isinstance(itemId, str):
            return _error("INVALID_ARGUMENT")
        return self._call(self._do_launch_item, itemId)

    def _do_launch_item(self, item_id):
        result = self._desktop.launch(item_id)
        self._usage_stats.record_launches_safe([item_id])
        return result

    def create_target(self, name=None, role=None, parentId=None, *extra):
        if (extra or not isinstance(name, str) or not isinstance(role, str) or
                (parentId is not None and not isinstance(parentId, str))):
            return _error("INVALID_ARGUMENT")
        return self._call(self._desktop.create_target, name, role, parentId, mutates=True)

    def update_target(self, targetId=None, patch=None, *extra):
        if extra or not isinstance(targetId, str) or not isinstance(patch, dict):
            return _error("INVALID_ARGUMENT")
        return self._call(self._desktop.update_target, targetId, patch, mutates=True)

    def delete_target(self, targetId=None, reassignToTargetId=..., *extra):
        if (extra or not isinstance(targetId, str) or
                (reassignToTargetId is not None and not isinstance(reassignToTargetId, str))):
            return _error("INVALID_ARGUMENT")
        return self._call(self._desktop.delete_target, targetId, reassignToTargetId, mutates=True)

    def reorder_targets(self, orderedIds=None, *extra):
        if extra or not isinstance(orderedIds, list):
            return _error("INVALID_ARGUMENT")
        return self._call(self._desktop.reorder_targets, orderedIds, mutates=True)

    def set_pinned(self, kind=None, id=None, pinned=None, *extra):
        if (extra or not isinstance(kind, str) or not isinstance(id, str) or
                not isinstance(pinned, bool)):
            return _error("INVALID_ARGUMENT")
        return self._call(self._desktop.set_pinned, kind, id, pinned, mutates=True)

    def pick_external_items(self, targetId=..., mode="file", *extra):
        if (extra or (targetId is not None and not isinstance(targetId, str)) or
                not isinstance(mode, str)):
            return _error("INVALID_ARGUMENT")
        return self._call(self._desktop.pick_external_items, targetId, mode, mutates=True)

    def commit_external_drop(self, nonce=None, targetId=..., *extra):
        if (extra or not isinstance(nonce, str) or
                (targetId is not None and not isinstance(targetId, str))):
            return _error("INVALID_ARGUMENT")
        return self._call(self._desktop.commit_external_drop, nonce, targetId, mutates=True)

    def remove_external_item(self, itemId=None, *extra):
        if extra or not isinstance(itemId, str):
            return _error("INVALID_ARGUMENT")
        return self._call(self._desktop.remove_external_item, itemId, mutates=True)


def dispatch(window, name, detail):
    try:
        window.run_js(f"window.dispatchEvent(new CustomEvent({json.dumps(name)},"
                      f"{{detail:{json.dumps(detail)}}}))")
        return True
    except Exception:
        return False


class Debounce:
    def __init__(self):
        self.lock = threading.Lock()
        self.deadline = None

    def change(self, now):
        with self.lock:
            self.deadline = now + 0.2

    def remaining(self, now):
        with self.lock:
            if self.deadline is None:
                return None
            return max(0.0, self.deadline - now)

    def due(self, now):
        with self.lock:
            if self.deadline is None or now < self.deadline:
                return False
            self.deadline = None
            return True


def watch(roots, changed, invalidate=None):
    from watchdog.events import FileSystemEventHandler
    from watchdog.observers import Observer

    class Handler(FileSystemEventHandler):
        def on_any_event(self, event):
            if event.event_type in ("created", "deleted", "modified", "moved"):
                if invalidate and event.event_type != "modified":
                    invalidate(event)
                changed()

    observer = Observer()
    for root in set(roots.values()):
        if Path(root).is_dir():
            observer.schedule(Handler(), str(root), recursive=False)
    observer.start()
    return observer
