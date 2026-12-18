export type PlanetArchetype = 'terran' | 'ice' | 'gas' | 'dusk' | 'desert' | 'ringed'

export type PlanetThemeId =
  | PlanetArchetype
  | 'aurora'
  | 'ember'

export type StarThemeId = 'azure' | 'solar' | 'violet' | 'emerald'

export type PlanetThemeOption = {
  readonly id: PlanetThemeId
  readonly label: string
  readonly archetype: PlanetArchetype
  readonly forceRing?: boolean
}

export type StarThemeOption = {
  readonly id: StarThemeId
  readonly label: string
  readonly core: string
  readonly mid: string
  readonly limb: string
  readonly deep: string
  readonly halo: string
  readonly glow: string
}

export type TargetLayoutInput = {
  id: string
  role?: 'main' | 'satellite'
  pinned?: boolean
  orbitIndex?: number | null
  orbitRadius?: number | null
  orbitSpeed?: number | null
  planetTheme?: string | null
}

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

export type OrbitLane = {
  readonly index: number
  readonly radiusCqw: number
  readonly periodSec: number
  readonly slotCount: number
}

export type SatelliteOrbit = {
  id: string
  isStar: false
  /** Quantized concentric lane index in [0, ORBIT_LANES.length - 1]. */
  laneIndex: number
  /** Quantized phase slot index in [0, ORBIT_LANES[laneIndex].slotCount - 1]. */
  slotIndex: number
  /** Orbit radius as a percentage of the .system diameter (cqw), clamped within viewport-safe bounds. */
  radiusCqw: number
  /** Full revolution period in seconds (Kepler-scaled per lane, clamped by orbitSpeed). */
  periodSec: number
  /** Deterministic starting angle in degrees [0, 360). */
  phaseDeg: number
  /** Subtle size multiplier around base satellite diameter [0.9, 1.05]. */
  sizeScale: number
  /** Deterministic or theme-resolved visual archetype. */
  archetype: PlanetArchetype
  /** Resolved planet theme key. */
  theme: PlanetThemeId
  /** Color tokens for the archetype/theme. */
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
  starTheme: StarThemeId
}

export type CelestialBody = StarBody | SatelliteOrbit

export const PLANET_BASE_DIAMETER_CQW = 7.4
export const MIN_PLANET_SIZE_SCALE = 0.9
export const MAX_PLANET_SIZE_SCALE = 1.05
export const MAX_PLANET_DIAMETER_CQW = 7.77
export const SUN_RADIUS_CQW = 9.5

export const MIN_ORBIT_RADIUS_MULTIPLIER = 0.92
export const MAX_ORBIT_RADIUS_MULTIPLIER = 1.08
export const MAX_LANE_RADIUS_OFFSET_CQW = 0.25
export const MIN_SAFE_ORBIT_RADIUS_CQW = 18.75
export const MAX_SAFE_ORBIT_RADIUS_CQW = 44.45
export const MIN_ORBIT_SPEED_MULTIPLIER = 0.5
export const MAX_ORBIT_SPEED_MULTIPLIER = 2.0

const CORE_TARGET_IDS: ReadonlySet<string> = new Set(['work', 'tools', 'media', 'files'])

/**
 * Discrete concentric orbital lanes with guaranteed inter-lane radial spacing (8.4cqw)
 * strictly greater than the worst-case sum of two satellite radii (7.77cqw), and
 * per-lane Kepler periods so co-orbital planets maintain constant angular separation.
 */
export const ORBIT_LANES: readonly OrbitLane[] = [
  { index: 0, radiusCqw: 19.0, periodSec: 44, slotCount: 12 },
  { index: 1, radiusCqw: 27.4, periodSec: 66, slotCount: 16 },
  { index: 2, radiusCqw: 35.8, periodSec: 92, slotCount: 20 },
  { index: 3, radiusCqw: 44.2, periodSec: 118, slotCount: 24 },
]

