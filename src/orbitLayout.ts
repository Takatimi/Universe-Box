export type PlanetArchetype = 'terran' | 'ice' | 'gas' | 'dusk' | 'desert' | 'ringed'

export type PlanetPalette = {
  lit: string
  mid: string
  deep: string
  shadow: string
  rim: string
  glow: string
  bandA: string
  bandB: string
  accent: string
  ringInner: string
  ringOuter: string
}

export type SatelliteOrbit = {
  id: string
  isStar: false
  /** Orbit radius as a percentage of the .system diameter (cqw), in [23.5, 46.5]. */
  radiusCqw: number
  /** Full revolution period in seconds (Kepler-scaled: inner faster, outer slower). */
  periodSec: number
  /** Deterministic starting angle in degrees [0, 360). */
  phaseDeg: number
  /** Subtle size multiplier around base satellite diameter [0.88, 1.12]. */
  sizeScale: number
  /** Deterministic visual archetype. */
  archetype: PlanetArchetype
  /** Color tokens for the archetype. */
  palette: PlanetPalette
  /** Whether this planet renders a tilted 3D planetary ring. */
  hasRing: boolean
  /** Ring tilt angle in degrees [-22, 22]. */
  ringTiltDeg: number
  /** Surface texture rotation in degrees [-28, 28]. */
  surfaceTiltDeg: number
  /** Deterministic 32-bit seed for procedural surface details. */
  seed: number
}

export type StarBody = {
  id: string
  isStar: true
  radiusCqw: 0
  periodSec: 0
  phaseDeg: 0
  sizeScale: 1
  seed: number
}

export type CelestialBody = StarBody | SatelliteOrbit

export const MIN_ORBIT_RADIUS_CQW = 24
export const MAX_ORBIT_RADIUS_CQW = 46.5
export const MIN_ORBIT_PERIOD_SEC = 44
export const MAX_ORBIT_PERIOD_SEC = 118

const HASH_SALT = 'universe-box:orbit:s520:'

const ARCHETYPES: readonly PlanetArchetype[] = [
  'terran',
  'ice',
  'gas',
  'dusk',
  'desert',
  'ringed',
]

export const PLANET_PALETTES: Record<PlanetArchetype, PlanetPalette> = {
  terran: {
    lit: '#9cecff',
    mid: '#2382bd',
    deep: '#0c3568',
    shadow: '#030b1c',
    rim: '#79ebff',
    glow: 'rgba(62, 198, 255, 0.34)',
    bandA: 'rgba(210, 248, 255, 0.34)',
    bandB: 'rgba(56, 178, 196, 0.38)',
    accent: 'rgba(130, 232, 214, 0.28)',
    ringInner: 'rgba(148, 234, 255, 0.34)',
    ringOuter: 'rgba(92, 186, 240, 0.16)',
  },
  ice: {
    lit: '#eafcff',
    mid: '#7ac7e8',
    deep: '#245282',
    shadow: '#051024',
    rim: '#c8f8ff',
    glow: 'rgba(154, 234, 255, 0.34)',
    bandA: 'rgba(240, 253, 255, 0.42)',
    bandB: 'rgba(126, 206, 238, 0.34)',
    accent: 'rgba(196, 244, 255, 0.3)',
    ringInner: 'rgba(214, 248, 255, 0.44)',
    ringOuter: 'rgba(124, 206, 242, 0.18)',
  },
  gas: {
    lit: '#c2e4ff',
    mid: '#4d7db8',
    deep: '#1d3263',
    shadow: '#060c1d',
    rim: '#8ec8ff',
    glow: 'rgba(94, 162, 246, 0.32)',
    bandA: 'rgba(206, 232, 255, 0.34)',
    bandB: 'rgba(84, 134, 202, 0.42)',
    accent: 'rgba(164, 196, 248, 0.28)',
    ringInner: 'rgba(176, 216, 255, 0.38)',
    ringOuter: 'rgba(104, 152, 224, 0.18)',
  },
  dusk: {
    lit: '#c4b8ff',
    mid: '#5a5ca8',
    deep: '#1f2152',
    shadow: '#07081a',
    rim: '#95b2ff',
    glow: 'rgba(128, 136, 255, 0.32)',
    bandA: 'rgba(212, 202, 255, 0.28)',
    bandB: 'rgba(104, 98, 194, 0.38)',
    accent: 'rgba(130, 196, 255, 0.26)',
    ringInner: 'rgba(176, 174, 255, 0.38)',
    ringOuter: 'rgba(116, 158, 242, 0.18)',
  },
  desert: {
    lit: '#f2d9b6',
    mid: '#a87856',
    deep: '#472c27',
    shadow: '#110a0d',
    rim: '#e6c59c',
    glow: 'rgba(218, 168, 118, 0.28)',
    bandA: 'rgba(248, 224, 190, 0.3)',
    bandB: 'rgba(162, 108, 76, 0.4)',
    accent: 'rgba(226, 186, 138, 0.25)',
    ringInner: 'rgba(232, 204, 168, 0.36)',
    ringOuter: 'rgba(168, 134, 108, 0.16)',
  },
  ringed: {
    lit: '#b7f5f2',
    mid: '#2c8fa3',
    deep: '#113c57',
    shadow: '#04101d',
    rim: '#8bf4f0',
    glow: 'rgba(84, 224, 228, 0.34)',
    bandA: 'rgba(212, 250, 248, 0.34)',
    bandB: 'rgba(54, 158, 178, 0.4)',
    accent: 'rgba(148, 240, 234, 0.26)',
    ringInner: 'rgba(168, 246, 244, 0.46)',
    ringOuter: 'rgba(96, 204, 224, 0.2)',
  },
}

