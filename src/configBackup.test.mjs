import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { DEFAULT_APPEARANCE, createSettingsController } from './appearance.ts'
import { createAutoRulesController } from './autoRules.ts'
import {
  CONFIG_BACKUP_SAFE_NOTICE,
  CONFIG_BACKUP_SECTIONS,
  createConfigBackupController,
  formatBackupByteSize,
  formatBackupTimestamp,
  formatConfigBackupError,
  formatSectionCountDetail,
  formatSectionLabelList,
  formatSummaryCompact,
  normalizeSelectedSections,
  resolveExportSections,
  toggleBackupSection,
} from './configBackup.ts'
import { resolveEscapeAction } from './hotkey.ts'
import * as mock from './mock.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')

async function loadTsModule(relPath) {
  const result = await esbuild.build({
    entryPoints: [path.join(__dirname, relPath)],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
  })
  const code = result.outputFiles[0].text
  const encoded = Buffer.from(code, 'utf8').toString('base64')
  return import(`data:text/javascript;base64,${encoded}`)
}

const { exportConfig, importConfig, pickImportConfig } = await loadTsModule('native/commands.ts')
const {
  assertValidExportConfigPayload,
  assertValidImportConfigPayload,
  assertValidPickImportConfigPayload,
  validateExportConfigResult,
  validateImportConfigResult,
  validatePickImportConfigResult,
} = await loadTsModule('native/validators.ts')

function withMockPyWebview(api, fn) {
  const prevWindow = globalThis.window
  const listeners = new Map()
  globalThis.window = {
    pywebview: { api },
    addEventListener(type, cb) {
      listeners.set(type, cb)
    },
    removeEventListener(type) {
      listeners.delete(type)
    },
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prevWindow === undefined) {
        delete globalThis.window
      } else {
        globalThis.window = prevWindow
      }
    })
}

const SAMPLE_SUMMARY = {
  targetCount: 5,
  assignmentCount: 4,
  pinnedCount: 3,
  externalCount: 2,
  ruleCount: 2,
  launchProfileCount: 1,
  itemMetaCount: 1,
  usageStatsCount: 3,
  hasAppearance: true,
  hasHotkey: true,
}

const SAMPLE_WORKSPACE = {
  schemaVersion: 2,
  targets: [{ id: 'main', name: '主星球', role: 'main', parentId: null }],
  items: [
    {
      id: 'item-1',
      name: '示例.pdf',
      source: 'user',
      kind: 'file',
      iconUrl: null,
      targetId: 'main',
    },
  ],
}

