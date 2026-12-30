import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { resolveEscapeAction } from './hotkey.ts'
import {
  MAX_ITEM_ALIAS_LENGTH,
  MAX_ITEM_NOTE_LENGTH,
  buildItemContextMenuActions,
  buildItemTooltip,
  computeContextMenuPosition,
  createItemMetaController,
  formatCleanupMissingSummary,
  getMissingExternalItems,
  resolveItemDisplayName,
  resolveItemSingleLineNote,
  validateItemMetaDraft,
} from './itemMeta.ts'
import * as mock from './mock.ts'
import { searchWorkspace } from './pinyinSearch.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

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
  cleanupMissingItems,
  copyItemPath,
  getItemMeta,
  openItemAsAdmin,
  relocateMissingItem,
  revealItemInExplorer,
  setItemMeta,
} = await loadTsModule('native/commands.ts')

const {
  assertValidCleanupMissingItemsPayload,
  assertValidRelocateMissingItemPayload,
  assertValidSetItemMetaPayload,
  validateCleanupMissingItemsResult,
  validateCopyItemPathResult,
  validateItemMetaState,
  validateOpenItemAsAdminResult,
  validateRelocateMissingItemResult,
  validateRevealItemInExplorerResult,
  validateSetItemMetaResult,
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

function makeItem(id, name, extra = {}) {
  return {
    id,
    name,
    source: 'user',
    kind: 'file',
    iconUrl: null,
    targetId: 'work',
    ...extra,
  }
}

function mapActions(item) {
  const list = buildItemContextMenuActions(item)
  return new Map(list.map(action => [action.id, action]))
}

test('context menu action matrix: file, app, folder, UWP, missing desktop, healthy external, and missing external', () => {
  // 1. Regular file
  const fileMap = mapActions(makeItem('f1', '方案.pdf', { kind: 'file', category: 'file', targetExt: '.pdf' }))
  assert.equal(fileMap.get('open')?.disabled, false)
  assert.equal(fileMap.get('reveal')?.disabled, false)
  assert.equal(fileMap.get('run-as-admin')?.disabled, false)
  assert.equal(fileMap.get('copy-path')?.disabled, false)
  assert.equal(fileMap.get('edit-meta')?.disabled, false)
  assert.equal(fileMap.has('relocate'), false)
  assert.equal(fileMap.has('cleanup-one'), false)

  // 2. Desktop .exe app shortcut
  const appMap = mapActions(makeItem('a1', '浏览器.lnk', { kind: 'shortcut', category: 'app', targetExt: '.exe' }))
  assert.equal(appMap.get('open')?.disabled, false)
  assert.equal(appMap.get('reveal')?.disabled, false)
  assert.equal(appMap.get('run-as-admin')?.disabled, false)
  assert.equal(appMap.get('copy-path')?.disabled, false)
  assert.equal(appMap.get('edit-meta')?.disabled, false)
  assert.equal(appMap.has('relocate'), false)

  // 3. Folder & folder shortcut -> run-as-admin disabled
  for (const folderItem of [
    makeItem('d1', '项目资料', { kind: 'folder', category: 'folder', targetExt: null }),
    makeItem('d2', '资料快捷.lnk', { kind: 'shortcut', category: 'folder', targetExt: null }),
  ]) {
    const folderMap = mapActions(folderItem)
    assert.equal(folderMap.get('open')?.disabled, false)
    assert.equal(folderMap.get('reveal')?.disabled, false)
    assert.equal(folderMap.get('run-as-admin')?.disabled, true)
    assert.equal(folderMap.get('copy-path')?.disabled, false)
    assert.equal(folderMap.get('edit-meta')?.disabled, false)
    assert.equal(folderMap.has('relocate'), false)
  }

  // 4. UWP app (category: 'other' or legacy 'app' with null targetExt) -> reveal, run-as-admin, copy-path disabled
  for (const uwpItem of [
    makeItem('u1', 'Microsoft Store', { kind: 'shortcut', category: 'other', targetExt: null }),
    makeItem('u2', '计算器 (UWP)', { kind: 'shortcut', category: 'app', targetExt: null }),
  ]) {
    const uwpMap = mapActions(uwpItem)
    assert.equal(uwpMap.get('open')?.disabled, false)
    assert.equal(uwpMap.get('reveal')?.disabled, true)
    assert.equal(uwpMap.get('run-as-admin')?.disabled, true)
    assert.equal(uwpMap.get('copy-path')?.disabled, true)
    assert.equal(uwpMap.get('edit-meta')?.disabled, false)
    assert.equal(uwpMap.has('relocate'), false)
    assert.equal(uwpMap.has('cleanup-one'), false)
  }

  // 5. Missing non-external desktop shortcut -> open/reveal/admin disabled, copy/edit enabled, NO relocate/cleanup
  const missingDesktopMap = mapActions(
    makeItem('md1', '失效快捷.lnk', { kind: 'shortcut', source: 'user', category: 'app', targetExt: '.exe', missing: true }),
  )
  assert.equal(missingDesktopMap.get('open')?.disabled, true)
  assert.equal(missingDesktopMap.get('reveal')?.disabled, true)
  assert.equal(missingDesktopMap.get('run-as-admin')?.disabled, true)
  assert.equal(missingDesktopMap.get('copy-path')?.disabled, false)
  assert.equal(missingDesktopMap.get('edit-meta')?.disabled, false)
  assert.equal(missingDesktopMap.has('relocate'), false)
  assert.equal(missingDesktopMap.has('cleanup-one'), false)

  // 6. Healthy external file -> no relocate/cleanup
  const healthyExtMap = mapActions(
    makeItem('e1', '外部归档手册.pdf', { kind: 'file', source: 'external', missing: false }),
  )
  assert.equal(healthyExtMap.get('open')?.disabled, false)
  assert.equal(healthyExtMap.get('reveal')?.disabled, false)
  assert.equal(healthyExtMap.get('run-as-admin')?.disabled, false)
  assert.equal(healthyExtMap.get('copy-path')?.disabled, false)
  assert.equal(healthyExtMap.has('relocate'), false)
  assert.equal(healthyExtMap.has('cleanup-one'), false)

  // 7. Missing external item -> open/reveal/admin disabled; copy/edit enabled; relocate & cleanup highlighted & visible
  const missingExtMap = mapActions(
    makeItem('e2', '旧版合同备份.docx', { kind: 'file', source: 'external', missing: true }),
  )
  assert.equal(missingExtMap.get('open')?.disabled, true)
  assert.equal(missingExtMap.get('reveal')?.disabled, true)
  assert.equal(missingExtMap.get('run-as-admin')?.disabled, true)
  assert.equal(missingExtMap.get('copy-path')?.disabled, false)
  assert.equal(missingExtMap.get('edit-meta')?.disabled, false)
  assert.equal(missingExtMap.get('relocate')?.disabled, false)
  assert.equal(missingExtMap.get('relocate')?.highlight, 'accent')
  assert.equal(missingExtMap.get('cleanup-one')?.disabled, false)
  assert.equal(missingExtMap.get('cleanup-one')?.highlight, 'danger')
})

test('viewport boundary overflow clamping flips and clamps menu within safe margins', () => {
  // Normal position inside viewport -> no flip
  const normal = computeContextMenuPosition({
    anchorX: 300,
    anchorY: 200,
    menuWidth: 224,
    menuHeight: 240,
    viewportWidth: 1280,
    viewportHeight: 720,
    margin: 8,
  })
  assert.equal(normal.left, 300)
  assert.equal(normal.top, 200)
  assert.equal(normal.flippedX, false)
  assert.equal(normal.flippedY, false)

  // Right-bottom corner -> flips both X and Y, never overflows viewport
  const corner = computeContextMenuPosition({
    anchorX: 1260,
    anchorY: 700,
    menuWidth: 224,
    menuHeight: 240,
    viewportWidth: 1280,
    viewportHeight: 720,
    margin: 8,
  })
  assert.equal(corner.flippedX, true)
  assert.equal(corner.flippedY, true)
  assert.ok(corner.left >= 8 && corner.left + 224 <= 1280 - 8)
  assert.ok(corner.top >= 8 && corner.top + 240 <= 720 - 8)

  // Out-of-bounds negative anchor & tiny viewport -> clamps safely to margin
  const tiny = computeContextMenuPosition({
    anchorX: -40,
    anchorY: -20,
    menuWidth: 224,
    menuHeight: 240,
    viewportWidth: 200,
    viewportHeight: 180,
    margin: 8,
  })
  assert.equal(tiny.left, 8)
  assert.equal(tiny.top, 8)
})

test('custom alias & note display, validation, single-line note normalization, and clear-to-original', () => {
  const item = makeItem('i1', '会议记录.docx')
  const metaMap = {
    i1: { alias: '周会纪要', note: '每周五\n同步进度与排期' },
  }

  assert.equal(resolveItemDisplayName(item, metaMap), '周会纪要')
  assert.equal(resolveItemDisplayName(item, {}), '会议记录.docx')
  assert.equal(resolveItemSingleLineNote(item, metaMap), '每周五 同步进度与排期')

  const tip = buildItemTooltip(item, metaMap, '右键打开菜单')
  assert.ok(tip.includes('周会纪要'))
  assert.ok(tip.includes('原名：会议记录.docx'))
  assert.ok(tip.includes('备注：每周五 同步进度与排期'))

  // Validation limits (alias <= 80, note <= 200)
  assert.equal(validateItemMetaDraft('a'.repeat(MAX_ITEM_ALIAS_LENGTH), 'b'.repeat(MAX_ITEM_NOTE_LENGTH)).ok, true)
  const overAlias = validateItemMetaDraft('a'.repeat(MAX_ITEM_ALIAS_LENGTH + 1), '')
  assert.equal(overAlias.ok, false)
  assert.equal(overAlias.field, 'alias')
  const overNote = validateItemMetaDraft('', 'b'.repeat(MAX_ITEM_NOTE_LENGTH + 1))
  assert.equal(overNote.ok, false)
  assert.equal(overNote.field, 'note')
  const badControl = validateItemMetaDraft('hello\nworld', '')
  assert.equal(badControl.ok, false)
})

test('offline pinyin search matches custom alias and note (Chinese, full pinyin, initials) while keeping original name searchable', () => {
  const workspace = {
    targets: [
      { id: 'main', name: '主星球', role: 'main', parentId: null, pinned: true },
      { id: 'work', name: '办公', role: 'satellite', parentId: 'main' },
    ],
    items: [
      makeItem('i1', 'report_2026.pdf', { targetId: 'work' }),
      makeItem('i2', '会议记录.docx', { targetId: 'work' }),
    ],
  }

  const metaMap = {
    i1: { alias: '季度复盘', note: '包含财务预算与客户反馈' },
    i2: { alias: '', note: '周五例会模板' },
  }

  // Match custom alias by Chinese, full pinyin, and initials
  const zhAlias = searchWorkspace(workspace, '季度复盘', 24, metaMap)
  assert.equal(zhAlias.length, 1)
  assert.equal(zhAlias[0].kind, 'item')
  assert.equal(zhAlias[0].item.id, 'i1')
  assert.equal(zhAlias[0].matchedBy, 'alias')

  const pyAlias = searchWorkspace(workspace, 'jidufupan', 24, metaMap)
  assert.equal(pyAlias[0]?.kind, 'item')
  assert.equal(pyAlias[0]?.item.id, 'i1')
  assert.equal(pyAlias[0]?.matchedBy, 'alias')

  const initAlias = searchWorkspace(workspace, 'jdfp', 24, metaMap)
  assert.equal(initAlias[0]?.kind, 'item')
  assert.equal(initAlias[0]?.item.id, 'i1')
  assert.equal(initAlias[0]?.matchedBy, 'alias')

  // Original name still matches even when aliased
  const origHit = searchWorkspace(workspace, 'report_2026', 24, metaMap)
  assert.equal(origHit.length, 1)
  assert.equal(origHit[0].item.id, 'i1')
  assert.equal(origHit[0].matchedBy, 'name')

  // Match custom note by Chinese keyword and pinyin initials
  const noteHit = searchWorkspace(workspace, '客户反馈', 24, metaMap)
  assert.equal(noteHit.length, 1)
  assert.equal(noteHit[0].item.id, 'i1')
  assert.equal(noteHit[0].matchedBy, 'note')

  const noteInitials = searchWorkspace(workspace, 'zwlhmb', 24, metaMap)
  assert.equal(noteInitials.length, 1)
  assert.equal(noteInitials[0].item.id, 'i2')
  assert.equal(noteInitials[0].matchedBy, 'note')
})

test('native contract & validators unwrap envelopes for all 7 Feature 3 methods and preserve UNSUPPORTED / NOT_FOUND codes', async () => {
  const sampleWorkspace = {
    schemaVersion: 2,
    targets: [{ id: 'main', name: '主星球', role: 'main', parentId: null }],
    items: [makeItem('ext-1', '合同.docx', { source: 'external', targetId: 'main', missing: false })],
  }

  // Validator unit checks
  assert.deepEqual(
    assertValidSetItemMetaPayload({ item_id: ' i1 ', alias: ' 别名 ', note: ' 备注 ' }, 'set_item_meta'),
    { item_id: 'i1', alias: '别名', note: '备注' },
  )
  assert.throws(
    () => assertValidSetItemMetaPayload({ item_id: 'i1', alias: 'x'.repeat(81), note: '' }, 'set_item_meta'),
    err => err.code === 'INVALID_ARGUMENT',
  )
  assert.throws(
    () => assertValidSetItemMetaPayload({ item_id: 'i1', alias: '', note: 'y'.repeat(201) }, 'set_item_meta'),
    err => err.code === 'INVALID_ARGUMENT',
  )
  assert.deepEqual(
    assertValidRelocateMissingItemPayload({ item_id: ' ext-1 ', new_path: ' D:\\a.docx ' }, 'relocate_missing_item'),
    { item_id: 'ext-1', new_path: 'D:\\a.docx' },
  )
  assert.deepEqual(assertValidCleanupMissingItemsPayload(undefined, 'cleanup_missing_items'), {})
  assert.deepEqual(
    assertValidCleanupMissingItemsPayload({ item_ids: ['e1', 'e2'] }, 'cleanup_missing_items'),
    { item_ids: ['e1', 'e2'] },
  )
  assert.equal(
    validateItemMetaState({ version: 1, items: { i1: { alias: 'A', note: 'B' } } }, 'get_item_meta').items.i1.alias,
    'A',
  )
  assert.equal(
    validateSetItemMetaResult({ item_id: 'i1', alias: '', note: '', items: {} }, 'set_item_meta').item_id,
    'i1',
  )
  assert.equal(validateRevealItemInExplorerResult({ path: 'C:\\a.txt' }, 'reveal').path, 'C:\\a.txt')
  assert.deepEqual(validateOpenItemAsAdminResult({ ok: false, cancelled: true }, 'admin'), {
    ok: false,
    cancelled: true,
  })
  assert.deepEqual(validateCopyItemPathResult({ path: 'C:\\a.txt', copied: true }, 'copy'), {
    path: 'C:\\a.txt',
    copied: true,
  })
  assert.equal(
    validateRelocateMissingItemResult({ cancelled: false, item_id: 'ext-1', path: 'D:\\合同.docx', snapshot: sampleWorkspace }, 'relocate').snapshot?.items.length,
    1,
  )
  assert.equal(
    validateCleanupMissingItemsResult({ removed_ids: ['ext-2'], removed_count: 1, skipped_ids: [], snapshot: sampleWorkspace }, 'cleanup').removed_count,
    1,
  )

  // End-to-end envelope unwrapping via window.pywebview.api
  const calls = []
  await withMockPyWebview(
    {
      get_item_meta: async () => {
        calls.push(['get_item_meta'])
        return { ok: true, data: { version: 1, items: { i1: { alias: '常用', note: '测试' } } } }
      },
      set_item_meta: async payload => {
        calls.push(['set_item_meta', payload])
        return {
          ok: true,
          data: {
            item_id: payload.item_id,
            alias: payload.alias,
            note: payload.note,
            items: payload.alias || payload.note ? { [payload.item_id]: { alias: payload.alias, note: payload.note } } : {},
          },
        }
      },
      reveal_item_in_explorer: async id => {
        calls.push(['reveal_item_in_explorer', id])
        if (id === 'uwp') {
          return { ok: false, error: { code: 'UNSUPPORTED', message: 'UWP 应用不支持' } }
        }
        if (id === 'missing') {
          return { ok: false, error: { code: 'NOT_FOUND', message: '目标文件不存在' } }
        }
        return { ok: true, data: { path: 'C:\\Desktop\\demo.pdf' } }
      },
      open_item_as_admin: async id => {
        calls.push(['open_item_as_admin', id])
        return { ok: true, data: { ok: false, cancelled: true } }
      },
      copy_item_path: async id => {
        calls.push(['copy_item_path', id])
        return { ok: true, data: { path: 'C:\\Desktop\\demo.pdf', copied: true } }
      },
      relocate_missing_item: async payload => {
        calls.push(['relocate_missing_item', payload])
        return { ok: true, data: { cancelled: false, item_id: payload.item_id, path: 'D:\\合同.docx', snapshot: sampleWorkspace } }
      },
      cleanup_missing_items: async payload => {
        calls.push(['cleanup_missing_items', payload])
        return { ok: true, data: { removed_ids: ['ext-2'], removed_count: 1, skipped_ids: ['u1'], snapshot: sampleWorkspace } }
      },
    },
    async () => {
      const meta = await getItemMeta()
      assert.equal(meta.items.i1.alias, '常用')

      const updated = await setItemMeta({ item_id: 'i1', alias: '新名', note: '说明' })
      assert.equal(updated.items.i1.alias, '新名')

      const revealed = await revealItemInExplorer('i1')
      assert.equal(revealed.path, 'C:\\Desktop\\demo.pdf')

      await assert.rejects(() => revealItemInExplorer('uwp'), err => err.code === 'UNSUPPORTED')
      await assert.rejects(() => revealItemInExplorer('missing'), err => err.code === 'NOT_FOUND')

      const adminRes = await openItemAsAdmin('i1')
      assert.deepEqual(adminRes, { ok: false, cancelled: true })

      const copyRes = await copyItemPath('i1')
      assert.deepEqual(copyRes, { path: 'C:\\Desktop\\demo.pdf', copied: true })

      const relocRes = await relocateMissingItem({ item_id: 'ext-1' })
      assert.equal(relocRes.cancelled, false)
      assert.equal(relocRes.snapshot?.items[0].id, 'ext-1')

      const cleanRes = await cleanupMissingItems({ item_ids: ['ext-2'] })
      assert.equal(cleanRes.removed_count, 1)
      assert.deepEqual(cleanRes.skipped_ids, ['u1'])
    },
  )

  assert.equal(calls.length, 9)
})

test('controller & mock flow: alias save/clear, UAC cancel info toast, clipboard fallback, relocate & batch cleanup, and no-bridge degradation', async () => {
  mock.resetMockWorkspace()
  mock.resetMockItemMeta()

  const snapshots = []
  const ctrl = createItemMetaController(mock, st => snapshots.push(st))

  // 1. Load, save alias & note, then clear to restore original name
  assert.equal(await ctrl.load(true), true)
  const ws0 = await mock.getWorkspace()
  const missingItem = ws0.items.find(i => i.id === 'demo-ext-missing')
  assert.ok(missingItem && missingItem.missing && missingItem.source === 'external')

  const saveRes = await ctrl.saveMeta({ item_id: 'demo-ext-missing', alias: '重要合同', note: '法务归档' })
  assert.equal(saveRes.ok, true)
  assert.equal(ctrl.getState().items['demo-ext-missing']?.alias, '重要合同')

  // 2. Relocate user cancel -> no error, item stays missing
  mock.configureMockContextActionsForTest({ relocateCancelled: true })
  const relocCancel = await ctrl.relocateMissing(missingItem)
  assert.equal(relocCancel.ok, true)
  assert.equal(relocCancel.result.cancelled, true)
  assert.equal(relocCancel.feedback, null)
  assert.equal((await mock.getWorkspace()).items.find(i => i.id === 'demo-ext-missing')?.missing, true)

  // 3. Relocate success -> snapshot updated, missing cleared, targetId & alias/note preserved
  mock.configureMockContextActionsForTest({ relocateCancelled: false })
  const relocOk = await ctrl.relocateMissing(missingItem, 'D:\\Archive\\合同新版.docx')
  assert.equal(relocOk.ok, true)
  assert.equal(relocOk.result.cancelled, false)
  assert.equal(relocOk.feedback?.text, '已重新定位并保留原归类与设置')
  assert.equal(relocOk.feedback?.tone, 'info')
  const relocated = relocOk.result.snapshot?.items.find(i => i.id === 'demo-ext-missing')
  assert.equal(relocated?.missing, false)
  assert.equal(relocated?.targetId, 'files')
  assert.equal(ctrl.getState().items['demo-ext-missing']?.alias, '重要合同')

  // Clear meta restores original name
  const clearRes = await ctrl.clearMeta('demo-ext-missing')
  assert.equal(clearRes.ok, true)
  assert.equal(ctrl.getState().items['demo-ext-missing'], undefined)

  // 4. UAC cancel returns lightweight info toast (not error)
  mock.configureMockContextActionsForTest({ adminCancelled: true })
  const browserItem = ws0.items.find(i => i.name === '浏览器.lnk')
  assert.ok(browserItem)
  const adminCancel = await ctrl.openAsAdmin(browserItem, { demo: true })
  assert.equal(adminCancel.ok, true)
  assert.equal(adminCancel.cancelled, true)
  assert.equal(adminCancel.feedback.tone, 'info')

  // 5. Copy path fallback to navigator.clipboard when backend copied=false
  let clipboardText = ''
  const copyFallbackCtrl = createItemMetaController(
    {
      copyItemPath: async () => ({ path: 'C:\\Users\\Demo\\Desktop\\方案.pdf', copied: false }),
    },
    () => {},
  )
  const copyRes = await copyFallbackCtrl.copyPath(makeItem('f1', '方案.pdf'), {
    clipboard: {
      writeText: async text => {
        clipboardText = text
      },
    },
  })
  assert.equal(copyRes.ok, true)
  assert.equal(copyRes.copied, true)
  assert.equal(copyRes.fallbackUsed, true)
  assert.equal(clipboardText, 'C:\\Users\\Demo\\Desktop\\方案.pdf')

  // 6. Batch cleanup only removes missing external items and prunes their metadata
  mock.resetMockWorkspace()
  await ctrl.saveMeta({ item_id: 'demo-ext-missing', alias: '旧合同', note: '待清理' })
  const wsBeforeClean = await mock.getWorkspace()
  const missingList = getMissingExternalItems(wsBeforeClean.items)
  assert.deepEqual(missingList.map(i => i.id), ['demo-ext-missing'])

  const cleanRes = await ctrl.cleanupMissing(['demo-ext-missing', 'demo-ext-0', 'demo-0'])
  assert.equal(cleanRes.ok, true)
  assert.deepEqual(cleanRes.result.removed_ids, ['demo-ext-missing'])
  assert.equal(cleanRes.result.removed_count, 1)
  assert.deepEqual(cleanRes.result.skipped_ids, ['demo-ext-0', 'demo-0'])
  assert.equal(ctrl.getState().items['demo-ext-missing'], undefined)
  assert.ok(cleanRes.result.snapshot?.items.some(i => i.id === 'demo-ext-0'))
  assert.ok(!cleanRes.result.snapshot?.items.some(i => i.id === 'demo-ext-missing'))
  assert.ok(formatCleanupMissingSummary(cleanRes.result).text.includes('未删除电脑文件'))

  // 7. No-bridge preview graceful degradation (empty adapter never throws)
  const noBridgeCtrl = createItemMetaController({}, () => {})
  assert.equal(noBridgeCtrl.getState().supported, false)
  assert.equal(await noBridgeCtrl.load(true), false)
  assert.equal((await noBridgeCtrl.saveMeta({ item_id: 'x', alias: 'a', note: '' })).ok, false)
  assert.equal((await noBridgeCtrl.revealInExplorer(makeItem('x', 'a'))).feedback.tone, 'info')
  assert.equal((await noBridgeCtrl.openAsAdmin(makeItem('x', 'a'))).feedback.tone, 'info')
  assert.equal((await noBridgeCtrl.relocateMissing(makeItem('x', 'a'))).feedback.tone, 'info')
  assert.equal((await noBridgeCtrl.cleanupMissing(['x'])).feedback.tone, 'info')

  let noBridgeClip = ''
  const noBridgeCopy = await noBridgeCtrl.copyPath(makeItem('x', '方案.pdf'), {
    clipboard: {
      writeText: async text => {
        noBridgeClip = text
      },
    },
  })
  assert.equal(noBridgeCopy.ok, true)
  assert.equal(noBridgeClip, '方案.pdf')
  assert.ok(snapshots.length > 0)
})

test('Esc close chain integrates context menu, alias modal, and missing cleanup confirm without breaking Feature 1 & 2 priority', () => {
  const base = {
    isDragging: false,
    isRecordingHotkey: false,
    contextMenuOpen: false,
    itemMetaModalOpen: false,
    missingCleanupOpen: false,
    launchConfirmOpen: false,
    launchConfigOpen: false,
    settingsOpen: false,
    modalOpen: false,
    drawerOpen: false,
    searchQuery: '',
  }

  // Hotkey recording still beats everything except active drag
  assert.equal(
    resolveEscapeAction({ ...base, isDragging: true, isRecordingHotkey: true, contextMenuOpen: true }),
    'cancel-drag',
  )
  assert.equal(
    resolveEscapeAction({ ...base, isRecordingHotkey: true, contextMenuOpen: true, itemMetaModalOpen: true }),
    'cancel-hotkey-recording',
  )
  // Context menu closes before modals, settings, drawer, search, and tray
  assert.equal(
    resolveEscapeAction({ ...base, contextMenuOpen: true, itemMetaModalOpen: true, drawerOpen: true, searchQuery: 'abc' }),
    'close-context-menu',
  )
  // Alias/note editor modal closes before drawer/search/tray
  assert.equal(
    resolveEscapeAction({ ...base, itemMetaModalOpen: true, drawerOpen: true, searchQuery: 'abc' }),
    'close-item-meta-modal',
  )
  // Missing cleanup confirmation closes before drawer/search/tray
  assert.equal(
    resolveEscapeAction({ ...base, missingCleanupOpen: true, drawerOpen: true, searchQuery: 'abc' }),
    'close-missing-cleanup',
  )
  // Existing Feature 1 & 2 chain remains intact
  assert.equal(resolveEscapeAction({ ...base, launchConfirmOpen: true, drawerOpen: true }), 'close-launch-confirm')
  assert.equal(resolveEscapeAction({ ...base, launchConfigOpen: true, drawerOpen: true }), 'close-launch-config')
  assert.equal(resolveEscapeAction({ ...base, settingsOpen: true, drawerOpen: true }), 'close-settings')
  assert.equal(resolveEscapeAction({ ...base, modalOpen: true, drawerOpen: true }), 'close-modal')
  assert.equal(resolveEscapeAction({ ...base, drawerOpen: true, searchQuery: 'abc' }), 'close-drawer')
  assert.equal(resolveEscapeAction({ ...base, searchQuery: 'abc' }), 'clear-search')
  assert.equal(resolveEscapeAction(base), 'hide-to-tray')
})

test('static UI integration contracts: all 5 right-click entrypoints, cleanup button, modals, and single-line virtual rows', () => {
  const orbitStageSrc = readFileSync(path.join(__dirname, 'OrbitStage.tsx'), 'utf8')
  const orbitDrawerSrc = readFileSync(path.join(__dirname, 'OrbitDrawer.tsx'), 'utf8')
  const stagingBaySrc = readFileSync(path.join(__dirname, 'StagingBay.tsx'), 'utf8')
  const searchBarSrc = readFileSync(path.join(__dirname, 'TelemetrySearchBar.tsx'), 'utf8')
  const mainSrc = readFileSync(path.join(__dirname, 'main.tsx'), 'utf8')
  const contextMenuSrc = readFileSync(path.join(__dirname, 'ItemContextMenu.tsx'), 'utf8')

  // All 5 right-click entrypoints wire onContextMenu + preventDefault
  assert.match(orbitStageSrc, /onContextMenu=\{e =>[\s\S]*e\.preventDefault\(\)/)
  assert.match(orbitDrawerSrc, /onContextMenu=\{e =>[\s\S]*e\.preventDefault\(\)/)
  assert.match(stagingBaySrc, /onContextMenu=\{e =>[\s\S]*e\.preventDefault\(\)/)
  assert.match(searchBarSrc, /onContextMenu=\{e =>[\s\S]*e\.preventDefault\(\)/)
  assert.match(mainSrc, /id="pinnedDockList"[\s\S]*onContextMenu=\{e =>[\s\S]*e\.preventDefault\(\)/)

  // Compact missing cleanup button & secondary confirmation copy
  assert.ok(stagingBaySrc.includes('id="btnCleanupMissingItems"'))
  assert.ok(stagingBaySrc.includes('清理无效项'))
  assert.ok(contextMenuSrc.includes('id="itemContextMenu"'))
  assert.ok(contextMenuSrc.includes('id="itemMetaOverlay"'))
  assert.ok(contextMenuSrc.includes('id="missingCleanupOverlay"'))
  assert.ok(contextMenuSrc.includes('不会删除电脑中的任何文件'))
  assert.ok(contextMenuSrc.includes('清空恢复原名'))

  // Virtualized rows keep single-line truncate classes for 0px row height drift
  assert.ok(stagingBaySrc.includes('className="staging-item-name truncate"'))
  assert.ok(stagingBaySrc.includes('className="staging-item-sub truncate"'))
  assert.ok(orbitDrawerSrc.includes('className="drawer-item-name truncate"'))
  assert.ok(orbitDrawerSrc.includes('className={`drawer-item-meta truncate'))
})
