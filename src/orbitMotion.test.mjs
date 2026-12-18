import assert from 'node:assert/strict'
import test from 'node:test'
import { syncOrbitAnimations } from './orbitMotion.ts'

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
