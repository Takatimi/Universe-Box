export type MotionPhase = 'stopped' | 'active' | 'idle'

export const DEFAULT_ACTIVE_INTERVAL_MS = 1000 / 30 // 30 FPS when visible & interacting
export const DEFAULT_IDLE_INTERVAL_MS = 1000 / 8 // 8 FPS gentle drift when visible & idle
export const DEFAULT_IDLE_TIMEOUT_MS = 6000 // Enter visible-idle after 6s without input
export const MAX_FRAME_DELTA_MS = 150 // Clamp delta to prevent jumps on hiccups

/**
 * Converts elapsed wall-clock milliseconds into a 60fps-normalized step multiplier.
 * - First frame after start/resume (prevTimestamp === null) returns 0 so restoring
 *   from minimize/tray/pause/drag NEVER jumps satellites or particles.
 * - Normal frames clamp dt to MAX_FRAME_DELTA_MS so background hiccups never teleport.
 */
export function computeClampedStepScale(
  prevTimestamp: number | null,
  now: number,
  maxDeltaMs: number = MAX_FRAME_DELTA_MS,
): number {
  if (prevTimestamp === null) return 0
  const rawDt = now - prevTimestamp
  if (!Number.isFinite(rawDt) || rawDt <= 0) return 0
  const clamped = Math.min(rawDt, maxDeltaMs)
  return clamped / (1000 / 60)
}

export type MotionSchedulerOptions = {
  activeIntervalMs?: number
  idleIntervalMs?: number
  idleTimeoutMs?: number
  maxDeltaMs?: number
  now?: () => number
  requestFrame?: (cb: (ts: number) => void) => number
  cancelFrame?: (id: number) => void
  setTimer?: (cb: () => void, ms: number) => number
  clearTimer?: (id: number) => void
  onTick: (now: number, stepScale: number, phase: Exclude<MotionPhase, 'stopped'>) => void
  onPhaseChange?: (phase: MotionPhase) => void
}

export type MotionScheduler = {
  getPhase: () => MotionPhase
  setEnabled: (enabled: boolean) => void
  noteActivity: () => void
  dispose: () => void
}

/**
 * Adaptive frame scheduler with three strictly separated states:
 * - 'stopped': 0 rAF, 0 timers (used when minimized, hidden in tray, paused, dragging, or reduced-motion).
 * - 'active': smooth 30fps loop aligned to vsync via timer-paced rAF (half the wakeups of 60fps).
 * - 'idle': visible-idle 8fps gentle drift after idleTimeoutMs of zero user input; wakes immediately
 *   to 'active' on noteActivity().
 */
export function createMotionScheduler(options: MotionSchedulerOptions): MotionScheduler {
  const activeIntervalMs = options.activeIntervalMs ?? DEFAULT_ACTIVE_INTERVAL_MS
  const idleIntervalMs = options.idleIntervalMs ?? DEFAULT_IDLE_INTERVAL_MS
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS
  const maxDeltaMs = options.maxDeltaMs ?? MAX_FRAME_DELTA_MS
  const nowFn = options.now ?? (() => performance.now())
  const requestFrame = options.requestFrame ?? (cb => requestAnimationFrame(cb))
  const cancelFrame = options.cancelFrame ?? (id => cancelAnimationFrame(id))
  const setTimer = options.setTimer ?? ((cb, ms) => window.setTimeout(cb, ms))
  const clearTimer = options.clearTimer ?? (id => window.clearTimeout(id))

  let disposed = false
  let enabled = false
  let phase: MotionPhase = 'stopped'
  let rafId: number | null = null
  let frameTimerId: number | null = null
  let idleTimerId: number | null = null
  let lastFrameTs: number | null = null
  let lastActivityResetMs = -Infinity

  function setPhase(next: MotionPhase) {
    if (phase === next) return
    phase = next
    options.onPhaseChange?.(phase)
  }

  function clearFrameSchedule() {
    if (rafId !== null) {
      cancelFrame(rafId)
      rafId = null
    }
    if (frameTimerId !== null) {
      clearTimer(frameTimerId)
      frameTimerId = null
    }
  }

  function clearIdleTimer() {
    if (idleTimerId !== null) {
      clearTimer(idleTimerId)
      idleTimerId = null
    }
  }

  function armIdleTimer() {
    clearIdleTimer()
    if (!enabled || disposed) return
    idleTimerId = setTimer(() => {
      idleTimerId = null
      if (!enabled || disposed || phase !== 'active') return
      setPhase('idle')
    }, idleTimeoutMs)
  }

  function scheduleNextTick(immediate = false) {
    if (!enabled || disposed) return
    clearFrameSchedule()
    if (immediate) {
      rafId = requestFrame(onFrame)
      return
    }
    const targetInterval = phase === 'idle' ? idleIntervalMs : activeIntervalMs
    // Pace wakeups with setTimeout so main thread sleeps between frames instead of waking at 60Hz/144Hz.
    // Subtract ~4ms headroom so the subsequent rAF aligns cleanly with the target vsync slot.
    const waitMs = Math.max(0, Math.round(targetInterval - 4))
    if (waitMs <= 0) {
      rafId = requestFrame(onFrame)
    } else {
      frameTimerId = setTimer(() => {
        frameTimerId = null
        if (!enabled || disposed) return
        rafId = requestFrame(onFrame)
      }, waitMs)
    }
  }

  function onFrame(ts: number) {
    rafId = null
    if (!enabled || disposed || phase === 'stopped') return
    const currentTs = Number.isFinite(ts) ? ts : nowFn()
    const stepScale = computeClampedStepScale(lastFrameTs, currentTs, maxDeltaMs)
    lastFrameTs = currentTs
    options.onTick(currentTs, stepScale, phase)
    if (enabled && !disposed) {
      scheduleNextTick(false)
    }
  }

  function setEnabled(nextEnabled: boolean) {
    if (disposed) return
    if (nextEnabled === enabled) return
    enabled = nextEnabled
    if (!enabled) {
      clearFrameSchedule()
      clearIdleTimer()
      // Reset timestamp so resuming later never produces a delta jump
      lastFrameTs = null
      setPhase('stopped')
      return
    }
    lastFrameTs = null
    lastActivityResetMs = nowFn()
    setPhase('active')
    armIdleTimer()
    scheduleNextTick(true)
  }

  function noteActivity() {
    if (disposed || !enabled) return
    const t = nowFn()
    if (phase === 'idle') {
      lastActivityResetMs = t
      setPhase('active')
      armIdleTimer()
      // Immediately wake from slow idle timer to crisp active frame without waiting for idleIntervalMs
      scheduleNextTick(true)
      return
    }
    // Throttle timer re-arming during rapid mousemove storms (at most once per 500ms)
    if (t - lastActivityResetMs >= 500) {
      lastActivityResetMs = t
      armIdleTimer()
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    enabled = false
    clearFrameSchedule()
    clearIdleTimer()
    lastFrameTs = null
    phase = 'stopped'
  }

  return {
    getPhase: () => phase,
    setEnabled,
    noteActivity,
    dispose,
  }
}