test('configBackup native validators & commands: strictly validate payloads, unwrap envelopes, and reject malformed responses', async () => {
  // Payload validation
  assert.deepEqual(assertValidExportConfigPayload(undefined, 'export_config'), {})
  assert.deepEqual(
    assertValidExportConfigPayload(
      {
        path: '  D:\\backup.json ',
        includeUsageStats: false,
        sections: ['appearance', 'workspace', 'appearance'],
      },
      'export_config',
    ),
    {
      path: 'D:\\backup.json',
      includeUsageStats: false,
      sections: ['appearance', 'workspace'],
    },
  )

  for (const bad of [
    'invalid',
    { path: '   ' },
    { includeUsageStats: 'true' },
    { sections: [] },
    { sections: ['unknown_section'] },
    { extraKey: 1 },
  ]) {
    assert.throws(
      () => assertValidExportConfigPayload(bad, 'export_config'),
      err => err.code === 'INVALID_ARGUMENT',
    )
  }

  assert.deepEqual(assertValidPickImportConfigPayload(undefined, 'pick_import_config'), {})
  assert.deepEqual(
    assertValidPickImportConfigPayload({ path: ' D:\\a.json ' }, 'pick_import_config'),
    { path: 'D:\\a.json' },
  )
  assert.throws(
    () => assertValidPickImportConfigPayload({ path: '' }, 'pick_import_config'),
    err => err.code === 'INVALID_ARGUMENT',
  )
  assert.throws(
    () => assertValidPickImportConfigPayload({ extra: true }, 'pick_import_config'),
    err => err.code === 'INVALID_ARGUMENT',
  )

  assert.deepEqual(
    assertValidImportConfigPayload(
      { path: ' D:\\a.json ', sections: ['workspace', 'autoRules'] },
      'import_config',
    ),
    { path: 'D:\\a.json', sections: ['workspace', 'autoRules'] },
  )
  for (const bad of [
    null,
    {},
    { path: '' },
    { path: 'D:\\a.json', sections: [] },
    { path: 'D:\\a.json', sections: ['bad'] },
    { path: 'D:\\a.json', unknown: 1 },
  ]) {
    assert.throws(
      () => assertValidImportConfigPayload(bad, 'import_config'),
      err => err.code === 'INVALID_ARGUMENT',
    )
  }

  // Response validators
  assert.deepEqual(validateExportConfigResult({ cancelled: true }, 'export_config'), {
    cancelled: true,
  })
  const exportOk = validateExportConfigResult(
    {
      cancelled: false,
      path: 'C:\\backup.json',
      byteSize: 2048,
      exportedAt: '2027-01-02T00:00:00Z',
      sectionsIncluded: ['workspace', 'appearance'],
      summary: SAMPLE_SUMMARY,
    },
    'export_config',
  )
  assert.equal(exportOk.cancelled, false)
  assert.equal(exportOk.byteSize, 2048)

  assert.throws(
    () =>
      validateExportConfigResult(
        {
          cancelled: false,
          path: 'C:\\backup.json',
          byteSize: -1,
          exportedAt: '2027-01-02T00:00:00Z',
          sectionsIncluded: ['workspace'],
          summary: SAMPLE_SUMMARY,
        },
        'export_config',
      ),
    err => err.code === 'INVALID_RESPONSE',
  )

  assert.deepEqual(validatePickImportConfigResult({ cancelled: true }, 'pick_import_config'), {
    cancelled: true,
  })
  const pickOk = validatePickImportConfigResult(
    {
      cancelled: false,
      path: 'C:\\backup.json',
      backupVersion: 1,
      appVersion: '0.4.4',
      exportedAt: '2027-01-02T00:00:00Z',
      availableSections: ['workspace', 'appearance'],
      summary: SAMPLE_SUMMARY,
      warnings: ['存在外部快捷方式'],
    },
    'pick_import_config',
  )
  assert.equal(pickOk.cancelled, false)
  assert.equal(pickOk.backupVersion, 1)
  assert.deepEqual(pickOk.warnings, ['存在外部快捷方式'])

  assert.throws(
    () =>
      validatePickImportConfigResult(
        {
          cancelled: false,
          path: 'C:\\backup.json',
          backupVersion: 0,
          appVersion: '0.4.4',
          exportedAt: '2027-01-02T00:00:00Z',
          availableSections: ['workspace'],
          summary: SAMPLE_SUMMARY,
        },
        'pick_import_config',
      ),
    err => err.code === 'INVALID_RESPONSE',
  )

  const importOk = validateImportConfigResult(
    {
      importedSections: ['workspace', 'appearance'],
      skippedSections: ['usageStats'],
      backupPath: 'C:\\AppData\\pre-restore.json',
      warnings: [],
      snapshot: SAMPLE_WORKSPACE,
      appearance: DEFAULT_APPEARANCE,
      hotkey: null,
      autoRules: null,
    },
    'import_config',
  )
  assert.deepEqual(importOk.importedSections, ['workspace', 'appearance'])
  assert.equal(importOk.backupPath, 'C:\\AppData\\pre-restore.json')
  assert.equal(importOk.hotkey, null)

  // Command round-trip against pywebview envelope
  const calls = []
  await withMockPyWebview(
    {
      export_config(payload) {
        calls.push(['export_config', payload])
        return {
          ok: true,
          data: {
            cancelled: false,
            path: 'C:\\Users\\Demo\\backup.json',
            byteSize: 1536,
            exportedAt: '2027-01-02T08:00:00Z',
            sectionsIncluded: ['workspace', 'appearance', 'autoRules'],
            summary: SAMPLE_SUMMARY,
          },
        }
      },
      pick_import_config(payload) {
        calls.push(['pick_import_config', payload])
        if (payload?.path === 'corrupt.json') {
          return {
            ok: false,
            error: { code: 'UNSUPPORTED_FILE', message: '损坏文件 C:\\Users\\Demo\\corrupt.json' },
          }
        }
        return {
          ok: true,
          data: {
            cancelled: false,
            path: 'C:\\Users\\Demo\\backup.json',
            backupVersion: '1',
            appVersion: '0.4.4',
            exportedAt: '2027-01-02T08:00:00Z',
            availableSections: ['workspace', 'appearance', 'autoRules'],
            summary: SAMPLE_SUMMARY,
            warnings: [],
          },
        }
      },
      import_config(payload) {
        calls.push(['import_config', payload])
        return {
          ok: true,
          data: {
            importedSections: payload.sections ?? ['workspace'],
            skippedSections: ['usageStats'],
            backupPath: 'C:\\Users\\Demo\\pre-restore.json',
            warnings: [],
            snapshot: SAMPLE_WORKSPACE,
            appearance: {
              theme: 'aurora',
              accent: '#2dd4bf',
              stardust_density: 70,
              soft_motion: true,
            },
            hotkey: {
              enabled: true,
              accelerator: 'Ctrl+Shift+U',
              focus_search: true,
              registered: true,
              status: 'active',
              error: null,
              default_accelerator: 'Alt+Space',
            },
            autoRules: {
              version: 1,
              autoApplyOnNew: false,
              rules: [],
              maxRules: 64,
            },
          },
        }
      },
    },
    async () => {
      const exp = await exportConfig({ includeUsageStats: false })
      assert.equal(exp.cancelled, false)
      assert.equal(exp.path, 'C:\\Users\\Demo\\backup.json')

      const picked = await pickImportConfig()
      assert.equal(picked.cancelled, false)
      assert.equal(picked.backupVersion, '1')

      await assert.rejects(
        () => pickImportConfig({ path: 'corrupt.json' }),
        err =>
          err.code === 'UNSUPPORTED_FILE' &&
          !err.message.includes('C:\\Users\\Demo') &&
          err.message.includes('<redacted-path>'),
      )

      const imported = await importConfig({
        path: 'C:\\Users\\Demo\\backup.json',
        sections: ['workspace', 'appearance'],
      })
      assert.deepEqual(imported.importedSections, ['workspace', 'appearance'])
      assert.equal(imported.appearance?.theme, 'aurora')
      assert.equal(imported.hotkey?.accelerator, 'Ctrl+Shift+U')
    },
  )

  assert.deepEqual(
    calls.map(c => c[0]),
    ['export_config', 'pick_import_config', 'pick_import_config', 'import_config'],
  )
})

