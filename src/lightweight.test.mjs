import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  DEFAULT_APPEARANCE,
  createSettingsController,
  resolveAppearance,
} from './appearance.ts'
import { isOrbitMotionActive } from './dragClassify.ts'
import {
  DEFAULT_ACTIVE_INTERVAL_MS,
  DEFAULT_IDLE_INTERVAL_MS,
  DEFAULT_IDLE_TIMEOUT_MS,
  MAX_FRAME_DELTA_MS,
  computeClampedStepScale,
  createMotionScheduler,
} from './motionScheduler.ts'
import { buildPinyinIndex, searchWorkspace } from './pinyinSearch.ts'
import { createSession } from './session.ts'
import {
  MAX_STARFIELD_DPR,
  createEmptyStarfield,
  syncStarfieldViewport,
} from './starfieldState.ts'
import { computeVirtualWindow } from './virtualList.ts'

test('motionScheduler: stops all rAF & timers when hidden/paused, throttles visible-idle, wakes on activity, and has zero jump or stacking across 4+ hide/restore rounds', () => {
  let clock = 1000
  let nextRaf = 1
  let nextTimer = 1
  const rafs = new Map()
  const timers = new Map()
  const phases = []
  const ticks = []

  const scheduler = createMotionScheduler({
    activeIntervalMs: DEFAULT_ACTIVE_INTERVAL_MS,
    idleIntervalMs: DEFAULT_IDLE_INTERVAL_MS,
    idleTimeoutMs: DEFAULT_IDLE_TIMEOUT_MS,
    now: () => clock,
    requestFrame: cb => {
      const id = nextRaf++
      rafs.set(id, cb)
      return id
    },
    cancelFrame: id => {
      rafs.delete(id)
    },
    setTimer: (cb, ms) => {
      const id = nextTimer++
      timers.set(id, { cb, due: clock + ms, ms })
      return id
    },
    clearTimer: id => {
      timers.delete(id)
    },
    onTick: (ts, stepScale, phase) => {
      ticks.push({ ts, stepScale, phase })
    },
    onPhaseChange: phase => {
      phases.push(phase)
    },
  })

  // Starts stopped with 0 pending rAF / timers
  assert.equal(scheduler.getPhase(), 'stopped')
  assert.equal(rafs.size, 0)
  assert.equal(timers.size, 0)

  // Activity while stopped (paused / hidden / reduced-motion) MUST NOT wake loop
  scheduler.noteActivity()
  assert.equal(scheduler.getPhase(), 'stopped')
  assert.equal(rafs.size, 0)
  assert.equal(timers.size, 0)

  // Enable -> active, schedules single immediate rAF + single idle countdown timer
  scheduler.setEnabled(true)
  scheduler.setEnabled(true) // idempotent: never stacks loops
  assert.equal(scheduler.getPhase(), 'active')
  assert.equal(rafs.size, 1)
  assert.equal(timers.size, 1)

  // First frame has stepScale === 0 (zero jump)
  const [firstId, firstCb] = rafs.entries().next().value
  rafs.delete(firstId)
  firstCb(clock)
  assert.equal(ticks.length, 1)
  assert.equal(ticks[0].stepScale, 0)
  assert.equal(ticks[0].phase, 'active')

  // Advance clock by 33ms and fire frame timer -> active tick with ~2x 60fps stepScale
  clock += 33
  for (const [id, t] of [...timers.entries()]) {
    if (t.due <= clock) {
      timers.delete(id)
      t.cb()
    }
  }
  assert.equal(rafs.size, 1)
  const [secondId, secondCb] = rafs.entries().next().value
  rafs.delete(secondId)
  secondCb(clock)
  assert.equal(ticks.length, 2)
  assert.ok(ticks[1].stepScale > 1.8 && ticks[1].stepScale < 2.2)

  // Advance past idleTimeoutMs (6000ms) -> transitions to 'idle'
  clock += DEFAULT_IDLE_TIMEOUT_MS
  for (const [id, t] of [...timers.entries()]) {
    if (t.due <= clock) {
      timers.delete(id)
      t.cb()
    }
  }
  assert.equal(scheduler.getPhase(), 'idle')

  // Fire an idle rAF tick -> next frame timer uses idle interval (>=100ms), not active (~29ms)
  if (rafs.size > 0) {
    const [idleRafId, idleRafCb] = rafs.entries().next().value
    rafs.delete(idleRafId)
    idleRafCb(clock)
  }
  const idleFrameTimers = [...timers.values()]
  assert.equal(idleFrameTimers.length, 1)
  assert.ok(idleFrameTimers[0].ms >= 100, `expected idle frame timer >= 100ms, got ${idleFrameTimers[0].ms}`)

  // User interaction while visible-idle -> immediately wakes to 'active' with 1 immediate rAF
  clock += 20
  scheduler.noteActivity()
  assert.equal(scheduler.getPhase(), 'active')
  assert.equal(rafs.size, 1, 'interaction must wake immediately via a single rAF')

  // 4 consecutive hide/restore cycles: every hide leaves 0 rAF & 0 timers; every restore has 0-jump first frame & no stacking
  for (let round = 0; round < 4; round++) {
    scheduler.setEnabled(false)
    assert.equal(scheduler.getPhase(), 'stopped')
    assert.equal(rafs.size, 0, `round ${round}: hidden must cancel all rAFs`)
    assert.equal(timers.size, 0, `round ${round}: hidden must cancel all timers`)

    // Simulate long hidden period (30s)
    clock += 30_000
    scheduler.setEnabled(true)
    assert.equal(scheduler.getPhase(), 'active')
    assert.equal(rafs.size, 1, `round ${round}: restore must schedule exactly 1 rAF (no stacking)`)
    assert.equal(timers.size, 1, `round ${round}: restore must schedule exactly 1 idle timer`)

    const [resId, resCb] = rafs.entries().next().value
    rafs.delete(resId)
    resCb(clock)
    assert.equal(ticks.at(-1).stepScale, 0, `round ${round}: first resumed frame must have stepScale=0 (no jump)`)
  }

  scheduler.dispose()
  assert.equal(rafs.size, 0)
  assert.equal(timers.size, 0)

  // Clamping helper bounds large hiccups
  assert.equal(computeClampedStepScale(null, 5000), 0)
  assert.equal(computeClampedStepScale(1000, 999), 0)
  assert.equal(
    computeClampedStepScale(1000, 1000 + 5000, MAX_FRAME_DELTA_MS),
    MAX_FRAME_DELTA_MS / (1000 / 60),
  )
})

