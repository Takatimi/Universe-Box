"""Unit tests for Feature 7: local JSON configuration backup, preview, and atomic import."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import stat
import subprocess
import tempfile
from threading import Event
import unittest
from unittest.mock import Mock, patch

from backend import __version__ as APP_VERSION
from backend.__main__ import make_config_file_dialog
from backend.auto_rules import AutoRulesManager
from backend.bridge import Api
from backend.config_backup import (
    ALL_SECTIONS,
    BACKUP_FORMAT,
    BACKUP_VERSION,
    ConfigBackupManager,
    DEFAULT_EXPORT_SECTIONS,
    MAX_BACKUP_BYTES,
    PRE_IMPORT_BACKUP_DIRNAME,
)
from backend.hotkey import (
    ERROR_HOTKEY_ALREADY_REGISTERED,
    HotkeyManager,
)
from backend.item_meta import ItemMetaManager
from backend.launch_profiles import LaunchProfileManager
from backend.service import Desktop, MAX_TARGETS, SCHEMA_VERSION, digest
from backend.settings import Settings
from backend.usage_stats import UsageStatsManager


class _FakeShell:
    def __init__(self, user_dir, public_dir):
        self._roots = {"user": user_dir, "public": public_dir}

    def roots(self):
        return dict(self._roots)

    def icon(self, path):
        return f"data:image/png;base64,{path.name}"

    def inspect_lnk(self, path):
        return None, False, False, False

    def check(self, path):
        return None

    def open(self, path):
        return None


class _FakeForm:
    def __init__(self, hwnd=0x1234):
        self.Handle = hwnd
        self.InvokeRequired = False

    def Invoke(self, fn):
        return fn()


class _FakeHotkeyBackend:
    def __init__(self, conflict_keys=None):
        self.conflict_keys = set(conflict_keys or ())
        self.registered = {}
        self.register_calls = []
        self.unregister_calls = []

    def attach_subclass(self, hwnd, on_hotkey):
        return (hwnd, on_hotkey, 1)

    def detach_subclass(self, token):
        return None

    def register(self, hwnd, hotkey_id, modifiers, vk):
        self.register_calls.append((hwnd, hotkey_id, modifiers, vk))
        if (modifiers, vk) in self.conflict_keys:
            return False, ERROR_HOTKEY_ALREADY_REGISTERED
        self.registered[(hwnd, hotkey_id)] = (modifiers, vk)
        return True, 0

    def unregister(self, hwnd, hotkey_id):
        self.unregister_calls.append((hwnd, hotkey_id))
        self.registered.pop((hwnd, hotkey_id), None)
        return True

    def is_window_active(self, hwnd):
        return True

    def bring_to_foreground(self, hwnd):
        return None


class Feature7ConfigBackupTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="ubox-feat7-")
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.user_dir = self.base / "user_desktop"
        self.public_dir = self.base / "public_desktop"
        self.ext_dir = self.base / "external"
        self.data_dir = self.base / "appdata"
        self.export_dir = self.base / "exports"
        for d in (self.user_dir, self.public_dir, self.ext_dir, self.data_dir, self.export_dir):
            d.mkdir(parents=True)

        self.doc_a = self.user_dir / "QuarterlyReport.pdf"
        self.doc_b = self.user_dir / "Notes.txt"
        self.pub_app = self.public_dir / "ToolApp.exe"
        self.ext_ok = self.ext_dir / "Handbook.pdf"
        self.doc_a.write_text("pdf-a", encoding="utf-8")
        self.doc_b.write_text("txt-b", encoding="utf-8")
        self.pub_app.write_bytes(b"MZ")
        self.ext_ok.write_text("ext-ok", encoding="utf-8")

        self.doc_a_id = digest("user", self.doc_a)
        self.doc_b_id = digest("user", self.doc_b)
        self.pub_app_id = digest("public", self.pub_app)
        self.ext_ok_id = digest("external", self.ext_ok)

        self.clock_now = [datetime(2027, 1, 2, 7, 30, 0, tzinfo=timezone.utc)]
        self.shell = _FakeShell(self.user_dir, self.public_dir)
        self.picker = Mock(return_value=None)
        self.file_dialog = Mock(return_value=None)
        self.startup = Mock(
            status=Mock(
                return_value=dict(enabled=False, supported=True, conflict=False, error=None)
            ),
            set=Mock(),
        )
        self.changed = Mock()
        self.sync = Event()
        self.api, self.managers = self._build_stack(self.data_dir)

    def _build_stack(self, data_dir, *, hotkey_backend=None):
        desktop = Desktop(self.shell, data_dir, picker=self.picker)
        settings = Settings(data_dir, startup=self.startup)
        hotkey = HotkeyManager(data_dir, backend=hotkey_backend, platform="win32")
        launch_profiles = LaunchProfileManager(desktop, sleep=lambda _s: None)
        item_meta = ItemMetaManager(data_dir)
        usage_stats = UsageStatsManager(data_dir, clock_ms=lambda: 1735522800000)
        auto_rules = AutoRulesManager(desktop, item_meta=item_meta)
        config_backup = ConfigBackupManager(
            desktop,
            settings=settings,
            hotkey=hotkey,
            launch_profiles=launch_profiles,
            item_meta=item_meta,
            auto_rules=auto_rules,
            usage_stats=usage_stats,
            file_dialog=self.file_dialog,
            clock=lambda: self.clock_now[0],
        )
        api = Api(
            desktop,
            lambda: True,
            self.changed,
            self.sync,
            settings=settings,
            hotkey=hotkey,
            launch_profiles=launch_profiles,
            item_meta=item_meta,
            usage_stats=usage_stats,
            auto_rules=auto_rules,
            config_backup=config_backup,
        )
        managers = dict(
            desktop=desktop,
            settings=settings,
            hotkey=hotkey,
            launch_profiles=launch_profiles,
            item_meta=item_meta,
            usage_stats=usage_stats,
            auto_rules=auto_rules,
            config_backup=config_backup,
        )
        return api, managers

    def _populate_rich_configs(self):
        res = self.api.get_workspace()
        self.assertTrue(res["ok"])

        # Custom target + orbit customization + pinned target & item + external item
        res = self.api.create_target("设计星", "satellite", "main")
        self.assertTrue(res["ok"])
        design_id = next(t["id"] for t in res["data"]["targets"] if t["name"] == "设计星")
        self.assertTrue(
            self.api.update_target(
                design_id,
                {"orbitIndex": 3, "orbitRadius": 1.25, "orbitSpeed": 1.5, "planetTheme": "nebula"},
            )["ok"]
        )
        self.assertTrue(self.api.set_pinned("target", design_id, True)["ok"])
        self.assertTrue(self.api.assign_item(self.doc_a_id, "work")["ok"])
        self.assertTrue(self.api.set_pinned("item", self.doc_a_id, True)["ok"])

        self.picker.return_value = [str(self.ext_ok)]
        self.assertTrue(self.api.pick_external_items("work", "file")["ok"])

        # Appearance (visual only)
        self.assertTrue(
            self.api.save_appearance(
                dict(theme="nebula", accent="#38BDF8", stardust_density=75, soft_motion=False)
            )["ok"]
        )

        # Hotkey persisted via hotkey.json
        self.managers["hotkey"]._write_config(
            dict(enabled=True, accelerator="Ctrl+Alt+K", focus_search=False)
        )
        self.managers["hotkey"]._loaded = False

        # Launch profiles
        self.assertTrue(
            self.api.set_launch_profile(
                dict(target_id="work", item_ids=[self.doc_a_id, self.ext_ok_id], delay_ms=400)
            )["ok"]
        )

        # Item meta
        self.assertTrue(
            self.api.set_item_meta(
                dict(item_id=self.doc_a_id, alias="季度总结", note="每周例会前查看")
            )["ok"]
        )

        # Auto rules
        self.assertTrue(
            self.api.save_auto_rules(
                dict(
                    autoApplyOnNew=True,
                    rules=[
                        dict(
                            id="rule-pdf-work",
                            name="PDF 归档",
                            enabled=True,
                            targetId="work",
                            extensions=[".pdf"],
                            keywords=["report"],
                            matchMode="any",
                        )
                    ],
                )
            )["ok"]
        )

        # Usage stats
        self.assertTrue(self.api.set_sort_mode(dict(sort_mode="most_used"))["ok"])
        self.assertTrue(self.api.launch_item(self.doc_a_id)["ok"])
        self.assertTrue(self.api.launch_item(self.doc_a_id)["ok"])
        self.changed.reset_mock()
        return design_id

    def _make_valid_backup_dict(self, *, workspace=None, appearance=None, hotkey=None, sections=None):
        if sections is None:
            sections = {}
            if workspace is not None:
                sections["workspace"] = workspace
            if appearance is not None:
                sections["appearance"] = appearance
            if hotkey is not None:
                sections["hotkey"] = hotkey
        return dict(
            format=BACKUP_FORMAT,
            backupVersion=BACKUP_VERSION,
            appVersion=APP_VERSION,
            exportedAt="2027-01-02T07:30:00Z",
            sections=sections,
        )

    def test_export_default_sections_dialog_cancel_zero_write_and_excludes_cache(self):
        # 1. Zero-write invariant: clean empty data_dir -> export must NOT create any config file in data_dir.
        self.assertEqual(list(self.data_dir.iterdir()), [])
        self.file_dialog.return_value = None
        cancelled = self.api.export_config()
        self.assertTrue(cancelled["ok"])
        self.assertEqual(cancelled["data"], dict(cancelled=True))
        self.file_dialog.assert_called_once_with(
            "save", default_filename="universe-box-backup-20270102.json"
        )
        self.assertEqual(list(self.data_dir.iterdir()), [])

        # Export via dialog returning a 1-tuple path -> writes backup, still zero files in data_dir!
        out_empty = self.export_dir / "empty-defaults.json"
        self.file_dialog.reset_mock()
        self.file_dialog.return_value = (str(out_empty),)
        res_empty = self.api.export_config()
        self.assertTrue(res_empty["ok"])
        self.assertFalse(res_empty["data"]["cancelled"])
        self.assertEqual(res_empty["data"]["path"], str(out_empty))
        self.assertEqual(res_empty["data"]["sectionsIncluded"], list(DEFAULT_EXPORT_SECTIONS))
        self.assertNotIn("usageStats", res_empty["data"]["sectionsIncluded"])
        self.assertEqual(list(self.data_dir.iterdir()), [])
        self.changed.assert_not_called()

        # Legacy assignments.json present without workspace.json -> export reads read-only, does NOT migrate/write workspace.json.
        legacy_dir = self.base / "legacy_appdata"
        legacy_dir.mkdir()
        (legacy_dir / "assignments.json").write_text(
            json.dumps({self.doc_a_id: "work"}), encoding="utf-8"
        )
        legacy_api, _ = self._build_stack(legacy_dir)
        legacy_out = self.export_dir / "legacy-export.json"
        res_leg = legacy_api.export_config(dict(path=str(legacy_out)))
        self.assertTrue(res_leg["ok"])
        self.assertFalse((legacy_dir / "workspace.json").exists())
        leg_doc = json.loads(legacy_out.read_text(encoding="utf-8"))
        self.assertEqual(leg_doc["sections"]["workspace"]["assignments"], {self.doc_a_id: "work"})

        # 2. Populate rich configs + ensure cache/desktop-v1.json exists; export must NEVER include cache.
        self._populate_rich_configs()
        self.assertTrue((self.data_dir / "cache" / "desktop-v1.json").is_file())

        out_default = self.export_dir / "rich-default.json"
        res_def = self.api.export_config(dict(path=str(out_default)))
        self.assertTrue(res_def["ok"])
        data = res_def["data"]
        self.assertFalse(data["cancelled"])
        self.assertEqual(data["exportedAt"], "2027-01-02T07:30:00Z")
        self.assertGreater(data["byteSize"], 100)
        self.assertEqual(data["sectionsIncluded"], list(DEFAULT_EXPORT_SECTIONS))
        self.assertEqual(
            data["summary"],
            dict(
                targetCount=6,
                assignmentCount=2,
                pinnedCount=2,  # 1 pinned target + 1 pinned item
                externalCount=1,
                ruleCount=1,
                launchProfileCount=1,
                itemMetaCount=1,
                usageStatsCount=0,
                hasAppearance=True,
                hasHotkey=True,
            ),
        )
        raw_text = out_default.read_text(encoding="utf-8")
        self.assertNotIn("desktop-v1.json", raw_text)
        self.assertNotIn("desktopBindings", raw_text)
        self.assertNotIn("launchOnLogin", raw_text)
        self.assertNotIn("autostart", raw_text)
        parsed = json.loads(raw_text)
        self.assertEqual(parsed["format"], BACKUP_FORMAT)
        self.assertEqual(parsed["backupVersion"], BACKUP_VERSION)
        self.assertEqual(parsed["appVersion"], APP_VERSION)
        self.assertNotIn("cache", parsed["sections"])
        self.assertNotIn("usageStats", parsed["sections"])

        # 3. Export with includeUsageStats=True includes usageStats
        out_full = self.export_dir / "rich-full.json"
        res_full = self.api.export_config(dict(path=str(out_full), includeUsageStats=True))
        self.assertTrue(res_full["ok"])
        self.assertEqual(res_full["data"]["sectionsIncluded"], list(ALL_SECTIONS))
        self.assertEqual(res_full["data"]["summary"]["usageStatsCount"], 1)
        full_doc = json.loads(out_full.read_text(encoding="utf-8"))
        self.assertEqual(full_doc["sections"]["usageStats"]["sort_mode"], "most_used")
        self.assertEqual(full_doc["sections"]["usageStats"]["items"][self.doc_a_id]["launch_count"], 2)

        # 4. Selective export
        out_subset = self.export_dir / "subset.json"
        res_sub = self.api.export_config(
            dict(path=str(out_subset), sections=["appearance", "autoRules"])
        )
        self.assertTrue(res_sub["ok"])
        self.assertEqual(res_sub["data"]["sectionsIncluded"], ["appearance", "autoRules"])
        self.assertEqual(res_sub["data"]["summary"]["targetCount"], 0)
        self.assertEqual(res_sub["data"]["summary"]["ruleCount"], 1)
        self.assertTrue(res_sub["data"]["summary"]["hasAppearance"])
        self.assertFalse(res_sub["data"]["summary"]["hasHotkey"])
        self.changed.assert_not_called()

    def test_preview_and_validation_rejections_zero_write_to_live_configs(self):
        self._populate_rich_configs()
        live_before = {
            p.name: p.read_bytes()
            for p in self.data_dir.iterdir()
            if p.is_file()
        }

        # Dialog cancel returns { cancelled: true } with zero writes
        self.file_dialog.return_value = None
        cancelled = self.api.pick_import_config()
        self.assertTrue(cancelled["ok"])
        self.assertEqual(cancelled["data"], dict(cancelled=True))
        self.file_dialog.assert_called_with("open")

        # Valid export + preview via pick_import_config (zero writes!)
        valid_file = self.export_dir / "valid.json"
        self.assertTrue(self.api.export_config(dict(path=str(valid_file), includeUsageStats=True))["ok"])
        preview = self.api.pick_import_config(dict(path=str(valid_file)))
        self.assertTrue(preview["ok"])
        pdata = preview["data"]
        self.assertFalse(pdata["cancelled"])
        self.assertEqual(pdata["path"], str(valid_file))
        self.assertEqual(pdata["backupVersion"], 1)
        self.assertEqual(pdata["appVersion"], APP_VERSION)
        self.assertEqual(pdata["availableSections"], list(ALL_SECTIONS))
        self.assertEqual(pdata["warnings"], [])
        self.assertEqual(pdata["summary"]["targetCount"], 6)
        self.assertEqual(pdata["summary"]["usageStatsCount"], 1)

        # Oversized (> 4 MiB) -> BACKUP_TOO_LARGE
        too_large = self.export_dir / "too-large.json"
        too_large.write_bytes(b" " * (MAX_BACKUP_BYTES + 1))
        for fn in (self.api.pick_import_config, self.api.import_config):
            res = fn(dict(path=str(too_large)))
            self.assertFalse(res["ok"])
            self.assertEqual(res["error"]["code"], "BACKUP_TOO_LARGE")

        # Malformed JSON, non-UTF8, NaN, bad format, bad backupVersion, unknown section 'cache'
        bad_cases = [
            ("corrupt.json", b"{not-json"),
            ("bad-utf8.json", b"\xff\xfe\x00\x80"),
            (
                "nan.json",
                b'{"format":"universe-box-backup","backupVersion":1,"appVersion":"0.4.3",'
                b'"exportedAt":"2027-01-02T07:30:00Z","sections":{"workspace":{"schemaVersion":2,'
                b'"targets":[{"id":"main","name":"M","role":"main","parentId":null,"order":0,'
                b'"pinned":false,"orbitRadius":NaN}]}}}',
            ),
            (
                "wrong-format.json",
                json.dumps(
                    dict(
                        format="other-app",
                        backupVersion=1,
                        appVersion="0.4.3",
                        exportedAt="2027-01-02T07:30:00Z",
                        sections=dict(appearance=dict(theme="deep_space", accent=None, stardust_density=50, soft_motion=True)),
                    )
                ).encode("utf-8"),
            ),
            (
                "future-version.json",
                json.dumps(
                    dict(
                        format=BACKUP_FORMAT,
                        backupVersion=2,
                        appVersion="9.0.0",
                        exportedAt="2027-01-02T07:30:00Z",
                        sections=dict(appearance=dict(theme="deep_space", accent=None, stardust_density=50, soft_motion=True)),
                    )
                ).encode("utf-8"),
            ),
            (
                "bool-version.json",
                json.dumps(
                    dict(
                        format=BACKUP_FORMAT,
                        backupVersion=True,
                        appVersion="0.4.3",
                        exportedAt="2027-01-02T07:30:00Z",
                        sections=dict(appearance=dict(theme="deep_space", accent=None, stardust_density=50, soft_motion=True)),
                    )
                ).encode("utf-8"),
            ),
            (
                "empty-sections.json",
                json.dumps(
                    dict(
                        format=BACKUP_FORMAT,
                        backupVersion=1,
                        appVersion="0.4.3",
                        exportedAt="2027-01-02T07:30:00Z",
                        sections={},
                    )
                ).encode("utf-8"),
            ),
            (
                "cache-section.json",
                json.dumps(
                    dict(
                        format=BACKUP_FORMAT,
                        backupVersion=1,
                        appVersion="0.4.3",
                        exportedAt="2027-01-02T07:30:00Z",
                        sections=dict(cache={}),
                    )
                ).encode("utf-8"),
            ),
        ]
        for fname, raw in bad_cases:
            p = self.export_dir / fname
            p.write_bytes(raw)
            for fn in (self.api.pick_import_config, self.api.import_config):
                res = fn(dict(path=str(p)))
                self.assertFalse(res["ok"], f"{fname} should be rejected")
                self.assertEqual(res["error"]["code"], "INVALID_BACKUP", f"{fname}: {res}")

        # Workspace structural rejections: schemaVersion > 2, 0 main targets, cycle, > 64 targets, dangerous protocols
        bad_workspaces = [
            # schemaVersion 3
            dict(
                schemaVersion=3,
                targets=[dict(id="main", name="主星", role="main", parentId=None, order=0, pinned=False)],
                assignments={},
                pinnedItems={},
                nextPinOrder=0,
                externalItems={},
            ),
            # 0 main targets (only satellite)
            dict(
                schemaVersion=2,
                targets=[dict(id="work", name="办公", role="satellite", parentId="work", order=0, pinned=False)],
                assignments={},
                pinnedItems={},
                nextPinOrder=0,
                externalItems={},
            ),
            # parentId self-cycle on satellite (even with valid main)
            dict(
                schemaVersion=2,
                targets=[
                    dict(id="main", name="主星", role="main", parentId=None, order=0, pinned=False),
                    dict(id="sat1", name="卫一", role="satellite", parentId="sat1", order=0, pinned=False),
                ],
                assignments={},
                pinnedItems={},
                nextPinOrder=0,
                externalItems={},
            ),
            # parentId mutual cycle (sat1 -> sat2 -> sat1)
            dict(
                schemaVersion=2,
                targets=[
                    dict(id="main", name="主星", role="main", parentId=None, order=0, pinned=False),
                    dict(id="sat1", name="卫一", role="satellite", parentId="sat2", order=0, pinned=False),
                    dict(id="sat2", name="卫二", role="satellite", parentId="sat1", order=1, pinned=False),
                ],
                assignments={},
                pinnedItems={},
                nextPinOrder=0,
                externalItems={},
            ),
            # main with non-null parentId
            dict(
                schemaVersion=2,
                targets=[dict(id="main", name="主星", role="main", parentId="main", order=0, pinned=False)],
                assignments={},
                pinnedItems={},
                nextPinOrder=0,
                externalItems={},
            ),
            # > 64 targets
            dict(
                schemaVersion=2,
                targets=[
                    dict(id="main", name="主星", role="main", parentId=None, order=0, pinned=False),
                    *[
                        dict(id=f"sat-{i}", name=f"星{i}", role="satellite", parentId="main", order=i, pinned=False)
                        for i in range(MAX_TARGETS)
                    ],
                ],
                assignments={},
                pinnedItems={},
                nextPinOrder=0,
                externalItems={},
            ),
        ]
        # Dangerous external protocols / UNC / device / traversal
        for bad_ext_path in (
            "javascript:alert(1)",
            "file:///C:/Windows/System32/cmd.exe",
            "https://evil.invalid/payload.exe",
            "ms-msdt:/id",
            r"\\server\share\evil.exe",
            r"\\?\UNC\server\share\evil.exe",
            r"\\.\COM1",
            r"C:\Temp\..\Windows\cmd.exe",
            r"C:\Temp\CON.txt",
            r"C:\Temp\backup.txt:ads",
        ):
            bad_workspaces.append(
                dict(
                    schemaVersion=2,
                    targets=[dict(id="main", name="主星", role="main", parentId=None, order=0, pinned=False)],
                    assignments={},
                    pinnedItems={},
                    nextPinOrder=0,
                    externalItems={
                        "a" * 64: dict(path=bad_ext_path, name="bad.exe", kind="file")
                    },
                )
            )

        for idx, ws in enumerate(bad_workspaces):
            p = self.export_dir / f"bad-ws-{idx}.json"
            p.write_text(json.dumps(self._make_valid_backup_dict(workspace=ws)), encoding="utf-8")
            for fn in (self.api.pick_import_config, self.api.import_config):
                res = fn(dict(path=str(p)))
                self.assertFalse(res["ok"], f"bad-ws-{idx} should fail")
                self.assertEqual(res["error"]["code"], "INVALID_BACKUP", f"bad-ws-{idx}: {res}")

        # Verify ZERO writes or mutations to live config files and no .pre-import-backup created!
        live_after = {
            p.name: p.read_bytes()
            for p in self.data_dir.iterdir()
            if p.is_file()
        }
        self.assertEqual(live_before, live_after)
        self.assertFalse((self.data_dir / PRE_IMPORT_BACKUP_DIRNAME).exists())
        self.changed.assert_not_called()

    def test_path_safety_rejects_non_json_device_traversal_unc_and_reparse_junction(self):
        bad_paths = [
            str(self.export_dir / "backup.txt"),
            str(self.export_dir / "backup.json.exe"),
            "relative.json",
            r"\\server\share\backup.json",
            r"\\.\NUL.json",
            str(self.export_dir / "CON.json"),
            str(self.export_dir / "NUL.json"),
            str(self.export_dir / "COM1.json"),
            str(self.export_dir / "LPT1.json"),
            str(self.export_dir) + r"\..\escaped.json",
            "file:///C:/backup.json",
            str(self.export_dir / "backup.json:stream"),
            # Internal data_dir protected targets (for export)
            str(self.data_dir / "workspace.json"),
            str(self.data_dir / "cache" / "desktop-v1.json"),
        ]
        for bad_path in bad_paths:
            res = self.api.export_config(dict(path=bad_path))
            self.assertFalse(res["ok"], f"export should reject {bad_path}")
            self.assertEqual(res["error"]["code"], "INVALID_ARGUMENT", f"{bad_path}: {res}")

        # NTFS Junction (reparse point directory) works without admin rights on Windows
        real_dir = self.base / "real_target"
        real_dir.mkdir()
        real_file = real_dir / "sample.json"
        real_file.write_text(
            json.dumps(
                self._make_valid_backup_dict(
                    appearance=dict(theme="aurora", accent=None, stardust_density=40, soft_motion=True)
                )
            ),
            encoding="utf-8",
        )
        junction_dir = self.base / "junction_exports"
        proc = subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(junction_dir), str(real_dir)],
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertEqual(proc.returncode, 0, f"mklink /J failed: {proc.stdout} {proc.stderr}")
        self.assertTrue(
            bool(junction_dir.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)
        )

        junc_file = junction_dir / "sample.json"
        for fn in (self.api.export_config, self.api.pick_import_config, self.api.import_config):
            res = fn(dict(path=str(junc_file)))
            self.assertFalse(res["ok"])
            self.assertEqual(res["error"]["code"], "INVALID_ARGUMENT")

        # File-level reparse point check via lstat mock
        fake_st = os.stat_result((stat.S_IFREG | 0o666, 0, 0, 1, 0, 0, 100, 0, 0, 0))
        with patch.object(Path, "lstat", side_effect=lambda p=None: Mock(
            st_mode=stat.S_IFREG | 0o666,
            st_size=100,
            st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT,
        )):
            res = self.api.pick_import_config(dict(path=str(real_file)))
            self.assertFalse(res["ok"])
            self.assertEqual(res["error"]["code"], "INVALID_ARGUMENT")

        # Missing import file returns IO_ERROR
        missing_file = self.export_dir / "does-not-exist.json"
        for fn in (self.api.pick_import_config, self.api.import_config):
            res = fn(dict(path=str(missing_file)))
            self.assertFalse(res["ok"])
            self.assertEqual(res["error"]["code"], "IO_ERROR")

    def test_full_import_cross_restart_missing_external_pre_backup_and_desktop_clean(self):
        # Export rich backup from source data_dir
        design_id = self._populate_rich_configs()
        backup_file = self.export_dir / "full-backup.json"
        self.assertTrue(self.api.export_config(dict(path=str(backup_file), includeUsageStats=True))["ok"])

        # Add a non-existent valid local external path into backup to verify smooth missing marking
        doc = json.loads(backup_file.read_text(encoding="utf-8"))
        missing_ext_path = str(self.ext_dir / "NotPresentOnTargetMachine.pdf")
        missing_ext_id = digest("external", Path(missing_ext_path))
        doc["sections"]["workspace"]["externalItems"][missing_ext_id] = dict(
            path=missing_ext_path,
            name="NotPresentOnTargetMachine.pdf",
            kind="file",
            category="file",
            targetExt=".pdf",
        )
        doc["sections"]["workspace"]["assignments"][missing_ext_id] = design_id
        backup_file.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")

        # Preview warns about the missing external path without failing
        preview = self.api.pick_import_config(dict(path=str(backup_file)))
        self.assertTrue(preview["ok"])
        self.assertEqual(preview["data"]["summary"]["externalCount"], 2)
        self.assertTrue(any("失联" in w for w in preview["data"]["warnings"]))

        # Import into a fresh target appdata directory (simulating another machine / clean profile)
        target_data_dir = self.base / "target_appdata"
        target_data_dir.mkdir()
        target_api, target_mgrs = self._build_stack(target_data_dir)
        # Seed a distinct initial appearance so pre-import backup captures prior state
        self.assertTrue(
            target_api.save_appearance(
                dict(theme="amber", accent="#FFAA00", stardust_density=20, soft_motion=True)
            )["ok"]
        )
        self.assertTrue(target_api.get_workspace()["ok"])
        desktop_user_before = sorted(p.name for p in self.user_dir.iterdir())
        desktop_pub_before = sorted(p.name for p in self.public_dir.iterdir())
        self.changed.reset_mock()

        # First import
        self.clock_now[0] = datetime(2027, 1, 2, 8, 0, 1, tzinfo=timezone.utc)
        imported = target_api.import_config(dict(path=str(backup_file)))
        self.assertTrue(imported["ok"], imported)
        idata = imported["data"]
        self.assertEqual(idata["importedSections"], list(ALL_SECTIONS))
        self.assertEqual(idata["skippedSections"], [])
        self.assertTrue(any("失联" in w for w in idata["warnings"]))
        self.changed.assert_called_once()

        # Pre-import backup exists inside target_data_dir/.pre-import-backup/ (NOT on Desktop!)
        pre_dir = target_data_dir / PRE_IMPORT_BACKUP_DIRNAME
        self.assertTrue(pre_dir.is_dir())
        pre_entries = list(pre_dir.iterdir())
        self.assertEqual(len(pre_entries), 1)
        self.assertEqual(Path(idata["backupPath"]), pre_entries[0])
        pre_doc = json.loads(pre_entries[0].read_text(encoding="utf-8"))
        self.assertEqual(pre_doc["sections"]["appearance"]["theme"], "amber")
        self.assertEqual(sorted(p.name for p in self.user_dir.iterdir()), desktop_user_before)
        self.assertEqual(sorted(p.name for p in self.public_dir.iterdir()), desktop_pub_before)

        # Live in-memory state immediately reflects imported configs
        self.assertEqual(idata["appearance"]["theme"], "nebula")
        self.assertEqual(idata["appearance"]["accent"], "#38BDF8")
        self.assertEqual(idata["hotkey"]["accelerator"], "Ctrl+Alt+K")
        self.assertEqual(idata["hotkey"]["focus_search"], False)
        self.assertTrue(idata["autoRules"]["autoApplyOnNew"])
        self.assertEqual(len(idata["autoRules"]["rules"]), 1)
        self.assertEqual(idata["autoRules"]["rules"][0]["id"], "rule-pdf-work")

        items_by_id = {item["id"]: item for item in idata["snapshot"]["items"]}
        self.assertEqual(items_by_id[self.doc_a_id]["targetId"], "work")
        self.assertTrue(items_by_id[self.doc_a_id]["pinned"])
        self.assertEqual(items_by_id[self.ext_ok_id]["missing"], False)
        self.assertEqual(items_by_id[missing_ext_id]["missing"], True)
        self.assertEqual(items_by_id[missing_ext_id]["targetId"], design_id)
        self.assertIsNone(items_by_id[missing_ext_id]["iconUrl"])

        # Managers reflect imported state immediately
        self.assertEqual(target_api.get_launch_profiles()["data"]["targets"]["work"]["delay_ms"], 400)
        self.assertEqual(target_api.get_item_meta()["data"]["items"][self.doc_a_id]["alias"], "季度总结")
        self.assertEqual(target_api.get_usage_stats()["data"]["sort_mode"], "most_used")
        self.assertEqual(target_api.get_usage_stats()["data"]["items"][self.doc_a_id]["launch_count"], 2)

        # Second import keeps ONLY latest 1 file in .pre-import-backup/
        self.clock_now[0] = datetime(2027, 1, 2, 8, 5, 2, tzinfo=timezone.utc)
        imported2 = target_api.import_config(dict(path=str(backup_file), sections=["appearance"]))
        self.assertTrue(imported2["ok"])
        pre_entries_2 = list(pre_dir.iterdir())
        self.assertEqual(len(pre_entries_2), 1)
        self.assertEqual(Path(imported2["data"]["backupPath"]), pre_entries_2[0])

        # Cross-restart persistence: brand-new stack reading target_data_dir sees all imported configs!
        restarted_api, _ = self._build_stack(target_data_dir)
        ws_after = restarted_api.get_workspace()["data"]
        ws_items = {i["id"]: i for i in ws_after["items"]}
        self.assertEqual(ws_items[self.doc_a_id]["targetId"], "work")
        self.assertTrue(ws_items[self.doc_a_id]["pinned"])
        self.assertTrue(ws_items[missing_ext_id]["missing"])
        self.assertTrue(any(t["id"] == design_id and t["pinned"] for t in ws_after["targets"]))
        self.assertEqual(restarted_api.get_settings()["data"]["appearance"]["theme"], "nebula")
        self.assertEqual(restarted_api.get_hotkey_settings()["data"]["accelerator"], "Ctrl+Alt+K")
        self.assertEqual(restarted_api.get_auto_rules()["data"]["rules"][0]["id"], "rule-pdf-work")
        self.assertEqual(restarted_api.get_launch_profiles()["data"]["targets"]["work"]["delay_ms"], 400)
        self.assertEqual(restarted_api.get_item_meta()["data"]["items"][self.doc_a_id]["alias"], "季度总结")
        self.assertEqual(restarted_api.get_usage_stats()["data"]["sort_mode"], "most_used")

    def test_selective_import_leaves_unselected_config_files_untouched(self):
        self._populate_rich_configs()
        orig_ws_bytes = (self.data_dir / "workspace.json").read_bytes()
        orig_hk_bytes = (self.data_dir / "hotkey.json").read_bytes()
        orig_lp_bytes = (self.data_dir / "launch_profiles.json").read_bytes()
        orig_im_bytes = (self.data_dir / "item_meta.json").read_bytes()
        orig_us_bytes = (self.data_dir / "usage_stats.json").read_bytes()

        # Build a backup with different appearance & autoRules + different workspace
        backup_path = self.export_dir / "selective.json"
        backup_doc = self._make_valid_backup_dict(
            sections=dict(
                workspace=dict(
                    schemaVersion=2,
                    targets=[dict(id="main", name="被跳过的星", role="main", parentId=None, order=0, pinned=False)],
                    assignments={},
                    pinnedItems={},
                    nextPinOrder=0,
                    externalItems={},
                ),
                appearance=dict(theme="aurora", accent="#22C55E", stardust_density=30, soft_motion=True),
                autoRules=dict(
                    version=1,
                    autoApplyOnNew=False,
                    rules=[
                        dict(
                            id="rule-txt-files",
                            name="文本归档",
                            enabled=True,
                            targetId="files",
                            extensions=[".txt"],
                            keywords=[],
                            matchMode="any",
                        )
                    ],
                ),
            )
        )
        backup_path.write_text(json.dumps(backup_doc, ensure_ascii=False), encoding="utf-8")

        res = self.api.import_config(dict(path=str(backup_path), sections=["appearance", "autoRules"]))
        self.assertTrue(res["ok"], res)
        data = res["data"]
        self.assertEqual(data["importedSections"], ["appearance", "autoRules"])
        self.assertEqual(data["skippedSections"], ["workspace"])
        self.assertEqual(data["appearance"]["theme"], "aurora")
        self.assertEqual(data["appearance"]["accent"], "#22C55E")
        self.assertEqual(data["autoRules"]["rules"][0]["id"], "rule-txt-files")
        self.assertFalse(data["autoRules"]["autoApplyOnNew"])

        # Unselected config files are byte-for-byte unchanged!
        self.assertEqual((self.data_dir / "workspace.json").read_bytes(), orig_ws_bytes)
        self.assertEqual((self.data_dir / "hotkey.json").read_bytes(), orig_hk_bytes)
        self.assertEqual((self.data_dir / "launch_profiles.json").read_bytes(), orig_lp_bytes)
        self.assertEqual((self.data_dir / "item_meta.json").read_bytes(), orig_im_bytes)
        self.assertEqual((self.data_dir / "usage_stats.json").read_bytes(), orig_us_bytes)

        # Requesting only a section absent from the backup fails cleanly with INVALID_ARGUMENT
        bad_sel = self.api.import_config(dict(path=str(backup_path), sections=["usageStats"]))
        self.assertFalse(bad_sel["ok"])
        self.assertEqual(bad_sel["error"]["code"], "INVALID_ARGUMENT")

    def test_launch_on_login_is_never_modified_during_appearance_import(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        self.startup.status.return_value = dict(enabled=False, supported=True, conflict=False, error=None)
        self.startup.set.reset_mock()

        backup_path = self.export_dir / "with-autostart.json"
        backup_doc = self._make_valid_backup_dict(
            appearance=dict(
                theme="amber",
                accent="#F59E0B",
                stardust_density=65,
                soft_motion=False,
                launchOnLogin=True,
            )
        )
        backup_path.write_text(json.dumps(backup_doc), encoding="utf-8")

        preview = self.api.pick_import_config(dict(path=str(backup_path)))
        self.assertTrue(preview["ok"])
        self.assertTrue(any("开机自启" in w for w in preview["data"]["warnings"]))

        imported = self.api.import_config(dict(path=str(backup_path)))
        self.assertTrue(imported["ok"], imported)
        self.assertEqual(imported["data"]["appearance"]["theme"], "amber")
        self.assertEqual(imported["data"]["appearance"]["accent"], "#F59E0B")
        self.assertTrue(any("开机自启" in w for w in imported["data"]["warnings"]))

        # Autostart startup manager was NEVER written to, and appearance.json has no launchOnLogin key
        self.startup.set.assert_not_called()
        settings_after = self.api.get_settings()["data"]
        self.assertEqual(settings_after["autostart"]["enabled"], False)
        on_disk = json.loads((self.data_dir / "appearance.json").read_text(encoding="utf-8"))
        self.assertNotIn("launchOnLogin", on_disk)
        self.assertEqual(set(on_disk.keys()), {"theme", "accent", "stardust_density", "soft_motion"})

    def test_hotkey_hot_reload_and_conflict_warning_never_aborts_import(self):
        # Conflict on Ctrl+Shift+X (MOD_CONTROL=2 | MOD_SHIFT=4 = 6, VK_X=0x58)
        conflict_key = (0x0002 | 0x0004, ord("X"))
        backend = _FakeHotkeyBackend(conflict_keys={conflict_key})
        api, mgrs = self._build_stack(self.data_dir, hotkey_backend=backend)
        form = _FakeForm()
        initial_hk = mgrs["hotkey"].attach(form)
        self.assertTrue(initial_hk["registered"])
        self.assertEqual(initial_hk["accelerator"], "Alt+Space")
        self.assertTrue(api.get_workspace()["ok"])

        # 1. Clean hot-reload to Ctrl+Alt+U succeeds without warnings
        ok_backup = self.export_dir / "hk-ok.json"
        ok_backup.write_text(
            json.dumps(
                self._make_valid_backup_dict(
                    hotkey=dict(enabled=True, accelerator="Ctrl+Alt+U", focus_search=False)
                )
            ),
            encoding="utf-8",
        )
        res_ok = api.import_config(dict(path=str(ok_backup)))
        self.assertTrue(res_ok["ok"], res_ok)
        self.assertEqual(res_ok["data"]["warnings"], [])
        self.assertEqual(res_ok["data"]["hotkey"]["accelerator"], "Ctrl+Alt+U")
        self.assertEqual(res_ok["data"]["hotkey"]["status"], "active")
        self.assertTrue(res_ok["data"]["hotkey"]["registered"])

        # 2. Conflicting hotkey Ctrl+Shift+X + appearance: import still succeeds, appearance applied, conflict in warnings!
        conflict_backup = self.export_dir / "hk-conflict.json"
        conflict_backup.write_text(
            json.dumps(
                self._make_valid_backup_dict(
                    appearance=dict(theme="nebula", accent="#A855F7", stardust_density=90, soft_motion=True),
                    hotkey=dict(enabled=True, accelerator="Ctrl+Shift+X", focus_search=True),
                )
            ),
            encoding="utf-8",
        )
        res_conf = api.import_config(dict(path=str(conflict_backup)))
        self.assertTrue(res_conf["ok"], res_conf)
        self.assertEqual(res_conf["data"]["importedSections"], ["appearance", "hotkey"])
        self.assertEqual(res_conf["data"]["appearance"]["theme"], "nebula")
        self.assertEqual(res_conf["data"]["hotkey"]["accelerator"], "Ctrl+Shift+X")
        self.assertEqual(res_conf["data"]["hotkey"]["status"], "conflict")
        self.assertFalse(res_conf["data"]["hotkey"]["registered"])
        self.assertTrue(any("Ctrl+Shift+X" in w and "占用" in w for w in res_conf["data"]["warnings"]))

        # 3. Importing disabled hotkey unregisters cleanly
        off_backup = self.export_dir / "hk-off.json"
        off_backup.write_text(
            json.dumps(
                self._make_valid_backup_dict(
                    hotkey=dict(enabled=False, accelerator="Alt+Space", focus_search=True)
                )
            ),
            encoding="utf-8",
        )
        res_off = api.import_config(dict(path=str(off_backup)))
        self.assertTrue(res_off["ok"], res_off)
        self.assertEqual(res_off["data"]["hotkey"]["status"], "disabled")
        self.assertFalse(res_off["data"]["hotkey"]["registered"])
        self.assertEqual(res_off["data"]["warnings"], [])

    def test_mid_import_write_failure_rolls_back_all_previously_written_files(self):
        self._populate_rich_configs()
        ws_before = (self.data_dir / "workspace.json").read_bytes()
        app_before = (self.data_dir / "appearance.json").read_bytes()

        backup_path = self.export_dir / "rollback-test.json"
        backup_path.write_text(
            json.dumps(
                self._make_valid_backup_dict(
                    workspace=dict(
                        schemaVersion=2,
                        targets=[dict(id="main", name="临时星球", role="main", parentId=None, order=0, pinned=False)],
                        assignments={},
                        pinnedItems={},
                        nextPinOrder=0,
                        externalItems={},
                    ),
                    appearance=dict(theme="aurora", accent="#10B981", stardust_density=10, soft_motion=True),
                ),
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )

        from backend import config_backup as cb_mod

        real_write_json = cb_mod._atomic_write_json

        def flaky_write_json(path, data, **kwargs):
            if Path(path).name == "appearance.json":
                raise OSError("simulated disk full")
            return real_write_json(path, data, **kwargs)

        with patch.object(cb_mod, "_atomic_write_json", side_effect=flaky_write_json):
            res = self.api.import_config(dict(path=str(backup_path)))

        self.assertFalse(res["ok"])
        self.assertEqual(res["error"]["code"], "IO_ERROR")
        # Both workspace.json (written before failure) and appearance.json must match pre-import bytes!
        self.assertEqual((self.data_dir / "workspace.json").read_bytes(), ws_before)
        self.assertEqual((self.data_dir / "appearance.json").read_bytes(), app_before)

    def test_workspace_schema_v1_backup_normalizes_cleanly_to_v2(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        v1_backup = self.export_dir / "v1-backup.json"
        v1_backup.write_text(
            json.dumps(
                self._make_valid_backup_dict(
                    workspace=dict(
                        schemaVersion=1,
                        targets=[
                            dict(id="main", name="主星球"),
                            dict(id="work", name="办公"),
                        ],
                        assignments={self.doc_a_id: "work"},
                    )
                ),
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        res = self.api.import_config(dict(path=str(v1_backup)))
        self.assertTrue(res["ok"], res)
        self.assertEqual(res["data"]["snapshot"]["schemaVersion"], SCHEMA_VERSION)
        self.assertTrue(any("v1" in w for w in res["data"]["warnings"]))
        by_id = {i["id"]: i for i in res["data"]["snapshot"]["items"]}
        self.assertEqual(by_id[self.doc_a_id]["targetId"], "work")

    def test_make_config_file_dialog_helper(self):
        fake_webview = Mock()
        fake_webview.FileDialog.SAVE = 30
        fake_webview.FileDialog.OPEN = 10
        fake_window = Mock()
        fake_window.create_file_dialog.side_effect = [
            (r"C:\exports\universe-box-backup-20270102.json",),
            (r"C:\exports\chosen.json",),
        ]
        dialog = make_config_file_dialog(lambda: fake_window, fake_webview)
        saved = dialog("save", default_filename="universe-box-backup-20270102.json")
        self.assertEqual(saved, (r"C:\exports\universe-box-backup-20270102.json",))
        opened = dialog("open")
        self.assertEqual(opened, (r"C:\exports\chosen.json",))
        self.assertEqual(fake_window.create_file_dialog.call_count, 2)
        save_call = fake_window.create_file_dialog.call_args_list[0]
        self.assertEqual(save_call.args, (30,))
        self.assertEqual(save_call.kwargs["save_filename"], "universe-box-backup-20270102.json")
        self.assertIn("*.json", save_call.kwargs["file_types"][0])
        open_call = fake_window.create_file_dialog.call_args_list[1]
        self.assertEqual(open_call.args, (10,))
        self.assertEqual(open_call.kwargs["allow_multiple"], False)


if __name__ == "__main__":
    unittest.main()