test('configBackup pure helpers: normalize sections canonically, respect includeUsageStats, toggle cleanly, and format summaries', () => {
  assert.deepEqual(
    normalizeSelectedSections(['usageStats', 'invalid', 'workspace', 'usageStats', 'appearance']),
    ['workspace', 'appearance', 'usageStats'],
  )

  // Constrain to available sections only
  assert.deepEqual(
    normalizeSelectedSections(['workspace', 'hotkey', 'usageStats'], ['workspace', 'usageStats']),
    ['workspace', 'usageStats'],
  )

  assert.deepEqual(resolveExportSections(true), [...CONFIG_BACKUP_SECTIONS])
  assert.deepEqual(
    resolveExportSections(false),
    CONFIG_BACKUP_SECTIONS.filter(s => s !== 'usageStats'),
  )
  assert.deepEqual(
    resolveExportSections(false, ['usageStats', 'appearance', 'workspace']),
    ['workspace', 'appearance'],
  )

  // Toggle on & off
  const available = ['workspace', 'appearance', 'autoRules']
  const afterRemove = toggleBackupSection(available, 'appearance', available)
  assert.deepEqual(afterRemove, ['workspace', 'autoRules'])
  const afterAdd = toggleBackupSection(afterRemove, 'appearance', available)
  assert.deepEqual(afterAdd, ['workspace', 'appearance', 'autoRules'])
  // Unavailable section ignored
  assert.deepEqual(toggleBackupSection(afterRemove, 'hotkey', available), afterRemove)

  // Display formatting
  assert.equal(formatBackupByteSize(512), '512 B')
  assert.equal(formatBackupByteSize(2048), '2.0 KB')
  assert.equal(formatBackupByteSize(1024 * 1024 * 1.5), '1.50 MB')
  assert.match(formatBackupTimestamp('2027-01-02T07:30:15.000Z'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  assert.equal(formatBackupTimestamp('not-a-date'), 'not-a-date')
  assert.equal(formatSectionLabelList(['appearance', 'workspace']), '星系与桌面归类、外观与主题')
  assert.match(formatSectionCountDetail('workspace', SAMPLE_SUMMARY), /5 星球.*4 归类.*3 置顶/)
  assert.match(formatSummaryCompact(SAMPLE_SUMMARY), /5 星球.*4 归类.*3 置顶.*2 规则/)
})

test('mock offline preview backup round-trip: export, mutate, preview, selective restore, autostart untouched, cancel silent, and corrupt rejected', async () => {
  mock.resetMockWorkspace()
  mock.resetMockSettings()
  mock.resetMockConfigBackup()

  // Set up distinctive initial state including autostart ON
  await mock.setAutostart(true)
  await mock.saveAppearance({
    theme: 'nebula',
    accent: '#c084fc',
    stardust_density: 80,
    soft_motion: false,
  })
  await mock.setHotkeySettings({
    enabled: true,
    accelerator: 'Ctrl+Alt+B',
    focus_search: false,
  })
  await mock.assignItem('demo-0', 'work')
  await mock.setItemMeta({ item_id: 'demo-0', alias: '工作主目录', note: '备份测试备注' })
  await mock.setLaunchProfile({ target_id: 'work', item_ids: ['demo-0'], delay_ms: 500 })
  await mock.setSortMode({ sort_mode: 'most_used' })
  await mock.launchItem('demo-0')
  await mock.saveAutoRules({
    autoApplyOnNew: true,
    rules: [
      {
        id: 'backup-rule-1',
        name: '备份测试规则',
        enabled: true,
        targetId: 'tools',
        extensions: ['.ps1'],
        keywords: ['脚本'],
        matchMode: 'any',
      },
    ],
  })

  // 1. Export without usageStats
  const expNoStats = await mock.exportConfig({ includeUsageStats: false })
  assert.equal(expNoStats.cancelled, false)
  assert.ok(!expNoStats.sectionsIncluded.includes('usageStats'))
  assert.ok(expNoStats.byteSize > 100)
  assert.equal(expNoStats.summary.ruleCount, 1)
  assert.equal(expNoStats.summary.itemMetaCount, 1)
  assert.equal(expNoStats.summary.launchProfileCount, 1)

  // 2. Export full backup (including usageStats)
  const expFull = await mock.exportConfig({ includeUsageStats: true })
  assert.equal(expFull.cancelled, false)
  assert.equal(expFull.sectionsIncluded.length, 7)
  assert.equal(expFull.summary.usageStatsCount, 1)

  // 3. Mutate live state completely (and toggle autostart OFF)
  await mock.setAutostart(false)
  await mock.saveAppearance({
    theme: 'amber',
    accent: '#f59e0b',
    stardust_density: 15,
    soft_motion: true,
  })
  await mock.setHotkeySettings({
    enabled: false,
    accelerator: 'Alt+Space',
    focus_search: true,
  })
  await mock.assignItem('demo-0', null)
  await mock.saveAutoRules({ autoApplyOnNew: false, rules: [] })

  // 4. Pick preview of full backup
  const preview = await mock.pickImportConfig({ path: expFull.path })
  assert.equal(preview.cancelled, false)
  assert.equal(preview.path, expFull.path)
  assert.equal(preview.backupVersion, 1)
  assert.equal(preview.availableSections.length, 7)
  assert.equal(preview.summary.ruleCount, 1)

  // 5. Selective import: ONLY restore appearance + autoRules (leave workspace & hotkey & autostart untouched!)
  const partialRes = await mock.importConfig({
    path: expFull.path,
    sections: ['appearance', 'autoRules'],
  })
  assert.deepEqual(partialRes.importedSections, ['appearance', 'autoRules'])
  assert.ok(partialRes.skippedSections.includes('workspace'))
  assert.ok(partialRes.skippedSections.includes('hotkey'))
  assert.ok(partialRes.backupPath && partialRes.backupPath.includes('pre-restore'))
  assert.equal(partialRes.appearance?.theme, 'nebula')
  assert.equal(partialRes.appearance?.accent, '#c084fc')
  assert.equal(partialRes.autoRules?.rules.length, 1)
  assert.equal(partialRes.autoRules?.autoApplyOnNew, true)
  // Unselected sections stayed at mutated state
  assert.equal(partialRes.hotkey?.accelerator, 'Alt+Space')
  assert.equal(partialRes.hotkey?.enabled, false)
  assert.equal(
    partialRes.snapshot.items.find(i => i.id === 'demo-0')?.targetId,
    null,
    'unselected workspace section must not be overwritten',
  )
  // Autostart MUST NOT be touched by import
  const settingsAfterPartial = await mock.getSettings()
  assert.equal(
    settingsAfterPartial.autostart.enabled,
    false,
    'importConfig must NEVER modify autostart state',
  )

  // 6. Full import restores workspace + hotkey too, still leaving autostart OFF
  const fullRes = await mock.importConfig({
    path: expFull.path,
    sections: ['workspace', 'hotkey'],
  })
  assert.equal(fullRes.snapshot.items.find(i => i.id === 'demo-0')?.targetId, 'work')
  assert.equal(fullRes.hotkey?.accelerator, 'Ctrl+Alt+B')
  assert.equal(fullRes.hotkey?.enabled, true)
  assert.equal((await mock.getSettings()).autostart.enabled, false)

  // 7. Cancelled export & pick return { cancelled: true } silently
  mock.configureMockConfigBackupForTest({ exportCancelled: true, pickImportCancelled: true })
  assert.deepEqual(await mock.exportConfig(), { cancelled: true })
  assert.deepEqual(await mock.pickImportConfig(), { cancelled: true })
  mock.configureMockConfigBackupForTest({ exportCancelled: false, pickImportCancelled: false })

  // 8. Corrupt JSON file rejected cleanly without mutating live state
  mock.registerMockBackupRawForTest('C:\\Users\\Demo\\corrupt.json', '{not valid json')
  await assert.rejects(
    () => mock.pickImportConfig({ path: 'C:\\Users\\Demo\\corrupt.json' }),
    err => err.code === 'UNSUPPORTED_FILE',
  )
  assert.equal((await mock.getWorkspace()).items.find(i => i.id === 'demo-0')?.targetId, 'work')

  mock.resetMockWorkspace()
  mock.resetMockSettings()
  mock.resetMockConfigBackup()
})

test('configBackup controller: handles cancel silently, rejects corrupt files safely, enforces busy & non-empty guards, and hydrates settings + autoRules', async () => {
  mock.resetMockWorkspace()
  mock.resetMockSettings()
  mock.resetMockConfigBackup()

  const backupCtrl = createConfigBackupController(mock)
  const settingsCtrl = createSettingsController(mock)
  const autoRulesCtrl = createAutoRulesController(mock)
  await settingsCtrl.load()
  await autoRulesCtrl.load()

  assert.equal(backupCtrl.getState().supported, true)
  assert.equal(backupCtrl.getState().includeUsageStats, true)

  // Cancel export silently -> no error
  mock.configureMockConfigBackupForTest({ exportCancelled: true })
  const cancelExp = await backupCtrl.exportNow()
  assert.deepEqual(cancelExp, { ok: true, cancelled: true })
  assert.equal(backupCtrl.getState().exportError, null)
  assert.equal(backupCtrl.getState().lastExport, null)
  mock.configureMockConfigBackupForTest({ exportCancelled: false })

  // Real export succeeds
  backupCtrl.setIncludeUsageStats(false)
  const okExp = await backupCtrl.exportNow()
  assert.equal(okExp.ok, true)
  assert.equal(okExp.cancelled, false)
  assert.ok(backupCtrl.getState().lastExport)
  assert.ok(!backupCtrl.getState().lastExport.sectionsIncluded.includes('usageStats'))

  // Cancel pick silently -> no error
  mock.configureMockConfigBackupForTest({ pickImportCancelled: true })
  const cancelPick = await backupCtrl.pickForImport()
  assert.deepEqual(cancelPick, { ok: true, cancelled: true })
  assert.equal(backupCtrl.getState().importError, null)
  assert.equal(backupCtrl.getState().pendingImport, null)
  mock.configureMockConfigBackupForTest({ pickImportCancelled: false })

  // Corrupt file -> shows clear error, leaves pendingImport null
  mock.registerMockBackupRawForTest('C:\\Users\\Demo\\broken.json', '{"backupVersion":999}')
  const badPick = await backupCtrl.pickForImport({ path: 'C:\\Users\\Demo\\broken.json' })
  assert.equal(badPick.ok, false)
  assert.equal(backupCtrl.getState().pendingImport, null)
  assert.ok(backupCtrl.getState().importError)

  // Pick valid seeded sample backup (aurora theme + Ctrl+Shift+U)
  const goodPick = await backupCtrl.pickForImport({
    path: 'C:\\Users\\Demo\\Documents\\universe-box-backup-sample.json',
  })
  assert.equal(goodPick.ok, true)
  assert.equal(goodPick.cancelled, false)
  assert.equal(backupCtrl.hasPendingImport(), true)
  assert.equal(
    backupCtrl.getState().selectedImportSections.length,
    goodPick.preview.availableSections.length,
  )

  // Unchecking all sections blocks confirmImport cleanly
  backupCtrl.setImportSections([])
  const emptyConfirm = await backupCtrl.confirmImport()
  assert.equal(emptyConfirm.ok, false)
  assert.match(emptyConfirm.message, /至少勾选一个/)
  assert.equal(backupCtrl.hasPendingImport(), true)

  // Select appearance + hotkey + autoRules and confirm
  backupCtrl.setImportSections(['appearance', 'hotkey', 'autoRules'])
  const confirmRes = await backupCtrl.confirmImport()
  assert.equal(confirmRes.ok, true)
  assert.equal(backupCtrl.hasPendingImport(), false)
  assert.ok(backupCtrl.getState().lastImport)

  // Hydrate runtime controllers directly from import result
  settingsCtrl.hydrateFromImport(confirmRes.result.appearance, confirmRes.result.hotkey)
  if (confirmRes.result.autoRules) {
    autoRulesCtrl.hydrateConfig(confirmRes.result.autoRules)
  }
  assert.equal(settingsCtrl.getState().savedAppearance.theme, 'aurora')
  assert.equal(settingsCtrl.getState().draftAppearance.theme, 'aurora')
  assert.equal(settingsCtrl.getState().savedHotkey.accelerator, 'Ctrl+Shift+U')
  assert.equal(autoRulesCtrl.getState().config.rules.length, 2)

  // Graceful no-bridge degradation
  const noBridgeCtrl = createConfigBackupController({})
  assert.equal(noBridgeCtrl.getState().supported, false)
  const noBridgeExp = await noBridgeCtrl.exportNow()
  assert.equal(noBridgeExp.ok, false)

  mock.resetMockWorkspace()
  mock.resetMockSettings()
  mock.resetMockConfigBackup()
})

test('Esc priority chain & UI contracts: Esc exits import preview before closing settings, keeps focus trap & Ctrl+K protection', () => {
  // 1st Esc while import preview open inside settings -> cancel-config-import-preview ONLY
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      configImportConfirmOpen: true,
      settingsOpen: true,
      modalOpen: false,
      drawerOpen: true,
      searchQuery: 'abc',
    }),
    'cancel-config-import-preview',
  )

  // 2nd Esc after import preview closed -> close-settings
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      configImportConfirmOpen: false,
      settingsOpen: true,
      modalOpen: false,
      drawerOpen: true,
      searchQuery: 'abc',
    }),
    'close-settings',
  )

  // Hotkey recording still outranks import preview; autoRulesModal still outranks import preview
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: true,
      configImportConfirmOpen: true,
      settingsOpen: true,
      modalOpen: false,
      drawerOpen: false,
      searchQuery: '',
    }),
    'cancel-hotkey-recording',
  )
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      autoRulesModalOpen: true,
      configImportConfirmOpen: true,
      settingsOpen: true,
      modalOpen: false,
      drawerOpen: false,
      searchQuery: '',
    }),
    'close-auto-rules-modal',
  )

  // Static UI checks
  const settingsPanelSrc = readFileSync(path.join(rootDir, 'src', 'SettingsPanel.tsx'), 'utf8')
  const mainSrc = readFileSync(path.join(rootDir, 'src', 'main.tsx'), 'utf8')
  assert.ok(settingsPanelSrc.includes('id="settingsTabBackup"'))
  assert.ok(settingsPanelSrc.includes('id="settingsPanelBackup"'))
  assert.ok(settingsPanelSrc.includes('id="backupIncludeUsageCheckbox"'))
  assert.ok(settingsPanelSrc.includes('id="btnExportConfig"'))
  assert.ok(settingsPanelSrc.includes('id="btnPickImportConfig"'))
  assert.ok(settingsPanelSrc.includes('id="configImportPreview"'))
  assert.ok(settingsPanelSrc.includes('id="btnConfirmImportConfig"'))
  assert.ok(settingsPanelSrc.includes('CONFIG_BACKUP_SAFE_NOTICE'))
  assert.ok(settingsPanelSrc.includes('resolveNextFocusTrapIndex'))
  assert.ok(CONFIG_BACKUP_SAFE_NOTICE.includes('自动留存本地恢复备份'))
  assert.ok(CONFIG_BACKUP_SAFE_NOTICE.includes('不会修改本机开机自启状态'))
  assert.ok(mainSrc.includes("action === 'cancel-config-import-preview'"))
  assert.ok(mainSrc.includes('hydrateFromImport'))
})