test('dual visibility gating: interleaved host/document hide-show sequences stop on either hidden and resume only when both visible, respecting pause and reduced-motion', () => {
  // Sequence 1: host hides while document stays visible (native Windows tray hide)
  assert.equal(
    isOrbitMotionActive({ userMotionEnabled: true, windowVisible: false, docVisible: true, draggingItemId: null }),
    false,
  )
  // Sequence 2: document hides while host stays visible
  assert.equal(
    isOrbitMotionActive({ userMotionEnabled: true, windowVisible: true, docVisible: false, draggingItemId: null }),
    false,
  )
  // Sequence 3: interleaved host hide -> doc hide -> host show (still stopped!) -> doc show (resumes!)
  let hostVis = true
  let docVis = true
  const check = (opts = {}) =>
    isOrbitMotionActive({
      userMotionEnabled: opts.userMotionEnabled ?? true,
      windowVisible: hostVis,
      docVisible: docVis,
      draggingItemId: null,
      reducedMotion: opts.reducedMotion ?? false,
    })

  hostVis = false
  assert.equal(check(), false)
  docVis = false
  assert.equal(check(), false)
  hostVis = true
  assert.equal(check(), false, 'host show while document still hidden must stay stopped')
  docVis = true
  assert.equal(check(), true, 'both visible resumes cleanly')

  // Sequence 4: reverse interleave doc hide -> host hide -> doc show (still stopped!) -> host show (resumes!)
  docVis = false
  assert.equal(check(), false)
  hostVis = false
  assert.equal(check(), false)
  docVis = true
  assert.equal(check(), false, 'document show while host still hidden must stay stopped')
  hostVis = true
  assert.equal(check(), true, 'both visible resumes cleanly')

  // Sequence 5: user manual pause & prefers-reduced-motion are NEVER overwritten by hide/restore
  assert.equal(check({ userMotionEnabled: false }), false)
  assert.equal(check({ reducedMotion: true }), false)
})

