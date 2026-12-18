export type OrbitAnimationLike = {
  animationName?: string
  playbackRate: number
  playState?: string
  pause: () => void
  play: () => void
  planetId?: string | null
}

export type MotionOptions = {
  globalStop: boolean
  dragging: boolean
  pausedIds: ReadonlySet<string>
  durationMs?: number
  now?: () => number
  requestFrame?: (cb: () => void) => number
  cancelFrame?: (id: number) => void
}

/**
 * Synchronizes CSS orbit animations for a multi-orbit solar system:
 * - Global stop (hidden / minimized / reduced-motion) or dragging: immediately
 *   sets playbackRate = 0 and pauses all orbit animations (CPU -> ~0%).
 * - Hover / keyboard focus on a single satellite: smoothly decelerates ONLY that
 *   satellite over durationMs (default 220ms) and pauses it once stopped, while
 *   other satellites continue orbiting smoothly.
 * - Leaving hover / focus: resumes the satellite and smoothly accelerates back to 1.
 * - Never touches non-'orbit' animations (such as hover scale transitions).
 */
export function syncOrbitAnimations(
  animations: readonly OrbitAnimationLike[],
  options: MotionOptions,
): () => void {
  const orbitAnims = animations.filter(a => a.animationName === 'orbit')
  if (orbitAnims.length === 0) return () => {}

  const durationMs = options.durationMs ?? 220
  const now = options.now ?? (() => performance.now())
  const requestFrame = options.requestFrame ?? (cb => requestAnimationFrame(cb))
  const cancelFrame = options.cancelFrame ?? (id => cancelAnimationFrame(id))

  if (options.globalStop || options.dragging) {
    for (const anim of orbitAnims) {
      anim.playbackRate = 0
      anim.pause()
    }
    return () => {}
  }

  const transitions = orbitAnims.map(anim => {
    const target = anim.planetId && options.pausedIds.has(anim.planetId) ? 0 : 1
    const startRate = anim.playState === 'paused' ? 0 : anim.playbackRate
    if (target > 0 && anim.playState === 'paused') {
      anim.playbackRate = startRate
      anim.play()
    }
    return { anim, startRate, target }
  })

  const needsRamp = transitions.some(t => Math.abs(t.target - t.startRate) > 0.001)
  if (!needsRamp) {
    for (const { anim, target } of transitions) {
      anim.playbackRate = target
      if (target === 0) anim.pause()
      else if (anim.playState === 'paused') anim.play()
    }
    return () => {}
  }

  const startTime = now()
  let frameId = 0
  let cancelled = false

  function tick() {
    if (cancelled) return
    const elapsed = Math.max(0, now() - startTime)
    const rawProgress = durationMs > 0 ? Math.min(1, elapsed / durationMs) : 1
    // Smooth ease-out curve for natural orbital braking/resumption
    const eased = 1 - Math.pow(1 - rawProgress, 2)

    for (const { anim, startRate, target } of transitions) {
      const rate = startRate + (target - startRate) * eased
      anim.playbackRate = rawProgress >= 1 ? target : rate
      if (rawProgress >= 1 && target === 0) {
        anim.pause()
      }
    }

    if (rawProgress < 1) {
      frameId = requestFrame(tick)
    }
  }

  tick()

  return () => {
    cancelled = true
    if (frameId) cancelFrame(frameId)
  }
}
