export type DeepStar = {
  x: number
  y: number
  z: number
  size: number
  alpha: number
  phase: number
  color: string
}

export type RingParticle = {
  theta: number
  radius: number
  yOffset: number
  speed: number
  size: number
  color: string
  tiltX: number
  tiltZ: number
  cosZ: number
  sinZ: number
}

export type StarfieldSnapshot = {
  cw: number
  ch: number
  dpr: number
  pixelWidth: number
  pixelHeight: number
  deepStars: DeepStar[]
  ringParticles: RingParticle[]
}

export function createEmptyStarfield(): StarfieldSnapshot {
  return {
    cw: 0,
    ch: 0,
    dpr: 1,
    pixelWidth: 0,
    pixelHeight: 0,
    deepStars: [],
    ringParticles: [],
  }
}

export function createParticlesForSize(
  cw: number,
  ch: number,
  rng: () => number = Math.random,
): { deepStars: DeepStar[]; ringParticles: RingParticle[] } {
  const bgCount = Math.min(130, Math.max(40, Math.floor((cw * ch) / 7200)))
  const deepStars: DeepStar[] = Array.from({ length: bgCount }, () => ({
    x: rng() * cw,
    y: rng() * ch,
    z: rng() * 1.4 + 0.4,
    size: rng() * 1.5 + 0.35,
    alpha: rng() * 0.7 + 0.2,
    phase: rng() * Math.PI * 2,
    color: rng() > 0.4 ? '125, 211, 252' : '192, 132, 252',
  }))

  const palette = ['56, 189, 248', '168, 85, 247', '45, 212, 191', '245, 208, 138']
  const ringParticles: RingParticle[] = Array.from({ length: 280 }, (_, i) => {
    const band = i % 3
    const baseRadius = band === 0 ? 136 : band === 1 ? 172 : 208
    const tiltZ = band === 0 ? -0.32 : band === 1 ? -0.24 : -0.36
    return {
      theta: rng() * Math.PI * 2,
      radius: baseRadius + (rng() - 0.5) * 22,
      yOffset: (rng() - 0.5) * 8,
      speed: (0.0038 + rng() * 0.0045) * (band === 1 ? -1 : 1),
      size: rng() * 1.8 + 0.65,
      color: palette[i % palette.length],
      tiltX: band === 0 ? 0.34 : band === 1 ? 0.28 : 0.38,
      tiltZ,
      cosZ: Math.cos(tiltZ),
      sinZ: Math.sin(tiltZ),
    }
  })

  return { deepStars, ringParticles }
}

/**
 * Synchronizes canvas dimensions and particle buffers ONLY when container pixel
 * dimensions actually change. Hover/drag target switches never trigger a resize
 * or particle regeneration, eliminating BUG-M2-QA-03 canvas flicker.
 */
export const MAX_STARFIELD_DPR = 1.5

export function syncStarfieldViewport(
  current: StarfieldSnapshot,
  nextCw: number,
  nextCh: number,
  dpr: number,
  rng: () => number = Math.random,
): { snapshot: StarfieldSnapshot; resized: boolean } {
  if (nextCw <= 0 || nextCh <= 0) {
    return { snapshot: current, resized: false }
  }
  const safeDpr = Math.min(dpr || 1, MAX_STARFIELD_DPR)
  const pixelWidth = Math.floor(nextCw * safeDpr)
  const pixelHeight = Math.floor(nextCh * safeDpr)

  if (
    current.pixelWidth === pixelWidth &&
    current.pixelHeight === pixelHeight &&
    current.dpr === safeDpr &&
    current.deepStars.length > 0 &&
    current.ringParticles.length > 0
  ) {
    return { snapshot: current, resized: false }
  }

  // First initialization or genuine container resize
  if (current.deepStars.length > 0 && current.cw > 0 && current.ch > 0) {
    // Preserve existing particle continuity by proportionally remapping star coordinates
    const scaleX = nextCw / current.cw
    const scaleY = nextCh / current.ch
    for (const star of current.deepStars) {
      star.x = ((star.x * scaleX) % nextCw + nextCw) % nextCw
      star.y = ((star.y * scaleY) % nextCh + nextCh) % nextCh
    }
    return {
      resized: true,
      snapshot: {
        cw: nextCw,
        ch: nextCh,
        dpr: safeDpr,
        pixelWidth,
        pixelHeight,
        deepStars: current.deepStars,
        ringParticles: current.ringParticles,
      },
    }
  }

  const { deepStars, ringParticles } = createParticlesForSize(nextCw, nextCh, rng)
  return {
    resized: true,
    snapshot: {
      cw: nextCw,
      ch: nextCh,
      dpr: safeDpr,
      pixelWidth,
      pixelHeight,
      deepStars,
      ringParticles,
    },
  }
}
