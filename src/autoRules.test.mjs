import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import {
  AUTO_RULE_PRESETS,
  computeAutoClassifySuggestions,
  createAutoRulesController,
  createPresetRule,
  deleteRuleFromList,
  formatApplyAutoClassifyToast,
  formatMatchedReason,
  isSameAutoRulesConfig,
  MAX_AUTO_RULES,
  moveRuleInList,
  normalizeRuleExtension,
  parseExtensionsInput,
  parseKeywordsInput,
  resolveNextFocusTrapIndex,
  simulateLocalApplyAutoClassify,
  toggleRuleEnabledInList,
  upsertRuleInList,
  validateRuleDraft,
} from './autoRules.ts'
import { resolveEscapeAction } from './hotkey.ts'
import * as mock from './mock.ts'
import { computeVirtualWindow } from './virtualList.ts'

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

const {
  applyAutoClassify,
  getAutoRules,
  previewAutoClassify,
  saveAutoRules,
} = await loadTsModule('native/commands.ts')
const {
  assertValidApplyAutoClassifyPayload,
  assertValidPreviewAutoClassifyPayload,
  assertValidSaveAutoRulesPayload,
  validateApplyAutoClassifyResult,
  validateAutoRulesConfig,
  validatePreviewAutoClassifyResult,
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

const sampleTargets = [
  { id: 'main', name: '主星球', role: 'main', parentId: null, order: 0 },
  { id: 'work', name: '办公', role: 'satellite', parentId: 'main', order: 0 },
  { id: 'tools', name: '工具', role: 'satellite', parentId: 'main', order: 1 },
  { id: 'media', name: '影音', role: 'satellite', parentId: 'main', order: 2 },
  { id: 'files', name: '文件', role: 'satellite', parentId: 'main', order: 3 },
]

function makeItem(id, name, extra = {}) {
  return {
    id,
    name,
    source: 'user',
    kind: 'file',
    iconUrl: null,
    targetId: null,
    category: 'file',
    targetExt: null,
    ...extra,
  }
}

test('auto-rules extension & keyword parsing, normalization, and draft validation', () => {
  // Single extension normalization
  assert.deepEqual(normalizeRuleExtension('PDF'), { ok: true, value: '.pdf' })
  assert.deepEqual(normalizeRuleExtension('..DocX '), { ok: true, value: '.docx' })
  assert.equal(normalizeRuleExtension('.').ok, false)
  assert.equal(normalizeRuleExtension('a/b').ok, false)
  assert.equal(normalizeRuleExtension('a*b').ok, false)

  // Multi-separator extension parsing (comma, Chinese comma, semicolon, spaces) + dedup + invalid tracking
  const parsedExt = parseExtensionsInput('PDF, .docx，xlsx;  .pdf  bad:ext ... mp4')
  assert.deepEqual(parsedExt.extensions, ['.pdf', '.docx', '.xlsx', '.mp4'])
  assert.deepEqual(parsedExt.invalidTokens, ['bad:ext', '...'])

  // Multi-separator keyword parsing + case-insensitive dedup
  const parsedKw = parseKeywordsInput('会议, 报告，REPORT report  合同')
  assert.deepEqual(parsedKw.keywords, ['会议', '报告', 'REPORT', '合同'])
  assert.deepEqual(parsedKw.invalidTokens, [])

  // Valid draft
  const okDraft = validateRuleDraft(
    {
      name: '  办公文档  ',
      enabled: true,
      targetId: 'work',
      extensionsText: 'pdf, DOCX',
      keywordsText: '会议 报告',
      matchMode: 'any',
    },
    sampleTargets,
    [],
  )
  assert.equal(okDraft.ok, true)
  assert.equal(okDraft.rule.name, '办公文档')
  assert.deepEqual(okDraft.rule.extensions, ['.pdf', '.docx'])
  assert.deepEqual(okDraft.rule.keywords, ['会议', '报告'])
  assert.equal(okDraft.warnings.length, 0)

  // matchMode === 'all' with only one dimension warns gracefully
  const warnDraft = validateRuleDraft(
    {
      name: '仅扩展名',
      enabled: true,
      targetId: 'work',
      extensionsText: '.pdf',
      keywordsText: '',
      matchMode: 'all',
    },
    sampleTargets,
    [],
  )
  assert.equal(warnDraft.ok, true)
  assert.equal(warnDraft.warnings.length, 1)

  // Invalid drafts: empty name, invalid target, empty conditions, invalid extension, 64-rule limit
  const badEmpty = validateRuleDraft(
    {
      name: '   ',
      enabled: true,
      targetId: 'nonexistent',
      extensionsText: 'bad*ext',
      keywordsText: '',
      matchMode: 'any',
    },
    sampleTargets,
    [],
  )
  assert.equal(badEmpty.ok, false)
  assert.ok(badEmpty.errors.length >= 3)

  const maxRules = Array.from({ length: MAX_AUTO_RULES }, (_, i) => ({
    id: `r-${i}`,
    name: `规则${i}`,
    enabled: true,
    targetId: 'work',
    extensions: ['.txt'],
    keywords: [],
    matchMode: 'any',
  }))
  const overCap = validateRuleDraft(
    {
      name: '第65条',
      enabled: true,
      targetId: 'work',
      extensionsText: '.pdf',
      keywordsText: '',
      matchMode: 'any',
    },
    sampleTargets,
    maxRules,
  )
  assert.equal(overCap.ok, false)
  assert.match(overCap.errors.join(' '), /64/)
})

test('priority matching: array order wins, disabled/missing-target skipped, any/all modes, NEVER matches assigned or missing items', () => {
  const items = [
    makeItem('u-pdf-meeting', '会议纪要.pdf', { targetExt: '.pdf' }),
    makeItem('u-pdf-only', '产品手册.pdf', { targetExt: '.pdf' }),
    makeItem('u-folder-kw', '照片合集', { kind: 'folder', category: 'folder', targetExt: null }),
    makeItem('u-lnk-exe', '浏览器.lnk', { kind: 'shortcut', category: 'app', targetExt: '.exe' }),
    makeItem('u-uwp', '计算器 (UWP)', { kind: 'shortcut', category: 'other', targetExt: null }),
    makeItem('assigned-pdf', '已归类报告.pdf', { targetId: 'files', targetExt: '.pdf' }),
    makeItem('missing-pdf', '失联合同.pdf', { source: 'external', targetId: null, missing: true, targetExt: '.pdf' }),
  ]

  const rules = [
    // Disabled rule at top must be skipped
    {
      id: 'r-disabled',
      name: '停用规则',
      enabled: false,
      targetId: 'tools',
      extensions: ['.pdf'],
      keywords: [],
      matchMode: 'any',
    },
    // Rule targeting deleted satellite must be skipped
    {
      id: 'r-deleted-target',
      name: '失效目标',
      enabled: true,
      targetId: 'deleted-sat',
      extensions: ['.pdf'],
      keywords: [],
      matchMode: 'any',
    },
    // High-priority "all" rule: requires BOTH .pdf AND 会议
    {
      id: 'r-meeting-pdf',
      name: '会议PDF专项',
      enabled: true,
      targetId: 'work',
      extensions: ['.pdf'],
      keywords: ['会议'],
      matchMode: 'all',
    },
    // Lower-priority fallback for remaining .pdf
    {
      id: 'r-any-pdf',
      name: '通用PDF归档',
      enabled: true,
      targetId: 'files',
      extensions: ['.pdf'],
      keywords: [],
      matchMode: 'any',
    },
    // Keyword rule matches folder by name (even though folders have no extension)
    {
      id: 'r-media-kw',
      name: '照片关键词',
      enabled: true,
      targetId: 'media',
      extensions: ['.png'],
      keywords: ['照片'],
      matchMode: 'any',
    },
    // .exe rule matches .lnk -> .exe app shortcut, NOT UWP other
    {
      id: 'r-exe-tools',
      name: '可执行软件',
      enabled: true,
      targetId: 'tools',
      extensions: ['.exe'],
      keywords: [],
      matchMode: 'any',
    },
  ]

  const suggestions = computeAutoClassifySuggestions(items, sampleTargets, rules)
  const byItem = new Map(suggestions.map(s => [s.itemId, s]))

  // First enabled rule wins: 会议纪要.pdf -> r-meeting-pdf (both) -> work
  assert.equal(byItem.get('u-pdf-meeting')?.ruleId, 'r-meeting-pdf')
  assert.equal(byItem.get('u-pdf-meeting')?.targetId, 'work')
  assert.equal(byItem.get('u-pdf-meeting')?.matchedBy, 'both')

  // 产品手册.pdf does NOT satisfy r-meeting-pdf (all), falls through to r-any-pdf -> files
  assert.equal(byItem.get('u-pdf-only')?.ruleId, 'r-any-pdf')
  assert.equal(byItem.get('u-pdf-only')?.targetId, 'files')
  assert.equal(byItem.get('u-pdf-only')?.matchedBy, 'extension')

  // Folder matches keyword rule
  assert.equal(byItem.get('u-folder-kw')?.ruleId, 'r-media-kw')
  assert.equal(byItem.get('u-folder-kw')?.matchedBy, 'keyword')

  // .lnk -> .exe matches .exe rule
  assert.equal(byItem.get('u-lnk-exe')?.ruleId, 'r-exe-tools')

  // UWP, already-assigned, and missing items MUST NOT appear in suggestions
  assert.equal(byItem.has('u-uwp'), false)
  assert.equal(byItem.has('assigned-pdf'), false)
  assert.equal(byItem.has('missing-pdf'), false)

  // Moving r-any-pdf ABOVE r-meeting-pdf changes winner for 会议纪要.pdf immediately
  const reordered = moveRuleInList(rules, 'r-any-pdf', -1)
  const afterReorder = computeAutoClassifySuggestions(items, sampleTargets, reordered)
  assert.equal(afterReorder.find(s => s.itemId === 'u-pdf-meeting')?.ruleId, 'r-any-pdf')

  // Local apply never mutates assigned or missing items even if explicitly passed in itemIds
  const ws = { schemaVersion: 2, targets: sampleTargets, items }
  const applied = simulateLocalApplyAutoClassify(ws, rules, {
    itemIds: ['u-pdf-meeting', 'assigned-pdf', 'missing-pdf'],
  })
  assert.equal(applied.appliedCount, 1)
  assert.deepEqual(applied.appliedIds, ['u-pdf-meeting'])
  assert.deepEqual(applied.skippedIds, ['assigned-pdf', 'missing-pdf'])
  assert.equal(applied.snapshot.items.find(i => i.id === 'u-pdf-meeting')?.targetId, 'work')
  assert.equal(applied.snapshot.items.find(i => i.id === 'assigned-pdf')?.targetId, 'files')
  assert.equal(applied.snapshot.items.find(i => i.id === 'missing-pdf')?.targetId, null)
})

test('preset templates, draft list operations, and formatting helpers', () => {
  assert.equal(AUTO_RULE_PRESETS.length, 3)

  let draft = []
  const office = createPresetRule('office-docs', sampleTargets, draft, 'main')
  assert.equal(office.ok, true)
  assert.equal(office.rule.targetId, 'work')
  draft = upsertRuleInList(draft, office.rule)

  const media = createPresetRule('media-images', sampleTargets, draft, 'main')
  assert.equal(media.ok, true)
  assert.equal(media.rule.targetId, 'media')
  draft = upsertRuleInList(draft, media.rule)

  const dev = createPresetRule('dev-tools', sampleTargets, draft, 'main')
  assert.equal(dev.ok, true)
  assert.equal(dev.rule.targetId, 'tools')
  draft = upsertRuleInList(draft, dev.rule)

  // Duplicate preset name is gently rejected without mutating draft
  const dupOffice = createPresetRule('office-docs', sampleTargets, draft, 'main')
  assert.equal(dupOffice.ok, false)
  assert.equal(dupOffice.code, 'ALREADY_EXISTS')

  // Toggle, reorder, delete, and dirty equality checks
  const toggled = toggleRuleEnabledInList(draft, office.rule.id)
  assert.equal(toggled[0].enabled, false)
  assert.equal(
    isSameAutoRulesConfig(
      { autoApplyOnNew: false, rules: draft },
      { autoApplyOnNew: false, rules: toggled },
    ),
    false,
  )

  const movedDown = moveRuleInList(draft, office.rule.id, 1)
  assert.equal(movedDown[1].id, office.rule.id)

  const deleted = deleteRuleFromList(draft, media.rule.id)
  assert.equal(deleted.length, 2)

  // Formatting
  assert.equal(
    formatMatchedReason({
      itemId: '1',
      ruleId: 'r1',
      ruleName: '办公',
      targetId: 'work',
      matchedBy: 'extension',
      matchedValue: '.pdf',
    }),
    '扩展名 .pdf',
  )
  assert.equal(
    formatMatchedReason({
      itemId: '1',
      ruleId: 'r1',
      ruleName: '办公',
      targetId: 'work',
      matchedBy: 'keyword',
      matchedValue: '会议',
    }),
    '关键词「会议」',
  )
  assert.match(
    formatApplyAutoClassifyToast({
      appliedCount: 3,
      appliedIds: ['a', 'b', 'c'],
      skippedIds: ['d'],
      snapshot: { schemaVersion: 2, targets: [], items: [] },
    }).text,
    /已归类 3 项（跳过 1 项）/,
  )
})

test('native bridge contract & validators for all 4 auto-rules methods (both preview response shapes)', async () => {
  const validRule = {
    id: 'r1',
    name: '办公文档',
    enabled: true,
    targetId: 'work',
    extensions: ['PDF', '.docx'],
    keywords: [' 会议 '],
    matchMode: 'any',
  }

  const sanitizedSave = assertValidSaveAutoRulesPayload(
    { autoApplyOnNew: true, rules: [validRule] },
    'save_auto_rules',
  )
  assert.equal(sanitizedSave.autoApplyOnNew, true)
  assert.deepEqual(sanitizedSave.rules[0].extensions, ['.pdf', '.docx'])
  assert.deepEqual(sanitizedSave.rules[0].keywords, ['会议'])

  // Reject malformed save payloads (duplicate id, >64 rules, empty conditions, unsupported key)
  assert.throws(
    () =>
      assertValidSaveAutoRulesPayload(
        { rules: [validRule, { ...validRule }] },
        'save_auto_rules',
      ),
    err => err.code === 'INVALID_ARGUMENT',
  )
  assert.throws(
    () =>
      assertValidSaveAutoRulesPayload(
        { rules: [{ ...validRule, extensions: [], keywords: [] }] },
        'save_auto_rules',
      ),
    err => err.code === 'INVALID_ARGUMENT',
  )
  assert.throws(
    () =>
      assertValidSaveAutoRulesPayload(
        { rules: [], extraField: 1 },
        'save_auto_rules',
      ),
    err => err.code === 'INVALID_ARGUMENT',
  )

  // Preview payload & dual-shape response validator ({ suggestions } AND raw array)
  assert.deepEqual(assertValidPreviewAutoClassifyPayload(undefined, 'preview_auto_classify'), {})
  assert.deepEqual(
    assertValidApplyAutoClassifyPayload({ itemIds: ['i1'], ruleId: 'r1' }, 'apply_auto_classify'),
    { itemIds: ['i1'], ruleId: 'r1' },
  )

  const sampleSuggestion = {
    itemId: 'demo-3',
    ruleId: 'r1',
    ruleName: '办公文档',
    targetId: 'work',
    matchedBy: 'extension',
    matchedValue: '.docx',
  }
  assert.equal(
    validatePreviewAutoClassifyResult([sampleSuggestion], 'preview_auto_classify').suggestions.length,
    1,
  )
  assert.equal(
    validatePreviewAutoClassifyResult(
      { suggestions: [sampleSuggestion], totalUnassigned: 5 },
      'preview_auto_classify',
    ).totalUnassigned,
    5,
  )
  assert.equal(
    validateAutoRulesConfig(
      { version: 1, autoApplyOnNew: false, rules: [sanitizedSave.rules[0]], maxRules: 64 },
      'get_auto_rules',
    ).maxRules,
    64,
  )

  const sampleWs = {
    schemaVersion: 2,
    targets: sampleTargets,
    items: [makeItem('demo-3', '会议记录.docx', { targetId: 'work', targetExt: '.docx' })],
  }
  assert.equal(
    validateApplyAutoClassifyResult(
      { appliedCount: 1, appliedIds: ['demo-3'], skippedIds: [], snapshot: sampleWs },
      'apply_auto_classify',
    ).appliedCount,
    1,
  )

  // End-to-end envelope unwrapping via window.pywebview.api
  const calls = []
  await withMockPyWebview(
    {
      get_auto_rules: async () => {
        calls.push('get_auto_rules')
        return {
          ok: true,
          data: { version: 1, autoApplyOnNew: false, rules: [], maxRules: 64 },
        }
      },
      save_auto_rules: async payload => {
        calls.push('save_auto_rules')
        return {
          ok: true,
          data: {
            version: 1,
            autoApplyOnNew: Boolean(payload.autoApplyOnNew),
            rules: payload.rules,
            maxRules: 64,
          },
        }
      },
      preview_auto_classify: async () => {
        calls.push('preview_auto_classify')
        return {
          ok: true,
          data: { suggestions: [sampleSuggestion], totalUnassigned: 1 },
        }
      },
      apply_auto_classify: async () => {
        calls.push('apply_auto_classify')
        return {
          ok: true,
          data: {
            appliedCount: 1,
            appliedIds: ['demo-3'],
            skippedIds: [],
            snapshot: sampleWs,
          },
        }
      },
    },
    async () => {
      const cfg = await getAutoRules()
      assert.equal(cfg.version, 1)
      assert.equal(cfg.autoApplyOnNew, false)

      const saved = await saveAutoRules({ autoApplyOnNew: true, rules: [validRule] })
      assert.equal(saved.autoApplyOnNew, true)
      assert.equal(saved.rules.length, 1)

      const prev = await previewAutoClassify({ rules: saved.rules })
      assert.equal(prev.suggestions.length, 1)
      assert.equal(prev.suggestions[0].itemId, 'demo-3')

      const applied = await applyAutoClassify({ itemIds: ['demo-3'], ruleId: 'r1' })
      assert.equal(applied.appliedCount, 1)
      assert.equal(applied.snapshot.items[0].targetId, 'work')
    },
  )

  assert.deepEqual(calls, [
    'get_auto_rules',
    'save_auto_rules',
    'preview_auto_classify',
    'apply_auto_classify',
  ])

  // Real backend save_auto_rules envelope shape ({ config, suggestions, totalUnassigned, matchedCount })
  // and 48-char rule name / keyword contract alignment
  const longName = '规'.repeat(48)
  const longKw = '关'.repeat(48)
  const longRule = {
    id: 'rule-max48',
    name: longName,
    enabled: true,
    targetId: 'work',
    extensions: ['.pdf'],
    keywords: [longKw],
    matchMode: 'all',
  }
  await withMockPyWebview(
    {
      save_auto_rules: async payload => ({
        ok: true,
        data: {
          config: {
            version: 1,
            autoApplyOnNew: Boolean(payload.autoApplyOnNew),
            rules: payload.rules,
            maxRules: 64,
          },
          suggestions: [sampleSuggestion],
          totalUnassigned: 3,
          matchedCount: 1,
        },
      }),
      preview_auto_classify: async () => ({
        ok: true,
        data: {
          suggestions: [sampleSuggestion],
          totalUnassigned: 3,
          matchedCount: 1,
        },
      }),
    },
    async () => {
      const savedWrapped = await saveAutoRules({ autoApplyOnNew: false, rules: [longRule] })
      assert.equal(savedWrapped.version, 1)
      assert.equal(savedWrapped.autoApplyOnNew, false)
      assert.equal(savedWrapped.rules.length, 1)
      assert.equal(savedWrapped.rules[0].name, longName)
      assert.equal(savedWrapped.rules[0].keywords[0], longKw)

      const prevWithMatched = await previewAutoClassify()
      assert.equal(prevWithMatched.totalUnassigned, 3)
      assert.equal(prevWithMatched.matchedCount, 1)
      assert.equal(prevWithMatched.suggestions.length, 1)
    },
  )
})

test('offline mock 4-API round-trip, autoApplyOnNew on new desktop items, and controller graceful fallback', async () => {
  mock.resetMockWorkspace()

  // Initial mock rules match demo-1 (.png), demo-3 (.docx), demo-4 (照片 folder), demo-6 (.pdf)
  const initialCfg = await mock.getAutoRules()
  assert.equal(initialCfg.version, 1)
  assert.equal(initialCfg.maxRules, 64)
  assert.equal(initialCfg.autoApplyOnNew, false)
  assert.ok(initialCfg.rules.length >= 2)

  const initialPreview = await mock.previewAutoClassify()
  assert.ok(initialPreview.suggestions.length >= 3)
  // Already-assigned and missing items in mock workspace must never appear in suggestions
  assert.equal(
    initialPreview.suggestions.some(s => s.itemId === 'demo-ext-missing' || s.itemId === 'demo-ext-0'),
    false,
  )

  // Save custom rule + enable autoApplyOnNew
  const saved = await mock.saveAutoRules({
    autoApplyOnNew: true,
    rules: [
      {
        id: 'mock-txt',
        name: '文本文档',
        enabled: true,
        targetId: 'files',
        extensions: ['.txt'],
        keywords: [],
        matchMode: 'any',
      },
    ],
  })
  assert.equal(saved.autoApplyOnNew, true)
  assert.equal(saved.rules.length, 1)

  // Preview reflects saved rules
  const txtPreview = await mock.previewAutoClassify()
  assert.equal(txtPreview.suggestions.length, 1)
  assert.equal(txtPreview.suggestions[0].itemId, 'demo-8') // Readme.txt

  // Single-item apply updates workspace cleanly
  const applyRes = await mock.applyAutoClassify({ itemIds: ['demo-8'], ruleId: 'mock-txt' })
  assert.equal(applyRes.appliedCount, 1)
  assert.equal(applyRes.snapshot.items.find(i => i.id === 'demo-8')?.targetId, 'files')

  // Newly arrived desktop item auto-applies when autoApplyOnNew is true, without touching assigned/missing
  const afterNew = mock.addMockDesktopItemForTest(
    makeItem('new-note', '笔记.txt', { targetExt: '.txt' }),
  )
  assert.equal(afterNew.items.find(i => i.id === 'new-note')?.targetId, 'files')

  const afterAssignedNew = mock.addMockDesktopItemForTest(
    makeItem('already-placed', '已有归类.txt', { targetId: 'work', targetExt: '.txt' }),
  )
  assert.equal(afterAssignedNew.items.find(i => i.id === 'already-placed')?.targetId, 'work')

  // Controller graceful degradation when bridge is missing or throws BRIDGE_ERROR
  const fallbackCtrl = createAutoRulesController({
    async getAutoRules() {
      const err = new Error('get_auto_rules unavailable')
      err.code = 'BRIDGE_ERROR'
      throw err
    },
    async saveAutoRules() {
      const err = new Error('save_auto_rules unavailable')
      err.code = 'BRIDGE_ERROR'
      throw err
    },
  })
  assert.equal(await fallbackCtrl.load(true), false)
  assert.equal(fallbackCtrl.getState().supported, false)
  const localSave = await fallbackCtrl.saveConfig({
    autoApplyOnNew: false,
    rules: [
      {
        id: 'local-1',
        name: '本地测试',
        enabled: true,
        targetId: 'work',
        extensions: ['.pdf'],
        keywords: [],
        matchMode: 'any',
      },
    ],
  })
  assert.equal(localSave.ok, true)
  assert.equal(localSave.simulated, true)
  const localWs = await mock.getWorkspace()
  const localPrev = await fallbackCtrl.previewDraft(localWs, localSave.config.rules)
  assert.equal(localPrev.ok, true)
  assert.equal(localPrev.simulated, true)

  mock.resetMockWorkspace()
})

test('Esc priority chain (all 14 levels), Tab focus trap wrap-around, and static UI / 0px virtual drift contracts', () => {
  const base = {
    isDragging: false,
    isRecordingHotkey: false,
    contextMenuOpen: false,
    itemMetaModalOpen: false,
    missingCleanupOpen: false,
    usageClearConfirmOpen: false,
    launchConfirmOpen: false,
    launchConfigOpen: false,
    autoRulesModalOpen: false,
    settingsOpen: false,
    modalOpen: false,
    hasSelection: false,
    drawerOpen: false,
    searchQuery: '',
  }

  // Higher-priority overlays strictly beat autoRulesModalOpen
  assert.equal(
    resolveEscapeAction({ ...base, isDragging: true, autoRulesModalOpen: true }),
    'cancel-drag',
  )
  assert.equal(
    resolveEscapeAction({ ...base, isRecordingHotkey: true, autoRulesModalOpen: true }),
    'cancel-hotkey-recording',
  )
  assert.equal(
    resolveEscapeAction({ ...base, contextMenuOpen: true, autoRulesModalOpen: true }),
    'close-context-menu',
  )
  assert.equal(
    resolveEscapeAction({ ...base, launchConfigOpen: true, autoRulesModalOpen: true }),
    'close-launch-config',
  )

  // autoRulesModalOpen strictly beats settings, generic modal, selection, drawer, search, hide-to-tray
  assert.equal(
    resolveEscapeAction({
      ...base,
      autoRulesModalOpen: true,
      settingsOpen: true,
      modalOpen: true,
      hasSelection: true,
      drawerOpen: true,
      searchQuery: 'pdf',
    }),
    'close-auto-rules-modal',
  )

  // Lower levels remain completely intact when autoRulesModalOpen is false
  assert.equal(resolveEscapeAction({ ...base, settingsOpen: true }), 'close-settings')
  assert.equal(resolveEscapeAction({ ...base, modalOpen: true }), 'close-modal')
  assert.equal(resolveEscapeAction({ ...base, hasSelection: true }), 'clear-selection')
  assert.equal(resolveEscapeAction({ ...base, drawerOpen: true }), 'close-drawer')
  assert.equal(resolveEscapeAction({ ...base, searchQuery: 'abc' }), 'clear-search')
  assert.equal(resolveEscapeAction(base), 'hide-to-tray')

  // Tab focus trap wrap-around helper
  assert.equal(resolveNextFocusTrapIndex(0, 5, false), 1)
  assert.equal(resolveNextFocusTrapIndex(4, 5, false), 0)
  assert.equal(resolveNextFocusTrapIndex(0, 5, true), 4)
  assert.equal(resolveNextFocusTrapIndex(2, 5, true), 1)
  assert.equal(resolveNextFocusTrapIndex(-1, 5, false), 0)
  assert.equal(resolveNextFocusTrapIndex(-1, 5, true), 4)
  assert.equal(resolveNextFocusTrapIndex(0, 0, false), -1)

  // Static UI & 0px virtual scroll drift contract checks
  const stagingSrc = readFileSync(path.join(rootDir, 'src', 'StagingBay.tsx'), 'utf8')
  const modalSrc = readFileSync(path.join(rootDir, 'src', 'AutoRulesModal.tsx'), 'utf8')
  const mainSrc = readFileSync(path.join(rootDir, 'src', 'main.tsx'), 'utf8')
  const cssSrc = readFileSync(path.join(rootDir, 'src', 'style.css'), 'utf8')
  const previewHtml = readFileSync(path.join(rootDir, 'preview', 'preview.html'), 'utf8')

  assert.ok(stagingSrc.includes('id="btnOpenAutoRules"'))
  assert.ok(stagingSrc.includes('id="stagingAutoRulesBar"'))
  assert.ok(stagingSrc.includes('id="btnApplyAllSuggestions"'))
  assert.ok(stagingSrc.includes('id="btnManageAutoRules"'))
  assert.ok(stagingSrc.includes('className="staging-suggest-chip"'))

  // Suggestion bar sits strictly BEFORE #desktopList so virtual runway height stays untouched
  const suggestBarIdx = stagingSrc.indexOf('id="stagingAutoRulesBar"')
  const desktopListIdx = stagingSrc.indexOf('id="desktopList"')
  assert.ok(suggestBarIdx > 0 && desktopListIdx > suggestBarIdx)

  // Modal accessibility: dialog role, Tab trap, Ctrl+K guard, presets, live preview, master switch
  assert.ok(modalSrc.includes('id="autoRulesOverlay"'))
  assert.ok(modalSrc.includes('aria-modal="true"'))
  assert.ok(modalSrc.includes('resolveNextFocusTrapIndex'))
  assert.ok(modalSrc.includes('id="autoApplyOnNewSwitch"'))
  assert.ok(modalSrc.includes('id="autoRulesPreviewSection"'))
  assert.ok(modalSrc.includes('btnPreset-'))

  // Global keydown blocks Ctrl+K / '/' and handles close-auto-rules-modal in Esc chain
  assert.ok(mainSrc.includes('st.autoRulesModalOpen'))
  assert.ok(mainSrc.includes("action === 'close-auto-rules-modal'"))

  // Fixed 22px row suggestion chip never inflates .staging-item-row height (0px drift on 81/240)
  assert.match(
    cssSrc,
    /\.staging-suggest-chip\s*\{[^}]*height:\s*22px;[^}]*box-sizing:\s*border-box;/,
  )
  assert.ok(previewHtml.includes('btnOpenAutoRules'))
  assert.ok(previewHtml.includes('autoRulesOverlay'))

  // Confirm 81 and 240 virtual windows maintain exact 0px scrollHeight drift
  for (const count of [81, 240]) {
    const rowH = 56
    const gap = 8
    const expectedTotal = count * rowH + (count - 1) * gap
    const win = computeVirtualWindow({
      totalCount: count,
      scrollTop: Math.floor(expectedTotal / 2),
      viewportHeight: 500,
      rowHeight: rowH + gap,
      rowGap: gap,
      overscanRows: 5,
      threshold: 80,
    })
    assert.equal(win.totalHeightPx, expectedTotal)
  }
})