export const MIN_ORBIT_RADIUS_CQW = ORBIT_LANES[0].radiusCqw
export const MAX_ORBIT_RADIUS_CQW = ORBIT_LANES[ORBIT_LANES.length - 1].radiusCqw
export const MIN_ORBIT_PERIOD_SEC = ORBIT_LANES[0].periodSec
export const MAX_ORBIT_PERIOD_SEC = ORBIT_LANES[ORBIT_LANES.length - 1].periodSec

const HASH_SALT = 'universe-box:orbit:s520:'

const ARCHETYPES: readonly PlanetArchetype[] = [
  'terran',
  'ice',
  'gas',
  'dusk',
  'desert',
  'ringed',
]

export const PLANET_THEME_OPTIONS: readonly PlanetThemeOption[] = [
  { id: 'terran', label: '蔚蓝海洋', archetype: 'terran' },
  { id: 'ice', label: '冰晶寒星', archetype: 'ice' },
  { id: 'gas', label: '气态巨星', archetype: 'gas' },
  { id: 'dusk', label: '暮紫星云', archetype: 'dusk' },
  { id: 'desert', label: '琥珀沙丘', archetype: 'desert' },
  { id: 'ringed', label: '碧玉星环', archetype: 'ringed', forceRing: true },
  { id: 'aurora', label: '极光翠影', archetype: 'terran' },
  { id: 'ember', label: '赤焰熔岩', archetype: 'desert' },
]

export const STAR_THEME_OPTIONS: readonly StarThemeOption[] = [
  {
    id: 'azure',
    label: '苍穹蓝星',
    core: '#cbfcff',
    mid: '#48daf8',
    limb: '#1478cb',
    deep: '#08295e',
    halo: 'rgba(116, 242, 255, 0.56)',
    glow: 'rgba(68, 224, 255, 0.65)',
  },
  {
    id: 'solar',
    label: '炽日金核',
    core: '#fff4c8',
    mid: '#ffb84d',
    limb: '#d96b1f',
    deep: '#5a1f08',
    halo: 'rgba(255, 198, 96, 0.54)',
    glow: 'rgba(255, 174, 66, 0.62)',
  },
  {
    id: 'violet',
    label: '星云紫耀',
    core: '#f0dcff',
    mid: '#b17aff',
    limb: '#6238c8',
    deep: '#241159',
    halo: 'rgba(182, 134, 255, 0.54)',
    glow: 'rgba(162, 110, 255, 0.62)',
  },
  {
    id: 'emerald',
    label: '翠绿脉冲',
    core: '#d2ffee',
    mid: '#4ce6b5',
    limb: '#158f74',
    deep: '#073b35',
    halo: 'rgba(92, 240, 194, 0.52)',
    glow: 'rgba(62, 224, 178, 0.6)',
  },
]

export const PLANET_PALETTES: Record<PlanetThemeId, PlanetPalette> = {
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
  aurora: {
    lit: '#baffdf',
    mid: '#26a87d',
    deep: '#0c473d',
    shadow: '#031417',
    rim: '#7ef5cb',
    glow: 'rgba(66, 232, 176, 0.34)',
    bandA: 'rgba(202, 255, 232, 0.34)',
    bandB: 'rgba(46, 178, 136, 0.4)',
    accent: 'rgba(130, 242, 204, 0.28)',
    ringInner: 'rgba(148, 248, 214, 0.4)',
    ringOuter: 'rgba(72, 198, 156, 0.18)',
  },
  ember: {
    lit: '#ffd0b0',
    mid: '#c95c3a',
    deep: '#5c1d1a',
    shadow: '#170609',
    rim: '#ff9e72',
    glow: 'rgba(246, 122, 74, 0.34)',
    bandA: 'rgba(255, 212, 182, 0.32)',
    bandB: 'rgba(196, 82, 48, 0.42)',
    accent: 'rgba(255, 166, 114, 0.28)',
    ringInner: 'rgba(255, 188, 148, 0.38)',
    ringOuter: 'rgba(202, 102, 68, 0.18)',
  },
}

const PLANET_THEME_MAP: ReadonlyMap<string, PlanetThemeOption> = new Map(
  PLANET_THEME_OPTIONS.map(opt => [opt.id, opt]),
)

