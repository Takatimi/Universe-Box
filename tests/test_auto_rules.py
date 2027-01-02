"""Unit tests for Feature 6: lightweight auto-classification rules (auto_rules.json)."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

from backend.auto_rules import (
    AUTO_RULES_VERSION,
    AutoRulesManager,
    MAX_AUTO_RULES,
    RULE_ID_RE,
)
from backend.bridge import Api
from backend.hotkey import HotkeyManager
from backend.item_meta import ItemMetaManager
from backend.launch_profiles import LaunchProfileManager
from backend.service import Desktop, SCHEMA_VERSION, digest
from backend.settings import Settings
from backend.usage_stats import UsageStatsManager
from backend.windows import inspect_lnk


class _FakeShell:
    def __init__(self, user_dir, public_dir):
        self._roots = {"user": user_dir, "public": public_dir}
        self.roots_calls = 0
        self.icon_calls = 0
        self.lnk_map = {}

    def roots(self):
        self.roots_calls += 1
        return dict(self._roots)

    def icon(self, path):
        self.icon_calls += 1
        return f"data:image/png;base64,{path.name}"

    def inspect_lnk(self, path):
        if path in self.lnk_map:
            return self.lnk_map[path]
        return inspect_lnk(path)

    def check(self, path):
        return None

    def open(self, path):
        return None


class Feature6AutoRulesTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="ubox-feat6-")
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.user_dir = self.base / "user"
        self.public_dir = self.base / "public"
        self.ext_dir = self.base / "external"
        self.data_dir = self.base / "appdata"
        for d in (self.user_dir, self.public_dir, self.ext_dir, self.data_dir):
            d.mkdir(parents=True)

        self.report_pdf = self.user_dir / "Q1_Report.PDF"
        self.invoice_docx = self.user_dir / "Invoice_2026.docx"
        self.tool_exe = self.user_dir / "HelperTool.exe"
        self.dot_folder = self.user_dir / "Release.pdf"
        self.plain_txt = self.user_dir / "Notes.txt"
        self.app_lnk = self.user_dir / "StudioLink.lnk"
        self.broken_lnk = self.user_dir / "BrokenDoc.lnk"
        self.pub_mp4 = self.public_dir / "DemoClip.mp4"

        self.target_exe = self.ext_dir / "Studio.exe"
        self.ext_pdf = self.ext_dir / "Handbook.pdf"
        self.ext_gone = self.ext_dir / "Vanished.pdf"

        self.report_pdf.write_text("pdf", encoding="utf-8")
        self.invoice_docx.write_text("docx", encoding="utf-8")
        self.tool_exe.write_bytes(b"MZ")
        self.dot_folder.mkdir()
        self.plain_txt.write_text("notes", encoding="utf-8")
        self.app_lnk.write_bytes(b"fake-lnk-ok")
        self.broken_lnk.write_bytes(b"fake-lnk-broken")
        self.pub_mp4.write_bytes(b"mp4")
        self.target_exe.write_bytes(b"MZ")
        self.ext_pdf.write_text("handbook", encoding="utf-8")
        self.ext_gone.write_text("gone", encoding="utf-8")

        self.report_id = digest("user", self.report_pdf)
        self.invoice_id = digest("user", self.invoice_docx)
        self.tool_id = digest("user", self.tool_exe)
        self.dot_folder_id = digest("user", self.dot_folder)
        self.plain_id = digest("user", self.plain_txt)
        self.app_lnk_id = digest("user", self.app_lnk)
        self.broken_lnk_id = digest("user", self.broken_lnk)
        self.pub_mp4_id = digest("public", self.pub_mp4)

        self.shell = _FakeShell(self.user_dir, self.public_dir)
        self.shell.lnk_map[self.app_lnk] = (str(self.target_exe), False, False, True)
        self.shell.lnk_map[self.broken_lnk] = (
            str(self.ext_dir / "DoesNotExist.pdf"),
            False,
            False,
            True,
        )

        self.picker = Mock(return_value=None)
        self.desktop = Desktop(self.shell, self.data_dir, picker=self.picker)
        self.settings = Settings(
            self.data_dir,
            startup=Mock(status=Mock(return_value=dict(enabled=False, supported=True))),
        )
        self.hotkey = HotkeyManager(self.data_dir)
        self.launch_profiles = LaunchProfileManager(self.desktop, sleep=lambda _s: None)
        self.item_meta = ItemMetaManager(self.data_dir)
        self.usage_stats = UsageStatsManager(self.data_dir, clock_ms=lambda: 1735522800000)
        self.auto_rules = AutoRulesManager(self.desktop, item_meta=self.item_meta)
        self.trusted = True
        self.changes = 0
        self.sync = threading.Event()
        self.api = Api(
            self.desktop,
            lambda: self.trusted,
            self._changed,
            self.sync,
            settings=self.settings,
            hotkey=self.hotkey,
            launch_profiles=self.launch_profiles,
            item_meta=self.item_meta,
            usage_stats=self.usage_stats,
            auto_rules=self.auto_rules,
        )

    def _changed(self):
        self.changes += 1

    def _assert_err(self, res, code):
        self.assertIsInstance(res, dict)
        self.assertFalse(res.get("ok"), f"expected error {code}, got {res!r}")
        self.assertNotIn("data", res)
        self.assertEqual(res["error"]["code"], code)
        msg = res["error"]["message"]
        self.assertIsInstance(msg, str)
        self.assertTrue(len(msg) > 0)
        for forbidden in ("\\", ":/", "Traceback", str(self.base)):
            self.assertNotIn(forbidden, msg)

    def _item_map(self, snapshot):
        return {item["id"]: item for item in snapshot["items"]}

    def _add_external_items(self):
        self.picker.return_value = [str(self.ext_pdf), str(self.ext_gone)]
        res = self.api.pick_external_items(None, "file")
        self.assertTrue(res["ok"], res)
        ext_live_id = digest("external", self.ext_pdf)
        ext_missing_id = digest("external", self.ext_gone)
        self.ext_gone.unlink()
        ws = self.api.get_workspace()
        self.assertTrue(ws["ok"])
        items = self._item_map(ws["data"])
        self.assertFalse(items[ext_live_id]["missing"])
        self.assertTrue(items[ext_missing_id]["missing"])
        return ext_live_id, ext_missing_id

    # ------------------------------------------------------------------
    # 1. Zero-write default read & config isolation
    # ------------------------------------------------------------------

    def test_zero_write_default_read_and_five_existing_configs_untouched(self):
        with patch("os.replace", wraps=os.replace) as mock_replace:
            res = self.api.get_auto_rules()
        self.assertEqual(
            res,
            dict(
                ok=True,
                data=dict(
                    version=AUTO_RULES_VERSION,
                    autoApplyOnNew=False,
                    rules=[],
                    maxRules=MAX_AUTO_RULES,
                ),
            ),
        )
        self.assertEqual(mock_replace.call_count, 0)
        self.assertFalse(self.auto_rules.path.exists())

        # Populate workspace.json + all 5 existing config files
        self.assertTrue(self.api.get_workspace()["ok"])
        self.assertTrue(self.api.assign_item(self.plain_id, "files")["ok"])
        self.assertTrue(
            self.api.save_appearance(
                {
                    "theme": "aurora",
                    "accent": "#38bdf8",
                    "stardust_density": 40,
                    "soft_motion": True,
                }
            )["ok"]
        )
        self.assertTrue(
            self.api.set_hotkey_settings(
                {"enabled": False, "accelerator": "Ctrl+Shift+U", "focus_search": False}
            )["ok"]
        )
        self.assertTrue(
            self.api.set_launch_profile(
                {"target_id": "files", "item_ids": [self.plain_id], "delay_ms": 200}
            )["ok"]
        )
        self.assertTrue(
            self.api.set_item_meta(
                {"item_id": self.plain_id, "alias": "日常笔记", "note": "保留"}
            )["ok"]
        )
        self.assertTrue(self.api.set_sort_mode({"sort_mode": "recent"})["ok"])

        aux_files = {
            "appearance.json": self.data_dir / "appearance.json",
            "hotkey.json": self.data_dir / "hotkey.json",
            "launch_profiles.json": self.data_dir / "launch_profiles.json",
            "item_meta.json": self.data_dir / "item_meta.json",
            "usage_stats.json": self.data_dir / "usage_stats.json",
        }
        before_bytes = {name: p.read_bytes() for name, p in aux_files.items()}
        before_mtimes = {name: p.stat().st_mtime_ns for name, p in aux_files.items()}

        # Save, preview, and apply auto rules
        save_res = self.api.save_auto_rules(
            {
                "autoApplyOnNew": False,
                "rules": [
                    {
                        "id": "rule-docs",
                        "name": "文档归类",
                        "targetId": "work",
                        "extensions": ["PDF", ".DOCX"],
                    }
                ],
            }
        )
        self.assertTrue(save_res["ok"], save_res)
        self.assertTrue(self.auto_rules.path.is_file())
        self.assertTrue(self.api.preview_auto_classify()["ok"])
        self.assertTrue(self.api.apply_auto_classify()["ok"])

        # Verify workspace.json stays SCHEMA_VERSION = 2 and all 5 existing configs untouched
        ws_raw = json.loads(self.desktop.file.read_text(encoding="utf-8"))
        self.assertEqual(ws_raw["schemaVersion"], SCHEMA_VERSION)
        self.assertEqual(ws_raw["assignments"][self.plain_id], "files")
        for name, path in aux_files.items():
            self.assertEqual(path.read_bytes(), before_bytes[name], f"{name} bytes changed")
            self.assertEqual(path.stat().st_mtime_ns, before_mtimes[name], f"{name} mtime changed")

    # ------------------------------------------------------------------
    # 2. Corrupted auto_rules.json degrades safely without destroying bytes
    # ------------------------------------------------------------------

    def test_corrupted_file_degrades_safely_and_preserves_original_bytes(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        corrupted_samples = [
            b"{not-valid-json",
            b"[]",
            b'{"version": 2, "autoApplyOnNew": false, "rules": []}',
            b'{"version": 1, "autoApplyOnNew": "yes", "rules": []}',
            b'{"version": 1, "autoApplyOnNew": false, "rules": [{"id": "r1", "name": "x", "enabled": true, "targetId": "work", "extensions": [], "keywords": [], "matchMode": "any"}]}',
            b'{"version": 1, "autoApplyOnNew": false, "rules": [{"id": "dup", "name": "a", "enabled": true, "targetId": "work", "extensions": [".pdf"], "keywords": [], "matchMode": "any"}, {"id": "dup", "name": "b", "enabled": true, "targetId": "files", "extensions": [".txt"], "keywords": [], "matchMode": "any"}]}',
            b"\xff\xfe\x00\x00",
        ]

        for raw_bytes in corrupted_samples:
            self.auto_rules.path.write_bytes(raw_bytes)
            with patch("os.replace", wraps=os.replace) as mock_replace:
                got = self.api.get_auto_rules()
                prev = self.api.preview_auto_classify()
                ws = self.api.get_workspace()
                bad_save = self.api.save_auto_rules({"rules": [{"name": "bad", "targetId": "work"}]})
            self.assertEqual(mock_replace.call_count, 0)
            self.assertEqual(
                got,
                dict(
                    ok=True,
                    data=dict(version=1, autoApplyOnNew=False, rules=[], maxRules=MAX_AUTO_RULES),
                ),
            )
            self.assertTrue(prev["ok"])
            self.assertEqual(prev["data"]["suggestions"], [])
            self.assertEqual(prev["data"]["matchedCount"], 0)
            self.assertTrue(ws["ok"])
            self._assert_err(bad_save, "INVALID_ARGUMENT")
            # Original corrupted bytes are completely preserved!
            self.assertEqual(self.auto_rules.path.read_bytes(), raw_bytes)

        # Valid save recovers cleanly via atomic replace
        recover = self.api.save_auto_rules(
            {"rules": [{"id": "ok-1", "name": "恢复规则", "targetId": "work", "extensions": [".pdf"]}]}
        )
        self.assertTrue(recover["ok"], recover)
        self.assertEqual(len(self.api.get_auto_rules()["data"]["rules"]), 1)

    # ------------------------------------------------------------------
    # 3. Full batch validation, limits, target existence & atomic rejection
    # ------------------------------------------------------------------

    def test_validation_limits_invalid_target_and_atomic_batch_rejection(self):
        self.assertTrue(self.api.get_workspace()["ok"])

        # Seed a known valid config first so we can verify rejected batches leave disk untouched
        seed = self.api.save_auto_rules(
            {
                "autoApplyOnNew": True,
                "rules": [
                    {
                        "id": "seed-rule",
                        "name": "初始规则",
                        "targetId": "work",
                        "extensions": [".pdf"],
                    }
                ],
            }
        )
        self.assertTrue(seed["ok"], seed)
        disk_before = self.auto_rules.path.read_bytes()

        # Verify omitting autoApplyOnNew preserves True
        preserve_res = self.api.save_auto_rules(
            {
                "rules": [
                    {
                        "id": "seed-rule",
                        "name": "初始规则",
                        "targetId": "work",
                        "extensions": [".pdf"],
                    }
                ]
            }
        )
        self.assertTrue(preserve_res["ok"])
        self.assertTrue(preserve_res["data"]["config"]["autoApplyOnNew"])
        disk_before = self.auto_rules.path.read_bytes()

        valid_rule = {
            "id": "good-1",
            "name": "合法规则",
            "targetId": "work",
            "extensions": [".pdf"],
        }

        invalid_payloads = [
            {},  # missing rules
            {"rules": "not-a-list"},
            {"rules": [], "autoApplyOnNew": "true"},
            {"rules": [], "autoApplyOnNew": 1},
            {"rules": [], "autoApplyOnNew": None},
            {"rules": [], "extra": 1},
            {"rules": ["not-a-dict"]},
            # Too many rules (65 > 64)
            {
                "rules": [
                    {
                        "id": f"r-{i}",
                        "name": f"Rule {i}",
                        "targetId": "work",
                        "extensions": [".pdf"],
                    }
                    for i in range(MAX_AUTO_RULES + 1)
                ]
            },
            # Duplicate explicit IDs (second rule causes whole batch rejection)
            {
                "rules": [
                    valid_rule,
                    {
                        "id": "good-1",
                        "name": "重复ID",
                        "targetId": "files",
                        "extensions": [".txt"],
                    },
                ]
            },
            # Invalid ID formats
            {"rules": [dict(valid_rule, id="")]},
            {"rules": [dict(valid_rule, id="bad id space")]},
            {"rules": [dict(valid_rule, id="bad/slash")]},
            {"rules": [dict(valid_rule, id="a" * 65)]},
            {"rules": [dict(valid_rule, id=123)]},
            # Invalid name
            {"rules": [{"targetId": "work", "extensions": [".pdf"]}]},
            {"rules": [dict(valid_rule, name="")]},
            {"rules": [dict(valid_rule, name="   ")]},
            {"rules": [dict(valid_rule, name="x" * 49)]},
            {"rules": [dict(valid_rule, name="bad\nname")]},
            {"rules": [dict(valid_rule, name=123)]},
            # Invalid enabled
            {"rules": [dict(valid_rule, enabled="true")]},
            {"rules": [dict(valid_rule, enabled=1)]},
            {"rules": [dict(valid_rule, enabled=None)]},
            # Invalid targetId format
            {"rules": [{"name": "缺目标", "extensions": [".pdf"]}]},
            {"rules": [dict(valid_rule, targetId="")]},
            {"rules": [dict(valid_rule, targetId="bad target!")]},
            {"rules": [dict(valid_rule, targetId=None)]},
            # Invalid extensions
            {"rules": [dict(valid_rule, extensions="pdf")]},
            {"rules": [dict(valid_rule, extensions=[123])]},
            {"rules": [dict(valid_rule, extensions=[""])]},
            {"rules": [dict(valid_rule, extensions=["."])]},
            {"rules": [dict(valid_rule, extensions=["..pdf"])]},
            {"rules": [dict(valid_rule, extensions=["tar.gz"])]},
            {"rules": [dict(valid_rule, extensions=[".a_b"])]},
            {"rules": [dict(valid_rule, extensions=["." + "a" * 17])]},
            {"rules": [dict(valid_rule, extensions=[f".e{i}" for i in range(33)])]},
            # Invalid keywords
            {"rules": [dict(valid_rule, keywords="report")]},
            {"rules": [dict(valid_rule, keywords=[123])]},
            {"rules": [dict(valid_rule, keywords=[""])]},
            {"rules": [dict(valid_rule, keywords=["   "])]},
            {"rules": [dict(valid_rule, keywords=["k" * 49])]},
            {"rules": [dict(valid_rule, keywords=["bad\x00kw"])]},
            {"rules": [dict(valid_rule, keywords=[f"kw{i}" for i in range(33)])]},
            # Both extensions and keywords empty
            {"rules": [{"id": "empty-cond", "name": "空条件", "targetId": "work"}]},
            {
                "rules": [
                    {
                        "id": "empty-cond-2",
                        "name": "空条件2",
                        "targetId": "work",
                        "extensions": [],
                        "keywords": [],
                    }
                ]
            },
            # Invalid matchMode
            {"rules": [dict(valid_rule, matchMode="ALL")]},
            {"rules": [dict(valid_rule, matchMode="none")]},
            {"rules": [dict(valid_rule, matchMode=None)]},
            # Unknown rule field
            {"rules": [dict(valid_rule, unknownField=True)]},
        ]

        with patch("os.replace", wraps=os.replace) as mock_replace:
            for bad in invalid_payloads:
                self._assert_err(self.api.save_auto_rules(bad), "INVALID_ARGUMENT")

            # Nonexistent targetId rejects entire batch with TARGET_NOT_FOUND
            self._assert_err(
                self.api.save_auto_rules(
                    {
                        "rules": [
                            valid_rule,
                            {
                                "id": "bad-target",
                                "name": "无效星球",
                                "targetId": "planet-not-found",
                                "extensions": [".txt"],
                            },
                        ]
                    }
                ),
                "TARGET_NOT_FOUND",
            )

        self.assertEqual(mock_replace.call_count, 0)
        self.assertEqual(self.auto_rules.path.read_bytes(), disk_before)

        # Boundary: exact 64 rules with auto-generated IDs succeeds
        sixty_four = [
            {
                "name": f"Rule {i}",
                "targetId": "work",
                "extensions": [f"e{i}"],
            }
            for i in range(MAX_AUTO_RULES)
        ]
        ok_64 = self.api.save_auto_rules({"autoApplyOnNew": False, "rules": sixty_four})
        self.assertTrue(ok_64["ok"], ok_64)
        saved_rules = ok_64["data"]["config"]["rules"]
        self.assertEqual(len(saved_rules), MAX_AUTO_RULES)
        ids = [r["id"] for r in saved_rules]
        self.assertEqual(len(set(ids)), MAX_AUTO_RULES)
        for rid in ids:
            self.assertRegex(rid, RULE_ID_RE)

        # Atomic write failure leaves original auto_rules.json intact with no temp leftovers
        bytes_before_err = self.auto_rules.path.read_bytes()
        with patch("os.replace", side_effect=PermissionError(r"C:\secret\locked")):
            err = self.api.save_auto_rules({"rules": []})
        self._assert_err(err, "ACCESS_DENIED")
        self.assertEqual(self.auto_rules.path.read_bytes(), bytes_before_err)
        leftovers = [p.name for p in self.data_dir.iterdir() if p.name.startswith(".auto_rules-")]
        self.assertEqual(leftovers, [])

    # ------------------------------------------------------------------
    # 4. Extension normalization, keyword/alias matching, any/all & priority
    # ------------------------------------------------------------------

    def test_normalization_alias_matching_any_all_priority_and_deleted_target(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        ext_live_id, ext_missing_id = self._add_external_items()

        # Manually assign Notes.txt so rules must never touch it
        self.assertTrue(self.api.assign_item(self.plain_id, "files")["ok"])

        # Add alias to DemoClip.mp4 so keyword rule matches via alias case-insensitively
        self.assertTrue(
            self.api.set_item_meta(
                {"item_id": self.pub_mp4_id, "alias": "产品发布宣传片 Promo"}
            )["ok"]
        )

        # Create a temporary satellite to test deleted-target runtime skip
        create_res = self.api.create_target("临时卫星", "satellite", "main")
        self.assertTrue(create_res["ok"])
        temp_sat = next(t for t in create_res["data"]["targets"] if t["name"] == "临时卫星")

        rules_payload = [
            # 1. Disabled rule (highest in array, must be skipped)
            {
                "id": "r-disabled",
                "name": "禁用规则",
                "enabled": False,
                "targetId": "media",
                "extensions": ["pdf"],
            },
            # 2. Rule targeting temporary satellite (will be skipped once deleted)
            {
                "id": "r-temp-sat",
                "name": "临时规则",
                "enabled": True,
                "targetId": temp_sat["id"],
                "extensions": ["PDF"],
            },
            # 3. matchMode="all" requiring BOTH extension AND keyword
            {
                "id": "r-all-both",
                "name": "财务文档全匹配",
                "enabled": True,
                "targetId": "work",
                "extensions": [" PDF ", ".DOCX", "pdf", "docx"],
                "keywords": ["  invoice ", "INVOICE", "Report"],
                "matchMode": "all",
            },
            # 4. matchMode="any" catching remaining PDFs (like external Handbook.pdf)
            {
                "id": "r-any-pdf",
                "name": "其余PDF",
                "enabled": True,
                "targetId": "files",
                "extensions": ["pdf"],
                "keywords": ["不存在关键词"],
                "matchMode": "any",
            },
            # 5. Keyword-only with matchMode="all" matching alias case-insensitively
            {
                "id": "r-alias-kw",
                "name": "宣传视频别名",
                "enabled": True,
                "targetId": "media",
                "keywords": ["promo", "宣传"],
                "matchMode": "all",
            },
            # 6. Extension-only matching .exe (catches both HelperTool.exe and StudioLink.lnk -> Studio.exe)
            {
                "id": "r-exe",
                "name": "可执行软件",
                "enabled": True,
                "targetId": "tools",
                "extensions": ["EXE"],
                "matchMode": "all",
            },
        ]

        save_res = self.api.save_auto_rules({"autoApplyOnNew": False, "rules": rules_payload})
        self.assertTrue(save_res["ok"], save_res)

        saved_by_id = {r["id"]: r for r in save_res["data"]["config"]["rules"]}
        # Check extension normalization & dedup preserving order
        self.assertEqual(saved_by_id["r-all-both"]["extensions"], [".pdf", ".docx"])
        self.assertEqual(saved_by_id["r-all-both"]["keywords"], ["invoice", "Report"])
        self.assertEqual(saved_by_id["r-exe"]["extensions"], [".exe"])

        # While temp_sat exists, r-temp-sat wins Q1_Report.PDF and Handbook.pdf (first enabled rule!)
        sug_before_del = {s["itemId"]: s for s in save_res["data"]["suggestions"]}
        self.assertEqual(sug_before_del[self.report_id]["ruleId"], "r-temp-sat")
        self.assertEqual(sug_before_del[self.report_id]["targetId"], temp_sat["id"])
        self.assertEqual(sug_before_del[ext_live_id]["ruleId"], "r-temp-sat")

        # Delete temp_sat -> runtime evaluation must safely skip r-temp-sat with NO error!
        self.assertTrue(self.api.delete_target(temp_sat["id"], None)["ok"])

        roots_before = self.shell.roots_calls
        icons_before = self.shell.icon_calls
        with patch("os.replace", wraps=os.replace) as mock_replace, patch.object(
            self.desktop, "scan", side_effect=AssertionError("preview must not trigger full scan")
        ):
            preview = self.api.preview_auto_classify()

        self.assertTrue(preview["ok"], preview)
        self.assertEqual(mock_replace.call_count, 0)
        self.assertEqual(self.shell.roots_calls, roots_before)
        self.assertEqual(self.shell.icon_calls, icons_before)

        pdata = preview["data"]
        sug_map = {s["itemId"]: s for s in pdata["suggestions"]}
        self.assertEqual(pdata["matchedCount"], len(pdata["suggestions"]))
        # Unassigned non-missing items:
        # Q1_Report.PDF, Invoice_2026.docx, HelperTool.exe, Release.pdf (folder),
        # StudioLink.lnk, DemoClip.mp4, Handbook.pdf (ext live) = 7
        # Excluded: Notes.txt (assigned), BrokenDoc.lnk (missing), Vanished.pdf (missing)
        self.assertEqual(pdata["totalUnassigned"], 7)

        # Never suggests assigned item, missing items, or folder by extension!
        self.assertNotIn(self.plain_id, sug_map)
        self.assertNotIn(self.broken_lnk_id, sug_map)
        self.assertNotIn(ext_missing_id, sug_map)
        self.assertNotIn(self.dot_folder_id, sug_map)

        # Q1_Report.PDF & Invoice_2026.docx match r-all-both (both ext + kw)
        self.assertEqual(
            sug_map[self.report_id],
            dict(
                itemId=self.report_id,
                ruleId="r-all-both",
                ruleName="财务文档全匹配",
                targetId="work",
                matchedBy="both",
                matchedValue=".pdf + Report",
            ),
        )
        self.assertEqual(
            sug_map[self.invoice_id],
            dict(
                itemId=self.invoice_id,
                ruleId="r-all-both",
                ruleName="财务文档全匹配",
                targetId="work",
                matchedBy="both",
                matchedValue=".docx + invoice",
            ),
        )

        # Handbook.pdf fails r-all-both (no keyword match) -> falls through to r-any-pdf!
        self.assertEqual(
            sug_map[ext_live_id],
            dict(
                itemId=ext_live_id,
                ruleId="r-any-pdf",
                ruleName="其余PDF",
                targetId="files",
                matchedBy="extension",
                matchedValue=".pdf",
            ),
        )

        # DemoClip.mp4 matches r-alias-kw via alias ("Promo") case-insensitively
        self.assertEqual(
            sug_map[self.pub_mp4_id],
            dict(
                itemId=self.pub_mp4_id,
                ruleId="r-alias-kw",
                ruleName="宣传视频别名",
                targetId="media",
                matchedBy="keyword",
                matchedValue="promo",
            ),
        )

        # HelperTool.exe and StudioLink.lnk (.lnk -> .exe) both match r-exe
        self.assertEqual(sug_map[self.tool_id]["ruleId"], "r-exe")
        self.assertEqual(sug_map[self.tool_id]["matchedBy"], "extension")
        self.assertEqual(sug_map[self.app_lnk_id]["ruleId"], "r-exe")
        self.assertEqual(sug_map[self.app_lnk_id]["matchedBy"], "extension")
        self.assertEqual(pdata["matchedCount"], 6)

        # Draft rules preview: pure read-only, supports unsaved rules & omitted id, does not mutate disk
        disk_before_draft = self.auto_rules.path.read_bytes()
        with patch("os.replace", wraps=os.replace) as mock_replace, patch.object(
            self.desktop, "scan", side_effect=AssertionError("draft preview must not scan")
        ):
            draft_prev = self.api.preview_auto_classify(
                {
                    "rules": [
                        {
                            "name": "草稿文件夹关键词",
                            "targetId": "main",
                            "keywords": ["release"],
                        }
                    ]
                }
            )
        self.assertTrue(draft_prev["ok"], draft_prev)
        self.assertEqual(mock_replace.call_count, 0)
        self.assertEqual(self.auto_rules.path.read_bytes(), disk_before_draft)
        self.assertEqual(draft_prev["data"]["matchedCount"], 1)
        draft_sug = draft_prev["data"]["suggestions"][0]
        self.assertEqual(draft_sug["itemId"], self.dot_folder_id)
        self.assertEqual(draft_sug["targetId"], "main")
        self.assertEqual(draft_sug["matchedBy"], "keyword")
        self.assertRegex(draft_sug["ruleId"], RULE_ID_RE)

    # ------------------------------------------------------------------
    # 5. apply_auto_classify: single atomic write, filters, idempotency
    # ------------------------------------------------------------------

    def test_apply_single_atomic_write_filters_and_idempotency(self):
        # Before get_workspace() -> NOT_READY with zero disk writes
        with patch("os.replace", wraps=os.replace) as mock_replace:
            self._assert_err(self.api.preview_auto_classify(), "NOT_READY")
            self._assert_err(self.api.apply_auto_classify(), "NOT_READY")
        self.assertEqual(mock_replace.call_count, 0)

        self.assertTrue(self.api.get_workspace()["ok"])
        ext_live_id, ext_missing_id = self._add_external_items()
        # Manually assign Notes.txt to "media"
        self.assertTrue(self.api.assign_item(self.plain_id, "media")["ok"])

        self.assertTrue(
            self.api.save_auto_rules(
                {
                    "autoApplyOnNew": False,
                    "rules": [
                        {
                            "id": "r-docs",
                            "name": "文档",
                            "targetId": "work",
                            "extensions": [".pdf", ".docx", ".txt"],
                        },
                        {
                            "id": "r-apps",
                            "name": "工具",
                            "targetId": "tools",
                            "extensions": [".exe"],
                        },
                    ],
                }
            )["ok"]
        )

        # 1. Partial apply via itemIds + ruleId (includes already-assigned, missing, unknown, duplicate)
        changes_before = self.changes
        with patch("os.replace", wraps=os.replace) as mock_replace, patch.object(
            self.desktop, "_save", wraps=self.desktop._save
        ) as mock_save, patch.object(
            self.desktop, "scan", side_effect=AssertionError("apply must not trigger full scan")
        ):
            res_partial = self.api.apply_auto_classify(
                {
                    "ruleId": "r-docs",
                    "itemIds": [
                        self.report_id,
                        self.plain_id,        # already assigned -> skipped
                        self.broken_lnk_id,   # missing -> skipped
                        ext_missing_id,       # missing -> skipped
                        self.tool_id,         # belongs to r-apps, not r-docs -> skipped
                        "ghost-item-99",      # unknown -> skipped
                        self.report_id,       # duplicate -> deduped
                        ext_live_id,          # live external pdf -> applied
                    ],
                }
            )
        self.assertTrue(res_partial["ok"], res_partial)
        dp = res_partial["data"]
        self.assertEqual(dp["appliedCount"], 2)
        self.assertEqual(dp["appliedIds"], [self.report_id, ext_live_id])
        self.assertEqual(
            dp["skippedIds"],
            [self.plain_id, self.broken_lnk_id, ext_missing_id, self.tool_id, "ghost-item-99"],
        )
        self.assertEqual(mock_save.call_count, 1)
        self.assertEqual(mock_replace.call_count, 1)
        self.assertEqual(self.changes, changes_before + 1)

        items_p = self._item_map(dp["snapshot"])
        self.assertEqual(items_p[self.report_id]["targetId"], "work")
        self.assertEqual(items_p[ext_live_id]["targetId"], "work")
        self.assertEqual(items_p[self.plain_id]["targetId"], "media")  # untouched!
        self.assertIsNone(items_p[self.invoice_id]["targetId"])
        self.assertIsNone(items_p[self.tool_id]["targetId"])

        # 2. Apply remaining suggestions in a SINGLE atomic write
        changes_before = self.changes
        with patch("os.replace", wraps=os.replace) as mock_replace, patch.object(
            self.desktop, "_save", wraps=self.desktop._save
        ) as mock_save, patch.object(
            self.desktop, "scan", side_effect=AssertionError("apply must not scan")
        ):
            res_all = self.api.apply_auto_classify()
        self.assertTrue(res_all["ok"], res_all)
        da = res_all["data"]
        self.assertEqual(da["appliedCount"], 3)
        self.assertEqual(set(da["appliedIds"]), {self.invoice_id, self.tool_id, self.app_lnk_id})
        self.assertEqual(da["skippedIds"], [])
        self.assertEqual(mock_save.call_count, 1)
        self.assertEqual(mock_replace.call_count, 1)
        self.assertEqual(self.changes, changes_before + 1)

        items_a = self._item_map(da["snapshot"])
        self.assertEqual(items_a[self.invoice_id]["targetId"], "work")
        self.assertEqual(items_a[self.tool_id]["targetId"], "tools")
        self.assertEqual(items_a[self.app_lnk_id]["targetId"], "tools")
        self.assertEqual(items_a[self.plain_id]["targetId"], "media")
        self.assertIsNone(items_a[self.broken_lnk_id]["targetId"])
        self.assertIsNone(items_a[ext_missing_id]["targetId"])

        # Snapshot matches fresh full scan exactly
        self.assertEqual(da["snapshot"], self.api.get_workspace()["data"])

        # 3. Repeating apply_auto_classify is idempotent with ZERO disk writes and ZERO changed()
        changes_before = self.changes
        with patch("os.replace", wraps=os.replace) as mock_replace, patch.object(
            self.desktop, "_save", wraps=self.desktop._save
        ) as mock_save:
            res_idem = self.api.apply_auto_classify()
            res_idem_ids = self.api.apply_auto_classify({"itemIds": [self.report_id]})
            res_empty_ids = self.api.apply_auto_classify({"itemIds": []})
        self.assertTrue(res_idem["ok"])
        self.assertEqual(res_idem["data"]["appliedCount"], 0)
        self.assertEqual(res_idem["data"]["appliedIds"], [])
        self.assertEqual(res_idem["data"]["skippedIds"], [])

        self.assertTrue(res_idem_ids["ok"])
        self.assertEqual(res_idem_ids["data"]["appliedCount"], 0)
        self.assertEqual(res_idem_ids["data"]["skippedIds"], [self.report_id])

        self.assertTrue(res_empty_ids["ok"])
        self.assertEqual(res_empty_ids["data"]["appliedCount"], 0)
        self.assertEqual(mock_save.call_count, 0)
        self.assertEqual(mock_replace.call_count, 0)
        self.assertEqual(self.changes, changes_before)

        # Untrusted caller returns NOT_READY with 0 writes
        self.trusted = False
        try:
            self._assert_err(self.api.preview_auto_classify(), "NOT_READY")
            self._assert_err(self.api.apply_auto_classify(), "NOT_READY")
        finally:
            self.trusted = True

        # Invalid preview / apply payloads rejected with INVALID_ARGUMENT and 0 writes
        with patch("os.replace", wraps=os.replace) as mock_replace:
            for bad_prev in (
                {"rules": "bad"},
                {"rules": [{"name": "x", "targetId": "work"}]},
                {"rules": [{"id": "bad id", "name": "x", "targetId": "work", "extensions": [".pdf"]}]},
                {"unknown": 1},
            ):
                self._assert_err(self.api.preview_auto_classify(bad_prev), "INVALID_ARGUMENT")
            for bad_apply in (
                {"itemIds": "not-a-list"},
                {"itemIds": [123]},
                {"itemIds": [""]},
                {"itemIds": ["   "]},
                {"ruleId": ""},
                {"ruleId": "bad rule!"},
                {"ruleId": 123},
                {"unknown": 1},
            ):
                self._assert_err(self.api.apply_auto_classify(bad_apply), "INVALID_ARGUMENT")
        self.assertEqual(mock_replace.call_count, 0)

    def test_rule_reordering_priority_and_delete_target_reassign_not_repulled(self):
        self.assertTrue(self.api.get_workspace()["ok"])
        # Reordering rules deterministically swaps the winning rule
        r_work = {
            "id": "r-work",
            "name": "工作PDF",
            "targetId": "work",
            "extensions": [".pdf"],
        }
        r_files = {
            "id": "r-files",
            "name": "文件PDF",
            "targetId": "files",
            "extensions": [".pdf"],
        }
        p1 = self.api.preview_auto_classify({"rules": [r_work, r_files]})
        self.assertTrue(p1["ok"])
        s1 = {s["itemId"]: s for s in p1["data"]["suggestions"]}
        self.assertEqual(s1[self.report_id]["ruleId"], "r-work")
        self.assertEqual(s1[self.report_id]["targetId"], "work")

        p2 = self.api.preview_auto_classify({"rules": [r_files, r_work]})
        self.assertTrue(p2["ok"])
        s2 = {s["itemId"]: s for s in p2["data"]["suggestions"]}
        self.assertEqual(s2[self.report_id]["ruleId"], "r-files")
        self.assertEqual(s2[self.report_id]["targetId"], "files")

        # Create custom satellite, assign report_pdf to it, enable autoApplyOnNew with fallback rule,
        # then delete satellite with reassignToTargetId=None -> item must stay unassigned!
        c_res = self.api.create_target("测试星", "satellite", "main")
        self.assertTrue(c_res["ok"])
        sat = next(t for t in c_res["data"]["targets"] if t["name"] == "测试星")
        self.assertTrue(self.api.assign_item(self.report_id, sat["id"])["ok"])
        self.assertTrue(
            self.api.save_auto_rules({"autoApplyOnNew": True, "rules": [r_work]})["ok"]
        )
        del_res = self.api.delete_target(sat["id"], None)
        self.assertTrue(del_res["ok"])
        self.assertIsNone(self._item_map(del_res["data"])[self.report_id]["targetId"])

        # Subsequent scan must NOT pull it into "work"
        self.desktop.cache.roots.clear()
        ws = self.api.get_workspace()
        self.assertTrue(ws["ok"])
        self.assertIsNone(self._item_map(ws["data"])[self.report_id]["targetId"])

    # ------------------------------------------------------------------
    # 6. autoApplyOnNew: default off, on only for new desktop items,
    #    never fights manual unassignment, survives process restart
    # ------------------------------------------------------------------

    def test_auto_apply_on_new_default_off_only_new_and_respects_manual_unassign(self):
        # Initial baseline scan
        ws0 = self.api.get_workspace()
        self.assertTrue(ws0["ok"])

        # Save rule with autoApplyOnNew=False (default)
        self.assertTrue(
            self.api.save_auto_rules(
                {
                    "autoApplyOnNew": False,
                    "rules": [
                        {
                            "id": "r-pdf",
                            "name": "PDF自动归类",
                            "targetId": "work",
                            "extensions": [".pdf"],
                        }
                    ],
                }
            )["ok"]
        )

        # Create a new PDF while autoApplyOnNew=False -> must NOT auto-assign & 0 workspace writes
        off_pdf = self.user_dir / "CreatedWhileOff.pdf"
        off_pdf.write_text("off", encoding="utf-8")
        off_pdf_id = digest("user", off_pdf)
        self.desktop.cache.roots.clear()

        with patch.object(self.desktop, "_save", wraps=self.desktop._save) as mock_save:
            ws1 = self.api.get_workspace()
        self.assertTrue(ws1["ok"])
        self.assertEqual(mock_save.call_count, 0)
        items1 = self._item_map(ws1["data"])
        self.assertIsNone(items1[off_pdf_id]["targetId"])
        self.assertIsNone(items1[self.report_id]["targetId"])

        # Now turn autoApplyOnNew=True
        self.assertTrue(
            self.api.save_auto_rules(
                {
                    "autoApplyOnNew": True,
                    "rules": [
                        {
                            "id": "r-pdf",
                            "name": "PDF自动归类",
                            "targetId": "work",
                            "extensions": [".pdf"],
                        }
                    ],
                }
            )["ok"]
        )

        # Scanning without new files MUST NOT retroactively move pre-existing unassigned PDFs!
        with patch.object(self.desktop, "_save", wraps=self.desktop._save) as mock_save:
            ws2 = self.api.get_workspace()
        self.assertTrue(ws2["ok"])
        self.assertEqual(mock_save.call_count, 0)
        items2 = self._item_map(ws2["data"])
        self.assertIsNone(items2[self.report_id]["targetId"])
        self.assertIsNone(items2[off_pdf_id]["targetId"])

        # Create 2 brand-new desktop files (user + public) AND 1 broken new .lnk
        new_user_pdf = self.user_dir / "FreshUser.pdf"
        new_pub_pdf = self.public_dir / "FreshPublic.pdf"
        new_broken_lnk = self.user_dir / "FreshBroken.lnk"
        new_user_pdf.write_text("fresh1", encoding="utf-8")
        new_pub_pdf.write_text("fresh2", encoding="utf-8")
        new_broken_lnk.write_bytes(b"broken")
        self.shell.lnk_map[new_broken_lnk] = (
            str(self.ext_dir / "MissingFresh.pdf"),
            False,
            False,
            True,
        )
        new_user_id = digest("user", new_user_pdf)
        new_pub_id = digest("public", new_pub_pdf)
        new_broken_id = digest("user", new_broken_lnk)
        self.desktop.cache.roots.clear()

        # Single atomic workspace.json write auto-assigns ONLY the 2 live new desktop PDFs
        with patch.object(self.desktop, "_save", wraps=self.desktop._save) as mock_save:
            ws3 = self.api.get_workspace()
        self.assertTrue(ws3["ok"])
        self.assertEqual(mock_save.call_count, 1)
        items3 = self._item_map(ws3["data"])
        self.assertEqual(items3[new_user_id]["targetId"], "work")
        self.assertEqual(items3[new_pub_id]["targetId"], "work")
        # Pre-existing unassigned PDFs & broken new .lnk stay unassigned!
        self.assertIsNone(items3[self.report_id]["targetId"])
        self.assertIsNone(items3[off_pdf_id]["targetId"])
        self.assertIsNone(items3[new_broken_id]["targetId"])

        # Picking an external PDF into unassigned (targetId=None) must NOT be auto-assigned
        self.picker.return_value = [str(self.ext_pdf)]
        pick_res = self.api.pick_external_items(None, "file")
        self.assertTrue(pick_res["ok"])
        ext_live_id = digest("external", self.ext_pdf)
        self.assertIsNone(self._item_map(pick_res["data"])[ext_live_id]["targetId"])

        # User manually moves FreshUser.pdf back to unassigned via assign_item
        # and FreshPublic.pdf back via assign_items_batch
        un1 = self.api.assign_item(new_user_id, None)
        self.assertTrue(un1["ok"])
        self.assertIsNone(self._item_map(un1["data"])[new_user_id]["targetId"])

        un2 = self.api.assign_items_batch({"item_ids": [new_pub_id], "target_id": None})
        self.assertTrue(un2["ok"])
        self.assertIsNone(self._item_map(un2["data"]["snapshot"])[new_pub_id]["targetId"])

        # Subsequent scans MUST NEVER pull manually unassigned items back into "work"!
        self.desktop.cache.roots.clear()
        with patch.object(self.desktop, "_save", wraps=self.desktop._save) as mock_save:
            ws4 = self.api.get_workspace()
        self.assertTrue(ws4["ok"])
        self.assertEqual(mock_save.call_count, 0)
        items4 = self._item_map(ws4["data"])
        self.assertIsNone(items4[new_user_id]["targetId"])
        self.assertIsNone(items4[new_pub_id]["targetId"])

        # Cross-process restart: create an offline new PDF while closed ->
        # pre-existing & manually unassigned items stay unassigned, offline new PDF auto-applies!
        offline_new_pdf = self.user_dir / "OfflineArrival.pdf"
        offline_new_pdf.write_text("arrived while closed", encoding="utf-8")
        offline_new_id = digest("user", offline_new_pdf)

        probe = (
            "import json, sys\n"
            "from pathlib import Path\n"
            "from backend.service import Desktop, SCHEMA_VERSION\n"
            "user_dir, public_dir, data_dir = map(Path, sys.argv[1:4])\n"
            "class Shell:\n"
            "    def roots(self): return {'user': user_dir, 'public': public_dir}\n"
            "    def icon(self, p): return f'icon:{p.name}'\n"
            "desktop = Desktop(Shell(), data_dir)\n"
            "snap = desktop.scan()\n"
            "assert snap['schemaVersion'] == SCHEMA_VERSION\n"
            "print(json.dumps({i['id']: i['targetId'] for i in snap['items']}))\n"
        )
        proc = subprocess.run(
            [
                sys.executable,
                "-B",
                "-c",
                probe,
                str(self.user_dir),
                str(self.public_dir),
                str(self.data_dir),
            ],
            cwd=str(Path(__file__).resolve().parents[1]),
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(proc.returncode, 0, f"subprocess failed:\n{proc.stdout}\n{proc.stderr}")
        restarted = json.loads(proc.stdout)
        self.assertEqual(restarted[offline_new_id], "work")
        self.assertIsNone(restarted[new_user_id])
        self.assertIsNone(restarted[new_pub_id])
        self.assertIsNone(restarted[self.report_id])
        self.assertIsNone(restarted[off_pdf_id])


if __name__ == "__main__":
    unittest.main()
