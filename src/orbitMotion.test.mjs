import assert from 'node:assert/strict'
import test from 'node:test'
import { bindOrbitPauseLifecycle, syncOrbitAnimations } from './orbitMotion.ts'

function createFakeAnim(planetId, animationName = 'orbit', initialRate = 1) {
  return {
    planetId,
    animationName,
    playbackRate: initialRate,
    playState: initialRate === 0 ? 'paused' : 'running',
    pauseCalls: 0,
    playCalls: 0,
    pause() {
      this.playState = 'paused'
      this.pauseCalls++
    },
    play() {
      this.playState = 'running'
      this.playCalls++
    },
  }
}

test('globalStop immediately pauses all orbit animations with zero rAF scheduled', () => {
  const work = createFakeAnim('work')
  const tools = createFakeAnim('tools')
  const scaleTransition = createFakeAnim('work', 'scale-hover')
  let rafCalls = 0

  syncOrbitAnimations([work, tools, scaleTransition], {
    globalStop: true,
    dragging: false,
    pausedIds: new Set(),
    requestFrame: () => ++rafCalls,
    cancelFrame: () => {},
  })

  assert.equal(work.playbackRate, 0)
  assert.equal(work.playState, 'paused')
  assert.equal(tools.playbackRate, 0)
  assert.equal(tools.playState, 'paused')
  assert.equal(rafCalls, 0)
  // Non-orbit animation is never touched
  assert.equal(scaleTransition.playbackRate, 1)
  assert.equal(scaleTransition.playState, 'running')
})

test('dragging immediately pauses all orbit animations for stable drop targets', () => {
  const work = createFakeAnim('work')
  const files = createFakeAnim('files')
  let rafCalls = 0

  syncOrbitAnimations([work, files], {
    globalStop: false,
    dragging: true,
    pausedIds: new Set(),
    requestFrame: () => ++rafCalls,
    cancelFrame: () => {},
  })

  assert.equal(work.playbackRate, 0)
  assert.equal(work.playState, 'paused')
  assert.equal(files.playbackRate, 0)
  assert.equal(files.playState, 'paused')
  assert.equal(rafCalls, 0)
})

test('hovering a single satellite smoothly decelerates only that satellite and pauses at 0', () => {
  const work = createFakeAnim('work', 'orbit', 1)
  const tools = createFakeAnim('tools', 'orbit', 1)
  let clock = 0
  const queue = []

  syncOrbitAnimations([work, tools], {
    globalStop: false,
    dragging: false,
    pausedIds: new Set(['work']),
    durationMs: 200,
    now: () => clock,
    requestFrame: cb => {
      queue.push(cb)
      return queue.length
    },
    cancelFrame: () => {},
  })

  // At t=0, work starts decelerating from 1, tools remains 1
  assert.equal(work.playbackRate, 1)
  assert.equal(tools.playbackRate, 1)
  assert.equal(queue.length, 1)

  // At t=100ms (midway), work is between 0 and 1, still running; tools untouched
  clock = 100
  queue.shift()()
  assert.ok(work.playbackRate > 0 && work.playbackRate < 1, `Expected midway rate, got ${work.playbackRate}`)
  assert.equal(work.playState, 'running')
  assert.equal(tools.playbackRate, 1)

  // At t=200ms (complete), work reaches 0 and pauses; tools stays running at 1
  clock = 200
  queue.shift()()
  assert.equal(work.playbackRate, 0)
  assert.equal(work.playState, 'paused')
  assert.equal(tools.playbackRate, 1)
  assert.equal(tools.playState, 'running')
  assert.equal(queue.length, 0)
})

test('leaving hover resumes a paused satellite and smoothly accelerates back to 1', () => {
  const work = createFakeAnim('work', 'orbit', 0)
  work.playState = 'paused'
  let clock = 0
  const queue = []

  syncOrbitAnimations([work], {
    globalStop: false,
    dragging: false,
    pausedIds: new Set(),
    durationMs: 200,
    now: () => clock,
    requestFrame: cb => {
      queue.push(cb)
      return queue.length
    },
    cancelFrame: () => {},
  })

  assert.equal(work.playState, 'running')
  assert.equal(work.playCalls, 1)

  clock = 100
  queue.shift()()
  assert.ok(work.playbackRate > 0 && work.playbackRate < 1)

  clock = 200
  queue.shift()()
  assert.equal(work.playbackRate, 1)
  assert.equal(work.playState, 'running')
  assert.equal(queue.length, 0)
})

function createMockEventTarget() {
  const listeners = new Map()
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
    emit(type) {
      for (const fn of listeners.get(type) ?? []) fn()
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0
    },
  }
}