test('configBackup backend error codes INVALID_BACKUP and BACKUP_TOO_LARGE propagate intact through native adapter', async () => {
  await withMockPyWebview(
    {
      pick_import_config: async () => ({
        ok: false,
        error: { code: 'INVALID_BACKUP', message: '备份文件版本不兼容' },
      }),
      import_config: async () => ({
        ok: false,
        error: { code: 'BACKUP_TOO_LARGE', message: '备份文件超过大小限制（最大 4 MB）' },
      }),
    },
    async () => {
      await assert.rejects(
        () => pickImportConfig({ path: 'C:\\bad.json' }),
        err =>
          err.code === 'INVALID_BACKUP' &&
          formatConfigBackupError(err, 'fallback').includes('不兼容'),
      )
      await assert.rejects(
        () => importConfig({ path: 'C:\\huge.json' }),
        err =>
          err.code === 'BACKUP_TOO_LARGE' &&
          formatConfigBackupError(err, 'fallback').includes('4 MB'),
      )
    },
  )
  assert.ok(
    formatConfigBackupError({ code: 'INVALID_BACKUP', message: '' }, 'fallback').includes(
      '未改动当前配置',
    ),
  )
  assert.ok(
    formatConfigBackupError({ code: 'BACKUP_TOO_LARGE', message: '' }, 'fallback').includes(
      '4 MB',
    ),
  )
})