test('session: coalesces desktop-changed bursts without dropping non-foreground tray file updates and prevents duplicate subscriptions across 4+ hide/restore rounds', async () => {
  const desktopListeners = new Set()
  const visibilityListeners = new Set()
  let readCount = 0
  let releaseRead = null
  const visibilityChanges = []

  const events = {
    async onDesktopChanged(cb) {
      desktopListeners.add(cb)
      return () => desktopListeners.delete(cb)
    },
    async onWindowVisibilityChanged(cb) {
      visibilityListeners.add(cb)
      return () => visibilityListeners.delete(cb)
    },
  }

  const session = createSession(
    events,
    () =>
      new Promise(resolve => {
        readCount++
        if (releaseRead) {
          const prev = releaseRead
          releaseRead = () => {
            prev()
            resolve({ rev: readCount })
          }
        } else {
          resolve({ rev: readCount })
        }
      }),
    () => {},
    v => visibilityChanges.push(v),
    err => {
      throw err
    },
  )

  await session.start()
  assert.equal(readCount, 1)
  assert.equal(desktopListeners.size, 1)
  assert.equal(visibilityListeners.size, 1)

  // Burst of 5 synchronous desktop-changed events coalesces into 1 single read
  for (let i = 0; i < 5; i++) {
    for (const fn of desktopListeners) fn()
  }
  await new Promise(r => setTimeout(r, 20))
  assert.equal(readCount, 2, '5 rapid desktop-changed events must coalesce into 1 read')

  // 4 rounds of tray hide/restore with 1 file added per round (even while non-foreground)
  for (let r = 0; r < 4; r++) {
    for (const fn of visibilityListeners) fn(false)
    for (const fn of visibilityListeners) fn(false) // duplicate false deduplicated
    for (const fn of desktopListeners) fn() // 1 file added during tray hide
    await new Promise(r2 => setTimeout(r2, 10))
    for (const fn of visibilityListeners) fn(true)
  }
  assert.equal(readCount, 6, 'each tray round file addition must update cleanly (2 + 4 = 6)')
  assert.equal(desktopListeners.size, 1, 'no duplicate desktop-changed subscriptions')
  assert.equal(visibilityListeners.size, 1, 'no duplicate visibility subscriptions')
  assert.deepEqual(visibilityChanges, [false, true, false, true, false, true, false, true])

  // Restarting session cleans up prior listeners
  await session.start()
  assert.equal(desktopListeners.size, 1)
  assert.equal(visibilityListeners.size, 1)

  session.stop()
  assert.equal(desktopListeners.size, 0)
  assert.equal(visibilityListeners.size, 0)
})

test('appearance: deduplicates concurrent getSettings bridge calls and caches resolveAppearance', async () => {
  let getCalls = 0
  let resolveFetch
  const api = {
    getSettings: () => {
      getCalls++
      return new Promise(resolve => {
        resolveFetch = resolve
      })
    },
  }

  const ctrl = createSettingsController(api)
  const p1 = ctrl.load(true)
  const p2 = ctrl.load(true)
  const p3 = ctrl.load(true)
  assert.equal(getCalls, 1, 'concurrent load() calls must share one in-flight getSettings IPC')

  resolveFetch({
    appearance: { ...DEFAULT_APPEARANCE },
    autostart: { enabled: false, supported: true, conflict: false, error: null },
  })
  const results = await Promise.all([p1, p2, p3])
  assert.deepEqual(results, [true, true, true])

  const r1 = resolveAppearance(DEFAULT_APPEARANCE)
  const r2 = resolveAppearance({ ...DEFAULT_APPEARANCE })
  assert.strictEqual(r1, r2, 'resolveAppearance must cache identical theme+accent lookups')
})

test('starfieldState: caps high-DPI backing store at 1.5x and precomputes ring particle trig constants', () => {
  const highDpi = syncStarfieldViewport(createEmptyStarfield(), 1200, 800, 2)
  assert.equal(highDpi.resized, true)
  assert.equal(highDpi.snapshot.dpr, MAX_STARFIELD_DPR)
  assert.equal(highDpi.snapshot.pixelWidth, Math.floor(1200 * MAX_STARFIELD_DPR))
  assert.equal(highDpi.snapshot.pixelHeight, Math.floor(800 * MAX_STARFIELD_DPR))

  for (const p of highDpi.snapshot.ringParticles) {
    assert.ok(Math.abs(p.cosZ - Math.cos(p.tiltZ)) < 1e-12)
    assert.ok(Math.abs(p.sinZ - Math.sin(p.tiltZ)) < 1e-12)
  }
})