/**
 * Deterministic 32-bit FNV-1a hash with finalizer avalanche.
 */
export function hashId(input: string): number {
  let h = 0x811c9dc5
  const salted = HASH_SALT + input
  for (let i = 0; i < salted.length; i++) {
    h ^= salted.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  // Murmur3 fmix32 avalanche for uniform bit distribution
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

/**
 * Deterministic PRNG (Mulberry32) producing floats in [0, 1).
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/**
 * Pure, ID-only derivation of a celestial body's orbit and visual parameters.
 * Guarantees that adding, removing, or reordering any other target NEVER alters
 * an existing body's orbit radius, period, initial phase, or appearance.
 */
export function deriveCelestialBody(id: string): CelestialBody {
  const seed = hashId(id)
  if (id === 'main') {
    return {
      id,
      isStar: true,
      radiusCqw: 0,
      periodSec: 0,
      phaseDeg: 0,
      sizeScale: 1,
      seed,
    }
  }

  const next = createSeededRng(seed)

  // Radius: deterministic value in [MIN_ORBIT_RADIUS_CQW, MAX_ORBIT_RADIUS_CQW]
  const radiusNorm = next()
  const radiusCqw = round(
    MIN_ORBIT_RADIUS_CQW + radiusNorm * (MAX_ORBIT_RADIUS_CQW - MIN_ORBIT_RADIUS_CQW),
    2,
  )

  // Period: Kepler-like scaling (r^1.5) with subtle deterministic jitter (±5%)
  const keplerNorm = Math.pow(radiusNorm, 1.35)
  const jitter = 0.95 + next() * 0.1
  const rawPeriod =
    (MIN_ORBIT_PERIOD_SEC + keplerNorm * (MAX_ORBIT_PERIOD_SEC - MIN_ORBIT_PERIOD_SEC)) * jitter
  const periodSec = round(
    Math.min(MAX_ORBIT_PERIOD_SEC * 1.05, Math.max(MIN_ORBIT_PERIOD_SEC * 0.95, rawPeriod)),
    2,
  )

  // Initial phase in [0, 360)
  const phaseDeg = round(next() * 360, 2)

  // Subtle size variation [0.88, 1.12]
  const sizeScale = round(0.88 + next() * 0.24, 3)

  // Visual archetype
  const archetypeIndex = Math.floor(next() * ARCHETYPES.length)
  const archetype = ARCHETYPES[archetypeIndex]
  const palette = PLANET_PALETTES[archetype]

  // Ring probability: guaranteed for 'ringed', ~30% for other planets
  const ringRoll = next()
  const hasRing = archetype === 'ringed' || ringRoll < 0.3

  // Ring tilt: avoid flat 0deg so the 3D ellipse reads clearly; pick [-22, -9] or [9, 22]
  const tiltSign = next() < 0.5 ? -1 : 1
  const ringTiltDeg = round(tiltSign * (10 + next() * 12), 1)

  // Surface rotation tilt [-26, 26]
  const surfaceTiltDeg = round((next() * 2 - 1) * 26, 1)

  return {
    id,
    isStar: false,
    radiusCqw,
    periodSec,
    phaseDeg,
    sizeScale,
    archetype,
    palette,
    hasRing,
    ringTiltDeg,
    surfaceTiltDeg,
    seed,
  }
}

/**
 * Convenience helper to derive all bodies for a list of targets.
 * Each body depends strictly on its own target.id.
 */
export function deriveSolarSystem(targets: readonly { id: string }[]): CelestialBody[] {
  return targets.map(target => deriveCelestialBody(target.id))
}
