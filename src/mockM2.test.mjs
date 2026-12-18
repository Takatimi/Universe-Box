import assert from 'node:assert/strict'
import test from 'node:test'
import * as mock from './mock.ts'

test('M2 mock: multi-star and satellite CRUD, same-level reorder, and last-main protection', async () => {
  mock.resetMockWorkspace()
  const initial = await mock.getWorkspace()
  assert.equal(initial.schemaVersion, 2)
  assert.equal(initial.targets.filter(t => t.role === 'main').length, 1)

  // Protected last main star cannot be deleted
  await assert.rejects(
    () => mock.deleteTarget('main', null),
    err => err.code === 'TARGET_PROTECTED',
  )

  // Create second main star and a satellite under it
  const afterStar = await mock.createTarget('研发星系', 'main')
  const newStar = afterStar.targets.find(t => t.name === '研发星系')
  assert.ok(newStar)
  assert.equal(newStar.role, 'main')
  assert.equal(newStar.parentId, null)

  const afterSat = await mock.createTarget('前端仓', 'satellite', newStar.id)
  const newSat = afterSat.targets.find(t => t.name === '前端仓')
  assert.ok(newSat)
  assert.equal(newSat.role, 'satellite')
  assert.equal(newSat.parentId, newStar.id)

  // Update satellite appearance & orbit config
  const afterPatch = await mock.updateTarget(newSat.id, {
    name: '前端核心',
    orbitIndex: 2,
    orbitRadius: 1.08,
    orbitSpeed: 1.25,
    planetTheme: 'dusk',
  })
  const patchedSat = afterPatch.targets.find(t => t.id === newSat.id)
  assert.equal(patchedSat?.name, '前端核心')
  assert.equal(patchedSat?.orbitIndex, 2)
  assert.equal(patchedSat?.orbitRadius, 1.08)
  assert.equal(patchedSat?.orbitSpeed, 1.25)
  assert.equal(patchedSat?.planetTheme, 'dusk')

  // Reorder same-level satellites under main
  const reordered = await mock.reorderTargets(['files', 'media', 'tools', 'work'])
  const filesTarget = reordered.targets.find(t => t.id === 'files')
  const workTarget = reordered.targets.find(t => t.id === 'work')
  assert.equal(filesTarget?.order, 0)
  assert.equal(workTarget?.order, 3)

  // Cross-level reorder must be rejected
  await assert.rejects(
    () => mock.reorderTargets(['main', 'work']),
    err => err.code === 'INVALID_ARGUMENT',
  )

  // Assign an item to newSat, then delete newSat with reassignToTargetId = 'work'
  await mock.assignItem('demo-0', newSat.id)
  const afterDeleteSat = await mock.deleteTarget(newSat.id, 'work')
  assert.ok(!afterDeleteSat.targets.some(t => t.id === newSat.id))
  assert.equal(afterDeleteSat.items.find(i => i.id === 'demo-0')?.targetId, 'work')

  // Delete second main star now succeeds
  const afterDeleteStar = await mock.deleteTarget(newStar.id, null)
  assert.ok(!afterDeleteStar.targets.some(t => t.id === newStar.id))

  mock.resetMockWorkspace()
})

test('M2 mock: pin/unpin items & targets, pick external items, and missing external item cleanup', async () => {
  mock.resetMockWorkspace()
  const initial = await mock.getWorkspace()

  // Missing external item exists and cannot be launched
  const missingItem = initial.items.find(i => i.missing === true)
  assert.ok(missingItem)
  assert.equal(missingItem.source, 'external')
  await assert.rejects(
    () => mock.launchItem(missingItem.id),
    err => err.code === 'ITEM_NOT_FOUND',
  )

  // Remove missing external item succeeds
  const afterRemove = await mock.removeExternalItem(missingItem.id)
  assert.ok(!afterRemove.items.some(i => i.id === missingItem.id))

  // Non-external item cannot be removed via removeExternalItem
  await assert.rejects(
    () => mock.removeExternalItem('demo-0'),
    err => err.code === 'INVALID_ARGUMENT',
  )

  // Pick external item onto 'tools'
  const afterPick = await mock.pickExternalItems('tools')
  const picked = afterPick.items.find(i => i.id.startsWith('demo-ext-picked-'))
  assert.ok(picked)
  assert.equal(picked.source, 'external')
  assert.equal(picked.targetId, 'tools')

  // Pin & unpin target and item
  const afterPinTarget = await mock.setPinned('target', 'tools', true)
  assert.equal(afterPinTarget.targets.find(t => t.id === 'tools')?.pinned, true)

  const afterPinItem = await mock.setPinned('item', picked.id, true)
  const pinnedItem = afterPinItem.items.find(i => i.id === picked.id)
  assert.equal(pinnedItem?.pinned, true)
  assert.equal(typeof pinnedItem?.pinOrder, 'number')

  const afterUnpinItem = await mock.setPinned('item', picked.id, false)
  assert.equal(afterUnpinItem.items.find(i => i.id === picked.id)?.pinned, false)

  mock.resetMockWorkspace()
})