test('virtualList: keeps <=80 item lists unvirtualized (including QA 48-51 items) and windows 240-item lists & 3-column grids tightly', () => {
  for (const count of [9, 48, 51, 80]) {
    const res = computeVirtualWindow({
      totalCount: count,
      scrollTop: 0,
      viewportHeight: 500,
      rowHeight: 62,
      threshold: 80,
    })
    assert.equal(res.virtualized, false, `${count} items must stay unvirtualized`)
    assert.equal(res.startIndex, 0)
    assert.equal(res.endIndex, count)
    assert.equal(res.topSpacerPx, 0)
    assert.equal(res.bottomSpacerPx, 0)
  }

  const large = computeVirtualWindow({
    totalCount: 240,
    scrollTop: 620,
    viewportHeight: 500,
    rowHeight: 62,
    overscanRows: 4,
    threshold: 80,
  })
  assert.equal(large.virtualized, true)
  assert.ok(large.endIndex - large.startIndex <= 20, '240-item list should render <=20 visible+overscan rows')
  assert.ok(large.topSpacerPx > 0 && large.bottomSpacerPx > 0)

  const grid = computeVirtualWindow({
    totalCount: 150,
    scrollTop: 0,
    viewportHeight: 204,
    rowHeight: 62,
    columns: 3,
    overscanRows: 3,
    threshold: 80,
  })
  assert.equal(grid.virtualized, true)
  assert.equal(grid.startIndex, 0)
  assert.ok(grid.endIndex <= 24)
  assert.ok(grid.bottomSpacerPx > 0)
})

test('virtualList regression (81 & 240 items): gap-compensated spacers keep scrollHeight invariant at head/middle/tail and clamp shrunk scrollTop', () => {
  const itemHeight = 56.3333
  const rowGap = 8
  const rowStride = itemHeight + rowGap

  function simulateScrollHeight(totalCount, columns, win) {
    const renderedRows = Math.ceil((win.endIndex - win.startIndex) / columns)
    let height = renderedRows * itemHeight + Math.max(0, renderedRows - 1) * rowGap
    if (win.topSpacerPx > 0) height += win.topSpacerPx + rowGap
    if (win.bottomSpacerPx > 0) height += win.bottomSpacerPx + rowGap
    return height
  }

  for (const [totalCount, columns, viewportHeight, overscanRows] of [
    [81, 1, 570, 5],
    [240, 1, 570, 5],
    [81, 3, 204, 4],
    [240, 3, 204, 4],
  ]) {
    const totalRows = Math.ceil(totalCount / columns)
    const exactFullHeight = totalRows * itemHeight + (totalRows - 1) * rowGap
    const maxScroll = Math.max(0, exactFullHeight - viewportHeight)

    for (const ratio of [0, 0.25, 0.5, 0.75, 1]) {
      const targetScroll = maxScroll * ratio
      const win = computeVirtualWindow({
        totalCount,
        scrollTop: targetScroll,
        viewportHeight,
        rowHeight: rowStride,
        rowGap,
        columns,
        overscanRows,
        threshold: 80,
      })
      assert.equal(win.virtualized, true)
      assert.ok(win.endIndex > win.startIndex, `${totalCount}/${columns}@${ratio} must render visible rows`)

      const renderedHeight = simulateScrollHeight(totalCount, columns, win)
      assert.ok(
        Math.abs(renderedHeight - exactFullHeight) < 1e-6,
        `${totalCount}/${columns}@${ratio}: scrollHeight drift ${renderedHeight} vs ${exactFullHeight}`,
      )

      // Middle jump must mount the actual middle items (never jump to tail)
      if (ratio === 0.5) {
        const expectedMidItem = Math.floor((targetScroll / rowStride) * columns)
        assert.ok(
          win.startIndex <= expectedMidItem && expectedMidItem < win.endIndex,
          `${totalCount}/${columns}@0.5: expected item ${expectedMidItem} inside [${win.startIndex}, ${win.endIndex})`,
        )
      }
    }

    // Stale oversized scrollTop after list shrinks must clamp and keep tail rows mounted
    const shrunk = computeVirtualWindow({
      totalCount,
      scrollTop: exactFullHeight * 3,
      viewportHeight,
      rowHeight: rowStride,
      rowGap,
      columns,
      overscanRows,
      threshold: 80,
    })
    assert.equal(shrunk.endIndex, totalCount)
    assert.ok(shrunk.startIndex < totalCount, 'overshoot scrollTop must still render tail rows')
  }
})

