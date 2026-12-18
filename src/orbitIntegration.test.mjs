import assert from 'node:assert/strict'
import test from 'node:test'
import { deriveSolarSystem } from './orbitLayout.ts'
import { syncOrbitAnimations } from './orbitMotion.ts'
import { createSession } from './session.ts'
import * as mock from './mock.ts'

function createFakeAnim(planetId, animationName = 'orbit', initialRate = 1) {
  return {
    planetId,
    animationName,
    playbackRate: initialRate,
    playState: initialRate === 0 ? 'paused' : 'running',
    pause() {
      this.playState = 'paused'
    },
    play() {
      this.playState = 'running'
    },
  }
}

function countByTarget(items) {
  const counts = new Map()
  for (const { targetId } of items) {
    counts.set(targetId, (counts.get(targetId) ?? 0) + 1)
  }
  return counts
}

test('no orbit jumping when target list is reordered, renamed, added to, or pruned', () => {
  const initial = [
    { id: 'main', name: '主星球' },
    { id: 'work', name: '办公' },
    { id: 'tools', name: '工具' },
    { id: 'media', name: '影音' },
    { id: 'files', name: '文件' },
  ]
  const baseline = new Map(deriveSolarSystem(initial).map(body => [body.id, body]))

  const mutated = [
    { id: 'custom-top', name: '临时项目' },
    { id: 'files', name: '归档文件（已改名）' },
    { id: 'work', name: '核心办公' },
    { id: 'main', name: '主恒星' },
    { id: 'custom-bottom', name: '灵感库' },
  ]

  for (const body of deriveSolarSystem(mutated)) {
    if (baseline.has(body.id)) {
      assert.deepEqual(body, baseline.get(body.id))
    }
  }
})

test('drag-and-drop pauses orbits, assigns items via session queue, and resumes cleanly', async () => {
  const anims = ['work', 'tools', 'media', 'files'].map(id => createFakeAnim(id))
  const snapshots = []
  const errors = []

  const session = createSession(
    mock,
    mock.getWorkspace,
    data => snapshots.push(data),
    () => {},
    err => errors.push(err),
  )

  await session.start()
  const initial = snapshots.at(-1)
  assert.ok(initial)
  const initialInbox = countByTarget(initial.items).get(null) ?? 0
  assert.equal(initialInbox, 9)

  // 1. Drag starts -> all orbiting planets freeze immediately with zero rAF
  let rafCount = 0
  syncOrbitAnimations(anims, {
    globalStop: false,
    dragging: true,
    pausedIds: new Set(),
    requestFrame: () => ++rafCount,
    cancelFrame: () => {},
  })
  assert.equal(rafCount, 0)
  for (const anim of anims) {
    assert.equal(anim.playbackRate, 0)
    assert.equal(anim.playState, 'paused')
  }

  // 2. Drop first item onto main star, second item onto work satellite (9 -> 8 -> 7)
  await session.update(() => mock.assignItem('demo-0', 'main'))
  let counts = countByTarget(snapshots.at(-1).items)
  assert.equal(counts.get(null), 8)
  assert.equal(counts.get('main'), 1)

  await session.update(() => mock.assignItem('demo-1', 'work'))
  counts = countByTarget(snapshots.at(-1).items)
  assert.equal(counts.get(null), 7)
  assert.equal(counts.get('work'), 1)

  // 3. Invalid drop target rejects without corrupting last snapshot
  await session.update(() => mock.assignItem('demo-2', 'non-existent-planet'))
  assert.equal(errors.length, 1)
  assert.equal(countByTarget(snapshots.at(-1).items).get(null), 7)

  // 4. Reassign back to inbox (null) restores count cleanly
  await session.update(() => mock.assignItem('demo-0', null))
  await session.update(() => mock.assignItem('demo-1', null))
  assert.equal(countByTarget(snapshots.at(-1).items).get(null), 9)

  // 5. Drag ends -> planets smoothly resume from 0 to 1
  let clock = 0
  const frames = []
  syncOrbitAnimations(anims, {
    globalStop: false,
    dragging: false,
    pausedIds: new Set(),
    durationMs: 200,
    now: () => clock,
    requestFrame: cb => {
      frames.push(cb)
      return frames.length
    },
    cancelFrame: () => {},
  })
  clock = 200
  frames.shift()()
  for (const anim of anims) {
    assert.equal(anim.playbackRate, 1)
    assert.equal(anim.playState, 'running')
  }

  session.stop()
})

test('window visibility stop interrupts hover ramp cleanly and preserves hovered planet pause on restore', async () => {
  let emitVisibility = () => {}
  const visibilityEvents = {
    onDesktopChanged: async () => () => {},
    onWindowVisibilityChanged: async cb => {
      emitVisibility = cb
      return () => {
        emitVisibility = () => {}
      }
    },
  }

  const work = createFakeAnim('work', 'orbit', 1)
  const tools = createFakeAnim('tools', 'orbit', 1)
  let visible = true
  let hoveredId = 'work'
  let clock = 0
  let nextId = 1
  const pending = new Map()
  let cancelRamp = () => {}

  function sync() {
    cancelRamp()
    cancelRamp = syncOrbitAnimations([work, tools], {
      globalStop: !visible,
      dragging: false,
      pausedIds: hoveredId ? new Set([hoveredId]) : new Set(),
      durationMs: 200,
      now: () => clock,
      requestFrame: cb => {
        const id = nextId++
        pending.set(id, cb)
        return id
      },
      cancelFrame: id => {
        pending.delete(id)
      },
    })
  }

  const session = createSession(
    visibilityEvents,
    mock.getWorkspace,
    () => {},
    nextVisible => {
      visible = nextVisible
      sync()
    },
    err => {
      throw err
    },
  )

  await session.start()

  // Hovering 'work' starts smooth deceleration; advance halfway
  sync()
  assert.equal(pending.size, 1)
  clock = 100
  const [midId, midCb] = pending.entries().next().value
  pending.delete(midId)
  midCb()
  assert.ok(work.playbackRate > 0 && work.playbackRate < 1)
  assert.equal(tools.playbackRate, 1)
  assert.equal(pending.size, 1)

  // Window hides mid-ramp -> pending rAF cancelled, all animations immediately paused at 0
  emitVisibility(false)
  assert.equal(pending.size, 0)
  assert.equal(work.playbackRate, 0)
  assert.equal(work.playState, 'paused')
  assert.equal(tools.playbackRate, 0)
  assert.equal(tools.playState, 'paused')

  // Window becomes visible again while 'work' is still hovered -> 'tools' resumes, 'work' stays paused
  clock = 300
  emitVisibility(true)
  assert.equal(work.playbackRate, 0)
  assert.equal(work.playState, 'paused')
  assert.equal(tools.playState, 'running')

  clock = 500
  const [endId, endCb] = pending.entries().next().value
  pending.delete(endId)
  endCb()
  assert.equal(tools.playbackRate, 1)
  assert.equal(work.playbackRate, 0)
  assert.equal(work.playState, 'paused')

  // Unhovering 'work' resumes it smoothly
  hoveredId = null
  clock = 600
  sync()
  clock = 800
  const [resId, resCb] = pending.entries().next().value
  pending.delete(resId)
  resCb()
  assert.equal(work.playbackRate, 1)
  assert.equal(work.playState, 'running')

  cancelRamp()
  session.stop()
})