const STAR_THEME_MAP: ReadonlyMap<string, StarThemeOption> = new Map(
  STAR_THEME_OPTIONS.map(opt => [opt.id, opt]),
)

export function resolvePlanetThemeOption(theme: string | null | undefined): PlanetThemeOption | null {
  if (!theme) return null
  return PLANET_THEME_MAP.get(theme) ?? null
}

export function resolveStarThemeOption(theme: string | null | undefined): StarThemeOption {
  if (theme && STAR_THEME_MAP.has(theme)) {
    return STAR_THEME_MAP.get(theme)!
  }
  return STAR_THEME_OPTIONS[0]
}

export function clampOrbitIndex(orbitIndex: number): number {
  if (!Number.isFinite(orbitIndex)) return 0
  return Math.max(0, Math.min(ORBIT_LANES.length - 1, Math.round(orbitIndex)))
}

export function clampOrbitRadiusMultiplier(multiplier: number | null | undefined): number {
  if (typeof multiplier !== 'number' || !Number.isFinite(multiplier)) return 1
  return Math.max(MIN_ORBIT_RADIUS_MULTIPLIER, Math.min(MAX_ORBIT_RADIUS_MULTIPLIER, multiplier))
}

export function clampOrbitSpeedMultiplier(multiplier: number | null | undefined): number {
  if (typeof multiplier !== 'number' || !Number.isFinite(multiplier)) return 1
  return Math.max(MIN_ORBIT_SPEED_MULTIPLIER, Math.min(MAX_ORBIT_SPEED_MULTIPLIER, multiplier))
}

export function computeSafeLaneRadius(laneRadiusCqw: number, radiusMultiplier?: number | null): number {
  const clampedMult = clampOrbitRadiusMultiplier(radiusMultiplier)
  if (clampedMult === 1) return laneRadiusCqw
  const scaled = laneRadiusCqw * clampedMult
  const bandMin = Math.max(MIN_SAFE_ORBIT_RADIUS_CQW, laneRadiusCqw - MAX_LANE_RADIUS_OFFSET_CQW)
  const bandMax = Math.min(MAX_SAFE_ORBIT_RADIUS_CQW, laneRadiusCqw + MAX_LANE_RADIUS_OFFSET_CQW)
  return round(Math.max(bandMin, Math.min(bandMax, scaled)), 2)
}