test('virtualized scroll containers use fixed-height runway, disable overflow-anchor, and read live scrollTop inside rAF', () => {
  const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8')
  const staging = readFileSync(new URL('./StagingBay.tsx', import.meta.url), 'utf8')
  const drawer = readFileSync(new URL('./OrbitDrawer.tsx', import.meta.url), 'utf8')

  assert.match(css, /\.staging-list\s*\{[^}]*overflow-anchor:\s*none;/)
  assert.match(css, /\.drawer-grid\s*\{[^}]*overflow-anchor:\s*none;/)
  assert.match(css, /\.staging-virtual-runway\s*\{[^}]*overflow-anchor:\s*none;/)
  assert.match(css, /\.drawer-virtual-runway\s*\{[^}]*overflow-anchor:\s*none;/)

  assert.match(staging, /staging-virtual-runway/)
  assert.match(staging, /virtualWin\.totalHeightPx/)
  assert.match(staging, /virtualWin\.offsetY/)
  assert.match(staging, /const el = listRef\.current[\s\S]*if \(el\) setScrollTop\(el\.scrollTop\)/)
  assert.match(staging, /rowGap:\s*listMetrics\.rowGap/)
  assert.match(css, /\.staging-suggest-chip\s*\{[^}]*height:\s*22px;/)

  assert.match(drawer, /drawer-virtual-runway/)
  assert.match(drawer, /virtualWin\.totalHeightPx/)
  assert.match(drawer, /virtualWin\.offsetY/)
  assert.match(drawer, /const el = gridRef\.current[\s\S]*if \(el\) setScrollTop\(el\.scrollTop\)/)
  assert.match(drawer, /rowGap:\s*gridMetrics\.rowGap/)
})

test('pinyinSearch: caches repeated index builds while preserving exact search ranking', () => {
  const idx1 = buildPinyinIndex('项目文档_001.pdf', ['xmwd'])
  const idx2 = buildPinyinIndex('项目文档_001.pdf', ['xmwd'])
  assert.strictEqual(idx1, idx2)

  const ws = {
    schemaVersion: 2,
    targets: [{ id: 'main', name: '主星球', role: 'main', parentId: null }],
    items: [
      { id: '1', name: '项目文档_001.pdf', kind: 'file', source: 'user', iconUrl: null, targetId: null },
      { id: '2', name: '设计草稿.png', kind: 'file', source: 'user', iconUrl: null, targetId: 'main' },
    ],
  }
  const hits = searchWorkspace(ws, 'xmwd')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].kind, 'item')
  assert.equal(hits[0].item.id, '1')
})

test('CSS & component lightweighting contracts: pulseDot tied to motionActive, hidden stops all pseudo-elements/animations, GPU laserScan, lazy async icons', () => {
  const mainSrc = readFileSync(new URL('./main.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8')
  const staging = readFileSync(new URL('./StagingBay.tsx', import.meta.url), 'utf8')
  const drawer = readFileSync(new URL('./OrbitDrawer.tsx', import.meta.url), 'utf8')

  // resource-dot running class is strictly gated on motionActive (stops on native tray hide even if document.hidden === false)
  assert.match(mainSrc, /className=\{`resource-dot\$\{motionActive \? ' is-running' : ''\}`\}/)
  assert.match(mainSrc, /is-window-hidden/)

  // Paused, hidden, and idle modes stop resource-dot and decorative/pseudo-element animations
  assert.match(css, /\.motion-paused\s+\.resource-dot\.is-running/)
  assert.match(css, /\.is-window-hidden\s+\*::before,[\s\S]*\.is-window-hidden\s+\*::after[\s\S]*animation-play-state:\s*paused\s*!important/)
  assert.match(css, /\.motion-paused\s+\.resource-dot,[\s\S]*\.is-window-hidden\s+\.resource-dot[\s\S]*animation:\s*none\s*!important/)
  assert.match(css, /\.is-idle\s+\.plasma-swirl-a/)
  assert.match(css, /\.is-idle\s+\.resource-dot\.is-running/)

  // laserScan uses compositor-only translate3d instead of layout-triggering left
  assert.match(css, /@keyframes\s+laserScan[\s\S]*translate3d/)
  assert.doesNotMatch(css, /@keyframes\s+laserScan[\s\S]*left:\s*100%/)

  // satellite-orb does not transition transform (would fight compositor-driven orbit ticks)
  assert.match(css, /\.satellite-orb\s*\{[^}]*transition:\s*filter\s+0\.25s\s+ease;/)

  // Lazy async icon decoding in StagingBay & OrbitDrawer
  assert.match(staging, /loading="lazy"[\s\S]*decoding="async"/)
  assert.match(drawer, /loading="lazy"[\s\S]*decoding="async"/)
})