test('REG-M1-02: window blur/focus and visibilitychange invoke pause() and resume cleanly', () => {
  const docTarget = createMockEventTarget()
  const doc = {
    hidden: false,
    focused: true,
    hasFocus() {
      return this.focused
    },
    addEventListener: docTarget.addEventListener.bind(docTarget),
    removeEventListener: docTarget.removeEventListener.bind(docTarget),
  }
  const win = createMockEventTarget()
  const reducedTarget = createMockEventTarget()
  const reducedMedia = {
    matches: false,
    addEventListener: reducedTarget.addEventListener.bind(reducedTarget),
    removeEventListener: reducedTarget.removeEventListener.bind(reducedTarget),
  }

  const work = createFakeAnim('work', 'orbit', 1)
  const tools = createFakeAnim('tools', 'orbit', 1)
  let clock = 0
  let nextId = 1
  const pending = new Map()

  const dispose = bindOrbitPauseLifecycle({
    doc,
    win,
    reducedMedia,
    getAnimations: () => [work, tools],
    visible: true,
    dragging: false,
    pausedIds: new Set(),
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

  // Initially active and running
  assert.equal(work.playState, 'running')
  assert.equal(tools.playState, 'running')
  assert.equal(work.pauseCalls, 0)

  // Window loses focus (blur) -> immediately calls pause() with zero rAF
  doc.focused = false
  win.emit('blur')
  assert.equal(work.playbackRate, 0)
  assert.equal(work.playState, 'paused')
  assert.equal(work.pauseCalls, 1)
  assert.equal(tools.playbackRate, 0)
  assert.equal(tools.playState, 'paused')
  assert.equal(tools.pauseCalls, 1)
  assert.equal(pending.size, 0)

  // Document also becomes hidden; regaining focus while hidden MUST stay paused
  doc.hidden = true
  docTarget.emit('visibilitychange')
  doc.focused = true
  win.emit('focus')
  assert.equal(work.playState, 'paused')
  assert.equal(tools.playState, 'paused')
  assert.equal(pending.size, 0)

  // Document becomes visible again -> play() called and smooth ramp restores rate to 1
  clock = 100
  doc.hidden = false
  docTarget.emit('visibilitychange')
  assert.equal(work.playState, 'running')
  assert.equal(work.playCalls, 1)
  assert.equal(tools.playState, 'running')
  assert.equal(tools.playCalls, 1)
  assert.equal(pending.size, 1)

  clock = 300
  const [id, cb] = pending.entries().next().value
  pending.delete(id)
  cb()
  assert.equal(work.playbackRate, 1)
  assert.equal(tools.playbackRate, 1)
  assert.equal(pending.size, 0)

  // pagehide pauses immediately; pageshow resumes
  win.emit('pagehide')
  assert.equal(work.playState, 'paused')
  assert.equal(work.playbackRate, 0)
  assert.equal(tools.playState, 'paused')

  clock = 400
  win.emit('pageshow')
  assert.equal(work.playState, 'running')
  assert.equal(pending.size, 1)

  // Reduced-motion media query turning on cancels ramp and pauses immediately
  reducedMedia.matches = true
  reducedTarget.emit('change')
  assert.equal(pending.size, 0)
  assert.equal(work.playState, 'paused')
  assert.equal(work.playbackRate, 0)

  // Cleanup removes all registered listeners
  dispose()
  assert.equal(docTarget.listenerCount('visibilitychange'), 0)
  assert.equal(win.listenerCount('blur'), 0)
  assert.equal(win.listenerCount('focus'), 0)
  assert.equal(win.listenerCount('pagehide'), 0)
  assert.equal(win.listenerCount('pageshow'), 0)
  assert.equal(reducedTarget.listenerCount('change'), 0)
})

test('REG-M1-02: mounts paused when window is initially unfocused and resumes on focus', () => {
  const docTarget = createMockEventTarget()
  const doc = {
    hidden: false,
    hasFocus: () => false,
    addEventListener: docTarget.addEventListener.bind(docTarget),
    removeEventListener: docTarget.removeEventListener.bind(docTarget),
  }
  const win = createMockEventTarget()
  const reducedMedia = Object.assign(createMockEventTarget(), { matches: false })
  const work = createFakeAnim('work', 'orbit', 1)

  const dispose = bindOrbitPauseLifecycle({
    doc,
    win,
    reducedMedia,
    getAnimations: () => [work],
    visible: true,
    dragging: false,
    pausedIds: new Set(),
    durationMs: 0,
    requestFrame: () => 0,
    cancelFrame: () => {},
  })

  assert.equal(work.playState, 'paused')
  assert.equal(work.playbackRate, 0)
  assert.equal(work.pauseCalls, 1)

  win.emit('focus')
  assert.equal(work.playState, 'running')
  assert.equal(work.playbackRate, 1)
  assert.equal(work.playCalls, 1)

  dispose()
})