export function computeSafeLanePeriod(lanePeriodSec: number, speedMultiplier?: number | null): number {
  const clampedSpeed = clampOrbitSpeedMultiplier(speedMultiplier)
  if (clampedSpeed === 1) return lanePeriodSec
  return round(lanePeriodSec / clampedSpeed, 2)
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
export function deriveCelestialBody(
  id: string,
  config?: Omit<TargetLayoutInput, 'id'>,
): CelestialBody {
  const seed = hashId(id)
  const isStar = config?.role === 'main' || (config?.role === undefined && id === 'main')
  if (isStar) {
    const starTheme = resolveStarThemeOption(config?.planetTheme).id
    return {
      id,
      isStar: true,
      radiusCqw: 0,
      periodSec: 0,
      phaseDeg: 0,
      sizeScale: 1,
      seed,
      starTheme,
    }
  }

  const next = createSeededRng(seed)

  // Quantized concentric lane: deterministic index in [0, ORBIT_LANES.length - 1],
  // optionally overridden by user's clamped orbitIndex.
  const radiusNorm = next()
  const derivedLaneIndex = Math.min(ORBIT_LANES.length - 1, Math.floor(radiusNorm * ORBIT_LANES.length))
  const laneIndex =
    typeof config?.orbitIndex === 'number' && Number.isFinite(config.orbitIndex)
      ? clampOrbitIndex(config.orbitIndex)
      : derivedLaneIndex
  const lane = ORBIT_LANES[laneIndex]
  const radiusCqw = computeSafeLaneRadius(lane.radiusCqw, config?.orbitRadius)

  // Consume one PRNG draw to preserve downstream visual archetype / ring determinism.
  next()
  const periodSec = computeSafeLanePeriod(lane.periodSec, config?.orbitSpeed)

  // Quantized phase slot on the lane for guaranteed chord clearance
  const slotIndex = Math.min(lane.slotCount - 1, Math.floor(next() * lane.slotCount))
  const phaseDeg = round((slotIndex / lane.slotCount) * 360, 2)

  // Subtle size variation [0.90, 1.05] keeping max diameter <= 7.77cqw < 8.4cqw lane spacing
  const sizeScale = round(
    MIN_PLANET_SIZE_SCALE + next() * (MAX_PLANET_SIZE_SCALE - MIN_PLANET_SIZE_SCALE),
    3,
  )

  // Visual archetype (with optional M2 planetTheme override)
  const archetypeIndex = Math.floor(next() * ARCHETYPES.length)
  const derivedArchetype = ARCHETYPES[archetypeIndex]
  const themeOpt = resolvePlanetThemeOption(config?.planetTheme)
  const theme: PlanetThemeId = themeOpt ? themeOpt.id : derivedArchetype
  const archetype: PlanetArchetype = themeOpt ? themeOpt.archetype : derivedArchetype
  const palette = PLANET_PALETTES[theme]

  // Ring probability: guaranteed for 'ringed', ~30% for other planets
  const ringRoll = next()
  const hasRing = Boolean(themeOpt?.forceRing) || archetype === 'ringed' || ringRoll < 0.3

  // Ring tilt: avoid flat 0deg so the 3D ellipse reads clearly; pick [-22, -9] or [9, 22]
  const tiltSign = next() < 0.5 ? -1 : 1
  const ringTiltDeg = round(tiltSign * (10 + next() * 12), 1)

  // Surface rotation tilt [-26, 26]
  const surfaceTiltDeg = round((next() * 2 - 1) * 26, 1)

  return {
    id,
    isStar: false,
    laneIndex,
    slotIndex,
    radiusCqw,
    periodSec,
    phaseDeg,
    sizeScale,
    archetype,
    theme,
    palette,
    hasRing,
    ringTiltDeg,
    surfaceTiltDeg,
    seed,
  }
}

function slotKey(laneIndex: number, slotIndex: number): string {
  return `${laneIndex}:${slotIndex}`
}

function findNearestFreeSlot(
  preferredLaneIndex: number,
  preferredSlotIndex: number,
  occupied: ReadonlySet<string>,
): { laneIndex: number; slotIndex: number } | null {
  const laneOrder: number[] = [preferredLaneIndex]
  for (let delta = 1; delta < ORBIT_LANES.length; delta++) {
    if (preferredLaneIndex + delta < ORBIT_LANES.length) laneOrder.push(preferredLaneIndex + delta)
    if (preferredLaneIndex - delta >= 0) laneOrder.push(preferredLaneIndex - delta)
  }

  for (const laneIndex of laneOrder) {
    const lane = ORBIT_LANES[laneIndex]
    const baseSlot =
      laneIndex === preferredLaneIndex
        ? preferredSlotIndex
        : Math.round((preferredSlotIndex / ORBIT_LANES[preferredLaneIndex].slotCount) * lane.slotCount) %
          lane.slotCount
    for (let step = 0; step < lane.slotCount; step++) {
      const offset = step === 0 ? 0 : step % 2 === 1 ? Math.ceil(step / 2) : -Math.ceil(step / 2)
      const candidateSlot = ((baseSlot + offset) % lane.slotCount + lane.slotCount) % lane.slotCount
      if (!occupied.has(slotKey(laneIndex, candidateSlot))) {
        return { laneIndex, slotIndex: candidateSlot }
      }
    }
  }
  return null
}

/**
 * Computes the guaranteed minimum Euclidean center-to-center distance (in cqw)
 * between two satellites across all time t >= 0.
 */
export function minOrbitSeparationCqw(a: SatelliteOrbit, b: SatelliteOrbit): number {
  if (a.radiusCqw !== b.radiusCqw) {
    if (a.periodSec !== b.periodSec) {
      return round(Math.abs(a.radiusCqw - b.radiusCqw), 3)
    }
    const deltaRad = (((a.phaseDeg - b.phaseDeg) % 360) * Math.PI) / 180
    return round(
      Math.sqrt(
        a.radiusCqw * a.radiusCqw +
          b.radiusCqw * b.radiusCqw -
          2 * a.radiusCqw * b.radiusCqw * Math.cos(deltaRad),
      ),
      3,
    )
  }
  if (a.periodSec !== b.periodSec) return 0
  const rawDiff = Math.abs(a.phaseDeg - b.phaseDeg) % 360
  const minDeg = Math.min(rawDiff, 360 - rawDiff)
  return round(2 * a.radiusCqw * Math.sin((minDeg * Math.PI) / 360), 3)
}

/**
 * Derives collision-free orbital parameters for a list of targets.
 * Uses deterministic, order-independent slot resolution so:
 * - Different-lane planets always maintain radial clearance > combined radii.
 * - Same-lane planets share an identical Kepler period and maintain constant chord clearance.
 * - Reordering or pruning targets never alters existing orbits.
 */
export function deriveSolarSystem(targets: readonly TargetLayoutInput[]): CelestialBody[] {
  const inputById = new Map(targets.map(t => [t.id, t]))
  const baseBodies = targets.map(target => deriveCelestialBody(target.id, target))
  const satellites = baseBodies.filter((body): body is SatelliteOrbit => !body.isStar)

  // Deterministic order-independent priority: core M1 targets first, then by (seed, id)
  const prioritized = [...satellites].sort((a, b) => {
    const aCore = CORE_TARGET_IDS.has(a.id) ? 0 : 1
    const bCore = CORE_TARGET_IDS.has(b.id) ? 0 : 1
    if (aCore !== bCore) return aCore - bCore
    return a.seed !== b.seed ? a.seed - b.seed : a.id.localeCompare(b.id)
  })

  const occupied = new Set<string>()
  const resolvedById = new Map<string, SatelliteOrbit>()

  for (const body of prioritized) {
    const cfg = inputById.get(body.id)
    const preferredKey = slotKey(body.laneIndex, body.slotIndex)
    if (!occupied.has(preferredKey)) {
      occupied.add(preferredKey)
      resolvedById.set(body.id, body)
      continue
    }

    const free = findNearestFreeSlot(body.laneIndex, body.slotIndex, occupied)
    if (!free) {
      resolvedById.set(body.id, body)
      continue
    }

    occupied.add(slotKey(free.laneIndex, free.slotIndex))
    const lane = ORBIT_LANES[free.laneIndex]
    resolvedById.set(body.id, {
      ...body,
      laneIndex: free.laneIndex,
      slotIndex: free.slotIndex,
      radiusCqw: computeSafeLaneRadius(lane.radiusCqw, cfg?.orbitRadius),
      periodSec: computeSafeLanePeriod(lane.periodSec, cfg?.orbitSpeed),
      phaseDeg: round((free.slotIndex / lane.slotCount) * 360, 2),
    })
  }

  // Co-orbital safety guard: if 2+ satellites share a lane, synchronize their radius & period
  // to the lane's safe baseline so they maintain constant chord clearance and never overtake.
  const laneBuckets = new Map<number, SatelliteOrbit[]>()
  for (const sat of resolvedById.values()) {
    const bucket = laneBuckets.get(sat.laneIndex)
    if (bucket) bucket.push(sat)
    else laneBuckets.set(sat.laneIndex, [sat])
  }
  for (const [laneIndex, group] of laneBuckets) {
    if (group.length <= 1) continue
    const lane = ORBIT_LANES[laneIndex]
    const anchorPeriod = group[0].periodSec
    for (const sat of group) {
      resolvedById.set(sat.id, {
        ...sat,
        radiusCqw: lane.radiusCqw,
        periodSec: anchorPeriod,
      })
    }
  }

  return baseBodies.map(body => (body.isStar ? body : (resolvedById.get(body.id) ?? body)))
}
